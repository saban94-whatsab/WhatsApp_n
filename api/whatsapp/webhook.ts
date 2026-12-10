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
  reason?: string;
}

interface PendingCloudAction {
  to: string;
  kind: 'button' | 'welcome';
  buttonId?: string;
  customerName?: string | null;
}

const oidcTokenStorage = new AsyncLocalStorage<string>();
let cachedOidcDb: CloudFirestore | null = null;
let cachedOidcKey = '';

const BLOCKED_PHONES = new Set(
  (process.env.HAREL_PHONES || '972505227724,0505227724')
    .split(',')
    .map((p) => p.replace(/\D/g, ''))
    .filter(Boolean)
    .flatMap((d) => (d.startsWith('05') && d.length === 10 ? [d, '972' + d.slice(1)] : [d])),
);

function isBlockedPhone(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return false;
  if (BLOCKED_PHONES.has(digits)) return true;
  if (digits.length >= 9) {
    const tail9 = digits.slice(-9);
    for (const blocked of BLOCKED_PHONES) {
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
// WhatsApp Cloud API – שליחת הודעות, כפתורים וניתוב לחיצות
// ==============================================================================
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

async function sendCloudText(to: string, text: string): Promise<boolean> {
  if (isBlockedPhone(to)) return false;
  const cfg = getCloudApiConfig();
  const cleanTo = to.replace(/\D/g, '');
  if (!cfg.ready || !cleanTo) {
    console.warn('Cloud API not configured (missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN)');
    return false;
  }

  const res = await fetch(
    `https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`,
    {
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
    },
  );

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Cloud Text Error:', data);
    throw new Error(data?.error?.message || 'Cloud text send failed');
  }
  return true;
}

async function sendInteractiveButtons(
  to: string,
  bodyText: string,
  buttons: Array<{id: string; title: string}> = [],
): Promise<boolean> {
  if (isBlockedPhone(to)) return false;
  const cfg = getCloudApiConfig();
  const cleanTo = to.replace(/\D/g, '');
  if (!cfg.ready || !cleanTo) {
    console.warn('Cloud API not configured (missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN)');
    return false;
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
            title: String(btn.title).slice(0, 20),
          },
        })),
      },
    },
  };

  const res = await fetch(
    `https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
  );

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Cloud Buttons Error:', data);
    throw new Error(data?.error?.message || 'Cloud buttons send failed');
  }
  return true;
}

async function sendNoaWelcomeMenu(to: string, customerName?: string | null): Promise<boolean> {
  const greeting = customerName ? `שלום ${customerName} 👋` : 'שלום רב 👋';
  const bodyText = `${greeting}
ברוך הבא ל-*ח. סבן חומרי בניין (1994)* 🏗️

איך אוכל לעזור לך היום?`;

  return sendInteractiveButtons(to, bodyText, [
    {id: 'menu_order', title: '1️⃣ הזמנת חומרים'},
    {id: 'menu_assist', title: '2️⃣ עזרה בהזמנה'},
    {id: 'menu_rami', title: '3️⃣ פנייה לראמי'},
  ]);
}

function stageForButtonId(buttonId: string): string {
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

async function handleButtonClick(from: string, buttonId: string): Promise<boolean> {
  if (isBlockedPhone(from)) return false;

  switch (buttonId) {
    case 'menu_order':
      return sendCloudText(
        from,
        'מצוין 🏗️ *מסלול 1: הזמנה חדשה*\n\nכתוב לי בבקשה:\n• שם לקוח / חברה\n• כתובת האתר\n• רשימת החומרים והכמויות',
      );
    case 'menu_assist':
      return sendCloudText(
        from,
        'בשמחה 🛠️ *מסלול 2: עזרה בהקמת הזמנה*\n\nלאיזה שלב עבודה אתה צריך חומרים? (למשל: שלד, גבס, צבע, ריצוף...)',
      );
    case 'menu_rami':
      return sendCloudText(
        from,
        '👨‍💼 *מסלול 3: פנייה פרטית לראמי*\n\nבמה אפשר לעזור? כתוב לי בקצרה את נושא הפנייה ואעביר לראמי.',
      );
    default:
      await sendCloudText(from, 'לא זיהיתי את הבחירה. שלח "תפריט" כדי לחזור להתחלה.');
      return sendNoaWelcomeMenu(from);
  }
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
      reason: ctx.errorReason,
    };
  }

  const {db, fieldValue, authMode} = ctx;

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
        if (!msg.from || isBlockedPhone(msg.from)) continue;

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
          messageType === 'interactive' && Boolean(interactiveMeta.actionId);
        const nextStage = isButtonReply ? stageForButtonId(interactiveMeta.actionId!) : undefined;

        const existingSnap = await db
          .collection('conversations')
          .where('phone', '==', e164Phone)
          .limit(1)
          .get();

        if (!existingSnap.empty) {
          const convDoc = existingSnap.docs[0];
          const existingMsgSnap = await convDoc.ref.collection('messages').doc(msgId).get();
          if (existingMsgSnap.exists) {
            skippedDuplicates += 1;
            continue;
          }

          const convId = convDoc.id;
          const ownerId = sanitizeId(String(convDoc.data()?.ownerId || 'workspace_owner'));
          const logId = sanitizeId(`log_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
          const batch = db.batch();

          batch.update(convDoc.ref, {
            lastMessagePreview: text.slice(0, 500),
            lastMessageAt: timestampLabel,
            windowOpen: true,
            windowExpiresLabel: 'חלון 24ש׳ פתוח (הודעה נכנסת)',
            unreadCount: fieldValue.increment(1),
            ...(nextStage ? {stage: nextStage, lastButtonId: interactiveMeta.actionId} : {}),
            updatedAt: fieldValue.serverTimestamp(),
          });

          batch.set(convDoc.ref.collection('messages').doc(msgId), {
            ownerId,
            conversationId: convId,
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
            ownerId,
            conversationId: convId,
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

          const convId = sanitizeId(`conv_${e164Phone.replace(/\D/g, '')}`);
          const convRef = db.collection('conversations').doc(convId);
          const existingMsgSnap = await convRef.collection('messages').doc(msgId).get();
          if (existingMsgSnap.exists) {
            skippedDuplicates += 1;
            continue;
          }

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
            ...(nextStage ? {stage: nextStage, lastButtonId: interactiveMeta.actionId} : {}),
            notes: '',
            channelLabel: 'WhatsApp Cloud',
            createdAt: fieldValue.serverTimestamp(),
            updatedAt: fieldValue.serverTimestamp(),
          });

          batch.set(convRef.collection('messages').doc(msgId), {
            ownerId: defaultOwnerId,
            conversationId: convId,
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
            conversationId: convId,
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
            kind: 'button',
            buttonId: interactiveMeta.actionId,
          });
        } else if (messageType === 'text' && msg.text?.body) {
          const cleanMenuTrigger = msg.text.body
            .replace(/[!?.،,؛:״"'()\[\]{}👋🏗️✨🙏]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (/^(?:0|תפריט|התחל|חזור|ראשי|שלום|היי|הי|אהלן|סבן|ח\.?\s*סבן)$/i.test(cleanMenuTrigger)) {
            pendingCloudActions.push({
              to: msg.from,
              kind: 'welcome',
              customerName: rawContactName || null,
            });
          }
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
  for (const act of pendingCloudActions) {
    try {
      const sent =
        act.kind === 'button' && act.buttonId
          ? await handleButtonClick(act.to, act.buttonId)
          : await sendNoaWelcomeMenu(act.to, act.customerName);
      if (sent) autoRepliesSent += 1;
    } catch (err) {
      console.error('Cloud auto-reply error:', err instanceof Error ? err.message : err);
    }
  }

  return {
    persisted: true,
    authMode,
    processedMessages,
    processedStatuses,
    skippedDuplicates,
    autoRepliesSent,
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
