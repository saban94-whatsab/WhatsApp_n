import type {
  CustomerResolutionResult,
  NormalizedOrderLine,
  NormalizedOrderPayload,
  OrdersSheetDraft,
} from '../types/index.ts';
import { normalizePhoneKey } from '../memory/contact-memory.ts';
import { CatalogMatcher } from './catalog-matcher.ts';
import type { CustomerSiteRegistry } from './customer-site-registry.ts';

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
  if (/^(?:כתובת|יעד|אספקה\s+ל|פריקה|שעה\s+מבוקשת)\s*[:\-]/i.test(line)) return true;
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

    const address = input.address || extractAddress(rawText);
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
    const deposits: string[] = [];
    const transports: string[] = [];
    const warehouses = new Set<string>();
    const drivers = new Set<string>();
    let totalWeightKg = 0;
    let baleDeposit60002 = 0;
    let palletDeposit60060 = 0;
    let palletDeposit60006 = 0;
    let deposit60004 = 0;
    let lineNumber = 0;

    // Stage B: Full product normalization against מילון_לוגסטי (deposits ONLY after checking פטור מפקדון)
    for (const rawLine of rawLines) {
      if (isMetadataLine(rawLine, senderName)) {
        continue;
      }
      const match = this.matcher.matchProductFromCatalog(rawLine);
      const quantity = extractQuantity(rawLine);
      lineNumber += 1;

      if (match) {
        const KNOWN_DEPOSIT_SKUS = new Set(['60002', '60004', '60006', '60060']);
        const hasCatalogDepositSku = Boolean(match.product.depositSku && KNOWN_DEPOSIT_SKUS.has(match.product.depositSku));
        const weightKg = typeof match.product.weightKg === 'number' ? match.product.weightKg : undefined;
        const lineWeightKg = weightKg !== undefined ? Number((weightKg * quantity).toFixed(3)) : undefined;
        if (lineWeightKg !== undefined) totalWeightKg += lineWeightKg;
        if (match.product.warehouse) warehouses.add(match.product.warehouse);
        if (match.product.driver) drivers.add(match.product.driver);

        const activeDepositSku = match.product.isDeposit && KNOWN_DEPOSIT_SKUS.has(match.product.sku)
          ? match.product.sku
          : hasCatalogDepositSku
            ? match.product.depositSku
            : undefined;

        const unitOrDeposit = depositExempt && activeDepositSku
          ? `${match.product.unit} (פטור מפקדון)`
          : match.product.isDeposit
            ? `פיקדון (${match.product.sku})`
            : hasCatalogDepositSku
              ? `${match.product.unit} + פקדון ${match.product.depositSku}`
              : match.product.unit;

        lines.push({
          lineNumber,
          sku: match.product.sku,
          productName: match.product.name,
          quantity,
          unitOrDeposit,
          rawLine,
          matched: true,
          confidence: match.confidence,
          ...(weightKg !== undefined ? { weightKg } : {}),
          ...(lineWeightKg !== undefined ? { lineWeightKg } : {}),
          ...(match.product.warehouse ? { warehouse: match.product.warehouse } : {}),
          ...(match.product.driver ? { driver: match.product.driver } : {}),
          ...(activeDepositSku ? { depositSku: activeDepositSku } : {}),
        });

        // Compute deposits strictly from verified dictionary classification AND only if NOT deposit-exempt
        if (!depositExempt && activeDepositSku) {
          if (activeDepositSku === '60002') baleDeposit60002 += match.product.isDeposit ? quantity : 1;
          if (activeDepositSku === '60060') palletDeposit60060 += match.product.isDeposit ? quantity : 1;
          if (activeDepositSku === '60006') palletDeposit60006 += match.product.isDeposit ? quantity : 1;
          if (activeDepositSku === '60004') deposit60004 += match.product.isDeposit ? quantity : 1;
          deposits.push(
            match.product.isDeposit
              ? `${quantity}x ${match.product.name} (${activeDepositSku})`
              : `${match.product.name} → פקדון ${activeDepositSku}`,
          );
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

    const depositsSummary = depositExempt
      ? 'פטור מפקדון (כן) — לפי כרטיס לקוח'
      : deposits.join(', ');

    const hasMatchedProduct = lines.some((l) => l.matched);
    const looksLikeOrder = hasMatchedProduct || /הזמנה|להזמין|לשלוח|תביא|צריך\s+\d|אספקה|להוסיף|תוסיף/.test(rawText);
    const kind: NormalizedOrderPayload['kind'] = looksLikeOrder ? 'order' : 'inquiry';

    const totalWeightTons = Number((totalWeightKg / 1000).toFixed(3));
    const originWarehouse = Array.from(warehouses).join(' | ');
    const driverOrTruck = Array.from(drivers).join(' | ');
    const wazeLink = effectiveAddress
      ? `https://waze.com/ul?q=${encodeURIComponent(effectiveAddress)}&navigate=yes`
      : '';

    const formattedLines = lines.map((l) => {
      const skuPart = l.sku ? `[${l.sku}] ` : '[❌ לא נמצא] ';
      const weightPart = l.lineWeightKg !== undefined ? ` | ${l.lineWeightKg} ק"ג` : '';
      const whPart = l.warehouse ? ` | מחסן: ${l.warehouse}` : '';
      const unitPart = l.unitOrDeposit && l.unitOrDeposit !== '❌ לא נמצא' ? ` (${l.unitOrDeposit})` : '';
      return `${l.lineNumber}. ${skuPart}${l.productName} × ${l.quantity}${unitPart}${weightPart}${whPart}`;
    });

    // Stage C: Build target payload for "הזמנות" (NEVER inject before explicit Rami "אישור")
    const blockers: string[] = [];
    if (blockedUnknownCustomer) blockers.push('לקוח לא נמצא במאגר_לקוחות_מאוחד (unknown)');
    if (customerResolution?.needsSiteVerification) blockers.push('⚠️ נדרש אימות פרויקט/אתר');
    if (needsApproval) blockers.push(`needs_approval: ${approvalReason}`);
    if (unrecognizedItems.length > 0) blockers.push(`${unrecognizedItems.length} פריטים לא מזוהים (❌ לא נמצא)`);

    const ordersSheetDraft: OrdersSheetDraft = {
      comaxCustomerNo: blockedUnknownCustomer ? '' : comaxCustomerNo,
      comaxPrimaryNo: customerResolution?.comaxPrimaryNo || '',
      customerOrProjectName: blockedUnknownCustomer
        ? ''
        : [customerResolution?.customerNameUnified || senderName, effectiveAddress].filter(Boolean).join(' — '),
      contactAndPhone: [senderName, senderPhone].filter(Boolean).join(' · '),
      deliveryAddress: effectiveAddress,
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
      readyForInjection: false, // Always requires explicit Rami "אישור"
      approvalGate: blockedUnknownCustomer ? 'blocked_unknown_customer' : 'awaiting_rami_approval',
      blockers,
    };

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
      effectiveAddress ? `יעד: ${effectiveAddress}` : '',
      unloadingType ? `פריקה: ${unloadingType}` : '',
      needsApproval ? `סטטוס: needs_approval (${approvalReason})` : '',
      `משקל כולל: ${totalWeightTons} טון (${totalWeightKg.toFixed(2)} ק"ג)`,
      originWarehouse ? `מחסן מוצא: ${originWarehouse}` : '',
      driverOrTruck ? `נהג/משאית: ${driverOrTruck}` : '',
      `פקדונות: בלות 60002=${baleDeposit60002} | משטחים 60060=${palletDeposit60060} | 60006=${palletDeposit60006} | 60004=${deposit60004}${depositExempt ? ' (פטור)' : ''}`,
      wazeLink ? `Waze: ${wazeLink}` : '',
      'אישור להזרקה ל"הזמנות": ממתין לאישור מפורש של ראמי ("אישור")',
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
      depositsSummary,
      transportSummary: transports.join(', '),
      comaxCustomerNo: blockedUnknownCustomer ? '' : comaxCustomerNo,
      address: effectiveAddress,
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
    };
  }
}
