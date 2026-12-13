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
  image?: {id?: string; mime_type?: string; caption?: string};
  video?: {id?: string; mime_type?: string; caption?: string};
  audio?: {id?: string; mime_type?: string; voice?: boolean};
  document?: {id?: string; mime_type?: string; caption?: string; filename?: string};
  location?: {latitude?: number; longitude?: number; name?: string; address?: string};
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

interface LiveProductCardFollowUpButton {
  id: string;
  label: string;
  action: 'add_to_order' | 'schedule_delivery' | 'main_menu' | 'custom';
  replyText?: string;
}

interface LiveProductCardSpec {
  sku?: string;
  name?: string;
  manufacturer?: string;
  usage?: string;
  standard?: string;
  consumption?: string;
  packaging?: string;
  imageUrl?: string;
  followUpQuestion?: string;
  followUpButtons?: LiveProductCardFollowUpButton[];
}

interface LiveSubRouteButton {
  id?: string;
  subRouteId?: string;
  kind?: 'standard' | 'product_card';
  label?: string;
  buttonText?: string;
  replyText?: string;
  triggers?: string[];
  mediaCodes?: string[];
  imageUrls?: string[];
  media?: Array<{id?: string; title?: string; url?: string}>;
  productCard?: LiveProductCardSpec;
}

interface LiveSubRouteQuestion {
  id?: string;
  promptText?: string;
  buttons?: LiveSubRouteButton[];
}

interface LiveRouteConfig {
  key?: string;
  emoji?: string;
  label?: string;
  stage?: string;
  autoReply?: string;
  imageUrl?: string;
  subQuestions?: LiveSubRouteQuestion[];
}

interface LiveNoaConfig {
  allMuted?: boolean;
  brainModel?: string;
  temperaturePercent?: number;
  maxHistory?: number;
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
    ramiPhones?: string[];
    momPhones?: string[];
    friendsList?: Array<{phone?: string; name?: string}>;
    chameleonSimPhones?: string[];
  };
  mediaPool?: Array<{
    code?: string;
    eventType?: string;
    url?: string;
    active?: boolean;
    triggers?: string;
  }>;
}

interface SharedLocationData {
  latitude: number;
  longitude: number;
  name: string;
  address: string;
  label: string;
  mapsUrl: string;
  summary: string;
}

interface ContactMemoryTurn {
  role: 'user' | 'assistant';
  text: string;
  mediaSummary?: string;
  timestamp: string;
}

interface CloudContactMemoryDoc {
  ownerId: string;
  phoneKey: string;
  rawIdentifiers: string[];
  identity: {
    phoneKey: string;
    rawIdentifiers: string[];
    displayName: string;
    role: 'business' | 'family' | 'friend' | 'owner' | 'blocked' | 'unknown';
    tier: string;
    isMom: boolean;
    isFriend: boolean;
    isHarel: boolean;
  };
  business_context: {
    customerNo: string;
    companyName: string;
    sites: string[];
    defaultUnloading: string;
    preferredBranch: string;
    openOrdersSummary: string;
    lastOrderAt: string;
  };
  personal_context: {
    relationshipNotes: string;
    preferences: string;
    toneRules: string;
    lastPersonalNoteAt: string;
  };
  conversation_state: {
    stage: string;
    lastIntent: string;
    sharedLocation: SharedLocationData | null;
    lastSeenAt: string;
    messageCount: number;
    isMuted?: boolean;
  };
  recent_turns: ContactMemoryTurn[];
  createdAt?: unknown;
  updatedAt?: unknown;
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
  sharedLocation?: SharedLocationData | null;
  contactDoc?: CloudContactMemoryDoc | null;
  personalOnly?: boolean;
  mediaDecodeFailed?: 'audio' | 'image';
  hasReadableMediaOrText?: boolean;
  bypassDebounce?: boolean;
}

const oidcTokenStorage = new AsyncLocalStorage<string>();
let cachedOidcDb: CloudFirestore | null = null;
let cachedOidcKey = '';

const MENU_STAGE_4_IMAGE_URL =
  'https://raw.githubusercontent.com/saban94-whatsab/WhatsApp_n/refs/heads/main/public/MENU_STAGE_4.JPG';

const MENU_STAGE_4 = {
  id: 'STAGE_4',
  triggers: ['4', '4️⃣', 'התקשר', 'ראמי', 'ח.סבן', 'ח. סבן', 'סידור', 'טלפון', 'חיוג'],
  menuLabel: '4️⃣ *התקשר לראמי ומוקדי ח.סבן* 📞',
  imageUrl: MENU_STAGE_4_IMAGE_URL,
  replyText: [
    '📞 *מוקדי קשר וחיוג — ח. סבן חומרי בניין (1994) בע"מ* 🏗️',
    '',
    '📱 *נייד ראמי (התקשר לראמי):*',
    '050-8860896',
    '',
    '🚚 *סידור והובלות:*',
    '077-2374865',
    '',
    '🏢 *משרד / ח. סבן:*',
    '09-7602010',
    '',
    '👉 השב *0️⃣* לחזרה לתפריט הראשי או כתוב ישירות מה צריך לסידור.',
  ].join('\n'),
} as const;

function handleStage4AndZero(
  rawInput = '',
): {stage: string; text: string; imageUrl?: string; backToMenu?: boolean} | null {
  const clean = String(rawInput || '').trim();
  const cleanDigits = clean.replace(/[\uFE0F\u20E3]/g, '').trim();

  if (clean === '0' || clean === '0️⃣' || cleanDigits === '0' || /תפריט|חזרה/i.test(clean)) {
    return {stage: 'ROOT', text: '', backToMenu: true};
  }

  if (
    clean === '4' ||
    clean === '4️⃣' ||
    cleanDigits === '4' ||
    /התקשר|ראמי|ח\.?\s*סבן|סידור|טלפון|חיוג/i.test(clean)
  ) {
    return {
      stage: MENU_STAGE_4.id,
      text: MENU_STAGE_4.replyText,
      imageUrl: MENU_STAGE_4.imageUrl,
    };
  }

  return null;
}

const BRANCH_HAHARASH_IMAGE_URL =
  'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/harash.jpg';

const BRANCH_HATALMID_IMAGE_URL =
  'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/talmed.jpg';

const WAZE_HAHARASH_URL = 'https://waze.com/ul?q=החרש%2010%20הוד%20השרון';

const WAZE_HATALMID_URL = 'https://waze.com/ul?q=התלמיד%206%20הוד%20השרון';

const PRODUCT_AD700_PUBLIC_IMAGE_URL =
  'https://wts-app-noa.vercel.app/images/plastomer-ad700.jpg';

const DEFAULT_PRODUCT_CARD_AD700: LiveProductCardSpec = {
  sku: 'AD700',
  name: 'פלסטומר AD700 (25 ק״ג)',
  manufacturer: 'תרמוקיר (Termokir)',
  usage:
    'דבק צמנטי גמיש מאוד (אלסטי במיוחד) להדבקת פורצלן, קרמיקה, אבן טבעית ושיש בפנים ובחוץ (עמיד לחום עד 150°C)',
  standard: 'ת״י 4004 · סיווג C2TE S2 (מתאים לת״י 1555 ו-2378, תו ירוק)',
  consumption: 'כ-1.3 ק״ג למ״ר לכל 1 מ״מ עובי (שק 25 ק״ג מספיק לכ-3.5–4 מ״ר בעובי 5 מ״מ)',
  packaging: 'שק 25 ק״ג (ניתן להזמין בבודדים או במשטח מלא)',
  imageUrl: PRODUCT_AD700_PUBLIC_IMAGE_URL,
  followUpQuestion: 'האם להוסיף את המוצר להזמנה או לשריין הובלה?',
  followUpButtons: [
    {
      id: 'prod_add_order',
      label: '➕ הוסף להזמנה',
      action: 'add_to_order',
      replyText:
        'מעולה ✅ הוספתי את *פלסטומר AD700 (שק 25 ק״ג)* לרשימת ההזמנה.\n\nכמה שקים תרצה להזמין ולאיזו כתובת אתר?',
    },
    {
      id: 'prod_schedule_delivery',
      label: '🚚 תאם הובלה',
      action: 'schedule_delivery',
      replyText:
        '🚚 *תיאום הובלה — ח. סבן חומרי בניין:*\nכתוב לי כתובת אתר, כמות שקים ומועד מבוקש, או חייג ישירות לסידור: 077-2374865.\n\n👉 השב *0️⃣* לחזרה לתפריט הראשי.',
    },
    {
      id: 'prod_main_menu',
      label: '0️⃣ תפריט ראשי',
      action: 'main_menu',
    },
  ],
};

function buildCloudProductCardCaption(card: LiveProductCardSpec): string {
  const c = {...DEFAULT_PRODUCT_CARD_AD700, ...card};
  return [
    `🧱 *כרטיס מוצר: ${c.name || c.sku}*`,
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    `• *מק״ט / מוצר:* ${[c.sku, c.name].filter(Boolean).join(' · ')}`,
    c.manufacturer ? `• *יצרן:* ${c.manufacturer}` : '',
    c.usage ? `• *שימוש:* ${c.usage}` : '',
    c.standard ? `• *תקן:* ${c.standard}` : '',
    c.consumption ? `• *צריכה משוערת:* ${c.consumption}` : '',
    c.packaging ? `• *אריזה:* ${c.packaging}` : '',
    '',
    `👉 *${c.followUpQuestion || 'האם להוסיף את המוצר להזמנה או לשריין הובלה?'}*`,
  ]
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n');
}

const SUB_ROUTE_PRODUCT_AD700: LiveSubRouteButton = {
  id: 'SUB_ROUTE_PRODUCT_AD700',
  subRouteId: 'SUB_ROUTE_PRODUCT_AD700',
  kind: 'product_card',
  label: '🧱 כרטיס מוצר: פלסטומר AD700 (25 ק״ג)',
  triggers: [
    'פלסטומר AD700',
    'פלסטומר',
    'ad700',
    'ad 700',
    '700',
    'תרמוקיר',
    'כרטיס מוצר',
    'מפרט טכני',
  ],
  mediaCodes: ['PRODUCT_AD700'],
  imageUrls: [PRODUCT_AD700_PUBLIC_IMAGE_URL],
  media: [{id: 'ad700', title: 'פלסטומר AD700 (25 ק״ג)', url: PRODUCT_AD700_PUBLIC_IMAGE_URL}],
  replyText: buildCloudProductCardCaption(DEFAULT_PRODUCT_CARD_AD700),
  productCard: DEFAULT_PRODUCT_CARD_AD700,
};

const SUB_ROUTE_BRANCHES_DELIVERY = {
  stage: 'MENU_STAGE_4',
  subRouteId: 'SUB_ROUTE_BRANCHES_DELIVERY',
  buttonText: '🚚 הובלה רגילה להיום',
  triggers: [
    'כן',
    'אשמח',
    'סניפים',
    'החרש 10',
    'החרש',
    'התלמיד 6',
    'התלמיד',
    'שעות',
    'כתובת',
    'הובלה',
    'הובלה להיום',
  ],
  replyText: [
    '📍 *סניפי ח. סבן חומרי בניין (1994) בע"מ — כתובות, שעות וניווט* 🏗️',
    '',
    'תודה על הבחירה! הנה פרטי הסניפים, שעות הפעילות וקישורי הניווט הישירים ל-Waze:',
    '',
    '🏗️ *1. סניף ראשי — החרש 10, הוד השרון* (BRANCH_HAHARASH)',
    '⏰ *שעות פעילות:*',
    "• ימים א' עד ה': 06:30 – 17:00",
    '• יום שישי וערבי חג: 06:30 – 13:00',
    '• יום שבת: סגור',
    '🚗 *ניווט Waze לסניף החרש:*',
    WAZE_HAHARASH_URL,
    '',
    '🏢 *2. סניף התלמיד — התלמיד 6, הוד השרון* (BRANCH_HATALMID)',
    '⏰ *שעות פעילות:*',
    "• ימים א' עד ה': 07:00 – 16:30",
    '• יום שישי: 07:00 – 12:30',
    '• יום שבת: סגור',
    '🚗 *ניווט Waze לסניף התלמיד:*',
    WAZE_HATALMID_URL,
    '',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '👉 השב *0️⃣* לחזרה לתפריט הראשי, או כתוב ישירות כאן מה שאתה צריך להובלה!',
  ].join('\n'),
  media: [
    {id: 'harash', title: 'סניף החרש 10', url: BRANCH_HAHARASH_IMAGE_URL},
    {id: 'talmed', title: 'סניף התלמיד 6', url: BRANCH_HATALMID_IMAGE_URL},
  ],
};

const DEFAULT_STAGE_4_SUB_QUESTIONS: LiveSubRouteQuestion[] = [
  {
    id: 'q_stage4_branches',
    promptText: '📍 תרצה שאציג לך כתובות ושעות של כל סניף או לתאם הובלה להיום?',
    buttons: [
      {
        id: SUB_ROUTE_BRANCHES_DELIVERY.subRouteId,
        subRouteId: SUB_ROUTE_BRANCHES_DELIVERY.subRouteId,
        label: SUB_ROUTE_BRANCHES_DELIVERY.buttonText,
        triggers: [...SUB_ROUTE_BRANCHES_DELIVERY.triggers],
        mediaCodes: ['BRANCH_HAHARASH', 'BRANCH_HATALMID'],
        imageUrls: SUB_ROUTE_BRANCHES_DELIVERY.media.map((m) => m.url),
        media: SUB_ROUTE_BRANCHES_DELIVERY.media,
        replyText: SUB_ROUTE_BRANCHES_DELIVERY.replyText,
      },
      {
        id: 'btn_branch_harash',
        label: 'סניף החרש 10',
        triggers: ['סניף החרש', 'סניף ראשי'],
        mediaCodes: ['BRANCH_HAHARASH'],
        imageUrls: [BRANCH_HAHARASH_IMAGE_URL],
        media: [{id: 'harash', title: 'סניף החרש 10', url: BRANCH_HAHARASH_IMAGE_URL}],
        replyText: [
          '🏗️ *סניף ראשי — החרש 10, הוד השרון* (BRANCH_HAHARASH)',
          '⏰ *שעות פעילות:*',
          "• ימים א' עד ה': 06:30 – 17:00",
          '• יום שישי וערבי חג: 06:30 – 13:00',
          '• יום שבת: סגור',
          '📞 סידור והובלות: 077-2374865 | משרד: 09-7602010',
          `🚗 *ניווט Waze לסניף החרש:*\n${WAZE_HAHARASH_URL}`,
          '',
          '👉 השב *0️⃣* לחזרה לתפריט הראשי.',
        ].join('\n'),
      },
      {
        id: 'btn_branch_talmid',
        label: 'סניף התלמיד 6',
        triggers: ['סניף התלמיד', 'אולם תצוגה'],
        mediaCodes: ['BRANCH_HATALMID'],
        imageUrls: [BRANCH_HATALMID_IMAGE_URL],
        media: [{id: 'talmed', title: 'סניף התלמיד 6', url: BRANCH_HATALMID_IMAGE_URL}],
        replyText: [
          '🏢 *סניף התלמיד — התלמיד 6, הוד השרון* (BRANCH_HATALMID)',
          '⏰ *שעות פעילות:*',
          "• ימים א' עד ה': 07:00 – 16:30",
          '• יום שישי: 07:00 – 12:30',
          '• יום שבת: סגור',
          '📞 ראמי: 050-8860896 | משרד: 09-7602010',
          `🚗 *ניווט Waze לסניף התלמיד:*\n${WAZE_HATALMID_URL}`,
          '',
          '👉 השב *0️⃣* לחזרה לתפריט הראשי.',
        ].join('\n'),
      },
      {
        id: 'btn_branches_no',
        label: 'לא, תודה',
        triggers: ['לא', 'לא תודה', 'תודה', 'מספיק'],
        replyText:
          'בשמחה רבה! 🙏 אם תצטרך עזרה נוספת, השב *0️⃣* לחזרה לתפריט הראשי או כתוב לי ישירות.',
      },
    ],
  },
];

const DEFAULT_ROUTES: LiveRouteConfig[] = [
  {
    key: '1',
    emoji: '1️⃣',
    label: 'הזמנת חומרים',
    stage: 'NEW_ORDER',
    autoReply:
      'מצוין 🏗️ *מסלול 1: הזמנה חדשה*\n\nכתוב לי בבקשה:\n• שם לקוח / חברה\n• כתובת האתר\n• רשימת החומרים והכמויות',
    subQuestions: [
      {
        id: 'q_stage1_product_cards',
        promptText: '🧱 רוצה לצפות במפרט טכני וכרטיס מוצר לפני ההזמנה?',
        buttons: [SUB_ROUTE_PRODUCT_AD700],
      },
    ],
  },
  {
    key: '2',
    emoji: '2️⃣',
    label: 'עזרה בהזמנה',
    stage: 'ASSISTED_ORDER',
    autoReply:
      'בשמחה 🛠️ *מסלול 2: עזרה בהקמת הזמנה*\n\nלאיזה שלב עבודה אתה צריך חומרים? (למשל: שלד, גבס, צבע, ריצוף...)',
    subQuestions: [
      {
        id: 'q_stage2_product_cards',
        promptText: '🛠️ תרצה לראות כרטיס מוצר עם מפרט טכני מלא ותקן צריכה?',
        buttons: [SUB_ROUTE_PRODUCT_AD700],
      },
    ],
  },
  {
    key: '3',
    emoji: '3️⃣',
    label: 'פנייה לראמי',
    stage: 'RAMI_PRIVATE',
    autoReply:
      '👨‍💼 *מסלול 3: פנייה פרטית לראמי*\n\nבמה אפשר לעזור? כתוב לי בקצרה את נושא הפנייה ואעביר לראמי.',
  },
  {
    key: '4',
    emoji: '4️⃣',
    label: '*התקשר לראמי ומוקדי ח.סבן* 📞',
    stage: MENU_STAGE_4.id,
    autoReply: MENU_STAGE_4.replyText,
    imageUrl: MENU_STAGE_4.imageUrl,
    subQuestions: DEFAULT_STAGE_4_SUB_QUESTIONS,
  },
];

const LOCKED_BLOCKED_PHONES = ['972505227724', '0505227724', '261572232536250'];

const BLOCKED_PHONES = new Set(
  [
    ...LOCKED_BLOCKED_PHONES,
    ...(process.env.HAREL_PHONES || '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean),
  ]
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
      if (blocked.length >= 9 && blocked.length <= 13 && blocked.endsWith(tail9)) return true;
    }
  }
  return false;
}

function phoneMatchesList(raw: string, list: string[]): boolean {
  const d = raw.replace(/\D/g, '');
  if (d.length < 7) return false;
  return list.some((entry) => {
    const t = String(entry || '').replace(/\D/g, '');
    return t && (d === t || (t.length >= 9 && d.length >= 9 && d.endsWith(t.slice(-9))));
  });
}

function getEffectiveMomPhones(liveConfig: LiveNoaConfig): string[] {
  const envPhones = (process.env.MOM_PHONES || '972523402355,0523402355')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(['972523402355', '0523402355', ...envPhones, ...(liveConfig.routingConfig?.momPhones || [])]));
}

function normalizeContactPhoneKey(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.toLowerCase().startsWith('lid_')) {
    const digits = s.slice(4).replace(/\D/g, '');
    return digits ? `lid_${digits}` : '';
  }
  if (s.toLowerCase().endsWith('@lid')) {
    const digits = s.replace(/@.*/, '').replace(/\D/g, '');
    return digits ? `lid_${digits}` : '';
  }
  let digits = s.replace(/@.*/, '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('9720') && digits.length >= 12) {
    digits = '972' + digits.slice(4);
  } else if (digits.startsWith('05') && digits.length === 10) {
    digits = '972' + digits.slice(1);
  } else if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) {
    digits = '972' + digits.slice(1);
  } else if (digits.length === 9 && digits.startsWith('5')) {
    digits = '972' + digits;
  }
  return sanitizeId(digits);
}

function buildContactLookupCandidates(raw: string): string[] {
  const out = new Set<string>();
  const trimmed = String(raw || '').trim();
  if (!trimmed) return [];
  out.add(trimmed);
  const stripped = trimmed.replace(/@.*/, '').trim();
  if (stripped) out.add(stripped);
  const norm = normalizeContactPhoneKey(trimmed);
  if (norm) out.add(norm);
  const digits = stripped.replace(/\D/g, '');
  if (digits) {
    out.add(digits);
    if (digits.startsWith('972') && digits.length === 12) {
      out.add('0' + digits.slice(3));
    }
    if (trimmed.toLowerCase().endsWith('@lid') || trimmed.toLowerCase().startsWith('lid_')) {
      out.add(`lid_${digits}`);
      out.add(`${digits}@lid`);
    } else {
      out.add(`${norm || digits}@c.us`);
    }
  }
  return Array.from(out).filter(Boolean).slice(0, 25);
}

function isPersonalOnlyCloudContact(doc: CloudContactMemoryDoc | null | undefined): boolean {
  if (!doc) return false;
  const tier = String(doc.identity?.tier || '').toUpperCase();
  const role = String(doc.identity?.role || '').toLowerCase();
  return Boolean(
    doc.identity?.isMom ||
      doc.identity?.isFriend ||
      role === 'family' ||
      role === 'friend' ||
      tier === 'FAMILY_CORE' ||
      tier === 'PERSONAL_FRIENDS',
  );
}

async function loadOrInitCloudContactMemory(
  db: CloudFirestore | ReturnType<typeof getAdminFirestoreSdk>,
  fieldValue: typeof CloudFieldValue | typeof AdminFieldValue,
  rawSender: string,
  displayName: string,
  ownerId: string,
  liveConfig: LiveNoaConfig,
  sharedLocation?: SharedLocationData | null,
): Promise<CloudContactMemoryDoc> {
  const phoneKey = normalizeContactPhoneKey(rawSender) || sanitizeId(rawSender);
  const candidates = buildContactLookupCandidates(rawSender);
  const momPhones = getEffectiveMomPhones(liveConfig);
  const friendPhones = (liveConfig.routingConfig?.friendsList || []).map((f) => String(f?.phone || '')).filter(Boolean);
  const harelPhones = liveConfig.routingConfig?.harelPhones || [];

  let existing: Partial<CloudContactMemoryDoc> | null = null;
  let existingDocId = '';

  try {
    const directSnap = await db.collection('whatsapp_contacts').doc(phoneKey).get();
    if (directSnap.exists) {
      existing = directSnap.data() as Partial<CloudContactMemoryDoc>;
      existingDocId = directSnap.id;
    } else if (candidates.length > 0) {
      const aliasSnap = await db
        .collection('whatsapp_contacts')
        .where('rawIdentifiers', 'array-contains-any', candidates.slice(0, 10))
        .limit(1)
        .get();
      if (!aliasSnap.empty) {
        existing = aliasSnap.docs[0].data() as Partial<CloudContactMemoryDoc>;
        existingDocId = aliasSnap.docs[0].id;
      }
    }
  } catch (err) {
    console.warn('Contact memory lookup skipped:', err instanceof Error ? err.message : err);
  }

  const canonicalKey =
    existingDocId && !existingDocId.startsWith('lid_')
      ? existingDocId
      : phoneKey;

  const mergedIds = Array.from(
    new Set([
      ...(Array.isArray(existing?.rawIdentifiers) ? existing!.rawIdentifiers : []),
      ...(Array.isArray(existing?.identity?.rawIdentifiers) ? existing!.identity!.rawIdentifiers : []),
      ...candidates,
      ...buildContactLookupCandidates(canonicalKey),
    ]),
  )
    .filter(Boolean)
    .slice(0, 25);

  const isMom =
    Boolean(existing?.identity?.isMom) || mergedIds.some((id) => phoneMatchesList(id, momPhones));
  const isHarel =
    Boolean(existing?.identity?.isHarel) || mergedIds.some((id) => isBlockedPhone(id, harelPhones));
  const isFriend =
    !isMom &&
    !isHarel &&
    (Boolean(existing?.identity?.isFriend) ||
      String(existing?.identity?.tier || '').toUpperCase() === 'PERSONAL_FRIENDS' ||
      mergedIds.some((id) => phoneMatchesList(id, friendPhones)));

  const role: CloudContactMemoryDoc['identity']['role'] = isHarel
    ? 'blocked'
    : isMom
      ? 'family'
      : isFriend
        ? 'friend'
        : existing?.identity?.role && existing.identity.role !== 'unknown'
          ? existing.identity.role
          : 'business';

  const nowIso = new Date().toISOString();
  const doc: CloudContactMemoryDoc = {
    ownerId: sanitizeId(String(existing?.ownerId || ownerId || 'workspace_owner')),
    phoneKey: canonicalKey,
    rawIdentifiers: mergedIds,
    identity: {
      phoneKey: canonicalKey,
      rawIdentifiers: mergedIds,
      displayName: String(existing?.identity?.displayName || displayName || '').slice(0, 120),
      role,
      tier: String(
        isMom
          ? 'FAMILY_CORE'
          : isFriend
            ? 'PERSONAL_FRIENDS'
            : existing?.identity?.tier || 'STANDARD',
      ).slice(0, 64),
      isMom,
      isFriend,
      isHarel,
    },
    business_context: {
      customerNo: String(existing?.business_context?.customerNo || '').slice(0, 64),
      companyName: String(existing?.business_context?.companyName || '').slice(0, 160),
      sites: Array.isArray(existing?.business_context?.sites) ? existing!.business_context!.sites.slice(0, 30) : [],
      defaultUnloading: String(existing?.business_context?.defaultUnloading || '').slice(0, 64),
      preferredBranch: String(existing?.business_context?.preferredBranch || '').slice(0, 120),
      openOrdersSummary: String(existing?.business_context?.openOrdersSummary || '').slice(0, 1500),
      lastOrderAt: String(existing?.business_context?.lastOrderAt || '').slice(0, 64),
    },
    personal_context: {
      relationshipNotes: String(existing?.personal_context?.relationshipNotes || '').slice(0, 1500),
      preferences: String(existing?.personal_context?.preferences || '').slice(0, 1000),
      toneRules: String(
        existing?.personal_context?.toneRules ||
          (isMom
            ? 'שיחה אישית ומשפחתית חמה ומכבדת עם אמא של ראמי — לעולם לא לשאול על שם חברה או להציג תפריט חומרי בניין.'
            : isFriend
              ? 'שיחה חברית פתוחה וישירה — בלי תפריט חומרי בניין או בקשת פרטי חברה.'
              : ''),
      ).slice(0, 600),
      lastPersonalNoteAt: String(existing?.personal_context?.lastPersonalNoteAt || '').slice(0, 64),
    },
    conversation_state: {
      stage: String(existing?.conversation_state?.stage || (isMom || isFriend ? 'PERSONAL' : 'ROOT')).slice(0, 64),
      lastIntent: String(existing?.conversation_state?.lastIntent || '').slice(0, 120),
      sharedLocation: sharedLocation || existing?.conversation_state?.sharedLocation || null,
      lastSeenAt: nowIso,
      messageCount: Number(existing?.conversation_state?.messageCount || 0),
      isMuted: Boolean(existing?.conversation_state?.isMuted),
    },
    recent_turns: Array.isArray(existing?.recent_turns) ? existing!.recent_turns.slice(-24) : [],
    createdAt: existing?.createdAt || fieldValue.serverTimestamp(),
    updatedAt: fieldValue.serverTimestamp(),
  };

  try {
    await db.collection('whatsapp_contacts').doc(doc.phoneKey).set(doc);
    if (existingDocId && existingDocId !== doc.phoneKey && existingDocId.startsWith('lid_')) {
      await db.collection('whatsapp_contacts').doc(existingDocId).delete().catch(() => {});
    }
  } catch (err) {
    console.warn('Contact memory init write error:', err instanceof Error ? err.message : err);
  }

  return doc;
}

async function saveCloudContactTurns(
  db: CloudFirestore | ReturnType<typeof getAdminFirestoreSdk>,
  fieldValue: typeof CloudFieldValue | typeof AdminFieldValue,
  contactDoc: CloudContactMemoryDoc | null | undefined,
  opts: {
    userText?: string;
    assistantText?: string;
    stage?: string;
    intent?: string;
    sharedLocation?: SharedLocationData | null;
  },
): Promise<void> {
  if (!contactDoc?.phoneKey) return;
  const nowIso = new Date().toISOString();
  const nextTurns = [...(contactDoc.recent_turns || [])];
  if (opts.userText?.trim()) {
    nextTurns.push({
      role: 'user',
      text: opts.userText.trim().slice(0, 2000),
      mediaSummary: opts.sharedLocation ? 'מיקום שטח' : '',
      timestamp: nowIso,
    });
  }
  if (opts.assistantText?.trim()) {
    nextTurns.push({
      role: 'assistant',
      text: opts.assistantText.trim().slice(0, 2000),
      mediaSummary: '',
      timestamp: nowIso,
    });
  }

  contactDoc.recent_turns = nextTurns.slice(-24);
  contactDoc.conversation_state = {
    stage: String(opts.stage || contactDoc.conversation_state.stage || 'ROOT').slice(0, 64),
    lastIntent: String(opts.intent || contactDoc.conversation_state.lastIntent || '').slice(0, 120),
    sharedLocation: opts.sharedLocation || contactDoc.conversation_state.sharedLocation || null,
    lastSeenAt: nowIso,
    messageCount: contactDoc.conversation_state.messageCount + (opts.userText?.trim() ? 1 : 0),
    isMuted: Boolean(contactDoc.conversation_state?.isMuted),
  };
  contactDoc.updatedAt = fieldValue.serverTimestamp();

  try {
    await db.collection('whatsapp_contacts').doc(contactDoc.phoneKey).set(contactDoc);
  } catch (err) {
    console.warn('Contact memory turn save error:', err instanceof Error ? err.message : err);
  }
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
  messageType: 'text' | 'interactive' | 'image';
  sentAsImage?: boolean;
  mediaUrl?: string;
  nextStage?: string;
}

function toDirectCloudMediaUrl(rawUrl: string): string {
  const u = String(rawUrl || '').trim();
  if (!u) return '';
  const driveMatch = u.match(/https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  }
  return u;
}

function isSafeCloudMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isCloudImageLikeUrl(rawUrl: string): boolean {
  const u = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(u)) return false;
  if (/youtube\.com|youtu\.be|maps\.google\.com|goo\.gl\/maps|waze\.com/i.test(u)) return false;
  if (/\.(?:jpg|jpeg|png|webp|gif|bmp|avif)(?:[?#]|$)/i.test(u)) return true;
  if (/drive\.google\.com\/(?:file\/d\/|uc\?)/i.test(u)) return true;
  if (/lh3\.googleusercontent\.com\//i.test(u)) return true;
  if (/raw\.githubusercontent\.com\/.*\/(?:images?|img|media|assets)\//i.test(u)) return true;
  if (/cloudinary\.com\/.*\/image\//i.test(u) || /firebasestorage\.googleapis\.com\//i.test(u)) return true;
  return false;
}

function extractAndStripCloudImageUrls(text: string): {cleanText: string; extractedUrls: string[]} {
  const raw = String(text || '');
  if (!raw) return {cleanText: '', extractedUrls: []};
  const extractedUrls: string[] = [];
  const pushUrl = (u: string) => {
    const cleaned = toDirectCloudMediaUrl(u.replace(/[),.;!?\]]+$/, '').trim());
    if (cleaned && isCloudImageLikeUrl(cleaned) && !extractedUrls.includes(cleaned)) {
      extractedUrls.push(cleaned);
    }
  };

  let out = raw.replace(/!?\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/gi, (full, _alt, url) => {
    if (isCloudImageLikeUrl(url)) {
      pushUrl(url);
      return '';
    }
    return full;
  });

  out = out.replace(/https?:\/\/[^\s<>"{}|\\^`[\]]+/gi, (match) => {
    const trimmed = match.replace(/[),.;!?]+$/, '');
    if (isCloudImageLikeUrl(trimmed)) {
      pushUrl(trimmed);
      return '';
    }
    return match;
  });

  out = out
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .filter((line) => {
      const stripped = line.replace(/[•*\-_:\s🖼️📷📸🔗()[\]]+/g, '').trim();
      if (!stripped && /(?:🖼️|📷|📸|תמונה|קישור|לינק|image|photo)/i.test(line)) return false;
      if (/^(?:•\s*)?(?:🖼️|📷|📸)?\s*\*?(?:תמונת\s*מוצר|תמונה|קישור\s*לתמונה|קישור\s*תמונה|לינק\s*לתמונה)\*?\s*:?\s*$/i.test(line.trim())) {
        return false;
      }
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {cleanText: out, extractedUrls};
}

function detectCloudImageMime(buf: Uint8Array): string {
  if (!buf || buf.length < 12) return '';
  const headAscii = Buffer.from(buf.slice(0, 64)).toString('utf8').trimStart().toLowerCase();
  if (
    headAscii.startsWith('<!doctype') ||
    headAscii.startsWith('<html') ||
    headAscii.startsWith('<head') ||
    headAscii.startsWith('<?xml') ||
    headAscii.startsWith('{') ||
    headAscii.startsWith('[')
  ) {
    return '';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return '';
}

async function verifyCloudRemoteImageUrl(
  rawUrl: string,
): Promise<{ok: true; directUrl: string; mimetype: string} | {ok: false; reason: string}> {
  const directUrl = toDirectCloudMediaUrl(rawUrl);
  if (!isSafeCloudMediaUrl(directUrl)) {
    return {ok: false, reason: 'unsafe_or_invalid_url'};
  }
  try {
    const res = await fetch(directUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(7000),
      headers: {
        'User-Agent': 'NoaAI-WebhookMediaVerifier/1.0',
        Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5',
      },
    });
    if (!res.ok) return {ok: false, reason: `http_${res.status}`};
    const headerMime = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (headerMime.startsWith('text/') || headerMime.includes('html') || headerMime.includes('json') || headerMime.includes('xml')) {
      return {ok: false, reason: `non_image_content_type:${headerMime}`};
    }
    const arr = new Uint8Array(await res.arrayBuffer());
    if (arr.length < 64 || arr.length > 10 * 1024 * 1024) {
      return {ok: false, reason: 'invalid_image_size'};
    }
    const magicMime = detectCloudImageMime(arr);
    const verifiedMime = magicMime || (headerMime.startsWith('image/') && !headerMime.includes('svg') ? headerMime : '');
    if (!verifiedMime || !verifiedMime.startsWith('image/')) {
      return {ok: false, reason: 'invalid_image_bytes'};
    }
    return {ok: true, directUrl, mimetype: verifiedMime};
  } catch (err) {
    return {ok: false, reason: err instanceof Error ? err.message : 'fetch_failed'};
  }
}

function resolveCloudMediaPoolMatches(queryText: string, liveConfig: LiveNoaConfig): string[] {
  const pool = Array.isArray(liveConfig.mediaPool) ? liveConfig.mediaPool : [];
  if (!pool.length) return [];
  const tokens = String(queryText || '')
    .split(/[\s,./()!?״"']+/)
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t.length >= 3);
  if (!tokens.length) return [];

  const nonProductCodes = new Set(['WELCOME_CARD', 'SUCCESS_ORDER', 'NOA_HERO_COMPOSITE', 'SUCCESS_MEETING']);
  const hits: string[] = [];

  for (const item of pool) {
    if (!item || item.active === false || !item.url) continue;
    const codeUpper = String(item.code || '').toUpperCase();
    if (nonProductCodes.has(codeUpper)) continue;
    const hay = [item.code, item.triggers, item.eventType].filter(Boolean).join(' ').toLowerCase();
    const matched = tokens.some((tok) => {
      if (codeUpper === `SKU_${tok.toUpperCase()}` || codeUpper === tok.toUpperCase()) return true;
      return hay.includes(tok);
    });
    if (matched) {
      const direct = toDirectCloudMediaUrl(item.url);
      if (direct && !hits.includes(direct)) hits.push(direct);
    }
  }
  return hits;
}

const CLOUD_SABAN_CATALOG_URL =
  process.env.SABAN_CATALOG_URL?.trim() ||
  'https://script.google.com/macros/s/AKfycbwlPtsyadNCPUqgNlTWGMTObqiGWsrJZJpNv9kTLnX_ptL-FcwAuBxo89DS1A5yoRjq/exec';

let cloudCatalogCache: {items: Array<Record<string, unknown>>; ts: number} = {items: [], ts: 0};

async function getCloudSabanCatalog(forceRefresh = false): Promise<Array<Record<string, unknown>>> {
  const now = Date.now();
  if (!forceRefresh && cloudCatalogCache.items.length > 0 && now - cloudCatalogCache.ts < 5 * 60 * 1000) {
    return cloudCatalogCache.items;
  }
  const res = await fetch(CLOUD_SABAN_CATALOG_URL, {
    method: 'GET',
    redirect: 'follow',
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as {
    products?: Array<Record<string, unknown>>;
    rows?: Array<Record<string, unknown>>;
    data?: Array<Record<string, unknown>>;
  };
  const items = Array.isArray(data.products)
    ? data.products
    : Array.isArray(data.rows)
      ? data.rows
      : Array.isArray(data.data)
        ? data.data
        : [];
  cloudCatalogCache = {items, ts: now};
  return items;
}

function normalizeCloudCatalogText(raw = ''): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/([a-z]+)[\s_-]+(\d+)/gi, '$1$2')
    .replace(/(\d+)[\s_-]+([a-z]+)/gi, '$1$2')
    .replace(/[״"'()[\]{}!?.,:;،؛]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function lookupCloudCatalogProductImage(
  queryText: string,
): Promise<{urls: string[]; productLabel: string; defaultCaption?: string; matchedProduct?: Record<string, unknown>}> {
  try {
    const cleanQ = normalizeCloudCatalogText(
      String(queryText || '').replace(
        /^(?:מוצר|כרטיס\s*מוצר|מפרט(?:\s*טכני)?|מילון\s*לוגסטי|פרטי\s*מוצר|שלח(?:י)?\s*תמונה\s*(?:של)?|תמונה\s*(?:של)?)\s+/i,
        '',
      ),
    ).slice(0, 120);
    if (!cleanQ || cleanQ.length < 2) return {urls: [], productLabel: ''};

    let products = await getCloudSabanCatalog(false);
    if (!products.length && process.env.GAS_WEBAPP_URL?.trim() && isSafeCloudMediaUrl(process.env.GAS_WEBAPP_URL.trim())) {
      const res = await fetch(process.env.GAS_WEBAPP_URL.trim(), {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({action: 'getCatalog', query: cleanQ, q: cleanQ}),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          rows?: Array<Record<string, unknown>>;
          products?: Array<Record<string, unknown>>;
          data?: Array<Record<string, unknown>>;
        };
        products = data.products || data.rows || data.data || [];
      }
    }
    if (!products.length) return {urls: [], productLabel: ''};

    let best: Record<string, unknown> | null = null;
    let bestScore = 0;

    for (const p of products) {
      let score = 0;
      const sku = normalizeCloudCatalogText(String(p.sku || p['מק"ט'] || p['מקט'] || ''));
      const name = normalizeCloudCatalogText(String(p.name || p['שם מוצר'] || p['שם'] || ''));
      const kwRaw = [
        Array.isArray(p.keywords) ? p.keywords.join(' ') : String(p.keywords || ''),
        Array.isArray(p.slangKeywords) ? p.slangKeywords.join(' ') : String(p.slangKeywords || p.slang || p.aliases || ''),
      ]
        .filter(Boolean)
        .join(' ');
      const kw = normalizeCloudCatalogText(kwRaw);
      const category = normalizeCloudCatalogText(String(p.category || ''));
      const techSpec = normalizeCloudCatalogText(String(p.techSpec || ''));

      if (sku && (cleanQ === sku || cleanQ.includes(sku))) score += 110;
      if (name && (name.includes(cleanQ) || cleanQ.includes(name))) score += 80;
      if (kw && kw.includes(cleanQ)) score += 70;

      for (const tok of cleanQ.split(' ').filter((t) => t.length >= 2)) {
        if (sku && sku === tok) score += 90;
        if (name.includes(tok)) score += 18;
        if (kw.includes(tok)) score += 22;
        if (category.includes(tok)) score += 8;
        if (techSpec.includes(tok)) score += 6;
      }

      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }

    if (!best || bestScore < 20) return {urls: [], productLabel: ''};

    const name = String(best.name || best['שם מוצר'] || best.sku || cleanQ).trim();
    const sku = String(best.sku || best['מק"ט'] || best['מקט'] || '').trim();
    const category = String(best.category || '').trim();
    const unit = String(best.unit || best.pkg || best['אריזה'] || best['יחידה'] || 'יחידה').trim();
    const weightKg = best.weightKg ?? best.weight ?? best['משקל'] ?? '';
    const techSpec = String(best.techSpec || best.usage || best.rules || '').trim();
    const deposit = String(best.deposit || '').trim();
    const warehouse = String(best.warehouse || 'סניף ראשי — החרש 10, הוד השרון').trim();
    const driver = String(best.driver || '').trim();

    const rawCandidates = [
      best.imageUrl,
      best.image_url,
      best.imgUrl,
      best.img,
      best.image,
      best.photoUrl,
      best.photo,
      best.picture,
      best.mediaUrl,
      best['תמונה'],
      best['תמונת מוצר'],
    ]
      .map((v) => toDirectCloudMediaUrl(String(v || '').trim()))
      .filter((u) => u && isSafeCloudMediaUrl(u) && !/youtube\.com|youtu\.be/i.test(u));

    const hasDeposit = Boolean(deposit && !/^(?:אין|ללא|0|-|—)$/i.test(deposit));
    const mentionsPallet = /משטח|פלטה|בלה|שרוול|מיכל|חבית/i.test(`${unit} ${techSpec} ${name}`);
    const depositBlock =
      hasDeposit || mentionsPallet
        ? [
            '🪵 *הבהרת פיקדון ואספקה (הובלה מול איסוף עצמי):*',
            `• *מהות הפיקדון:* ${hasDeposit ? deposit : 'פיקדון משטח/בלה תקני (חיוב זמני ומזוכה בהחזרה תקינה)'}.`,
            '• *בהזמנה והובלה לאתר:* הפיקדון נרשם על חשבון היעד ונלקח בחשבון אופן הפריקה (מנוף / ידנית).',
            '• *באיסוף עצמי מהסניף (החרש 10 / התלמיד 6, הוד השרון):* תיאום העמסה, איסוף והחזרת פקדונות מתבצעים מול הסניף.',
          ]
        : [
            '📦 *הבהרת אספקה ואיסוף:*',
            '• *הזמנה והובלה לאתר:* תיאום משאית ופריקה (מנוף / ידנית) לפי תנאי הגישה.',
            '• *איסוף עצמי מהסניף (החרש 10 / התלמיד 6):* תיאום העמסה ישירות מול הסניף.',
          ];

    const captionLines = [
      `🧱 *כרטיס מוצר: ${name}*`,
      '━━━━━━━━━━━━━━━━━━━━━━━━',
      sku ? `• *מק״ט:* ${sku}` : null,
      category ? `• *קטגוריה:* ${category}` : null,
      unit ? `• *יחידת מידה:* ${unit}` : null,
      weightKg ? `• *משקל יח׳:* ${weightKg} ק״ג` : null,
      techSpec ? `• *מפרט טכני:* ${techSpec}` : null,
      warehouse ? `• *מחסן מוצא:* ${warehouse}` : null,
      driver ? `• *שיוך נהג ומשאית:* ${driver}` : null,
      '',
      ...depositBlock,
      '',
      '👉 *האם להוסיף את המוצר להזמנה או לשריין הובלה?*',
      '1. ➕ הוסף להזמנה',
      '2. 🚚 תאם הובלה',
      '0. 0️⃣ תפריט ראשי',
    ].filter((l) => l !== null);

    return {
      urls: Array.from(new Set(rawCandidates)),
      productLabel: name || sku,
      defaultCaption: captionLines.join('\n'),
      matchedProduct: best,
    };
  } catch {
    return {urls: [], productLabel: ''};
  }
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
      const raw = (snap.data() || {}) as Record<string, unknown>;
      const parseJson = <T>(val: unknown): T | undefined => {
        if (typeof val !== 'string' || !val.trim()) return undefined;
        try {
          return JSON.parse(val) as T;
        } catch {
          return undefined;
        }
      };
      return {
        ...(raw as LiveNoaConfig),
        menuConfig: (raw.menuConfig as LiveNoaConfig['menuConfig']) || parseJson(raw.menuConfigJson),
        routingConfig:
          (raw.routingConfig as LiveNoaConfig['routingConfig']) || parseJson(raw.routingConfigJson),
        mediaPool: (raw.mediaPool as LiveNoaConfig['mediaPool']) || parseJson(raw.mediaPoolJson),
      };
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
  const cleanText = extractAndStripCloudImageUrls(text).cleanText || String(text || '').trim();
  if (isBlockedPhone(to, extraBlocked)) {
    return {sent: false, previewText: cleanText, messageType: 'text', nextStage};
  }
  const cfg = getCloudApiConfig();
  const cleanTo = to.replace(/\D/g, '');
  if (!cfg.ready || !cleanTo) {
    console.warn('Cloud API not configured (missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN)');
    return {sent: false, previewText: cleanText, messageType: 'text', nextStage};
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
      text: {body: cleanText.slice(0, 4096)},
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
    previewText: cleanText,
    messageType: 'text',
    sentAsImage: false,
    nextStage,
  };
}

async function sendCloudImageWithCaption(
  to: string,
  opts: {
    candidates: string[];
    caption: string;
    productLabel?: string;
    extraBlocked?: string[];
    nextStage?: string;
  },
): Promise<CloudSendResult> {
  const extraBlocked = opts.extraBlocked || [];
  const {cleanText, extractedUrls} = extractAndStripCloudImageUrls(opts.caption);
  const finalCaption =
    cleanText ||
    (opts.productLabel ? `📦 *${opts.productLabel}*\n👉 רוצה שאוסיף את המוצר להזמנה?` : '📦 פרטי המוצר מצורפים.');

  if (isBlockedPhone(to, extraBlocked)) {
    return {sent: false, previewText: finalCaption, messageType: 'text', nextStage: opts.nextStage};
  }

  const cfg = getCloudApiConfig();
  const cleanTo = to.replace(/\D/g, '');
  if (!cfg.ready || !cleanTo) {
    console.warn('Cloud API not configured (missing WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN)');
    return {sent: false, previewText: finalCaption, messageType: 'text', nextStage: opts.nextStage};
  }

  const allUrls = Array.from(new Set([...(opts.candidates || []), ...extractedUrls].filter(Boolean)));
  for (const url of allUrls) {
    const verified = await verifyCloudRemoteImageUrl(url);
    if (!verified.ok) continue;

    try {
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
          type: 'image',
          image: {
            link: verified.directUrl,
            caption: finalCaption.slice(0, 1024),
          },
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: {message?: string};
        messages?: Array<{id?: string}>;
      };
      if (res.ok) {
        console.log(
          `📷 [נשלחה תמונה] אל ${cleanTo} | ${opts.productLabel || 'מוצר'} (${verified.mimetype}) | כיתוב: "${finalCaption.slice(0, 60).replace(/\n/g, ' ')}"`,
        );
        return {
          sent: true,
          wamid: data?.messages?.[0]?.id,
          previewText: finalCaption,
          messageType: 'image',
          sentAsImage: true,
          mediaUrl: verified.directUrl,
          nextStage: opts.nextStage,
        };
      }
      console.warn('Cloud Image Send failed, trying fallback:', data?.error?.message || res.status);
    } catch (err) {
      console.warn('Cloud Image Send error, trying fallback:', err instanceof Error ? err.message : err);
    }
  }

  console.log(`ℹ️ [אין תמונה תקינה - מענה טקסט נקי] אל ${cleanTo} | ${opts.productLabel || 'מוצר'}`);
  return sendCloudText(to, finalCaption, extraBlocked, opts.nextStage);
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
    const hasStage4 = routes.some(
      (r) => String(r.key || '').trim() === '4' || r.stage === MENU_STAGE_4.id,
    );
    if (!hasStage4) {
      return [...routes, DEFAULT_ROUTES[3]];
    }
    return routes;
  }
  return DEFAULT_ROUTES;
}

function buttonIdForRoute(route: LiveRouteConfig, index: number): string {
  const k = String(route.key || index + 1).trim();
  if (k === '1') return 'menu_order';
  if (k === '2') return 'menu_assist';
  if (k === '3') return 'menu_rami';
  if (k === '4') return 'menu_stage_4';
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
  const bodyText = `${greeting}\n${title}\n\n${subtitle}\n\n${MENU_STAGE_4.menuLabel} — השב *4* או *4️⃣*\n(השב *0* / *0️⃣* לחזרה לתפריט)`;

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
): {buttonId: string; stage: string; replyText: string; imageUrl?: string} | null {
  const norm = buttonOrKey.replace(/[\uFE0F\u20E3]/g, '').trim();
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
        imageUrl: r.imageUrl || defaultRoute?.imageUrl,
      };
    }
  }

  const stage4Check = handleStage4AndZero(buttonOrKey);
  if (stage4Check && stage4Check.stage === MENU_STAGE_4.id) {
    const customStage4 = routes.find(
      (r) => String(r.key || '').trim() === '4' || r.stage === MENU_STAGE_4.id,
    );
    return {
      buttonId: 'menu_stage_4',
      stage: MENU_STAGE_4.id,
      replyText: customStage4?.autoReply || stage4Check.text,
      imageUrl: customStage4?.imageUrl || stage4Check.imageUrl || MENU_STAGE_4.imageUrl,
    };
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
    case 'menu_stage_4':
      return MENU_STAGE_4.id;
    default:
      return 'ROOT';
  }
}

function getCloudSubQuestionsForRoute(route?: LiveRouteConfig): LiveSubRouteQuestion[] {
  if (route && Array.isArray(route.subQuestions) && route.subQuestions.length > 0) {
    return route.subQuestions;
  }
  if (route && (String(route.key || '').trim() === '4' || route.stage === MENU_STAGE_4.id)) {
    return DEFAULT_STAGE_4_SUB_QUESTIONS;
  }
  return [];
}

function resolveCloudSubButtonMatch(
  inputOrId: string,
  liveConfig: LiveNoaConfig,
  currentStage?: string,
): {button: LiveSubRouteButton; stage: string; routeKey: string} | null {
  const clean = String(inputOrId || '').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const routes =
    liveConfig.menuConfig?.routes && liveConfig.menuConfig.routes.length > 0
      ? liveConfig.menuConfig.routes
      : DEFAULT_ROUTES;

  for (const route of routes) {
    const rStage = route.stage || `STAGE_${route.key || ''}`;
    const subQs = getCloudSubQuestionsForRoute(route);
    for (const q of subQs) {
      for (const btn of q.buttons || []) {
        const expectedId = `subbtn_${route.key || '4'}_${btn.id || ''}`;
        if (
          clean === expectedId ||
          (btn.id && clean === btn.id) ||
          (btn.subRouteId && clean === btn.subRouteId)
        ) {
          return {button: btn, stage: rStage, routeKey: String(route.key || '4')};
        }
        // Product card triggers match globally across any stage (e.g. "פלסטומר AD700", "ad700", "700", "תרמוקיר")
        const isProductCardBtn = btn.kind === 'product_card' || Boolean(btn.productCard);
        const inStage = isProductCardBtn || Boolean(currentStage && currentStage === rStage);
        const lbl = String(btn.label || btn.buttonText || '').toLowerCase().trim();
        if (lbl && (lower === lbl || (inStage && (lower.includes(lbl) || lbl.includes(lower))))) {
          return {button: btn, stage: rStage, routeKey: String(route.key || '4')};
        }
        if (inStage) {
          const hit = (btn.triggers || []).some((t) => {
            const tt = String(t || '').toLowerCase().trim();
            if (!tt) return false;
            if (/^\d{2,4}$/.test(tt)) {
              return new RegExp(`(^|[^\\d])${tt}([^\\d]|$)`).test(lower);
            }
            return lower === tt || lower.includes(tt);
          });
          if (hit) {
            return {button: btn, stage: rStage, routeKey: String(route.key || '4')};
          }
        }
      }
    }
  }
  return null;
}

function resolveCloudPublicImageUrl(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (clean.startsWith('/')) {
    return `https://wts-app-noa.vercel.app${clean}`;
  }
  return clean;
}

function resolveCloudSubButtonImageUrls(btn: LiveSubRouteButton): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const push = (u?: string) => {
    const clean = resolveCloudPublicImageUrl(u);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    urls.push(clean);
  };
  if (btn.productCard?.imageUrl) {
    push(btn.productCard.imageUrl);
  }
  for (const m of btn.media || []) {
    if (m?.url) push(m.url);
  }
  for (const code of btn.mediaCodes || []) {
    if (code === 'BRANCH_HAHARASH') push(BRANCH_HAHARASH_IMAGE_URL);
    else if (code === 'BRANCH_HATALMID') push(BRANCH_HATALMID_IMAGE_URL);
    else if (code === 'PRODUCT_AD700') push(PRODUCT_AD700_PUBLIC_IMAGE_URL);
  }
  for (const u of btn.imageUrls || []) {
    push(u);
  }
  return urls;
}

async function sendCloudProductCardFollowUpButtons(
  from: string,
  card: LiveProductCardSpec,
  extraBlocked: string[] = [],
): Promise<void> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId || isBlockedPhone(from, extraBlocked)) return;

  const followUps =
    card.followUpButtons && card.followUpButtons.length > 0
      ? card.followUpButtons.slice(0, 3)
      : DEFAULT_PRODUCT_CARD_AD700.followUpButtons!.slice(0, 3);
  const bodyText = card.followUpQuestion || 'האם להוסיף את המוצר להזמנה או לשריין הובלה?';

  try {
    await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: from,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: {text: bodyText.slice(0, 1024)},
          action: {
            buttons: followUps.map((fb) => ({
              type: 'reply',
              reply: {
                id: `prodfu_${fb.action}_${fb.id}`,
                title: String(fb.label || 'המשך').slice(0, 20),
              },
            })),
          },
        },
      }),
    });
  } catch {
    // Follow-up buttons are best-effort; caption already asks the question
  }
}

async function sendCloudSubQuestionPrompt(
  from: string,
  route: LiveRouteConfig | undefined,
  extraBlocked: string[] = [],
): Promise<void> {
  const subQs = getCloudSubQuestionsForRoute(route);
  const firstQ = subQs[0];
  if (!firstQ || !firstQ.promptText) return;
  const btns = (firstQ.buttons || []).filter((b) => b.label);
  if (btns.length === 0) {
    await sendCloudText(from, firstQ.promptText, extraBlocked, route?.stage || MENU_STAGE_4.id);
    return;
  }

  // Meta interactive reply buttons allow up to 3 buttons; if 4 buttons exist, include concise text choices too
  const top3 = btns.slice(0, 3);
  const extraOptionHint =
    btns.length > 3
      ? `\n\nאפשר גם להשיב ישירות: ${btns.slice(3).map((b) => `*${b.label}*`).join(' / ')}`
      : '';
  const bodyText = `${firstQ.promptText}${extraOptionHint}`;

  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId || isBlockedPhone(from, extraBlocked)) return;

  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: from,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: {text: bodyText.slice(0, 1024)},
          action: {
            buttons: top3.map((b, i) => ({
              type: 'reply',
              reply: {
                id: `subbtn_${route?.key || '4'}_${b.id || i}`,
                title: String(b.label || `אפשרות ${i + 1}`).slice(0, 20),
              },
            })),
          },
        },
      }),
    });
    if (!res.ok) {
      const fallback = `${firstQ.promptText}\n${btns.map((b, i) => `${i + 1}. ${b.label}`).join('\n')}`;
      await sendCloudText(from, fallback, extraBlocked, route?.stage || MENU_STAGE_4.id);
    }
  } catch {
    const fallback = `${firstQ.promptText}\n${btns.map((b, i) => `${i + 1}. ${b.label}`).join('\n')}`;
    await sendCloudText(from, fallback, extraBlocked, route?.stage || MENU_STAGE_4.id);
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

  // Check product card follow-up interactive button clicks
  if (buttonId.startsWith('prodfu_')) {
    if (buttonId.startsWith('prodfu_main_menu_')) {
      return sendNoaWelcomeMenu(from, customerName, liveConfig, extraBlocked);
    }
    if (buttonId.startsWith('prodfu_add_order_')) {
      return sendCloudText(
        from,
        'מעולה ✅ הוספתי את *פלסטומר AD700 (שק 25 ק״ג)* לרשימת ההזמנה.\n\nכמה שקים תרצה להזמין ולאיזו כתובת אתר?',
        extraBlocked,
        'NEW_ORDER',
      );
    }
    if (buttonId.startsWith('prodfu_schedule_delivery_')) {
      return sendCloudText(
        from,
        '🚚 *תיאום הובלה — ח. סבן חומרי בניין:*\nכתוב לי כתובת אתר, כמות שקים ומועד מבוקש, או חייג ישירות לסידור: 077-2374865.\n\n👉 השב *0️⃣* לחזרה לתפריט הראשי.',
        extraBlocked,
        'NEW_ORDER',
      );
    }
  }

  // Check interactive sub-route button first (e.g. subbtn_4_btn_branches_all or product card)
  const subBtnHit = resolveCloudSubButtonMatch(buttonId, liveConfig, MENU_STAGE_4.id);
  if (subBtnHit) {
    const isProdCard =
      subBtnHit.button.kind === 'product_card' || Boolean(subBtnHit.button.productCard);
    const replyText = isProdCard
      ? buildCloudProductCardCaption(subBtnHit.button.productCard || DEFAULT_PRODUCT_CARD_AD700)
      : subBtnHit.button.replyText || subBtnHit.button.label || '';
    const imgUrls = resolveCloudSubButtonImageUrls(subBtnHit.button);
    if (imgUrls.length > 0) {
      const firstRes = await sendCloudImageWithCaption(from, {
        candidates: [imgUrls[0]],
        caption: replyText,
        productLabel: subBtnHit.button.productCard?.name || subBtnHit.button.label || 'סניפי ח. סבן',
        extraBlocked,
        nextStage: isProdCard ? 'PRODUCT_CARD' : subBtnHit.stage,
      });
      if (isProdCard && firstRes.sent) {
        await sendCloudProductCardFollowUpButtons(
          from,
          subBtnHit.button.productCard || DEFAULT_PRODUCT_CARD_AD700,
          extraBlocked,
        );
      }
      for (let i = 1; i < imgUrls.length; i++) {
        const lbl = imgUrls[i].includes('talmed')
          ? 'סניף התלמיד 6, הוד השרון'
          : imgUrls[i].includes('harash')
            ? 'סניף החרש 10, הוד השרון'
            : 'סניף ח. סבן';
        await sendCloudImageWithCaption(from, {
          candidates: [imgUrls[i]],
          caption: `📸 *${lbl}*`,
          productLabel: lbl,
          extraBlocked,
          nextStage: subBtnHit.stage,
        });
      }
      return firstRes;
    }
    const textRes = await sendCloudText(
      from,
      replyText,
      extraBlocked,
      isProdCard ? 'PRODUCT_CARD' : subBtnHit.stage,
    );
    if (isProdCard && textRes.sent) {
      await sendCloudProductCardFollowUpButtons(
        from,
        subBtnHit.button.productCard || DEFAULT_PRODUCT_CARD_AD700,
        extraBlocked,
      );
    }
    return textRes;
  }

  const matched = resolveRouteMatch(buttonId, liveConfig);
  if (matched) {
    const routes =
      liveConfig.menuConfig?.routes && liveConfig.menuConfig.routes.length > 0
        ? liveConfig.menuConfig.routes
        : DEFAULT_ROUTES;
    const matchedRouteObj = routes.find(
      (r) => r.stage === matched.stage || (matched.stage === MENU_STAGE_4.id && String(r.key || '').trim() === '4'),
    );

    let mainRes: CloudSendResult;
    if (matched.imageUrl) {
      mainRes = await sendCloudImageWithCaption(from, {
        candidates: [matched.imageUrl],
        caption: matched.replyText,
        productLabel: matched.stage === MENU_STAGE_4.id ? 'מוקדי קשר וחיוג ח. סבן' : matched.stage,
        extraBlocked,
        nextStage: matched.stage,
      });
    } else {
      mainRes = await sendCloudText(from, matched.replyText, extraBlocked, matched.stage);
    }
    if (mainRes.sent && getCloudSubQuestionsForRoute(matchedRouteObj).length > 0) {
      await sendCloudSubQuestionPrompt(from, matchedRouteObj, extraBlocked);
    }
    return mainRes;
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
  sharedLocation?: SharedLocationData | null,
  contactDoc?: CloudContactMemoryDoc | null,
): Promise<string | null> {
  const keys = (process.env.GEMINI_API_KEY || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  if (!keys.length) return null;

  const personalOnly = isPersonalOnlyCloudContact(contactDoc);
  let storedSharedLocation: SharedLocationData | null =
    !personalOnly ? sharedLocation || contactDoc?.conversation_state?.sharedLocation || null : null;

  if (!personalOnly && !storedSharedLocation) {
    try {
      const convSnap = await db.collection('conversations').doc(convId).get();
      const convLoc = convSnap.data()?.sharedLocation as SharedLocationData | undefined;
      if (convLoc?.mapsUrl) {
        storedSharedLocation = convLoc;
      }
    } catch {
      // Ignore optional location fetch error
    }
  }

  let historyTurns: Array<{role: 'user' | 'model'; parts: Array<{text: string}>}> = [];
  if (contactDoc?.recent_turns?.length) {
    historyTurns = contactDoc.recent_turns.slice(-12).map((t) => ({
      role: t.role === 'assistant' ? 'model' : 'user',
      parts: [{text: t.mediaSummary ? `${t.text} (${t.mediaSummary})` : t.text}],
    }));
  } else {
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
  }

  const lastTurn = historyTurns[historyTurns.length - 1];
  if (!lastTurn || lastTurn.role !== 'user' || lastTurn.parts[0]?.text !== inboundText) {
    historyTurns.push({role: 'user', parts: [{text: inboundText}]});
  }

  const systemText = personalOnly
    ? [
        'את נועה, העוזרת האישית של ראמי מסארווה. כרגע את משוחחת בהקשר אישי/משפחתי פרטי.',
        contactDoc?.identity?.isMom
          ? '- את משוחחת עם אמא של ראמי: עני בחום, בכבוד ובפשטות. לעולם אל תשאלי על חברה, אתר בנייה או חומרים, ואל תציגי תפריט הזמנות.'
          : '- את משוחחת עם חבר אישי של ראמי: עני בחום, בגובה העיניים ובטבעיות, בלי תפריט חומרי בניין או בקשת פרטי חברה.',
        '- מניעת זליגה: לעולם אל תאזכרי נתוני לקוחות, הזמנות סבן או מידע עסקי.',
        '--- זיכרון אישי מתמשך ---',
        JSON.stringify({
          identity: {
            phoneKey: contactDoc?.phoneKey,
            displayName: contactDoc?.identity?.displayName || customerName || '',
            role: contactDoc?.identity?.role,
            tier: contactDoc?.identity?.tier,
            isMom: Boolean(contactDoc?.identity?.isMom),
            isFriend: Boolean(contactDoc?.identity?.isFriend),
          },
          personal_context: contactDoc?.personal_context || {},
          conversation_state: {
            stage: contactDoc?.conversation_state?.stage || 'PERSONAL',
            lastIntent: contactDoc?.conversation_state?.lastIntent || '',
            lastSeenAt: contactDoc?.conversation_state?.lastSeenAt || '',
            messageCount: contactDoc?.conversation_state?.messageCount || 0,
          },
        }),
      ].join('\n\n')
    : [
        liveConfig.systemPrompt ||
          'את נועה, הסדרנית הדיגיטלית של ח. סבן חומרי בניין (1994) בהוד השרון, בניהולו של ראמי מסארווה. עני בעברית ברורה, חמה, אדיבה ומקצועית.',
        liveConfig.runtimeRules || '',
        `--- פרטי שיחה, קליטת שטח וכרטיס עסקי ---\nטלפון: ${phone}\nשם פונה: ${contactDoc?.identity?.displayName || customerName || 'לא ידוע'}\nמסלול נוכחי: ${currentStage || contactDoc?.conversation_state?.stage || 'ROOT'}\n${
          storedSharedLocation
            ? `מיקום שטח משותף (כתובת אתר מאומתת לשיגור): ${storedSharedLocation.summary}`
            : 'מיקום שטח משותף: לא סופק עדיין'
        }\nכרטיס עסקי מתמשך: ${JSON.stringify(contactDoc?.business_context || {})}\nאם התקבל פענוח הקלטה או תמונה (רשימת קבלן/מוצר), סכמי ללקוח את הפריטים והכמויות שזוהו ואשרי האם נדרש מנוף או פריקה ידנית. אם יש מיקום שטח משותף, השתמשי בו אוטומטית ככתובת האתר בלי לבקש שוב. לעולם אל תדביקי כתובת URL של תמונה בתוך טקסט ההודעה — כשהלקוח מבקש מוצר או תמונת מוצר, השרת מצרף את תמונת המוצר אוטומטית כקובץ מדיה וכל שעלייך לעשות הוא לכתוב כיתוב קצר וברור (שם מוצר, משקל/אריזה והצעה להמשך הזמנה). אם הלקוח מבקש מחיר או נציג, אשרי שהפנייה מועברת לראמי.`,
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
            generationConfig: {temperature, maxOutputTokens: 650},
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

// ==============================================================================
// חבילת קליטת השטח בענן: Debounce 2.5s, פענוח קול/תמונה מ-Graph API ומיקום
// ==============================================================================
const DEBOUNCE_WINDOW_MS = 2500;

interface CloudDebounceItem {
  action: PendingCloudAction;
  resolve: (result: {coalesced: boolean; mergedAction?: PendingCloudAction; mergedText: string; mediaFailures: Array<'audio' | 'image'>; hasReadable: boolean}) => void;
}

interface CloudDebounceEntry {
  timer: ReturnType<typeof setTimeout>;
  items: CloudDebounceItem[];
}

const debounceQueues = new Map<string, CloudDebounceEntry>();

function parse_shared_location(msg: MetaWebhookMessage): SharedLocationData | null {
  const loc = msg.location;
  if (!loc || loc.latitude == null || loc.longitude == null) return null;
  const lat = Number(loc.latitude);
  const lng = Number(loc.longitude);
  if (Number.isNaN(lat) || Number.isNaN(lng)) return null;
  const latitude = Number(lat.toFixed(6));
  const longitude = Number(lng.toFixed(6));
  const name = String(loc.name || '').trim();
  const address = String(loc.address || '').trim();
  const mapsUrl = `https://maps.google.com/?q=${latitude},${longitude}`;
  const label = [name, address].filter(Boolean).join(' - ') || 'מיקום שטח משותף';
  return {
    latitude,
    longitude,
    name,
    address,
    label,
    mapsUrl,
    summary: `${label} | נ.צ.: ${latitude}, ${longitude} | מפה: ${mapsUrl}`,
  };
}

async function downloadMetaCloudMedia(
  mediaId: string,
): Promise<{base64: string; mimeType: string} | null> {
  const cfg = getCloudApiConfig();
  if (!cfg.ready || !mediaId) return null;

  try {
    const metaRes = await fetch(`https://graph.facebook.com/${cfg.version}/${encodeURIComponent(mediaId)}`, {
      headers: {Authorization: `Bearer ${cfg.accessToken}`},
      signal: AbortSignal.timeout(8000),
    });
    if (!metaRes.ok) {
      console.warn('Meta media metadata error HTTP', metaRes.status);
      return null;
    }
    const metaJson = (await metaRes.json()) as {url?: string; mime_type?: string};
    if (!metaJson.url) return null;

    const fileRes = await fetch(metaJson.url, {
      headers: {Authorization: `Bearer ${cfg.accessToken}`},
      signal: AbortSignal.timeout(12000),
    });
    if (!fileRes.ok) {
      console.warn('Meta media binary download HTTP', fileRes.status);
      return null;
    }
    const arrayBuf = await fileRes.arrayBuffer();
    const base64 = Buffer.from(arrayBuf).toString('base64');
    const mimeType = String(metaJson.mime_type || fileRes.headers.get('content-type') || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();
    return {base64, mimeType};
  } catch (err) {
    console.warn('Meta media download exception:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function decodeCloudMediaWithGemini(
  media: {base64: string; mimeType: string},
  kind: 'audio' | 'image',
  caption: string,
  liveConfig: LiveNoaConfig,
): Promise<string | null> {
  const keys = (process.env.GEMINI_API_KEY || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  if (!keys.length) return null;

  const model = liveConfig.brainModel || 'gemini-2.5-flash';
  const prompt =
    kind === 'audio'
      ? [
          'תמלל במדויק את ההקלטה הקולית (עברית או ערבית — תרגם וסכם בעברית ברורה).',
          'חלץ מתוך ההקלטה בצורה מסודרת: פריטים וכמויות, כתובת יעד/מיקום, ודרישת פריקה (מנוף / ידני) או מועד אספקה.',
          'החזר: 1) תמלול מלא, 2) סיכום קצר של הפריטים והכתובת.',
        ].join('\n')
      : [
          'נתח את התמונה עבור ח. סבן חומרי בניין (1994):',
          '1. אם זו רשימת חומרים בכתב יד ממחברת קבלן או תעודת משלוח — תעתק כל שורה, שם חומר וכמות בצורה מדויקת.',
          '2. אם זה צילום מוצר/בלה/שק/מק"ט — זהה את שם המוצר, האריזה או המק"ט להצלבה מול מילון_לוגסטי.',
          caption ? `כיתוב מצורף: "${caption}"` : '',
        ]
          .filter(Boolean)
          .join('\n');

  for (const key of keys) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${key}`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {text: prompt},
                  {inlineData: {mimeType: media.mimeType, data: media.base64}},
                ],
              },
            ],
            generationConfig: {temperature: 0.2, maxOutputTokens: 700},
          }),
        },
      );
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        console.warn(`Cloud Gemini media decode HTTP ${res.status}:`, errTxt.slice(0, 200));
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
      console.warn('Cloud Gemini media decode error:', err instanceof Error ? err.message : err);
    }
  }
  return null;
}

function flushCloudDebounceQueue(chatId: string) {
  const entry = debounceQueues.get(chatId);
  if (!entry) return;
  debounceQueues.delete(chatId);

  const items = entry.items;
  if (!items.length) return;

  const textParts: string[] = [];
  const mediaFailures: Array<'audio' | 'image'> = [];
  let latestLocation: SharedLocationData | null = null;
  let hasReadable = false;

  for (const item of items) {
    const a = item.action;
    if (a.sharedLocation) {
      latestLocation = a.sharedLocation;
    }
    if (a.mediaDecodeFailed) {
      mediaFailures.push(a.mediaDecodeFailed);
    }
    if (a.hasReadableMediaOrText !== false) {
      hasReadable = true;
    }
    if (a.inboundText) {
      textParts.push(a.inboundText);
    }
  }

  const lastIndex = items.length - 1;
  for (let i = 0; i < lastIndex; i += 1) {
    items[i].resolve({
      coalesced: true,
      mergedText: '',
      mediaFailures: [],
      hasReadable: false,
    });
  }

  const winner = items[lastIndex];
  const mergedAction: PendingCloudAction = {
    ...winner.action,
    inboundText: textParts.join('\n\n').trim() || winner.action.inboundText,
    sharedLocation: latestLocation || winner.action.sharedLocation || null,
  };

  winner.resolve({
    coalesced: false,
    mergedAction,
    mergedText: mergedAction.inboundText,
    mediaFailures,
    hasReadable,
  });
}

function enqueueCloudDebounceAction(action: PendingCloudAction): Promise<{
  coalesced: boolean;
  mergedAction?: PendingCloudAction;
  mergedText: string;
  mediaFailures: Array<'audio' | 'image'>;
  hasReadable: boolean;
}> {
  if (action.bypassDebounce) {
    return Promise.resolve({
      coalesced: false,
      mergedAction: action,
      mergedText: action.inboundText,
      mediaFailures: action.mediaDecodeFailed ? [action.mediaDecodeFailed] : [],
      hasReadable: action.hasReadableMediaOrText !== false,
    });
  }

  const chatId = action.convId || action.to;
  return new Promise((resolve) => {
    const existing = debounceQueues.get(chatId);
    if (existing?.timer) {
      clearTimeout(existing.timer);
    }
    const items = existing ? existing.items : [];
    items.push({action, resolve});
    const timer = setTimeout(() => {
      flushCloudDebounceQueue(chatId);
    }, DEBOUNCE_WINDOW_MS);
    debounceQueues.set(chatId, {timer, items});
  });
}

function isRamiCloudSender(e164Phone: string, liveConfig: LiveNoaConfig): boolean {
  const ramiPhones = Array.from(
    new Set([
      '972508861080',
      '0508861080',
      '140901368230048',
      ...(liveConfig.routingConfig?.ramiPhones || []),
    ]),
  );
  const phoneDigits = e164Phone.replace(/\D/g, '');
  return ramiPhones.some((p) => {
    const d = String(p || '').replace(/\D/g, '');
    return d && (d === phoneDigits || (d.length >= 9 && phoneDigits.endsWith(d.slice(-9))));
  });
}

function isImmediateControlText(text: string, e164Phone: string, liveConfig: LiveNoaConfig): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (/^(?:זיקית|תפקיד)\s+\S+$|^(?:איפוס זיקית|זיקית איפוס|מצב זיקית)$/i.test(clean)) {
    return true;
  }
  const norm = clean.toLowerCase().replace(/[,;?!.״"']+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!isRamiCloudSender(e164Phone, liveConfig)) return false;
  return (
    norm.includes('השתקה') ||
    norm.includes('ביטול השתקה') ||
    norm.includes('שחרר השתקה') ||
    norm.includes('חזרי לענות') ||
    norm === 'unmute' ||
    norm === 'מצב' ||
    norm === 'סטטוס' ||
    norm === 'דוח' ||
    norm === 'דוח יומי' ||
    norm === 'סיכום יומי' ||
    norm === 'נועה דוח' ||
    norm.startsWith('נועה')
  );
}

const CLOUD_ONESIGNAL_APP_ID = String(
  process.env.ONESIGNAL_APP_ID || '84b888ea-c334-4529-abb4-5616fbaa6f5c',
).trim();
const cloudPushDedupMap = new Map<string, number>();

function isCloudSystemOrMenuNoise(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/^\[הודעת טקסט ריקה\]$/i.test(s)) return true;
  if (/תפריט\s*ראשי|בחר\s*מסלול|השב\s*\*?0️⃣?\*?.*תפריט/i.test(s) && s.length > 80) return true;
  if (/ברוך הבא ל-\*?ח\.\s*סבן/i.test(s) && s.length > 60) return true;
  return false;
}

async function sendCloudOneSignalPushToRami(params: {
  title: string;
  message: string;
  dedupKey: string;
  category: string;
  data?: Record<string, unknown>;
}): Promise<void> {
  let restApiKey = String(process.env.ONESIGNAL_REST_API_KEY || '').trim();
  if ((restApiKey.startsWith('"') && restApiKey.endsWith('"')) || (restApiKey.startsWith("'") && restApiKey.endsWith("'"))) {
    restApiKey = restApiKey.slice(1, -1).trim();
  }
  if (!restApiKey || !CLOUD_ONESIGNAL_APP_ID) return;

  let authScheme: 'Key' | 'Basic' = restApiKey.startsWith('os_v2_') ? 'Key' : 'Basic';
  if (/^key\s+/i.test(restApiKey)) {
    authScheme = 'Key';
    restApiKey = restApiKey.replace(/^key\s+/i, '').trim();
  } else if (/^basic\s+/i.test(restApiKey)) {
    authScheme = 'Basic';
    restApiKey = restApiKey.replace(/^basic\s+/i, '').trim();
  }

  const now = Date.now();
  if (cloudPushDedupMap.size > 200) {
    for (const [k, ts] of cloudPushDedupMap.entries()) {
      if (now - ts > 30_000) cloudPushDedupMap.delete(k);
    }
  }
  const prev = cloudPushDedupMap.get(params.dedupKey);
  if (prev && now - prev < 30_000) return;
  cloudPushDedupMap.set(params.dedupKey, now);

  const targets = String(
    process.env.ONESIGNAL_TARGET_EXTERNAL_IDS || 'rami_owner,972508861080,140901368230048',
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const postPush = async (targeting: Record<string, unknown>, schemeOverride?: 'Key' | 'Basic') => {
    const scheme = schemeOverride || authScheme;
    const res = await fetch('https://api.onesignal.com/notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `${scheme} ${restApiKey}`,
      },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        app_id: CLOUD_ONESIGNAL_APP_ID,
        target_channel: 'push',
        headings: {he: params.title.slice(0, 140), en: params.title.slice(0, 140)},
        contents: {he: params.message.slice(0, 480), en: params.message.slice(0, 480)},
        data: {category: params.category, ...(params.data || {})},
        ...targeting,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      recipients?: number;
      errors?: unknown;
    };
    return {ok: res.ok, status: res.status, json};
  };

  try {
    const initialTargeting =
      targets.length > 0
        ? {include_aliases: {external_id: targets}}
        : {included_segments: ['Total Subscriptions']};
    let out = await postPush(initialTargeting);
    if (!out.ok && (out.status === 401 || out.status === 403) && !restApiKey.startsWith('os_v2_')) {
      out = await postPush(initialTargeting, authScheme === 'Basic' ? 'Key' : 'Basic');
    }
    const errTxt = JSON.stringify(out.json?.errors || '');
    if (
      out.ok &&
      targets.length > 0 &&
      (!out.json?.id || Number(out.json?.recipients || 0) === 0 || /not subscribed/i.test(errTxt)) &&
      process.env.ONESIGNAL_STRICT_EXTERNAL_ID !== 'true'
    ) {
      await postPush({included_segments: ['Total Subscriptions']});
    }
  } catch (err) {
    console.warn('Cloud OneSignal push error:', err instanceof Error ? err.message : err);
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

async function resolveInboundContent(
  msg: MetaWebhookMessage,
  liveConfig: LiveNoaConfig,
): Promise<{
  text: string;
  sharedLocation: SharedLocationData | null;
  mediaDecodeFailed?: 'audio' | 'image';
  hasReadableMediaOrText: boolean;
}> {
  if (msg.type === 'location') {
    const loc = parse_shared_location(msg);
    if (loc) {
      return {
        text: `📍 [מיקום שטח משותף]: ${loc.summary}`,
        sharedLocation: loc,
        hasReadableMediaOrText: true,
      };
    }
    return {
      text: '[מיקום משותף]',
      sharedLocation: null,
      hasReadableMediaOrText: true,
    };
  }

  if (msg.type === 'audio' && msg.audio?.id) {
    const media = await downloadMetaCloudMedia(msg.audio.id);
    if (media) {
      const decoded = await decodeCloudMediaWithGemini(media, 'audio', '', liveConfig);
      if (decoded) {
        return {
          text: `🎤 [תמלול ופירוש הקלטה קולית]:\n${decoded}`,
          sharedLocation: null,
          hasReadableMediaOrText: true,
        };
      }
    }
    return {
      text: '[הודעה קולית - לא פוענחה אוטומטית]',
      sharedLocation: null,
      mediaDecodeFailed: 'audio',
      hasReadableMediaOrText: false,
    };
  }

  if (msg.type === 'image' && msg.image?.id) {
    const caption = (msg.image?.caption || '').trim();
    const media = await downloadMetaCloudMedia(msg.image.id);
    if (media) {
      const decoded = await decodeCloudMediaWithGemini(media, 'image', caption, liveConfig);
      if (decoded) {
        return {
          text: `🖼️ [פענוח תמונת שטח/רשימה]:\n${decoded}${caption ? `\nכיתוב מצורף: ${caption}` : ''}`,
          sharedLocation: null,
          hasReadableMediaOrText: true,
        };
      }
    }
    return {
      text: caption ? `[תמונה] ${caption}` : '[תמונה - לא פוענחה אוטומטית]',
      sharedLocation: null,
      mediaDecodeFailed: caption ? undefined : 'image',
      hasReadableMediaOrText: Boolean(caption),
    };
  }

  switch (msg.type) {
    case 'text':
      return {
        text: (msg.text?.body || '').trim() || '[הודעת טקסט ריקה]',
        sharedLocation: null,
        hasReadableMediaOrText: Boolean((msg.text?.body || '').trim()),
      };
    case 'button':
      return {
        text: (msg.button?.text || '').trim() || '[לחיצה על כפתור]',
        sharedLocation: null,
        hasReadableMediaOrText: true,
      };
    case 'interactive':
      return {
        text:
          msg.interactive?.button_reply?.title ||
          msg.interactive?.list_reply?.title ||
          '[תגובה אינטראקטיבית]',
        sharedLocation: null,
        hasReadableMediaOrText: true,
      };
    case 'video':
      return {
        text: msg.video?.caption ? `[וידאו] ${msg.video.caption}` : '[וידאו]',
        sharedLocation: null,
        hasReadableMediaOrText: Boolean(msg.video?.caption),
      };
    case 'document':
      return {
        text: msg.document?.filename
          ? `[קובץ: ${msg.document.filename}]`
          : msg.document?.caption
            ? `[קובץ] ${msg.document.caption}`
            : '[קובץ מצורף]',
        sharedLocation: null,
        hasReadableMediaOrText: true,
      };
    case 'sticker':
      return {text: '[מדבקה]', sharedLocation: null, hasReadableMediaOrText: true};
    default:
      return {
        text: `[הודעה מסוג ${msg.type || 'לא ידוע'}]`,
        sharedLocation: null,
        hasReadableMediaOrText: true,
      };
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
        const inboundResolved = await resolveInboundContent(msg, liveConfig);
        const text = inboundResolved.text.slice(0, 4096);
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
        const cleanBodyNoKeycap = cleanBody.replace(/[\uFE0F\u20E3]/g, '').trim();
        const stage4ZeroCheck = !isButtonReply && cleanBody ? handleStage4AndZero(cleanBody) : null;
        const isMenuGreeting = Boolean(
          stage4ZeroCheck?.backToMenu ||
            (cleanBodyNoKeycap &&
              /^(?:0|תפריט|התחל|חזור|חזרה|ראשי|שלום|היי|הי|אהלן|בוקר טוב|צהריים טובים|ערב טוב|סבן)$/i.test(
                cleanBodyNoKeycap,
              )),
        );
        const digitRouteMatch =
          !isButtonReply && !isMenuGreeting && cleanBody
            ? resolveRouteMatch(cleanBody, liveConfig)
            : null;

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
            ...(inboundResolved.sharedLocation ? {sharedLocation: inboundResolved.sharedLocation} : {}),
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
            ...(inboundResolved.sharedLocation ? {sharedLocation: inboundResolved.sharedLocation} : {}),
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
              : inboundResolved.sharedLocation
                ? `מיקום שטח (${inboundResolved.sharedLocation.mapsUrl}) מ-${e164Phone}`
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
            ...(inboundResolved.sharedLocation ? {sharedLocation: inboundResolved.sharedLocation} : {}),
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
            ...(inboundResolved.sharedLocation ? {sharedLocation: inboundResolved.sharedLocation} : {}),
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

        const contactDoc = await loadOrInitCloudContactMemory(
          db,
          fieldValue,
          msg.from,
          contactName,
          targetOwnerId,
          liveConfig,
          inboundResolved.sharedLocation,
        );
        if (contactDoc.identity.isHarel) continue;

        const personalOnly = isPersonalOnlyCloudContact(contactDoc);
        const effectiveStage = currentStage || contactDoc.conversation_state?.stage;
        const effectiveLoc =
          inboundResolved.sharedLocation || contactDoc.conversation_state?.sharedLocation || null;
        const immediateControl = isImmediateControlText(text, e164Phone, liveConfig);

        const isOwnerControlOrChameleon =
          isRamiCloudSender(e164Phone, liveConfig) &&
          (immediateControl || /^(?:זיקית|תפקיד)\s+\S+$|^(?:איפוס זיקית|זיקית איפוס|מצב זיקית)$/i.test(text));
        const isMutedChat = Boolean(contactDoc.conversation_state?.isMuted);

        if (
          !liveConfig.allMuted &&
          !isMutedChat &&
          !isOwnerControlOrChameleon &&
          !isCloudSystemOrMenuNoise(text)
        ) {
          const senderLabel = contactDoc.identity.displayName || rawContactName || e164Phone;
          const isRamiDirectInquiry =
            !personalOnly &&
            (interactiveMeta.actionId === 'menu_rami' ||
              digitRouteMatch?.stage === 'RAMI_PRIVATE' ||
              effectiveStage === 'RAMI_PRIVATE' ||
              /פנייה\s*לראמי|לדבר\s*עם\s*ראמי|העברה\s*לראמי|נציג|דחוף/i.test(text));
          const pushTitle = personalOnly
            ? contactDoc.identity.isMom
              ? '❤️ הודעה מאמא לראמי'
              : `💬 הודעה אישית אל ראמי · ${senderLabel}`
            : isRamiDirectInquiry
              ? `🤝 פנייה לראמי מווטסאפ · ${senderLabel}`
              : `📥 פנייה עסקית מווטסאפ · ${senderLabel}`;
          await sendCloudOneSignalPushToRami({
            title: pushTitle,
            message: `${e164Phone}: ${text.replace(/\s+/g, ' ').slice(0, 220)}`,
            dedupKey: `wa_cloud:${wamid}`,
            category: personalOnly
              ? 'whatsapp_personal'
              : isRamiDirectInquiry
                ? 'handoff'
                : 'whatsapp_business',
            data: {
              phone: e164Phone,
              convId: targetConvId,
              stage: effectiveStage || 'ROOT',
              personalOnly,
            },
          });
        }

        if (isMutedChat) {
          continue;
        }

        if (isButtonReply && interactiveMeta.actionId) {
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'button',
            buttonId: interactiveMeta.actionId,
            customerName: rawContactName || contactDoc.identity.displayName || null,
            inboundText: text,
            currentStage: effectiveStage,
            sharedLocation: effectiveLoc,
            contactDoc,
            personalOnly,
            bypassDebounce: true,
          });
        } else if (!personalOnly && isMenuGreeting && !debounceQueues.has(targetConvId)) {
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'welcome',
            customerName: rawContactName || contactDoc.identity.displayName || null,
            inboundText: text,
            currentStage: 'ROOT',
            sharedLocation: effectiveLoc,
            contactDoc,
            personalOnly: false,
            bypassDebounce: true,
          });
        } else if (
          !personalOnly &&
          !debounceQueues.has(targetConvId) &&
          resolveCloudSubButtonMatch(text, liveConfig, effectiveStage)
        ) {
          const subHit = resolveCloudSubButtonMatch(text, liveConfig, effectiveStage)!;
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'button',
            buttonId: `subbtn_${subHit.routeKey}_${subHit.button.id || ''}`,
            customerName: rawContactName || contactDoc.identity.displayName || null,
            inboundText: text,
            currentStage: effectiveStage,
            sharedLocation: effectiveLoc,
            contactDoc,
            personalOnly: false,
            bypassDebounce: true,
          });
        } else if (
          !personalOnly &&
          digitRouteMatch &&
          (digitRouteMatch.stage === MENU_STAGE_4.id || !effectiveStage || effectiveStage === 'ROOT') &&
          !debounceQueues.has(targetConvId)
        ) {
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'button',
            buttonId: digitRouteMatch.buttonId,
            customerName: rawContactName || contactDoc.identity.displayName || null,
            inboundText: text,
            currentStage: effectiveStage,
            sharedLocation: effectiveLoc,
            contactDoc,
            personalOnly: false,
            bypassDebounce: true,
          });
        } else {
          pendingCloudActions.push({
            to: msg.from,
            e164Phone,
            convId: targetConvId,
            ownerId: targetOwnerId,
            kind: 'ai_or_fallback',
            customerName: rawContactName || contactDoc.identity.displayName || null,
            inboundText: text,
            currentStage: effectiveStage,
            sharedLocation: effectiveLoc,
            contactDoc,
            personalOnly,
            mediaDecodeFailed: inboundResolved.mediaDecodeFailed,
            hasReadableMediaOrText: inboundResolved.hasReadableMediaOrText,
            bypassDebounce: immediateControl,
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
  } else if (pendingCloudActions.length > 0) {
    const debouncedResults = await Promise.all(
      pendingCloudActions.map((act) => enqueueCloudDebounceAction(act)),
    );

    for (const itemRes of debouncedResults) {
      if (itemRes.coalesced || !itemRes.mergedAction) continue;
      const act = itemRes.mergedAction;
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
        } else if (!itemRes.hasReadable && itemRes.mediaFailures.length > 0) {
          const isVoice = itemRes.mediaFailures.includes('audio');
          sendResult = await sendCloudText(
            act.to,
            isVoice
              ? '🎤 קיבלתי את ההודעה הקולית, אך לא הצלחתי לפענח אותה אוטומטית כרגע.\n👉 תוכל לכתוב לי במשפט קצר את החומרים, הכמויות והכתובת?'
              : '🖼️ קיבלתי את התמונה, אך לא הצלחתי לקרוא את פרטיה אוטומטית כרגע.\n👉 תוכל לכתוב לי בקצרה את שם המוצר או רשימת החומרים?',
            extraBlocked,
            act.currentStage,
          );
        } else {
          const mergedInbound = itemRes.mergedText || act.inboundText;
          const cleanOwnerNorm = mergedInbound.toLowerCase().replace(/[,;?!.״"']+/g, ' ').replace(/\s+/g, ' ').trim();
          const isOwner = isRamiCloudSender(act.e164Phone, liveConfig);

          if (isOwner && (cleanOwnerNorm === 'דוח יומי' || cleanOwnerNorm === 'דוח' || cleanOwnerNorm === 'סיכום יומי' || cleanOwnerNorm === 'נועה דוח' || cleanOwnerNorm === 'סטטוס' || cleanOwnerNorm === 'מצב')) {
            const reportReply = [
              '📊 *דוח ערוץ בעלים — נועה AI (Cloud API)*',
              '━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
              `• *מספר מאומת:* ${act.e164Phone}`,
              `• *מצב זמינות:* ${liveConfig.allMuted ? 'מושתק ⛔' : 'פעיל 🟢'}`,
              `• *מודל AI:* ${liveConfig.brainModel || 'gemini-2.5-flash'}`,
              '• *תמיכת כלים ומחירים:* השרת המקומי (+972508861080 / 140901368230048@lid) מריץ את מנוע הכלים המלא + "זיקית קבלן".',
              '👉 שלח כל שאלה או פתח את מרכז הידע הנייד לדוח מלא.',
            ].join('\n');
            sendResult = await sendCloudText(act.to, reportReply, extraBlocked, act.currentStage);
          } else {
            const aiReply = await generateNoaGeminiReply(
              db,
              act.convId,
              liveConfig,
              act.customerName,
              act.e164Phone,
              act.currentStage,
              mergedInbound,
              act.sharedLocation,
              act.contactDoc,
            );
          if (aiReply) {
            const {cleanText, extractedUrls} = extractAndStripCloudImageUrls(aiReply);
            let productCandidates = [...extractedUrls];
            let productLabel = '';
            let defaultCaption = '';

            if (!act.personalOnly) {
              const wantsProductPhoto =
                /^(?:מוצר|מילון\s*לוגסטי|פרטי\s*מוצר)\s+/i.test(mergedInbound) ||
                /תמונה|תשלח|תשלחי|צילום|אריזה|פלסטומר|תרמוקיר|AD\s?\d{2,4}|\b\d{5,6}\b/i.test(mergedInbound);
              if (wantsProductPhoto || productCandidates.length > 0) {
                const poolUrls = resolveCloudMediaPoolMatches(`${mergedInbound} ${cleanText}`, liveConfig);
                const catalogHit = await lookupCloudCatalogProductImage(mergedInbound);
                productCandidates = Array.from(new Set([...poolUrls, ...catalogHit.urls, ...productCandidates]));
                productLabel = catalogHit.productLabel || '';
                defaultCaption = catalogHit.defaultCaption || '';
              }
            }

            if (productCandidates.length > 0) {
              sendResult = await sendCloudImageWithCaption(act.to, {
                candidates: productCandidates,
                caption: cleanText || defaultCaption,
                productLabel: productLabel || 'מוצר',
                extraBlocked,
                nextStage: act.currentStage,
              });
            } else {
              sendResult = await sendCloudText(act.to, cleanText || aiReply, extraBlocked, act.currentStage);
            }
          } else if (act.personalOnly) {
            const personalFallback = act.contactDoc?.identity?.isMom
              ? '❤️ שלום אמא היקרה! הודעתך התקבלה והועברה מיד לראמי, הוא יחזור אלייך בהקדם האפשרי.'
              : `היי ${act.customerName || 'אחי'}! 👋 כאן נועה מהוואטסאפ של ראמי — העברתי לו את ההודעה שלך, במה אפשר לעזור?`;
            sendResult = await sendCloudText(act.to, personalFallback, extraBlocked, 'PERSONAL');
          } else if (act.sharedLocation) {
            sendResult = await sendCloudText(
              act.to,
              `📍 קיבלתי את מיקום השטח שלך (${act.sharedLocation.mapsUrl}) והכתובת נשמרה לסידור ✅\nכתוב לי בבקשה את רשימת החומרים והכמויות.`,
              extraBlocked,
              act.currentStage,
            );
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
        }

        await saveCloudContactTurns(db, fieldValue, act.contactDoc, {
          userText: itemRes.mergedText || act.inboundText,
          assistantText: sendResult.sent ? sendResult.previewText : undefined,
          stage: sendResult.nextStage || act.currentStage || (act.personalOnly ? 'PERSONAL' : 'ROOT'),
          intent: act.personalOnly ? 'PERSONAL_CHAT' : act.kind.toUpperCase(),
          sharedLocation: act.sharedLocation,
        });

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
            ...(sendResult.mediaUrl
              ? {
                  imageUrl: sendResult.mediaUrl.slice(0, 1024),
                  mediaUrl: sendResult.mediaUrl.slice(0, 1024),
                  caption: sendResult.previewText.slice(0, 1024),
                }
              : {}),
            timestampLabel: outTime,
            status: 'sent',
            deliveryChannelUsed: 'cloud',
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
