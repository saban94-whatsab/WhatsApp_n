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
import {OperationType, db, handleFirestoreError} from '../firebase';
import {
  ContactKnowledgeItemDoc,
  KnowledgeCategory,
  KnowledgeSource,
  NoaSimulatorRunDoc,
} from '../types/knowledgeHub';
import {WhatsappContactMemory} from '../types/noaWorkspace';
import {sanitizeFirestorePayload} from './firestoreSanitizer';
import {
  formatDisplayPhone,
  normalizePhoneKey,
  sanitizeContactAvatarUrl,
} from './firestoreWorkspace';

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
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

export async function saveFullContactCardInFirestore(params: {
  uid: string;
  contact: WhatsappContactMemory;
}): Promise<WhatsappContactMemory> {
  const rawKey = params.contact.phoneKey || params.contact.identity.phoneKey;
  const normalized = normalizePhoneKey(rawKey) || rawKey;
  const safePhoneKey = sanitizeId(normalized);
  const path = `whatsapp_contacts/${safePhoneKey}`;
  const nowIso = new Date().toISOString();

  const role = params.contact.identity.role || 'business';
  const isMom = Boolean(params.contact.identity.isMom);
  const isFriend = Boolean(params.contact.identity.isFriend || role === 'friend');
  const isHarel = Boolean(params.contact.identity.isHarel || role === 'blocked');
  const isPersonal = isMom || isFriend || role === 'family' || role === 'friend';

  const nextRawIds = Array.from(
    new Set([
      ...(params.contact.rawIdentifiers || []),
      rawKey,
      safePhoneKey,
    ].filter(Boolean)),
  ).slice(0, 25);

  const safeDisplayName =
    String(params.contact.identity.displayName || formatDisplayPhone(safePhoneKey) || safePhoneKey)
      .trim()
      .slice(0, 120) || safePhoneKey;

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
        customerNo: String(params.contact.business_context.customerNo || '').slice(0, 64),
        companyName: String(params.contact.business_context.companyName || '').slice(0, 160),
        sites: (params.contact.business_context.sites || [])
          .map((s) => String(s || '').trim())
          .filter(Boolean)
          .slice(0, 30),
        defaultUnloading: String(params.contact.business_context.defaultUnloading || '').slice(0, 64),
        preferredBranch: String(params.contact.business_context.preferredBranch || '').slice(0, 120),
        openOrdersSummary: String(params.contact.business_context.openOrdersSummary || '').slice(0, 1500),
        lastOrderAt: String(params.contact.business_context.lastOrderAt || '').slice(0, 64),
      };

  const personalContext = isPersonal
    ? {
        relationshipNotes: String(params.contact.personal_context.relationshipNotes || '').slice(0, 1500),
        preferences: String(params.contact.personal_context.preferences || '').slice(0, 1000),
        toneRules: String(params.contact.personal_context.toneRules || '').slice(0, 600),
        lastPersonalNoteAt: String(
          params.contact.personal_context.lastPersonalNoteAt || nowIso,
        ).slice(0, 64),
      }
    : {
        relationshipNotes: '',
        preferences: '',
        toneRules: '',
        lastPersonalNoteAt: '',
      };

  const safeTurns = (params.contact.recent_turns || [])
    .filter((t) => Boolean(t?.text?.trim()))
    .slice(-30)
    .map((t) => ({
      role: t.role === 'assistant' ? 'assistant' : 'user',
      text: String(t.text || '').slice(0, 1200),
      mediaSummary: String(t.mediaSummary || '').slice(0, 240),
      timestamp: String(t.timestamp || nowIso).slice(0, 64),
    }));

  const rawSharedLoc = isPersonal ? null : params.contact.conversation_state.sharedLocation;
  const safeSharedLoc =
    rawSharedLoc &&
    typeof rawSharedLoc === 'object' &&
    typeof rawSharedLoc.lat === 'number' &&
    typeof rawSharedLoc.lng === 'number'
      ? sanitizeFirestorePayload({...rawSharedLoc})
      : null;

  const docFields = sanitizeFirestorePayload({
    rawIdentifiers: nextRawIds,
    identity: {
      phoneKey: safePhoneKey,
      rawIdentifiers: nextRawIds,
      displayName: safeDisplayName,
      role: isHarel ? 'blocked' : role,
      tier: String(
        params.contact.identity.tier ||
          (isMom ? 'FAMILY_CORE' : isFriend ? 'PERSONAL_FRIENDS' : 'BUSINESS'),
      ).slice(0, 64),
      isMom,
      isFriend,
      isHarel,
      avatarUrl: sanitizeContactAvatarUrl(params.contact.identity.avatarUrl),
    },
    business_context: businessContext,
    personal_context: personalContext,
    conversation_state: {
      stage: String(params.contact.conversation_state.stage || (isPersonal ? 'PERSONAL' : 'ROOT')).slice(0, 64),
      lastIntent: String(params.contact.conversation_state.lastIntent || '').slice(0, 120),
      sharedLocation: safeSharedLoc,
      lastSeenAt: String(params.contact.conversation_state.lastSeenAt || nowIso).slice(0, 64),
      messageCount: Math.max(0, Math.min(1000000, Math.round(params.contact.conversation_state.messageCount || 0))),
      isMuted: Boolean(params.contact.conversation_state.isMuted),
    },
    recent_turns: safeTurns,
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
        await updateDoc(ref, docFields);
      } catch (updateErr) {
        if (hasInvalidCreatedAt || hasStrayRootKey || hasStrayIdentityKey || hasWrongPhoneKey) {
          await deleteDoc(ref);
          await setDoc(
            ref,
            sanitizeFirestorePayload({
              ownerId: sanitizeId(params.uid),
              phoneKey: safePhoneKey,
              ...docFields,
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
          ...docFields,
          createdAt: serverTimestamp(),
        }),
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return {
    ...params.contact,
    phoneKey: safePhoneKey,
    ownerId: params.contact.ownerId || params.uid,
    rawIdentifiers: nextRawIds,
    identity: docFields.identity as WhatsappContactMemory['identity'],
    business_context: docFields.business_context as WhatsappContactMemory['business_context'],
    personal_context: docFields.personal_context as WhatsappContactMemory['personal_context'],
    conversation_state: docFields.conversation_state as WhatsappContactMemory['conversation_state'],
    recent_turns: safeTurns as WhatsappContactMemory['recent_turns'],
    updatedAtMs: Date.now(),
    source: 'firestore',
  };
}

export function subscribeContactKnowledgeItems(
  uid: string,
  isAdminUser: boolean,
  phoneKey: string,
  onData: (items: ContactKnowledgeItemDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const safePhoneKey = sanitizeId(phoneKey);
  const path = `whatsapp_contacts/${safePhoneKey}/knowledge_items`;
  const colRef = collection(db, 'whatsapp_contacts', safePhoneKey, 'knowledge_items');
  const q = isAdminUser
    ? query(colRef, limit(80))
    : query(colRef, where('ownerId', '==', uid), limit(80));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ContactKnowledgeItemDoc[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          contactPhoneKey: String(data.contactPhoneKey || safePhoneKey),
          scope: data.scope === 'personal' ? 'personal' : 'business',
          category: (['preference', 'site', 'product_rule', 'tone_rule', 'general'].includes(
            String(data.category),
          )
            ? String(data.category)
            : 'general') as KnowledgeCategory,
          title: String(data.title || ''),
          content: String(data.content || ''),
          source: (['manual', 'simulator', 'whatsapp'].includes(String(data.source))
            ? String(data.source)
            : 'manual') as KnowledgeSource,
          pinned: Boolean(data.pinned),
          createdAtMs: toMillis(data.createdAt) || Date.now(),
          updatedAtMs: toMillis(data.updatedAt) || Date.now(),
        };
      });
      items.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAtMs - a.updatedAtMs;
      });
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

export async function upsertContactKnowledgeItemInFirestore(params: {
  uid: string;
  item: ContactKnowledgeItemDoc;
}): Promise<void> {
  const safePhoneKey = sanitizeId(params.item.contactPhoneKey);
  const safeItemId = sanitizeId(params.item.id);
  const path = `whatsapp_contacts/${safePhoneKey}/knowledge_items/${safeItemId}`;
  const ref = doc(db, 'whatsapp_contacts', safePhoneKey, 'knowledge_items', safeItemId);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(
        ref,
        sanitizeFirestorePayload({
          category: params.item.category,
          title: params.item.title.trim().slice(0, 140),
          content: params.item.content.trim().slice(0, 1500),
          pinned: Boolean(params.item.pinned),
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      await setDoc(
        ref,
        sanitizeFirestorePayload({
          ownerId: sanitizeId(params.item.ownerId || params.uid),
          contactPhoneKey: safePhoneKey,
          scope: params.item.scope === 'personal' ? 'personal' : 'business',
          category: params.item.category,
          title: params.item.title.trim().slice(0, 140) || 'כלל ידע',
          content: params.item.content.trim().slice(0, 1500) || '-',
          source: params.item.source || 'manual',
          pinned: Boolean(params.item.pinned),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteContactKnowledgeItemInFirestore(
  phoneKey: string,
  itemId: string,
): Promise<void> {
  const safePhoneKey = sanitizeId(phoneKey);
  const safeItemId = sanitizeId(itemId);
  const path = `whatsapp_contacts/${safePhoneKey}/knowledge_items/${safeItemId}`;
  try {
    await deleteDoc(doc(db, 'whatsapp_contacts', safePhoneKey, 'knowledge_items', safeItemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeSimulatorRuns(
  uid: string,
  isAdminUser: boolean,
  onData: (runs: NoaSimulatorRunDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'noa_simulator_runs';
  const q = isAdminUser
    ? query(collection(db, path), limit(80))
    : query(collection(db, path), where('ownerId', '==', uid), limit(80));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: NoaSimulatorRunDoc[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          contactPhoneKey: String(data.contactPhoneKey || ''),
          contactName: String(data.contactName || ''),
          question: String(data.question || ''),
          answer: String(data.answer || ''),
          toolUsed: String(data.toolUsed || 'none'),
          memoryUsed: String(data.memoryUsed || ''),
          scope: data.scope === 'personal' ? 'personal' : 'business',
          confidence: Math.max(0, Math.min(100, Math.round(Number(data.confidence || 0)))),
          expectedStage: String(data.expectedStage || 'ROOT'),
          handoffRequired: Boolean(data.handoffRequired),
          handoffReason: String(data.handoffReason || ''),
          savedAsRule: Boolean(data.savedAsRule),
          createdAtMs: toMillis(data.createdAt) || Date.now(),
          updatedAtMs: toMillis(data.updatedAt) || Date.now(),
        };
      });
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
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

export async function createSimulatorRunInFirestore(params: {
  uid: string;
  run: NoaSimulatorRunDoc;
}): Promise<void> {
  const safeId = sanitizeId(params.run.id);
  const path = `noa_simulator_runs/${safeId}`;
  try {
    await setDoc(
      doc(db, 'noa_simulator_runs', safeId),
      sanitizeFirestorePayload({
        ownerId: sanitizeId(params.run.ownerId || params.uid),
        contactPhoneKey: String(params.run.contactPhoneKey || 'temp_customer').slice(0, 128),
        contactName: String(params.run.contactName || 'לקוח סימולציה').slice(0, 120),
        question: String(params.run.question || '').trim().slice(0, 2000) || '-',
        answer: String(params.run.answer || '').trim().slice(0, 4000) || '-',
        toolUsed: String(params.run.toolUsed || 'general_chat').slice(0, 120),
        memoryUsed: String(params.run.memoryUsed || '').slice(0, 500),
        scope: params.run.scope === 'personal' ? 'personal' : 'business',
        confidence: Math.max(0, Math.min(100, Math.round(params.run.confidence || 0))),
        expectedStage: String(params.run.expectedStage || 'ROOT').slice(0, 64),
        handoffRequired: Boolean(params.run.handoffRequired),
        handoffReason: String(params.run.handoffReason || '').slice(0, 300),
        savedAsRule: Boolean(params.run.savedAsRule),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markSimulatorRunSavedAsRuleInFirestore(
  runId: string,
  savedAsRule: boolean,
): Promise<void> {
  const safeId = sanitizeId(runId);
  const path = `noa_simulator_runs/${safeId}`;
  try {
    await updateDoc(
      doc(db, 'noa_simulator_runs', safeId),
      sanitizeFirestorePayload({
        savedAsRule,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
