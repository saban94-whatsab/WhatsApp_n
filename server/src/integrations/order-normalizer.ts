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
        const unitOrDeposit = match.product.isDeposit
          ? `פיקדון (${match.product.sku})`
          : match.product.depositSku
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
        if (match.product.isDeposit) {
          deposits.push(`${quantity}x ${match.product.name} (${match.product.sku})`);
        }
        if (match.product.isTransport) {
          transports.push(`${quantity}x ${match.product.name} (${match.product.sku})`);
        }
      } else {
        // Keep unrecognized non-metadata item lines for review, preserving duplicates.
        lines.push({
          lineNumber,
          sku: '',
          productName: rawLine,
          quantity,
          unitOrDeposit: '',
          rawLine,
          matched: false,
          confidence: 0,
        });
        unrecognizedItems.push(rawLine);
      }
    }

    const hasMatchedProduct = lines.some((l) => l.matched);
    const looksLikeOrder = hasMatchedProduct || /הזמנה|להזמין|לשלוח|תביא|צריך\s+\d|אספקה/.test(rawText);
    const kind: NormalizedOrderPayload['kind'] = looksLikeOrder ? 'order' : 'inquiry';

    const address = input.address || extractAddress(rawText);
    const unloadingType = input.unloadingType || extractUnloading(rawText);
    const requestedTime = input.requestedTime || extractRequestedTime(rawText);
    const comaxCustomerNo = extractComaxCustomerNo(rawText);

    const formattedLines = lines.map((l) => {
      const skuPart = l.sku ? `[${l.sku}] ` : '[לבדיקה] ';
      const unitPart = l.unitOrDeposit ? ` (${l.unitOrDeposit})` : '';
      return `${l.lineNumber}. ${skuPart}${l.productName} × ${l.quantity}${unitPart}`;
    });

    const headerParts = [
      `כרטיס הזמנה מנורמל · ${timestampIl} (Asia/Jerusalem)`,
      senderPhone ? `טלפון: ${senderPhone}` : '',
      comaxCustomerNo ? `מס׳ לקוח קומקס: ${comaxCustomerNo}` : '',
      address ? `יעד: ${address}` : '',
      unloadingType ? `פריקה: ${unloadingType}` : '',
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
    };
  }
}
