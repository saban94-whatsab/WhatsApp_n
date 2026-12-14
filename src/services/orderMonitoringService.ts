import {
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

export interface LogisticsDictionaryItem {
  sku: string;
  name: string;
  unit: string;
  synonyms: string[];
  depositNote?: string;
}

export const LOGISTICS_SLANG_DICTIONARY: LogisticsDictionaryItem[] = [
  {
    sku: 'CONT-SWAP',
    name: 'החלפת מכולת פסולת / אספקה מיוחדת',
    unit: 'מכולה',
    synonyms: ['החלפת מכולה', 'להחליף מכולה', 'החלפה מכולה', 'מכולה ריקה', 'פינוי מכולה', 'מכולה'],
    depositNote: 'בדיקת זכאות / סבב מכולות והזנת תעודה מול הסדרן וקומקס',
  },
  {
    sku: 'CEM-25',
    name: 'מלט פורטלנד אפור (25 ק״ג)',
    unit: 'שק',
    synonyms: ['מלט', 'מלט אפור', 'צמנט', 'נשר', 'שק מלט', 'שקים מלט', 'اسمنت'],
  },
  {
    sku: 'SUMSUM-B',
    name: 'באלה סומסום / חול מחצבה (~1 טון)',
    unit: 'בלה',
    synonyms: ['סומסום', 'שומסום', 'שומשום', 'בלה סומסום', 'בלות סומסום', 'בלה חול', 'בלות חול', 'חול מחצבה', 'ביג בג', 'באלה'],
    depositNote: 'בדיקת פיקדון בלות פתוחות בקומקס',
  },
  {
    sku: 'TIT-BAG',
    name: 'טיט מוכן לריצוף/טיח (באלה / משטח)',
    unit: 'בלה',
    synonyms: ['טיט', 'בלה טיט', 'בלות טיט', 'טיט לריצוף', 'טיט מוכן'],
    depositNote: 'בדיקת פיקדון בלות/משטח טיט בקומקס',
  },
  {
    sku: 'AD700',
    name: 'פלסטומר AD700 טיח תרמי (25 ק״ג)',
    unit: 'שק',
    synonyms: ['ad700', 'ad 700', 'פלסטומר', 'תרמוקיר', 'טיח תרמי'],
    depositNote: 'משטח תקני (בדיקת פיקדון משטחים)',
  },
  {
    sku: 'BG-BOND',
    name: 'דבק קרמיקה C2TE בי.ג׳י / ח. סבן (25 ק״ג)',
    unit: 'שק',
    synonyms: ['דבק קרמיקה', 'דבק פורצלן', 'דבק רצפים', 'c2te', 'בי גי', 'בי.גי'],
  },
  {
    sku: 'BLK-20',
    name: 'בלוק בטון 20 תקני',
    unit: 'משטח',
    synonyms: ['בלוק 20', 'בלוקים 20', 'בלוק בטון', 'משטח בלוקים'],
    depositNote: 'פיקדון משטח בלוקים בקומקס',
  },
  {
    sku: 'BLK-10',
    name: 'בלוק בטון 10 למחיצות',
    unit: 'משטח',
    synonyms: ['בלוק 10', 'בלוקים 10', 'בלוק פנים'],
    depositNote: 'פיקדון משטח בלוקים בקומקס',
  },
  {
    sku: 'GYP-BOARD',
    name: 'לוח גבס לבן תקני (1.20x2.60)',
    unit: 'פלטה',
    synonyms: ['לוח גבס', 'לוחות גבס', 'פלטות גבס', 'גבס לבן'],
    depositNote: 'משטח גבס / ספייסרים בקומקס',
  },
  {
    sku: 'MESH-8',
    name: 'רשת ברזל בניין 8 מ״מ',
    unit: 'יחידה',
    synonyms: ['רשת ברזל', 'ברזל זיון', 'רשת 8'],
  },
];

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

function splitCandidateOrderLines(rawText: string): string[] {
  const normalized = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\s*\+\s*/g, '\n')
    .replace(/\s*[,;•|]\s*/g, '\n');

  const rawLines = normalized
    .split('\n')
    .map((l) => l.replace(/^[-*\d.)\s]+(?=[א-תa-zA-Z0-9])/, '').trim())
    .filter((l) => l.length >= 2);

  // Filter out pure conversational filler lines without materials or quantities
  return rawLines.filter((line) => {
    const clean = normalizeHebrewAndText(line);
    if (
      /^(היי|שלום|בוקר טוב|צהריים טובים|ערב טוב|תודה|בבקשה|אחי|ראמי|נועה)$/.test(clean)
    ) {
      return false;
    }
    return true;
  });
}

function extractQuantityAndUnit(line: string): {qty: number; unit: string; cleanText: string} {
  const unitMatch = line.match(
    /(?:^|\s)(\d+(?:\.\d+)?)\s*(שקים|שק|בלות|בלה|באלות|באלה|משטחים|משטח|פלטות|פלטה|מכולות|מכולה|יחידות|יחידה|יח׳|יח|טון|קוב|קרטונים|קרטון)(?:\s|$)/i,
  );
  if (unitMatch) {
    const qty = Math.max(1, Number(unitMatch[1]) || 1);
    const unit = unitMatch[2].replace(/['׳"]/g, '').trim();
    const cleanText = line
      .replace(unitMatch[0], ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return {qty, unit, cleanText: cleanText || line};
  }

  const leadingNum = line.match(/^(\d+(?:\.\d+)?)\s+(?:של\s+)?(.+)$/);
  if (leadingNum) {
    return {
      qty: Math.max(1, Number(leadingNum[1]) || 1),
      unit: /בלה|באלה|סומסום|טיט/i.test(line)
        ? 'בלה'
        : /מכולה/i.test(line)
          ? 'מכולה'
          : /משטח|בלוק|פלטה/i.test(line)
            ? 'משטח'
            : /מלט|דבק|AD700|פלסטומר/i.test(line)
              ? 'שק'
              : 'יחידה',
      cleanText: leadingNum[2].trim(),
    };
  }

  const trailingNum = line.match(/^(.+?)\s*[-xX*:]?\s*(\d+(?:\.\d+)?)$/);
  if (trailingNum && trailingNum[1].length >= 2 && !/^(?:AD|C2|700)$/i.test(trailingNum[2])) {
    return {
      qty: Math.max(1, Number(trailingNum[2]) || 1),
      unit: /בלה|באלה|סומסום|טיט/i.test(line)
        ? 'בלה'
        : /מכולה/i.test(line)
          ? 'מכולה'
          : /משטח|בלוק/i.test(line)
            ? 'משטח'
            : 'יחידה',
      cleanText: trailingNum[1].trim(),
    };
  }

  return {
    qty: 1,
    unit: /בלה|באלה|סומסום|טיט/i.test(line)
      ? 'בלה'
      : /מכולה/i.test(line)
        ? 'מכולה'
        : 'יחידה',
    cleanText: line,
  };
}

function matchAgainstDictionaryAndCatalog(
  cleanLine: string,
  catalog: CatalogProductEntry[],
  contact?: WhatsappContactMemory | null,
): {
  matched: boolean;
  sku: string;
  name: string;
  unit?: string;
  source: OrderVerifiedItem['source'];
  depositNote?: string;
} {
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
    if (nameNorm && (norm === nameNorm || nameNorm.includes(norm) || norm.includes(nameNorm))) score += 80;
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

  if (bestCatalog && bestCatalog.score >= 42) {
    return {
      matched: true,
      sku: bestCatalog.item.sku || 'CAT-ITEM',
      name: bestCatalog.item.name,
      unit: bestCatalog.item.packaging?.includes('שק') ? 'שק' : undefined,
      source: 'catalog',
      depositNote: /בלה|משטח/i.test(`${bestCatalog.item.name} ${bestCatalog.item.packaging || ''}`)
        ? 'לבדיקת פיקדון בקומקס'
        : undefined,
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
        depositNote: entry.depositNote,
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
        depositNote: entry.depositNote,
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
  if (/בלות|בלה|באלה|ביג בג/.test(norm)) {
    hints.push('בדיקת פיקדון בלות פתוחות בקומקס');
  }
  if (/משטח|משטחים|פלטה|פלטות/.test(norm)) {
    hints.push('בדיקת יתרת משטחים / פיקדונות בקומקס');
  }
  if (/מכולה|מכולות/.test(norm)) {
    hints.push('בדיקת סבב מכולות / החזרה באתר');
  }
  for (const item of verifiedItems) {
    if (item.depositNote && !hints.includes(item.depositNote)) {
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
} {
  const lines = splitCandidateOrderLines(rawText);
  const verifiedItems: OrderVerifiedItem[] = [];
  const unrecognizedItems: OrderUnrecognizedItem[] = [];

  lines.forEach((line, idx) => {
    // Strip contextual lead-in phrases like "דודי שטיכמוס -" if the rest has actual item
    const parts = line.includes('—') ? line.split('—').map((s) => s.trim()).filter(Boolean) : [line];
    const targetLine = parts.length > 1 && parts[parts.length - 1].length >= 3 ? parts[parts.length - 1] : line;

    const {qty, unit, cleanText} = extractQuantityAndUnit(targetLine);
    const match = matchAgainstDictionaryAndCatalog(cleanText, catalog, contact);

    if (match.matched) {
      verifiedItems.push({
        id: `vi_${Date.now().toString(36)}_${idx}`,
        sku: match.sku,
        name: match.name,
        quantity: qty,
        unit: match.unit || unit,
        rawText: line,
        source: match.source,
        depositNote: match.depositNote,
      });
    } else {
      // Strictly isolate every unrecognized item on its own line with original rawText + requested qty
      unrecognizedItems.push({
        id: `ui_${Date.now().toString(36)}_${idx}`,
        rawText: line,
        requestedQty: qty,
        requestedUnit: unit,
        status: 'unrecognized',
        statusLabel: 'לא מזוהה / לבדיקה',
        assignedSku: '',
        assignedName: '',
      });
    }
  });

  const openDepositsSummary = extractDepositsSummary(rawText, verifiedItems);
  return {
    verifiedItems: verifiedItems.slice(0, 50),
    unrecognizedItems: unrecognizedItems.slice(0, 50),
    openDepositsSummary,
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
  notes?: string;
}): OrderMonitorDoc {
  const nowMs = Date.now();
  const normalizedPhone =
    normalizePhoneKey(params.rawPhone || params.contact?.phoneKey || '') || `manual_${nowMs}`;
  const contactName =
    params.contact?.identity.displayName ||
    params.fallbackName?.trim() ||
    formatDisplayPhone(normalizedPhone) ||
    'לקוח חדש';

  const exc = detectOrderLogisticsException(params.rawRequestText, contactName);
  const parsed = parseAndCrossReferenceOrderLines(
    params.rawRequestText,
    params.catalog,
    params.contact,
  );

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

  return {
    id: `om_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ownerId: params.uid,
    contactPhoneKey: normalizedPhone,
    rawPhone: params.rawPhone.trim() || formatDisplayPhone(normalizedPhone),
    customerNo: params.contact?.business_context.customerNo || '',
    contactName,
    exceptionType,
    exceptionReason,
    status,
    comaxOrderNumber: '',
    rawRequestText: params.rawRequestText.trim().slice(0, 3000),
    verifiedItems: parsed.verifiedItems,
    unrecognizedItems: parsed.unrecognizedItems,
    openDepositsSummary: parsed.openDepositsSummary,
    targetSite:
      params.targetSite?.trim() || params.contact?.business_context.sites?.[0] || '',
    unloadingType:
      params.unloadingType?.trim() || params.contact?.business_context.defaultUnloading || '',
    requestedTime: params.requestedTime?.trim() || '',
    localTimeIL: formatIsraelClock(nowMs),
    approvedAtIL: '',
    comaxRecordedAtIL: '',
    inHistory: false,
    inquiryOpened: exc.isException || parsed.unrecognizedItems.length > 0,
    sourceChannel: params.sourceChannel || 'manual',
    notes: (params.notes || '').trim(),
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
          (v, idx) => `  ${idx + 1}. [${v.sku || 'מאומת'}] ${v.name} — ${v.quantity} ${v.unit}`,
        )
      : ['  • אין עדיין שורות מק״ט מאומתות'];

  const unrecognizedLines =
    monitor.unrecognizedItems.length > 0
      ? [
          '',
          '⚠️ *פריטים לא מזוהים / לבדיקה (שורות מופרדות):*',
          ...monitor.unrecognizedItems.map(
            (u, idx) =>
              `  ${idx + 1}. "${u.rawText}" | כמות: ${u.requestedQty} ${u.requestedUnit} | סטטוס: ${u.statusLabel}${u.assignedSku ? ` -> שויך: ${u.assignedSku}` : ''}`,
          ),
        ]
      : [];

  return [
    `🚨 *ניטור הזמנה — ${getOrderMonitorStatusLabel(monitor.status)}*`,
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    `• 👤 *לקוח:* ${monitor.contactName}${monitor.customerNo ? ` (לקוח #${monitor.customerNo})` : ''}`,
    `• 📱 *נייד מנורמל:* ${formatDisplayPhone(monitor.contactPhoneKey)} (${monitor.contactPhoneKey})`,
    `• 🕒 *שעון ישראל:* ${monitor.localTimeIL || formatIsraelClock(monitor.createdAtMs)}`,
    monitor.targetSite ? `• 📍 *אתר יעד:* ${monitor.targetSite}` : '',
    monitor.unloadingType ? `• 🏗️ *פריקה:* ${monitor.unloadingType}` : '',
    monitor.exceptionReason ? `• ⛔ *חריג / הנחיה:* ${monitor.exceptionReason}` : '',
    monitor.openDepositsSummary ? `• 🪵 *פיקדונות בקומקס:* ${monitor.openDepositsSummary}` : '',
    '',
    '📦 *שורות מאומתות מול מאגר ומילון:*',
    ...verifiedLines,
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
