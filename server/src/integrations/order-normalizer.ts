import type { NormalizedOrderLine, NormalizedOrderPayload } from '../types/index.ts';
import { normalizePhoneKey } from '../memory/contact-memory.ts';
import { CatalogMatcher } from './catalog-matcher.ts';

const SELF_ECHO_PATTERNS = [
  /מס['׳]?\s*לקוח\s*קומקס\s*:/i,
  /פריטים\s*מאומתים/i,
  /כרטיס\s*הזמנה\s*מנורמל/i,
];

const METADATA_ICON_PREFIX = /^(?:👤|📱|📞|☎️|☎|🪪|📍|🏷️?)\s*/u;
const WA_JID_PATTERN = /@(?:lid|s\.whatsapp\.net|g\.us|c\.us)\b/i;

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
  const line = rawLine.trim();
  if (!line) return true;
  if (METADATA_ICON_PREFIX.test(line)) return true;
  if (WA_JID_PATTERN.test(line)) return true;
  // Pure phone numbers (e.g., 972526596565, +972-52-659-6565, 052-659-6565).
  if (/^\+?[\d\s\-()]{8,18}$/.test(line)) return true;
  // Normalized sender header line matching known sender name.
  if (senderNameHint) {
    const cleanSender = senderNameHint.trim().toLowerCase();
    const cleanLine = line.replace(/[:\-–|]+$/g, '').trim().toLowerCase();
    if (cleanSender && cleanLine === cleanSender) return true;
  }
  return false;
}

function extractQuantity(line: string): number {
  const patterns = [
    /(?:^|\s)[xX×]\s*(\d+(?:\.\d+)?)/,
    /(\d+(?:\.\d+)?)\s*(?:שק|שקים|משטח|משטחים|בלה|בלות|יח['׳]?|יחידות|לוח|לוחות|הובלה|הובלות|מ['׳]?ק)/,
    /^\s*(\d+(?:\.\d+)?)\s+/,
    /\s+(\d+(?:\.\d+)?)\s*$/,
  ];
  for (const re of patterns) {
    const m = line.match(re);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0 && val <= 10_000) return val;
    }
  }
  return 1;
}

function extractAddress(text: string): string {
  const m = text.match(/(?:כתובת|יעד|לאתר|אתר|אספקה\s+ל)\s*[:\-]?\s*([^\n,;|]{3,80})/i);
  return m ? m[1].trim() : '';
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

  constructor(matcher = new CatalogMatcher()) {
    this.matcher = matcher;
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
  }): NormalizedOrderPayload {
    const rawText = String(input.text || '').trim();
    const senderPhone = normalizePhoneKey(input.senderPhone || '');
    const senderName = String(input.senderName || '').trim();
    const sourceGroupId = String(input.sourceGroupId || '').trim();
    const timestampIl = formatIsraelTimestamp();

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

    const rawLines = rawText
      .split(/\r?\n|;|,(?=\s*\d)/)
      .map((l) => l.trim())
      .filter(Boolean);

    const lines: NormalizedOrderLine[] = [];
    const unrecognizedItems: string[] = [];
    const deposits: string[] = [];
    const transports: string[] = [];
    let lineNumber = 0;

    for (const rawLine of rawLines) {
      if (isMetadataLine(rawLine, senderName)) {
        continue;
      }
      // Skip pure greetings/questions when checking product lines.
      const match = this.matcher.matchProductFromCatalog(rawLine);
      const quantity = extractQuantity(rawLine);
      lineNumber += 1;

      if (match) {
        const KNOWN_DEPOSIT_SKUS = new Set(['60002', '60004', '60006', '60060']);
        const hasCatalogDepositSku = Boolean(match.product.depositSku && KNOWN_DEPOSIT_SKUS.has(match.product.depositSku));
        const unitOrDeposit = match.product.isDeposit
          ? `פיקדון (${match.product.sku})`
          : hasCatalogDepositSku
            ? `${match.product.unit} + פקדון ${match.product.depositSku}`
            : match.product.unit;
        const normalizedLine: NormalizedOrderLine = {
          lineNumber,
          sku: match.product.sku,
          productName: match.product.name,
          quantity,
          unitOrDeposit,
          rawLine,
          matched: true,
          confidence: match.confidence,
        };
        lines.push(normalizedLine);
        // Compute deposits strictly from verified dictionary classification (never free-text words).
        if (match.product.isDeposit && KNOWN_DEPOSIT_SKUS.has(match.product.sku)) {
          deposits.push(`${quantity}x ${match.product.name} (${match.product.sku})`);
        } else if (hasCatalogDepositSku && match.product.depositSku) {
          deposits.push(`${match.product.name} → פקדון ${match.product.depositSku}`);
        }
        if (match.product.isTransport) {
          transports.push(`${quantity}x ${match.product.name} (${match.product.sku})`);
        }
      } else {
        // Never guess SKUs for unverified items: mark explicitly as ❌ לא נמצא for review.
        lines.push({
          lineNumber,
          sku: '',
          productName: rawLine,
          quantity,
          unitOrDeposit: '❌ לא נמצא',
          rawLine,
          matched: false,
          confidence: 0,
        });
        unrecognizedItems.push(rawLine);
      }
    }

    const hasMatchedProduct = lines.some((l) => l.matched);
    const looksLikeOrder = hasMatchedProduct || /הזמנה|להזמין|לשלוח|תביא|צריך\s+\d|אספקה|להוסיף|תוסיף/.test(rawText);
    const kind: NormalizedOrderPayload['kind'] = looksLikeOrder ? 'order' : 'inquiry';

    const address = input.address || extractAddress(rawText);
    const unloadingType = input.unloadingType || extractUnloading(rawText);
    const requestedTime = input.requestedTime || extractRequestedTime(rawText);
    const comaxCustomerNo = extractComaxCustomerNo(rawText);
    const orderAction = extractOrderAction(rawText);
    const delegatedBy = extractDelegatedBy(rawText);
    const accountNote = extractAccountNote(rawText);
    const { needsApproval, approvalReason } = detectNeedsApproval(rawText);

    const formattedLines = lines.map((l) => {
      const skuPart = l.sku ? `[${l.sku}] ` : '[❌ לא נמצא] ';
      const unitPart = l.unitOrDeposit && l.unitOrDeposit !== '❌ לא נמצא' ? ` (${l.unitOrDeposit})` : '';
      return `${l.lineNumber}. ${skuPart}${l.productName} × ${l.quantity}${unitPart}`;
    });

    const headerParts = [
      `כרטיס הזמנה מנורמל · ${timestampIl} (Asia/Jerusalem)`,
      orderAction === 'append_update' ? 'סוג פעולה: להוסיף/לעדכן להזמנה פעילה' : '',
      senderPhone ? `טלפון: ${senderPhone}` : '',
      delegatedBy ? `מזמין חלופי (delegatedBy): ${delegatedBy}` : '',
      accountNote ? `שיוך חשבון/פרויקט (accountNote): ${accountNote}` : '',
      comaxCustomerNo ? `מס׳ לקוח קומקס: ${comaxCustomerNo}` : '',
      address ? `יעד: ${address}` : '',
      unloadingType ? `פריקה: ${unloadingType}` : '',
      needsApproval ? `סטטוס: needs_approval (${approvalReason})` : '',
    ].filter(Boolean);

    const normalizedText = [...headerParts, ...formattedLines].join('\n');

    return {
      kind,
      senderPhone,
      senderName,
      sourceGroupId,
      normalizedText,
      lines,
      unrecognizedItems,
      depositsSummary: deposits.join(', '),
      transportSummary: transports.join(', '),
      comaxCustomerNo,
      address,
      unloadingType,
      requestedTime,
      timestampIl,
      isSelfEcho: false,
      orderAction,
      ...(delegatedBy ? { delegatedBy } : {}),
      ...(accountNote ? { accountNote } : {}),
      needsApproval,
      ...(approvalReason ? { approvalReason } : {}),
    };
  }
}
