import type { ContactCircle, ContactMemoryDocument, ContactTurnRecord } from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from './json-atomic.ts';

export const JULIE_CANONICAL_PHONE = '972508898001';
export const JULIE_LINKED_LID = '174921535742203@lid';
export const JULIE_DISPLAY_NAME = 'Julie 🌸 (ג׳ולי)';

export const HAREL_BLOCKED_IDS = new Set([
  '261572232536250',
  '972505227724',
  '0505227724',
  '505227724',
]);

export function normalizePhoneKey(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.toLowerCase().endsWith('@g.us')) return s.toLowerCase();
  if (s.toLowerCase().startsWith('lid_')) {
    const digits = s.slice(4).replace(/\D/g, '');
    return digits ? `lid_${digits}` : '';
  }
  if (s.toLowerCase().endsWith('@lid')) {
    const digits = s.replace(/@.*/, '').replace(/\D/g, '');
    return digits ? `lid_${digits}` : '';
  }
  let digits = s.replace(/@.*/, '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('9720') && digits.length >= 12) {
    digits = `972${digits.slice(4)}`;
  } else if (digits.startsWith('05') && digits.length === 10) {
    digits = `972${digits.slice(1)}`;
  } else if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) {
    digits = `972${digits.slice(1)}`;
  } else if (digits.length === 9 && digits.startsWith('5')) {
    digits = `972${digits}`;
  }
  return digits.slice(0, 64);
}

export function isGroupJid(raw: string): boolean {
  return String(raw || '').trim().toLowerCase().endsWith('@g.us');
}

export function isHarelIdentifier(raw: string): boolean {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return false;
  const digits = cleaned.replace(/@.*/, '').replace(/\D/g, '');
  if (!digits) return false;
  if (HAREL_BLOCKED_IDS.has(digits)) return true;
  if (digits.endsWith('505227724')) return true;
  if (digits.includes('261572232536250')) return true;
  return false;
}

export function buildAliasCandidates(raw: string): string[] {
  const out = new Set<string>();
  const trimmed = String(raw || '').trim();
  if (!trimmed) return [];
  out.add(trimmed);
  const stripped = trimmed.replace(/@.*/, '').trim();
  if (stripped) out.add(stripped);
  const norm = normalizePhoneKey(trimmed);
  if (norm) out.add(norm);
  const digits = stripped.replace(/\D/g, '');
  if (digits) {
    out.add(digits);
    if (digits.startsWith('972') && digits.length === 12) {
      out.add(`0${digits.slice(3)}`);
    }
    if (trimmed.toLowerCase().endsWith('@lid') || trimmed.toLowerCase().startsWith('lid_')) {
      out.add(`lid_${digits}`);
      out.add(`${digits}@lid`);
    }
  }
  return Array.from(out).filter(Boolean).slice(0, 20);
}

function mergeIdentifiers(...groups: Array<string[] | undefined>): string[] {
  const out = new Set<string>();
  for (const g of groups) {
    if (!Array.isArray(g)) continue;
    for (const item of g) {
      const s = String(item || '').trim().slice(0, 120);
      if (s) out.add(s);
    }
  }
  return Array.from(out).slice(0, 30);
}

function sanitizeRole(raw: string | undefined, flags: { isHarel: boolean; isMom: boolean; isFriend: boolean }): ContactCircle {
  if (flags.isHarel) return 'blocked';
  if (flags.isMom) return 'family';
  if (flags.isFriend) return 'friend';
  const valid = new Set<ContactCircle>(['owner', 'customer', 'family', 'friend', 'blocked', 'unknown']);
  if (raw && valid.has(raw as ContactCircle)) return raw as ContactCircle;
  if (raw === 'business') return 'customer';
  return 'unknown';
}

function createEmptyContact(phoneKey: string, ownerUid: string): ContactMemoryDocument {
  const now = new Date().toISOString();
  const harel = isHarelIdentifier(phoneKey);
  return {
    ownerId: ownerUid,
    phoneKey,
    rawIdentifiers: buildAliasCandidates(phoneKey),
    identity: {
      phoneKey,
      rawIdentifiers: buildAliasCandidates(phoneKey),
      displayName: '',
      role: harel ? 'blocked' : isGroupJid(phoneKey) ? 'blocked' : 'unknown',
      tier: harel ? 'BLOCKED' : 'STANDARD',
      isMom: false,
      isFriend: false,
      isHarel: harel,
      isPersonalOnly: false,
    },
    business_context: {
      customerNo: '',
      companyName: '',
      sites: [],
      defaultUnloading: '',
      preferredBranch: '',
      openOrdersSummary: '',
      lastOrderAt: '',
    },
    personal_context: {
      relationshipNotes: '',
      preferences: '',
      toneRules: '',
      lastPersonalNoteAt: '',
    },
    conversation_state: {
      stage: 'ROOT',
      lastIntent: '',
      sharedLocation: null,
      lastSeenAt: now,
      messageCount: 0,
      muted: false,
    },
    recent_turns: [],
    createdAt: now,
    updatedAt: now,
  };
}

interface PersistedContactStore {
  version: number;
  contacts: Record<string, ContactMemoryDocument>;
}

export class ContactMemoryStore {
  private readonly filePath: string;
  private readonly ownerUid: string;
  private contacts = new Map<string, ContactMemoryDocument>();
  private initialized = false;

  constructor(options: { dataDir: string; ownerUid?: string }) {
    this.filePath = resolveSafePath(options.dataDir, 'contact_memory.json');
    this.ownerUid = String(options.ownerUid || 'workspace_owner').trim();
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedContactStore>(this.filePath, { version: 2, contacts: {} });
    const rawMap = loaded.contacts && typeof loaded.contacts === 'object' ? loaded.contacts : {};
    for (const [key, doc] of Object.entries(rawMap)) {
      if (doc && typeof doc === 'object') {
        this.contacts.set(key, doc);
      }
    }
    this.initialized = true;
  }

  find(keyOrAlias: string): ContactMemoryDocument | null {
    const raw = String(keyOrAlias || '').trim();
    if (!raw) return null;
    const norm = normalizePhoneKey(raw);
    if (norm && this.contacts.has(norm)) {
      return this.contacts.get(norm) || null;
    }
    const candidates = new Set(buildAliasCandidates(raw));
    for (const doc of this.contacts.values()) {
      if (doc.phoneKey === raw || doc.phoneKey === norm) return doc;
      if (doc.rawIdentifiers.some((id) => candidates.has(id))) return doc;
    }
    return null;
  }

  list(limit = 200): ContactMemoryDocument[] {
    return Array.from(this.contacts.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, Math.min(500, Math.max(1, limit)));
  }

  async upsert(input: {
    phoneKey: string;
    rawIdentifiers?: string[];
    displayName?: string;
    role?: string;
    tier?: string;
    isMom?: boolean;
    isFriend?: boolean;
    isHarel?: boolean;
    isPersonalOnly?: boolean;
    awaitingOwnerDictation?: boolean;
    ownerDictationStatus?: 'awaiting_owner_dictation' | 'allow_normal' | 'do_not_reply';
    ownerDictationText?: string;
    ownerDictationAt?: string;
    ownerDictationBy?: string;
    neutralAckSentAt?: string;
    business_context?: Partial<ContactMemoryDocument['business_context']>;
    personal_context?: Partial<ContactMemoryDocument['personal_context']>;
    conversation_state?: Partial<ContactMemoryDocument['conversation_state']>;
    turn?: ContactTurnRecord;
  }): Promise<ContactMemoryDocument> {
    await this.init();
    const incomingNorm = normalizePhoneKey(input.phoneKey);
    if (!incomingNorm) {
      throw new Error('Valid phoneKey is required');
    }

    const existing =
      this.find(incomingNorm) ||
      (input.rawIdentifiers || []).map((id) => this.find(id)).find(Boolean) ||
      null;

    // Prefer canonical phone key over @lid key when merging identities.
    let canonicalKey = incomingNorm;
    let supersededKey = '';
    if (existing) {
      if (!existing.phoneKey.startsWith('lid_') && incomingNorm.startsWith('lid_')) {
        canonicalKey = existing.phoneKey;
      } else if (existing.phoneKey.startsWith('lid_') && !incomingNorm.startsWith('lid_')) {
        canonicalKey = incomingNorm;
        supersededKey = existing.phoneKey;
      } else {
        canonicalKey = existing.phoneKey;
      }
    }

    const base = existing ? structuredClone(existing) : createEmptyContact(canonicalKey, this.ownerUid);
    const now = new Date().toISOString();

    const isHarel = Boolean(input.isHarel ?? base.identity.isHarel) || isHarelIdentifier(canonicalKey);
    const isMom = Boolean(input.isMom ?? base.identity.isMom);
    const isFriend = Boolean(input.isFriend ?? base.identity.isFriend);
    const role = sanitizeRole(input.role ?? base.identity.role, { isHarel, isMom, isFriend });
    const isPersonalOnly = Boolean(
      input.isPersonalOnly ??
      base.identity.isPersonalOnly ??
      (role === 'family' || role === 'friend'),
    );

    const mergedIds = mergeIdentifiers(
      base.rawIdentifiers,
      base.identity.rawIdentifiers,
      input.rawIdentifiers,
      buildAliasCandidates(input.phoneKey),
      buildAliasCandidates(canonicalKey),
    );

    base.phoneKey = canonicalKey;
    base.rawIdentifiers = mergedIds;
    base.identity = {
      phoneKey: canonicalKey,
      rawIdentifiers: mergedIds,
      displayName: String(input.displayName ?? base.identity.displayName ?? '').slice(0, 120),
      role,
      tier: String(input.tier ?? base.identity.tier ?? (isHarel ? 'BLOCKED' : 'STANDARD')).slice(0, 64),
      isMom,
      isFriend,
      isHarel,
      isPersonalOnly: isPersonalOnly || role === 'family' || role === 'friend',
      ...(input.awaitingOwnerDictation !== undefined
        ? { awaitingOwnerDictation: input.awaitingOwnerDictation }
        : base.identity.awaitingOwnerDictation !== undefined
          ? { awaitingOwnerDictation: base.identity.awaitingOwnerDictation }
          : {}),
      ...(input.ownerDictationStatus ?? base.identity.ownerDictationStatus
        ? { ownerDictationStatus: input.ownerDictationStatus ?? base.identity.ownerDictationStatus }
        : {}),
      ...(input.ownerDictationText ?? base.identity.ownerDictationText
        ? { ownerDictationText: String(input.ownerDictationText ?? base.identity.ownerDictationText).slice(0, 1000) }
        : {}),
      ...(input.ownerDictationAt ?? base.identity.ownerDictationAt
        ? { ownerDictationAt: input.ownerDictationAt ?? base.identity.ownerDictationAt }
        : {}),
      ...(input.ownerDictationBy ?? base.identity.ownerDictationBy
        ? { ownerDictationBy: input.ownerDictationBy ?? base.identity.ownerDictationBy }
        : {}),
      ...(input.neutralAckSentAt ?? base.identity.neutralAckSentAt
        ? { neutralAckSentAt: input.neutralAckSentAt ?? base.identity.neutralAckSentAt }
        : {}),
    };

    if (!base.identity.isPersonalOnly && input.business_context) {
      const mergedSites = Array.from(
        new Set([...(base.business_context.sites || []), ...(input.business_context.sites || [])]),
      ).slice(0, 30);
      base.business_context = {
        ...base.business_context,
        ...input.business_context,
        sites: mergedSites,
      };
    }

    if (input.personal_context) {
      base.personal_context = {
        ...base.personal_context,
        ...input.personal_context,
        lastPersonalNoteAt: input.personal_context.lastPersonalNoteAt || now,
      };
    }

    if (input.conversation_state) {
      base.conversation_state = {
        ...base.conversation_state,
        ...input.conversation_state,
        lastSeenAt: input.conversation_state.lastSeenAt || now,
      };
    }

    if (input.turn && input.turn.text.trim()) {
      base.recent_turns.push({
        role: input.turn.role === 'assistant' ? 'assistant' : 'user',
        text: input.turn.text.trim().slice(0, 2000),
        mediaSummary: input.turn.mediaSummary?.slice(0, 300),
        intent: input.turn.intent?.slice(0, 100),
        timestamp: input.turn.timestamp || now,
      });
      if (base.recent_turns.length > 40) {
        base.recent_turns = base.recent_turns.slice(-40);
      }
      base.conversation_state.messageCount += 1;
      base.conversation_state.lastSeenAt = now;
    }

    base.updatedAt = now;
    this.contacts.set(canonicalKey, base);
    if (supersededKey && supersededKey !== canonicalKey) {
      this.contacts.delete(supersededKey);
    }

    await this.flush();
    return base;
  }

  async setMuted(phoneKey: string, muted: boolean): Promise<ContactMemoryDocument> {
    return this.upsert({
      phoneKey,
      conversation_state: { muted },
    });
  }

  async reconcileJulie(): Promise<{ contact: ContactMemoryDocument; mergedKeys: string[] }> {
    await this.init();
    const mergedKeys: string[] = [];
    const collectedTurns: ContactTurnRecord[] = [];
    const collectedIds = new Set<string>([
      JULIE_CANONICAL_PHONE,
      '0508898001',
      JULIE_LINKED_LID,
      'lid_174921535742203',
      '174921535742203',
    ]);

    for (const [key, doc] of Array.from(this.contacts.entries())) {
      const matchesJulie =
        key === JULIE_CANONICAL_PHONE ||
        key.includes('174921535742203') ||
        doc.rawIdentifiers.some((id) => id.includes('174921535742203') || id.includes('972508898001'));
      if (matchesJulie) {
        collectedTurns.push(...(doc.recent_turns || []));
        for (const id of doc.rawIdentifiers) collectedIds.add(id);
        if (key !== JULIE_CANONICAL_PHONE) {
          this.contacts.delete(key);
          mergedKeys.push(key);
        }
      }
    }

    // Deduplicate merged turns chronologically.
    const uniqueTurns = Array.from(
      new Map(collectedTurns.map((t) => [`${t.timestamp}|${t.role}|${t.text}`, t])).values(),
    ).sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    const updated = await this.upsert({
      phoneKey: JULIE_CANONICAL_PHONE,
      rawIdentifiers: Array.from(collectedIds),
      displayName: JULIE_DISPLAY_NAME,
      role: 'family',
      tier: 'FAMILY_CORE',
      isMom: false,
      isFriend: false,
      isHarel: false,
      isPersonalOnly: true,
      personal_context: {
        relationshipNotes: 'אישי בלבד / משפחה — אם התאומים ניל ואדל (נולדו 27/01/2021). זמני שהות: שני 15:00, סופ״ש עד שבת 19:00.',
        toneRules: 'ימי שישי רגישים — תגובות רגועות, ענייניות, ללא ויכוחים וללא חשיפת מיקום ראמי. חסימה עסקית מוחלטת.',
        preferences: 'ענייני כספים ומשפטי מועברים ישירות לראמי.',
      },
      conversation_state: {
        stage: 'STAGE_4',
      },
    });

    updated.recent_turns = uniqueTurns.slice(-40);
    // Explicitly strip any business/Comax fields on personal-only card.
    updated.business_context = {
      customerNo: '',
      companyName: '',
      sites: [],
      defaultUnloading: '',
      preferredBranch: '',
      openOrdersSummary: '',
      lastOrderAt: '',
    };
    this.contacts.set(JULIE_CANONICAL_PHONE, updated);
    await this.flush();

    return { contact: updated, mergedKeys };
  }

  async recordOwnerDictation(input: {
    phoneKey: string;
    action: 'allow_normal' | 'do_not_reply';
    dictationText?: string;
    displayName?: string;
    role?: string;
    actor?: string;
  }): Promise<ContactMemoryDocument> {
    await this.init();
    const now = new Date().toISOString();
    const existing = this.find(input.phoneKey);
    const nextRole = input.role || (input.action === 'allow_normal' ? (existing?.identity.role === 'unknown' ? 'customer' : existing?.identity.role) : existing?.identity.role || 'unknown');
    return this.upsert({
      phoneKey: existing?.phoneKey || input.phoneKey,
      displayName: input.displayName ?? existing?.identity.displayName,
      role: nextRole,
      awaitingOwnerDictation: false,
      ownerDictationStatus: input.action,
      ownerDictationText: String(input.dictationText || '').slice(0, 1000),
      ownerDictationAt: now,
      ownerDictationBy: String(input.actor || 'ראמי').slice(0, 80),
      personal_context: input.dictationText
        ? {
            relationshipNotes: [existing?.personal_context.relationshipNotes, `[הכתבת ראמי] ${String(input.dictationText).slice(0, 400)}`]
              .filter(Boolean)
              .join(' | ')
              .slice(0, 1000),
          }
        : undefined,
    });
  }

  count(): number {
    return this.contacts.size;
  }

  async flush(): Promise<void> {
    const obj: Record<string, ContactMemoryDocument> = {};
    for (const [k, v] of this.contacts.entries()) {
      obj[k] = v;
    }
    await writeJsonAtomic(this.filePath, { version: 2, contacts: obj } satisfies PersistedContactStore);
  }
}
