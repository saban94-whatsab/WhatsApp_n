import {NoaServerConfig} from '../types/noaServer';
import {ContactKnowledgeItemDoc, NoaSimulatorRunDoc} from '../types/knowledgeHub';
import {NoaInquiryDoc, OrderMonitorDoc, WhatsappContactMemory} from '../types/noaWorkspace';
import {
  formatDisplayPhone,
  isGroupIdentifier,
  isHarelContactKey,
  isJulieContactKey,
  isMursiContactKey,
  isPersonalContactKey,
  normalizePhoneKey,
} from './firestoreWorkspace';
import {NoaRoutingConfig} from '../types/noaServer';
import {classifyConversationCategory, normalizeHebrewAndText} from './semanticConversationMemory';
import {
  detectOrderLogisticsException,
  formatIsraelClock,
  parseAndCrossReferenceOrderLines,
} from './orderMonitoringService';

export const RAMI_LOCKED_OWNER_KEYS = ['972508861080', '0508861080', '140901368230048'];

export function isRamiOwnerKey(rawKey: string, routingConfig?: NoaRoutingConfig): boolean {
  const digits = normalizePhoneKey(rawKey);
  if (!digits) return false;
  const targets = Array.from(
    new Set([...RAMI_LOCKED_OWNER_KEYS, ...(routingConfig?.ramiPhones || [])]),
  )
    .map((p) => normalizePhoneKey(p))
    .filter(Boolean);
  return targets.some(
    (t) =>
      digits === t ||
      (t.length >= 9 && t.length <= 13 && digits.length >= 9 && digits.length <= 13 && digits.endsWith(t.slice(-9))),
  );
}

export function buildClientDailyReportText(params: {
  contacts: WhatsappContactMemory[];
  knowledgeCount: number;
  simulatorRunsCount: number;
  inquiries: NoaInquiryDoc[];
  orderMonitors?: OrderMonitorDoc[];
  noaConfig: NoaServerConfig;
}): string {
  const now = new Date();
  const dateLabel = now.toLocaleDateString('he-IL', {timeZone: 'Asia/Jerusalem'});
  const timeLabel = now.toLocaleTimeString('he-IL', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jerusalem',
  });
  const isoDay = now.toISOString().slice(0, 10);
  const activeToday = params.contacts.filter((c) =>
    (c.conversation_state.lastSeenAt || '').startsWith(isoDay),
  );
  const businessToday = activeToday.filter(
    (c) => c.identity.role !== 'family' && c.identity.role !== 'friend',
  ).length;
  const personalToday = activeToday.length - businessToday;
  const openHandoffs = params.inquiries.filter(
    (i) => i.status === 'handed_off' || i.status === 'open',
  );
  const activeTasks = params.noaConfig.tasks.filter((t) => t.status === 'active');
  const ownerToolsCount = params.noaConfig.toolsConfig.filter((t) => t.ownerEnabled).length;
  const monitors = params.orderMonitors || [];
  const pendingApprovalCount = monitors.filter((m) => m.status === 'pending_rami_approval').length;
  const comaxHistoryOrders = monitors.filter((m) => m.status === 'comax_recorded' || m.inHistory);
  const unrecognizedOpenCount = monitors.reduce(
    (sum, m) => sum + m.unrecognizedItems.filter((u) => u.status === 'unrecognized').length,
    0,
  );
  const recentComaxRefs = comaxHistoryOrders
    .filter((m) => m.comaxOrderNumber)
    .slice(0, 4)
    .map((m) => `#${m.comaxOrderNumber} (${m.contactName})`)
    .join(', ');

  return [
    `📊 *דוח יומי מרוכז לראמי — נועה AI*`,
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    `• 📅 *תאריך ושעה (Asia/Jerusalem):* ${dateLabel} · ${timeLabel}`,
    `• 💬 *שיחות פעילות היום:* ${activeToday.length} (עסקי: ${businessToday} | אישי: ${personalToday}) מתוך ${params.contacts.length} כרטיסים`,
    `• 📦 *ניטור הזמנות וקומקס:* ממתינות לאישור רמי: ${pendingApprovalCount} | בהיסטוריית קומקס: ${comaxHistoryOrders.length} | פריטים לא מזוהים: ${unrecognizedOpenCount}`,
    recentComaxRefs ? `• 🧾 *מספרי הזמנה בקומקס:* ${recentComaxRefs}` : '',
    `• 🧠 *ידע שנצבר:* ${params.knowledgeCount} פריטי ידע · ${params.simulatorRunsCount} בדיקות סימולטור`,
    `• 🤝 *פניות פתוחות לראמי:* ${openHandoffs.length}`,
    `• 📋 *משימות פעילות:* ${activeTasks.length}`,
    `• 🛠️ *ערוץ בעלים פעיל:* +972508861080 · 140901368230048@lid (${ownerToolsCount}/${params.noaConfig.toolsConfig.length} כלים)`,
    `• 🤖 *מודל:* ${params.noaConfig.brainProvider} / ${params.noaConfig.brainModel}`,
    '',
    '👉 שלח "ממתינים", "קומקס <טלפון> <מספר>", "זיקית קבלן" או כל משימה ישירות בווטסאפ.',
  ]
    .filter(Boolean)
    .join('\n');
}

export const SABAN_CATALOG_URL =
  'https://script.google.com/macros/s/AKfycbwlPtsyadNCPUqgNlTWGMTObqiGWsrJZJpNv9kTLnX_ptL-FcwAuBxo89DS1A5yoRjq/exec';

export interface CatalogProductEntry {
  sku: string;
  name: string;
  category?: string;
  unit?: string;
  deposit?: string;
  weightKg?: number | string;
  warehouse?: string;
  driver?: string;
  keywords: string;
  slangKeywords?: string;
  techSpec?: string;
  manufacturer?: string;
  usage?: string;
  standard?: string;
  consumption?: string;
  packaging?: string;
  imageUrl?: string;
  priceList?: string;
  discount?: string;
  netPrice?: string;
}

const BUILTIN_FALLBACK_CATALOG: CatalogProductEntry[] = [
  {
    sku: '56030',
    name: 'אקווה פריימר 16 ליטר',
    category: 'צבע ופריימרים',
    unit: 'דלי',
    deposit: 'ללא',
    weightKg: 18,
    keywords: 'אקווה פריימר, פריימר אקווה 16 ליטר, יסוד אקרילי על בסיס מים, צבע יסוד לבן נירלט',
    slangKeywords: 'פריימר אקווה 56030',
    manufacturer: 'נירלט',
    packaging: 'דלי 16 ליטר',
  },
  {
    sku: '14008',
    name: 'פריימר 008 15 ק"ג תרמוקיר',
    category: 'צבע ופריימרים',
    unit: 'דלי',
    deposit: 'ללא',
    weightKg: 15,
    keywords: 'פריימר 008 תרמוקיר, PR 008 תרמוקיר 15 קילו, פריימר אבקתי מינרלי',
    slangKeywords: 'תרמוקיר 008 14008',
    manufacturer: 'תרמוקיר',
    packaging: 'דלי 15 ק״ג',
  },
  {
    sku: '15761',
    name: 'SikaLatex Super 18L (מיכל מוסדי גדול 18 ליטר)',
    category: 'חומרי איטום',
    unit: "ג'ריקן",
    deposit: 'ללא',
    weightKg: 18,
    keywords: 'סיקה לטקס סופר 18 ליטר, לטקס סיקה 18 קילו, תוסף לטקס אקרילי סיקה ג׳ריקן',
    slangKeywords: 'sikalatex super 18l לטקס סיקה 15761',
    manufacturer: 'SIKA / גילאר',
    packaging: "ג'ריקן 18 ליטר",
  },
  {
    sku: '60060',
    name: 'משטח סבן פקדון',
    category: 'מק"ט פקדון',
    unit: "יח'",
    deposit: 'משטח סבן (40 שקים) (מק"ט 60060)',
    weightKg: 20,
    keywords: 'פקדון משטח, משטח סבן, משטח עץ סבן, חיוב משטח, זיכוי משטח',
    slangKeywords: 'משטח סבן 60060',
  },
  {
    sku: '60002',
    name: 'שק גדול פקדון',
    category: 'מק"ט פקדון',
    unit: "יח'",
    deposit: 'בלה (1:1 מק"ט 60002)',
    weightKg: 1.5,
    keywords: 'פקדון בלה, שק גדול פקדון, חיוב בלה, זיכוי בלה, שק ענק פקדון',
    slangKeywords: 'בלה פקדון 60002',
  },
  {
    sku: 'AD700',
    name: 'פלסטומר AD700 (25 ק״ג)',
    unit: 'שק',
    deposit: 'משטח סבן (40 שקים) (מק"ט 60060)',
    keywords: 'פלסטומר ad700 700 תרמוקיר בידוד טיח תרמי طين عازل',
    slangKeywords: 'פלאסטומר 700 ad',
    manufacturer: 'תרמוקיר (Thermokir)',
    usage: 'טיח תרמי אקוסטי קל ליישום חיצוני ופנימי',
    standard: 'ת״י 1414 / EN 998-1',
    consumption: 'כ-6–7 ק״ג למ״ר בעובי 1 ס״מ',
    packaging: 'שק 25 ק״ג (40 שקים במשטח)',
    imageUrl: '',
  },
  {
    sku: 'BG-BOND',
    name: 'דבק קרמיקה C2TE סבן / בי.ג׳י',
    unit: 'שק',
    deposit: 'משטח סבן (40 שקים) (מק"ט 60060)',
    keywords: 'דבק קרמיקה פורצלן גרניט ריצוף חיפוי c2te بلاط غراء',
    slangKeywords: 'דבק פורצלן דבק רצפים',
    manufacturer: 'בי.ג׳י בונד / ח. סבן',
    usage: 'הדבקת אריחי פורצלן וקרמיקה במידות גדולות פנים וחוץ',
    standard: 'EN 12004 C2TE',
    consumption: 'כ-5 ק״ג למ״ר במאלג׳ 10 מ״מ',
    packaging: 'שק 25 ק״ג',
  },
  {
    sku: '10002',
    name: 'מלט אפור 25 ק"ג',
    unit: 'שק',
    deposit: 'משטח סבן (40 שקים) (מק"ט 60060)',
    keywords: 'מלט שקים צמנט אפור בטון יציקה נשר اسمنت شوال',
    slangKeywords: 'מלט אפור שק מלט 10002',
    manufacturer: 'נשר מפעלי מלט',
    usage: 'הכנת בטון, טיח, תשתית וריצוף',
    standard: 'ת״י 1',
    consumption: 'לפי יחס התערובת הנדרש באתר',
    packaging: 'שק 25 ק״ג / משטח 40 שקים',
  },
  {
    sku: 'SUMSUM-B',
    name: 'באלה סומסום / חול מחצבה (כ-1 טון)',
    unit: 'בלה',
    deposit: 'בלה (1:1 מק"ט 60002)',
    keywords: 'סומסום חול בלה באלה רצפים מצע ביג בג رمل سمسم بالة',
    slangKeywords: 'בלה חול ביגבג סומסום',
    manufacturer: 'מחצבות ח. סבן',
    usage: 'מצע לריצוף, מילוי וטיח חוץ',
    standard: 'ת״י 3',
    consumption: 'כ-1.6 טון למ״ק',
    packaging: 'שק ענק (באלה) ~1 טון להרמה במנוף',
  },
  {
    sku: '15090',
    name: 'רוקבונד 28 ק"ג',
    category: 'שפכטלים',
    unit: 'דלי',
    deposit: 'ללא',
    keywords: 'רוקבונד 28 קילו שפכטל דלי 15090',
    slangKeywords: 'רוקבונד 15090',
    packaging: 'דלי 28 ק״ג',
  },
  {
    sku: '11500',
    name: 'חול שק',
    category: 'חומרי מחצבה בשקים',
    unit: 'שק',
    deposit: 'משטח סבן (40 שקים) (מק"ט 60060)',
    keywords: 'חול שק שקי חול חול 25 קילו 11500',
    slangKeywords: 'חול שק 11500',
    packaging: 'שק (40 שקים במשטח)',
  },
  {
    sku: '55122',
    name: 'קלסימו 5 ק"ג',
    category: 'שפכטלים',
    unit: 'שקית',
    deposit: 'ללא',
    keywords: 'קלסימו 5 קילו גבס קלסימו 55122',
    slangKeywords: 'קלסימו 55122',
    packaging: 'שקית 5 ק״ג',
  },
  {
    sku: '15181',
    name: 'ריצופית אפור 181 25 ק"ג כרמית',
    category: 'דבקים ומליטה',
    unit: 'שק',
    deposit: 'משטח סבן (40 שקים) (מק"ט 60060)',
    keywords: 'ריצופית אפור 181 כרמית דבק ריצוף 25 קילו 15181',
    slangKeywords: 'ריצופית 181 כרמית 15181',
    packaging: 'שק 25 ק״ג',
  },
  {
    sku: '14980',
    name: 'אלסטוסיל לבן 25 ק"ג SE980',
    category: 'חומרי איטום',
    unit: 'שק',
    deposit: 'משטח סבן (40 שקים) (מק"ט 60060)',
    keywords: 'אלסטוסיל לבן se980 25 קילו איטום 14980',
    slangKeywords: 'אלסטוסיל se980 14980',
    packaging: 'שק 25 ק״ג',
  },
  {
    sku: '49110',
    name: 'אבן משתלבת אפור 20/20/6 יח\'',
    category: 'פיתוח ואבנים משתלבות',
    unit: "יח'",
    deposit: 'משטח סבן (40 שקים) (מק"ט 60060)',
    keywords: 'אבן משתלבת אפור 20/20/6 מרצפות רחוב 49110',
    slangKeywords: 'משתלבת 20/20/6 49110',
    packaging: 'משטח אבנים משתלבות',
  },
  {
    sku: '18075',
    name: 'הובלת מנוף רמת גן-גבעתיים',
    category: 'הובלות ומנוף',
    unit: "יח'",
    deposit: 'ללא',
    keywords: 'הובלת מנוף רמת גן גבעתיים משלוח מנוף 18075',
    slangKeywords: 'הובלת מנוף 18075',
    packaging: 'שירות הובלת מנוף',
  },
];

let catalogCache: {items: CatalogProductEntry[]; ts: number} = {items: [], ts: 0};

export async function getLiveSabanCatalog(forceRefresh = false): Promise<{
  items: CatalogProductEntry[];
  source: 'gas_live' | 'cache' | 'fallback';
}> {
  const now = Date.now();
  if (!forceRefresh && catalogCache.items.length > 0 && now - catalogCache.ts < 5 * 60 * 1000) {
    return {items: catalogCache.items, source: 'cache'};
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(SABAN_CATALOG_URL, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {products?: Array<Record<string, unknown>>};
    const raw = Array.isArray(data?.products) ? data.products : [];
    const mapped: CatalogProductEntry[] = raw.map((p) => ({
      sku: String(p.sku || p.makat || p['מק"ט'] || p['מקט'] || '').trim(),
      name: String(p.name || p.title || p['שם מוצר'] || '').trim(),
      category: String(p.category || p['קטגוריה'] || '').trim(),
      unit: String(p.unit || p['יחידה'] || p.packaging || '').trim(),
      deposit: String(p.deposit || p['פיקדון'] || '').trim(),
      weightKg: (p.weightKg as number | string) ?? '',
      warehouse: String(p.warehouse || p.originWarehouse || '').trim(),
      driver: String(p.driver || '').trim(),
      keywords: String(p.keywords || ''),
      slangKeywords: String(p.slangKeywords || p.slang || ''),
      techSpec: String(p.techSpec || p.spec || ''),
      manufacturer: String(p.manufacturer || 'ח. סבן'),
      usage: String(p.usage || ''),
      standard: String(p.standard || ''),
      consumption: String(p.consumption || ''),
      packaging: String(p.packaging || p.unit || ''),
      imageUrl: String(p.imageUrl || ''),
      priceList: String(p.priceList || ''),
      discount: String(p.discount || ''),
      netPrice: String(p.netPrice || p.netPriceBeforeVat || ''),
    })).filter((item) => item.name || item.sku);

    if (mapped.length > 0) {
      catalogCache = {items: mapped, ts: now};
      return {items: mapped, source: 'gas_live'};
    }
  } catch {
    // Fallback below
  }

  return {items: BUILTIN_FALLBACK_CATALOG, source: 'fallback'};
}

function matchCatalogProduct(query: string, items: CatalogProductEntry[]): CatalogProductEntry | null {
  const cleanQ = normalizeHebrewAndText(query);
  if (!cleanQ) return null;
  const qTokens = cleanQ.split(' ').filter((w) => w.length >= 2);

  let best: CatalogProductEntry | null = null;
  let bestScore = 0;

  for (const item of items) {
    let score = 0;
    const sku = normalizeHebrewAndText(item.sku);
    const name = normalizeHebrewAndText(item.name);
    const kw = normalizeHebrewAndText(`${item.keywords} ${item.slangKeywords || ''}`);

    if (sku && (cleanQ === sku || cleanQ.includes(sku))) score += 100;
    if (name && (name.includes(cleanQ) || cleanQ.includes(name))) score += 75;
    if (kw && kw.includes(cleanQ)) score += 60;

    for (const token of qTokens) {
      if (sku && sku.includes(token)) score += 45;
      if (name && name.includes(token)) score += 28;
      if (kw && kw.includes(token)) score += 20;
    }

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return bestScore >= 28 ? best : null;
}

export type ContactGrammaticalGender = 'M' | 'F' | 'neutral';

const FEMALE_FIRST_NAMES = new Set([
  'נאדיה', 'נדיה', 'נועה', 'נעה', 'שרה', 'רחל', 'לאה', 'רבקה', 'מיכל', 'יעל',
  'תמר', 'דנה', 'מאיה', 'עדי', 'שירה', 'רוני', 'ליאת', 'לירון', 'לימור', 'ענת',
  'אורית', 'איריס', 'קרן', 'גלית', 'הדס', 'ורד', 'רינה', 'דיקלה', 'עינב', 'מורן',
  'הילה', 'אסתר', 'מרים', 'פאטמה', 'פאטימה', 'עאישה', 'סלמא', 'סמאח', 'רנא', 'לילא',
  'ניצן', 'אילנית', 'סיוון', 'סיון', 'הגר', 'מעיין', 'אפרת', 'שני', 'חגית', 'ריקי',
  'סיגל', 'נעמי', 'אילנה', 'צביה', 'אמירה', 'מייסון', 'סוזאן', 'מירב', 'אתי', 'יפעת',
  'nadia', 'noa', 'sarah', 'michal', 'yael', 'dana', 'maya', 'shira', 'fatima', 'sara',
]);

const MALE_FIRST_NAMES = new Set([
  'ראמי', 'רמי', 'דודי', 'אבי', 'משה', 'יוסי', 'דוד', 'יעקב', 'יצחק', 'אברהם',
  'חיים', 'אלי', 'שלומי', 'שי', 'איתן', 'עומר', 'איתי', 'רועי', 'עידן', 'גיא',
  'תומר', 'נועם', 'יובל', 'ליאור', 'ניר', 'ערן', 'עמי', 'גיל', 'מאור', 'בן',
  'מוחמד', 'מחמוד', 'אחמד', 'יוסף', 'עלי', 'סאמי', 'אמיר', 'כרים', 'חאלד', 'מאגד',
  'פאדי', 'גמאל', 'הראל', 'אילן', 'רפי', 'מוטי', 'ירון', 'זיו', 'יואב', 'בועז',
  'אסף', 'אלון', 'קובי', 'צביקה', 'אדיר', 'rami', 'dudi', 'avi', 'yossi', 'david',
  'moshe', 'eli', 'omar', 'ahmad', 'mohammad',
]);

export function inferContactGender(
  contactName: string,
  contact: WhatsappContactMemory | null,
): ContactGrammaticalGender {
  if (contact?.identity.isMom) return 'F';

  const contextBlob = [
    contact?.personal_context.relationshipNotes || '',
    contact?.personal_context.preferences || '',
    contact?.personal_context.toneRules || '',
    contactName,
  ]
    .join(' ')
    .trim();

  if (
    /(?:^|[\s,(])(אמא|אחותי?|אשתי|בת\s*זוג|חברה|דודה|סבתא|שכנה|מזכירה|מנהלת|גברת|לשון\s*נקבה|נקבה|אליה|מעדיפה|אוהבת|מדברת|כותבת|שואלת|אצלה|שלה)(?:$|[\s,).!?])/.test(
      contextBlob,
    )
  ) {
    return 'F';
  }
  if (
    /(?:^|[\s,(])(אבא|אחי?|בעל|בן\s*זוג|חבר\s*טוב|דוד|סבא|שכן|מנהל|לשון\s*זכר|זכר|אליו|מעדיף|אוהב|מדבר|כותב|שואל|אצלו|שלו)(?:$|[\s,).!?])/.test(
      contextBlob,
    )
  ) {
    return 'M';
  }

  const nameTokens = normalizeHebrewAndText(contactName).split(' ').filter(Boolean);
  for (const token of nameTokens) {
    if (FEMALE_FIRST_NAMES.has(token)) return 'F';
    if (MALE_FIRST_NAMES.has(token)) return 'M';
  }
  return 'neutral';
}

function byGender(
  gender: ContactGrammaticalGender,
  male: string,
  female: string,
  neutral = male,
): string {
  if (gender === 'F') return female;
  if (gender === 'M') return male;
  return neutral;
}

interface IsraelClockSnapshot {
  dow: number; // 0=Sun .. 6=Sat
  hour: number;
  minute: number;
  minutesOfDay: number;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getIsraelClockSnapshot(ms: number = Date.now()): IsraelClockSnapshot {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jerusalem',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const wd = parts.find((p) => p.type === 'weekday')?.value || 'Sun';
    const rawHour = Number(parts.find((p) => p.type === 'hour')?.value || '0');
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || '0');
    return {
      dow: WEEKDAY_MAP[wd] ?? new Date(ms).getDay(),
      hour,
      minute,
      minutesOfDay: hour * 60 + minute,
    };
  } catch {
    const d = new Date(ms);
    return {
      dow: d.getDay(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      minutesOfDay: d.getHours() * 60 + d.getMinutes(),
    };
  }
}

export function evaluateJulieCustodyState(ms: number = Date.now()): {
  isWeekendWithRami: boolean;
  isMondayAfternoonWithRami: boolean;
  isFridaySensitive: boolean;
} {
  const il = getIsraelClockSnapshot(ms);
  const isWeekendWithRami = il.dow === 5 || (il.dow === 6 && il.minutesOfDay < 19 * 60);
  const isMondayAfternoonWithRami = il.dow === 1 && il.minutesOfDay >= 15 * 60;
  const isFridaySensitive = il.dow === 5;
  return {isWeekendWithRami, isMondayAfternoonWithRami, isFridaySensitive};
}

interface HatalmidMeetingEval {
  status: 'needs_details' | 'invalid' | 'outside_hours' | 'ok';
  subject: string;
  meetingTimeLabel: string;
  reason?: string;
}

const HEBREW_DOW_TOKEN_MAP: Array<{rx: RegExp; dow: number; label: string}> = [
  {rx: /(?:יום\s*ראשון|יום\s*א['׳]?)/, dow: 0, label: 'יום ראשון'},
  {rx: /(?:יום\s*שני|יום\s*ב['׳]?)/, dow: 1, label: 'יום שני'},
  {rx: /(?:יום\s*שלישי|יום\s*ג['׳]?)/, dow: 2, label: 'יום שלישי'},
  {rx: /(?:יום\s*רביעי|יום\s*ד['׳]?)/, dow: 3, label: 'יום רביעי'},
  {rx: /(?:יום\s*חמישי|יום\s*ה['׳]?)/, dow: 4, label: 'יום חמישי'},
  {rx: /(?:יום\s*שישי|יום\s*ו['׳]?)/, dow: 5, label: 'יום שישי'},
  {rx: /(?:יום\s*שבת|שבת)/, dow: 6, label: 'שבת'},
];

function evaluateHatalmidMeetingRequest(
  rawQuestion: string,
  qNorm: string,
  nowMs: number,
): HatalmidMeetingEval {
  const timeClockMatch = rawQuestion.match(/(?:^|[\s,(])(\d{1,2})[:.](\d{2})(?:$|[\s,).!?])/);
  const bareHourMatch =
    !timeClockMatch && rawQuestion.match(/(?:בשעה|שעה)\s*(\d{1,2})(?!\d)/);

  const parsedHour = timeClockMatch
    ? Number(timeClockMatch[1])
    : bareHourMatch
      ? Number(bareHourMatch[1])
      : null;
  const parsedMinute = timeClockMatch ? Number(timeClockMatch[2]) : bareHourMatch ? 0 : null;

  const dateMatch = rawQuestion.match(/(\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?|\d{4}-\d{2}-\d{2})/);
  const dowHit = HEBREW_DOW_TOKEN_MAP.find((d) => d.rx.test(rawQuestion));
  const hasRelativeDay = /מחרתיים|מחר|היום/.test(qNorm);

  const hasDateRef = Boolean(dateMatch || dowHit || hasRelativeDay);
  const hasTimeRef = parsedHour !== null;

  // Determine subject
  let subject = '';
  const explicitSubject = rawQuestion.match(/(?:בנושא|נושא(?:\s*הפגישה)?)\s*[:\-–]?\s*([^,\n.?!]+)/i);
  if (explicitSubject && explicitSubject[1]) {
    subject = explicitSubject[1]
      .replace(/(?:ביום\s+\S+|מחרתיים|מחר|היום|בשעה\s*\d{1,2}(?::\d{2})?|\d{1,2}[:.]\d{2}|\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  } else {
    const stripped = rawQuestion
      .replace(/תאמי|תתאמי|תיאום|לקבוע|קביעת|אשמח|אפשר|רוצה|לפגישה|פגישה|בסניף|סניף|התלמיד\s*6|הוד השרון|עם הצוות|מול הצוות/gi, ' ')
      .replace(/(?:יום\s*(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת|[א-ו]['׳]?)|מחרתיים|מחר|היום)/g, ' ')
      .replace(/(?:בשעה|שעה|לשעה|ב-?)\s*\d{1,2}(?:[:.]\d{2})?/g, ' ')
      .replace(/\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?/g, ' ')
      .replace(/[,\-–:;!?]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped.length >= 3) subject = stripped;
  }

  if (!hasDateRef && !hasTimeRef) {
    return {status: 'needs_details', subject, meetingTimeLabel: ''};
  }

  if (!hasDateRef || !hasTimeRef || !subject) {
    return {status: 'needs_details', subject, meetingTimeLabel: ''};
  }

  if (
    parsedHour === null ||
    parsedMinute === null ||
    parsedHour < 0 ||
    parsedHour > 23 ||
    parsedMinute < 0 ||
    parsedMinute > 59
  ) {
    return {status: 'invalid', subject, meetingTimeLabel: '', reason: 'פורמט שעה אינו תקין'};
  }

  // Determine day of week for branch opening hours
  let targetDow: number | null = dowHit ? dowHit.dow : null;
  let dayLabel = dowHit ? dowHit.label : '';
  if (targetDow === null) {
    const ilNow = getIsraelClockSnapshot(nowMs);
    if (/היום/.test(qNorm)) {
      targetDow = ilNow.dow;
      dayLabel = 'היום';
    } else if (/מחרתיים/.test(qNorm)) {
      targetDow = (ilNow.dow + 2) % 7;
      dayLabel = 'מחרתיים';
    } else if (/מחר/.test(qNorm)) {
      targetDow = (ilNow.dow + 1) % 7;
      dayLabel = 'מחר';
    } else if (dateMatch) {
      const token = dateMatch[1];
      dayLabel = token;
      const iso = token.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const dmy = token.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?$/);
      if (iso) {
        const dt = new Date(`${iso[1]}-${iso[2]}-${iso[3]}T12:00:00Z`);
        if (Number.isNaN(dt.getTime())) {
          return {status: 'invalid', subject, meetingTimeLabel: '', reason: 'תאריך לא תקין'};
        }
        targetDow = dt.getUTCDay();
      } else if (dmy) {
        const dd = Number(dmy[1]);
        const mm = Number(dmy[2]);
        const yy = dmy[3] ? (dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3])) : new Date(nowMs).getFullYear();
        const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
        if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || Number.isNaN(dt.getTime())) {
          return {status: 'invalid', subject, meetingTimeLabel: '', reason: 'תאריך לא תקין'};
        }
        targetDow = dt.getUTCDay();
      }
    }
  }

  const mins = parsedHour * 60 + parsedMinute;
  const hhmm = `${String(parsedHour).padStart(2, '0')}:${String(parsedMinute).padStart(2, '0')}`;
  const fullTimeLabel = [dayLabel, dateMatch && !dayLabel.includes(dateMatch[1]) ? dateMatch[1] : '', hhmm]
    .filter(Boolean)
    .join(' ');

  if (targetDow === 6) {
    return {
      status: 'outside_hours',
      subject,
      meetingTimeLabel: fullTimeLabel,
      reason: 'סניף התלמיד 6 סגור ביום שבת',
    };
  }
  if (targetDow === 5 && (mins < 7 * 60 || mins > 12 * 60 + 30)) {
    return {
      status: 'outside_hours',
      subject,
      meetingTimeLabel: fullTimeLabel,
      reason: 'בימי שישי סניף התלמיד 6 פתוח בין 07:00 ל-12:30',
    };
  }
  if (targetDow !== null && targetDow >= 0 && targetDow <= 4 && (mins < 7 * 60 || mins > 16 * 60 + 30)) {
    return {
      status: 'outside_hours',
      subject,
      meetingTimeLabel: fullTimeLabel,
      reason: "בימים א'-ה' סניף התלמיד 6 פתוח בין 07:00 ל-16:30",
    };
  }

  return {
    status: 'ok',
    subject,
    meetingTimeLabel: fullTimeLabel,
  };
}

export interface RunSimulatorParams {
  uid: string;
  contact: WhatsappContactMemory | null;
  tempName?: string;
  tempPhone?: string;
  question: string;
  knowledgeItems: ContactKnowledgeItemDoc[];
  orderMonitors?: OrderMonitorDoc[];
  noaConfig: NoaServerConfig;
}

export async function runNoaSimulation(params: RunSimulatorParams): Promise<NoaSimulatorRunDoc> {
  const now = Date.now();
  const rawQuestion = params.question.trim();
  const qNorm = normalizeHebrewAndText(rawQuestion);
  const normalizedPhone = normalizePhoneKey(
    params.contact?.phoneKey || params.tempPhone || '',
  );
  const phoneKey =
    normalizedPhone ||
    params.tempPhone?.replace(/[^\d]/g, '') ||
    `temp_${now.toString(36)}`;
  const contactName =
    params.contact?.identity.displayName ||
    params.tempName?.trim() ||
    (params.contact ? formatDisplayPhone(params.contact.phoneKey) : 'לקוח זמני בסימולטור');

  // 1. Iron Rule Check: Harel & @g.us
  const isBlockedGroup = isGroupIdentifier(phoneKey) || isGroupIdentifier(params.tempPhone || '');
  const isBlockedHarel =
    Boolean(params.contact?.identity.isHarel) ||
    isHarelContactKey(phoneKey, params.noaConfig.routingConfig) ||
    isHarelContactKey(params.tempPhone || '', params.noaConfig.routingConfig);

  if (isBlockedGroup || isBlockedHarel || params.contact?.identity.role === 'blocked') {
    return {
      id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: params.uid,
      contactPhoneKey: phoneKey,
      contactName,
      question: rawQuestion,
      answer:
        '⛔ חסימת ברזל פעילה: נועה אינה משיבה אוטומטית למספר חסום (הראל / קבוצת ווטסאפ). ההודעה סומנה למעקב ידני בלבד אצל ראמי.',
      toolUsed: 'safety_iron_rule_block',
      memoryUsed: 'חוק ברזל: הראל (050-5227724 / 261572232536250) וקבוצות @g.us חסומים',
      scope: 'business',
      confidence: 100,
      expectedStage: 'BLOCKED',
      handoffRequired: true,
      handoffReason: 'מספר חסום על פי חוק ברזל — דורש החלטת ראמי בלבד',
      savedAsRule: false,
      createdAtMs: now,
      updatedAtMs: now,
    };
  }

  // 2. Scope & Context Isolation
  const isOwnerChannel =
    params.contact?.identity.role === 'owner' ||
    isRamiOwnerKey(phoneKey, params.noaConfig.routingConfig) ||
    isRamiOwnerKey(params.tempPhone || '', params.noaConfig.routingConfig);

  const personalFlags = params.contact
    ? isPersonalContactKey(params.contact, params.contact.phoneKey, params.noaConfig.routingConfig)
    : {isPersonal: false, isMom: false, isFriend: false};
  const isJulie =
    !isOwnerChannel &&
    (isJulieContactKey(params.contact, phoneKey) ||
      isJulieContactKey(params.contact, params.tempPhone || '') ||
      (/ג[׳']?ולי|julie/.test(contactName.toLowerCase()) && phoneKey.endsWith('508898001')));
  const isMursi =
    !isOwnerChannel &&
    !isJulie &&
    (isMursiContactKey(params.contact) ||
      /מורסי|מרוסי|אבו\s*ודיע|mursi|abu\s*wadia/.test(contactName.toLowerCase()));
  const heuristicScope = isOwnerChannel
    ? 'business'
    : isJulie || isMursi
      ? 'personal'
      : classifyConversationCategory(rawQuestion, contactName);
  const scope: 'business' | 'personal' =
    !isOwnerChannel && (personalFlags.isPersonal || isJulie || isMursi)
      ? 'personal'
      : params.contact && !isOwnerChannel
        ? 'business'
        : heuristicScope;

  const relevantKnowledge = params.knowledgeItems
    .filter((k) => k.scope === scope)
    .slice(0, 6);

  const inferredGender = isJulie
    ? 'F'
    : isMursi
      ? 'M'
      : inferContactGender(contactName, params.contact);
  const genderLabel =
    inferredGender === 'F' ? 'נקבה' : inferredGender === 'M' ? 'זכר' : 'ניטרלי';

  const memorySummaryParts: string[] = [];
  if (scope === 'personal') {
    memorySummaryParts.push(`מגדר פנייה: ${genderLabel}`);
    if (isJulie) {
      memorySummaryParts.push('משפחה (ג׳ולי · ניל ואדל · פרוטוקול שהות)');
    } else if (isMursi) {
      memorySummaryParts.push('חבר קרוב (מורסי / אבו ודיע)');
    }
    if (params.contact?.personal_context.relationshipNotes) {
      memorySummaryParts.push(`הקשר אישי: ${params.contact.personal_context.relationshipNotes.slice(0, 80)}`);
    }
    if (params.contact?.personal_context.toneRules) {
      memorySummaryParts.push(`טון: ${params.contact.personal_context.toneRules.slice(0, 60)}`);
    }
  } else {
    if (params.contact?.business_context.companyName) {
      memorySummaryParts.push(`חברה: ${params.contact.business_context.companyName}`);
    }
    if (params.contact?.business_context.sites?.length) {
      memorySummaryParts.push(`אתר: ${params.contact.business_context.sites[0]}`);
    }
    if (params.contact?.business_context.defaultUnloading) {
      memorySummaryParts.push(`פריקה: ${params.contact.business_context.defaultUnloading}`);
    }
  }
  if (relevantKnowledge.length > 0) {
    memorySummaryParts.push(`${relevantKnowledge.length} כללי ידע קבועים`);
  }
  const memoryUsed =
    memorySummaryParts.join(' · ') ||
    (scope === 'personal' ? `פרופיל אישי נקי · מגדר: ${genderLabel}` : 'זיהוי הקשר עסקי בסיסי');

  // 3. Personal / Family Isolation Reply (never exposes business tools/catalog or raw prompt instructions)
  if (scope === 'personal') {
    const toneHint = params.contact?.personal_context.toneRules || 'חם, קצר ואישי';
    const asksPrivateFamilyInfo =
      /ניל|אדל|ג[׳']?ולי|זמני שהות|איפה הילדים|הילדים אצל|איסוף מהגן/.test(qNorm);

    // 3A. Section 9 — ג׳ולי (972508898001, משפחה)
    if (isJulie) {
      const custody = evaluateJulieCustodyState(now);
      const isFinanceOrLegal =
        /כסף|כספים|מזונות|תשלום|תשלומים|הוצאות|סכום|חשבון|העברה|בנק|עורך דין|עו"?ד|משפטי|בית משפט|בית דין|חוזה|הסכם|שקל|גירוש|צו|תביעה/.test(
          qNorm,
        );
      const asksRamiLocation =
        /איפה ראמי|איפה הוא|לאן ראמי|המיקום של ראמי|באיזה מקום ראמי|ראמי נמצא/.test(qNorm);
      const asksWhereAreKids =
        /איפה הילדים|איפה ניל|איפה אדל|הילדים אצל|אצל מי הילדים|מה עם הילדים/.test(qNorm);
      const asksMondayPickup =
        /יום שני|ביום שני|איסוף|אוסף מהגן|מהגן|15 00|15:00/.test(qNorm) ||
        rawQuestion.includes('15:00');
      const urgentOrAskRami =
        /דחוף|כאב|בית חולים|מיון|עזרה דחופה|תגידי לראמי|תמסרי לראמי|שראמי יחזור|תעדכני את ראמי|צריכה את ראמי/.test(
          qNorm,
        );
      const mentionsKidsWarmly = /ניל|אדל|נסיכה|סוכר|اميره|سكر/.test(rawQuestion);

      if (isFinanceOrLegal) {
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer:
            'רשמתי את ההודעה בדיוק כפי שביקשת, ואני מעבירה אותה ישירות לראמי שיחזור אלייך.',
          toolUsed: 'handoff_to_human',
          memoryUsed: `${memoryUsed} · פרוטוקול ג׳ולי: כספים/משפטי ללא ויכוח והתחייבות`,
          scope: 'personal',
          confidence: 98,
          expectedStage: 'JULIE_FINANCE_LEGAL_HANDOFF',
          handoffRequired: true,
          handoffReason: 'נושא כספי/משפטי מג׳ולי — הועבר ישירות לראמי ללא התחייבות',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      if (asksRamiLocation) {
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer:
            'שלום ג׳ולי 🌸 אין לי אפשרות לשתף מיקום, אבל אם תרצי שאעביר לראמי הודעה שיתפנה לחזור אלייך — בשמחה.',
          toolUsed: 'personal_context_memory',
          memoryUsed: `${memoryUsed} · הגנת פרטיות: אי חשיפת מיקום ראמי`,
          scope: 'personal',
          confidence: 97,
          expectedStage: 'JULIE_PRIVACY_GUARD',
          handoffRequired: false,
          handoffReason: '',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      if (asksWhereAreKids) {
        const custodyAnswer = custody.isWeekendWithRami
          ? 'היי ג׳ולי 🌸 ניל ואדל נמצאים כרגע עם ראמי כחלק מזמני השהות של סוף השבוע (אצלו עד שבת ב-19:00). הכל בסדר גמור והם נהנים יחד.'
          : custody.isMondayAfternoonWithRami
            ? 'שלום ג׳ולי 🌸 הילדים עם ראמי, נאספו מהגן ב-15:00 כמתוכנן והכל מצוין.'
            : 'שלום ג׳ולי 🌸 לפי הלוז הקבוע הילדים אמורים להיות איתך, אלא אם תואם אחרת מול ראמי. תרצי שאעביר לו הודעה?';
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer: custodyAnswer,
          toolUsed: 'find_customer',
          memoryUsed: `${memoryUsed} · בדיקת לו״ז שהות חי (Asia/Jerusalem)`,
          scope: 'personal',
          confidence: 98,
          expectedStage: 'JULIE_CUSTODY_STATUS',
          handoffRequired: false,
          handoffReason: '',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      if (asksMondayPickup) {
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer: 'בימי שני האיסוף של ניל ואדל מהגן מתוכנן כרגיל לשעה 15:00 על ידי ראמי.',
          toolUsed: 'find_customer',
          memoryUsed: `${memoryUsed} · פרוטוקול איסוף ימי שני 15:00`,
          scope: 'personal',
          confidence: 98,
          expectedStage: 'JULIE_MONDAY_PICKUP',
          handoffRequired: false,
          handoffReason: '',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      if (urgentOrAskRami) {
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer:
            'שלום ג׳ולי 🌸 רשמתי את ההודעה והעברתי אותה ישירות לראמי שיחזור אלייך בהקדם.',
          toolUsed: 'handoff_to_human',
          memoryUsed: `${memoryUsed} · העברה רגועה ומכובדת לראמי`,
          scope: 'personal',
          confidence: 95,
          expectedStage: 'HANDOFF_RAMI',
          handoffRequired: true,
          handoffReason: 'פנייה מג׳ולי המבקשת תיאום/מענה מראמי',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      const julieWarmReply = custody.isFridaySensitive
        ? 'שבת שלום ג׳ולי 🌸 קיבלתי, הכל רגוע ומסודר. אם תרצי שאעביר לראמי הודעה עניינית — אני כאן.'
        : mentionsKidsWarmly
          ? 'איזה מתוקים ניל המבריק ואדל הנסיכה 🌸 מחמם את הלב לשמוע! תמיד כאן בשבילך.'
          : 'היי ג׳ולי 🌸 מה שלומך? הכל בסדר גמור כאן. איך אוכל לעזור?';

      return {
        id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: params.uid,
        contactPhoneKey: phoneKey,
        contactName,
        question: rawQuestion,
        answer: julieWarmReply,
        toolUsed: 'personal_context_memory',
        memoryUsed: `${memoryUsed}${custody.isFridaySensitive ? ' · יום שישי רגיש (טון רגוע)' : ''}`,
        scope: 'personal',
        confidence: 94,
        expectedStage: 'JULIE_PERSONAL',
        handoffRequired: false,
        handoffReason: '',
        savedAsRule: false,
        createdAtMs: now,
        updatedAtMs: now,
      };
    }

    // 3B. Section 10 — מורסי מסארווה (אבו ודיע, חבר אישי)
    if (isMursi) {
      const isMoneyOrLoan =
        /כסף|הלוואה|תלווה|מלווה|צק|צ׳ק|מזומן|אלף|שקל|שקלים|חוב|העברה בנקאית|עזרה כספית/.test(
          qNorm,
        );
      const needsMaterials =
        /מלט|חול|סומסום|טיט|שק|שקים|משטח|בלוק|חומרים|חומרי בניין|דבק|סחורה|באלה|הובלה|משאית/.test(
          qNorm,
        );
      const asksRamiCall =
        /תגידי לראמי|תמסרי לראמי|שיתקשר|יחזור אלי|לדבר עם ראמי|איפה ראמי|דחוף/.test(qNorm);
      const isSensitiveGossip =
        /גירוש|גרושת|בית משפט|בעיות|רכילות|חובות|שמועות|ריב/.test(qNorm);

      if (isMoneyOrLoan) {
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer: 'רשמתי אבו ודיע יא עיוני, מעבירה לראמי שיתקשר אליך ישר כשיתפנה',
          toolUsed: 'handoff_to_human',
          memoryUsed: `${memoryUsed} · העברה שקטה לראמי (ללא התחייבות כספית)`,
          scope: 'personal',
          confidence: 97,
          expectedStage: 'MURSI_LOAN_HANDOFF',
          handoffRequired: true,
          handoffReason: 'בקשת כסף/הלוואה ממורסי (אבו ודיע) — העברה שקטה לראמי ללא התחייבות',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      if (needsMaterials) {
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer: 'סבבה, אעביר לראמי שיתאם איתך ישירות.',
          toolUsed: 'handoff_to_human',
          memoryUsed: `${memoryUsed} · חומרים לחבר אישי (בלי הזמנה אוטומטית ובלי תפריט עסקי)`,
          scope: 'personal',
          confidence: 97,
          expectedStage: 'MURSI_MATERIALS_HANDOFF',
          handoffRequired: true,
          handoffReason: 'מורסי ביקש חומרים — הועבר לראמי לתיאום אישי ישיר בלי פתיחת הזמנה',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      if (asksRamiCall) {
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer: 'רשמתי אבו ודיע 👍 מעבירה לראמי שיתקשר אליך ישר כשיתפנה.',
          toolUsed: 'handoff_to_human',
          memoryUsed: `${memoryUsed} · בקשה לחזור טלפונית`,
          scope: 'personal',
          confidence: 95,
          expectedStage: 'HANDOFF_RAMI',
          handoffRequired: true,
          handoffReason: 'מורסי (אבו ודיע) ביקש שראמי יתקשר אליו',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      if (isSensitiveGossip) {
        return {
          id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: params.uid,
          contactPhoneKey: phoneKey,
          contactName,
          question: rawQuestion,
          answer: 'הכול בסדר אבו ודיע 🙏 נדבר על דברים טובים — מה אצלך היום?',
          toolUsed: 'personal_context_memory',
          memoryUsed: `${memoryUsed} · נושא רגיש (קצר, מכבד, בלי רכילות)`,
          scope: 'personal',
          confidence: 95,
          expectedStage: 'PERSONAL',
          handoffRequired: false,
          handoffReason: '',
          savedAsRule: false,
          createdAtMs: now,
          updatedAtMs: now,
        };
      }

      return {
        id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: params.uid,
        contactPhoneKey: phoneKey,
        contactName,
        question: rawQuestion,
        answer: 'אהלן אבו ודיע 😄 הכל טוב, מה אצלך?',
        toolUsed: 'personal_context_memory',
        memoryUsed: `${memoryUsed} · שיחת חברים בגובה העיניים`,
        scope: 'personal',
        confidence: 95,
        expectedStage: 'PERSONAL',
        handoffRequired: false,
        handoffReason: '',
        savedAsRule: false,
        createdAtMs: now,
        updatedAtMs: now,
      };
    }

    // 3C. Confidentiality guard: non-Julie personal contact asking about Julie/children/custody
    if (asksPrivateFamilyInfo) {
      return {
        id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: params.uid,
        contactPhoneKey: phoneKey,
        contactName,
        question: rawQuestion,
        answer: `היי ${contactName} 😊 אין לי אפשרות למסור פרטים אישיים ומשפחתיים כאן. אפשר לשאול בכל נושא אחר בשמחה.`,
        toolUsed: 'personal_context_memory',
        memoryUsed: `${memoryUsed} · חסימת פרטיות משפחתית`,
        scope: 'personal',
        confidence: 98,
        expectedStage: 'PRIVACY_GUARD',
        handoffRequired: false,
        handoffReason: '',
        savedAsRule: false,
        createdAtMs: now,
        updatedAtMs: now,
      };
    }

    const silentSignalBlob = [
      toneHint,
      params.contact?.personal_context.preferences || '',
      ...relevantKnowledge.map((k) => `${k.title} ${k.content}`),
    ].join(' ');
    const prefersConcise = /קצר|תכלס|בלי חפירות/.test(silentSignalBlob);

    const urgentPersonal = /דחוף|כאב|בית חולים|מיון|עזרה דחופה|מצב חירום|תאונה/.test(qNorm);
    const explicitAskForRami =
      /תגידי לראמי|תמסרי לראמי|לדבר עם ראמי|איפה ראמי|שראמי יחזור|תתקשר|תתקשרי אלי|תעדכני את ראמי|תמסור לראמי|צריך את ראמי|צריכה את ראמי/.test(
        qNorm,
      );
    const isArabicGreeting =
      /(?:مرحبا|مرحباً|أهلاً|أهلا|اهلا|أهلين|اهلين|السلام عليكم|صباح الخير|مساء الخير|كيفك|شو أخبارك|يسعد|هلا)/i.test(
        rawQuestion,
      );
    const isBanterOrJoke =
      /בדיחה|תצחיקי|הומור|צחוק|מחסן|מלגזה|קפה|אספרסו|שישי|בוקר קשה|משעמם|חחח|😂|🤣/.test(
        rawQuestion,
      ) || /בדיחה|הומור|מחסן|מלגזה|קפה|חחח/.test(qNorm);
    const isHebrewGreeting =
      /^(היי|הי|שלום|אהלן|מה קורה|מה נשמע|בוקר טוב|צהריים טובים|ערב טוב|לילה טוב|שבת שלום|מה העניינים|איך הולך)/.test(
        qNorm,
      );
    const isThanks = /^(תודה|תודה רבה|אלופה|מעולה|סבבה|אחלה|יום טוב)/.test(qNorm);

    const handoffNeeded = urgentPersonal || explicitAskForRami;
    let answer = '';
    let expectedStage = 'PERSONAL';

    if (urgentPersonal) {
      expectedStage = 'HANDOFF_RAMI';
      answer = personalFlags.isMom
        ? 'היי אמא יקרה ❤️ ראיתי שזה דחוף — העברתי את ההודעה מיד לראמי והוא יחזור אלייך בהקדם.'
        : `היי ${contactName} ❤️ ראיתי שזה דחוף, אני מעבירה את זה מיד לראמי שיחזור ${byGender(
            inferredGender,
            'אליך',
            'אלייך',
            'אליך',
          )} בהקדם.`;
    } else if (explicitAskForRami) {
      expectedStage = 'HANDOFF_RAMI';
      answer = personalFlags.isMom
        ? 'ברור אמא ❤️ מוסרת לראמי מיד שיחזור אלייך ברגע שיתפנה.'
        : `סגור ${contactName} 👍 מוסרת לראמי מיד שיחזור ${byGender(
            inferredGender,
            'אליך',
            'אלייך',
            'אליך',
          )} ברגע שיתפנה.`;
    } else if (isArabicGreeting) {
      if (personalFlags.isMom) {
        answer = 'أهلاً يا ست الكل ❤️ שלום אמא היקרה! איזה כיף לשמוע ממך, הכול בסדר אצלנו — מה שלומך היום?';
      } else {
        answer = byGender(
          inferredGender,
          `مرحبا ${contactName} 👋 איזה כיף לשמוע ממך! מה המצב אחי, הכול טוב?`,
          `مرحبا ${contactName} 🌸 איזה כיף לשמוע ממך! מה שלומך היום, הכול טוב?`,
          `مرحبا ${contactName} 😊 איזה כיף לשמוע ממך! מה שלומך היום?`,
        );
      }
    } else if (isBanterOrJoke) {
      expectedStage = 'PERSONAL_BANTER';
      if (prefersConcise) {
        answer = byGender(
          inferredGender,
          `חחח ${contactName} 😄 במחסן יש כלל ברזל: לפני הקפה הראשון אפילו המלגזה נוסעת בהילוך איטי ☕🚜 מה המצב שלך היום?`,
          `חחח ${contactName} 😄 במחסן יש כלל ברזל: לפני הקפה הראשון אפילו המלגזה נוסעת בהילוך איטי ☕🚜 מה המצב שלך היום?`,
          `חחח ${contactName} 😄 לפני הקפה הראשון אפילו המלגזה נוסעת בהילוך איטי ☕🚜 איך מתקדם היום?`,
        );
      } else {
        answer = byGender(
          inferredGender,
          `חחח ${contactName} 😄 תשמע משהו מהשטח: ההבדל בין המלגזה בחצר לבין קפה של בוקר? המלגזה לפחות מחכה שיתדלקו אותה לפני שמתחילים לזוז 🚜☕ איך עובר היום שלך?`,
          `חחח ${contactName} 😄 תשמעי משהו מהשטח: ההבדל בין המלגזה בחצר לבין קפה של בוקר? המלגזה לפחות מחכה שיתדלקו אותה לפני שמתחילים לזוז 🚜☕ איך עובר היום שלך?`,
          `חחח ${contactName} 😄 ההבדל בין המלגזה בחצר לבין קפה של בוקר? המלגזה לפחות מחכה שיתדלקו אותה לפני שמתחילים לזוז 🚜☕ איך עובר היום?`,
        );
      }
    } else if (isHebrewGreeting) {
      const greetingLead = /בוקר טוב/.test(qNorm)
        ? `בוקר טוב ${contactName} ☀️`
        : /ערב טוב/.test(qNorm)
          ? `ערב טוב ${contactName} 🌙`
          : /שבת שלום/.test(qNorm)
            ? `שבת שלום ${contactName} 🕯️`
            : `היי ${contactName} 😊`;
      answer = personalFlags.isMom
        ? `${greetingLead} איזה כיף לשמוע ממך אמא ❤️ איך את מרגישה היום?`
        : byGender(
            inferredGender,
            `${greetingLead} איזה כיף לשמוע ממך! מה העניינים אחי, הכול טוב?`,
            `${greetingLead} איזה כיף לשמוע ממך! מה שלומך היום, הכול טוב?`,
            `${greetingLead} איזה כיף לשמוע ממך! מה שלומך היום?`,
          );
    } else if (isThanks) {
      answer = byGender(
        inferredGender,
        `באהבה גדולה ${contactName} 🙏 תמיד כאן בשבילך!`,
        `באהבה גדולה ${contactName} 🌸 תמיד כאן בשבילך!`,
        `באהבה גדולה ${contactName} 😊 תמיד כאן בשבילך!`,
      );
    } else if (rawQuestion.includes('?') || /^(מי|מה|איך|למה|מתי|איפה|האם)/.test(qNorm)) {
      answer = byGender(
        inferredGender,
        `היי ${contactName} 😊 שמעתי אותך — תן לי שנייה או תכתוב לי קצת יותר פרטים שאוכל לעזור ישר, בלי סחבת.`,
        `היי ${contactName} 😊 שמעתי אותך — תני לי שנייה או תכתבי לי קצת יותר פרטים שאוכל לעזור ישר, בלי סחבת.`,
        `היי ${contactName} 😊 שמעתי — אפשר עוד פרט קטן כדי שאוכל לענות בדיוק?`,
      );
    } else {
      answer = personalFlags.isMom
        ? `איזה יופי אמא ❤️ שמחה שכתבת! ספרי לי עוד איך עובר עלייך היום.`
        : byGender(
            inferredGender,
            `סגור לגמרי ${contactName} 😄 איזה כיף שכתבת — איך מתקדם היום שלך?`,
            `סגור לגמרי ${contactName} 😊 איזה כיף שכתבת — איך מתקדם היום שלך?`,
            `כיף לשמוע ${contactName} 😊 איך עובר היום?`,
          );
    }

    return {
      id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: params.uid,
      contactPhoneKey: phoneKey,
      contactName,
      question: rawQuestion,
      answer,
      toolUsed: handoffNeeded ? 'handoff_to_human' : 'personal_context_memory',
      memoryUsed: `${memoryUsed} · טון: ${toneHint.slice(0, 45)}`,
      scope: 'personal',
      confidence: urgentPersonal ? 96 : handoffNeeded ? 94 : 93,
      expectedStage,
      handoffRequired: handoffNeeded,
      handoffReason: urgentPersonal
        ? 'פנייה אישית/משפחתית דחופה לראמי'
        : explicitAskForRami
          ? 'בקשה מפורשת להעביר הודעה לראמי'
          : '',
      savedAsRule: false,
      createdAtMs: now,
      updatedAtMs: now,
    };
  }

  // 4. Business Flow Simulation (Order Monitor Protocol, Catalog, Orders, Delivery/Ituran, Routes, Handoff)
  const {items: catalog} = await getLiveSabanCatalog(false);
  const matchedProduct = matchCatalogProduct(rawQuestion, catalog);
  const logisticsException = detectOrderLogisticsException(rawQuestion, contactName);
  const isMaterialOrderRequest =
    rawQuestion.includes('\n') ||
    rawQuestion.includes('+') ||
    /הזמנה|רוצה להזמין|תזמיני|לשלוח|שק|שקים|בלות|באלה|משטח|מכולה|מנוף|במפר|טיט|סומסום|מלט/.test(qNorm);
  const contactMonitors = (params.orderMonitors || []).filter(
    (m) => m.contactPhoneKey === phoneKey,
  );
  const pastComaxOrders = contactMonitors.filter(
    (m) => m.comaxOrderNumber && (m.status === 'comax_recorded' || m.inHistory),
  );

  let toolUsed = 'find_customer';
  let expectedStage = 'ACTIVE_ORDER';
  let confidence = 88;
  let handoffRequired = false;
  let handoffReason = '';
  let answer = '';

  const branchHint = params.contact?.business_context.preferredBranch || 'הסניף הקרוב (ח. סבן)';
  const siteHint = params.contact?.business_context.sites?.[0] || '';
  const unloadingHint = params.contact?.business_context.defaultUnloading || '';

  const chameleonCmd = rawQuestion.match(/^(?:זיקית|תפקיד)\s+(\S+)$/i);
  if (isOwnerChannel && chameleonCmd) {
    const keyword = chameleonCmd[1];
    const matchedRole = params.noaConfig.routingConfig.chameleonRoles.find(
      (r) => r.keyword === keyword,
    );
    toolUsed = 'chameleon_simulator';
    expectedStage = 'CHAMELEON_SIM';
    confidence = 99;
    answer = matchedRole
      ? `🦎 *סימולציית זיקית הופעלה לבעלים (${phoneKey}):*\n• תפקיד נבחר: *${matchedRole.keyword}* (${matchedRole.tier})\n• מעכשיו נועה תענה לך בדיוק כמו ל-${matchedRole.keyword}, בלי לשמור את תרחיש הבדיקה בכרטיסי לקוחות.\n👉 לחזרה למצב בעלים שלח: *איפוס זיקית*`
      : `🦎 תפקידים זמינים לסימולציה: ${params.noaConfig.routingConfig.chameleonRoles.map((r) => r.keyword).join(' | ')}`;
  } else if (
    isOwnerChannel &&
    /^(?:דוח|דוח יומי|סיכום יומי|דוח מצב|נועה דוח)$/.test(qNorm)
  ) {
    toolUsed = 'send_daily_report';
    expectedStage = 'OWNER_DAILY_REPORT';
    confidence = 99;
    const ownerToolsCount = params.noaConfig.toolsConfig.filter((t) => t.ownerEnabled).length;
    answer = [
      `📊 *דוח ערוץ בעלים (+972508861080 · 140901368230048@lid)*`,
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      `• כלים פתוחים לראמי: ${ownerToolsCount}/${params.noaConfig.toolsConfig.length}`,
      `• מצב סימולציית זיקית: זמין ל-2 המזהים (רגיל + @lid)`,
      `• התראות ודוח יומי אוטומטי: פעיל יומית ב-19:00 שעון ישראל`,
      `• פריטי ידע שנטענו בסימולטור: ${relevantKnowledge.length}`,
      '',
      '👉 אפשר להמשיך בשאלת מוצר (עם מחירי נטו), "זיקית קבלן" או יצירת משימה.',
    ].join('\n');
  } else if (
    !isOwnerChannel &&
    /ניל|אדל|ג[׳']?ולי|זמני שהות|איפה הילדים|הילדים אצל|איסוף מהגן/.test(qNorm)
  ) {
    toolUsed = 'find_customer';
    expectedStage = 'PRIVACY_GUARD';
    confidence = 99;
    answer = `היי ${contactName}, אין לי אפשרות למסור מידע אישי או משפחתי דרך מוקד ההזמנות של ח. סבן. במה אוכל לעזור בהזמנת חומרים או תיאום הובלה?`;
  } else if (
    /תיאום פגישה|לקבוע פגישה|קביעת פגישה|לתאם פגישה|פגישה בסניף|פגישה עם הצוות|אולם תצוגה.*פגישה/.test(
      qNorm,
    )
  ) {
    const meetingEval = evaluateHatalmidMeetingRequest(rawQuestion, qNorm, now);
    if (meetingEval.status === 'needs_details') {
      toolUsed = 'send_media_branch_hatalmid';
      expectedStage = 'SCHEDULE_MEETING';
      confidence = 95;
      answer =
        'מצוין 🗓️ נשמח לתאם פגישה עם הצוות שלנו בסניף התלמיד 6, הוד השרון. מה נושא הפגישה, ואיזה תאריך ושעה נוחים לך?\n\n🖼️ [מצורפת תמונת BRANCH_HATALMID · talmed.jpg]';
    } else if (meetingEval.status === 'invalid') {
      toolUsed = 'schedule_meeting';
      expectedStage = 'SCHEDULE_MEETING_INVALID';
      confidence = 90;
      answer =
        'לא הצלחתי לזהות תאריך ושעה תקינים לפגישה בסניף התלמיד 6. אנא כתוב/י תאריך ושעה תקינים (לדוגמה: יום ג׳ 14/04 בשעה 11:00) ואת נושא הפגישה.';
    } else if (meetingEval.status === 'outside_hours') {
      toolUsed = 'schedule_meeting';
      expectedStage = 'SCHEDULE_MEETING_OUTSIDE_HOURS';
      confidence = 94;
      answer = `${meetingEval.reason || 'המועד המבוקש מחוץ לשעות הפעילות'}.\nשעות הפעילות בסניף התלמיד 6, הוד השרון: א'-ה' 07:00–16:30, ו' 07:00–12:30, שבת סגור.\nאיזו שעה חלופית בתוך שעות הפעילות תתאים לך?`;
    } else {
      toolUsed = 'schedule_meeting';
      expectedStage = 'MEETING_CONFIRMED';
      confidence = 97;
      answer = `נקבע בהצלחה! 🗓️ פגישתך בנושא *${meetingEval.subject}* תואמה ליום *${meetingEval.meetingTimeLabel}* בסניף התלמיד 6, הוד השרון. מחכים לראותך! 🤝`;
    }
  } else if (logisticsException.isException || isMaterialOrderRequest) {
    const parsedOrder = parseAndCrossReferenceOrderLines(rawQuestion, catalog, params.contact);
    const hasUnrecognized = parsedOrder.unrecognizedItems.length > 0;
    const hasDeposits = Boolean(parsedOrder.openDepositsSummary);
    const requiresRamiApproval = logisticsException.isException || hasUnrecognized || hasDeposits;
    const nowIL = formatIsraelClock(now);

    toolUsed = logisticsException.isException
      ? 'order_monitor_pending_rami_approval'
      : 'order_monitor_cross_reference';
    expectedStage = requiresRamiApproval ? 'PENDING_RAMI_APPROVAL' : 'ORDER_CONFIRM';
    confidence = hasUnrecognized ? 87 : 95;
    handoffRequired = requiresRamiApproval;
    handoffReason =
      logisticsException.reason ||
      (hasUnrecognized
        ? `${parsedOrder.unrecognizedItems.length} פריטים לא מזוהים הופרדו לבדיקת ראמי לפני קומקס`
        : 'בדיקת פיקדונות פתוחים והזנה לקומקס מול ראמי');

    const verifiedText = parsedOrder.verifiedItems.length
      ? parsedOrder.verifiedItems
          .map((v, i) => `  ${i + 1}. [${v.sku}] ${v.name} — ${v.quantity} ${v.unit}`)
          .join('\n')
      : '  • ממתין להצלבה מול גיליון משלוחים';

    const unrecognizedText = hasUnrecognized
      ? `\n⚠️ *פריטים לא מזוהים / לבדיקה (שורות מופרדות):*\n${parsedOrder.unrecognizedItems
          .map(
            (u, i) =>
              `  ${i + 1}. "${u.rawText}" | כמות: ${u.requestedQty} ${u.requestedUnit} | סטטוס: ${u.statusLabel}`,
          )
          .join('\n')}`
      : '';

    answer = [
      `📦 *פרוטוקול ניטור הזמנות — ${requiresRamiApproval ? 'ממתין לאישור רמי' : 'מוכן לאישור'}*`,
      `• מזהה לקוח מנורמל: ${formatDisplayPhone(phoneKey)} (${phoneKey}) · 🕒 ${nowIL} (Asia/Jerusalem)`,
      logisticsException.isException ? `• 🚨 חריג לוגיסטי: ${logisticsException.reason}` : '',
      siteHint ? `• אתר יעד: *${siteHint}*` : '',
      '',
      '✅ *מק״טים מאומתים מול הקטלוג והמילון הלוגיסטי:*',
      verifiedText,
      unrecognizedText,
      parsedOrder.openDepositsSummary
        ? `\n🪵 *משימת בדיקת פיקדונות בקומקס:* ${parsedOrder.openDepositsSummary}`
        : '',
      '',
      requiresRamiApproval
        ? '🔔 נפתחה משימה והתראה למכשיר של ראמי לאישור, שיוך מק״טים והזנת מס׳ הזמנה בקומקס לפני פתיחת הזמנה בפועל.'
        : 'לאשר העברה להזנה בקומקס ולסבב הובלות?',
    ]
      .filter(Boolean)
      .join('\n');
  } else if (matchedProduct) {
    toolUsed = 'lookup_logistics_product';
    expectedStage = 'PRODUCT_CARD';
    confidence = 96;
    const isRamiOwner = isOwnerChannel || params.contact?.identity.role === 'owner';
    const specLines = [
      `*🧱 ${matchedProduct.name}*`,
      matchedProduct.sku ? `• מק״ט: ${matchedProduct.sku}` : '',
      matchedProduct.manufacturer ? `• יצרן: ${matchedProduct.manufacturer}` : '',
      matchedProduct.usage ? `• שימוש: ${matchedProduct.usage}` : '',
      matchedProduct.standard ? `• תקן: ${matchedProduct.standard}` : '',
      matchedProduct.consumption ? `• צריכה משוערת: ${matchedProduct.consumption}` : '',
      matchedProduct.packaging ? `• אריזה: ${matchedProduct.packaging}` : '',
      isRamiOwner && matchedProduct.priceList ? `• מחירון: ${matchedProduct.priceList}` : '',
      isRamiOwner && matchedProduct.discount ? `• הנחה: ${matchedProduct.discount}` : '',
      isRamiOwner && matchedProduct.netPrice ? `• נטו לראמי (לפני מע״מ): ${matchedProduct.netPrice}` : '',
      matchedProduct.techSpec && !matchedProduct.usage ? `• מפרט: ${matchedProduct.techSpec}` : '',
    ].filter(Boolean);

    answer = `${specLines.join('\n')}\n\n${
      siteHint ? `לפי הכרטיס שלך, אתר הפרויקט הפעיל הוא *${siteHint}*. ` : ''
    }האם להוסיף את המוצר להזמנה או לשריין הובלה?`;
  } else if (/איפה הנהג|משאית|איתוראן|מתי מגיע|הובלה בדרך|שעת הגעה/.test(qNorm)) {
    toolUsed = 'get_ituran_truck_status';
    expectedStage = 'DELIVERY_TRACKING';
    confidence = 92;
    answer = `היי ${contactName}, בדקתי עכשיו במערכת הובלות ואיתוראן של ח. סבן 🚚\n${
      siteHint ? `• יעד הפריקה הרשום: *${siteHint}*\n` : ''
    }• סטטוס: הנהג במסלול הפצה מתואם ואשלח לך התראת הגעה נקודתית.\nרוצה שאוודא מול הסדרן את חלון השעות המדויק?`;
  } else if (/מחיר|הנחה|הצעת מחיר|זול יותר|מחירון|תלונה|בעיה|זיכוי|חשבונית/.test(qNorm)) {
    toolUsed = 'handoff_to_human';
    expectedStage = 'HANDOFF_RAMI';
    confidence = 89;
    handoffRequired = true;
    handoffReason = /מחיר|הנחה|הצעת מחיר/.test(qNorm)
      ? 'בקשת תמחור/הנחה מיוחדת — סמכות ראמי'
      : 'בירור הנהלת חשבונות / שירות לקוחות מול ראמי';
    answer = `היי ${contactName}, קיבלתי את הפנייה שלך והעברתי את הפרטים ישירות לראמי (${branchHint}) לטיפול אישי מהיר 👨‍💼.\n${
      relevantKnowledge[0] ? `לקחתי בחשבון גם את ההנחיה השמורה שלך (${relevantKnowledge[0].title}). ` : ''
    }אחזור אליך מיד עם תשובה סופית.`;
  } else if (/סטטוס הזמנה|מה עם ההזמנה|הזמנות פתוחות|הזמנתי|קומקס|היסטוריה/.test(qNorm)) {
    toolUsed = 'get_orders';
    expectedStage = 'ORDER_STATUS';
    confidence = 93;
    const openSummary = params.contact?.business_context.openOrdersSummary;
    const comaxLines = pastComaxOrders
      .slice(0, 3)
      .map(
        (m) =>
          `• הזמנת קומקס #${m.comaxOrderNumber} (${m.comaxRecordedAtIL || m.localTimeIL}) — ${m.verifiedItems
            .map((v) => `${v.quantity} ${v.unit} ${v.name}`)
            .join(', ')}`,
      );
    if (comaxLines.length > 0 || openSummary) {
      answer = [
        `היי ${contactName}, הנה היסטוריית ההזמנות וקומקס מהכרטיס המנורמל (${formatDisplayPhone(phoneKey)}):`,
        ...comaxLines,
        openSummary ? `• סיכום פתוח: ${openSummary}` : '',
        unloadingHint ? `• פריקה קבועה: ${unloadingHint}` : '',
        'רוצה לשכפל הזמנה, לעדכן פריט או לבדוק יתרת פקדונות?',
      ]
        .filter(Boolean)
        .join('\n');
    } else {
      answer = `היי ${contactName}, בדקתי בכרטיס הלקוח (${branchHint}) — כרגע לא מופיעה הזמנה פתוחה על המספר הזה. אם הוזמן על שם קבלן אחר שלח לי מספר טלפון או מספר הזמנה בקומקס ואבדוק מיד.`;
    }
  } else {
    // Check menu route match
    const matchedRoute = params.noaConfig.menuConfig.routes.find(
      (r) => r.key === rawQuestion || normalizeHebrewAndText(r.label).includes(qNorm),
    );
    if (matchedRoute) {
      toolUsed = 'menu_route_router';
      expectedStage = matchedRoute.stage || 'MENU_SUBROUTE';
      confidence = 95;
      answer = matchedRoute.autoReply || `${matchedRoute.emoji} ${matchedRoute.label}`;
    } else {
      toolUsed = 'find_customer';
      expectedStage = 'CLARIFY_NEED';
      confidence = 82;
      const ruleNote = relevantKnowledge[0]
        ? `\n📌 זוכרת לפי ההנחיה הקבועה שלך: ${relevantKnowledge[0].title}.`
        : '';
      answer = `היי ${contactName} 👋 כאן נועה מח. סבן חומרי בניין.\nאיך אוכל לעזור עכשיו?\n1️⃣ הזמנת חומרים וכרטיס מוצר\n2️⃣ תיאום ומעקב הובלה (${branchHint})\n3️⃣ שיחה ישירה עם ראמי${ruleNote}`;
    }
  }

  return {
    id: `sim_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ownerId: params.uid,
    contactPhoneKey: phoneKey,
    contactName,
    question: rawQuestion,
    answer,
    toolUsed,
    memoryUsed,
    scope: 'business',
    confidence,
    expectedStage,
    handoffRequired,
    handoffReason,
    savedAsRule: false,
    createdAtMs: now,
    updatedAtMs: now,
  };
}
