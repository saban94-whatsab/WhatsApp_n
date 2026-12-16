import {findWatchedOrderGroup} from '../data/watchedOrderGroups';
import {
  IntakeClassification,
  OrderExceptionType,
  OrderMonitorDoc,
  OrderMonitorStatus,
  OrderUnrecognizedItem,
  OrderVerifiedItem,
  WhatsappContactMemory,
} from '../types/noaWorkspace';
import {CatalogProductEntry} from './noaSimulatorEngine';
import {
  buildBridgeHeaders,
  formatDisplayPhone,
  isHttpsPageTargetingHttpLocal,
  normalizePhoneKey,
  resolveLocalBridgeUrl,
} from './firestoreWorkspace';
import {normalizeHebrewAndText} from './semanticConversationMemory';

export function formatIsraelClock(ms: number = Date.now()): string {
  const date = new Date(ms);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

export function formatIsraelTimeOnly(ms: number = Date.now()): string {
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

export function stripInvisibleDirectionMarks(raw = ''): string {
  return String(raw || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
}

export function normalizePhoneIL(raw = ''): string {
  const cleaned = stripInvisibleDirectionMarks(raw).trim();
  if (!cleaned || /@g\.us/i.test(cleaned)) return '';
  let digits = cleaned.replace(/@.*/, '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('9720') && digits.length >= 12) digits = `972${digits.slice(4)}`;
  else if (digits.startsWith('972')) digits = digits;
  else if (digits.startsWith('0') && digits.length >= 9) digits = `972${digits.slice(1)}`;
  else if (digits.length === 9 && digits.startsWith('5')) digits = `972${digits}`;
  return digits;
}

export function isStickerOrMediaOnlyText(rawText = ''): boolean {
  const clean = stripInvisibleDirectionMarks(rawText).trim();
  if (!clean) return false;
  if (isLikelyProductLine(clean)) return false;
  const lower = clean.toLowerCase();
  if (
    /^(?:\[(?:הודעת\s*)?(?:sticker|סטיקר|מדבקה|מדיה|image|audio|ptt|video|document|קובץ|תמונה|הקלטה)(?:[^\]]*)\]|(?:הודעת\s*)?(?:sticker|סטיקר|מדבקה|מדיה בלבד))$/i.test(
      lower,
    )
  ) {
    return true;
  }
  return /^\[(?:מדיה|sticker)\s*:[^\]]*\]$/i.test(lower);
}

export function isNormalizedOutputSelfLoop(
  rawText = '',
  opts: {allowComaxRawIngest?: boolean} = {},
): boolean {
  const clean = stripInvisibleDirectionMarks(rawText).trim();
  if (!clean) return false;
  const hasVerifiedSection = /פריטים\s*מאומתים\s*(?:\(\d+\s*שורות\))?\s*:/.test(clean);
  const hasComaxCustHeader = /מס[׳']?\s*לקוח\s*קומקס\s*:/.test(clean);
  const hasNormalizedPhoneHeader = /נייד\s*מנורמל\s*:/.test(clean);
  const hasIsraelTsHeader = /חותמת\s*זמן(?:\s*\([^)]+\))?\s*:/.test(clean);
  const hasBotCardMarkers =
    /קליטה ונרמול —|ניטור הזמנה ח\.\s*סבן|כרטיס הזמנה חדש לסידור|פריטים לא מזוהים\s*\/\s*לבדיקה\s*:|פקודות מהירות בווטסאפ\s*:|אושר ותועד בקומקס|תועדה להיסטוריה/.test(
      clean,
    );

  if (hasBotCardMarkers || (hasVerifiedSection && (hasComaxCustHeader || hasNormalizedPhoneHeader || hasIsraelTsHeader))) {
    return true;
  }
  if (!opts.allowComaxRawIngest && (hasVerifiedSection || (hasComaxCustHeader && hasIsraelTsHeader))) {
    return true;
  }
  return false;
}

const KNOWN_HEADER_SENDER_NAMES = new Set(['איתן']);

export function isSenderOrMetadataLine(
  line = '',
  extraSenderNames: string[] = [],
): boolean {
  const clean = stripInvisibleDirectionMarks(line)
    .replace(/^[•*\-–—]+\s*/, '')
    .trim();
  if (!clean) return true;
  if (/^[👤📱📞☎️🪪🏢🕒📌💬🧾👥🧭📍⚠️🟠🟢🪵✅📦🚚]/.test(clean)) return true;
  if (/@(?:lid|s\.whatsapp\.net|c\.us|g\.us)\b/i.test(clean)) return true;
  const compactPhone = clean.replace(/[\s\-()]/g, '');
  if (/^\+?972\d{8,10}$/.test(compactPhone)) return true;
  if (/^05\d[\s-]?\d{3}[\s-]?\d{4}$/.test(clean)) return true;
  if (/^0\d{1,2}[\s-]?\d{7}$/.test(clean)) return true;
  if (isStickerOrMediaOnlyText(clean)) return true;
  if (/^(?:שולח|איש\s*קשר|מזמין|מזהה\s*שולח)\s*[:\-]/i.test(clean) && !isLikelyProductLine(clean)) {
    return true;
  }
  const normalizedClean = normalizeHebrewAndText(clean);
  if (KNOWN_HEADER_SENDER_NAMES.has(normalizedClean)) return true;
  for (const sName of extraSenderNames) {
    const sNorm = normalizeHebrewAndText(sName);
    if (sNorm && normalizedClean === sNorm && !isLikelyProductLine(clean)) {
      return true;
    }
  }
  return false;
}

export interface NormalizedOrderDisplayInput {
  accountName?: string;
  customerId?: string;
  orderNumber?: string;
  senderName?: string;
  phone?: string;
  timestampIL?: string;
  items?: Array<{
    lineNumber?: number;
    sku?: string;
    productName?: string;
    name?: string;
    quantity?: number;
    unit?: string;
    unitOrDeposit?: string;
    depositNote?: string;
  }>;
}

export function formatNormalizedOrderForDisplay(order: NormalizedOrderDisplayInput = {}): string {
  const normPhone = order.phone ? normalizePhoneIL(order.phone) : '';
  const tsIL = order.timestampIL || formatIsraelClock(Date.now());
  const accountDisplay = order.accountName
    ? `${order.accountName}${
        order.senderName || normPhone
          ? ` (${[
              order.senderName ? `שולח: ${order.senderName}` : '',
              normPhone ? `נייד מנורמל: ${normPhone}` : '',
            ]
              .filter(Boolean)
              .join(' | ')})`
          : ''
      }`
    : '';
  const headerLines = [
    accountDisplay ? `לקוח / חשבון: ${accountDisplay}` : null,
    order.customerId ? `מס׳ לקוח קומקס: ${order.customerId}` : null,
    order.orderNumber ? `מס׳ הזמנה קומקס: ${order.orderNumber}` : null,
    !accountDisplay && normPhone ? `נייד מנורמל: ${normPhone}` : null,
    `חותמת זמן (שעון ישראל): ${tsIL} (Asia/Jerusalem)`,
  ].filter(Boolean);

  const items = order.items || [];
  const itemLines = items.map((item, idx) => {
    const lineNum = item.lineNumber || idx + 1;
    const skuPart = item.sku ? `[מק"ט ${item.sku}]` : '[ללא מק"ט]';
    const prodName = item.productName || item.name || 'מוצר';
    const qtyPart = item.quantity !== undefined ? `כמות: ${item.quantity}` : '';
    const unitOrDeposit =
      item.unitOrDeposit ||
      (item.depositNote && !/^ללא/i.test(item.depositNote)
        ? `${item.unit || ''} (${item.depositNote})`.trim()
        : item.unit || '');
    return `${lineNum}. ${skuPart} ${prodName}${qtyPart ? ` | ${qtyPart}` : ''}${
      unitOrDeposit ? ` | יחידה/פיקדון: ${unitOrDeposit}` : ''
    }`.trim();
  });

  return [...headerLines, '', `פריטים מאומתים (${items.length} שורות):`, ...itemLines].join('\n');
}

export interface LogisticsDictionaryItem {
  sku: string;
  name: string;
  unit: string;
  synonyms: string[];
  depositNote?: string;
}

export const LOGISTICS_SLANG_DICTIONARY: LogisticsDictionaryItem[] = [
  {
    sku: '56030',
    name: 'אקווה פריימר 16 ליטר',
    unit: 'דלי',
    synonyms: ['אקווה פריימר', 'פריימר אקווה', 'אקווה פריימר 16 ליטר', 'יסוד אקרילי נירלט'],
    depositNote: 'ללא',
  },
  {
    sku: '14008',
    name: 'פריימר 008 15 ק"ג תרמוקיר',
    unit: 'דלי',
    synonyms: ['פריימר 008', 'פריימר 008 תרמוקיר', 'תרמוקיר 008', 'pr 008'],
    depositNote: 'ללא',
  },
  {
    sku: '15761',
    name: 'SikaLatex Super 18L (מיכל מוסדי גדול 18 ליטר)',
    unit: "ג'ריקן",
    synonyms: ['sikalatex super 18l', 'sikalatex super', 'סיקה לטקס סופר 18', 'סיקה לטקס 18', 'לטקס סיקה 18'],
    depositNote: 'ללא',
  },
  {
    sku: '60060',
    name: 'משטח סבן פקדון',
    unit: "יח'",
    synonyms: [
      'משטח סבן פקדון',
      'משטח סבן פיקדון',
      'סבן פקדון',
      'סבן פיקדון',
      'משטח פקדון',
      'משטח סבן',
      'פיקדון משטח',
      'פקדון משטח',
      'משטח עץ תקני',
    ],
    depositNote: 'משטח סבן (40 שקים) (מק"ט 60060)',
  },
  {
    sku: '60002',
    name: 'שק גדול פקדון',
    unit: "יח'",
    synonyms: ['שק גדול פקדון', 'גדול פקדון', 'שק פקדון', 'פיקדון בלה', 'פקדון בלה', 'בלה 1:1'],
    depositNote: 'בלה (1:1 מק"ט 60002)',
  },
  {
    sku: 'CONT-SWAP',
    name: 'החלפת מכולת פסולת / אספקה מיוחדת',
    unit: 'מכולה',
    synonyms: ['החלפת מכולה', 'להחליף מכולה', 'החלפה מכולה', 'מכולה ריקה', 'פינוי מכולה', 'מכולה'],
    depositNote: 'בדיקת זכאות / סבב מכולות והזנת תעודה מול הסדרן וקומקס',
  },
  {
    sku: '10002',
    name: 'מלט אפור 25 ק"ג',
    unit: 'שק',
    synonyms: ['מלט', 'מלט אפור', 'צמנט', 'נשר', 'שק מלט', 'שקים מלט', 'اسمنت'],
    depositNote: 'משטח סבן (40 שקים) (מק"ט 60060)',
  },
  {
    sku: 'SAND-BULK',
    name: 'חול בניין / חול ים מסונן (בלה)',
    unit: 'בלה',
    synonyms: ['חול ים', 'חול בניין', 'חול מחצבה', 'חול', 'בלה חול', 'בלות חול', 'זיוזיף'],
    depositNote: 'בלה (1:1 מק"ט 60002)',
  },
  {
    sku: 'SUMSUM-B',
    name: 'באלה סומסום / חצץ (~1 טון)',
    unit: 'בלה',
    synonyms: ['סומסום', 'שומסום', 'שומשום', 'בלה סומסום', 'בלות סומסום', 'ביג בג', 'באלה'],
    depositNote: 'בלה (1:1 מק"ט 60002)',
  },
  {
    sku: 'TIT-BAG',
    name: 'טיט מוכן לריצוף/טיח (באלה / משטח)',
    unit: 'בלה',
    synonyms: ['טיט', 'בלה טיט', 'בלות טיט', 'טיט לריצוף', 'טיט מוכן'],
    depositNote: 'בלה (1:1 מק"ט 60002)',
  },
  {
    sku: 'AD700',
    name: 'פלסטומר AD700 טיח תרמי (25 ק״ג)',
    unit: 'שק',
    synonyms: ['ad700', 'ad 700', 'פלסטומר', 'תרמוקיר', 'טיח תרמי'],
    depositNote: 'משטח סבן (40 שקים) (מק"ט 60060)',
  },
  {
    sku: 'BG-BOND',
    name: 'דבק קרמיקה C2TE בי.ג׳י / ח. סבן (25 ק״ג)',
    unit: 'שק',
    synonyms: ['דבק קרמיקה', 'דבק פורצלן', 'דבק רצפים', 'c2te', 'בי גי', 'בי.גי'],
    depositNote: 'משטח סבן (40 שקים) (מק"ט 60060)',
  },
  {
    sku: 'BLK-20',
    name: 'בלוק בטון 20 תקני',
    unit: 'משטח',
    synonyms: ['בלוק 20', 'בלוקים 20', 'בלוק בטון', 'משטח בלוקים'],
    depositNote: 'משטח בלוקים (מק"ט 60006)',
  },
  {
    sku: 'BLK-10',
    name: 'בלוק בטון 10 למחיצות',
    unit: 'משטח',
    synonyms: ['בלוק 10', 'בלוקים 10', 'בלוק פנים'],
    depositNote: 'משטח בלוקים (מק"ט 60006)',
  },
  {
    sku: 'GYP-BOARD',
    name: 'לוח גבס לבן תקני (1.20x2.60)',
    unit: 'פלטה',
    synonyms: ['לוח גבס', 'לוחות גבס', 'פלטות גבס', 'גבס לבן'],
    depositNote: 'משטח גבס / ספייסרים בקומקס',
  },
  {
    sku: '15090',
    name: 'רוקבונד 28 ק"ג',
    unit: 'דלי',
    synonyms: ['רוקבונד', 'רוקבונד 28', 'רוק בונד'],
    depositNote: 'ללא',
  },
  {
    sku: '11500',
    name: 'חול שק',
    unit: 'שק',
    synonyms: ['חול שק', 'שק חול', 'שקי חול', 'חול בשק'],
    depositNote: 'משטח סבן (40 שקים) (מק"ט 60060)',
  },
  {
    sku: '55122',
    name: 'קלסימו 5 ק"ג',
    unit: 'שקית',
    synonyms: ['קלסימו', 'קלסימו 5', 'קלסימו x'],
    depositNote: 'ללא',
  },
  {
    sku: '15181',
    name: 'ריצופית אפור 181 25 ק"ג כרמית',
    unit: 'שק',
    synonyms: ['ריצופית', 'ריצופית אפור 181', 'ריצופית 181', 'כרמית 181'],
    depositNote: 'משטח סבן (40 שקים) (מק"ט 60060)',
  },
  {
    sku: '14980',
    name: 'אלסטוסיל לבן 25 ק"ג SE980',
    unit: 'שק',
    synonyms: ['אלסטוסיל', 'אלסטוסיל לבן', 'se980', 'אלסטוסיל se980'],
    depositNote: 'משטח סבן (40 שקים) (מק"ט 60060)',
  },
  {
    sku: '49110',
    name: "אבן משתלבת אפור 20/20/6 יח'",
    unit: "יח'",
    synonyms: ['אבן משתלבת', 'משתלבת אפור', '20/20/6', 'אבן משתלבת 20/20/6'],
    depositNote: 'משטח סבן (40 שקים) (מק"ט 60060)',
  },
  {
    sku: '18075',
    name: 'הובלת מנוף רמת גן-גבעתיים',
    unit: "יח'",
    synonyms: [
      'הובלת מנוף רמת גן-גבעתיים',
      'הובלת מנוף רמת גן גבעתיים',
      'הובלת מנוף רמת גן',
      'הובלת מנוף',
      'מנוף רמת גן גבעתיים',
    ],
    depositNote: 'הובלת מנוף',
  },
  {
    sku: 'MESH-8',
    name: 'רשת ברזל בניין 8 מ״מ',
    unit: "יח'",
    synonyms: ['רשת ברזל', 'ברזל זיון', 'רשת 8'],
    depositNote: 'ללא',
  },
];

export interface ExtractedOrderMetadata {
  normalizedPhone: string;
  displayPhone: string;
  senderName: string;
  companyName: string;
  accountName: string;
  customerId: string;
  orderNumber: string;
  timestampIL: string;
  targetSite: string;
  unloadingType: string;
  whatsappIds: string[];
  filteredMetaLines: string[];
  productLines: string[];
}

export function normalizeOrderUnitLabel(rawUnit: string): string {
  const clean = String(rawUnit || '')
    .trim()
    .replace(/[״"]/g, '"')
    .replace(/[׳']/g, "'");
  if (!clean) return "יח'";
  const lower = clean.toLowerCase();
  if (/^דלי(?:ים|י)?$/.test(lower)) return 'דלי';
  if (/^ג'?ריקנ?(?:ים|י)?$/.test(lower)) return "ג'ריקן";
  if (/^שק\s*גד(?:ול)?$|^שקי(?:ם)?\s*גדולים$/.test(lower)) return 'שק גד';
  if (/^שקית$|^שקיות$/.test(lower)) return 'שקית';
  if (/^שק(?:ים|י)?$/.test(lower)) return 'שק';
  if (/^ב(?:א)?ל(?:ה|ות|י)$/.test(lower)) return 'בלה';
  if (/^משטח(?:ים|י)?$/.test(lower)) return 'משטח';
  if (/^פלט(?:ה|ות)$/.test(lower)) return 'פלטה';
  if (/^יח(?:'|ידה|ידות)?$/.test(lower)) return "יח'";
  if (/^פח(?:ים)?$/.test(lower)) return 'פח';
  if (/^גליל(?:ים)?$/.test(lower)) return 'גליל';
  if (/^גלונ?(?:ים)?$/.test(lower)) return 'גלון';
  if (/^חבית$|^חביות$/.test(lower)) return 'חבית';
  if (/^קרטונ?(?:ים)?$/.test(lower)) return 'קרטון';
  if (/^חב(?:'|ילה|ילות)$/.test(lower)) return "חב'";
  if (/^מכול(?:ה|ות)$/.test(lower)) return 'מכולה';
  if (/^סט$/.test(lower)) return 'סט';
  if (/^ערכ(?:ה|ות)$/.test(lower)) return 'ערכה';
  return clean;
}

function normalizePhoneFromLine(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const phoneHit = s.match(/(?:\+?972[-\s]?|0)5\d[-\s]?\d{3}[-\s]?\d{4}/);
  if (phoneHit) {
    return normalizePhoneKey(phoneHit[0]);
  }
  const compactDigits = s.replace(/[^\d]/g, '');
  if (/^(?:9725\d{8}|05\d{8})$/.test(compactDigits)) {
    return normalizePhoneKey(compactDigits);
  }
  return '';
}

function isLikelyProductLine(line: string): boolean {
  if (/\[\s*(?:מק[״"']?ט\s*[:#\-]?\s*)?[A-Za-z0-9-]{3,14}\s*\]/i.test(line)) return true;
  if (/(?:מק[״"']?ט|sku)\s*[:#\-]?\s*[A-Za-z0-9-]{3,14}/i.test(line)) return true;
  if (
    /\d+\s*(?:דלי|דליים|דליי|ג'ריקן|ג׳ריקן|גריקן|ג'ריקנים|שק\s*גד|שקית|שקיות|שקים|שקי|שק|בלות|בלה|באלות|באלה|משטחים|משטחי|משטח|פלטות|פלטה|יחידות|יחידה|יח׳|יח'|יח|פח|פחים|מכולה|מכולות|גליל|גלון|חבית|קרטון|חבילה|סט|ערכה)\b/i.test(
      line,
    )
  ) {
    return true;
  }
  return /מלט|חול|סומסום|שומשום|טיט|דבק|פריימר|סיקה|sika|ad700|פלסטומר|תרמוקיר|בלוק|גבס|רשת\s*ברזל|מכולה|אקווה|רוקבונד|קלסימו|ריצופית|אלסטוסיל|משתלבת|הובלת\s*מנוף|משטח\s*סבן/i.test(
    line,
  );
}

export function extractOrderMetadataFromText(rawText: string): ExtractedOrderMetadata {
  const rawLines = stripInvisibleDirectionMarks(rawText)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let normalizedPhone = '';
  const setPreferredPhone = (candidate: string) => {
    const cleanCand = String(candidate || '').trim();
    if (!cleanCand) return;
    if (!normalizedPhone || (normalizedPhone.startsWith('lid_') && !cleanCand.startsWith('lid_'))) {
      normalizedPhone = cleanCand;
    }
  };
  let senderName = '';
  let companyName = '';
  let accountName = '';
  let customerId = '';
  let orderNumber = '';
  let timestampIL = '';
  let targetSite = '';
  let unloadingType = '';
  const whatsappIds: string[] = [];
  const filteredMetaLines: string[] = [];
  const intermediateLines: string[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const cleanNoBullet = line.replace(/^[•*\-–—]+\s*/, '').trim();

    const hasAtJid = /@(?:lid|s\.whatsapp\.net|c\.us|g\.us)/i.test(cleanNoBullet);
    if (hasAtJid) {
      const jidHits =
        cleanNoBullet.match(/[A-Za-z0-9._+-]+@(?:lid|s\.whatsapp\.net|c\.us|g\.us)/gi) || [];
      for (const j of jidHits) {
        const cleanJ = j.replace(/^\+/, '');
        whatsappIds.push(cleanJ);
        if (!cleanJ.includes('@g.us')) {
          setPreferredPhone(normalizePhoneKey(cleanJ));
        }
      }
      filteredMetaLines.push(line);
      continue;
    }

    // Sender / contact icon lines: 👤 איתן / 📱 +972526596565 / 📞 052-659-6565 / ☎️ / 🪪
    if (
      /[👤📱📞☎️🪪🏢🕒📌💬🧾👥🧭📍⚠️🟠🟢🪵✅📦🚚]/.test(cleanNoBullet) &&
      !/\[\s*(?:מק[״"']?ט\s*)?\d{3,8}\s*\]/.test(cleanNoBullet) &&
      !isLikelyProductLine(cleanNoBullet)
    ) {
      const pHit = normalizePhoneFromLine(cleanNoBullet);
      if (pHit) setPreferredPhone(pHit);
      const stripped = cleanNoBullet
        .replace(/[👤📱📞☎️🪪🏢🕒📌💬🧾👥🧭📍⚠️🟠🟢🪵✅📦🚚]/g, ' ')
        .replace(/(?:מזהה\s*שולח|נייד\s*מנורמל|טלפון|נייד|שולח|לקוח)\s*[:\-/|]*/gi, ' ')
        .replace(/(?:\+?972[-\s]?|0)5\d[-\s]?\d{3}[-\s]?\d{4}/g, ' ')
        .replace(/972\d{8,10}/g, ' ')
        .replace(/[|•()]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (/[👤🪪]/.test(cleanNoBullet) && stripped && !senderName) {
        senderName = stripped.slice(0, 80);
      } else if (/🏢/.test(cleanNoBullet) && stripped && !companyName) {
        companyName = stripped.slice(0, 120);
        if (!accountName) accountName = companyName;
      }
      filteredMetaLines.push(line);
      continue;
    }

    // Standalone phone line, icon line, sticker/media-only line, or known sender header
    if (isSenderOrMetadataLine(cleanNoBullet, senderName ? [senderName] : [])) {
      const pHit = normalizePhoneFromLine(cleanNoBullet);
      if (pHit) setPreferredPhone(pHit);
      if (KNOWN_HEADER_SENDER_NAMES.has(normalizeHebrewAndText(cleanNoBullet)) && !senderName) {
        senderName = cleanNoBullet;
      }
      filteredMetaLines.push(line);
      continue;
    }

    // Comax composite header line e.g. "מס׳ לקוח קומקס: 6217037 | מס׳ הזמנה קומקס: 6217037 | חותמת זמן: Asia/Jerusalem"
    if (
      /(?:מס[׳']?\s*(?:לקוח|הזמנה)\s*(?:קומקס)?|לקוח\s*\/\s*חשבון|חותמת\s*זמן)\s*[:\-]/i.test(
        cleanNoBullet,
      ) &&
      !isLikelyProductLine(cleanNoBullet)
    ) {
      const acctMatch = cleanNoBullet.match(
        /לקוח\s*(?:\/\s*חשבון)?\s*[:\-]\s*([^(\n]+?)(?:\(([^)]+)\)|$)/i,
      );
      if (acctMatch) {
        const cleanAcct = acctMatch[1].trim();
        if (cleanAcct && !accountName) accountName = cleanAcct;
        if (cleanAcct && !companyName) companyName = cleanAcct;
        if (acctMatch[2]) {
          const parenSender = acctMatch[2].match(/שולח\s*[:\-]\s*([^|]+)/i);
          if (parenSender && !senderName) senderName = parenSender[1].trim();
          const parenPhone = normalizePhoneFromLine(acctMatch[2]);
          if (parenPhone) setPreferredPhone(parenPhone);
        }
      }
      const custIdMatch = cleanNoBullet.match(/מס[׳']?\s*לקוח(?:\s*קומקס)?\s*[:\-]\s*(\d{4,10})/i);
      if (custIdMatch && !customerId) customerId = custIdMatch[1].trim();
      const ordNoMatch = cleanNoBullet.match(/מס[׳']?\s*הזמנה(?:\s*קומקס)?\s*[:\-]\s*(\d{4,10})/i);
      if (ordNoMatch && !orderNumber) orderNumber = ordNoMatch[1].trim();
      const tsMatch = cleanNoBullet.match(/חותמת\s*זמן(?:\s*\([^)]+\))?\s*[:\-]\s*([^|\n]+)/i);
      if (tsMatch && !timestampIL) timestampIL = tsMatch[1].trim();
      const phoneHit = normalizePhoneFromLine(cleanNoBullet);
      if (phoneHit) setPreferredPhone(phoneHit);
      filteredMetaLines.push(line);
      continue;
    }

    // Explicit header/metadata prefix lines
    const metaHeaderMatch = cleanNoBullet.match(
      /^(לקוח(?:\s*\/\s*חשבון)?|שם\s*לקוח|שולח|איש\s*קשר|מזמין|מזהה\s*שולח(?:\s*\/\s*נייד\s*מנורמל)?|נייד(?:\s*מנורמל)?|טלפון|חברה|כתובת|אתר(?:\s*יעד)?|יעד|מועד|פריקה|אופן\s*פריקה|חותמת\s*זמן(?:\s*\([^)]+\))?|סטטוס(?:\s*עיבוד)?)\s*[:\-]\s*(.+)$/i,
    );
    if (metaHeaderMatch && !isLikelyProductLine(metaHeaderMatch[2])) {
      const key = metaHeaderMatch[1].trim();
      const val = metaHeaderMatch[2].trim();
      const pHit = normalizePhoneFromLine(val);
      if (pHit) setPreferredPhone(pHit);
      if (/^לקוח|^חברה|^שם\s*לקוח/i.test(key)) {
        const cleanVal = val.replace(/\([^)]*\)/g, '').trim();
        if (cleanVal && !companyName) companyName = cleanVal;
        if (cleanVal && !accountName) accountName = cleanVal;
        const parenSender = val.match(/שולח\s*[:\-]\s*([^|)]+)/i);
        if (parenSender && !senderName) senderName = parenSender[1].trim();
      } else if (/שולח|איש\s*קשר|מזמין|מזהה\s*שולח/i.test(key)) {
        const cleanSender = val
          .replace(/(?:\+?972[-\s]?|0)5\d[-\s]?\d{3}[-\s]?\d{4}/g, '')
          .replace(/972\d{8,10}/g, '')
          .replace(/[|()]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleanSender && !senderName) senderName = cleanSender;
      } else if (/כתובת|אתר|יעד/i.test(key) && !targetSite) {
        targetSite = val;
      } else if (/פריקה/i.test(key) && !unloadingType) {
        if (/מנוף/i.test(val)) unloadingType = 'מנוף';
        else if (/רמפה|עצמי/i.test(val)) unloadingType = 'רמפה';
        else unloadingType = val;
      }
      filteredMetaLines.push(line);
      continue;
    }

    // Section heading lines
    if (
      /^(?:פריטים(?:\s*בהזמנה|\s*מאומתים|\s*לא\s*מזוהים(?:\s*\/\s*לבדיקה)?)?|פיקדונות\s*\/\s*יתרות\s*קומקס\s*לבדיקה)(?:\s*\(\d+\s*שורות\))?\s*:?\s*$/i.test(
        cleanNoBullet,
      )
    ) {
      filteredMetaLines.push(line);
      continue;
    }

    // Standalone company / account / greeting / single-name sender header lines without any product clues
    const isAccountOrCompanyLine =
      /בע["״']?מ|ח\.?\s*סבן\s*חומרי\s*בנ|הולדינג|אחזקות|ייזום|קבלנות|פרויקטים|\/\s*כללי/i.test(
        cleanNoBullet,
      ) || /^[^\d/]{2,32}\/[^\d/]{2,24}$/.test(cleanNoBullet);
    const hasMetaContext =
      Boolean(normalizedPhone || customerId || accountName || senderName) ||
      rawLines.some(
        (other) =>
          Boolean(normalizePhoneFromLine(other)) ||
          /[👤📱📞☎️🪪@]/.test(other) ||
          /מס[׳']?\s*(?:לקוח|הזמנה)/i.test(other),
      );

    if (
      !isLikelyProductLine(cleanNoBullet) &&
      (isAccountOrCompanyLine ||
        (i <= 2 && cleanNoBullet.split(/\s+/).length <= 3 && !/\d/.test(cleanNoBullet) && hasMetaContext))
    ) {
      if (isAccountOrCompanyLine) {
        if (!companyName) companyName = cleanNoBullet;
        if (!accountName) accountName = cleanNoBullet;
      } else if (
        !senderName &&
        !/^(היי|שלום|בוקר\s*טוב|צהריים\s*טובים|ערב\s*טוב|תודה|בבקשה)$/i.test(
          normalizeHebrewAndText(cleanNoBullet),
        )
      ) {
        senderName = cleanNoBullet;
      }
      filteredMetaLines.push(line);
      continue;
    }

    intermediateLines.push(cleanNoBullet);
  }

  // Expand inline '+' or ';•|' separators ONLY on unstructured lines (preserve '|' inside structured Comax rows and '+972' phones!)
  const productLines: string[] = [];
  for (const rawLine of intermediateLines) {
    const isStructuredRow =
      /(?:כמות\s*[:\-]|מק[״"']?ט\s*[:#\-]?|\(\s*שורה\s*\d+\s*\))/i.test(rawLine);
    const expanded = isStructuredRow
      ? rawLine
      : rawLine.replace(/\s+\+\s+(?!972)/g, '\n').replace(/\s*[;•|]\s*/g, '\n');
    const subParts = expanded
      .split('\n')
      .map((s) => s.replace(/^(?:[-*•]+\s*|\d{1,2}[.)]\s+)/, '').trim())
      .filter((s) => s.length >= 2);

    for (const sub of subParts) {
      const clean = normalizeHebrewAndText(sub);
      if (
        /^(היי|שלום|בוקר טוב|צהריים טובים|ערב טוב|תודה|תודה רבה|בבקשה|אחי|ראמי|נועה|סבבה|אוקיי)$/.test(
          clean,
        )
      ) {
        continue;
      }
      if (isSenderOrMetadataLine(sub, senderName ? [senderName] : [])) {
        const pHit = normalizePhoneFromLine(sub);
        if (pHit) setPreferredPhone(pHit);
        filteredMetaLines.push(sub);
        continue;
      }
      if (!unloadingType && /הובלת\s*מנוף|מנוף/.test(sub)) unloadingType = 'מנוף';
      if (!targetSite && /רמת\s*גן\s*[-–]?\s*גבעתיים/.test(sub)) {
        targetSite = 'רמת גן-גבעתיים';
      }
      productLines.push(sub);
    }
  }

  const effectiveTimestampIL =
    timestampIL && !/^Asia\/Jerusalem$/i.test(timestampIL)
      ? timestampIL
      : formatIsraelClock(Date.now());

  return {
    normalizedPhone,
    displayPhone: normalizedPhone ? formatDisplayPhone(normalizedPhone) : '',
    senderName,
    companyName,
    accountName: accountName || companyName,
    customerId,
    orderNumber,
    timestampIL: effectiveTimestampIL,
    targetSite,
    unloadingType,
    whatsappIds: Array.from(new Set(whatsappIds)),
    filteredMetaLines,
    productLines,
  };
}

export function detectOrderLogisticsException(
  rawText: string,
  contactName = '',
): {
  isException: boolean;
  exceptionType: OrderExceptionType;
  reason: string;
} {
  const combined = normalizeHebrewAndText(`${rawText} ${contactName}`);
  const isDudiException =
    combined.includes('דודי שטיכמוס') ||
    combined.includes('דודי אוזנה') ||
    combined.includes('שטיכמוס') ||
    combined.includes('אוזנה');
  const isContainerSwap =
    /החלפת מכולה|להחליף מכולה|החלפה מכולה|מכולה ריקה|פינוי מכולה|מכולה/.test(combined);

  if (isDudiException || isContainerSwap) {
    return {
      isException: true,
      exceptionType: 'container_swap',
      reason: isDudiException
        ? 'אירוע לוגיסטי חריג (דודי שטיכמוס / דודי אוזנה — החלפת מכולה) — נדרש אישור ראמי לפני יצירת הזמנה.'
        : 'בקשת החלפת מכולה / משיכה לוגיסטית חריגה — נדרש אישור ראמי לפני פתיחת הזמנה.',
    };
  }

  if (/מנוף ארוך|הובלה מיוחדת|חריג|סגור בשער|גישה בעייתית|כבאית|החלפת משטח/.test(combined)) {
    return {
      isException: true,
      exceptionType: 'special_logistics',
      reason: 'תנאי שטח / הובלה מיוחדת — נדרש אישור ראמי.',
    };
  }

  return {
    isException: false,
    exceptionType: 'none',
    reason: '',
  };
}

function parseLineSkuQtyAndUnit(line: string): {
  explicitSku: string;
  lineNumber?: number;
  qty: number;
  unit: string;
  cleanText: string;
} {
  let working = String(line || '').trim();
  let explicitSku = '';
  let lineNumber: number | undefined;

  // 0. Extract explicit "(שורה N)" marker if present
  const rowMarkerMatch = working.match(/\(\s*שורה\s*(\d+)\s*\)/i);
  if (rowMarkerMatch) {
    lineNumber = Number(rowMarkerMatch[1]) || undefined;
    working = working.replace(rowMarkerMatch[0], ' ').replace(/\s+/g, ' ').trim();
  }

  // 1. Extract [מק"ט 15090] / [56030] or "מק"ט: 15090" BEFORE numeric qty scanning
  const bracketSkuMatch = working.match(/\[\s*(?:מק[״"']?ט\s*[:#\-]?\s*)?([A-Za-z0-9-]{3,14})\s*\]/i);
  if (bracketSkuMatch) {
    explicitSku = bracketSkuMatch[1].trim();
    working = working.replace(bracketSkuMatch[0], ' ').replace(/\s+/g, ' ').trim();
  } else {
    const labeledSkuMatch = working.match(
      /(?:מק[״"']?ט|sku)\s*[:#\-]?\s*([A-Za-z0-9-]{3,14})/i,
    );
    if (labeledSkuMatch) {
      explicitSku = labeledSkuMatch[1].trim();
      working = working.replace(labeledSkuMatch[0], ' ').replace(/\s+/g, ' ').trim();
    }
  }

  // 1b. Explicit "כמות: 25 [unit]" column e.g. "כמות: 1 | רוקבונד 28 ק"ג | מק"ט: 15090"
  const explicitQtyLabelMatch = working.match(
    /(?:^|[\s|])כמות\s*[:\-]\s*(\d+(?:\.\d+)?)(?:\s*(דליים|דליי|דלי|ג['׳]?ריקנים|ג['׳]?ריקני|ג['׳]?ריקן|גריקנים|גריקן|שק\s*גד(?:ול)?|שקים\s*גדולים|שקיות|שקית|שקים|שקי|שק|בלות|בלה|באלות|באלה|משטחים|משטחי|משטח|פלטות|פלטה|מכולות|מכולה|יחידות|יחידה|יח['׳]?|פחים|פח|גלילים|גליל|גלונים|גלון|חביות|חבית|קרטונים|קרטון|חבילות|חבילה|חב['׳]|לוחות|לוח|סט|ערכות|ערכה|טון|קוב))?(?=\s*$|\s*[|,;])/i,
  );
  if (explicitQtyLabelMatch) {
    const qty = Math.max(0.1, Number(explicitQtyLabelMatch[1]) || 1);
    const matchedUnit = explicitQtyLabelMatch[2]
      ? normalizeOrderUnitLabel(explicitQtyLabelMatch[2])
      : '';
    const cleaned = working
      .replace(explicitQtyLabelMatch[0], ' ')
      .replace(/\s*\|\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      explicitSku,
      lineNumber,
      qty,
      unit:
        matchedUnit ||
        (/בלה|באלה|סומסום|טיט/i.test(cleaned)
          ? 'בלה'
          : /משטח|בלוק/i.test(cleaned)
            ? 'משטח'
            : /רוקבונד|פריימר|אקווה/i.test(cleaned)
              ? 'דלי'
              : /קלסימו/i.test(cleaned)
                ? 'שקית'
                : /ג['׳]?ריקן|לטקס|sikalatex/i.test(cleaned)
                  ? "ג'ריקן"
                  : /חול\s*שק|מלט|ריצופית|אלסטוסיל|דבק|ad700/i.test(cleaned)
                    ? 'שק'
                    : "יח'"),
      cleanText: cleaned || working,
    };
  }

  // Normalize any remaining column pipes to spaces for general quantity scanning
  working = working.replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim();

  // 2. Match explicit container/package units first (ignoring packaging size numbers like 16 ליטר / 15 ק"ג / 18L)
  const orderUnitRegex =
    /(?:^|[\s\-–—×*x:])(\d+(?:\.\d+)?)\s*(דליים|דליי|דלי|ג['׳]?ריקנים|ג['׳]?ריקני|ג['׳]?ריקן|גריקנים|גריקני|גריקן|שק\s*גד(?:ול)?|שקים\s*גדולים|שקי\s*גדולים|שקיות|שקית|שקים|שקי|שק|בלות|בלה|בלי|באלות|באלה|משטחים|משטחי|משטח|פלטות|פלטה|מכולות|מכולה|יחידות|יחידה|יח['׳]?|פחים|פחי|פח|גלילים|גליל|גלונים|גלון|חביות|חבית|קרטונים|קרטון|חבילות|חבילה|חב['׳]|לוחות|לוח|סט|ערכות|ערכה|טון|קוב)(?=\s|$|[,;|])/gi;
  const orderUnitHits = Array.from(working.matchAll(orderUnitRegex));
  if (orderUnitHits.length > 0) {
    const lastHit = orderUnitHits[orderUnitHits.length - 1];
    const qty = Math.max(0.1, Number(lastHit[1]) || 1);
    const unit = normalizeOrderUnitLabel(lastHit[2]);
    const hitStart = lastHit.index ?? 0;
    const before = working.slice(0, hitStart);
    const after = working.slice(hitStart + lastHit[0].length);
    const cleanText = `${before} ${after}`
      .replace(/[-–—×*:]+$/g, '')
      .replace(/^[-–—×*:]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return {explicitSku, lineNumber, qty, unit, cleanText: cleanText || working};
  }

  // 3. Explicit trailing multiplier e.g. "פריימר 008 × 7" or "- 7"
  const trailingNum = working.match(/^(.+?)\s*(?:[-–—×*:]|\bכמות\s*[:\-]?)\s*(\d+(?:\.\d+)?)\s*$/);
  if (
    trailingNum &&
    trailingNum[1].trim().length >= 2 &&
    !/^(?:008|107|181|235|603|700|980|18|16|15|25|28)$/.test(trailingNum[2])
  ) {
    const cleanText = trailingNum[1].trim();
    return {
      explicitSku,
      lineNumber,
      qty: Math.max(0.1, Number(trailingNum[2]) || 1),
      unit: /בלה|באלה|סומסום|טיט/i.test(working)
        ? 'בלה'
        : /מכולה/i.test(working)
          ? 'מכולה'
          : /משטח|בלוק/i.test(working)
            ? 'משטח'
            : /רוקבונד|פריימר|אקווה/i.test(working)
              ? 'דלי'
              : /ג['׳]?ריקן|לטקס|sikalatex/i.test(working)
                ? "ג'ריקן"
                : "יח'",
      cleanText,
    };
  }

  // 4. Leading qty e.g. "7 אקווה פריימר 16 ליטר"
  const leadingNum = working.match(/^(\d+(?:\.\d+)?)\s+(?:של\s+)?(.+)$/);
  if (leadingNum && leadingNum[1].length <= 4) {
    const qty = Math.max(0.1, Number(leadingNum[1]) || 1);
    const cleanText = leadingNum[2].trim();
    return {
      explicitSku,
      lineNumber,
      qty,
      unit: /בלה|באלה|סומסום|טיט/i.test(working)
        ? 'בלה'
        : /מכולה/i.test(working)
          ? 'מכולה'
          : /משטח|בלוק|פלטה/i.test(working)
            ? 'משטח'
            : /רוקבונד|פריימר|אקווה/i.test(working)
              ? 'דלי'
              : /ג['׳]?ריקן|לטקס|sikalatex/i.test(working)
                ? "ג'ריקן"
                : /מלט|דבק|AD700|פלסטומר|ריצופית|אלסטוסיל/i.test(working)
                  ? 'שק'
                  : "יח'",
      cleanText,
    };
  }

  return {
    explicitSku,
    lineNumber,
    qty: 1,
    unit: /בלה|באלה|סומסום|טיט/i.test(working)
      ? 'בלה'
      : /מכולה/i.test(working)
        ? 'מכולה'
        : /רוקבונד|פריימר|אקווה/i.test(working)
          ? 'דלי'
          : /לטקס|sikalatex/i.test(working)
            ? "ג'ריקן"
            : "יח'",
    cleanText: working || line,
  };
}

function normalizeDepositField(rawDeposit?: string, nameAndUnit = ''): string | undefined {
  const clean = String(rawDeposit || '').trim();
  if (!clean) {
    if (/משטח|בלוק/i.test(nameAndUnit)) return 'משטח סבן (מק"ט 60060)';
    if (/בלה|באלה|שק\s*גד/i.test(nameAndUnit)) return 'בלה (1:1 מק"ט 60002)';
    return 'ללא';
  }
  if (/^(?:ללא|אין|0|-|—)$/i.test(clean)) return 'ללא';
  if (/^ללא\s*פקדון/i.test(clean)) return clean;
  return clean;
}

function matchAgainstDictionaryAndCatalog(
  cleanLine: string,
  catalog: CatalogProductEntry[],
  contact?: WhatsappContactMemory | null,
  explicitSku = '',
): {
  matched: boolean;
  sku: string;
  name: string;
  unit?: string;
  source: OrderVerifiedItem['source'];
  depositNote?: string;
} {
  const normExplicitSku = normalizeHebrewAndText(explicitSku);

  // 0. Exact SKU priority check in live catalog first, then logistics dictionary
  if (normExplicitSku) {
    const exactCatalog = catalog.find(
      (item) => normalizeHebrewAndText(item.sku) === normExplicitSku,
    );
    if (exactCatalog) {
      return {
        matched: true,
        sku: exactCatalog.sku,
        name: exactCatalog.name,
        unit: exactCatalog.unit ? normalizeOrderUnitLabel(exactCatalog.unit) : undefined,
        source: 'catalog',
        depositNote: normalizeDepositField(
          exactCatalog.deposit,
          `${exactCatalog.name} ${exactCatalog.unit || ''} ${exactCatalog.packaging || ''}`,
        ),
      };
    }
    const exactDict = LOGISTICS_SLANG_DICTIONARY.find(
      (entry) => normalizeHebrewAndText(entry.sku) === normExplicitSku,
    );
    if (exactDict) {
      return {
        matched: true,
        sku: exactDict.sku,
        name: exactDict.name,
        unit: exactDict.unit,
        source: 'logistics_dictionary',
        depositNote: exactDict.depositNote || 'ללא',
      };
    }
  }

  const norm = normalizeHebrewAndText(cleanLine);
  if (!norm) {
    return {matched: false, sku: '', name: '', source: 'catalog'};
  }

  // 1. Check live Saban catalog (exact / strong overlap)
  let bestCatalog: {item: CatalogProductEntry; score: number} | null = null;
  const tokens = norm.split(' ').filter((t) => t.length >= 2);
  for (const item of catalog) {
    const skuNorm = normalizeHebrewAndText(item.sku);
    const nameNorm = normalizeHebrewAndText(item.name);
    const kwNorm = normalizeHebrewAndText(`${item.keywords} ${item.slangKeywords || ''}`);
    let score = 0;
    if (skuNorm && (norm === skuNorm || (skuNorm.length >= 3 && norm.includes(skuNorm)))) score += 120;
    if (nameNorm && (norm === nameNorm || nameNorm.includes(norm) || norm.includes(nameNorm))) score += 85;
    if (kwNorm && kwNorm.includes(norm)) score += 65;
    for (const tok of tokens) {
      if (skuNorm === tok) score += 60;
      if (nameNorm.includes(tok)) score += 26;
      if (kwNorm.includes(tok)) score += 20;
    }
    if (!bestCatalog || score > bestCatalog.score) {
      bestCatalog = {item, score};
    }
  }

  if (bestCatalog && bestCatalog.score >= 40) {
    const itemUnit = bestCatalog.item.unit || (bestCatalog.item.packaging?.includes('שק') ? 'שק' : '');
    return {
      matched: true,
      sku: bestCatalog.item.sku || 'CAT-ITEM',
      name: bestCatalog.item.name,
      unit: itemUnit ? normalizeOrderUnitLabel(itemUnit) : undefined,
      source: 'catalog',
      depositNote: normalizeDepositField(
        bestCatalog.item.deposit,
        `${bestCatalog.item.name} ${itemUnit} ${bestCatalog.item.packaging || ''}`,
      ),
    };
  }

  // 2. Check logistics dictionary
  for (const entry of LOGISTICS_SLANG_DICTIONARY) {
    const skuNorm = normalizeHebrewAndText(entry.sku);
    if (skuNorm && norm.includes(skuNorm)) {
      return {
        matched: true,
        sku: entry.sku,
        name: entry.name,
        unit: entry.unit,
        source: 'logistics_dictionary',
        depositNote: entry.depositNote || 'ללא',
      };
    }
    const matchedSyn = entry.synonyms.some((syn) => {
      const sNorm = normalizeHebrewAndText(syn);
      return sNorm && (norm === sNorm || norm.includes(sNorm) || (norm.length >= 4 && sNorm.includes(norm)));
    });
    if (matchedSyn) {
      return {
        matched: true,
        sku: entry.sku,
        name: entry.name,
        unit: entry.unit,
        source: 'logistics_dictionary',
        depositNote: entry.depositNote || 'ללא',
      };
    }
  }

  // 3. Check delivery notes / contact historical orders summary for explicit SKU clues
  const pastSummary = contact?.business_context?.openOrdersSummary || '';
  if (pastSummary) {
    const normPast = normalizeHebrewAndText(pastSummary);
    const matchingTok = tokens.find((t) => t.length >= 4 && normPast.includes(t));
    if (matchingTok && /#\d{4,7}|6\d{5}/.test(pastSummary)) {
      // Only treat as delivery sheet match if explicit SKU token appears near it
      const skuHit = pastSummary.match(/\b[A-Z]{2,6}-?\d{2,4}\b/);
      if (skuHit) {
        return {
          matched: true,
          sku: skuHit[0],
          name: `${cleanLine} (מתעודת משלוח קודמת)`,
          source: 'delivery_sheet',
          depositNote: 'ללא',
        };
      }
    }
  }

  return {matched: false, sku: '', name: '', source: 'catalog'};
}

export function extractDepositsSummary(
  rawText: string,
  verifiedItems: OrderVerifiedItem[],
): string {
  const hints: string[] = [];
  const norm = normalizeHebrewAndText(rawText);
  const itemHasBale = verifiedItems.some(
    (v) =>
      v.unit === 'בלה' ||
      v.unit === 'שק גד' ||
      /60002|בלה|שק גד/i.test(`${v.depositNote || ''} ${v.name}`),
  );
  const itemHasPallet = verifiedItems.some(
    (v) =>
      v.unit === 'משטח' ||
      v.unit === 'פלטה' ||
      (/60060|60006|משטח/i.test(v.depositNote || '') && !/^ללא/i.test(v.depositNote || '')),
  );

  if (itemHasBale || /\b(?:בלות|בלה|באלה|ביג בג|60002)\b/.test(norm)) {
    hints.push('יתרת/פיקדון בלות (חיוב-זיכוי בהחזרה)');
  }
  if (itemHasPallet || /\b(?:משטח|משטחים|פלטה|פלטות|60060|60006)\b/.test(norm)) {
    hints.push('יתרת/פיקדון משטחי עץ תקניים (מק"ט 60060) / בלה (1:1 מק"ט 60002) לפי שורות ההזמנה בקומקס');
  }
  if (/\b(?:מכולה|מכולות)\b/.test(norm)) {
    hints.push('בדיקת סבב מכולות / החזרה באתר');
  }
  for (const item of verifiedItems) {
    if (
      item.depositNote &&
      !/^ללא/i.test(item.depositNote.trim()) &&
      !hints.includes(item.depositNote)
    ) {
      hints.push(item.depositNote);
    }
  }
  return Array.from(new Set(hints)).join(' · ').slice(0, 480);
}

export function parseAndCrossReferenceOrderLines(
  rawText: string,
  catalog: CatalogProductEntry[],
  contact?: WhatsappContactMemory | null,
): {
  verifiedItems: OrderVerifiedItem[];
  unrecognizedItems: OrderUnrecognizedItem[];
  openDepositsSummary: string;
  metadata: ExtractedOrderMetadata;
} {
  const metadata = extractOrderMetadataFromText(rawText);
  const verifiedItems: OrderVerifiedItem[] = [];
  const unrecognizedItems: OrderUnrecognizedItem[] = [];

  metadata.productLines.forEach((line, idx) => {
    // Strip contextual lead-in phrases like "דודי שטיכמוס -" if the rest has actual item
    const parts = line.includes('—') ? line.split('—').map((s) => s.trim()).filter(Boolean) : [line];
    const targetLine = parts.length > 1 && parts[parts.length - 1].length >= 3 ? parts[parts.length - 1] : line;

    if (isSenderOrMetadataLine(targetLine, metadata.senderName ? [metadata.senderName] : [])) {
      return;
    }

    const {explicitSku, lineNumber, qty, unit, cleanText} = parseLineSkuQtyAndUnit(targetLine);
    let match = matchAgainstDictionaryAndCatalog(cleanText, catalog, contact, explicitSku);
    if (!match.matched) {
      // Fallback match keeping unit words (e.g. "2 משטח סבן פקדון" -> keep "משטח סבן פקדון" intact!)
      const withoutSkuAndNum = targetLine
        .replace(/\[\s*(?:מק[״"']?ט\s*[:#\-]?\s*)?[A-Za-z0-9-]{3,14}\s*\]/gi, ' ')
        .replace(/(?:מק[״"']?ט|sku)\s*[:#\-]?\s*[A-Za-z0-9-]{3,14}/gi, ' ')
        .replace(/^(?:\d+(?:\.\d+)?)\s+(?:של\s+)?/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (withoutSkuAndNum && withoutSkuAndNum !== cleanText) {
        match = matchAgainstDictionaryAndCatalog(withoutSkuAndNum, catalog, contact, explicitSku);
      }
    }

    if (match.matched && Number.isFinite(qty) && qty > 0) {
      const resolvedUnit = unit && unit !== "יח'" ? unit : match.unit || unit;
      const resolvedDeposit = match.depositNote || 'ללא';
      const resolvedUnitOrDeposit =
        resolvedDeposit && !/^ללא$/i.test(resolvedDeposit)
          ? resolvedDeposit === resolvedUnit
            ? resolvedUnit
            : `${resolvedUnit} | ${resolvedDeposit}`
          : resolvedUnit;
      // Never merge duplicate SKUs across distinct lines: preserve every line's order, qty & unit separately
      verifiedItems.push({
        id: `vi_${Date.now().toString(36)}_${idx}`,
        lineNumber: lineNumber || verifiedItems.length + 1,
        sku: match.sku,
        name: match.name,
        productName: match.name,
        quantity: qty,
        unit: resolvedUnit,
        unitOrDeposit: resolvedUnitOrDeposit,
        rawText: line,
        source: match.source,
        depositNote: resolvedDeposit,
      });
    } else if (
      !isSenderOrMetadataLine(line, metadata.senderName ? [metadata.senderName] : []) &&
      !isStickerOrMediaOnlyText(line)
    ) {
      unrecognizedItems.push({
        id: `ui_${Date.now().toString(36)}_${idx}`,
        rawText: line,
        requestedQty: qty,
        requestedUnit: unit,
        status: 'unrecognized',
        statusLabel: 'לא מזוהה / לבדיקה',
        assignedSku: explicitSku || '',
        assignedName: '',
      });
    }
  });

  const openDepositsSummary = extractDepositsSummary(metadata.productLines.join('\n'), verifiedItems);
  return {
    verifiedItems: verifiedItems.slice(0, 50),
    unrecognizedItems: unrecognizedItems.slice(0, 50),
    openDepositsSummary,
    metadata,
  };
}

export function classifyOrderOrInquiry(params: {
  rawText: string;
  verifiedItems: OrderVerifiedItem[];
  unrecognizedItems: OrderUnrecognizedItem[];
  exceptionType: OrderExceptionType;
  sourceGroupId?: string;
}): {
  intakeType: IntakeClassification;
  label: 'הזמנה' | 'פניה';
  reason: string;
} {
  const norm = normalizeHebrewAndText(params.rawText || '');
  const groupId = String(params.sourceGroupId || '').trim();
  const nonContainerVerified = params.verifiedItems.filter(
    (v) => v.sku !== 'CONT-SWAP' && !/החלפת\s*מכולה/i.test(v.name || ''),
  );

  if (isStickerOrMediaOnlyText(params.rawText || '') && nonContainerVerified.length === 0) {
    return {
      intakeType: 'inquiry',
      label: 'פניה',
      reason: 'הודעת מדיה / סטיקר בלבד (מוחרג מדרישת קומקס ופריקה)',
    };
  }

  // Delivery / trip / certificate sharing group defaults toward inquiry unless explicit product order lines exist
  const isDeliveryShareSignal =
    groupId === '120363029681391313@g.us' ||
    /(?:צילום\s*תעודה|תעודת\s*משלוח|שיתוף\s*(?:מיקום|נסיעה)|יצאתי\s*לנסיעה|waze|maps\.google|הוכחת\s*מסירה)/i.test(
      norm,
    );

  const hasExplicitOrderVerbsAndQty =
    /(?:\[\d{3,6}\]|מק"?ט\s*\d{3,6}|\b(?:מלט|בטון|איטונג|בלוק|בלוקים|חול|שומשום|חצץ|סומסום|מצע|טיט|דבק|סופר\s*7|ad\s*700|פח|פלטה|משטח|משטחים|שק|שקים|בלה|בלות|גליל|גלילים|קרטון)\b)/i.test(
      norm,
    ) && /\d+/.test(norm);

  if (isDeliveryShareSignal && nonContainerVerified.length === 0) {
    return {
      intakeType: 'inquiry',
      label: 'פניה',
      reason: 'תיעוד נסיעה / צילום תעודת משלוח / שיתוף מיקום מהשטח',
    };
  }

  if (nonContainerVerified.length > 0) {
    return {
      intakeType: 'order',
      label: 'הזמנה',
      reason: `זוהו ${nonContainerVerified.length} שורות מוצר/מק״ט מאומתות להזמנה (${nonContainerVerified
        .slice(0, 2)
        .map((i) => i.name)
        .join(', ')})`,
    };
  }

  const isQuestionOrLogisticsCoordination =
    params.exceptionType === 'container_swap' ||
    /\?|מתי\s*(?:מגיע|יוצא|נכנס)|האם\s*(?:יש|אפשר|להוסיף|זמין)|בדיקת\s*(?:זמינות|יתרה|מלאי|מחיר)|תמחור|הצעת\s*מחיר|עדכון\s*(?:סידור|סטטוס)|מנוף\s*זמין|החלפת\s*מכולה|פינוי\s*מכולה|שעה\s*לאספקה/i.test(
      norm,
    );

  if (hasExplicitOrderVerbsAndQty && !isQuestionOrLogisticsCoordination) {
    return {
      intakeType: 'order',
      label: 'הזמנה',
      reason: 'זוהו כמויות ומוצרי בנייה בבקשה — ממתין לאימות מק״ט ואישור רמי',
    };
  }

  if (isQuestionOrLogisticsCoordination) {
    return {
      intakeType: 'inquiry',
      label: 'פניה',
      reason:
        params.exceptionType === 'container_swap'
          ? 'פנייה לוגיסטית לתיאום מכולה / סידור עבודה'
          : 'פנייה תפעולית / שאלת סטטוס, מלאי או תיאום אספקה לטיפול רמי',
    };
  }

  if (params.unrecognizedItems.length > 0 && /\d/.test(norm) && !isDeliveryShareSignal) {
    return {
      intakeType: 'order',
      label: 'הזמנה',
      reason: `בקשה עם ${params.unrecognizedItems.length} שורות/פריטים הדורשים בדיקת מק״ט של ראמי`,
    };
  }

  return {
    intakeType: 'inquiry',
    label: 'פניה',
    reason: 'הודעת קבוצה ללא שורות מק״ט מפורשות — סווג כפנייה לעיון ראמי',
  };
}

export function inferSiteAndUnloadingFromOrder(params: {
  targetSite?: string;
  unloadingType?: string;
  verifiedItems?: OrderVerifiedItem[];
  rawRequestText?: string;
  existingContact?: WhatsappContactMemory | null;
}): {inferredSite: string; inferredUnloading: string} {
  const {targetSite, unloadingType, verifiedItems = [], rawRequestText = '', existingContact} = params;
  const combinedText = [
    targetSite || '',
    rawRequestText || '',
    ...verifiedItems.map((v) => `${v.sku} ${v.productName || v.name} ${v.unitOrDeposit || ''}`),
  ].join(' ');

  let inferredUnloading =
    String(unloadingType || '').trim() ||
    String(existingContact?.business_context.defaultUnloading || '').trim();
  if (!inferredUnloading) {
    if (/18075|הובלת\s*מנוף|מנוף/i.test(combinedText)) {
      inferredUnloading = 'מנוף';
    } else if (/רמפה|איסוף\s*עצמי|פרוק\s*רמפה|משטח/i.test(combinedText)) {
      inferredUnloading = /רמפה|איסוף\s*עצמי/.test(combinedText) ? 'רמפה' : 'מנוף';
    } else if (
      verifiedItems.some(
        (v) =>
          v.sku === '60060' ||
          v.sku === '60002' ||
          v.unit === 'משטח' ||
          v.unit === 'בלה' ||
          /60060|60002/.test(v.unitOrDeposit || v.depositNote || ''),
      )
    ) {
      inferredUnloading = 'מנוף';
    }
  }

  let inferredSite = String(targetSite || '').trim();
  if (!inferredSite) {
    if (/רמת\s*גן\s*[-–]?\s*גבעתיים/.test(combinedText)) {
      inferredSite = 'רמת גן-גבעתיים';
    } else {
      const existingSite = existingContact?.business_context.sites?.[0] || '';
      inferredSite = existingSite;
    }
  }

  return {inferredSite, inferredUnloading};
}

export function resolveComaxClosingDetails(params: {
  monitor: OrderMonitorDoc;
  comaxOrderNumber: string;
  existingContact?: WhatsappContactMemory | null;
}): {
  inferredSite: string;
  inferredUnloading: string;
  resolvedCustomerNo: string;
  resolvedAccountName: string;
} {
  const {monitor, comaxOrderNumber, existingContact} = params;
  const {inferredSite, inferredUnloading} = inferSiteAndUnloadingFromOrder({
    targetSite: monitor.targetSite,
    unloadingType: monitor.unloadingType,
    verifiedItems: monitor.verifiedItems,
    rawRequestText: monitor.rawRequestText,
    existingContact,
  });

  return {
    inferredSite: inferredSite || 'אספקה מתואמת מול קומקס',
    inferredUnloading: inferredUnloading || 'מנוף',
    resolvedCustomerNo:
      monitor.comaxCustomerId ||
      monitor.customerNo ||
      existingContact?.business_context.customerNo ||
      comaxOrderNumber.trim(),
    resolvedAccountName:
      monitor.accountName ||
      monitor.contactName ||
      existingContact?.business_context.companyName ||
      existingContact?.identity.displayName ||
      '',
  };
}

export function buildOrderMonitorDraft(params: {
  uid: string;
  rawPhone: string;
  contact?: WhatsappContactMemory | null;
  fallbackName?: string;
  rawRequestText: string;
  catalog: CatalogProductEntry[];
  targetSite?: string;
  unloadingType?: string;
  requestedTime?: string;
  sourceChannel?: OrderMonitorDoc['sourceChannel'];
  sourceGroupId?: string;
  sourceGroupName?: string;
  notes?: string;
}): OrderMonitorDoc {
  const nowMs = Date.now();
  const parsed = parseAndCrossReferenceOrderLines(
    params.rawRequestText,
    params.catalog,
    params.contact,
  );
  const meta = parsed.metadata;

  const matchedGroup = findWatchedOrderGroup(params.sourceGroupId, params.sourceGroupName);
  const resolvedGroupId = String(params.sourceGroupId || matchedGroup?.id || '').trim();
  const resolvedGroupName = String(params.sourceGroupName || matchedGroup?.name || '').trim();

  const groupDigits = resolvedGroupId.replace(/\D+/g, '').slice(-14);
  const normalizedPhone =
    normalizePhoneKey(params.rawPhone || meta.normalizedPhone || params.contact?.phoneKey || '') ||
    (groupDigits ? `grp_${groupDigits}` : `manual_${nowMs}`);
  const contactName =
    meta.accountName ||
    meta.companyName ||
    params.contact?.business_context.companyName ||
    params.contact?.identity.displayName ||
    params.fallbackName?.trim() ||
    meta.senderName ||
    (resolvedGroupName ? `פנייה מ-${resolvedGroupName}` : '') ||
    formatDisplayPhone(normalizedPhone) ||
    'לקוח חדש';

  const exc = detectOrderLogisticsException(meta.productLines.join('\n'), contactName);
  const intakeInfo = classifyOrderOrInquiry({
    rawText: params.rawRequestText,
    verifiedItems: parsed.verifiedItems,
    unrecognizedItems: parsed.unrecognizedItems,
    exceptionType: exc.exceptionType,
    sourceGroupId: resolvedGroupId,
  });

  let exceptionType: OrderExceptionType = exc.exceptionType;
  let exceptionReason = exc.reason;

  if (!exc.isException && parsed.unrecognizedItems.length > 0) {
    exceptionType = 'unrecognized_items';
    exceptionReason = `קיימים ${parsed.unrecognizedItems.length} פריטים לא מזוהים לבדיקת ראמי לפני הזנה לקומקס.`;
  } else if (!exc.isException && parsed.openDepositsSummary) {
    exceptionType = 'deposit_check';
    exceptionReason = `נדרש אימות יתרת פיקדונות פתוחים (${parsed.openDepositsSummary}).`;
  }

  // Exceptions, unrecognized items, or deposits always wait for Rami approval before actual order
  const status: OrderMonitorStatus = 'pending_rami_approval';
  const senderNote = meta.senderName
    ? `מזהה שולח / נייד מנורמל: ${meta.senderName} | ${normalizedPhone} (${formatDisplayPhone(normalizedPhone)})`
    : '';
  const comaxRefNote = meta.orderNumber ? `הזמנת מקור בקומקס: #${meta.orderNumber}` : '';
  const groupRefNote = resolvedGroupName ? `קבוצת מקור: ${resolvedGroupName}` : '';
  const combinedNotes = [groupRefNote, senderNote, comaxRefNote, (params.notes || '').trim()]
    .filter(Boolean)
    .join(' · ');

  const {inferredSite, inferredUnloading} = inferSiteAndUnloadingFromOrder({
    targetSite: params.targetSite?.trim() || meta.targetSite,
    unloadingType: params.unloadingType?.trim() || meta.unloadingType,
    verifiedItems: parsed.verifiedItems,
    rawRequestText: params.rawRequestText,
    existingContact: params.contact,
  });

  return {
    id: `om_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ownerId: params.uid,
    contactPhoneKey: normalizedPhone,
    rawPhone:
      params.rawPhone.trim() || meta.normalizedPhone || formatDisplayPhone(normalizedPhone),
    customerNo: meta.customerId || params.contact?.business_context.customerNo || '',
    accountName: meta.accountName || meta.companyName || contactName,
    comaxCustomerId: meta.customerId || params.contact?.business_context.customerNo || '',
    senderName: meta.senderName || '',
    contactName,
    sourceGroupId: resolvedGroupId || undefined,
    sourceGroupName: resolvedGroupName || undefined,
    intakeType: intakeInfo.intakeType,
    intakeTypeReason: intakeInfo.reason,
    exceptionType,
    exceptionReason,
    status,
    comaxOrderNumber: '',
    rawRequestText: params.rawRequestText.trim().slice(0, 3000),
    verifiedItems: parsed.verifiedItems,
    unrecognizedItems: parsed.unrecognizedItems,
    openDepositsSummary: parsed.openDepositsSummary,
    targetSite: inferredSite,
    unloadingType: inferredUnloading,
    requestedTime: params.requestedTime?.trim() || '',
    localTimeIL: meta.timestampIL || formatIsraelClock(nowMs),
    approvedAtIL: '',
    comaxRecordedAtIL: '',
    inHistory: false,
    inquiryOpened: Boolean(resolvedGroupId) || exc.isException || parsed.unrecognizedItems.length > 0,
    sourceChannel: params.sourceChannel || 'manual',
    notes: combinedNotes,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    source: 'firestore',
  };
}

export function getOrderMonitorStatusLabel(status: OrderMonitorStatus): string {
  switch (status) {
    case 'pending_rami_approval':
      return 'ממתין לאישור רמי';
    case 'approved_for_comax':
      return 'אושר להזנה בקומקס';
    case 'comax_recorded':
      return 'תועד בקומקס (היסטוריה)';
    case 'rejected':
      return 'בוטל / נדחה';
  }
}

export function buildOrderMonitorWhatsAppAlert(monitor: OrderMonitorDoc): string {
  const verifiedLines =
    monitor.verifiedItems.length > 0
      ? monitor.verifiedItems.map(
          (v, idx) =>
            `  ${v.lineNumber || idx + 1}. [מק״ט ${v.sku || 'מאומת'}] ${v.productName || v.name} | כמות: ${v.quantity} | יחידה/פיקדון: ${v.unitOrDeposit || v.depositNote || v.unit}`,
        )
      : ['  • אין עדיין שורות מק״ט מאומתות'];

  const unrecognizedLines =
    monitor.unrecognizedItems.length > 0
      ? monitor.unrecognizedItems.map(
          (u, idx) =>
            `  ${idx + 1}. "${u.rawText}" | כמות: ${u.requestedQty} ${u.requestedUnit} | סטטוס: ${u.statusLabel}${u.assignedSku ? ` -> שויך: ${u.assignedSku}` : ''}`,
        )
      : ['  אין (מזהי שולח/טלפון סוננו למטא-דאטה של הלקוח).'];

  const displayCustomerId = monitor.comaxCustomerId || monitor.customerNo;
  const displayAccount = monitor.accountName || monitor.contactName;
  const resolvedIntakeType =
    monitor.intakeType || (monitor.verifiedItems.length > 0 ? 'order' : 'inquiry');
  const intakeLabel = resolvedIntakeType === 'order' ? '📦 הזמנה' : '💬 פניה';

  return [
    `🚨 *קליטה ונרמול — ${intakeLabel} (${getOrderMonitorStatusLabel(monitor.status)})*`,
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    monitor.sourceGroupName
      ? `• 👥 *קבוצת מקור:* ${monitor.sourceGroupName}${monitor.sourceGroupId ? ` (${monitor.sourceGroupId})` : ''}`
      : '',
    `• 🧭 *ניתוח סוג פנייה:* ${intakeLabel}${monitor.intakeTypeReason ? ` — ${monitor.intakeTypeReason}` : ''}`,
    `• 👤 *לקוח / חשבון:* ${displayAccount}${displayCustomerId ? ` (מס׳ קומקס #${displayCustomerId})` : ''}`,
    monitor.notes
      ? `• 📱 *${monitor.notes}*`
      : `• 📱 *מזהה שולח / נייד מנורמל:* ${monitor.senderName ? `${monitor.senderName} | ` : ''}${monitor.contactPhoneKey} (${formatDisplayPhone(monitor.contactPhoneKey)})`,
    `• 🕒 *חותמת זמן (שעון ישראל):* ${monitor.localTimeIL || formatIsraelClock(monitor.createdAtMs)} (Asia/Jerusalem)`,
    `• 📌 *סטטוס עיבוד:* ${getOrderMonitorStatusLabel(monitor.status)}`,
    monitor.targetSite ? `• 📍 *אתר יעד:* ${monitor.targetSite}` : '',
    monitor.unloadingType ? `• 🏗️ *פריקה:* ${monitor.unloadingType}` : '',
    monitor.exceptionReason ? `• ⛔ *חריג / הנחיה:* ${monitor.exceptionReason}` : '',
    '',
    '📦 *פריטים מאומתים:*',
    ...verifiedLines,
    '',
    `🪵 *פיקדונות / יתרות קומקס לבדיקה:* ${monitor.openDepositsSummary || 'ללא חיוב פיקדון'}`,
    '',
    '⚠️ *פריטים לא מזוהים / לבדיקה:*',
    ...unrecognizedLines,
    monitor.comaxOrderNumber ? `\n✅ *מס׳ הזמנה בקומקס:* #${monitor.comaxOrderNumber}` : '',
    '',
    `👉 פקודות מהירות בווטסאפ:`,
    `• *אשר ${monitor.contactPhoneKey}* — לאישור משימה לקומקס`,
    `• *קומקס ${monitor.contactPhoneKey} 621041* — לתיעוד מס׳ קומקס והעברה להיסטוריה`,
  ]
    .filter(Boolean)
    .join('\n');
}

async function postBridgeJson<T = Record<string, unknown>>(
  bridgeUrl: string | undefined,
  path: string,
  body: Record<string, unknown>,
): Promise<{ok: boolean; data?: T; error?: string}> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  if (!trimmed || isHttpsPageTargetingHttpLocal(trimmed)) {
    return {ok: false, error: 'bridge_unavailable'};
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${trimmed}${path}`, {
      method: 'POST',
      headers: buildBridgeHeaders(trimmed, true),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const ct = res.headers.get('content-type') || '';
    const json = ct.includes('application/json') ? ((await res.json()) as T) : undefined;
    if (!res.ok) {
      return {ok: false, error: `HTTP ${res.status}`, data: json};
    }
    return {ok: true, data: json};
  } catch (err) {
    return {ok: false, error: err instanceof Error ? err.message : 'bridge_request_failed'};
  } finally {
    clearTimeout(timer);
  }
}

export async function ingestOrderMonitorOnBridge(
  bridgeUrl: string | undefined,
  monitor: OrderMonitorDoc,
) {
  return postBridgeJson<{ok: boolean; monitor?: OrderMonitorDoc}>(
    bridgeUrl,
    '/api/order-monitors/ingest',
    {
      id: monitor.id,
      phone: monitor.rawPhone || monitor.contactPhoneKey,
      contactPhoneKey: monitor.contactPhoneKey,
      contactName: monitor.contactName,
      customerNo: monitor.customerNo,
      sourceGroupId: monitor.sourceGroupId || '',
      sourceGroupName: monitor.sourceGroupName || '',
      intakeType: monitor.intakeType || '',
      intakeTypeReason: monitor.intakeTypeReason || '',
      rawRequestText: monitor.rawRequestText,
      targetSite: monitor.targetSite,
      unloadingType: monitor.unloadingType,
      requestedTime: monitor.requestedTime,
      sourceChannel: monitor.sourceChannel,
      notifyRami: true,
    },
  );
}

export async function approveOrderMonitorOnBridge(
  bridgeUrl: string | undefined,
  monitorId: string,
) {
  return postBridgeJson(bridgeUrl, `/api/order-monitors/${encodeURIComponent(monitorId)}/approve`, {});
}

export async function matchOrderUnrecognizedItemOnBridge(
  bridgeUrl: string | undefined,
  monitorId: string,
  itemId: string,
  sku: string,
  assignedName: string,
) {
  return postBridgeJson(
    bridgeUrl,
    `/api/order-monitors/${encodeURIComponent(monitorId)}/match-item`,
    {itemId, sku, assignedName},
  );
}

export async function recordComaxOrderNumberOnBridge(
  bridgeUrl: string | undefined,
  monitorId: string,
  comaxOrderNumber: string,
) {
  return postBridgeJson(
    bridgeUrl,
    `/api/order-monitors/${encodeURIComponent(monitorId)}/comax`,
    {comaxOrderNumber},
  );
}

export async function openOrderMonitorInquiryOnBridge(
  bridgeUrl: string | undefined,
  monitorId: string,
) {
  return postBridgeJson(
    bridgeUrl,
    `/api/order-monitors/${encodeURIComponent(monitorId)}/inquiry`,
    {},
  );
}
