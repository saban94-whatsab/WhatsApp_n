import crypto from 'node:crypto';

export type RecordIdNamespace = 'ord' | 'inq' | 'msg' | 'gexc';

const VCARD_RE = /(?:^|\n|\s)(?:BEGIN:VCARD|END:VCARD|VERSION:\s*[234]\.0|FN:|N:[^;\n]*;|TEL(?:;[^:\n]*)?:)/i;

const TRANSCRIPTION_HEADER_RE =
  /(?:תמלול\s*מלא|פריטים\s*וכמויות|כתובת\s*אתר\s*(?:\/\s*עיר\s*\/\s*מיקום)?|סיכום\s*קצר|סיכום\s*שיחה|סיכום\s*הקלטה|פרטי\s*הזמנה|רשימת\s*פריטים|ניתוח\s*הודעה|החזר\s*:?\s*1\)|BEGIN:VCARD|END:VCARD)/i;

const MISSING_ADDRESS_PHRASE_RE =
  /^(?:אין\s+(?:ציון|פירוט|אזכור|כתובת|מידע)(?:\s+של\s+כתובת)?.*|לא\s+(?:צוין|צוינה|נמסר|נמסרה|ידוע|ידועה|קיים|קיימת)(?:\s+כתובת)?.*|ללא\s+כתובת.*|חסר(?:ה)?\s*(?:כתובת|עיר)?.*|כתובת\s*אתר\s*\/\s*עיר\s*\/\s*מיקום.*|[-—–?]+)$/i;

const KNOWN_CITIES_RE =
  /(?:פתח תקווה|ראשון לציון|קריית אונו|קרית אונו|הוד השרון|רמת השרון|תל אביב[- ]יפו|תל אביב|באר שבע|בית שמש|בני ברק|כפר תבור|כפר קאסם|כפר סבא|אור יהודה|ראש העין|נס ציונה|רמת גן|בת ים|מודיעין|גבעתיים|הרצליה|רעננה|ירושלים|חולון|אשדוד|אשקלון|רחובות|נתניה|חיפה|חדרה|רמלה|לוד|אלעד|שוהם|יהוד|יבנה|גדרה|עפולה|נהריה|כרמיאל|טבריה|צפת|אילת|נריה|טירה|טייבה|קלנסווה|ג['׳]לג['׳]וליה|אריאל|עכו)/i;

const EXPLICIT_ORDER_INTENT_RE =
  /(?:צריך|צריכה|צריכים|תשלח|תשלחו|שלח|שלחו|תביא|תביאו|להזמין|הזמנה|מזמין|מזמינה|תוסיף|תוסיפו|להוסיף|רוצה\s+להזמין|לספק|אספקה\s+ל|הצעת\s*מחיר|מחיר|זמינות|מלאי|כמות\s*[:\-]|מק[״"']?ט\s*[:#\-]?\s*\d{3,8}|\[\s*(?:מק[״"']?ט\s*)?\d{3,8}\s*\])/i;

const ITEM_UNIT_OR_MATERIAL_RE =
  /(?:\d+(?:\.\d+)?\s*(?:שק|שקים|שקי|שקית|שקיות|בלה|בלות|באלה|באלות|משטח|משטחים|פלטה|פלטות|דלי|דליים|דליי|ג['׳]?ריקן|גריקן|קרטון|קרטונים|גליל|גלילים|חבילה|חבילות|פח|פחים|מכולה|מכולות|לוח|לוחות|טון|קוב|יח['׳]?|יחידות|יחידה)|(?:^|[\s,.;:!?'"()\-])(?:ל|ב|מ|ה|ו|של\s+)?(?:מלט|חול|שומשום|סומסום|חצץ|מצע|טיט|גבס|דבק|פריימר|סיקה|sika|ad\s*700|פלסטומר|תרמוקיר|בלוק|בלוקים|איטונג|קלסימו|רוקבונד|אקווה|קרה\s*קולור|רובה|אלסטוסיל|ריצופית|מולטיסיל|משתלבת|רשת\s*ברזל|צינור|צינורות|ברזל|עץ|צבע|בורג|ברגים|מסמר|מסמרים))/i;

const PHONE_LIKE_NUMBER_RE = /(?:^\+?972\d{8,10}$|^05\d{8}$|^0[23489]\d{7}$)/;

export const PRIVATE_NON_BUSINESS_ROLES = new Set([
  'personal_family',
  'unknown_private',
  'family',
  'friend',
]);

export function isPrivateNonBusinessRole(role?: string): boolean {
  return PRIVATE_NON_BUSINESS_ROLES.has(String(role || '').trim().toLowerCase());
}

/**
 * Deterministic ID derived from source waMessageId (or chatId + timestamp + content hash fallback).
 * Ensures identical IDs across server restarts and repeated backfills.
 */
export function deriveStableRecordId(
  namespace: RecordIdNamespace,
  input: {
    waMessageId?: string;
    chatId?: string;
    timestamp?: string | number;
    text?: string;
  },
): { id: string; usedFallbackKey: boolean } {
  const cleanWaId = String(input.waMessageId || '').trim();
  if (cleanWaId && !cleanWaId.startsWith('wa_gen_')) {
    const digest = crypto
      .createHash('sha256')
      .update(`${namespace}|wa|${cleanWaId}`)
      .digest('hex')
      .slice(0, 12);
    return { id: `${namespace}_${digest}`, usedFallbackKey: false };
  }
  const chat = String(input.chatId || '').trim().toLowerCase();
  const tsRaw = input.timestamp !== undefined && input.timestamp !== null ? String(input.timestamp).trim() : '';
  const normText = String(input.text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 500)
    .toLowerCase();
  const digest = crypto
    .createHash('sha256')
    .update(`${namespace}|fb|${chat}|${tsRaw}|${normText}`)
    .digest('hex')
    .slice(0, 12);
  return { id: `${namespace}_${digest}`, usedFallbackKey: true };
}

export function isVcardContent(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return false;
  return VCARD_RE.test(s);
}

export function isTranscriptionOrSummaryHeader(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return false;
  return TRANSCRIPTION_HEADER_RE.test(s);
}

export function sanitizeIdentityField(raw: unknown): string {
  const s = String(raw ?? '')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  if (isVcardContent(s) || isTranscriptionOrSummaryHeader(s)) return '';
  if (MISSING_ADDRESS_PHRASE_RE.test(s)) return '';
  if (/@(?:lid|g\.us|c\.us|s\.whatsapp\.net)\b/i.test(s) || /^lid_\d+$/i.test(s)) return '';
  if (/^\+?\d[\d\s\-]{6,}$/.test(s)) return '';
  return s.slice(0, 120);
}

export function sanitizeAddressField(raw: unknown): {
  address: string;
  isMissingPhrase: boolean;
  hasCity: boolean;
  missingCity: boolean;
  missingHouseNumber: boolean;
  missingFields: string[];
} {
  const s = String(raw ?? '')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/^[•*\-–—:.,\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) {
    return {
      address: '',
      isMissingPhrase: false,
      hasCity: false,
      missingCity: false,
      missingHouseNumber: false,
      missingFields: ['כתובת אתר'],
    };
  }
  if (isVcardContent(s) || isTranscriptionOrSummaryHeader(s) || MISSING_ADDRESS_PHRASE_RE.test(s)) {
    return {
      address: '',
      isMissingPhrase: true,
      hasCity: false,
      missingCity: false,
      missingHouseNumber: false,
      missingFields: ['כתובת אתר'],
    };
  }
  const hasCity = KNOWN_CITIES_RE.test(s);
  const hasHouseNumber = /\s\d{1,4}[א-תa-zA-Z]?(?:\s|,|$)/.test(s);
  const missingFields: string[] = [];
  if (!hasCity) missingFields.push('עיר חסרה');
  if (!hasHouseNumber && !/^https?:\/\//i.test(s)) missingFields.push('מספר בית חסר');
  return {
    address: s.slice(0, 240),
    isMissingPhrase: false,
    hasCity,
    missingCity: !hasCity && !/^https?:\/\//i.test(s),
    missingHouseNumber: !hasHouseNumber && !/^https?:\/\//i.test(s),
    missingFields,
  };
}

export function isAbsurdOrMetadataQty(
  qty: number,
  rawLine: string,
  unit = '',
): { suspicious: boolean; reason?: string } {
  const line = String(rawLine || '').trim();
  if (!Number.isFinite(qty) || qty <= 0) {
    return { suspicious: true, reason: 'כמות לא תקינה' };
  }
  if (isVcardContent(line)) {
    return { suspicious: true, reason: 'שורת VCARD אינה כמות או פריט' };
  }
  const intStr = String(Math.floor(qty));
  if (intStr.length >= 7 || PHONE_LIKE_NUMBER_RE.test(intStr)) {
    return { suspicious: true, reason: 'מספר באורך טלפון/מזהה אינו כמות' };
  }
  if (/(?:^\d{1,2}[./]\d{1,2}[./]\d{2,4}$|^\d{1,2}:\d{2}$)/.test(line)) {
    return { suspicious: true, reason: 'תאריך/שעה אינם כמות' };
  }
  const u = String(unit || '').trim();
  const heavyUnit = /משטח|פלטה|בלה|מכולה|דלי|ג['׳]?ריקן|קרטון|שק/.test(u);
  if (heavyUnit && qty >= 1000) {
    return { suspicious: true, reason: `כמות חריגה ליחידה (${qty} ${u})` };
  }
  if (!u && qty >= 500) {
    return { suspicious: true, reason: `כמות גבוהה ללא יחידת מידה (${qty})` };
  }
  if (qty > 5000) {
    return { suspicious: true, reason: `כמות חריגה במיוחד (${qty})` };
  }
  if (/^(?:199\d|20[0-3]\d)$/.test(intStr) && (!u || u === "יח'")) {
    return { suspicious: true, reason: 'מספר שנראה כשנה אינו כמות' };
  }
  return { suspicious: false };
}

export function hasExplicitBusinessOrderIntent(text: string): boolean {
  const s = String(text || '').trim();
  if (!s || isVcardContent(s)) return false;
  return EXPLICIT_ORDER_INTENT_RE.test(s) && ITEM_UNIT_OR_MATERIAL_RE.test(s);
}

export function isBusinessChannelOrIntent(params: {
  text: string;
  hasProductItems: boolean;
  isMatchedCustomer: boolean;
}): boolean {
  if (isVcardContent(params.text)) return false;
  if (params.hasProductItems && hasExplicitBusinessOrderIntent(params.text)) return true;
  if (params.isMatchedCustomer && params.text.trim().length >= 3) return true;
  return hasExplicitBusinessOrderIntent(params.text);
}

export function isSuspiciousLegacyMonitorRecord(rec: {
  customerMatchStatus?: string;
  customerNo?: string;
  customerName?: string;
  senderName?: string;
  companyName?: string;
  address?: string;
  rawRequestText?: string;
  senderRole?: string;
  scope?: string;
  status?: string;
}): { suspect: boolean; reason: string } {
  const reasons: string[] = [];
  if (isPrivateNonBusinessRole(rec.senderRole) || rec.scope === 'personal') {
    reasons.push('private_or_personal_role');
  }
  if (isVcardContent(rec.rawRequestText || '') || isVcardContent(rec.customerName || '') || isVcardContent(rec.senderName || '')) {
    reasons.push('vcard_pollution');
  }
  if (
    isTranscriptionOrSummaryHeader(rec.senderName || '') ||
    isTranscriptionOrSummaryHeader(rec.customerName || '') ||
    isTranscriptionOrSummaryHeader(rec.companyName || '') ||
    isTranscriptionOrSummaryHeader(rec.address || '')
  ) {
    reasons.push('transcription_header_in_identity_field');
  }
  if (rec.address && MISSING_ADDRESS_PHRASE_RE.test(String(rec.address).trim())) {
    reasons.push('missing_address_phrase_stored_as_address');
  }
  if (rec.customerNo && rec.customerMatchStatus !== 'matched') {
    reasons.push('unverified_customer_no');
  }
  if (String(rec.customerNo || '').trim() === '601928' && rec.customerMatchStatus !== 'matched') {
    reasons.push('default_601928_unmatched');
  }
  return {
    suspect: reasons.length > 0,
    reason: reasons.join(','),
  };
}
