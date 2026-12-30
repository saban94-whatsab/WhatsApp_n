import type {
  GroupIntakeProcessingStatus,
  GroupIntakeType,
  NormalizedOrderLine,
  SenderIdentityEntry,
  SenderIdentityResolution,
  SenderRole,
} from '../types/index.ts';

/**
 * Config-driven sender identity map (default entries).
 * Can be extended/overridden via config parameter or SENDER_IDENTITIES_JSON env var
 * without changing business logic.
 */
export const DEFAULT_SENDER_IDENTITIES: SenderIdentityEntry[] = [
  {
    role: 'owner',
    displayName: 'ראמי מסארווה',
    phones: ['972508861080', '0508861080', '972508860896', '0508860896'],
    lids: [
      'lid_4677221065936548',
      '4677221065936548',
      '46772210659365',
      '140901368230048',
    ],
    names: ['ראמי מסארווה', 'ראמי', 'רמי מסארווה', 'רמי', 'rami masarwa', 'rami'],
  },
  {
    role: 'management',
    displayName: 'הראל אידלסון',
    phones: ['972505227724', '0505227724'],
    lids: [],
    names: ['הראל אידלסון', 'הראל'],
  },
  {
    role: 'management',
    displayName: 'ורד אידלסון',
    phones: [],
    lids: [],
    names: ['ורד אידלסון', 'ורד'],
  },
  {
    role: 'driver',
    displayName: 'חכמת',
    phones: [],
    lids: [],
    names: ['חכמת'],
  },
  {
    role: 'driver',
    displayName: 'עלי אבו עיאדה',
    phones: [],
    lids: [],
    names: ['עלי אבו עיאדה', 'עלי אבו-עיאדה'],
    maskedPhone: '•••8684',
  },
  {
    role: 'customer',
    displayName: 'דניאל (קניין זבולון עדירן)',
    phones: [],
    lids: [],
    names: ['דניאל', 'דניאל זבולון', 'דניאל עדירן', 'דניאל (קניין זבולון עדירן)'],
    maskedPhone: '•••6948',
    matchBySuffixOnly: true,
  },
  {
    role: 'staff',
    displayName: 'נתנאל (קניין רכש ומחסן 90)',
    phones: [],
    lids: [],
    names: ['נתנאל', 'נתנאל רכש', 'נתנאל מחסן 90'],
    maskedPhone: '•••3933',
    matchBySuffixOnly: true,
  },
  {
    role: 'staff',
    displayName: 'יואב (סידור)',
    phones: [],
    lids: [],
    names: ['יואב', 'יואב סידור'],
    maskedPhone: '•••6203',
    matchBySuffixOnly: true,
  },
  {
    role: 'staff',
    displayName: 'גליה (פקידת החרש)',
    phones: [],
    lids: [],
    names: ['גליה', 'גליה החרש'],
    maskedPhone: '•••9926',
    matchBySuffixOnly: true,
  },
  {
    role: 'staff',
    displayName: 'תמיר מעודד (מחסן התלמיד)',
    phones: [],
    lids: [],
    names: ['תמיר מעודד', 'תמיר', 'תמיר מחסן התלמיד'],
  },
  {
    role: 'staff',
    displayName: 'איציק זהבי (מנהל החרש)',
    phones: [],
    lids: [],
    names: ['איציק זהבי', 'איציק', 'איציק מנהל החרש'],
  },
  {
    role: 'staff',
    displayName: 'אורן (מחסן החרש)',
    phones: [],
    lids: [],
    names: ['אורן', 'אורן מחסן החרש'],
  },
  {
    role: 'driver',
    displayName: 'שאול',
    phones: [],
    lids: [],
    names: ['שאול'],
  },
  {
    role: 'personal_family',
    displayName: 'Julie',
    phones: ['972508898001', '0508898001'],
    lids: ['lid_174921535742203', '174921535742203'],
    names: ['ג\'ולי', 'ג׳ולי', 'julie'],
  },
  {
    role: 'personal_family',
    displayName: 'נסרין (אחות)',
    phones: [],
    lids: [],
    names: ['נסרין', 'אחות', 'אחותי'],
  },
  {
    role: 'personal_family',
    displayName: 'ניל',
    phones: [],
    lids: [],
    names: ['ניל'],
  },
  {
    role: 'personal_family',
    displayName: 'אדל',
    phones: [],
    lids: [],
    names: ['אדל'],
  },
];

const INTERNAL_ROLES = new Set<SenderRole>(['owner', 'management', 'driver', 'staff']);
const PERSONAL_FAMILY_ROLES = new Set<SenderRole>(['personal_family']);

export function isInternalSenderRole(role?: SenderRole | string): boolean {
  return INTERNAL_ROLES.has(String(role || '').toLowerCase() as SenderRole);
}

export function isPersonalFamilySenderRole(role?: SenderRole | string): boolean {
  return PERSONAL_FAMILY_ROLES.has(String(role || '').toLowerCase() as SenderRole);
}

export function loadSenderIdentities(overrides?: SenderIdentityEntry[]): SenderIdentityEntry[] {
  const result: SenderIdentityEntry[] = DEFAULT_SENDER_IDENTITIES.map((e) => ({
    ...e,
    phones: e.phones ? [...e.phones] : [],
    lids: e.lids ? [...e.lids] : [],
    names: e.names ? [...e.names] : [],
    groupIds: e.groupIds ? [...e.groupIds] : [],
  }));

  for (const envKey of ['SENDER_IDENTITIES_JSON', 'PERSONAL_IDENTITIES_JSON']) {
    const envRaw = String(process.env[envKey] || '').trim();
    if (!envRaw) continue;
    try {
      const parsed = JSON.parse(envRaw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object' && typeof item.role === 'string' && typeof item.displayName === 'string') {
            const roleStr = item.role.trim().toLowerCase();
            if (isInternalSenderRole(roleStr) || isPersonalFamilySenderRole(roleStr) || roleStr === 'customer') {
              result.push({
                role: roleStr as Exclude<SenderRole, 'new_contact' | 'unknown_private'>,
                displayName: item.displayName.trim(),
                phones: Array.isArray(item.phones) ? item.phones.map(String) : [],
                lids: Array.isArray(item.lids) ? item.lids.map(String) : [],
                names: Array.isArray(item.names) ? item.names.map(String) : [],
                groupIds: Array.isArray(item.groupIds) ? item.groupIds.map(String) : [],
                maskedPhone: typeof item.maskedPhone === 'string' ? item.maskedPhone : undefined,
                matchBySuffixOnly: Boolean(item.matchBySuffixOnly),
              });
            }
          }
        }
      }
    } catch {
      // Ignore malformed optional env override and keep default config intact.
    }
  }

  if (Array.isArray(overrides)) {
    for (const item of overrides) {
      if (item && (isInternalSenderRole(item.role) || isPersonalFamilySenderRole(item.role) || item.role === 'customer')) {
        result.push(item);
      }
    }
  }

  return result;
}

function digitsOnly(value: string): string {
  return String(value || '').replace(/\D/g, '');
}

function normalizePhoneToken(value: string): string {
  const s = String(value || '').trim().toLowerCase();
  if (!s || s.includes('@g.us') || s.includes('@lid') || s.startsWith('lid_')) return '';
  const d = digitsOnly(s.split('@')[0]);
  if (!d) return '';
  if (d.startsWith('0') && d.length === 10) return `972${d.slice(1)}`;
  if (d.startsWith('9720') && d.length === 13) return `972${d.slice(4)}`;
  return d;
}

function normalizeLidToken(value: string): string {
  const s = String(value || '').trim().toLowerCase();
  if (!s || s.includes('@g.us')) return '';
  const stripped = s.replace(/^lid_/, '').replace(/@lid$/i, '').replace(/@c\.us$/i, '');
  return digitsOnly(stripped);
}

function normalizeDisplayName(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/["'׳״\-_.,!?()\[\]{}]/g, ' ')
    .replace(/\s+/g, ' ');
}

export function maskSenderPhone(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s || s.includes('@g.us') || s.includes('@lid') || s.toLowerCase().startsWith('lid_')) return '';
  const d = digitsOnly(s.split('@')[0]);
  if (d.length < 4) return '';
  return `•••${d.slice(-4)}`;
}

export function resolveSenderIdentity(input: {
  authorRaw?: string;
  senderPhone?: string;
  senderName?: string;
  groupId?: string;
  isMatchedCustomer?: boolean;
  configIdentities?: SenderIdentityEntry[];
}): SenderIdentityResolution {
  const entries = loadSenderIdentities(input.configIdentities);
  const groupId = String(input.groupId || '').trim();
  const candidatesRaw = [input.authorRaw, input.senderPhone].map((x) => String(x || '').trim()).filter(Boolean);

  const lidTokens = new Set<string>();
  const phoneTokens = new Set<string>();
  for (const raw of candidatesRaw) {
    const lid = normalizeLidToken(raw);
    if (lid) lidTokens.add(lid);
    const phone = normalizePhoneToken(raw);
    if (phone) phoneTokens.add(phone);
  }
  const normName = normalizeDisplayName(input.senderName || '');
  const maskedPhone = maskSenderPhone(input.senderPhone || input.authorRaw);

  const groupAllowed = (entry: SenderIdentityEntry): boolean => {
    if (!entry.groupIds || entry.groupIds.length === 0) return true;
    return Boolean(groupId && entry.groupIds.includes(groupId));
  };

  // Priority 1: LID exact match
  for (const entry of entries) {
    if (!groupAllowed(entry)) continue;
    for (const cfgLid of entry.lids || []) {
      const tok = normalizeLidToken(cfgLid);
      if (tok && lidTokens.has(tok)) {
        return {
          role: entry.role,
          displayName: entry.displayName,
          matchedBy: 'lid',
          maskedPhone: entry.maskedPhone || maskedPhone,
          isInternal: isInternalSenderRole(entry.role),
        };
      }
    }
  }

  // Priority 2: Phone exact match (canonical IL / digits)
  for (const entry of entries) {
    if (!groupAllowed(entry)) continue;
    for (const cfgPhone of entry.phones || []) {
      const tok = normalizePhoneToken(cfgPhone);
      if (tok && phoneTokens.has(tok)) {
        return {
          role: entry.role,
          displayName: entry.displayName,
          matchedBy: 'phone',
          maskedPhone: entry.maskedPhone || maskedPhone,
          isInternal: isInternalSenderRole(entry.role),
        };
      }
    }
    // Unique 4-digit suffix match for explicitly trained identities (requires full phone >= 9 digits).
    // Checked BEFORE name fallback so e.g. Daniel •••6948 is never misclassified as Oren.
    if (entry.maskedPhone) {
      const suffix = digitsOnly(entry.maskedPhone);
      const firstName = normalizeDisplayName(entry.displayName.split(' ')[0] || '');
      const hasFullSuffixMatch =
        suffix.length === 4 && Array.from(phoneTokens).some((p) => p.length >= 9 && p.endsWith(suffix));
      if (hasFullSuffixMatch && (entry.matchBySuffixOnly || (firstName && normName && normName.includes(firstName)))) {
        return {
          role: entry.role,
          displayName: entry.displayName,
          matchedBy: 'phone',
          maskedPhone: entry.maskedPhone,
          isInternal: isInternalSenderRole(entry.role),
        };
      }
    }
  }

  // Priority 3: Configured display name match
  if (normName && normName !== 'שולח קבוצה') {
    for (const entry of entries) {
      if (!groupAllowed(entry)) continue;
      for (const cfgName of entry.names || []) {
        const nCfg = normalizeDisplayName(cfgName);
        if (!nCfg) continue;
        if (normName === nCfg) {
          return {
            role: entry.role,
            displayName: entry.displayName,
            matchedBy: 'name',
            maskedPhone: entry.maskedPhone || maskedPhone,
            isInternal: isInternalSenderRole(entry.role),
          };
        }
      }
    }
  }

  if (input.isMatchedCustomer) {
    return {
      role: 'customer',
      displayName: String(input.senderName || 'לקוח מזוהה').trim(),
      matchedBy: 'customer_registry',
      maskedPhone: '',
      isInternal: false,
    };
  }

  const isPrivateDirectChannel = !groupId;
  if (isPrivateDirectChannel) {
    return {
      role: 'unknown_private',
      displayName: String(input.senderName || 'פונה פרטי').trim(),
      matchedBy: 'default_new_contact',
      maskedPhone,
      isInternal: false,
    };
  }

  return {
    role: 'new_contact',
    displayName: String(input.senderName || 'איש קשר חדש').trim(),
    matchedBy: 'default_new_contact',
    maskedPhone,
    isInternal: false,
  };
}

/**
 * Staff messages are internal operational messages UNLESS they explicitly contain
 * an order on behalf of a customer.
 */
export function staffMessageContainsCustomerOrder(input: {
  text: string;
  hasProductItems: boolean;
  hasExplicitCustomerHint: boolean;
}): boolean {
  const text = String(input.text || '').trim();
  if (!text || !input.hasProductItems) return false;
  if (input.hasExplicitCustomerHint) return true;
  return /(?:עבור\s+לקוח|בשם\s+לקוח|הזמנה\s+(?:ל|עבור)|שלח\s+ל|ספק\s+ל|לקוח\s*[:\-]|חברה\s*[:\-])/i.test(text);
}

export function formatIsraelShortTime(ts?: string | number | Date): string {
  const date = ts instanceof Date ? ts : ts ? new Date(ts) : new Date();
  if (Number.isNaN(date.getTime())) return '00:00';
  try {
    return new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

export function shortenGroupName(groupName?: string): string {
  const raw = String(groupName || '').replace(/@g\.us/gi, '').trim();
  if (!raw) return 'פנייה ישירה';
  if (/הזמנות\s+לקוחות/.test(raw)) return 'קבוצת לקוחות';
  if (/תעודות\s+משלוח|צילום\s+תעודות/.test(raw)) return 'קבוצת תעודות';
  if (/סידור\s+משלוחים|סידור\s+סבן/.test(raw)) return 'קבוצת סידור';
  if (raw.length > 24) return raw.slice(0, 23).trim() + '…';
  return raw;
}

function sanitizeCardSegment(value: string): string {
  return String(value || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\b\S+@g\.us\b/gi, '')
    .replace(/\b\S+@lid\b/gi, '')
    .replace(/\blid_\d+\b/gi, '')
    .replace(/\b(?:972|0)5\d[\d\-]{6,9}\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ShortAlertCardInput {
  status: 'ok' | 'pending' | 'exception' | GroupIntakeProcessingStatus | string;
  intakeType?: GroupIntakeType | 'new_contact';
  senderRole?: SenderRole;
  senderName?: string;
  companyName?: string;
  groupName?: string;
  timestamp?: string | number | Date;
  lines?: Array<Partial<NormalizedOrderLine> & { name?: string; rawText?: string; requestedQty?: number | string; requestedUnit?: string }>;
  unrecognizedItems?: Array<string | { rawText?: string; requestedQty?: number | string; requestedUnit?: string }>;
  rawText?: string;
  address?: string;
  missingItems?: string[];
  decisionHint?: string;
  maskedPhone?: string;
  forwardedByStaff?: boolean;
  isNewContact?: boolean;
  newContactReason?: string;
}

/**
 * Builds the compact alert card (STRICTLY max 3 lines):
 * Line 1: icon + type + sender + short group + HH:MM (Asia/Jerusalem)
 * Line 2: single-line summary of request (+ SKU only if verified, + address if any)
 * Line 3 (optional, omitted completely if nothing missing): missing details / decision needed
 */
export function buildShortAlertCard(input: ShortAlertCardInput): string {
  const st = String(input.status || '').toUpperCase();
  const isException =
    input.intakeType === 'exception' ||
    st === 'EXCEPTION' ||
    st === 'ERROR' ||
    st === 'FAILED';
  const isOk =
    !isException &&
    !input.isNewContact &&
    (st === 'OK' || st === 'VERIFIED' || st === 'READY_FOR_RAMI' || st === 'COMAX_RECORDED');

  const icon = isException ? '🔴' : isOk ? '🟢' : '🟠';

  let typeLabel = 'פנייה חדשה';
  if (isException) {
    typeLabel = 'חריג קליטה';
  } else if (input.isNewContact || input.intakeType === 'new_contact' || input.senderRole === 'new_contact') {
    typeLabel = 'איש קשר חדש';
  } else if (input.forwardedByStaff) {
    typeLabel = 'הועבר על ידי צוות';
  } else if (input.intakeType === 'order') {
    typeLabel = 'הזמנה חדשה';
  } else if (input.intakeType === 'delivery_share') {
    typeLabel = 'אירוע נהג';
  }

  const rawSender = input.senderName || input.companyName || (input.isNewContact ? 'שולח לא מוכר' : 'ללא שם');
  const senderClean = sanitizeCardSegment(rawSender) || 'ללא שם';
  const maskedPart =
    (input.isNewContact || input.senderRole === 'new_contact') && input.maskedPhone
      ? ` (${sanitizeCardSegment(input.maskedPhone)})`
      : '';
  const groupShort = shortenGroupName(input.groupName);
  const timeShort = formatIsraelShortTime(input.timestamp);

  const line1 = `${icon} ${typeLabel} · ${senderClean}${maskedPart} · ${groupShort} · ${timeShort}`;

  // Line 2: one concise line of what was requested
  const itemParts: string[] = [];
  for (const line of input.lines || []) {
    const qty = line.qty ?? line.quantity ?? line.requestedQty;
    const unit = sanitizeCardSegment(String(line.unit || line.requestedUnit || ''));
    const sku = sanitizeCardSegment(String(line.sku || ''));
    const isVerified = Boolean(sku && sku !== 'GEN' && line.status !== 'MANUAL_REVIEW' && line.matched !== false);
    const desc = sanitizeCardSegment(String(line.normalized_desc || line.productName || line.name || line.raw_match || line.rawText || ''));
    if (!desc) continue;
    const qtyPrefix = qty !== null && qty !== undefined && String(qty) !== '' ? `${qty} ` : '';
    const unitPart = unit && !desc.includes(unit) ? `${unit} ` : '';
    if (isVerified) {
      itemParts.push(`${qtyPrefix}${unitPart}${desc} [${sku}]`.replace(/\s+/g, ' ').trim());
    } else {
      itemParts.push(`${qtyPrefix}${desc} (לא מזוהה)`.replace(/\s+/g, ' ').trim());
    }
  }
  if (itemParts.length === 0 && Array.isArray(input.unrecognizedItems) && input.unrecognizedItems.length > 0) {
    for (const u of input.unrecognizedItems) {
      const text = typeof u === 'string' ? u : `${u.requestedQty ?? ''} ${u.rawText || ''}`.trim();
      const cleaned = sanitizeCardSegment(text);
      if (cleaned) itemParts.push(`${cleaned} (לא מזוהה)`);
    }
  }

  const addressClean = sanitizeCardSegment(input.address || '');
  let summaryBody = itemParts.join(', ');
  if (!summaryBody) {
    summaryBody = sanitizeCardSegment(input.rawText || '');
  }
  if (summaryBody.length > 90) {
    summaryBody = summaryBody.slice(0, 89).trim() + '…';
  }
  if (!summaryBody) {
    summaryBody = 'תוכן להשלמה ידנית';
  }
  const line2 = [summaryBody, addressClean].filter(Boolean).join(' · ');

  // Line 3: ONLY missing details or decision required (omit line 3 completely if empty!)
  const missingClean = Array.from(
    new Set(
      (input.missingItems || [])
        .map((m) => sanitizeCardSegment(m))
        .filter(Boolean)
        .map((m) => m.replace(/^חסר(?:ה)?\s*[:\-]?\s*/, '').trim())
        .filter(Boolean),
    ),
  );
  const decisionClean = sanitizeCardSegment(input.decisionHint || '');
  const reasonClean =
    (input.isNewContact || input.senderRole === 'new_contact') && input.newContactReason
      ? sanitizeCardSegment(input.newContactReason)
      : '';

  const thirdSegments: string[] = [];
  if (missingClean.length > 0) {
    thirdSegments.push(`חסר: ${missingClean.slice(0, 4).join(', ')}`);
  }
  if (reasonClean && !missingClean.some((m) => m.includes(reasonClean))) {
    thirdSegments.push(`סיבה: ${reasonClean}`);
  }
  if (decisionClean) {
    thirdSegments.push(decisionClean);
  }

  if (thirdSegments.length === 0) {
    return [line1, line2].join('\n');
  }

  const line3 = thirdSegments.join(' · ').slice(0, 140);
  return [line1, line2, line3].join('\n');
}
