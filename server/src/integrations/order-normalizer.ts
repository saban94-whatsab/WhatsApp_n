import type {
  CustomerResolutionResult,
  NormalizedLineStatus,
  NormalizedOrderLine,
  NormalizedOrderPayload,
  OrdersSheetDraft,
  OrdersSheetRowMap,
} from '../types/index.ts';
import { normalizePhoneKey } from '../memory/contact-memory.ts';
import { CatalogMatcher } from './catalog-matcher.ts';
import type { CustomerSiteRegistry } from './customer-site-registry.ts';
import {
  DEFAULT_ORDERS_SHEET_ID,
  DEFAULT_ORDERS_SHEET_TAB,
  toOrderedRowValues,
} from './google-sheets-orders.ts';
import { extractHebrewAddressFromText } from '../core/address-extractor.ts';
import {
  isAbsurdOrMetadataQty,
  isTranscriptionOrSummaryHeader,
  isVcardContent,
  sanitizeAddressField,
} from '../core/intake-hygiene.ts';

const SELF_ECHO_PATTERNS = [
  /מס['׳]?\s*לקוח\s*קומקס\s*:/i,
  /פריטים\s*מאומתים/i,
  /כרטיס\s*הזמנה\s*מנורמל/i,
];

const METADATA_ICON_PREFIX = /^(?:👤|📱|📞|☎️|☎|🪪|📍|🏷️?)\s*/u;
const WA_JID_PATTERN = /@(?:lid|s\.whatsapp\.net|g\.us|c\.us)\b/i;
const SYSTEM_CLIENT_ID_PATTERN =
  /^(?:new\s+)?(?:client|contact|lead|user|customer|chat|sender|group|msg|message|wa)\s*(?:at\s+)?id\s*[:#\-]?\s*[A-Za-z0-9._@\-]+\s*$/i;
const PURE_SERIAL_PREFIX_PATTERN = /^\d{1,6}\s*:\s*$/;
const LEADING_SERIAL_PREFIX_PATTERN = /^\s*\d{1,6}\s*:\s+(?=\S)/;
const GENERIC_ID_ONLY_PATTERN = /^(?:id|lid|jid|wa_id|msg_id)\s*[:#\-]\s*[A-Za-z0-9._@\-]+\s*$/i;

export function stripLeadingSerialPrefix(rawLine: string): string {
  const s = String(rawLine || '').trim();
  if (!s) return '';
  if (/^(?:כמות|מק[״"']?ט|sku|שעה|כתובת|יעד|לקוח|חברה)\s*:/i.test(s)) return s;
  return s.replace(LEADING_SERIAL_PREFIX_PATTERN, '').trim();
}

export function formatIsraelTimestamp(date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function isSelfNormalizedEcho(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return false;
  return SELF_ECHO_PATTERNS.some((re) => re.test(s));
}

export function isMetadataLine(rawLine: string, senderNameHint = ''): boolean {
  const line = String(rawLine || '').replace(/^[•*\-–—]+\s*/, '').trim();
  if (!line) return true;
  if (METADATA_ICON_PREFIX.test(line)) return true;
  if (SYSTEM_CLIENT_ID_PATTERN.test(line)) return true;
  if (GENERIC_ID_ONLY_PATTERN.test(line)) return true;
  if (PURE_SERIAL_PREFIX_PATTERN.test(line)) return true;
  if (/^(?:כתובת|יעד|אספקה\s+ל|פריקה|שעה\s+מבוקשת|מזהה\s*שולח|שולח|איש\s*קשר|מזמין)\s*[:\-]/i.test(line)) return true;
  if (WA_JID_PATTERN.test(line) || /^lid_\d+$/i.test(line)) return true;
  // Pure phone numbers (e.g., 972526596565, +972-52-659-6565, 052-659-6565).
  if (/^\+?[\d\s\-()]{8,18}$/.test(line)) return true;
  if (/^(?:\+?972|0)5\d[\d\-\s()]{7,11}$/.test(line)) return true;
  // Normalized sender header line matching known sender name.
  if (senderNameHint) {
    const cleanSender = senderNameHint.trim().toLowerCase();
    const cleanLine = line.replace(/[:\-–|]+$/g, '').trim().toLowerCase();
    if (cleanSender && cleanLine === cleanSender) return true;
  }
  return false;
}

export function isMetadataOnlyMessage(rawText: string, senderNameHint = ''): boolean {
  const lines = String(rawText || '')
    .split(/\r?\n|;/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;
  return lines.every((l) => isMetadataLine(l, senderNameHint));
}

const OPERATIONAL_LINE_PATTERNS = [
  /^(?:יטופל|טופל|בטיפול|אושר|מאושר|נשלח|סגור|בוצע|רשום|הוזמן|התקבל|קיבלתי|תודה|אוקיי|ok|סבבה|מעולה|מצוין|לבדוק|בודק|בודקת|מברר|מבררים|ממתין|בדרך|יצא\s+לדרך|כן|לא|סומן)[\s!.\-]*$/i,
  /^הצבה\s+ל(?:יום\s+)?[א-ת'׳0-9\/.\-\s]+$/i,
  /^מסלול\s*#?\s*\d+[\s\-–:a-zא-ת0-9]*$/i,
  /^(?:מעקב|תזכורת|סטטוס|הערה\s+פנימית|לידיעתכם|נא\s+לטפל|נא\s+לאשר)[\s:!.\-]*$/i,
  /^(?:הובלה\s+אושרה|תואם\s+עם\s+הלקוח|תואם\s+ליום|שולח\s+חוזר|העברתי\s+לסידור)/i,
];

export function isOperationalLine(rawLine: string): boolean {
  const s = String(rawLine || '').trim();
  if (!s) return false;
  // Never discard lines that clearly contain a numbered product request with a unit
  if (/\d+\s*(?:שק|שקים|משטח|משטחים|בלה|בלות|קופסה|קופסא|קופסאות|חבילה|חבילות|קרטון|קרטונים|דלי|דליים|גליל|גלילים|מ["״']?ק|לוח|לוחות|יח['׳]?|יחידות|ק["״']?ג|קג)/i.test(s)) {
    return false;
  }
  return OPERATIONAL_LINE_PATTERNS.some((re) => re.test(s));
}

function normalizeUnitToken(unit: string): string {
  const u = String(unit || '').trim().toLowerCase();
  if (!u) return '';
  if (/^(?:קופסה|קופסא|קופסאות|חבילה|חבילות|חב['׳]?)$/.test(u)) return 'חבילה';
  if (/^(?:יח['׳]?|יחידה|יחידות)$/.test(u)) return "יח'";
  if (/^(?:שק|שקים)$/.test(u)) return 'שק';
  if (/^(?:משטח|משטחים)$/.test(u)) return 'משטח';
  if (/^(?:בלה|בלות)$/.test(u)) return 'בלה';
  if (/^(?:קרטון|קרטונים)$/.test(u)) return 'קרטון';
  if (/^(?:דלי|דליים)$/.test(u)) return 'דלי';
  if (/^(?:גליל|גלילים)$/.test(u)) return 'גליל';
  if (/^(?:לוח|לוחות)$/.test(u)) return 'לוח';
  if (/^(?:סט|סטים)$/.test(u)) return 'סט';
  if (/^(?:ק["״']?ג|קג|kg)$/.test(u)) return 'ק"ג';
  if (/^(?:מ["״']?ק|מק)$/.test(u)) return 'מ"ק';
  if (/^(?:הובלה|הובלות)$/.test(u)) return 'הובלה';
  return u;
}

export function isSuspiciousUnitMismatch(requestedUnitHint: string | undefined, catalogUnit: string): boolean {
  const req = normalizeUnitToken(requestedUnitHint || '');
  const cat = normalizeUnitToken(catalogUnit || '');
  if (!req || !cat) return false;
  return req !== cat;
}

const STRICT_PRIMARY_KEYWORDS = [
  'קזנובה',
  'רשת לבנה',
  'פינות טיח',
  'מלט שחור',
];

function extractQuantityStrict(line: string): { qty: number | null; unitHint?: string; reason?: string } {
  const s = stripLeadingSerialPrefix(String(line || '').trim());
  if (!s || isMetadataLine(s)) {
    return { qty: null, reason: 'שורת מטא-דאטה — לא כמות מוצר' };
  }
  // Block guessing whenever ambiguous markers appear
  if (/\[\s*כמות\s*\?\s*\]|\?|כמות\s+לא\s+ברורה|בערך|לברר\s+כמות/i.test(s)) {
    return { qty: null, reason: 'כמות לא חד-משמעית (?) — חובה לאמת' };
  }
  // Bare multiplication marker without a following number (e.g. "מלט x")
  if (/(?:^|\s)[xX×]\s*(?:$|\s|[^\d])/.test(s) && !/(?:^|\s)[xX×]\s*\d/.test(s)) {
    return { qty: null, reason: 'מופיע x ללא כמות מספרית — חובה לאמת' };
  }
  // Priority 1: explicit number + unit (prevents size numbers like "מסמר 6 5 קופסאות" from matching 6!)
  const explicitUnitPatterns: Array<{ re: RegExp; unitHint?: string }> = [
    { re: /(\d+(?:\.\d+)?)\s*(קופסאות|קופסא|קופסה)/i, unitHint: 'חבילה' },
    { re: /(\d+(?:\.\d+)?)\s*(חבילות|חבילה|חב['׳]?)/i, unitHint: 'חבילה' },
    { re: /(\d+(?:\.\d+)?)\s*(שק|שקים)/i, unitHint: 'שק' },
    { re: /(\d+(?:\.\d+)?)\s*(משטח|משטחים)/i, unitHint: 'משטח' },
    { re: /(\d+(?:\.\d+)?)\s*(בלה|בלות)/i, unitHint: 'בלה' },
    { re: /(\d+(?:\.\d+)?)\s*(יח['׳]?|יחידות)/i, unitHint: "יח'" },
    { re: /(\d+(?:\.\d+)?)\s*(לוח|לוחות)/i, unitHint: 'לוח' },
    { re: /(\d+(?:\.\d+)?)\s*(הובלה|הובלות)/i, unitHint: 'הובלה' },
    { re: /(\d+(?:\.\d+)?)\s*(מ['׳]?ק)/i, unitHint: 'מ"ק' },
    { re: /(\d+(?:\.\d+)?)\s*(דלי|דליים)/i, unitHint: 'דלי' },
    { re: /(\d+(?:\.\d+)?)\s*(סט|סטים)/i, unitHint: 'סט' },
    { re: /(\d+(?:\.\d+)?)\s*(גליל|גלילים)/i, unitHint: 'גליל' },
    { re: /(\d+(?:\.\d+)?)\s*(קרטון|קרטונים)/i, unitHint: 'קרטון' },
    { re: /(\d+(?:\.\d+)?)\s*(ק["״']?ג|קג)/i, unitHint: 'ק"ג' },
    { re: /(?:^|\s)[xX×]\s*(\d+(?:\.\d+)?)/ },
  ];
  for (const { re, unitHint } of explicitUnitPatterns) {
    const m = s.match(re);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0 && val <= 10_000) {
        return { qty: val, ...(unitHint ? { unitHint } : {}) };
      }
    }
  }
  // Priority 2: leading quantity ONLY when not a size indicator like "מסמר 6 פלדה" or "קוטר 60"
  const leadingMatch = s.match(/^\s*(\d+(?:\.\d+)?)\s+([^\d])/);
  if (leadingMatch && !/^(?:מסמר|בורג|דיבל|כפפות|קוטר|צינור|רשת|מידה)\s+\d+/i.test(s)) {
    const val = Number(leadingMatch[1]);
    if (Number.isFinite(val) && val > 0 && val <= 10_000) return { qty: val };
  }
  // Priority 3: trailing number ONLY when NOT preceded by size/id keywords
  if (!/(?:מסמר|מסמרים|בורג|ברגים|דיבל|כפפות|מידה|קוטר|עובי|גודל|רוחב|מסלול|יום|id|client|contact|קולור|צבע|גוון)\s+\d+(?:\.\d+)?\s*$/i.test(s)) {
    const trailing = s.match(/\s+(\d+(?:\.\d+)?)\s*$/);
    if (trailing) {
      const val = Number(trailing[1]);
      if (Number.isFinite(val) && val > 0 && val <= 10_000) return { qty: val };
    }
  }
  // NEVER default missing quantity to 1!
  return { qty: null, reason: 'חסרה כמות מפורשת — אסור לנחש 1' };
}

function checkPrimaryKeywordMismatch(rawLine: string, normalizedDesc: string): string | null {
  const rawLower = rawLine.toLowerCase();
  const descLower = normalizedDesc.toLowerCase();
  for (const kw of STRICT_PRIMARY_KEYWORDS) {
    if (rawLower.includes(kw) && !descLower.includes(kw)) {
      return `מילת המפתח הראשית "${kw}" אינה תואמת לתיאור המנורמל ("${normalizedDesc}")`;
    }
  }
  return null;
}

function extractDatePartsIl(date = new Date()): { receiptDate: string; time: string } {
  const receiptDate = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  return { receiptDate, time };
}

function extractAddress(text: string): string {
  return extractHebrewAddressFromText(text).address;
}

function extractUnloading(text: string): string {
  if (/מנוף/.test(text)) return 'מנוף';
  if (/רמפה/.test(text)) return 'רמפה';
  if (/איסוף עצמי|עצמי/.test(text)) return 'עצמי';
  if (/ידני/.test(text)) return 'ידני';
  return '';
}

function extractComaxCustomerNo(text: string): string {
  const m = text.match(/(?:קומקס|מס['׳]?\s*לקוח)\s*[:#\-]?\s*(\d{4,10})/i);
  return m ? m[1] : '';
}

function extractRequestedTime(text: string): string {
  const m = text.match(/(?:מחר|היום|בשעה\s*\d{1,2}(?::\d{2})?|בוקר|צהריים|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)/);
  return m ? m[0].trim() : '';
}

function extractOrderAction(text: string): 'new' | 'append_update' {
  if (/(?:להוסיף|תוסיף|תוסיפו|לעדכן|עדכון\s+להזמנה|הוספה\s+להזמנה|להזמנה\s+הקיימת)/i.test(text)) {
    return 'append_update';
  }
  return 'new';
}

function extractDelegatedBy(text: string): string {
  const m = text.match(/(?:מטעם|בהוראת|אצל|בשם)\s+(אבא|אבי|[^\n,;|]{2,40})/i);
  if (m) return m[1].trim();
  if (/\b(?:אבא\s*\/\s*אבי|אבא\s+שלי|אבי\s+הזמין)\b/i.test(text)) return 'אבא / אבי';
  return '';
}

function extractAccountNote(text: string): string {
  const m = text.match(/(?:לחשבון|על\s+חשבון|פרויקט|שיוך\s+חשבון)\s*[:\-]?\s*([^\n,;|]{2,60})/i);
  return m ? m[1].trim() : '';
}

function detectNeedsApproval(text: string): { needsApproval: boolean; approvalReason: string } {
  const reasons: string[] = [];
  if (/(?:במקום|תחליף|תחליפי|להחליף\s+ל)/i.test(text)) {
    reasons.push('בקשת תחליף ("במקום") — דורש אישור ראמי');
  }
  if (/(?:חוסר\s*מלאי|אין\s+במלאי|אזל\s+מהמלאי|אזל)/i.test(text)) {
    reasons.push('חוסר מלאי — דורש אישור ראמי');
  }
  if (/ספייסר.*2\s*מ["״']?מ/i.test(text) && /(?:במקום|תחליף|מידה\s+אחרת|אחר)/i.test(text)) {
    reasons.push('ספייסר צלב 2 ממ — אסור להחליף במידה אחרת ללא אישור ראמי');
  }
  return {
    needsApproval: reasons.length > 0,
    approvalReason: reasons.join(' | '),
  };
}

export class OrderNormalizer {
  private readonly matcher: CatalogMatcher;
  private readonly customerRegistry?: CustomerSiteRegistry;

  constructor(matcher = new CatalogMatcher(), customerRegistry?: CustomerSiteRegistry) {
    this.matcher = matcher;
    this.customerRegistry = customerRegistry;
  }

  normalize(input: {
    text: string;
    senderPhone?: string;
    senderName?: string;
    sourceGroupId?: string;
    mediaType?: string;
    address?: string;
    unloadingType?: string;
    requestedTime?: string;
    explicitComaxNo?: string;
    comaxApprovedDeposits?: boolean;
    deliveryDate?: string;
    orderNumber?: string;
    deliveryNoteNumber?: string;
  }): NormalizedOrderPayload {
    const rawText = String(input.text || '').trim();
    const senderPhone = normalizePhoneKey(input.senderPhone || '');
    const senderName = String(input.senderName || '').trim();
    const sourceGroupId = String(input.sourceGroupId || '').trim();
    const timestampIl = formatIsraelTimestamp();
    const { receiptDate, time: receiptTime } = extractDatePartsIl();

    if (isSelfNormalizedEcho(rawText)) {
      return {
        kind: 'self_echo',
        senderPhone,
        senderName,
        sourceGroupId,
        normalizedText: rawText,
        lines: [],
        unrecognizedItems: [],
        depositsSummary: '',
        transportSummary: '',
        comaxCustomerNo: extractComaxCustomerNo(rawText),
        address: input.address || extractAddress(rawText),
        unloadingType: input.unloadingType || extractUnloading(rawText),
        requestedTime: input.requestedTime || extractRequestedTime(rawText),
        timestampIl,
        isSelfEcho: true,
      };
    }

    if (input.mediaType === 'sticker' || (!rawText && input.mediaType)) {
      return {
        kind: 'media_only',
        senderPhone,
        senderName,
        sourceGroupId,
        normalizedText: `[media:${input.mediaType || 'unknown'}]`,
        lines: [],
        unrecognizedItems: [],
        depositsSummary: '',
        transportSummary: '',
        comaxCustomerNo: '',
        address: input.address || '',
        unloadingType: input.unloadingType || '',
        requestedTime: input.requestedTime || '',
        timestampIl,
        isSelfEcho: false,
      };
    }

    const parsedAddr = input.address
      ? extractHebrewAddressFromText(`כתובת: ${input.address}`)
      : extractHebrewAddressFromText(rawText);
    const address = sanitizeAddressField(input.address || parsedAddr.address).address || '';
    const addressPartial = parsedAddr.partial;
    const addressMissingHouseNumber = parsedAddr.missingHouseNumber;
    const unloadingType = input.unloadingType || extractUnloading(rawText);
    const requestedTime = input.requestedTime || extractRequestedTime(rawText);
    const explicitComaxNo = input.explicitComaxNo || extractComaxCustomerNo(rawText);
    const orderAction = extractOrderAction(rawText);
    const delegatedBy = extractDelegatedBy(rawText);
    const accountNote = extractAccountNote(rawText);
    const { needsApproval, approvalReason } = detectNeedsApproval(rawText);

    // Stage A: Mandatory customer & project/site identification in Comax BEFORE product/deposit calculation
    const customerResolution: CustomerResolutionResult | undefined = this.customerRegistry
      ? this.customerRegistry.resolve({
          senderPhone,
          senderName,
          text: rawText,
          explicitAddress: address,
          explicitComaxNo,
        })
      : undefined;

    const blockedUnknownCustomer = Boolean(customerResolution?.customerStatus === 'unknown');
    const depositExempt = Boolean(customerResolution?.depositExempt);
    const effectiveAddress = customerResolution?.selectedSiteAddress || address;
    const comaxCustomerNo =
      customerResolution?.selectedSiteComaxNo ||
      customerResolution?.comaxPrimaryNo ||
      explicitComaxNo;

    const rawLines = rawText
      .split(/\r?\n|;|,(?=\s*\d)/)
      .map((l) => l.trim())
      .filter(Boolean);

    const lines: NormalizedOrderLine[] = [];
    const unrecognizedItems: string[] = [];
    const operationalNotes: string[] = [];
    const deposits: string[] = [];
    const pendingDepositNotes: string[] = [];
    const transports: string[] = [];
    const warehouses = new Set<string>();
    const drivers = new Set<string>();
    const comaxApprovedDeposits = Boolean(input.comaxApprovedDeposits);
    let totalWeightKg = 0;
    let baleDepositCount = 0;
    let palletDeposit60060Count = 0;
    let palletDeposit60006Count = 0;
    let deposit60004Count = 0;
    let hasBaleDeposit = false;
    let hasPalletDeposit60060 = false;
    let hasPalletDeposit60006 = false;
    let hasDeposit60004 = false;
    let suspiciousUnitLines = false;
    let duplicateSkuLines = false;
    let lineNumber = 0;

    // Stage B: Full product normalization against מילון_לוגסטי with strict schema & guardrails
    const rawTextIsVcard = isVcardContent(rawText);
    for (const rawLine of rawLines) {
      if (rawTextIsVcard || isVcardContent(rawLine) || isTranscriptionOrSummaryHeader(rawLine)) {
        continue;
      }
      if (isMetadataLine(rawLine, senderName)) {
        continue;
      }
      const cleanLine = stripLeadingSerialPrefix(rawLine);
      if (!cleanLine || isMetadataLine(cleanLine, senderName) || isVcardContent(cleanLine) || isTranscriptionOrSummaryHeader(cleanLine)) {
        continue;
      }
      if (isOperationalLine(cleanLine)) {
        operationalNotes.push(cleanLine);
        continue;
      }
      // Skip pure standalone address line (already captured into address field) and pure sender name header
      const lineAddrCheck = extractHebrewAddressFromText(cleanLine);
      if (lineAddrCheck.address && !/(?:מלט|חול|סומסום|טיט|דבק|רובה|בלוק|גבס|רשת|פריימר|סיקה|קרטון|שק|בלה|משטח)/i.test(cleanLine)) {
        continue;
      }
      if (senderName && cleanLine.toLowerCase() === senderName.toLowerCase()) {
        continue;
      }
      const match = this.matcher.matchProductFromCatalog(cleanLine);
      const qtyResult = extractQuantityStrict(cleanLine);
      const qty = qtyResult.qty;
      lineNumber += 1;

      if (match) {
        const KNOWN_DEPOSIT_SKUS = new Set(['60002', '60004', '60006', '60060']);
        const kwMismatch = checkPrimaryKeywordMismatch(rawLine, match.product.name);
        const lowConfidence = match.confidence < 0.85;
        const missingQty = qty === null;
        const reviewReasons: string[] = [];
        if (kwMismatch) reviewReasons.push(kwMismatch);
        if (lowConfidence) reviewReasons.push(`ביטחון התאמה נמוך (${match.confidence} < 0.85)`);
        if (missingQty && qtyResult.reason) reviewReasons.push(qtyResult.reason);

        const isAmbiguousCement =
          match.product.sku === '10101' &&
          /מלט/i.test(rawLine) &&
          /(?:42\.5|52\.5|32\.5|שחור)/.test(rawLine) &&
          !/(?:פורטלנד|25\s*ק["״']?ג|10101)/.test(rawLine);
        if (isAmbiguousCement && !reviewReasons.some((r) => r.includes('מלט'))) {
          reviewReasons.push('נדרש אימות סוג מלט מדויק (למשל 42.5 / משקל / מותג) לפני אישור מק״ט');
        }

        // Guard against suspicious unit mismatch (e.g., block in carton, bucket in roll, kg on pack unit).
        const requestedKg = qtyResult.unitHint === 'ק"ג';
        const catalogIsPackUnit = ['חבילה', 'קופסא', 'קופסה', 'בלה', 'משטח', 'שק'].includes(match.product.unit);
        const unverifiedKgConversion = requestedKg && catalogIsPackUnit && !/\/(\s*חב|ק["״']?ג\s+לחב)/.test(rawLine);
        const unitMismatch = Boolean(
          qtyResult.unitHint &&
          !unverifiedKgConversion &&
          isSuspiciousUnitMismatch(qtyResult.unitHint, match.product.unit),
        );
        if (unverifiedKgConversion) {
          suspiciousUnitLines = true;
          reviewReasons.push(`המרת ${qty ?? '?'} ק״ג ליחידת "${match.product.unit}" דורשת כלל מאומת או אישור ראמי`);
        } else if (unitMismatch) {
          suspiciousUnitLines = true;
          reviewReasons.push(`יחידת מידה חשודה ("${qtyResult.unitHint}") אינה תואמת את יחידת הקטלוג ("${match.product.unit}")`);
        }

        const qtyGuard =
          qty !== null ? isAbsurdOrMetadataQty(qty, cleanLine, qtyResult.unitHint) : { suspicious: false, reason: '' };
        if (qtyGuard.suspicious) {
          suspiciousUnitLines = true;
          reviewReasons.push(qtyGuard.reason || 'כמות חשודה / לא סבירה — לא אושרה אוטומטית');
        }
        const isOk = !kwMismatch && !lowConfidence && !missingQty && !qtyGuard.suspicious && !isAmbiguousCement && !unverifiedKgConversion && !unitMismatch;
        const status: NormalizedLineStatus = isOk ? 'OK' : 'MANUAL_REVIEW';
        // Never present unverified / low-confidence / mismatched / ambiguous SKU as verified!
        const verifiedSku = kwMismatch || lowConfidence || isAmbiguousCement ? null : match.product.sku;
        const normalizedDesc = isAmbiguousCement
          ? 'מלט'
          : kwMismatch || lowConfidence
            ? rawLine
            : match.product.name;
        const weightKg = typeof match.product.weightKg === 'number' ? match.product.weightKg : undefined;
        const lineWeightKg = weightKg !== undefined && qty !== null ? Number((weightKg * qty).toFixed(3)) : undefined;
        if (status === 'OK' && lineWeightKg !== undefined) totalWeightKg += lineWeightKg;
        if (verifiedSku && match.product.warehouse) warehouses.add(match.product.warehouse);
        if (verifiedSku && match.product.driver) drivers.add(match.product.driver);

        const hasCatalogDepositSku = Boolean(
          verifiedSku && match.product.depositSku && KNOWN_DEPOSIT_SKUS.has(match.product.depositSku),
        );
        const activeDepositSku =
          verifiedSku && match.product.isDeposit && KNOWN_DEPOSIT_SKUS.has(verifiedSku)
            ? verifiedSku
            : hasCatalogDepositSku
              ? match.product.depositSku
              : undefined;

        const isBaleLine = match.product.unit === 'בלה' || verifiedSku === '60002';
        const isFullPalletLine = match.product.unit === 'משטח' || verifiedSku === '60060' || verifiedSku === '60006';

        // Strict Deposit Rules:
        // - 60002: ONLY on lines of type "בלה" (1:1 ratio) AND ONLY after Comax approval
        // - 60060 / 60006: ONLY on full pallets approved in Comax (never attach to 1 sack or single item)
        // - Without Comax approval -> NEVER auto-attach deposit summary or sheet columns; note as pending only!
        if (!depositExempt && status === 'OK' && qty !== null && (activeDepositSku || isBaleLine)) {
          if (isBaleLine && (activeDepositSku === '60002' || !activeDepositSku || activeDepositSku === '60060')) {
            if (comaxApprovedDeposits) {
              baleDepositCount += qty;
              hasBaleDeposit = true;
              deposits.push(`${qty}x ${match.product.name} (60002)`);
            } else {
              pendingDepositNotes.push(`פיקדון בלה 60002 (1:1 = ${qty}) ממתין לאישור קומקס`);
            }
          } else if ((activeDepositSku === '60060' || activeDepositSku === '60006') && isFullPalletLine) {
            if (comaxApprovedDeposits) {
              if (activeDepositSku === '60060') {
                palletDeposit60060Count += qty;
                hasPalletDeposit60060 = true;
              } else {
                palletDeposit60006Count += qty;
                hasPalletDeposit60006 = true;
              }
              deposits.push(`${qty}x ${match.product.name} (${activeDepositSku})`);
            } else {
              pendingDepositNotes.push(`פיקדון משטח ${activeDepositSku} (×${qty}) ממתין לאישור קומקס`);
            }
          } else if (activeDepositSku === '60004' && isFullPalletLine && comaxApprovedDeposits) {
            deposit60004Count += qty;
            hasDeposit60004 = true;
            deposits.push(`${qty}x ${match.product.name} (60004)`);
          } else if (activeDepositSku === '60060' || activeDepositSku === '60006') {
            pendingDepositNotes.push(`לא הוצמד פיקדון משטח (${activeDepositSku}) לשורת "${match.product.name}" (יחידה: ${match.product.unit}) — לבדיקה בקומקס`);
          }
        }

        const effectiveUnit = (unverifiedKgConversion || unitMismatch) && qtyResult.unitHint ? qtyResult.unitHint : match.product.unit;
        const unitOrDeposit = status === 'MANUAL_REVIEW'
          ? `MANUAL_REVIEW${reviewReasons.length ? ` (${reviewReasons.join('; ')})` : ''}`
          : depositExempt && activeDepositSku
            ? `${effectiveUnit} (פטור מפקדון)`
            : match.product.isDeposit
              ? `פיקדון (${verifiedSku})`
              : effectiveUnit;

        lines.push({
          lineNumber,
          raw_match: rawLine,
          sku: verifiedSku,
          normalized_desc: normalizedDesc,
          qty,
          unit: effectiveUnit,
          confidence: match.confidence,
          status,
          ...(reviewReasons.length ? { reviewReason: reviewReasons.join('; ') } : {}),
          productName: normalizedDesc,
          quantity: qty,
          unitOrDeposit,
          rawLine,
          matched: status === 'OK',
          ...(weightKg !== undefined && !isAmbiguousCement ? { weightKg } : {}),
          ...(lineWeightKg !== undefined && !isAmbiguousCement ? { lineWeightKg } : {}),
          ...(verifiedSku && match.product.warehouse ? { warehouse: match.product.warehouse } : {}),
          ...(verifiedSku && match.product.driver ? { driver: match.product.driver } : {}),
          ...(activeDepositSku ? { depositSku: activeDepositSku } : {}),
        });

        if (status === 'MANUAL_REVIEW') {
          unrecognizedItems.push(rawLine);
        }
        if (status === 'OK' && qty !== null && match.product.isTransport && match.product.unit === 'הובלה') {
          transports.push(`${qty}x ${match.product.name} (${verifiedSku})`);
        }
      } else {
        const reviewReason = qty === null
          ? `❌ לא נמצא במילון; ${qtyResult.reason || 'חסרה כמות'}`
          : '❌ לא נמצא במילון הלוגיסטי';
        lines.push({
          lineNumber,
          raw_match: rawLine,
          sku: null,
          normalized_desc: rawLine,
          qty,
          unit: qtyResult.unitHint || '',
          confidence: 0,
          status: 'MANUAL_REVIEW',
          reviewReason,
          productName: rawLine,
          quantity: qty,
          unitOrDeposit: '❌ לא נמצא',
          rawLine,
          matched: false,
        });
        unrecognizedItems.push(rawLine);
      }
    }

    // Deduplicate/flag duplicate SKU lines within the SAME message
    // Merge ONLY when explicit qty and unit are identical; otherwise keep both and mark MANUAL_REVIEW.
    const KNOWN_DEPOSIT_SKUS_ALL = new Set(['60002', '60004', '60006', '60060']);
    const linesBySku = new Map<string, NormalizedOrderLine[]>();
    for (const l of lines) {
      if (!l.sku) continue;
      const arr = linesBySku.get(l.sku) || [];
      arr.push(l);
      linesBySku.set(l.sku, arr);
    }
    const dropLineNumbers = new Set<number>();
    for (const [skuKey, grpLines] of linesBySku.entries()) {
      if (grpLines.length < 2) continue;
      const first = grpLines[0];
      const allExactIdentical = grpLines.every(
        (g) => g.qty !== null && g.qty === first.qty && normalizeUnitToken(g.unit) === normalizeUnitToken(first.unit),
      );
      if (allExactIdentical) {
        for (let i = 1; i < grpLines.length; i += 1) {
          dropLineNumbers.add(grpLines[i].lineNumber);
          operationalNotes.push(`שורת מק״ט כפולה זהה (${skuKey} × ${first.qty} ${first.unit}) אוחדה`);
        }
      } else {
        duplicateSkuLines = true;
        for (const g of grpLines) {
          g.status = 'MANUAL_REVIEW';
          g.matched = false;
          const dupReason = `שורות מק״ט כפולות (${skuKey}) עם כמות או יחידה שונה — נדרש אימות`;
          g.reviewReason = g.reviewReason ? `${g.reviewReason}; ${dupReason}` : dupReason;
          g.unitOrDeposit = `MANUAL_REVIEW (${g.reviewReason})`;
          if (!unrecognizedItems.includes(g.rawLine)) unrecognizedItems.push(g.rawLine);
        }
      }
    }
    const finalLines = dropLineNumbers.size > 0
      ? lines.filter((l) => !dropLineNumbers.has(l.lineNumber)).map((l, idx) => ({ ...l, lineNumber: idx + 1 }))
      : lines;

    // Detect deposit-only messages (no real product lines)
    const isDepositSkuOrText = (l: NormalizedOrderLine) =>
      Boolean((l.sku && KNOWN_DEPOSIT_SKUS_ALL.has(l.sku)) || /(?:פיקדון|פקדון|60002|60004|60006|60060)/.test(l.raw_match));
    const nonDepositLines = finalLines.filter((l) => !isDepositSkuOrText(l));
    const isDepositOnly = finalLines.length > 0 && nonDepositLines.length === 0;

    const depositsSummary = depositExempt
      ? 'פטור מפקדון (כן) — לפי כרטיס לקוח'
      : deposits.join(', ');

    const hasManualReview = finalLines.some((l) => l.status === 'MANUAL_REVIEW') || isDepositOnly || duplicateSkuLines || suspiciousUnitLines;
    const hasMatchedProduct = nonDepositLines.some((l) => l.matched);
    const looksLikeOrder = !isDepositOnly && (hasMatchedProduct || (nonDepositLines.length > 0 && /הזמנה|להזמין|לשלוח|תביא|צריך\s+\d|אספקה|להוסיף|תוסיף/.test(rawText)));
    const kind: NormalizedOrderPayload['kind'] = looksLikeOrder ? 'order' : 'inquiry';

    const totalWeightTons = Number((totalWeightKg / 1000).toFixed(3));
    const originWarehouse = Array.from(warehouses).join(' | ');
    const driverOrTruck = Array.from(drivers).join(' | ');
    // Rule: if delivery address was NOT mentioned in message, leave empty (NEVER invent an address!)
    const deliveryAddressForSheet = effectiveAddress || '';
    const wazeLink = deliveryAddressForSheet
      ? `https://waze.com/ul?q=${encodeURIComponent(deliveryAddressForSheet)}&navigate=yes`
      : '';

    const formattedLines = lines.map((l) => {
      const qtyDisplay = l.qty === null ? 'null' : String(l.qty);
      const skuPart = l.sku ? `[${l.sku}] ` : '[❌ לא נמצא] ';
      const weightPart = l.lineWeightKg !== undefined ? ` | ${l.lineWeightKg} ק"ג` : '';
      const whPart = l.warehouse ? ` | מחסן: ${l.warehouse}` : '';
      const statusPart = l.status === 'MANUAL_REVIEW' ? ` [MANUAL_REVIEW${l.reviewReason ? `: ${l.reviewReason}` : ''}]` : ' [OK]';
      return `${l.lineNumber}. ${skuPart}${l.normalized_desc} × ${qtyDisplay}${l.unit ? ` ${l.unit}` : ''}${weightPart}${whPart}${statusPart}`;
    });

    // Strict deposit sheet columns: empty "" unless approved in Comax!
    const baleDeposit60002: number | '' = depositExempt ? 0 : hasBaleDeposit ? baleDepositCount : '';
    const palletDeposit60060: number | '' = depositExempt ? 0 : hasPalletDeposit60060 ? palletDeposit60060Count : '';
    const palletDeposit60006: number | '' = depositExempt ? 0 : hasPalletDeposit60006 ? palletDeposit60006Count : '';
    const deposit60004: number | '' = depositExempt ? 0 : hasDeposit60004 ? deposit60004Count : '';

    const palletSheetCell: string | number = depositExempt
      ? 0
      : hasPalletDeposit60060 || hasPalletDeposit60006
        ? [
            hasPalletDeposit60060 ? `60060:${palletDeposit60060Count}` : '',
            hasPalletDeposit60006 ? `60006:${palletDeposit60006Count}` : '',
          ]
            .filter(Boolean)
            .join(' | ')
        : '';

    // Stage C: Build target payload for Google Sheets tab "הזמנות" (exact 18 columns)
    const dispatchStatus =
      hasManualReview || blockedUnknownCustomer || customerResolution?.needsSiteVerification || needsApproval
        ? 'ממתין לאישור רמי'
        : 'מוכן לאישור רמי';

    const noteParts: string[] = [];
    if (hasManualReview) {
      const reviewItems = lines
        .filter((l) => l.status === 'MANUAL_REVIEW')
        .map((l) => `"${l.raw_match}" (${l.reviewReason || 'MANUAL_REVIEW'})`);
      noteParts.push(`שורות לבדיקה ידנית: ${reviewItems.join(' | ')}`);
    }
    if (pendingDepositNotes.length > 0) {
      noteParts.push(`פקדונות לבדיקה: ${pendingDepositNotes.join(' | ')}`);
    }
    if (customerResolution?.siteWarning) noteParts.push(customerResolution.siteWarning);
    if (needsApproval && approvalReason) noteParts.push(approvalReason);
    if (delegatedBy) noteParts.push(`מזמין חלופי: ${delegatedBy}`);
    if (accountNote) noteParts.push(`שיוך חשבון/פרויקט: ${accountNote}`);
    if (orderAction === 'append_update') noteParts.push('עדכון/הוספה להזמנה פעילה');
    if (unloadingType) noteParts.push(`פריקה: ${unloadingType}`);
    const notes = noteParts.join(' · ');

    const blockers: string[] = [];
    if (blockedUnknownCustomer) blockers.push('לקוח לא נמצא במאגר_לקוחות_מאוחד (unknown)');
    if (customerResolution?.needsSiteVerification) blockers.push('⚠️ נדרש אימות פרויקט/אתר');
    if (needsApproval) blockers.push(`needs_approval: ${approvalReason}`);
    if (hasManualReview) blockers.push(`${lines.filter((l) => l.status === 'MANUAL_REVIEW').length} שורות ב-MANUAL_REVIEW`);

    const rowObject: OrdersSheetRowMap = {
      'תאריך קליטה': receiptDate,
      'תאריך אספקה': input.deliveryDate || requestedTime || '',
      'שעה': receiptTime,
      "מס' הזמנה": input.orderNumber || '',
      "מס' לקוח": blockedUnknownCustomer ? '' : comaxCustomerNo,
      'שם לקוח': blockedUnknownCustomer
        ? ''
        : [customerResolution?.customerNameUnified || senderName, deliveryAddressForSheet].filter(Boolean).join(' — '),
      'איש קשר וטלפון': [senderName, senderPhone].filter(Boolean).join(' · '),
      'כתובת אספקה': deliveryAddressForSheet,
      'מחסן מוצא': originWarehouse,
      'נהג / משאית': driverOrTruck,
      'פירוט מוצרים': formattedLines.join('\n'),
      'משקל (טון)': totalWeightTons,
      'פקדון בלות (60002)': baleDeposit60002,
      'פקדון משטחים (60060/60006)': palletSheetCell,
      "מס' תעודת משלוח": input.deliveryNoteNumber || '',
      'סטטוס סידור': dispatchStatus,
      'קישור Waze': wazeLink,
      'הערות': notes,
    };

    const rowValues = toOrderedRowValues(rowObject);

    const ordersSheetDraft: OrdersSheetDraft = {
      comaxCustomerNo: blockedUnknownCustomer ? '' : comaxCustomerNo,
      comaxPrimaryNo: customerResolution?.comaxPrimaryNo || '',
      customerOrProjectName: rowObject['שם לקוח'],
      contactAndPhone: rowObject['איש קשר וטלפון'],
      deliveryAddress: deliveryAddressForSheet,
      originWarehouse,
      driverOrTruck,
      normalizedProducts: formattedLines.join('\n'),
      totalWeightKg: Number(totalWeightKg.toFixed(3)),
      totalWeightTons,
      baleDeposit60002,
      palletDeposit60060,
      palletDeposit60006,
      deposit60004,
      depositExempt,
      wazeLink,
      readyForInjection: false,
      approvalGate: blockedUnknownCustomer ? 'blocked_unknown_customer' : 'awaiting_rami_approval',
      blockers,
      sheetId: DEFAULT_ORDERS_SHEET_ID,
      sheetTab: DEFAULT_ORDERS_SHEET_TAB,
      dispatchStatus,
      notes,
      rowObject,
      rowValues,
    };

    const okCount = lines.filter((l) => l.status === 'OK').length;
    const reviewCount = lines.filter((l) => l.status === 'MANUAL_REVIEW').length;
    const summaryLine = `סיכום לאישור: ${okCount} תקינות (OK), ${reviewCount} לבדיקה (MANUAL_REVIEW) | משקל: ${totalWeightTons} טון | סטטוס: ${dispatchStatus}${deliveryAddressForSheet ? '' : ' | ללא כתובת אספקה'}`;

    const stageAHeader = customerResolution?.matched
      ? [
          `לקוח קומקס ראשי: ${customerResolution.comaxPrimaryNo} — ${customerResolution.customerNameUnified}`,
          `מס' קומקס פרויקט/אתר נבחר: ${customerResolution.selectedSiteComaxNo || 'לא נקבע (נדרש אימות)'}`,
          `פטור מפקדון: ${customerResolution.depositExempt ? 'כן' : 'לא'}${customerResolution.keyContractor ? ` | קבלן מפתח: ${customerResolution.keyContractor}` : ''}${customerResolution.preferredSite ? ` | אתר מועדף: ${customerResolution.preferredSite}` : ''}`,
          customerResolution.siteWarning || '',
        ]
      : customerResolution?.customerStatus === 'unknown'
        ? [
            '❌ לקוח לא נמצא במאגר_לקוחות_מאוחד (unknown) — חסום ל-normalize_order ולהזמנות',
            `פרטים חסרים לאיסוף: ${customerResolution.missingFields.join(', ')}`,
          ]
        : [
            comaxCustomerNo ? `מס׳ לקוח קומקס: ${comaxCustomerNo}` : 'לקוח קומקס ראשי: לא סונכרן מאגר_לקוחות_מאוחד',
          ];

    const headerParts = [
      `כרטיס הזמנה מנורמל · ${timestampIl} (Asia/Jerusalem)`,
      ...stageAHeader,
      orderAction === 'append_update' ? 'סוג פעולה: להוסיף/לעדכן להזמנה פעילה' : '',
      senderPhone ? `טלפון: ${senderPhone}` : '',
      delegatedBy ? `מזמין חלופי (delegatedBy): ${delegatedBy}` : '',
      accountNote ? `שיוך חשבון/פרויקט (accountNote): ${accountNote}` : '',
      deliveryAddressForSheet ? `יעד: ${deliveryAddressForSheet}` : '',
      unloadingType ? `פריקה: ${unloadingType}` : '',
      `משקל כולל: ${totalWeightTons} טון (${totalWeightKg.toFixed(2)} ק"ג)`,
      originWarehouse ? `מחסן מוצא: ${originWarehouse}` : '',
      driverOrTruck ? `נהג/משאית: ${driverOrTruck}` : '',
      `סטטוס סידור: ${dispatchStatus}`,
      notes ? `הערות: ${notes}` : '',
      wazeLink ? `Waze: ${wazeLink}` : '',
      summaryLine,
    ].filter(Boolean);

    const normalizedText = [...headerParts, ...formattedLines].join('\n');

    return {
      kind,
      senderPhone,
      senderName,
      sourceGroupId,
      normalizedText,
      lines: finalLines,
      unrecognizedItems,
      depositsSummary,
      transportSummary: transports.join(', '),
      comaxCustomerNo: blockedUnknownCustomer ? '' : comaxCustomerNo,
      address: deliveryAddressForSheet,
      ...(addressPartial ? { addressPartial: true } : {}),
      ...(addressMissingHouseNumber ? { addressMissingHouseNumber: true } : {}),
      unloadingType,
      requestedTime,
      timestampIl,
      isSelfEcho: false,
      orderAction,
      ...(delegatedBy ? { delegatedBy } : {}),
      ...(accountNote ? { accountNote } : {}),
      needsApproval,
      ...(approvalReason ? { approvalReason } : {}),
      ...(customerResolution ? { customerResolution } : {}),
      ordersSheetDraft,
      blockedUnknownCustomer,
      summaryLine,
      hasManualReview,
      operationalNotes,
      isDepositOnly,
      duplicateSkuLines,
      suspiciousUnitLines,
    };
  }
}
