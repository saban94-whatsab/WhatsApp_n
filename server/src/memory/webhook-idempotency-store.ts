import { readJsonFile, resolveSafePath, writeJsonAtomic } from './json-atomic.ts';

export type WebhookIdempotencyStatus = 'in_progress' | 'completed' | 'failed';

export interface WebhookIdempotencyRecord {
  messageId: string;
  status: WebhookIdempotencyStatus;
  attempts: number;
  leaseUntilMs: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  lastError?: string;
}

interface PersistedWebhookIdempotency {
  version: number;
  records: Record<string, WebhookIdempotencyRecord>;
}

const DEFAULT_LEASE_MS = 60_000;
const COMPLETED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_RECORDS = 5000;

export class WebhookIdempotencyStore {
  private readonly filePath: string;
  private readonly leaseMs: number;
  private records = new Map<string, WebhookIdempotencyRecord>();
  private initialized = false;
  private opQueue: Promise<unknown> = Promise.resolve();

  constructor(options: { dataDir: string; leaseMs?: number }) {
    this.filePath = resolveSafePath(options.dataDir, 'webhook_idempotency.json');
    this.leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(fn, fn);
    this.opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedWebhookIdempotency>(this.filePath, {
      version: 1,
      records: {},
    });
    const raw = loaded && typeof loaded.records === 'object' ? loaded.records : {};
    for (const [key, value] of Object.entries(raw)) {
      if (key && value && typeof value === 'object') {
        this.records.set(key, value);
      }
    }
    this.prune();
    this.initialized = true;
  }

  private prune(nowMs = Date.now()): void {
    for (const [id, rec] of this.records.entries()) {
      const updatedMs = Date.parse(rec.updatedAt) || 0;
      if (rec.status === 'completed' && nowMs - updatedMs > COMPLETED_TTL_MS) {
        this.records.delete(id);
      }
    }
    if (this.records.size > MAX_RECORDS) {
      const sorted = Array.from(this.records.entries()).sort((a, b) =>
        a[1].updatedAt.localeCompare(b[1].updatedAt),
      );
      const dropCount = this.records.size - MAX_RECORDS;
      for (let i = 0; i < dropCount; i += 1) {
        this.records.delete(sorted[i][0]);
      }
    }
  }

  async acquire(
    messageId: string,
    nowMs = Date.now(),
  ): Promise<
    | { acquired: true; record: WebhookIdempotencyRecord }
    | { acquired: false; reason: 'already_completed' | 'in_progress_active' | 'invalid_id' }
  > {
    const cleanId = String(messageId || '').trim().slice(0, 200);
    if (!cleanId) {
      return { acquired: false, reason: 'invalid_id' };
    }
    return this.runSerialized(async () => {
      await this.init();
      const existing = this.records.get(cleanId);
      const nowIso = new Date(nowMs).toISOString();

      if (existing) {
        if (existing.status === 'completed') {
          return { acquired: false, reason: 'already_completed' as const };
        }
        if (existing.status === 'in_progress' && existing.leaseUntilMs > nowMs) {
          return { acquired: false, reason: 'in_progress_active' as const };
        }
        // Failed or expired lease (crash recovery) -> safely re-acquire.
        const updated: WebhookIdempotencyRecord = {
          ...existing,
          status: 'in_progress',
          attempts: existing.attempts + 1,
          leaseUntilMs: nowMs + this.leaseMs,
          updatedAt: nowIso,
        };
        this.records.set(cleanId, updated);
        await this.flushUnlocked();
        return { acquired: true, record: structuredClone(updated) };
      }

      const created: WebhookIdempotencyRecord = {
        messageId: cleanId,
        status: 'in_progress',
        attempts: 1,
        leaseUntilMs: nowMs + this.leaseMs,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.records.set(cleanId, created);
      this.prune(nowMs);
      await this.flushUnlocked();
      return { acquired: true, record: structuredClone(created) };
    });
  }

  async complete(messageId: string, nowMs = Date.now()): Promise<void> {
    const cleanId = String(messageId || '').trim().slice(0, 200);
    if (!cleanId) return;
    await this.runSerialized(async () => {
      await this.init();
      const nowIso = new Date(nowMs).toISOString();
      const existing = this.records.get(cleanId);
      if (!existing) return;
      this.records.set(cleanId, {
        ...existing,
        status: 'completed',
        leaseUntilMs: 0,
        completedAt: nowIso,
        updatedAt: nowIso,
        lastError: undefined,
      });
      this.prune(nowMs);
      await this.flushUnlocked();
    });
  }

  async fail(messageId: string, errorMessage: string, nowMs = Date.now()): Promise<void> {
    const cleanId = String(messageId || '').trim().slice(0, 200);
    if (!cleanId) return;
    await this.runSerialized(async () => {
      await this.init();
      const nowIso = new Date(nowMs).toISOString();
      const existing = this.records.get(cleanId);
      if (!existing) return;
      this.records.set(cleanId, {
        ...existing,
        status: 'failed',
        leaseUntilMs: 0,
        updatedAt: nowIso,
        lastError: String(errorMessage || 'processing_failed').slice(0, 400),
      });
      await this.flushUnlocked();
    });
  }

  get(messageId: string): WebhookIdempotencyRecord | null {
    const rec = this.records.get(String(messageId || '').trim());
    return rec ? structuredClone(rec) : null;
  }

  count(): number {
    return this.records.size;
  }

  private async flushUnlocked(): Promise<void> {
    const obj: Record<string, WebhookIdempotencyRecord> = {};
    for (const [k, v] of this.records.entries()) {
      obj[k] = v;
    }
    await writeJsonAtomic(this.filePath, {
      version: 1,
      records: obj,
    } satisfies PersistedWebhookIdempotency);
  }

  async flush(): Promise<void> {
    await this.runSerialized(async () => {
      await this.flushUnlocked();
    });
  }
}
