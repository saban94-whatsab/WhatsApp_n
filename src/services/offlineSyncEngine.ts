import {
  ContactKnowledgeItemDoc,
  NoaSimulatorRunDoc,
  OutboxMutationItem,
  OutboxMutationType,
  SavePipelineResult,
  SyncStatusSnapshot,
  SyncStepStatus,
} from '../types/knowledgeHub';
import {WhatsappContactMemory} from '../types/noaWorkspace';

const DB_NAME = 'noa_rami_pwa_db';
const DB_VERSION = 1;
const STORE_CONTACTS = 'contacts';
const STORE_KNOWLEDGE = 'knowledge_items';
const STORE_SIMULATOR = 'simulator_runs';
const STORE_OUTBOX = 'sync_outbox';
const META_LAST_SYNC_KEY = 'noa_last_successful_sync_ms';

type OutboxCloudExecutor = (item: OutboxMutationItem) => Promise<void>;

let dbPromise: Promise<IDBDatabase | null> | null = null;
let lastSuccessfulSyncAtMs: number | null = (() => {
  try {
    const raw = localStorage.getItem(META_LAST_SYNC_KEY);
    const num = raw ? Number(raw) : NaN;
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
})();
let lastErrorMsg: string | null = null;
let isFlushingFlag = false;

const listeners = new Set<(snap: SyncStatusSnapshot) => void>();

// Fallback in-memory stores if IndexedDB is restricted in incognito/sandbox
const memoryFallback: Record<string, Map<string, unknown>> = {
  contacts: new Map<string, unknown>(),
  knowledge_items: new Map<string, unknown>(),
  simulator_runs: new Map<string, unknown>(),
  sync_outbox: new Map<string, unknown>(),
};

function getFallbackMap<T>(storeName: string): Map<string, T> | undefined {
  return memoryFallback[storeName] as Map<string, T> | undefined;
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_CONTACTS)) {
            db.createObjectStore(STORE_CONTACTS, {keyPath: 'phoneKey'});
          }
          if (!db.objectStoreNames.contains(STORE_KNOWLEDGE)) {
            db.createObjectStore(STORE_KNOWLEDGE, {keyPath: 'id'});
          }
          if (!db.objectStoreNames.contains(STORE_SIMULATOR)) {
            db.createObjectStore(STORE_SIMULATOR, {keyPath: 'id'});
          }
          if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
            db.createObjectStore(STORE_OUTBOX, {keyPath: 'id'});
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

async function idbPut<T>(storeName: string, record: T): Promise<void> {
  const memMap = getFallbackMap<T>(storeName);
  const key =
    (record as Record<string, unknown>).id || (record as Record<string, unknown>).phoneKey;
  if (memMap && typeof key === 'string') {
    memMap.set(key, record);
  }

  const db = await openIdb();
  if (!db) return;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openIdb();
  if (!db) {
    const memMap = getFallbackMap<T>(storeName);
    return memMap?.get(key);
  }

  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
  });
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const memMap = getFallbackMap<unknown>(storeName);
  memMap?.delete(key);

  const db = await openIdb();
  if (!db) return;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed'));
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openIdb();
  if (!db) {
    const memMap = getFallbackMap<T>(storeName);
    return memMap ? Array.from(memMap.values()) : [];
  }

  return new Promise<T[]>((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
    req.onerror = () => {
      const memMap = getFallbackMap<T>(storeName);
      resolve(memMap ? Array.from(memMap.values()) : []);
    };
  });
}

export async function getAllLocalContacts(): Promise<WhatsappContactMemory[]> {
  const items = await idbGetAll<WhatsappContactMemory>(STORE_CONTACTS);
  return items.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
}

export async function putLocalContact(contact: WhatsappContactMemory): Promise<void> {
  await idbPut(STORE_CONTACTS, {
    ...contact,
    updatedAtMs: contact.updatedAtMs || Date.now(),
  });
}

export async function removeLocalContact(phoneKey: string): Promise<void> {
  if (!phoneKey) return;
  await idbDelete(STORE_CONTACTS, phoneKey);
}

export async function removeOutboxMutationsForPhoneKeys(
  phoneKeys: string[],
  options?: {types?: OutboxMutationType[]},
): Promise<number> {
  const targetSet = new Set(phoneKeys.map((k) => String(k || '').trim()).filter(Boolean));
  if (targetSet.size === 0) return 0;
  const typeSet = options?.types ? new Set(options.types) : null;
  const queue = await getOutboxQueue();
  let removed = 0;
  for (const item of queue) {
    if (!targetSet.has(String(item.targetPhoneKey || '').trim())) continue;
    if (typeSet && !typeSet.has(item.type)) continue;
    await idbDelete(STORE_OUTBOX, item.id);
    removed += 1;
  }
  if (removed > 0) {
    await emitSnapshot();
  }
  return removed;
}

export async function cacheCloudContactsLocally(contacts: WhatsappContactMemory[]): Promise<void> {
  for (const c of contacts.slice(0, 120)) {
    if (c.phoneKey) {
      await idbPut(STORE_CONTACTS, c);
    }
  }
}

export async function getAllLocalKnowledgeItems(
  phoneKey?: string,
): Promise<ContactKnowledgeItemDoc[]> {
  const items = await idbGetAll<ContactKnowledgeItemDoc>(STORE_KNOWLEDGE);
  const filtered = phoneKey ? items.filter((i) => i.contactPhoneKey === phoneKey) : items;
  return filtered.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAtMs - a.updatedAtMs;
  });
}

export async function putLocalKnowledgeItem(item: ContactKnowledgeItemDoc): Promise<void> {
  await idbPut(STORE_KNOWLEDGE, item);
}

export async function removeLocalKnowledgeItem(itemId: string): Promise<void> {
  await idbDelete(STORE_KNOWLEDGE, itemId);
}

export async function getAllLocalSimulatorRuns(): Promise<NoaSimulatorRunDoc[]> {
  const items = await idbGetAll<NoaSimulatorRunDoc>(STORE_SIMULATOR);
  return items.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function putLocalSimulatorRun(run: NoaSimulatorRunDoc): Promise<void> {
  await idbPut(STORE_SIMULATOR, run);
}

export async function getOutboxQueue(): Promise<OutboxMutationItem[]> {
  const items = await idbGetAll<OutboxMutationItem>(STORE_OUTBOX);
  return items.sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export async function getSyncStatusSnapshot(): Promise<SyncStatusSnapshot> {
  const outbox = await getOutboxQueue();
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  return {
    isOnline,
    pendingCount: outbox.length,
    outbox,
    lastSuccessfulSyncAtMs,
    lastError: lastErrorMsg,
    isFlushing: isFlushingFlag,
  };
}

async function emitSnapshot() {
  if (listeners.size === 0) return;
  const snap = await getSyncStatusSnapshot();
  for (const cb of listeners) {
    cb(snap);
  }
}

export function subscribeSyncStatus(cb: (snap: SyncStatusSnapshot) => void): () => void {
  listeners.add(cb);
  void getSyncStatusSnapshot().then((snap) => cb(snap));
  return () => {
    listeners.delete(cb);
  };
}

function recordSuccessfulSync() {
  const now = Date.now();
  lastSuccessfulSyncAtMs = now;
  lastErrorMsg = null;
  try {
    localStorage.setItem(META_LAST_SYNC_KEY, String(now));
  } catch {
    // Ignore storage quota warnings
  }
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('unavailable') ||
    msg.includes('deadline') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  );
}

export async function saveLocalThenCloud(params: {
  type: OutboxMutationType;
  targetPhoneKey: string;
  label: string;
  payload: Record<string, unknown>;
  writeLocal: () => Promise<void>;
  verifyLocal: () => Promise<boolean>;
  syncCloud: () => Promise<void>;
  onStep?: (step: SyncStepStatus) => void;
}): Promise<SavePipelineResult> {
  const mutationId = `mut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const now = Date.now();

  params.onStep?.('saving_local');
  try {
    await params.writeLocal();
    const outboxItem: OutboxMutationItem = {
      id: mutationId,
      type: params.type,
      targetPhoneKey: params.targetPhoneKey,
      label: params.label,
      payload: params.payload,
      status: 'queued',
      attempts: 0,
      createdAtMs: now,
      updatedAtMs: now,
    };
    await idbPut(STORE_OUTBOX, outboxItem);
    const verified = await params.verifyLocal();
    if (!verified) {
      throw new Error('אימות השמירה המקומית במכשיר נכשל');
    }
  } catch (localErr) {
    const msg = localErr instanceof Error ? localErr.message : 'שגיאה בשמירה המקומית';
    lastErrorMsg = msg;
    params.onStep?.('error');
    await emitSnapshot();
    return {
      ok: false,
      localSaved: false,
      cloudSynced: false,
      queuedForRetry: false,
      message: 'השמירה המקומית נכשלה — לא ניתן להמשיך',
      error: msg,
    };
  }

  await emitSnapshot();
  params.onStep?.('uploading_cloud');

  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  if (!isOnline) {
    const queued = await idbGet<OutboxMutationItem>(STORE_OUTBOX, mutationId);
    if (queued) {
      await idbPut(STORE_OUTBOX, {
        ...queued,
        status: 'pending_retry',
        attempts: 1,
        lastError: 'אין חיבור רשת כרגע',
        updatedAtMs: Date.now(),
      });
    }
    params.onStep?.('queued_offline');
    await emitSnapshot();
    return {
      ok: true,
      localSaved: true,
      cloudSynced: false,
      queuedForRetry: true,
      message: 'אין רשת כרגע — נשמר במכשיר ויעלה אוטומטית',
    };
  }

  try {
    await params.syncCloud();
    await idbDelete(STORE_OUTBOX, mutationId);
    recordSuccessfulSync();
    params.onStep?.('synced');
    await emitSnapshot();
    return {
      ok: true,
      localSaved: true,
      cloudSynced: true,
      queuedForRetry: false,
      message: 'נשמר במכשיר ובענן',
    };
  } catch (cloudErr) {
    const msg = cloudErr instanceof Error ? cloudErr.message : String(cloudErr || 'שגיאת סנכרון');
    lastErrorMsg = msg;
    const queued = await idbGet<OutboxMutationItem>(STORE_OUTBOX, mutationId);

    if (isLikelyNetworkError(cloudErr)) {
      if (queued) {
        await idbPut(STORE_OUTBOX, {
          ...queued,
          status: 'pending_retry',
          attempts: 1,
          lastError: msg,
          updatedAtMs: Date.now(),
        });
      }
      params.onStep?.('queued_offline');
      await emitSnapshot();
      return {
        ok: true,
        localSaved: true,
        cloudSynced: false,
        queuedForRetry: true,
        message: 'אין רשת כרגע — נשמר במכשיר ויעלה אוטומטית',
      };
    }

    if (queued) {
      await idbPut(STORE_OUTBOX, {
        ...queued,
        status: 'failed',
        attempts: 1,
        lastError: msg,
        updatedAtMs: Date.now(),
      });
    }
    params.onStep?.('error');
    await emitSnapshot();
    return {
      ok: false,
      localSaved: true,
      cloudSynced: false,
      queuedForRetry: false,
      message: 'נשמר מקומית אך נדחה בענן — בדוק הרשאות או נתונים',
      error: msg,
    };
  }
}

export async function flushSyncOutbox(
  executor: OutboxCloudExecutor,
  targetMutationId?: string,
): Promise<{flushed: number; remaining: number; lastError: string | null}> {
  if (isFlushingFlag) {
    const queue = await getOutboxQueue();
    return {flushed: 0, remaining: queue.length, lastError: lastErrorMsg};
  }

  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  if (!isOnline) {
    const queue = await getOutboxQueue();
    return {flushed: 0, remaining: queue.length, lastError: 'אין חיבור רשת כרגע'};
  }

  isFlushingFlag = true;
  await emitSnapshot();

  let flushed = 0;
  try {
    const queue = await getOutboxQueue();
    const candidates = targetMutationId
      ? queue.filter((item) => item.id === targetMutationId)
      : queue;

    for (const item of candidates) {
      await idbPut(STORE_OUTBOX, {
        ...item,
        status: 'syncing',
        updatedAtMs: Date.now(),
      });
      await emitSnapshot();

      try {
        await executor(item);
        await idbDelete(STORE_OUTBOX, item.id);
        recordSuccessfulSync();
        flushed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || 'שגיאת סנכרון');
        lastErrorMsg = msg;
        await idbPut(STORE_OUTBOX, {
          ...item,
          status: isLikelyNetworkError(err) ? 'pending_retry' : 'failed',
          attempts: (item.attempts || 0) + 1,
          lastError: msg,
          updatedAtMs: Date.now(),
        });
      }
      await emitSnapshot();
    }
  } finally {
    isFlushingFlag = false;
    await emitSnapshot();
  }

  const remaining = (await getOutboxQueue()).length;
  return {flushed, remaining, lastError: lastErrorMsg};
}

export async function verifyLocalRecordExists(
  store: 'contacts' | 'knowledge_items' | 'simulator_runs',
  key: string,
): Promise<boolean> {
  const found = await idbGet<Record<string, unknown>>(store, key);
  return Boolean(found);
}
