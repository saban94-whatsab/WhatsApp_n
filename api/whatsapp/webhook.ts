import {AsyncLocalStorage} from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import {FieldValue as CloudFieldValue, Firestore as CloudFirestore} from '@google-cloud/firestore';
import {cert, getApp, getApps, initializeApp} from 'firebase-admin/app';
import {FieldValue as AdminFieldValue, getFirestore as getAdminFirestoreSdk} from 'firebase-admin/firestore';
import {ExternalAccountClient} from 'google-auth-library';

interface ApiRequest {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  send: (body: string) => void;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

interface MetaWebhookContact {
  wa_id?: string;
  profile?: {
    name?: string;
  };
}

interface MetaWebhookMessage {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: {body?: string};
  button?: {text?: string; payload?: string};
  interactive?: {
    type?: string;
    button_reply?: {id?: string; title?: string};
    list_reply?: {id?: string; title?: string};
  };
  image?: {caption?: string};
  video?: {caption?: string};
  audio?: {id?: string};
  document?: {caption?: string; filename?: string};
}

interface MetaWebhookStatus {
  id?: string;
  status?: string;
  recipient_id?: string;
}

interface MetaWebhookPayload {
  object?: string;
  field?: string;
  value?: {
    contacts?: MetaWebhookContact[];
    messages?: MetaWebhookMessage[];
    statuses?: MetaWebhookStatus[];
  };
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        contacts?: MetaWebhookContact[];
        messages?: MetaWebhookMessage[];
        statuses?: MetaWebhookStatus[];
      };
    }>;
  }>;
}

interface InboundProcessResult {
  persisted: boolean;
  authMode?: 'service-account' | 'vercel-oidc' | 'adc';
  processedMessages: number;
  processedStatuses: number;
  skippedDuplicates?: number;
  autoRepliesSent?: number;
  cloudApiReady?: boolean;
  autoReplySkippedReason?: string;
  autoReplyErrors?: string[];
  reason?: string;
}

interface LiveRouteConfig {
  key?: string;
  emoji?: string;
  label?: string;
  stage?: string;
  autoReply?: string;
}

interface LiveNoaConfig {
  allMuted?: boolean;
  brainModel?: string;
  temperaturePercent?: number;
  systemPrompt?: string;
  runtimeRules?: string;
  menuConfig?: {
    title?: string;
    greetingKnown?: string;
    greetingGuest?: string;
    subtitle?: string;
    routes?: LiveRouteConfig[];
  };
  routingConfig?: {
    harelPhones?: string[];
  };
}

interface PendingCloudAction {
  to: string;
  e164Phone: string;
  convId: string;
  ownerId: string;
  kind: 'button' | 'welcome' | 'ai_or_fallback';
  buttonId?: string;
  customerName?: string | null;
  inboundText: string;
  currentStage?: string;
}

const oidcTokenStorage = new AsyncLocalStorage<string>();
let cachedOidcDb: CloudFirestore | null = null;
let cachedOidcKey = '';

const DEFAULT_ROUTES: LiveRouteConfig[] = [
  {
    key: '1',
    emoji: '1️⃣',
    label: 'הזמנת חומרים',
    stage: 'NEW_ORDER',
    autoReply:
      'מצוין 🏗️ *מסלול 1: הזמנה חדשה*\n\nכתוב לי בבקשה:\n• שם לקוח / חברה\n• כתובת האתר\n• רשימת החומרים והכמויות',
  },
  {
    key: '2',
    emoji: '2️⃣',
    label: 'עזרה בהזמנה',
    stage: 'ASSISTED_ORDER',
    autoReply:
      'בשמחה 🛠️ *מסלול 2: עזרה בהקמת הזמנה*\n\nלאיזה שלב עבודה אתה צריך חומרים? (למשל: שלד, גבס, צבע, ריצוף...)',
  },
  {
    key: '3',
    emoji: '3️⃣',
    label: 'פנייה לראמי',
    stage: 'RAMI_PRIVATE',
    autoReply:
      '👨‍💼 *מסלול 3: פנייה פרטית לראמי*\n\nבמה אפשר לעזור? כתוב לי בקצרה את נושא הפנייה ואעביר לראמי.',
  },
];

const BLOCKED_PHONES = new Set(
  (process.env.HAREL_PHONES || '972505227724,0505227724')
    .split(',')
    .map((p) => p.replace(/\D/g, ''))
    .filter(Boolean)
    .flatMap((d) => (d.startsWith('05') && d.length === 10 ? [d, '972' + d.slice(1)] : [d])),
);

function isBlockedPhone(raw: string, extraBlocked: string[] = []): boolean {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return false;
  const combined = new Set(BLOCKED_PHONES);
  for (const extra of extraBlocked) {
    const clean = String(extra || '').replace(/\D/g, '');
    if (!clean) continue;
    combined.add(clean);
    if (clean.startsWith('05') && clean.length === 10) {
      combined.add('972' + clean.slice(1));
    }
  }
  if (combined.has(digits)) return true;
  if (digits.length >= 9) {
    const tail9 = digits.slice(-9);
    for (const blocked of combined) {
      if (blocked.length >= 9 && blocked.endsWith(tail9)) return true;
    }
  }
  return false;
}

function parseBodySafe(rawBody: unknown): MetaWebhookPayload {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      return JSON.parse(rawBody) as MetaWebhookPayload;
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object') {
    return rawBody as MetaWebhookPayload;
  }
  return {};
}

function getHeaderValue(req: ApiRequest, name: string): string | undefined {
  const raw = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string' && raw[0].trim()) return raw[0].trim();
  return undefined;
}

function getQueryParam(req: ApiRequest, key: string): string | undefined {
  const raw = req.query?.[key];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      const val = parsed.searchParams.get(key);
      if (val !== null) return val;
    } catch {
      // Ignore malformed URL fallback
    }
  }
  return undefined;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    ...(typeof import.meta.dirname === 'string'
      ? [path.resolve(import.meta.dirname, '../../firebase-applet-config.json')]
      : []),
  ];

  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
        if (parsed.projectId) {
          return {
            projectId: process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || parsed.projectId,
            firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || parsed.firestoreDatabaseId,
          };
        }
      }
    } catch {
      // Continue trying fallback candidates
    }
  }

  return {
    projectId: process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0243718206',
    firestoreDatabaseId:
      process.env.FIREBASE_DATABASE_ID || 'ai-studio-kapsointerfacear-73c34388-b7d8-4bd3-9bcf-5efbe61c5164',
  };
}

function resolveWifConfig() {
  const projectNumber = process.env.GCP_PROJECT_NUMBER?.trim();
  const poolId = process.env.GCP_WORKLOAD_IDENTITY_POOL_ID?.trim();
  const providerId = process.env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID?.trim();
  const serviceAccountEmail = process.env.GCP_SERVICE_ACCOUNT_EMAIL?.trim();
  const audience =
    process.env.GCP_WIF_AUDIENCE?.trim() ||
    (projectNumber && poolId && providerId
      ? `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`
      : '');

  return {
    audience,
    serviceAccountEmail,
    ready: Boolean(audience && serviceAccountEmail),
  };
}

function normalizePrivateKey(raw: string): string {
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned.replace(/\\n/g, '\n');
}

function getFirestoreClient(req: ApiRequest): {
  db: CloudFirestore | ReturnType<typeof getAdminFirestoreSdk>;
  fieldValue: typeof CloudFieldValue | typeof AdminFieldValue;
  authMode: 'service-account' | 'vercel-oidc' | 'adc';
} | {errorReason: string} {
  const config = loadFirebaseConfig();
  if (!config.projectId) {
    return {errorReason: 'חסר projectId בקובץ firebase-applet-config.json או במשתני הסביבה.'};
  }

  const dbId =
    config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
      ? config.firestoreDatabaseId
      : undefined;

  const serviceAccountEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();

  if (serviceAccountEmail && rawPrivateKey) {
    const privateKey = normalizePrivateKey(rawPrivateKey);
    const app = getApps().length
      ? getApp()
      : initializeApp({
          credential: cert({
            projectId: config.projectId,
            clientEmail: serviceAccountEmail,
            privateKey,
          }),
        });

    return {
      db: dbId ? getAdminFirestoreSdk(app, dbId) : getAdminFirestoreSdk(app),
      fieldValue: AdminFieldValue,
      authMode: 'service-account',
    };
  }

  const requestOidcToken = getHeaderValue(req, 'x-vercel-oidc-token') || process.env.VERCEL_OIDC_TOKEN?.trim();
  const wif = resolveWifConfig();

  if (wif.ready) {
    if (!requestOidcToken) {
      return {
        errorReason:
          'משתני Workload Identity Federation מוגדרים, אך לא התקבל טוקן OIDC מ-Vercel (VERCEL_OIDC_TOKEN). הפעל OIDC בהגדרות האבטחה של הפרויקט ב-Vercel.',
      };
    }

    const cacheKey = `${config.projectId}|${dbId || '(default)'}|${wif.audience}|${wif.serviceAccountEmail}`;
    if (!cachedOidcDb || cachedOidcKey !== cacheKey) {
      const authClient = ExternalAccountClient.fromJSON({
        type: 'external_account',
        audience: wif.audience,
        subject_token_type: 'urn:ietf:params:oauth:token:jwt',
        token_url: 'https://sts.googleapis.com/v1/token',
        service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${wif.serviceAccountEmail}:generateAccessToken`,
        subject_token_supplier: {
          getSubjectToken: async () => {
            const token = oidcTokenStorage.getStore() || process.env.VERCEL_OIDC_TOKEN?.trim();
            if (!token) {
              throw new Error('Missing Vercel OIDC token');
            }
            return token;
          },
        },
      });

      if (!authClient) {
        return {errorReason: 'יצירת ExternalAccountClient נכשלה — בדוק את תבנית GCP_WIF_AUDIENCE / GCP_PROJECT_NUMBER.'};
      }

      cachedOidcDb = new CloudFirestore({
        projectId: config.projectId,
        ...(dbId ? {databaseId: dbId} : {}),
        preferRest: true,
        authClient: authClient as never,
      });
      cachedOidcKey = cacheKey;
    }

    return {
      db: cachedOidcDb,
      fieldValue: CloudFieldValue,
      authMode: 'vercel-oidc',
    };
  }

  if (process.env.VERCEL === '1' && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return {
      errorReason:
        'חסרים FIREBASE_CLIENT_EMAIL ו-FIREBASE_PRIVATE_KEY ב-Vercel (או משתני GCP WIF).',
    };
  }

  const app = getApps().length
    ? getApp()
    : initializeApp({
        projectId: config.projectId,
      });

  return {
    db: dbId ? getAdminFirestoreSdk(app, dbId) : getAdminFirestoreSdk(app),
    fieldValue: AdminFieldValue,
    authMode: 'adc',
  };
}

// ==============================================================================
// WhatsApp Cloud API – שליחת הודעות, כפתורים, AI וניתוב דינאמי
// ==============================================================================
interface CloudSendResult {
  sent: boolean;
  wamid?: string;
  previewText: string;
  messageType: 'text' | 'interactive';
  nextStage?: string;
}

function getCloudApiConfig() {
  const version = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  return {
    version,
    phoneNumberId,
    accessToken,
    ready: Boolean(phoneNumberId && accessToken),
  };
}

async function loadLiveNoaConfig(
  db: CloudFirestore | ReturnType<typeof getAdminFirestoreSdk>,
): Promise<LiveNoaConfig> {
  try {
    const snap = await db.collection('noaServerConfigs').doc('noa_server_main').get();
    if (snap.exists) {
      return (snap.data() || {}) as LiveNoaConfig;
    }
  } catch (err) {
    console.warn('Could not load noaServerConfigs/noa_server_main:', err instanceof Error ? err.message : err);
  }
  return {};
}

async function sendCloudText(
  to: string,
  text: string,
  extraBlocked: string[] = [],
  nextStage?: string,
): Promise<CloudSendResult> {
  if (isBlockedPhone(to, extraBlocked)) {
    return {sent: false, previewText: text, messageType: 'text', nextStage};
  }
  const cfg = getCloudApiConfig();
  const cleanTo = to.replace(/\D/g, '');
  if (!cfg.ready || !cleanTo) {
    console.warn('Cloud API not configured (missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN)');
    return {sent: false, previewText: text, messageType: 'text', nextStage};
  }

  const res = await fetch(`https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: cleanTo,
      type: 'text',
      text: {body: text},
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: {message?: string};
    messages?: Array<{id?: string}>;
  };
  if (!res.ok) {
    console.error('Cloud Text Error:', data);
    throw new Error(data?.error?.message || 'Cloud text send failed');
  }
  return {
    sent: true,
    wamid: data?.messages?.[0]?.id,
    previewText: text,
    messageType: 'text',
    nextStage,
  };
}

async function sendInteractiveButtons(
  to: string,
  bodyText: string,
  buttons: Array<{id: string; title: string}> = [],
  extraBlocked: string[] = [],
  nextStage?: string,
): Promise<CloudSendResult> {
  if (isBlockedPhone(to, extraBlocked)) {
    return {sent: false, previewText: bodyText, messageType: 'interactive', nextStage};
  }
  const cfg = getCloudApiConfig();
  const cleanTo = to.replace(/\D/g, '');
  if (!cfg.ready || !cleanTo) {
    console.warn('Cloud API not configured (missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN)');
    return {sent: false, previewText: bodyText, messageType: 'interactive', nextStage};
  }

  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: cleanTo,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: {text: bodyText},
      action: {
        buttons: buttons.slice(0, 3).map((btn) => ({
          type: 'reply',
          reply: {
            id: btn.id,
            title: String(btn.title).trim().slice(0, 20) || btn.id.slice(0, 20),
          },
        })),
      },
    },
  };

  const res = await fetch(`https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: {message?: string};
    messages?: Array<{id?: string}>;
  };
  if (!res.ok) {
    console.error('Cloud Buttons Error:', data);
    throw new Error(data?.error?.message || 'Cloud buttons send failed');
  }
  return {
    sent: true,
    wamid: data?.messages?.[0]?.id,
    previewText: bodyText,
    messageType: 'interactive',
    nextStage,
  };
}

function getEffectiveRoutes(liveConfig: LiveNoaConfig): LiveRouteConfig[] {
  const routes = liveConfig.menuConfig?.routes;
  if (Array.isArray(routes) && routes.length > 0) {
    return routes;
  }
  return DEFAULT_ROUTES;
}

function buttonIdForRoute(route: LiveRouteConfig, index: number): string {
  const k = String(route.key || index + 1).trim();
  if (k === '1') return 'menu_order';
  if (k === '2') return 'menu_assist';
  if (k === '3') return 'menu_rami';
  return `menu_route_${k}`;
}

async function sendNoaWelcomeMenu(
  to: string,
  customerName: string | null | undefined,
  liveConfig: LiveNoaConfig,
  extraBlocked: string[] = [],
): Promise<CloudSendResult> {
  const menu = liveConfig.menuConfig || {};
  const greetingTemplate = customerName
    ? menu.greetingKnown || 'שלום {{name}} 👋'
    : menu.greetingGuest || 'שלום רב 👋';
  const greeting = customerName
    ? greetingTemplate.replace('{{name}}', customerName)
    : greetingTemplate;
  const title = menu.title || 'ברוך הבא ל-*ח. סבן חומרי בניין (1994)* 🏗️';
  const subtitle = menu.subtitle || 'איך אוכל לעזור לך היום?';
  const bodyText = `${greeting}\n${title}\n\n${subtitle}`;

  const routes = getEffectiveRoutes(liveConfig);
  const buttons = routes.slice(0, 3).map((route, idx) => {
    const fallbackBtnTitles = ['1️⃣ הזמנת חומרים', '2️⃣ עזרה בהזמנה', '3️⃣ פנייה לראמי'];
    const rawLabel = `${route.emoji || ''} ${route.label || ''}`
      .replace(/^מסלול\s*\d+\s*:\s*/i, '')
      .trim();
    const titleText =
      rawLabel && rawLabel.length <= 20
        ? rawLabel
        : fallbackBtnTitles[idx] || rawLabel.slice(0, 20) || `אפשרות ${idx + 1}`;
    return {
      id: buttonIdForRoute(route, idx),
      title: titleText.slice(0, 20),
    };
  });

  return sendInteractiveButtons(to, bodyText, buttons, extraBlocked, 'ROOT');
}

function resolveRouteMatch(
  buttonOrKey: string,
  liveConfig: LiveNoaConfig,
): {buttonId: string; stage: string; replyText: string} | null {
  const norm = buttonOrKey
    .replace(/[1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣0️⃣]/g, (m) => m[0])
    .trim();
  const routes = getEffectiveRoutes(liveConfig);

  for (let i = 0; i < routes.length; i += 1) {
    const r = routes[i];
    const btnId = buttonIdForRoute(r, i);
    const key = String(r.key || i + 1).trim();
    if (
      norm === btnId ||
      norm === key ||
      norm === `route_${key}` ||
      (r.stage && norm === r.stage)
    ) {
      const defaultRoute = DEFAULT_ROUTES[i];
      return {
        buttonId: btnId,
        stage: r.stage || defaultRoute?.stage || `STAGE_${key}`,
        replyText:
          r.autoReply ||
          defaultRoute?.autoReply ||
          `נבחר *${r.label || `מסלול ${key}`}*. במה נוכל לעזור?`,
      };
    }
  }
  return null;
}

function stageForButtonId(buttonId: string, liveConfig: LiveNoaConfig = {}): string {
  const matched = resolveRouteMatch(buttonId, liveConfig);
  if (matched) return matched.stage;
  switch (buttonId) {
    case 'menu_order':
      return 'NEW_ORDER';
    case 'menu_assist':
      return 'ASSISTED_ORDER';
    case 'menu_rami':
      return 'RAMI_PRIVATE';
    default:
      return 'ROOT';
  }
}

async function handleButtonClick(
  from: string,
  buttonId: string,
  customerName: string | null | undefined,
  liveConfig: LiveNoaConfig,
  extraBlocked: string[] = [],
): Promise<CloudSendResult> {
  if (isBlockedPhone(from, extraBlocked)) {
    return {sent: false, previewText: '', messageType: 'text'};
  }

  const matched = resolveRouteMatch(buttonId, liveConfig);
  if (matched) {
    return sendCloudText(from, matched.replyText, extraBlocked, matched.stage);
  }

  await sendCloudText(from, 'לא זיהיתי את הבחירה. מציג את התפריט הראשי:', extraBlocked, 'ROOT');
  return sendNoaWelcomeMenu(from, customerName, liveConfig, extraBlocked);
}

async function generateNoaGeminiReply(
  db: CloudFirestore | ReturnType<typeof getAdminFirestoreSdk>,
  convId: string,
  liveConfig: LiveNoaConfig,
  customerName: string | null | undefined,
  phone: string,
  currentStage: string | undefined,
  inboundText: string,
): Promise<string | null> {
  const keys = (process.env.GEMINI_API_KEY || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  if (!keys.length) return null;

  let historyTurns: Array<{role: 'user' | 'model'; parts: Array<{text: string}>}> = [];
  try {
    const snap = await db
      .collection('conversations')
      .doc(convId)
      .collection('messages')
      .orderBy('createdAt', 'desc')
      .limit(8)
      .get();
    const docs = snap.docs
      .map((d) => d.data() as {direction?: string; text?: string})
      .reverse()
      .filter((m) => m.text);
    historyTurns = docs.map((m) => ({
      role: m.direction === 'outbound' ? 'model' : 'user',
      parts: [{text: String(m.text)}],
    }));
  } catch {
    historyTurns = [];
  }

  const lastTurn = historyTurns[historyTurns.length - 1];
  if (!lastTurn || lastTurn.role !== 'user' || lastTurn.parts[0]?.text !== inboundText) {
    historyTurns.push({role: 'user', parts: [{text: inboundText}]});
  }

  const systemText = [
    liveConfig.systemPrompt ||
      'את נועה, הסדרנית הדיגיטלית של ח. סבן חומרי בניין (1994) בהוד השרון, בניהולו של ראמי מסארווה. עני בעברית ברורה, חמה, אדיבה ומקצועית.',
    liveConfig.runtimeRules || '',
    `--- פרטי שיחה ---\nטלפון: ${phone}\nשם פונה: ${customerName || 'לא ידוע'}\nמסלול נוכחי: ${currentStage || 'ROOT'}\nאם הלקוח שואל על הזמנת חומרים בקשי כתובת אתר ורשימת חומרים. אם הוא מבקש נציג/ראמי או מחיר מיוחד, אשרי שהפנייה מועברת לראמי.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const model = liveConfig.brainModel || 'gemini-2.5-flash';
  const temperature = Math.max(0, Math.min(1, Number(liveConfig.temperaturePercent ?? 30) / 100));

  for (const key of keys) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${key}`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({
            systemInstruction: {parts: [{text: systemText}]},
            contents: historyTurns,
            generationConfig: {temperature, maxOutputTokens: 600},
          }),
        },
      );
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        console.warn(`Webhook Gemini HTTP ${res.status}:`, errTxt.slice(0, 200));
        continue;
      }
      const data = (await res.json()) as {
        candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
      };
      const text = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();
      if (text) return text;
    } catch (err) {
      console.warn('Webhook Gemini error:', err instanceof Error ? err.message : err);
    }
  }
  return null;
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

function normalizePhoneE164(raw: string): string {
  let digits = raw.replace(/[^\d]/g, '').slice(0, 16);
  if (digits.startsWith('9720')) {
    digits = '972' + digits.slice(4);
  } else if (digits.length === 10 && digits.startsWith('05')) {
    digits = '972' + digits.slice(1);
  }
  return `+${digits}`;
}

function formatIsraelTime(unixSeconds?: string): string {
  const ms = unixSeconds && /^\d+$/.test(unixSeconds) ? Number(unixSeconds) * 1000 : Date.now();
  try {
    return new Date(ms)
      .toLocaleTimeString('he-IL', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jerusalem',
      })
      .slice(0, 32);
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

function extractInteractiveMeta(msg: MetaWebhookMessage): {actionId?: string; label?: string} {
  if (msg.type === 'interactive') {
    const btn = msg.interactive?.button_reply;
    if (btn?.id || btn?.title) {
      return {actionId: btn.id, label: btn.title};
    }
    const list = msg.interactive?.list_reply;
    if (list?.id || list?.title) {
      return {actionId: list.id, label: list.title};
    }
  }
  if (msg.type === 'button') {
    return {actionId: msg.button?.payload, label: msg.button?.text};
  }
  return {};
}

function extractInboundMessageText(msg: MetaWebhookMessage): string {
  switch (msg.type) {
    case 'text':
      return (msg.text?.body || '').trim() || '[הודעת טקסט ריקה]';
    case 'button':
      return (msg.button?.text || '').trim() || '[לחיצה על כפתור]';
    case 'interactive':
      return (
        msg.interactive?.button_reply?.title ||
        msg.interactive?.list_reply?.title ||
        '[תגובה אינטראקטיבית]'
      );
    case 'image':
      return msg.image?.caption ? `[תמונה] ${msg.image.caption}` : '[תמונה]';
    case 'video':
      return msg.video?.caption ? `[וידאו] ${msg.video.caption}` : '[וידאו]';
    case 'audio':
      return '[הודעה קולית]';
    case 'document':
      return msg.document?.filename
        ? `[קובץ: ${msg.document.filename}]`
        : msg.document?.caption
          ? `[קובץ] ${msg.document.caption}`
          : '[קובץ מצורף]';
    case 'sticker':
      return '[מדבקה]';
    case 'location':
      return '[מיקום משותף]';
    default:
      return `[הודעה מסוג ${msg.type || 'לא ידוע'}]`;
  }
}

async function processMetaWebhookPayload(
  req: ApiRequest,
  payload: MetaWebhookPayload,
): Promise<InboundProcessResult> {
  const entries = Array.isArray(payload.entry)
    ? payload.entry
    : payload.field === 'messages' && payload.value
      ? [{changes: [{field: payload.field, value: payload.value}]}]
      : [];

  if (!entries.length) {
    return {
      persisted: false,
      processedMessages: 0,
      processedStatuses: 0,
      skippedDuplicates: 0,
      autoRepliesSent: 0,
      cloudApiReady: getCloudApiConfig().ready,
      reason: 'אירוע שאינו WhatsApp Business Webhook (דולג).',
    };
  }

  const ctx = getFirestoreClient(req);
  if ('errorReason' in ctx) {
    return {
      persisted: false,
      processedMessages: 0,
      processedStatuses: 0,
      skippedDuplicates: 0,
      autoRepliesSent: 0,
      cloudApiReady: getCloudApiConfig().ready,
      reason: ctx.errorReason,
    };
  }

  const {db, fieldValue, authMode} = ctx;
  const liveConfig = await loadLiveNoaConfig(db);
  const extraBlocked = liveConfig.routingConfig?.harelPhones || [];
  const cloudCfg = getCloudApiConfig();

  let defaultOwnerId: string | null = null;
  let processedMessages = 0;
  let processedStatuses = 0;
  let skippedDuplicates = 0;
  const pendingCloudActions: PendingCloudAction[] = [];

  for (const entry of entries) {
    for (const change of entry.changes || []) {
      const value = change.value;
      if (!value) continue;

      const contactsByWaId = new Map<string, string>();
      for (const contact of value.contacts || []) {
        if (contact.wa_id && contact.profile?.name) {
          contactsByWaId.set(contact.wa_id, contact.profile.name);
        }
      }

      for (const msg of value.messages || []) {
        if (!msg.from || isBlockedPhone(msg.from, extraBlocked)) continue;

        const e164Phone = normalizePhoneE164(msg.from);
        const rawContactName = contactsByWaId.get(msg.from)?.trim() || '';
        const contactName = (rawContactName || e164Phone).slice(0, 120);
        const text = extractInboundMessageText(msg).slice(0, 4096);
        const messageType = (msg.type || 'text').slice(0, 40);
        const interactiveMeta = extractInteractiveMeta(msg);
        const timestampLabel = formatIsraelTime(msg.timestamp);
        const wamid = (msg.id || `wamid_in_${Date.now()}_${Math.floor(Math.random() * 1000)}`).slice(0, 256);
        const msgId = sanitizeId(`in_${wamid}`);

        const isButtonReply =
          (messageType === 'interactive' || messageType === 'button') &&
          Boolean(interactiveMeta.actionId);

        const existingSnap = await db
          .collection('conversations')
          .where('phone', '==', e164Phone)
          .limit(1)
          .get();

        let targetConvId = '';
        let targetOwnerId = 'workspace_owner';
        let currentStage: string | undefined;

        const cleanBody =
          messageType === 'text' && msg.text?.body
            ? msg.text.body
                .replace(/[!?.،,؛:״"'()\[\]{}👋🏗️✨🙏]+/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
            : '';
        const isMenuGreeting = Boolean(
          cleanBody &&
            /^(?:0|תפריט|התחל|חזור|חזרה|ראשי|שלום|היי|הי|אהלן|בוקר טוב|צהריים טובים|ערב טוב|סבן|ח\.?\s*סבן)$/i.test(
              cleanBody,
            ),
        );
        const digitRouteMatch =
          !isButtonReply && cleanBody ? resolveRouteMatch(cleanBody, liveConfig) : null;

        if (!existingSnap.empty) {
          const convDoc = existingSnap.docs[0];
          const existingMsgSnap = await convDoc.ref.collection('messages').doc(msgId).get();
          if (existingMsgSnap.exists) {
            skippedDuplicates += 1;
            continue;
          }

          targetConvId = convDoc.id;
          targetOwnerId = sanitizeId(String(convDoc.data()?.ownerId || 'workspace_owner'));
          const existingStageRaw = convDoc.data()?.stage;
          currentStage = typeof existingStageRaw === 'string' ? existingStageRaw : undefined;

          const nextStage = isButtonReply
            ? stageForButtonId(interactiveMeta.actionId!, liveConfig)
            : isMenuGreeting
              ? 'ROOT'
              : digitRouteMatch && (!currentStage || currentStage === 'ROOT')
                ? digitRouteMatch.stage
                : undefined;

          const logId = sanitizeId(`log_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
          const batch = db.batch();

          batch.update(convDoc.ref, {
            lastMessagePreview: text.slice(0, 500),
            lastMessageAt: timestampLabel,
            windowOpen: true,
            windowExpiresLabel: 'חלון 24ש׳ פתוח (הודעה נכנסת)',
            unreadCount: fieldValue.increment(1),
            ...(nextStage ? {stage: nextStage, ...(interactiveMeta.actionId ? {lastButtonId: interactiveMeta.actionId} : {})} : {}),
            updatedAt: fieldValue.serverTimestamp(),
          });

          batch.set(convDoc.ref.collection('messages').doc(msgId), {
            ownerId: targetOwnerId,
            conversationId: targetConvId,
            wamid,
            direction: 'inbound',
            type: messageType,
            ...(interactiveMeta.actionId ? {actionId: interactiveMeta.actionId} : {}),
            text,
            timestampLabel,
            status: 'read',
            createdAt: fieldValue.serverTimestamp(),
          });

          batch.set(convDoc.ref.collection('logs').doc(logId), {
            ownerId: targetOwnerId,
            conversationId: targetConvId,
            timestampLabel,
            event: isButtonReply ? 'webhook.button.reply' : 'webhook.messages.inbound',
            status: 'ok',
            detail: isButtonReply
              ? `לחיצת כפתור (${interactiveMeta.actionId}) מ-${e164Phone}`
              : `הודעה נכנסת (${messageType}) נקלטה מ-${e164Phone}`,
            createdAt: fieldValue.serverTimestamp(),
          });

          await batch.commit();
          processedMessages += 1;
        } else {
          if (!defaultOwnerId) {
            if (process.env.WHATSAPP_OWNER_UID) {
              defaultOwnerId = sanitizeId(process.env.WHATSAPP_OWNER_UID);
            } else {
              const existing = await db.collection('conversations').limit(1).get();
              const foundOwner = !existing.empty ? existing.docs[0].data()?.ownerId : null;
              defaultOwnerId =
                typeof foundOwner === 'string' && foundOwner.trim()
                  ? sanitizeId(foundOwner)
                  : 'workspace_owner';
            }
          }

          targetConvId = sanitizeId(`conv_${e164Phone.replace(/\D/g, '')}`);
          targetOwnerId = defaultOwnerId;
          const convRef = db.collection('conversations').doc(targetConvId);
          const existingMsgSnap = await convRef.collection('messages').doc(msgId).get();
          if (existingMsgSnap.exists) {
            skippedDuplicates += 1;
            continue;
          }

          const nextStage = isButtonReply
            ? stageForButtonId(interactiveMeta.actionId!, liveConfig)
            : digitRouteMatch
              ? digitRouteMatch.stage
              : 'ROOT';

          const logId = sanitizeId(`log_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
          const batch = db.batch();

          batch.set(convRef, {
            ownerId: defaultOwnerId,
            contactName,
            phone: e164Phone,
            status: 'open',
            unreadCount: 1,
            windowOpen: true,
            windowExpiresLabel: 'חלון 24ש׳ פתוח (הודעה נכנסת)',
            lastMessagePreview: text.slice(0, 500),
            lastMessageAt: timestampLabel,
            stage: nextStage,
            ...(interactiveMeta.actionId ? {lastButtonId: interactiveMeta.actionId} : {}),
            notes: '',
            channelLabel: 'WhatsApp Cloud',
            createdAt: fieldValue.serverTimestamp(),
            updatedAt: fieldValue.serverTimestamp(),
          });

          batch.set(convRef.collection('messages').doc(msgId), {
            ownerId: defaultOwnerId,
            conversationId: targetConvId,
            wamid,
            direction: 'inbound',
            type: messageType,
            ...(interactiveMeta.actionId ? {actionId: interactiveMeta.actionId} : {}),
            text,
            timestampLabel,
            status: 'read',
            createdAt: fieldValue.serverTimestamp(),
          });

          batch.set(convRef.collection('logs').doc(logId), {
            ownerId: defaultOwnerId,
            conversationId: targetConvId,
            timestampLabel,
            event: 'webhook.conversation.created',
            status: 'ok',
            detail: `שיחה חדשה נפתחה מהודעה נכנסת (${e164Phone})`,
            createdAt: fieldValue.serverTimestamp(),
          });

          await batch.commit();
          processedMessages += 1;
        }

        if (isButtonReply && interactiveMeta.actionId) {
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'button',
            buttonId: interactiveMeta.actionId,
            customerName: rawContactName || null,
            inboundText: text,
            currentStage,
          });
        } else if (isMenuGreeting) {
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'welcome',
            customerName: rawContactName || null,
            inboundText: text,
            currentStage: 'ROOT',
          });
        } else if (digitRouteMatch && (!currentStage || currentStage === 'ROOT')) {
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'button',
            buttonId: digitRouteMatch.buttonId,
            customerName: rawContactName || null,
            inboundText: text,
            currentStage,
          });
        } else {
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'ai_or_fallback',
            customerName: rawContactName || null,
            inboundText: text,
            currentStage,
          });
        }
      }

      for (const statusItem of value.statuses || []) {
        if (!statusItem.id || !statusItem.recipient_id || !statusItem.status) continue;
        const mappedStatus =
          statusItem.status === 'read' ||
          statusItem.status === 'delivered' ||
          statusItem.status === 'sent' ||
          statusItem.status === 'failed'
            ? statusItem.status
            : null;
        if (!mappedStatus) continue;

        const e164Phone = normalizePhoneE164(statusItem.recipient_id);
        const convSnap = await db
          .collection('conversations')
          .where('phone', '==', e164Phone)
          .limit(1)
          .get();

        if (convSnap.empty) continue;
        const convDoc = convSnap.docs[0];
        const msgSnap = await convDoc.ref
          .collection('messages')
          .where('wamid', '==', statusItem.id)
          .limit(1)
          .get();

        if (!msgSnap.empty) {
          await msgSnap.docs[0].ref.update({status: mappedStatus});
          processedStatuses += 1;
        }
      }
    }
  }

  let autoRepliesSent = 0;
  let autoReplySkippedReason: string | undefined;
  const autoReplyErrors: string[] = [];

  if (liveConfig.allMuted) {
    autoReplySkippedReason = 'נועה במצב השתקה (allMuted=true) בהגדרות הסטודיו.';
  } else if (pendingCloudActions.length > 0 && !cloudCfg.ready) {
    autoReplySkippedReason = 'חסרים WHATSAPP_PHONE_NUMBER_ID או WHATSAPP_ACCESS_TOKEN בסביבת השרת.';
  } else {
    for (const act of pendingCloudActions) {
      try {
        let sendResult: CloudSendResult;
        if (act.kind === 'button' && act.buttonId) {
          sendResult = await handleButtonClick(
            act.to,
            act.buttonId,
            act.customerName,
            liveConfig,
            extraBlocked,
          );
        } else if (act.kind === 'welcome') {
          sendResult = await sendNoaWelcomeMenu(
            act.to,
            act.customerName,
            liveConfig,
            extraBlocked,
          );
        } else {
          const aiReply = await generateNoaGeminiReply(
            db,
            act.convId,
            liveConfig,
            act.customerName,
            act.e164Phone,
            act.currentStage,
            act.inboundText,
          );
          if (aiReply) {
            sendResult = await sendCloudText(act.to, aiReply, extraBlocked, act.currentStage);
          } else if (act.currentStage && act.currentStage !== 'ROOT') {
            sendResult = await sendCloudText(
              act.to,
              'קיבלתי את ההודעה שלך והפרטים נשמרו אצלנו ✅\nראמי / הצוות יטפלו בפנייה בהקדם. (למעבר לתפריט הראשי שלח *0*)',
              extraBlocked,
              act.currentStage,
            );
          } else {
            sendResult = await sendNoaWelcomeMenu(
              act.to,
              act.customerName,
              liveConfig,
              extraBlocked,
            );
          }
        }

        if (sendResult.sent) {
          autoRepliesSent += 1;
          const outWamid = sendResult.wamid || `wamid_auto_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
          const outMsgId = sanitizeId(`out_${outWamid}`);
          const outTime = formatIsraelTime();
          const outLogId = sanitizeId(`log_auto_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
          const convRef = db.collection('conversations').doc(act.convId);
          const outBatch = db.batch();
          outBatch.set(convRef.collection('messages').doc(outMsgId), {
            ownerId: act.ownerId,
            conversationId: act.convId,
            wamid: outWamid,
            direction: 'outbound',
            type: sendResult.messageType,
            text: sendResult.previewText.slice(0, 4096),
            timestampLabel: outTime,
            status: 'sent',
            createdAt: fieldValue.serverTimestamp(),
          });
          outBatch.update(convRef, {
            lastMessagePreview: sendResult.previewText.slice(0, 500),
            lastMessageAt: outTime,
            ...(sendResult.nextStage ? {stage: sendResult.nextStage} : {}),
            updatedAt: fieldValue.serverTimestamp(),
          });
          outBatch.set(convRef.collection('logs').doc(outLogId), {
            ownerId: act.ownerId,
            conversationId: act.convId,
            timestampLabel: outTime,
            event: 'webhook.auto_reply',
            status: 'ok',
            detail: `מענה אוטומטי נשלח אל ${act.e164Phone} (${act.kind})`,
            createdAt: fieldValue.serverTimestamp(),
          });
          await outBatch.commit();
        }
      } catch (err) {
        const msgErr = err instanceof Error ? err.message : String(err);
        console.error('Cloud auto-reply error:', msgErr);
        autoReplyErrors.push(msgErr);
      }
    }
  }

  return {
    persisted: true,
    authMode,
    processedMessages,
    processedStatuses,
    skippedDuplicates,
    autoRepliesSent,
    cloudApiReady: cloudCfg.ready,
    ...(autoReplySkippedReason ? {autoReplySkippedReason} : {}),
    ...(autoReplyErrors.length ? {autoReplyErrors} : {}),
  };
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'HEAD') {
    return res.status(200).send('');
  }

  if (req.method === 'GET') {
    const mode = getQueryParam(req, 'hub.mode')?.trim();
    const token = getQueryParam(req, 'hub.verify_token')?.trim();
    const challenge = getQueryParam(req, 'hub.challenge');
    const expectedToken = (
      process.env.WHATSAPP_VERIFY_TOKEN ||
      process.env.VERIFY_TOKEN ||
      'saban_wa_verify_2026_x9k'
    ).trim();

    if (mode === 'subscribe' && token && token === expectedToken && typeof challenge === 'string') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.status(200).send(challenge);
    }

    return res.status(403).json({ok: false, error: 'Webhook verification failed'});
  }

  if (req.method === 'POST') {
    const requestOidcToken =
      getHeaderValue(req, 'x-vercel-oidc-token') || process.env.VERCEL_OIDC_TOKEN?.trim() || '';
    const parsedBody = parseBodySafe(req.body);

    try {
      const result = await oidcTokenStorage.run(requestOidcToken, () =>
        processMetaWebhookPayload(req, parsedBody),
      );
      return res.status(200).json({
        received: true,
        ...result,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Firestore write error';
      console.error('Webhook Firestore sync error:', reason);
      return res.status(200).json({
        received: true,
        persisted: false,
        processedMessages: 0,
        processedStatuses: 0,
        skippedDuplicates: 0,
        autoRepliesSent: 0,
        reason,
      });
    }
  }

  return res.status(405).json({ok: false, error: 'Method Not Allowed'});
}
