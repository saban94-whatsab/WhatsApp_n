import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  JULIE_ALL_IDENTIFIERS,
  JULIE_CANONICAL_PHONE,
  JULIE_LID_DIGITS,
  isJulieRawIdentifier,
} from '../data/julieContactProfile';
import {OperationType, db, handleFirestoreError} from '../firebase';
import {sanitizeFirestorePayload} from './firestoreSanitizer';
import {toDirectMediaUrl} from '../data/noaServerDefaults';
import {NoaMediaItem, NoaMenuConfig, NoaRoutingConfig, NoaTaskItem} from '../types/noaServer';
import {
  BridgeChatMessage,
  BridgeChatSummary,
  BridgeLiveSnapshot,
  CalendarEventDoc,
  CalendarEventStatus,
  ContactMemoryTurn,
  ContextScope,
  GroupIntakeRuntimeSnapshot,
  InquiryCategory,
  InquiryStatus,
  NoaInquiryDoc,
  OrderExceptionType,
  OrderMonitorDoc,
  OrderMonitorStatus,
  OrderUnrecognizedItem,
  OrderVerifiedItem,
  WhatsappContactMemory,
} from '../types/noaWorkspace';

export const RAMI_CALENDAR_EMAIL = 'rami.msarwa1@gmail.com';
const HAREL_FALLBACK_SUFFIX = '505227724';
const LOCKED_BLOCKED_EXACT_IDS = ['261572232536250'] as const;

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

export function sanitizeContactAvatarUrl(raw?: unknown): string {
  let cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  if (/^(drive\.google\.com|www\.)/i.test(cleaned)) {
    cleaned = `https://${cleaned}`;
  }
  cleaned = toDirectMediaUrl(cleaned);
  if (/^https:\/\//i.test(cleaned)) {
    cleaned = `https://${cleaned.slice(8)}`;
  } else if (/^http:\/\//i.test(cleaned)) {
    cleaned = `http://${cleaned.slice(7)}`;
  } else if (!cleaned.startsWith('/')) {
    return '';
  }
  if (/^\s*(javascript|data|vbscript):/i.test(cleaned)) return '';
  if (cleaned.length > 1024) return '';
  return cleaned;
}

export function isValidAvatarUrlInput(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return true;
  if (trimmed.length > 1024) return false;
  return Boolean(sanitizeContactAvatarUrl(trimmed));
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  return 0;
}

const KNOWN_CANONICAL_ALIAS_DIGITS: Record<string, string> = {
  [JULIE_LID_DIGITS]: JULIE_CANONICAL_PHONE,
  '508898001': JULIE_CANONICAL_PHONE,
  '0508898001': JULIE_CANONICAL_PHONE,
  [JULIE_CANONICAL_PHONE]: JULIE_CANONICAL_PHONE,
};

export function normalizePhoneKey(raw: string): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (value.includes('@g.us')) return '';
  if (value.startsWith('grp_')) {
    const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, '_');
    return cleaned.slice(0, 64);
  }
  if (value.startsWith('lid_') || value.includes('@lid')) {
    const cleaned = value.replace(/@lid$/i, '').replace(/^lid_/i, '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleaned) return '';
    const digitsOnly = cleaned.replace(/[^\d]/g, '');
    if (digitsOnly && KNOWN_CANONICAL_ALIAS_DIGITS[digitsOnly]) {
      return KNOWN_CANONICAL_ALIAS_DIGITS[digitsOnly];
    }
    return `lid_${cleaned.slice(0, 96)}`;
  }
  let digits = value.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (KNOWN_CANONICAL_ALIAS_DIGITS[digits]) {
    return KNOWN_CANONICAL_ALIAS_DIGITS[digits];
  }
  if (digits.startsWith('9720')) digits = `972${digits.slice(4)}`;
  else if (digits.length === 10 && digits.startsWith('05')) digits = `972${digits.slice(1)}`;
  else if (digits.length === 9 && digits.startsWith('5')) digits = `972${digits}`;
  else if (digits.startsWith('0') && digits.length >= 9) digits = `972${digits.slice(1)}`;
  return digits.slice(0, 24);
}

export function formatDisplayPhone(phoneKeyOrRaw: string): string {
  const raw = String(phoneKeyOrRaw || '').trim();
  if (!raw) return '';
  if (raw.startsWith('grp_') || raw.includes('@g.us')) return 'קבוצת וואטסאפ';
  if (raw.toLowerCase().endsWith('@lid')) return raw;
  if (raw.toLowerCase().startsWith('lid_')) return `${raw.slice(4)}@lid`;
  const digits = normalizePhoneKey(raw);
  if (digits.startsWith('972') && digits.length === 12) {
    return `0${digits.slice(3, 5)}-${digits.slice(5, 8)}-${digits.slice(8)}`;
  }
  return digits ? `+${digits}` : raw;
}

export function toWhatsAppChatJid(keyOrJid: string): string {
  const raw = String(keyOrJid || '').trim();
  if (!raw || raw.startsWith('grp_')) return '';
  if (raw.includes('@g.us') || raw.toLowerCase().endsWith('@lid') || raw.toLowerCase().endsWith('@c.us')) {
    return raw;
  }
  if (raw.toLowerCase().startsWith('lid_')) {
    const cleaned = raw.slice(4).replace(/[^a-zA-Z0-9_-]/g, '');
    return cleaned ? `${cleaned}@lid` : '';
  }
  const pk = normalizePhoneKey(raw);
  if (!pk || pk.startsWith('grp_')) return '';
  if (pk.startsWith('lid_')) return `${pk.slice(4)}@lid`;
  return `${pk}@c.us`;
}

export function collectChatIdentifierKeys(inputs: Array<string | undefined | null>): string[] {
  const out = new Set<string>();
  for (const item of inputs) {
    const raw = String(item || '').trim();
    if (!raw) continue;
    out.add(raw);
    const norm = normalizePhoneKey(raw);
    if (norm) out.add(norm);
    const jid = toWhatsAppChatJid(raw);
    if (jid) out.add(jid);
    if (raw.toLowerCase().endsWith('@lid')) {
      const stripped = raw.replace(/@lid$/i, '').trim();
      if (stripped) {
        out.add(stripped);
        out.add(`lid_${stripped}`);
      }
    } else if (raw.toLowerCase().startsWith('lid_')) {
      const stripped = raw.slice(4).trim();
      if (stripped) {
        out.add(stripped);
        out.add(`${stripped}@lid`);
      }
    }
  }
  return Array.from(out).filter(Boolean);
}

export function isGroupIdentifier(raw: string): boolean {
  return String(raw || '').includes('@g.us');
}

export function isHarelContactKey(
  raw: string,
  routingConfig?: NoaRoutingConfig,
): boolean {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('grp_') || isGroupIdentifier(s)) return false;
  const rawDigits = s.replace(/[^\d]/g, '');
  if (!rawDigits) return false;
  if (LOCKED_BLOCKED_EXACT_IDS.some((id) => rawDigits === id)) return true;
  const digits = normalizePhoneKey(raw);
  const effectiveDigits = digits && !digits.startsWith('lid_') ? digits : rawDigits;
  if (effectiveDigits.endsWith(HAREL_FALLBACK_SUFFIX)) return true;
  const harelList = routingConfig?.harelPhones || [];
  return harelList.some((h) => {
    const cleanRaw = String(h || '').replace(/[^\d]/g, '');
    if (!cleanRaw) return false;
    if (rawDigits === cleanRaw || effectiveDigits === cleanRaw) return true;
    const cleanNorm = normalizePhoneKey(h);
    return (
      cleanNorm &&
      !cleanNorm.startsWith('lid_') &&
      cleanNorm.length >= 9 &&
      cleanNorm.length <= 13 &&
      effectiveDigits.endsWith(cleanNorm.slice(-9))
    );
  });
}

const JULIE_FAMILY_SUFFIX = '508898001';

export function isJulieContactKey(
  contact: Partial<WhatsappContactMemory> | null | undefined,
  phoneKey: string,
): boolean {
  const candidates = [
    phoneKey,
    contact?.phoneKey,
    ...(contact?.rawIdentifiers || []),
    ...(contact?.identity?.rawIdentifiers || []),
  ];
  if (candidates.some((c) => isJulieRawIdentifier(String(c || '')))) {
    return true;
  }
  const digits = normalizePhoneKey(phoneKey || contact?.phoneKey || '');
  if (digits && !digits.startsWith('lid_') && digits.endsWith(JULIE_FAMILY_SUFFIX)) {
    return true;
  }
  const name = String(contact?.identity?.displayName || '').toLowerCase();
  const isFamilyOrPersonal =
    contact?.identity?.role === 'family' ||
    String(contact?.identity?.tier || '').toUpperCase() === 'FAMILY_CORE';
  return Boolean(isFamilyOrPersonal && /ג[׳']?ולי|julie/.test(name));
}

export function mergeWhatsappContactMemory(
  base: WhatsappContactMemory,
  incoming: WhatsappContactMemory,
): WhatsappContactMemory {
  const isJulie =
    isJulieContactKey(base, base.phoneKey) || isJulieContactKey(incoming, incoming.phoneKey);
  const canonicalKey = isJulie
    ? JULIE_CANONICAL_PHONE
    : !base.phoneKey.startsWith('lid_')
      ? normalizePhoneKey(base.phoneKey) || base.phoneKey
      : normalizePhoneKey(incoming.phoneKey) || incoming.phoneKey || base.phoneKey;

  const baseNewer = (base.updatedAtMs || 0) >= (incoming.updatedAtMs || 0);
  const newer = baseNewer ? base : incoming;
  const older = baseNewer ? incoming : base;

  const mergedRawIds = Array.from(
    new Set([
      ...(isJulie ? JULIE_ALL_IDENTIFIERS : []),
      ...(older.rawIdentifiers || []),
      ...(newer.rawIdentifiers || []),
      ...(older.identity?.rawIdentifiers || []),
      ...(newer.identity?.rawIdentifiers || []),
      base.phoneKey,
      incoming.phoneKey,
      canonicalKey,
    ].filter(Boolean)),
  ).slice(0, 25);

  const seenTurns = new Set<string>();
  const mergedTurns: ContactMemoryTurn[] = [];
  for (const turn of [...(older.recent_turns || []), ...(newer.recent_turns || [])]) {
    const txt = String(turn?.text || '').trim();
    if (!txt) continue;
    const key = `${turn.role}::${String(turn.timestamp || '').slice(0, 19)}::${txt.slice(0, 80)}`;
    if (!seenTurns.has(key)) {
      seenTurns.add(key);
      mergedTurns.push(turn);
    }
  }
  mergedTurns.sort((a, b) => {
    const ta = a.timestamp ? Date.parse(a.timestamp) || 0 : 0;
    const tb = b.timestamp ? Date.parse(b.timestamp) || 0 : 0;
    return ta - tb;
  });
  const cappedTurns = mergedTurns.slice(-30);

  const isPersonal =
    isJulie ||
    newer.identity.role === 'family' ||
    newer.identity.role === 'friend' ||
    older.identity.role === 'family' ||
    older.identity.role === 'friend' ||
    newer.identity.isMom ||
    older.identity.isMom ||
    newer.identity.isFriend ||
    older.identity.isFriend;

  const mergedRole: WhatsappContactMemory['identity']['role'] = isJulie
    ? 'family'
    : newer.identity.role && newer.identity.role !== 'unknown'
      ? newer.identity.role
      : older.identity.role || 'business';

  const mergedSites = Array.from(
    new Set([
      ...(older.business_context?.sites || []),
      ...(newer.business_context?.sites || []),
    ].filter(Boolean)),
  ).slice(0, 30);

  return {
    phoneKey: canonicalKey,
    ownerId: newer.ownerId || older.ownerId,
    rawIdentifiers: mergedRawIds,
    identity: {
      phoneKey: canonicalKey,
      rawIdentifiers: mergedRawIds,
      displayName: isJulie
        ? 'Julie 🌸 (ג׳ולי)'
        : newer.identity.displayName || older.identity.displayName,
      role: mergedRole,
      tier: isJulie
        ? 'FAMILY_CORE'
        : newer.identity.tier || older.identity.tier || (isPersonal ? 'FAMILY_CORE' : 'BUSINESS'),
      isMom: isJulie ? false : Boolean(newer.identity.isMom || older.identity.isMom),
      isFriend: isJulie ? false : Boolean(newer.identity.isFriend || older.identity.isFriend),
      isHarel: isJulie ? false : Boolean(newer.identity.isHarel || older.identity.isHarel),
      avatarUrl: newer.identity.avatarUrl || older.identity.avatarUrl || '',
    },
    business_context: isPersonal
      ? {
          customerNo: '',
          companyName: '',
          sites: [],
          defaultUnloading: '',
          preferredBranch: '',
          openOrdersSummary: '',
          lastOrderAt: '',
        }
      : {
          customerNo: newer.business_context.customerNo || older.business_context.customerNo || '',
          companyName: newer.business_context.companyName || older.business_context.companyName || '',
          sites: mergedSites,
          defaultUnloading:
            newer.business_context.defaultUnloading || older.business_context.defaultUnloading || '',
          preferredBranch:
            newer.business_context.preferredBranch || older.business_context.preferredBranch || '',
          openOrdersSummary:
            newer.business_context.openOrdersSummary || older.business_context.openOrdersSummary || '',
          lastOrderAt: newer.business_context.lastOrderAt || older.business_context.lastOrderAt || '',
        },
    personal_context: {
      relationshipNotes:
        newer.personal_context.relationshipNotes || older.personal_context.relationshipNotes || '',
      preferences: newer.personal_context.preferences || older.personal_context.preferences || '',
      toneRules: newer.personal_context.toneRules || older.personal_context.toneRules || '',
      lastPersonalNoteAt:
        newer.personal_context.lastPersonalNoteAt || older.personal_context.lastPersonalNoteAt || '',
    },
    conversation_state: {
      stage: isPersonal
        ? 'PERSONAL'
        : newer.conversation_state.stage || older.conversation_state.stage || 'ROOT',
      lastIntent: newer.conversation_state.lastIntent || older.conversation_state.lastIntent || '',
      sharedLocation: isPersonal
        ? null
        : newer.conversation_state.sharedLocation || older.conversation_state.sharedLocation || null,
      lastSeenAt: newer.conversation_state.lastSeenAt || older.conversation_state.lastSeenAt || '',
      messageCount: Math.max(
        newer.conversation_state.messageCount || 0,
        older.conversation_state.messageCount || 0,
        cappedTurns.length,
      ),
      isMuted: Boolean(newer.conversation_state.isMuted ?? older.conversation_state.isMuted),
    },
    recent_turns: cappedTurns,
    updatedAtMs: Math.max(base.updatedAtMs || 0, incoming.updatedAtMs || 0),
    source: newer.source === 'firestore' || older.source === 'firestore' ? 'firestore' : newer.source,
  };
}

export function mergeContactsByCanonicalKey(
  contacts: WhatsappContactMemory[],
): WhatsappContactMemory[] {
  const byKey = new Map<string, WhatsappContactMemory>();
  for (const contact of contacts) {
    if (!contact?.phoneKey || isGroupIdentifier(contact.phoneKey)) continue;
    const isJulie = isJulieContactKey(contact, contact.phoneKey);
    const key = isJulie
      ? JULIE_CANONICAL_PHONE
      : normalizePhoneKey(contact.phoneKey) || contact.phoneKey;
    const normalizedContact: WhatsappContactMemory =
      key === contact.phoneKey
        ? contact
        : {
            ...contact,
            phoneKey: key,
            rawIdentifiers: Array.from(new Set([...(contact.rawIdentifiers || []), contact.phoneKey, key])),
            identity: {
              ...contact.identity,
              phoneKey: key,
            },
          };
    const existing = byKey.get(key);
    byKey.set(
      key,
      existing ? mergeWhatsappContactMemory(existing, normalizedContact) : normalizedContact,
    );
  }
  return Array.from(byKey.values()).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
}

export function isMursiContactKey(
  contact: Partial<WhatsappContactMemory> | null | undefined,
): boolean {
  const hay = [
    contact?.identity?.displayName || '',
    contact?.personal_context?.relationshipNotes || '',
  ]
    .join(' ')
    .toLowerCase();
  return /מורסי|מרוסי|אבו\s*ודיע|mursi|abu\s*wadia/.test(hay);
}

export function isPersonalContactKey(
  contact: Partial<WhatsappContactMemory> | null | undefined,
  phoneKey: string,
  routingConfig?: NoaRoutingConfig,
): {isPersonal: boolean; isMom: boolean; isFriend: boolean} {
  const digits = normalizePhoneKey(phoneKey);
  const momPhones = routingConfig?.momPhones || [];
  const friendPhones = (routingConfig?.friendsList || []).map((f) => f.phone);

  const matchList = (list: string[]) =>
    Boolean(
      digits &&
        !digits.startsWith('lid_') &&
        list.some((item) => {
          const t = normalizePhoneKey(item);
          return t && (digits === t || (t.length >= 9 && digits.endsWith(t.slice(-9))));
        }),
    );

  const isJulie = isJulieContactKey(contact, phoneKey);
  const isMursi = isMursiContactKey(contact);
  const isMom = !isJulie && Boolean(contact?.identity?.isMom || matchList(momPhones));
  const isFriend = Boolean(contact?.identity?.isFriend || matchList(friendPhones) || isMursi);
  const role = contact?.identity?.role;
  const tier = String(contact?.identity?.tier || '').toUpperCase();
  const isPersonal =
    isMom ||
    isJulie ||
    isFriend ||
    role === 'family' ||
    role === 'friend' ||
    tier === 'FAMILY_CORE' ||
    tier === 'PERSONAL_FRIENDS';

  return {isPersonal, isMom, isFriend};
}

function normalizeContactDoc(
  id: string,
  data: Record<string, unknown>,
  source: 'firestore' | 'bridge',
): WhatsappContactMemory {
  const identityRaw = (data.identity && typeof data.identity === 'object' ? data.identity : {}) as Record<string, unknown>;
  const bizRaw = (data.business_context && typeof data.business_context === 'object' ? data.business_context : {}) as Record<string, unknown>;
  const personalRaw = (data.personal_context && typeof data.personal_context === 'object' ? data.personal_context : {}) as Record<string, unknown>;
  const stateRaw = (data.conversation_state && typeof data.conversation_state === 'object' ? data.conversation_state : {}) as Record<string, unknown>;

  const phoneKey = String(data.phoneKey || identityRaw.phoneKey || id);
  const rawIdentifiers = Array.isArray(data.rawIdentifiers)
    ? data.rawIdentifiers.map((v) => String(v))
    : Array.isArray(identityRaw.rawIdentifiers)
      ? identityRaw.rawIdentifiers.map((v) => String(v))
      : [];

  const recentTurns: ContactMemoryTurn[] = Array.isArray(data.recent_turns)
    ? data.recent_turns
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .map((t) => ({
          role: t.role === 'assistant' ? 'assistant' : 'user',
          text: String(t.text || t.caption || ''),
          caption: typeof t.caption === 'string' && t.caption ? t.caption : undefined,
          imageUrl: typeof t.imageUrl === 'string' && t.imageUrl ? t.imageUrl : undefined,
          mediaUrl: typeof t.mediaUrl === 'string' && t.mediaUrl ? t.mediaUrl : undefined,
          base64: typeof t.base64 === 'string' && t.base64 ? t.base64 : undefined,
          mimeType: typeof t.mimeType === 'string' && t.mimeType ? t.mimeType : undefined,
          attachment:
            t.attachment && typeof t.attachment === 'object'
              ? (t.attachment as ContactMemoryTurn['attachment'])
              : undefined,
          productCard:
            t.productCard && typeof t.productCard === 'object'
              ? (t.productCard as ContactMemoryTurn['productCard'])
              : undefined,
          mediaSummary: typeof t.mediaSummary === 'string' ? t.mediaSummary : '',
          timestamp: String(t.timestamp || ''),
        }))
    : [];

  const sharedLocRaw = stateRaw.sharedLocation && typeof stateRaw.sharedLocation === 'object'
    ? (stateRaw.sharedLocation as Record<string, unknown>)
    : null;

  return {
    phoneKey,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined,
    rawIdentifiers,
    identity: {
      phoneKey,
      rawIdentifiers,
      displayName: String(identityRaw.displayName || ''),
      role: (['business', 'family', 'friend', 'owner', 'blocked', 'unknown'].includes(
        String(identityRaw.role || ''),
      )
        ? String(identityRaw.role)
        : 'unknown') as WhatsappContactMemory['identity']['role'],
      tier: String(identityRaw.tier || ''),
      isMom: Boolean(identityRaw.isMom),
      isFriend: Boolean(identityRaw.isFriend),
      isHarel: Boolean(identityRaw.isHarel),
      avatarUrl: sanitizeContactAvatarUrl(identityRaw.avatarUrl),
    },
    business_context: {
      customerNo: String(bizRaw.customerNo || ''),
      companyName: String(bizRaw.companyName || ''),
      sites: Array.isArray(bizRaw.sites) ? bizRaw.sites.map((s) => String(s)) : [],
      defaultUnloading: String(bizRaw.defaultUnloading || ''),
      preferredBranch: String(bizRaw.preferredBranch || ''),
      openOrdersSummary: String(bizRaw.openOrdersSummary || ''),
      lastOrderAt: String(bizRaw.lastOrderAt || ''),
    },
    personal_context: {
      relationshipNotes: String(personalRaw.relationshipNotes || ''),
      preferences: String(personalRaw.preferences || ''),
      toneRules: String(personalRaw.toneRules || ''),
      lastPersonalNoteAt: String(personalRaw.lastPersonalNoteAt || ''),
    },
    conversation_state: {
      stage: String(stateRaw.stage || 'ROOT'),
      lastIntent: String(stateRaw.lastIntent || ''),
      sharedLocation: sharedLocRaw
        ? {
            lat: typeof sharedLocRaw.lat === 'number' ? sharedLocRaw.lat : undefined,
            lng: typeof sharedLocRaw.lng === 'number' ? sharedLocRaw.lng : undefined,
            address: typeof sharedLocRaw.address === 'string' ? sharedLocRaw.address : undefined,
            mapsUrl: typeof sharedLocRaw.mapsUrl === 'string' ? sharedLocRaw.mapsUrl : undefined,
            summary: typeof sharedLocRaw.summary === 'string' ? sharedLocRaw.summary : undefined,
            updatedAt: typeof sharedLocRaw.updatedAt === 'string' ? sharedLocRaw.updatedAt : undefined,
          }
        : null,
      lastSeenAt: String(stateRaw.lastSeenAt || ''),
      messageCount: Number(stateRaw.messageCount || recentTurns.length || 0),
      isMuted: Boolean(stateRaw.isMuted),
    },
    recent_turns: recentTurns,
    updatedAtMs:
      toMillis(data.updatedAt) ||
      toMillis(stateRaw.lastSeenAt) ||
      (recentTurns.length > 0 ? toMillis(recentTurns[recentTurns.length - 1].timestamp) : 0),
    source,
  };
}

export function subscribeWhatsappContacts(
  uid: string,
  isAdminUser: boolean,
  onData: (contacts: WhatsappContactMemory[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'whatsapp_contacts';
  const q = isAdminUser
    ? query(collection(db, path), limit(100))
    : query(collection(db, path), where('ownerId', '==', uid), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => normalizeContactDoc(d.id, d.data() as Record<string, unknown>, 'firestore'))
        .filter((c) => !isGroupIdentifier(c.phoneKey));
      items.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function upsertWhatsappContactState(params: {
  uid: string;
  phoneKey: string;
  existing?: WhatsappContactMemory | null;
  displayName?: string;
  scope: ContextScope;
  isMom?: boolean;
  isFriend?: boolean;
  isHarel?: boolean;
  isMuted?: boolean;
  avatarUrl?: string;
  rawIdentifiers?: string[];
  appendTurn?: ContactMemoryTurn;
  businessPatch?: Partial<WhatsappContactMemory['business_context']>;
  personalPatch?: Partial<WhatsappContactMemory['personal_context']>;
}): Promise<void> {
  const safePhoneKey = sanitizeId(normalizePhoneKey(params.phoneKey) || params.phoneKey);
  if (!safePhoneKey) return;
  const path = `whatsapp_contacts/${safePhoneKey}`;
  const nowIso = new Date().toISOString();
  const base = params.existing;

  const isPersonal = params.scope === 'personal' || Boolean(params.isMom || params.isFriend);
  const role: WhatsappContactMemory['identity']['role'] = params.isHarel
    ? 'blocked'
    : params.isMom
      ? 'family'
      : params.isFriend
        ? 'friend'
        : isPersonal
          ? 'family'
          : 'business';

  const nextRawIds = Array.from(
    new Set([
      ...(base?.rawIdentifiers || []),
      ...(params.rawIdentifiers || []),
      params.phoneKey,
      safePhoneKey,
    ].filter(Boolean)),
  ).slice(0, 25);

  const nextTurns = [...(base?.recent_turns || [])];
  if (params.appendTurn && params.appendTurn.text.trim()) {
    nextTurns.push({
      role: params.appendTurn.role,
      text: params.appendTurn.text.slice(0, 1200),
      mediaSummary: (params.appendTurn.mediaSummary || '').slice(0, 240),
      timestamp: params.appendTurn.timestamp || nowIso,
    });
  }
  const cappedTurns = nextTurns.slice(-30);

  // Strict isolation: never mutate business_context for personal contacts or vice versa
  const businessContext = isPersonal
    ? {
        customerNo: '',
        companyName: '',
        sites: [],
        defaultUnloading: '',
        preferredBranch: '',
        openOrdersSummary: '',
        lastOrderAt: '',
      }
    : {
        customerNo: (params.businessPatch?.customerNo ?? base?.business_context.customerNo ?? '').slice(0, 64),
        companyName: (params.businessPatch?.companyName ?? base?.business_context.companyName ?? '').slice(0, 160),
        sites: (params.businessPatch?.sites ?? base?.business_context.sites ?? []).slice(0, 30),
        defaultUnloading: (params.businessPatch?.defaultUnloading ?? base?.business_context.defaultUnloading ?? '').slice(0, 64),
        preferredBranch: (params.businessPatch?.preferredBranch ?? base?.business_context.preferredBranch ?? '').slice(0, 120),
        openOrdersSummary: (params.businessPatch?.openOrdersSummary ?? base?.business_context.openOrdersSummary ?? '').slice(0, 1500),
        lastOrderAt: (params.businessPatch?.lastOrderAt ?? base?.business_context.lastOrderAt ?? '').slice(0, 64),
      };

  const personalContext = isPersonal
    ? {
        relationshipNotes: (params.personalPatch?.relationshipNotes ?? base?.personal_context.relationshipNotes ?? '').slice(0, 1500),
        preferences: (params.personalPatch?.preferences ?? base?.personal_context.preferences ?? '').slice(0, 1000),
        toneRules: (params.personalPatch?.toneRules ?? base?.personal_context.toneRules ?? '').slice(0, 600),
        lastPersonalNoteAt: (params.personalPatch?.lastPersonalNoteAt ?? (params.personalPatch ? nowIso : base?.personal_context.lastPersonalNoteAt ?? '')).slice(0, 64),
      }
    : {
        relationshipNotes: '',
        preferences: '',
        toneRules: '',
        lastPersonalNoteAt: '',
      };

  const safeDisplayName =
    String(
      params.displayName || base?.identity?.displayName || formatDisplayPhone(safePhoneKey) || safePhoneKey,
    )
      .trim()
      .slice(0, 120) || safePhoneKey;

  const rawSharedLocation = isPersonal ? null : (base?.conversation_state?.sharedLocation ?? null);
  const safeSharedLocation =
    rawSharedLocation &&
    typeof rawSharedLocation === 'object' &&
    typeof rawSharedLocation.lat === 'number' &&
    typeof rawSharedLocation.lng === 'number'
      ? sanitizeFirestorePayload({...rawSharedLocation})
      : null;

  const nextPayload = sanitizeFirestorePayload({
    rawIdentifiers: nextRawIds,
    identity: {
      phoneKey: safePhoneKey,
      rawIdentifiers: nextRawIds,
      displayName: safeDisplayName,
      role,
      tier: (
        base?.identity?.tier ||
        (params.isMom ? 'FAMILY_CORE' : params.isFriend ? 'PERSONAL_FRIENDS' : 'BUSINESS')
      ).slice(0, 64),
      isMom: Boolean(params.isMom ?? base?.identity?.isMom),
      isFriend: Boolean(params.isFriend ?? base?.identity?.isFriend),
      isHarel: Boolean(params.isHarel ?? base?.identity?.isHarel),
      avatarUrl: sanitizeContactAvatarUrl(
        params.avatarUrl !== undefined ? params.avatarUrl : base?.identity?.avatarUrl,
      ),
    },
    business_context: businessContext,
    personal_context: personalContext,
    conversation_state: {
      stage: (base?.conversation_state?.stage || (isPersonal ? 'PERSONAL' : 'ROOT')).slice(0, 64),
      lastIntent: (base?.conversation_state?.lastIntent || '').slice(0, 120),
      sharedLocation: safeSharedLocation,
      lastSeenAt: nowIso,
      messageCount: Math.max(base?.conversation_state?.messageCount || 0, cappedTurns.length),
      isMuted: typeof params.isMuted === 'boolean' ? params.isMuted : Boolean(base?.conversation_state?.isMuted),
    },
    recent_turns: cappedTurns,
    updatedAt: serverTimestamp(),
  });

  const ALLOWED_ROOT_KEYS = new Set([
    'ownerId',
    'phoneKey',
    'rawIdentifiers',
    'identity',
    'business_context',
    'personal_context',
    'conversation_state',
    'recent_turns',
    'createdAt',
    'updatedAt',
  ]);
  const ALLOWED_IDENTITY_KEYS = new Set([
    'phoneKey',
    'rawIdentifiers',
    'displayName',
    'role',
    'tier',
    'isMom',
    'isFriend',
    'isHarel',
    'avatarUrl',
  ]);

  try {
    const ref = doc(db, 'whatsapp_contacts', safePhoneKey);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Record<string, unknown>;
      const existingIdentity =
        existingData.identity && typeof existingData.identity === 'object'
          ? (existingData.identity as Record<string, unknown>)
          : null;
      const hasInvalidCreatedAt = !(existingData.createdAt instanceof Timestamp);
      const hasStrayRootKey = Object.keys(existingData).some((k) => !ALLOWED_ROOT_KEYS.has(k));
      const hasStrayIdentityKey = existingIdentity
        ? Object.keys(existingIdentity).some((k) => !ALLOWED_IDENTITY_KEYS.has(k))
        : true;
      const hasWrongPhoneKey = existingData.phoneKey !== safePhoneKey;

      try {
        await updateDoc(ref, nextPayload);
      } catch (updateErr) {
        if (hasInvalidCreatedAt || hasStrayRootKey || hasStrayIdentityKey || hasWrongPhoneKey) {
          await deleteDoc(ref);
          await setDoc(
            ref,
            sanitizeFirestorePayload({
              ownerId: sanitizeId(params.uid),
              phoneKey: safePhoneKey,
              ...nextPayload,
              createdAt: serverTimestamp(),
            }),
          );
        } else {
          throw updateErr;
        }
      }
    } else {
      await setDoc(
        ref,
        sanitizeFirestorePayload({
          ownerId: sanitizeId(params.uid),
          phoneKey: safePhoneKey,
          ...nextPayload,
          createdAt: serverTimestamp(),
        }),
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeCalendarEvents(
  uid: string,
  isAdminUser: boolean,
  onData: (events: CalendarEventDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'calendar_events';
  const q = isAdminUser
    ? query(collection(db, path), limit(100))
    : query(collection(db, path), where('ownerId', '==', uid), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: CalendarEventDoc[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          calendarEmail: String(data.calendarEmail || RAMI_CALENDAR_EMAIL),
          title: String(data.title || ''),
          date: String(data.date || ''),
          startTime: String(data.startTime || '09:00'),
          endTime: String(data.endTime || '09:30'),
          contactName: String(data.contactName || ''),
          contactPhoneKey: String(data.contactPhoneKey || ''),
          conversationId: String(data.conversationId || ''),
          location: String(data.location || ''),
          notes: String(data.notes || ''),
          scope: data.scope === 'personal' ? 'personal' : 'business',
          status: (['scheduled', 'confirmed', 'completed', 'cancelled'].includes(String(data.status))
            ? String(data.status)
            : 'scheduled') as CalendarEventStatus,
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      items.sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createCalendarEventInFirestore(params: {
  uid: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  contactName: string;
  contactPhoneKey: string;
  conversationId?: string;
  location?: string;
  notes?: string;
  scope: ContextScope;
}): Promise<CalendarEventDoc> {
  const id = sanitizeId(`cal_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
  const path = `calendar_events/${id}`;
  const cleanPhoneKey = normalizePhoneKey(params.contactPhoneKey) || params.contactPhoneKey.trim();

  const docPayload = {
    ownerId: params.uid,
    calendarEmail: RAMI_CALENDAR_EMAIL,
    title: params.title.trim().slice(0, 160),
    date: params.date,
    startTime: params.startTime,
    endTime: params.endTime,
    contactName: params.contactName.trim().slice(0, 120) || formatDisplayPhone(cleanPhoneKey),
    contactPhoneKey: cleanPhoneKey.slice(0, 128),
    conversationId: (params.conversationId || '').slice(0, 128),
    location: (params.location || '').trim().slice(0, 240),
    notes: (params.notes || '').trim().slice(0, 1500),
    scope: params.scope,
    status: 'scheduled' as CalendarEventStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'calendar_events', id), sanitizeFirestorePayload(docPayload));
    const now = Date.now();
    return {
      id,
      ownerId: params.uid,
      calendarEmail: RAMI_CALENDAR_EMAIL,
      title: docPayload.title,
      date: docPayload.date,
      startTime: docPayload.startTime,
      endTime: docPayload.endTime,
      contactName: docPayload.contactName,
      contactPhoneKey: docPayload.contactPhoneKey,
      conversationId: docPayload.conversationId,
      location: docPayload.location,
      notes: docPayload.notes,
      scope: docPayload.scope,
      status: 'scheduled',
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCalendarEventStatusInFirestore(
  eventId: string,
  status: CalendarEventStatus,
): Promise<void> {
  const path = `calendar_events/${eventId}`;
  try {
    await updateDoc(
      doc(db, 'calendar_events', eventId),
      sanitizeFirestorePayload({
        status,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeNoaInquiries(
  uid: string,
  isAdminUser: boolean,
  onData: (inquiries: NoaInquiryDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'noa_inquiries';
  const q = isAdminUser
    ? query(collection(db, path), limit(100))
    : query(collection(db, path), where('ownerId', '==', uid), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: NoaInquiryDoc[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          contactPhoneKey: String(data.contactPhoneKey || ''),
          conversationId: String(data.conversationId || ''),
          contactName: String(data.contactName || ''),
          scope: data.scope === 'personal' ? 'personal' : 'business',
          category: (['handoff', 'order', 'task', 'callback'].includes(String(data.category))
            ? String(data.category)
            : 'handoff') as InquiryCategory,
          summary: String(data.summary || ''),
          status: (['open', 'handed_off', 'done', 'muted'].includes(String(data.status))
            ? String(data.status)
            : 'open') as InquiryStatus,
          assignee: String(data.assignee || 'ראמי'),
          dueTime: String(data.dueTime || ''),
          createdAtMs: toMillis(data.createdAt),
          updatedAtMs: toMillis(data.updatedAt),
          source: 'firestore',
        };
      });
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createNoaInquiryInFirestore(params: {
  uid: string;
  contactPhoneKey: string;
  conversationId?: string;
  contactName: string;
  scope: ContextScope;
  category: InquiryCategory;
  summary: string;
  status?: InquiryStatus;
  assignee?: string;
  dueTime?: string;
}): Promise<string> {
  const id = sanitizeId(`inq_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
  const path = `noa_inquiries/${id}`;
  const cleanPhoneKey = normalizePhoneKey(params.contactPhoneKey) || params.contactPhoneKey.trim();

  try {
    await setDoc(
      doc(db, 'noa_inquiries', id),
      sanitizeFirestorePayload({
        ownerId: params.uid,
        contactPhoneKey: cleanPhoneKey.slice(0, 128),
        conversationId: (params.conversationId || '').slice(0, 128),
        contactName: params.contactName.trim().slice(0, 120) || formatDisplayPhone(cleanPhoneKey),
        scope: params.scope,
        category: params.category,
        summary: params.summary.trim().slice(0, 1000),
        status: params.status || 'handed_off',
        assignee: (params.assignee || 'ראמי').slice(0, 80),
        dueTime: (params.dueTime || '').slice(0, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateNoaInquiryStatusInFirestore(
  inquiryId: string,
  status: InquiryStatus,
): Promise<void> {
  const path = `noa_inquiries/${inquiryId}`;
  try {
    await updateDoc(
      doc(db, 'noa_inquiries', inquiryId),
      sanitizeFirestorePayload({
        status,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteWhatsappContactInFirestore(phoneKey: string): Promise<void> {
  const safeKey = sanitizeId(phoneKey);
  const path = `whatsapp_contacts/${safeKey}`;
  try {
    await deleteDoc(doc(db, 'whatsapp_contacts', safeKey));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function buildGoogleCalendarTemplateUrl(ev: CalendarEventDoc): string {
  const ymd = ev.date.replace(/-/g, '');
  const start = `${ev.startTime.replace(':', '')}00`;
  const end = `${ev.endTime.replace(':', '')}00`;
  const details = [
    `איש קשר: ${ev.contactName} (${formatDisplayPhone(ev.contactPhoneKey)})`,
    ev.notes ? `הקשר: ${ev.notes}` : '',
    `יומן: ${ev.calendarEmail || RAMI_CALENDAR_EMAIL}`,
  ]
    .filter(Boolean)
    .join('\n');

  const qs = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.title,
    dates: `${ymd}T${start}/${ymd}T${end}`,
    details,
    location: ev.location || '',
    add: ev.calendarEmail || RAMI_CALENDAR_EMAIL,
  });
  return `https://calendar.google.com/calendar/render?${qs.toString()}`;
}

export {sanitizeFirestorePayload};

export const DEFAULT_LOCAL_BRIDGE_URL = 'http://localhost:3001';
export const BRIDGE_URL_STORAGE_KEY = 'noa_bridge_url';
export const BRIDGE_URL_UPDATED_AT_KEY = 'noa_bridge_url_updated_at';
export const BRIDGE_TOKEN_STORAGE_KEY = 'noa_bridge_token';

interface BridgeEndpointHealthCache {
  tasksAuthDenied: boolean;
  historyUnsupported: boolean;
  streamUnsupported: boolean;
  liveSnapshotUnsupported: boolean;
  statusOnlyMode: boolean;
  consecutiveFailures: number;
  lastErrorStatus?: number;
}

const bridgeHealthCache = new Map<string, BridgeEndpointHealthCache>();

function getOrCreateBridgeHealth(baseUrl: string): BridgeEndpointHealthCache {
  const key = normalizeBridgeUrlInput(baseUrl);
  let entry = bridgeHealthCache.get(key);
  if (!entry) {
    entry = {
      tasksAuthDenied: false,
      historyUnsupported: false,
      streamUnsupported: false,
      liveSnapshotUnsupported: false,
      statusOnlyMode: false,
      consecutiveFailures: 0,
    };
    bridgeHealthCache.set(key, entry);
  }
  return entry;
}

export function resetBridgeHealthCache(baseUrl?: string, preserveMode = false): void {
  if (!baseUrl) {
    bridgeHealthCache.clear();
    return;
  }
  const key = normalizeBridgeUrlInput(baseUrl);
  if (preserveMode) {
    const existing = bridgeHealthCache.get(key);
    if (existing) {
      existing.consecutiveFailures = 0;
      existing.lastErrorStatus = undefined;
      return;
    }
  }
  bridgeHealthCache.delete(key);
}

export function getBridgeConsecutiveFailures(baseUrl?: string): number {
  const key = normalizeBridgeUrlInput(baseUrl);
  if (!key) return 0;
  return bridgeHealthCache.get(key)?.consecutiveFailures || 0;
}

export function getStoredBridgeToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return String(
      localStorage.getItem(BRIDGE_TOKEN_STORAGE_KEY) ||
        localStorage.getItem('NOA_API_TOKEN') ||
        '',
    ).trim();
  } catch {
    return '';
  }
}

export function setStoredBridgeToken(raw?: string): string {
  const cleaned = String(raw || '').trim();
  if (typeof window !== 'undefined') {
    try {
      if (cleaned) {
        localStorage.setItem(BRIDGE_TOKEN_STORAGE_KEY, cleaned);
      } else {
        localStorage.removeItem(BRIDGE_TOKEN_STORAGE_KEY);
      }
      bridgeHealthCache.clear();
    } catch {
      // Ignore storage restrictions
    }
  }
  return cleaned;
}

export function normalizeBridgeUrlInput(raw?: string): string {
  let cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  cleaned = cleaned.replace(
    /\/(api\/send|api\/live-snapshot|api\/messages(?:\/(?:history|stream))?|api\/contacts|api\/order-monitors|api\/health|health|status)(?:\?.*)?\/?$/i,
    '',
  );
  cleaned = cleaned.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleaned)) {
    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?$/i.test(cleaned);
    cleaned = `${isLocal ? 'http' : 'https'}://${cleaned}`;
  }
  return cleaned;
}

export function getStoredBridgeUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw =
      localStorage.getItem(BRIDGE_URL_STORAGE_KEY) ||
      localStorage.getItem('NOA_PUBLIC_URL') ||
      '';
    return normalizeBridgeUrlInput(raw);
  } catch {
    return '';
  }
}

export function getStoredBridgeUrlUpdatedAt(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = Number(localStorage.getItem(BRIDGE_URL_UPDATED_AT_KEY) || 0);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

export function setStoredBridgeUrl(raw?: string, updatedAtMs?: number): string {
  const normalized = normalizeBridgeUrlInput(raw);
  if (typeof window !== 'undefined') {
    try {
      if (normalized) {
        const ts = Number.isFinite(updatedAtMs) && Number(updatedAtMs) > 0 ? Number(updatedAtMs) : Date.now();
        localStorage.setItem(BRIDGE_URL_STORAGE_KEY, normalized);
        localStorage.setItem('NOA_PUBLIC_URL', normalized);
        localStorage.setItem(BRIDGE_URL_UPDATED_AT_KEY, String(ts));
      } else {
        localStorage.removeItem(BRIDGE_URL_STORAGE_KEY);
        localStorage.removeItem('NOA_PUBLIC_URL');
        localStorage.removeItem(BRIDGE_URL_UPDATED_AT_KEY);
      }
      try {
        sessionStorage.removeItem(BRIDGE_URL_STORAGE_KEY);
        sessionStorage.removeItem('NOA_PUBLIC_URL');
        sessionStorage.removeItem(BRIDGE_URL_UPDATED_AT_KEY);
      } catch {
        // Ignore sessionStorage restrictions
      }
    } catch {
      // Ignore storage quota/privacy restrictions
    }
  }
  resetBridgeHealthCache(normalized);
  return normalized;
}

export function clearStoredBridgeUrls(): void {
  if (typeof window !== 'undefined') {
    for (const store of [
      () => window.localStorage,
      () => window.sessionStorage,
    ]) {
      try {
        const storage = store();
        storage.removeItem(BRIDGE_URL_STORAGE_KEY);
        storage.removeItem('NOA_PUBLIC_URL');
        storage.removeItem(BRIDGE_URL_UPDATED_AT_KEY);
      } catch {
        // Ignore storage restrictions
      }
    }
  }
  resetBridgeHealthCache();
}

export function isLocalhostBridgeUrl(url: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/|$)/i.test(
    String(url || '').trim(),
  );
}

export function isHttpsPageTargetingHttpLocal(url: string): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'https:' && isLocalhostBridgeUrl(url);
}

export function buildBridgeHeaders(url: string, withJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {Accept: 'application/json'};
  if (withJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  try {
    const parsedHost = new URL(url).hostname.toLowerCase();
    // Only send tunnel-specific bypass headers to the providers that need them
    // so simple GET probes to trycloudflare.com don't fail strict CORS preflight allowlists.
    if (/\.ngrok(-free)?\.(app|io|dev)$/.test(parsedHost)) {
      headers['ngrok-skip-browser-warning'] = 'true';
    }
    if (/\.loca\.lt$/.test(parsedHost)) {
      headers['bypass-tunnel-reminder'] = 'true';
    }
  } catch {
    // Ignore invalid URL parse
  }
  const env = (import.meta as unknown as {env?: Record<string, string | undefined>}).env || {};
  const token =
    getStoredBridgeToken() ||
    String(env.VITE_NOA_BRIDGE_TOKEN || env.VITE_API_SECRET_TOKEN || '').trim();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    headers['x-api-key'] = token;
  }
  return headers;
}

export function resolveLocalBridgeUrl(configuredBridgeUrl?: string): string {
  const fromConfig = normalizeBridgeUrlInput(configuredBridgeUrl);
  if (fromConfig) return fromConfig;
  const fromStorage = getStoredBridgeUrl();
  if (fromStorage) return fromStorage;
  const env = (import.meta as unknown as {env?: Record<string, string | undefined>}).env || {};
  const fromEnv = normalizeBridgeUrlInput(env.VITE_NOA_PUBLIC_URL || env.VITE_NOA_BRIDGE_URL || '');
  if (fromEnv) return fromEnv;
  return DEFAULT_LOCAL_BRIDGE_URL;
}

export async function fetchLocalBridgeSnapshot(
  bridgeUrl?: string,
  externalSignal?: AbortSignal,
): Promise<BridgeLiveSnapshot> {
  const checkedAt = new Date().toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'});
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  if (!trimmed) {
    return {
      reachable: false,
      checkedAt,
      error: 'לא הוגדרה כתובת שרת מקומי (Bridge URL)',
      isNoaReady: false,
      allMuted: false,
      commandMode: 'unknown',
      contacts: [],
      inquiries: [],
      chatMutes: {},
    };
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }
  }
  const isRemoteTunnel = !isLocalhostBridgeUrl(trimmed);
  const timeoutMs = isRemoteTunnel ? 8000 : 3500;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const reqHeaders = buildBridgeHeaders(trimmed, false);

  const buildStatusOnlySnapshot = (s: Record<string, unknown>): BridgeLiveSnapshot => {
    const waObj = s.whatsapp && typeof s.whatsapp === 'object' ? (s.whatsapp as Record<string, unknown>) : null;
    const waReady = Boolean(
      s.isNoaReady ??
        s.whatsappConnected ??
        waObj?.ready ??
        (typeof waObj?.state === 'string' && waObj.state.toUpperCase() === 'READY'),
    );
    const serviceName = typeof s.service === 'string' && s.service.trim() ? s.service.trim() : 'status-only';
    return {
      reachable: true,
      checkedAt,
      isNoaReady: waReady,
      allMuted: Boolean(s.allMuted),
      commandMode: String(s.commandMode || serviceName),
      contacts: [],
      inquiries: [],
      chatMutes: {},
      chatSummaries: [],
      recentMessages: [],
      orderMonitors: [],
      tasks: [],
      statusOnlyMode: true,
      serviceName,
    };
  };

  try {
    const healthCache = getOrCreateBridgeHealth(trimmed);
    if (healthCache.statusOnlyMode) {
      const statusRes = await fetch(`${trimmed}/status`, {
        signal: controller.signal,
        headers: reqHeaders,
        cache: 'no-store',
      });
      const statusCt = statusRes.headers.get('content-type') || '';
      if (statusRes.ok && statusCt.includes('application/json')) {
        const statusJson = (await statusRes.json()) as Record<string, unknown>;
        healthCache.consecutiveFailures = 0;
        healthCache.lastErrorStatus = undefined;
        return buildStatusOnlySnapshot(statusJson);
      }
      if (statusRes.status === 404) {
        healthCache.statusOnlyMode = false;
        healthCache.liveSnapshotUnsupported = false;
      }
      healthCache.lastErrorStatus = statusRes.status;
      throw new Error(`HTTP ${statusRes.status}`);
    }

    const res = await fetch(`${trimmed}/api/live-snapshot?limit=80`, {
      signal: controller.signal,
      headers: reqHeaders,
      cache: 'no-store',
    });

    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('השרת המקומי החזיר תשובה שאינה JSON');
      }
      const data = (await res.json()) as Record<string, unknown>;
      const rawContacts = Array.isArray(data.contacts) ? data.contacts : [];
      const contacts = rawContacts
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => normalizeContactDoc(String(c.phoneKey || ''), c, 'bridge'))
        .filter((c) => c.phoneKey && !isGroupIdentifier(c.phoneKey));

      const rawInquiries = Array.isArray(data.inquiries) ? data.inquiries : [];
      const inquiries: NoaInquiryDoc[] = rawInquiries
        .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
        .map((i, idx) => ({
          id: String(i.id || `bridge_inq_${idx}`),
          ownerId: 'bridge',
          contactPhoneKey: normalizePhoneKey(String(i.phone || i.phoneKey || '')),
          conversationId: '',
          contactName: String(i.contactName || i.name || i.phone || 'פונה'),
          scope: i.scope === 'personal' ? 'personal' : 'business',
          category: 'handoff',
          summary: String(i.summary || i.text || 'פנייה מהשרת המקומי'),
          status: i.status === 'done' ? 'done' : 'handed_off',
          assignee: 'ראמי',
          dueTime: String(i.timestamp || ''),
          createdAtMs: toMillis(i.timestamp) || Date.now(),
          updatedAtMs: toMillis(i.timestamp) || Date.now(),
          source: 'bridge',
        }));

      const rawChatSummaries = Array.isArray(data.chatSummaries) ? data.chatSummaries : [];
      const chatSummaries: BridgeChatSummary[] = rawChatSummaries
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s): BridgeChatSummary => {
          const phoneKey = normalizePhoneKey(String(s.phoneKey || s.canonicalKey || s.chatId || s.key || ''));
          const lastDirection: 'inbound' | 'outbound' =
            s.lastDirection === 'outbound' ? 'outbound' : 'inbound';
          return {
            key: phoneKey || String(s.key || ''),
            phoneKey: phoneKey || String(s.phoneKey || ''),
            canonicalKey: String(s.canonicalKey || phoneKey || ''),
            chatId: String(s.chatId || toWhatsAppChatJid(phoneKey)),
            rawChatId: s.rawChatId ? String(s.rawChatId) : undefined,
            lid: s.lid ? String(s.lid) : undefined,
            displayName: s.displayName ? String(s.displayName) : undefined,
            lastMessagePreview: String(s.lastMessagePreview || ''),
            lastDirection,
            lastTimestamp: String(s.lastTimestamp || ''),
            lastTimestampMs: Number(s.lastTimestampMs || 0),
            messageCount: Number(s.messageCount || 0),
          };
        })
        .filter((s) => (s.phoneKey || s.chatId) && !isGroupIdentifier(s.chatId));

      const rawRecentMessages = Array.isArray(data.recentMessages) ? data.recentMessages : [];
      let recentMessages: BridgeChatMessage[] = rawRecentMessages
        .map((m) => normalizeBridgeChatMessage(m))
        .filter((m): m is BridgeChatMessage => Boolean(m));

      if (recentMessages.length === 0) {
        const msgFallbackRes = await fetch(`${trimmed}/api/messages?limit=200`, {
          signal: controller.signal,
          headers: reqHeaders,
          cache: 'no-store',
        }).catch(() => null);
        if (msgFallbackRes && msgFallbackRes.ok) {
          const msgJson = (await msgFallbackRes.json().catch(() => ({}))) as {messages?: unknown[]};
          if (Array.isArray(msgJson.messages)) {
            recentMessages = msgJson.messages
              .map((m) => normalizeBridgeChatMessage(m))
              .filter((m): m is BridgeChatMessage => Boolean(m));
          }
        }
      }

      const rawOrderMonitors = Array.isArray(data.orderMonitors) ? data.orderMonitors : [];
      const orderMonitors: OrderMonitorDoc[] = rawOrderMonitors
        .map((o, idx) => normalizeBridgeOrderMonitor(o, idx))
        .filter((o): o is OrderMonitorDoc => Boolean(o));

      const rawTasks = Array.isArray(data.tasks) ? data.tasks : [];
      const tasks: NoaTaskItem[] = rawTasks
        .map((t, idx) => normalizeBridgeTaskItem(t, idx))
        .filter((t): t is NoaTaskItem => Boolean(t));

      healthCache.consecutiveFailures = 0;
      healthCache.lastErrorStatus = undefined;

      return {
        reachable: true,
        checkedAt,
        isNoaReady: Boolean(data.isNoaReady),
        allMuted: Boolean(data.allMuted),
        commandMode: String(data.commandMode || 'scheduled'),
        contacts,
        inquiries,
        chatMutes:
          data.chatMutes && typeof data.chatMutes === 'object'
            ? (data.chatMutes as Record<string, boolean>)
            : {},
        chatSummaries: chatSummaries.length > 0 ? chatSummaries : buildChatSummariesFromMessages(recentMessages),
        recentMessages,
        orderMonitors,
        tasks,
      };
    }

    healthCache.lastErrorStatus = res.status;

    // Dead tunnel / gateway / auth failures: fail fast instead of flooding 6 more endpoints!
    if ([401, 403, 502, 503, 504, 520, 521, 522, 523, 524, 530].includes(res.status)) {
      throw new Error(`HTTP ${res.status}`);
    }

    // Fallback: probe ONE lightweight health endpoint first before querying secondary routes
    const apiHealthRes = await fetch(`${trimmed}/api/health`, {
      signal: controller.signal,
      headers: reqHeaders,
      cache: 'no-store',
    }).catch(() => null);
    let healthRes = apiHealthRes && apiHealthRes.ok ? apiHealthRes : null;
    if (!healthRes && (!apiHealthRes || apiHealthRes.status === 404)) {
      const legacyHealthRes = await fetch(`${trimmed}/health`, {
        signal: controller.signal,
        headers: reqHeaders,
        cache: 'no-store',
      }).catch(() => null);
      if (legacyHealthRes && legacyHealthRes.ok) {
        healthRes = legacyHealthRes;
      } else if (!legacyHealthRes || legacyHealthRes.status === 404) {
        // Standalone noa_server_2.mjs compatibility: probe GET /status before giving up
        const statusRes = await fetch(`${trimmed}/status`, {
          signal: controller.signal,
          headers: reqHeaders,
          cache: 'no-store',
        }).catch(() => null);
        const statusCt = statusRes?.headers.get('content-type') || '';
        if (statusRes && statusRes.ok && statusCt.includes('application/json')) {
          const statusJson = (await statusRes.json().catch(() => ({}))) as Record<string, unknown>;
          healthCache.statusOnlyMode = true;
          healthCache.liveSnapshotUnsupported = true;
          healthCache.streamUnsupported = true;
          healthCache.historyUnsupported = true;
          healthCache.tasksAuthDenied = true;
          healthCache.consecutiveFailures = 0;
          healthCache.lastErrorStatus = undefined;
          return buildStatusOnlySnapshot(statusJson);
        }
        if (!apiHealthRes && !legacyHealthRes && !statusRes) {
          throw new Error('Failed to fetch');
        }
        throw new Error(`HTTP ${statusRes?.status || legacyHealthRes?.status || apiHealthRes?.status || res.status || 404}`);
      } else {
        throw new Error(`HTTP ${legacyHealthRes.status}`);
      }
    } else if (!healthRes) {
      throw new Error(`HTTP ${apiHealthRes?.status || res.status || 503}`);
    }

    healthCache.consecutiveFailures = 0;
    healthCache.lastErrorStatus = undefined;

    const healthJson = healthRes
      ? ((await healthRes.json().catch(() => ({}))) as Record<string, unknown>)
      : {};
    // Standalone normalization server (noa_server_2.mjs) exposing /health or /api/health alias
    if (String(healthJson.service || '').trim() === 'noa_server_2') {
      healthCache.statusOnlyMode = true;
      healthCache.liveSnapshotUnsupported = true;
      healthCache.streamUnsupported = true;
      healthCache.historyUnsupported = true;
      healthCache.tasksAuthDenied = true;
      return buildStatusOnlySnapshot(healthJson);
    }

    const [contactsRes, messagesRes, monitorsRes, tasksRes] = await Promise.all([
      fetch(`${trimmed}/api/contacts?limit=80`, {signal: controller.signal, headers: reqHeaders, cache: 'no-store'}).catch(() => null),
      fetch(`${trimmed}/api/messages?limit=250`, {signal: controller.signal, headers: reqHeaders, cache: 'no-store'}).catch(() => null),
      fetch(`${trimmed}/api/order-monitors?limit=80`, {signal: controller.signal, headers: reqHeaders, cache: 'no-store'}).catch(() => null),
      healthCache.tasksAuthDenied
        ? Promise.resolve(null)
        : fetch(`${trimmed}/api/tasks`, {signal: controller.signal, headers: reqHeaders, cache: 'no-store'}).catch(() => null),
    ]);
    if (tasksRes && (tasksRes.status === 401 || tasksRes.status === 403)) {
      healthCache.tasksAuthDenied = true;
    }
    let contacts: WhatsappContactMemory[] = [];
    if (contactsRes && contactsRes.ok) {
      const cJson = (await contactsRes.json().catch(() => ({}))) as Record<string, unknown>;
      const list = Array.isArray(cJson.contacts) ? cJson.contacts : [];
      contacts = list
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => normalizeContactDoc(String(c.phoneKey || ''), c, 'bridge'))
        .filter((c) => c.phoneKey && !isGroupIdentifier(c.phoneKey));
    }

    let recentMessages: BridgeChatMessage[] = [];
    let chatSummaries: BridgeChatSummary[] = [];
    if (messagesRes && messagesRes.ok) {
      const mJson = (await messagesRes.json().catch(() => ({}))) as {
        messages?: unknown[];
        chatSummaries?: unknown[];
      };
      const rawMsgs = Array.isArray(mJson.messages) ? mJson.messages : [];
      recentMessages = rawMsgs
        .map((m) => normalizeBridgeChatMessage(m))
        .filter((m): m is BridgeChatMessage => Boolean(m));
      if (Array.isArray(mJson.chatSummaries)) {
        chatSummaries = mJson.chatSummaries
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .map((s): BridgeChatSummary => {
            const phoneKey = normalizePhoneKey(String(s.phoneKey || s.canonicalKey || s.chatId || s.key || ''));
            return {
              key: phoneKey || String(s.key || ''),
              phoneKey: phoneKey || String(s.phoneKey || ''),
              canonicalKey: String(s.canonicalKey || phoneKey || ''),
              chatId: String(s.chatId || toWhatsAppChatJid(phoneKey)),
              rawChatId: s.rawChatId ? String(s.rawChatId) : undefined,
              lid: s.lid ? String(s.lid) : undefined,
              displayName: s.displayName ? String(s.displayName) : undefined,
              lastMessagePreview: String(s.lastMessagePreview || ''),
              lastDirection: s.lastDirection === 'outbound' ? 'outbound' : 'inbound',
              lastTimestamp: String(s.lastTimestamp || ''),
              lastTimestampMs: Number(s.lastTimestampMs || 0),
              messageCount: Number(s.messageCount || 0),
            };
          })
          .filter((s) => (s.phoneKey || s.chatId) && !isGroupIdentifier(s.chatId));
      }
    }
    if (chatSummaries.length === 0 && recentMessages.length > 0) {
      chatSummaries = buildChatSummariesFromMessages(recentMessages);
    }

    let orderMonitors: OrderMonitorDoc[] = [];
    if (monitorsRes && monitorsRes.ok) {
      const monJson = (await monitorsRes.json().catch(() => ({}))) as {monitors?: unknown[]};
      if (Array.isArray(monJson.monitors)) {
        orderMonitors = monJson.monitors
          .map((o, idx) => normalizeBridgeOrderMonitor(o, idx))
          .filter((o): o is OrderMonitorDoc => Boolean(o));
      }
    }

    let tasks: NoaTaskItem[] = [];
    if (tasksRes && tasksRes.ok) {
      const tJson = (await tasksRes.json().catch(() => ({}))) as {tasks?: unknown[]};
      if (Array.isArray(tJson.tasks)) {
        tasks = tJson.tasks
          .map((t, idx) => normalizeBridgeTaskItem(t, idx))
          .filter((t): t is NoaTaskItem => Boolean(t));
      }
    }

    return {
      reachable: true,
      checkedAt,
      isNoaReady: Boolean(healthJson.isNoaReady ?? healthJson.whatsappConnected ?? true),
      allMuted: Boolean(healthJson.allMuted),
      commandMode: String(healthJson.commandMode || 'scheduled'),
      contacts,
      inquiries: [],
      chatMutes: {},
      chatSummaries,
      recentMessages,
      orderMonitors,
      tasks,
    };
  } catch (err) {
    const healthCache = getOrCreateBridgeHealth(trimmed);
    healthCache.consecutiveFailures = Math.min(20, healthCache.consecutiveFailures + 1);
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const rawMsg = err instanceof Error ? err.message : 'השרת המקומי לא זמין כעת';
    const isTryCloudflare = /\.trycloudflare\.com/i.test(trimmed);
    const is404 = /HTTP\s*404/i.test(rawMsg);
    const isAuth = /HTTP\s*(401|403)/i.test(rawMsg);
    const msg = isTimeout
      ? 'השרת המקומי לא הגיב בזמן (Timeout)'
      : isAuth
        ? 'נדרש טוקן אימות לשרת המקומי (401/403)'
        : isHttpsPageTargetingHttpLocal(trimmed)
          ? 'חסום חיבור HTTPS אל http://localhost:3001 — נדרשת כתובת מנהרת HTTPS (cloudflared / ngrok)'
          : isTryCloudflare &&
              (is404 ||
                /HTTP\s*(502|503|504|520|521|522|523|524|530)/i.test(rawMsg) ||
                /failed to fetch|load failed|network/i.test(rawMsg))
            ? 'מנהרת trycloudflare פגת תוקף או מצביעה לשרת ללא נתיבי API — יש לעדכן כתובת מנהרה חדשה'
            : is404
              ? `שרת המקומי (${trimmed}) זמין אך חסר נתיב API (HTTP 404)`
              : rawMsg;
    return {
      reachable: false,
      checkedAt,
      error: msg,
      isNoaReady: false,
      allMuted: false,
      commandMode: 'offline',
      contacts: [],
      inquiries: [],
      chatMutes: {},
    };
  } finally {
    clearTimeout(timeout);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function normalizeBridgeChatMessage(raw: unknown): BridgeChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id || '').trim();
  const chatId = String(r.chatId || r.rawChatId || r.lid || r.phoneKey || '').trim();
  if (!id || !chatId || isGroupIdentifier(chatId)) return null;

  const timestampMs = Number.isFinite(Number(r.timestampMs))
    ? Number(r.timestampMs)
    : toMillis(r.createdAt) || Date.now();
  const direction: 'inbound' | 'outbound' =
    r.direction === 'outbound' ? 'outbound' : 'inbound';
  const phoneKey =
    normalizePhoneKey(String(r.phoneKey || r.canonicalKey || chatId)) ||
    String(r.phoneKey || chatId);
  const type =
    r.type === 'image' ? 'image' : r.type === 'template' ? 'template' : 'text';
  const rawStatus = String(r.status || '');
  const status: BridgeChatMessage['status'] =
    rawStatus === 'queued' ||
    rawStatus === 'sent' ||
    rawStatus === 'delivered' ||
    rawStatus === 'read' ||
    rawStatus === 'failed'
      ? rawStatus
      : direction === 'outbound'
        ? 'sent'
        : 'read';

  const text = String(r.text || r.caption || '').trim();
  const caption = r.caption ? String(r.caption).trim() : undefined;
  if (!text && !caption && !r.imageUrl && !r.mediaUrl && !r.productCard && !r.mediaSummary) {
    return null;
  }

  return {
    id,
    clientMsgId: r.clientMsgId ? String(r.clientMsgId) : undefined,
    waMessageId: r.waMessageId ? String(r.waMessageId) : undefined,
    chatId,
    rawChatId: r.rawChatId ? String(r.rawChatId) : undefined,
    lid: r.lid ? String(r.lid) : undefined,
    phoneKey,
    canonicalKey: r.canonicalKey ? String(r.canonicalKey) : undefined,
    aliases: Array.isArray(r.aliases) ? r.aliases.map((a) => String(a)) : undefined,
    senderName: r.senderName ? String(r.senderName) : undefined,
    direction,
    type,
    text: text || caption || '',
    caption,
    imageUrl: r.imageUrl ? String(r.imageUrl) : undefined,
    mediaUrl: r.mediaUrl ? String(r.mediaUrl) : undefined,
    base64: r.base64 ? String(r.base64) : undefined,
    mimeType: r.mimeType ? String(r.mimeType) : undefined,
    productCard:
      r.productCard && typeof r.productCard === 'object'
        ? (r.productCard as BridgeChatMessage['productCard'])
        : undefined,
    mediaSummary: r.mediaSummary ? String(r.mediaSummary) : undefined,
    status,
    channel: r.channel === 'cloud' ? 'cloud' : 'local',
    timestamp:
      String(r.timestamp || '').trim() ||
      new Date(timestampMs).toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'}),
    timestampMs,
    createdAt: r.createdAt ? String(r.createdAt) : undefined,
  };
}

function normalizeBridgeTaskItem(raw: unknown, idx = 0): NoaTaskItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const id = String(t.id || '').trim() || `bridge_task_${idx}`;
  const title = String(t.title || '').trim();
  if (!title) return null;
  return {
    id,
    kind: t.kind === 'private' ? 'private' : 'work',
    title,
    dueDate: t.dueDate ? String(t.dueDate) : undefined,
    dow: typeof t.dow === 'number' ? t.dow : null,
    dueTime: t.dueTime ? String(t.dueTime) : undefined,
    place: t.place ? String(t.place) : undefined,
    leadMin: Number.isFinite(Number(t.leadMin)) ? Number(t.leadMin) : 15,
    status: t.status === 'done' ? 'done' : 'active',
  };
}

export function normalizeBridgeOrderMonitor(
  raw: unknown,
  idx = 0,
): OrderMonitorDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const phoneKey =
    normalizePhoneKey(String(o.contactPhoneKey || o.rawPhone || '')) ||
    String(o.contactPhoneKey || 'unknown');
  const statusVal = String(o.status || 'pending_rami_approval');
  const status: OrderMonitorStatus =
    statusVal === 'approved_for_comax' ||
    statusVal === 'comax_recorded' ||
    statusVal === 'rejected'
      ? statusVal
      : 'pending_rami_approval';
  const excVal = String(o.exceptionType || 'none');
  const exceptionType: OrderExceptionType =
    excVal === 'container_swap' ||
    excVal === 'unrecognized_items' ||
    excVal === 'deposit_check' ||
    excVal === 'special_logistics'
      ? excVal
      : 'none';
  const verifiedItems: OrderVerifiedItem[] = Array.isArray(o.verifiedItems)
    ? o.verifiedItems
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
        .slice(0, 50)
        .map((v, vIdx) => ({
          id: String(v.id || `v_${idx}_${vIdx}`),
          sku: String(v.sku || ''),
          name: String(v.name || ''),
          quantity: Math.max(0, Number(v.quantity || 1)),
          unit: String(v.unit || 'יחידה'),
          rawText: String(v.rawText || ''),
          source:
            v.source === 'logistics_dictionary' ||
            v.source === 'delivery_sheet' ||
            v.source === 'manual_match'
              ? v.source
              : 'catalog',
          depositNote: v.depositNote ? String(v.depositNote) : undefined,
        }))
    : [];
  const unrecognizedItems: OrderUnrecognizedItem[] = Array.isArray(o.unrecognizedItems)
    ? o.unrecognizedItems
        .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
        .slice(0, 50)
        .map((u, uIdx) => ({
          id: String(u.id || `u_${idx}_${uIdx}`),
          rawText: String(u.rawText || ''),
          requestedQty: Math.max(0, Number(u.requestedQty || 1)),
          requestedUnit: String(u.requestedUnit || 'יחידה'),
          status: u.status === 'matched' ? 'matched' : 'unrecognized',
          statusLabel: String(
            u.statusLabel || (u.status === 'matched' ? 'שויך למק״ט' : 'לא מזוהה / לבדיקה'),
          ),
          assignedSku: String(u.assignedSku || ''),
          assignedName: String(u.assignedName || ''),
          matchedAtIL: u.matchedAtIL ? String(u.matchedAtIL) : undefined,
        }))
    : [];
  const intakeTypeVal = String(o.intakeType || '').trim();
  const intakeType =
    intakeTypeVal === 'order' || intakeTypeVal === 'inquiry' ? intakeTypeVal : undefined;

  return {
    id: String(o.id || `bridge_om_${idx}`),
    ownerId: 'bridge',
    contactPhoneKey: phoneKey,
    rawPhone: String(o.rawPhone || formatDisplayPhone(phoneKey)),
    customerNo: String(o.customerNo || ''),
    accountName: o.accountName ? String(o.accountName) : undefined,
    comaxCustomerId: o.comaxCustomerId ? String(o.comaxCustomerId) : undefined,
    senderName: o.senderName ? String(o.senderName) : undefined,
    contactName: String(o.contactName || formatDisplayPhone(phoneKey) || 'לקוח'),
    sourceGroupId: o.sourceGroupId ? String(o.sourceGroupId) : undefined,
    sourceGroupName: o.sourceGroupName ? String(o.sourceGroupName) : undefined,
    intakeType,
    intakeTypeReason: o.intakeTypeReason ? String(o.intakeTypeReason) : undefined,
    exceptionType,
    exceptionReason: String(o.exceptionReason || ''),
    status,
    comaxOrderNumber: String(o.comaxOrderNumber || ''),
    rawRequestText: String(o.rawRequestText || ''),
    verifiedItems,
    unrecognizedItems,
    openDepositsSummary: String(o.openDepositsSummary || o.depositsSummary || ''),
    targetSite: String(o.targetSite || o.address || ''),
    unloadingType: String(o.unloadingType || ''),
    requestedTime: String(o.requestedTime || ''),
    localTimeIL: String(o.localTimeIL || o.localTimestamp || ''),
    approvedAtIL: String(o.approvedAtIL || ''),
    comaxRecordedAtIL: String(o.comaxRecordedAtIL || ''),
    inHistory: Boolean(o.inHistory),
    inquiryOpened: Boolean(o.inquiryOpened),
    sourceChannel:
      o.sourceChannel === 'whatsapp' ||
      o.sourceChannel === 'simulator' ||
      o.sourceChannel === 'manual'
        ? o.sourceChannel
        : 'bridge',
    notes: String(o.notes || ''),
    createdAtMs: Number(o.createdAtMs || toMillis(o.createdAt) || Date.now()),
    updatedAtMs: Number(o.updatedAtMs || toMillis(o.updatedAt) || Date.now()),
    source: 'bridge',
  };
}

function buildChatSummariesFromMessages(messages: BridgeChatMessage[]): BridgeChatSummary[] {
  const byKey = new Map<string, BridgeChatSummary>();
  for (const m of messages) {
    const pk = normalizePhoneKey(m.canonicalKey || m.phoneKey || m.chatId) || m.phoneKey || m.chatId;
    if (!pk || isGroupIdentifier(pk) || isGroupIdentifier(m.chatId)) continue;
    const prev = byKey.get(pk);
    const preview = m.text || m.caption || m.mediaSummary || '';
    if (!prev || m.timestampMs >= prev.lastTimestampMs) {
      byKey.set(pk, {
        key: pk,
        phoneKey: m.phoneKey || pk,
        canonicalKey: m.canonicalKey || pk,
        chatId: m.chatId,
        rawChatId: m.rawChatId || prev?.rawChatId,
        lid: m.lid || prev?.lid,
        displayName: (m.direction === 'inbound' && m.senderName) || prev?.displayName,
        lastMessagePreview: preview,
        lastDirection: m.direction,
        lastTimestamp: m.timestamp,
        lastTimestampMs: m.timestampMs,
        messageCount: (prev?.messageCount || 0) + 1,
      });
    } else {
      prev.messageCount += 1;
    }
  }
  return Array.from(byKey.values()).sort((a, b) => b.lastTimestampMs - a.lastTimestampMs);
}

export async function fetchAllBridgeMessages(
  bridgeUrl: string | undefined,
  limit = 250,
  externalSignal?: AbortSignal,
): Promise<{ok: boolean; messages: BridgeChatMessage[]; error?: string}> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  if (!trimmed || isHttpsPageTargetingHttpLocal(trimmed)) {
    return {ok: false, messages: []};
  }
  if (getOrCreateBridgeHealth(trimmed).statusOnlyMode) {
    return {ok: false, messages: [], error: 'status_only_server'};
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, {once: true});
  }
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${trimmed}/api/messages?limit=${encodeURIComponent(String(limit))}`, {
      signal: controller.signal,
      headers: buildBridgeHeaders(trimmed, false),
      cache: 'no-store',
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) {
      return {ok: false, messages: [], error: `HTTP ${res.status}`};
    }
    const payload = (await res.json()) as {ok?: boolean; messages?: unknown[]};
    const messages = Array.isArray(payload.messages)
      ? payload.messages
          .map((m) => normalizeBridgeChatMessage(m))
          .filter((m): m is BridgeChatMessage => Boolean(m))
      : [];
    return {ok: payload.ok !== false, messages};
  } catch (err) {
    return {
      ok: false,
      messages: [],
      error: err instanceof Error ? err.message : 'messages_fetch_failed',
    };
  } finally {
    clearTimeout(timeout);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchBridgeChatHistory(
  bridgeUrl: string | undefined,
  chatKeyOrId: string,
  limit = 250,
  externalSignal?: AbortSignal,
): Promise<{ok: boolean; messages: BridgeChatMessage[]; chatId?: string; error?: string}> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  const queryChatId = toWhatsAppChatJid(chatKeyOrId) || chatKeyOrId;
  if (!trimmed || !queryChatId || isGroupIdentifier(queryChatId)) {
    return {ok: false, messages: []};
  }
  if (isHttpsPageTargetingHttpLocal(trimmed)) {
    return {ok: false, messages: [], error: 'https_to_http_blocked'};
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, {once: true});
  }
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const reqHeaders = buildBridgeHeaders(trimmed, false);
    const healthCache = getOrCreateBridgeHealth(trimmed);
    let res: Response | null = null;
    if (!healthCache.historyUnsupported) {
      res = await fetch(
        `${trimmed}/api/messages/history?chatId=${encodeURIComponent(queryChatId)}&limit=${encodeURIComponent(String(limit))}`,
        {
          signal: controller.signal,
          headers: reqHeaders,
          cache: 'no-store',
        },
      );
      if (res.status === 404) {
        healthCache.historyUnsupported = true;
      }
    }
    if (!res || (!res.ok && res.status === 404)) {
      res = await fetch(
        `${trimmed}/api/messages?chatId=${encodeURIComponent(queryChatId)}&limit=${encodeURIComponent(String(limit))}`,
        {
          signal: controller.signal,
          headers: reqHeaders,
          cache: 'no-store',
        },
      );
    }
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return {ok: false, messages: [], error: `HTTP ${res.status}`};
    }
    const payload = (await res.json()) as {
      ok?: boolean;
      chatId?: string;
      messages?: unknown[];
    };
    const messages = Array.isArray(payload.messages)
      ? payload.messages
          .map((m) => normalizeBridgeChatMessage(m))
          .filter((m): m is BridgeChatMessage => Boolean(m))
      : [];
    return {
      ok: payload.ok !== false,
      chatId: payload.chatId || queryChatId,
      messages,
    };
  } catch (err) {
    return {
      ok: false,
      messages: [],
      error: err instanceof Error ? err.message : 'history_fetch_failed',
    };
  } finally {
    clearTimeout(timeout);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function subscribeBridgeMessageStream(
  bridgeUrl: string | undefined,
  callbacks: {
    onMessage: (message: BridgeChatMessage) => void;
    onOrderMonitor?: (monitor: OrderMonitorDoc) => void;
    onTask?: (task: NoaTaskItem) => void;
    onConnectionChange?: (connected: boolean) => void;
  },
): () => void {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  if (!trimmed || isHttpsPageTargetingHttpLocal(trimmed)) {
    callbacks.onConnectionChange?.(false);
    return () => {};
  }

  const healthCache = getOrCreateBridgeHealth(trimmed);
  if (healthCache.streamUnsupported) {
    callbacks.onConnectionChange?.(false);
    return () => {};
  }

  let closed = false;
  let activeController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDelayMs = 2000;
  let lastSeenMs = 0;

  const scheduleReconnect = () => {
    if (closed || healthCache.streamUnsupported) return;
    if (retryTimer) clearTimeout(retryTimer);
    const waitMs = reconnectDelayMs;
    reconnectDelayMs = Math.min(60000, Math.round(reconnectDelayMs * 1.8));
    retryTimer = setTimeout(() => {
      void connect();
    }, waitMs);
  };

  const handleOnline = () => {
    if (closed || healthCache.streamUnsupported) return;
    reconnectDelayMs = 2000;
    if (retryTimer) clearTimeout(retryTimer);
    void connect();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
  }

  const connect = async () => {
    if (closed || healthCache.streamUnsupported) return;
    activeController = new AbortController();
    const qs = lastSeenMs > 0 ? `?sinceMs=${encodeURIComponent(String(lastSeenMs))}` : '';
    const streamUrl = `${trimmed}/api/messages/stream${qs}`;

    try {
      const headers = buildBridgeHeaders(trimmed, false);
      headers.Accept = 'text/event-stream';

      const res = await fetch(streamUrl, {
        method: 'GET',
        headers,
        signal: activeController.signal,
        cache: 'no-store',
      });

      if (res.status === 404 || res.status === 405 || res.status === 401 || res.status === 403) {
        healthCache.streamUnsupported = true;
        callbacks.onConnectionChange?.(false);
        return;
      }

      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.includes('text/event-stream') || !res.body) {
        throw new Error(`SSE HTTP ${res.status}`);
      }

      callbacks.onConnectionChange?.(true);
      reconnectDelayMs = 2000;

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (!closed) {
        const {done, value} = await reader.read();
        if (done) break;
        if (!value) continue;
        buffer += decoder.decode(value, {stream: true}).replace(/\r\n/g, '\n');

        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex >= 0) {
          const rawEvent = buffer.slice(0, sepIndex);
          buffer = buffer.slice(sepIndex + 2);
          sepIndex = buffer.indexOf('\n\n');

          if (!rawEvent.trim() || rawEvent.trim().startsWith(':')) continue;
          let eventType = 'message';
          const dataLines: string[] = [];
          for (const line of rawEvent.split('\n')) {
            if (line.startsWith('event:')) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (eventType === 'message' && dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n'));
              const normalized = normalizeBridgeChatMessage(parsed);
              if (normalized) {
                if (normalized.timestampMs > lastSeenMs) {
                  lastSeenMs = normalized.timestampMs;
                }
                callbacks.onMessage(normalized);
              }
            } catch {
              // Ignore malformed JSON chunk
            }
          } else if (eventType === 'order_monitor' && dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n'));
              const normalizedMonitor = normalizeBridgeOrderMonitor(parsed);
              if (normalizedMonitor) {
                callbacks.onOrderMonitor?.(normalizedMonitor);
              }
            } catch {
              // Ignore malformed JSON chunk
            }
          } else if (eventType === 'task' && dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n'));
              const normalizedTask = normalizeBridgeTaskItem(parsed);
              if (normalizedTask) {
                callbacks.onTask?.(normalizedTask);
              }
            } catch {
              // Ignore malformed JSON chunk
            }
          }
        }
      }
    } catch {
      // Fall through to backoff reconnect
    }

    callbacks.onConnectionChange?.(false);
    scheduleReconnect();
  };

  void connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
    activeController?.abort();
    callbacks.onConnectionChange?.(false);
  };
}

export async function sendViaLocalBridge(
  bridgeUrl: string | undefined,
  phoneKey: string,
  text: string,
  options?: {
    imageUrl?: string;
    caption?: string;
    productLabel?: string;
    clientMsgId?: string;
  },
): Promise<{
  ok: boolean;
  endpoint: string;
  sentAsImage?: boolean;
  message?: BridgeChatMessage | null;
  error?: string;
}> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  const endpoint = `${trimmed}/api/send`;
  if (!trimmed) return {ok: false, endpoint, error: 'לא הוגדרה כתובת שרת מקומי'};
  if (isGroupIdentifier(phoneKey)) {
    return {ok: false, endpoint, error: 'חסימת בטיחות: שליחה לקבוצות חסומה הרמטית'};
  }

  const jid = toWhatsAppChatJid(phoneKey);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildBridgeHeaders(trimmed, true),
      body: JSON.stringify({
        jid,
        text,
        ...(options?.clientMsgId ? {clientMsgId: options.clientMsgId} : {}),
        ...(options?.imageUrl ? {imageUrl: options.imageUrl, caption: options.caption || text} : {}),
        ...(options?.productLabel ? {productLabel: options.productLabel} : {}),
      }),
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        endpoint,
        error: `השרת המקומי (${endpoint}) החזיר תשובה שאינה JSON (HTTP ${res.status}). ודא שכתובת השרת תקינה.`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      sentAsImage?: boolean;
      message?: unknown;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        endpoint,
        error: data.error
          ? `שגיאת שרת מקומי (${endpoint}): ${data.error}`
          : `השרת המקומי (${endpoint}) החזיר שגיאה HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      endpoint,
      sentAsImage: Boolean(data.sentAsImage),
      message: data.message ? normalizeBridgeChatMessage(data.message) : null,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const rawDetail = err instanceof Error ? err.message : 'שגיאת רשת';
    const httpsBlocked = isHttpsPageTargetingHttpLocal(trimmed);
    return {
      ok: false,
      endpoint,
      error: isTimeout
        ? `השרת המקומי (${endpoint}) לא הגיב בזמן (Timeout 9 שניות). בדוק ש-noa_server_2.mjs פועל.`
        : httpsBlocked
          ? `הדפדפן חסם חיבור מעמוד HTTPS אל ${endpoint} (${rawDetail}). הפעל מנהרת HTTPS (למשל npx cloudflared tunnel --url http://localhost:3001) והדבק את כתובת ה-https כאן ב״הגדר כתובת״, או עבור זמנית ל-Cloud API.`
          : `לא ניתן להתחבר לשרת המקומי (${endpoint}) — ${rawDetail}. ודא ש-noa_server_2.mjs פועל או עדכן את כתובת השרת ב״הגדר כתובת״.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function toggleChatMuteOnLocalBridge(
  bridgeUrl: string,
  phoneKey: string,
  muted: boolean,
): Promise<boolean> {
  const trimmed = normalizeBridgeUrlInput(bridgeUrl);
  if (!trimmed) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(`${trimmed}/api/chat-mute`, {
      method: 'POST',
      headers: buildBridgeHeaders(trimmed, true),
      body: JSON.stringify({phoneKey, muted}),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function syncRoutesToLocalBridge(
  bridgeUrl: string | undefined,
  payload: {
    menuConfig: NoaMenuConfig;
    mediaPool?: NoaMediaItem[];
    version?: number;
  },
): Promise<{ok: boolean; endpoint: string; routesCount?: number; updatedAt?: string; error?: string}> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  const endpoint = `${trimmed}/api/routes/update`;
  if (!trimmed) {
    return {ok: false, endpoint, error: 'לא הוגדרה כתובת שרת מקומי'};
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: buildBridgeHeaders(trimmed, true),
      body: JSON.stringify({
        menuConfig: payload.menuConfig,
        ...(payload.mediaPool ? {mediaPool: payload.mediaPool} : {}),
        ...(typeof payload.version === 'number' ? {version: payload.version} : {}),
      }),
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        endpoint,
        error: `תשובה לא תקינה מהשרת המקומי (HTTP ${res.status})`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      routesCount?: number;
      updatedAt?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        endpoint,
        error: data.error || `שגיאת שרת מקומי HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      endpoint,
      routesCount: data.routesCount,
      updatedAt: data.updatedAt,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const httpsBlocked = isHttpsPageTargetingHttpLocal(trimmed);
    return {
      ok: false,
      endpoint,
      error: isTimeout
        ? 'תם הזמן לחיבור לשרת המקומי'
        : httpsBlocked
          ? 'נדרשת כתובת מנהרת HTTPS פעילה לסנכרון ישיר'
          : err instanceof Error
            ? err.message
            : 'השרת המקומי לא זמין',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function syncContactToLocalBridge(
  bridgeUrl: string | undefined,
  contact: WhatsappContactMemory,
): Promise<boolean> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  const safeKey = normalizePhoneKey(contact.phoneKey || contact.identity?.phoneKey || '');
  if (!trimmed || !safeKey || isHttpsPageTargetingHttpLocal(trimmed)) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${trimmed}/api/contacts/${encodeURIComponent(safeKey)}`, {
      method: 'POST',
      headers: buildBridgeHeaders(trimmed, true),
      body: JSON.stringify({
        ...contact,
        phoneKey: safeKey,
        identity: {
          ...contact.identity,
          phoneKey: safeKey,
          avatarUrl: sanitizeContactAvatarUrl(contact.identity?.avatarUrl),
        },
      }),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function resolveInquiriesOnLocalBridge(
  bridgeUrl: string | undefined,
  params: {inquiryIds?: string[]; phoneKeys?: string[]; status?: InquiryStatus},
): Promise<boolean> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  if (!trimmed || isHttpsPageTargetingHttpLocal(trimmed)) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(`${trimmed}/api/inquiries/resolve`, {
      method: 'POST',
      headers: buildBridgeHeaders(trimmed, true),
      body: JSON.stringify({
        inquiryIds: params.inquiryIds || [],
        phoneKeys: params.phoneKeys || [],
        status: params.status || 'done',
      }),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function reconcileJulieOnLocalBridge(
  bridgeUrl: string | undefined,
): Promise<boolean> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  if (!trimmed || isHttpsPageTargetingHttpLocal(trimmed)) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${trimmed}/api/contacts/reconcile-julie`, {
      method: 'POST',
      headers: buildBridgeHeaders(trimmed, true),
      body: JSON.stringify({canonicalPhoneKey: JULIE_CANONICAL_PHONE}),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchGroupIntakeStatus(
  bridgeUrl: string | undefined,
): Promise<GroupIntakeRuntimeSnapshot | null> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  if (!trimmed || isHttpsPageTargetingHttpLocal(trimmed)) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${trimmed}/api/group-intake/status`, {
      method: 'GET',
      headers: buildBridgeHeaders(trimmed, false),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as GroupIntakeRuntimeSnapshot & {ok?: boolean};
    if (!data || !Array.isArray(data.groups)) return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function triggerGroupIntakeCheckNow(
  bridgeUrl: string | undefined,
  limitCount = 50,
): Promise<{
  ok: boolean;
  skipped?: boolean;
  alreadyRunning?: boolean;
  queuedCount?: number;
  reason?: string;
  error?: string;
  scannedMessages?: number;
  enqueued?: number;
  snapshot?: GroupIntakeRuntimeSnapshot;
} | null> {
  const trimmed = resolveLocalBridgeUrl(bridgeUrl);
  if (!trimmed || isHttpsPageTargetingHttpLocal(trimmed)) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${trimmed}/api/group-intake/check-now`, {
      method: 'POST',
      headers: buildBridgeHeaders(trimmed, true),
      body: JSON.stringify({limit: limitCount}),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      ok: boolean;
      skipped?: boolean;
      alreadyRunning?: boolean;
      queuedCount?: number;
      reason?: string;
      error?: string;
      scannedMessages?: number;
      enqueued?: number;
      snapshot?: GroupIntakeRuntimeSnapshot;
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}


