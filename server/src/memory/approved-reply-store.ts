import type { ApprovedReplyRecord, ApprovedReplyStatus } from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from './json-atomic.ts';

const MAX_RECORDS = 1000;
const MAX_AUDIT = 2000;

interface ApprovedReplyAuditEntry {
  corrId: string;
  inquiryId: string;
  kind?: 'reply' | 'mark';
  mark?: '✅' | '👍';
  textSha256: string;
  status: ApprovedReplyStatus;
  errorCode?: string;
  messageId?: string;
  ts: string;
}

interface PersistedApprovedReplyState {
  version: number;
  records: Record<string, ApprovedReplyRecord>;
  audit: ApprovedReplyAuditEntry[];
}

export class ApprovedReplyStore {
  private readonly filePath: string;
  private records = new Map<string, ApprovedReplyRecord>();
  private audit: ApprovedReplyAuditEntry[] = [];
  private inFlight = new Set<string>();
  private initialized = false;

  constructor(options: { dataDir: string }) {
    this.filePath = resolveSafePath(options.dataDir, 'approved_replies.json');
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedApprovedReplyState>(this.filePath, {
      version: 1,
      records: {},
      audit: [],
    });
    this.records.clear();
    if (loaded.records && typeof loaded.records === 'object') {
      const entries = Object.entries(loaded.records).slice(-MAX_RECORDS);
      for (const [k, v] of entries) {
        if (v && typeof v === 'object' && v.corrId) {
          this.records.set(k, v);
        }
      }
    }
    this.audit = Array.isArray(loaded.audit) ? loaded.audit.slice(-MAX_AUDIT) : [];
    this.initialized = true;
  }

  getByCorrId(corrId: string): ApprovedReplyRecord | null {
    return this.records.get(corrId) || null;
  }

  isInFlight(corrId: string): boolean {
    return this.inFlight.has(corrId);
  }

  listAudit(limit = 100): ApprovedReplyAuditEntry[] {
    return this.audit.slice(-Math.min(500, Math.max(1, limit))).reverse();
  }

  private emitAudit(rec: ApprovedReplyRecord): void {
    const entry: ApprovedReplyAuditEntry = {
      corrId: rec.corrId,
      inquiryId: rec.inquiryId,
      ...(rec.kind ? { kind: rec.kind } : {}),
      ...(rec.mark ? { mark: rec.mark } : {}),
      textSha256: rec.textSha256,
      status: rec.status,
      ...(rec.errorCode ? { errorCode: rec.errorCode } : {}),
      ...(rec.messageId ? { messageId: rec.messageId } : {}),
      ts: new Date().toISOString(),
    };
    this.audit.push(entry);
    if (this.audit.length > MAX_AUDIT) {
      this.audit = this.audit.slice(-MAX_AUDIT);
    }
    // Redacted structured audit log: NO token, NO full phone, NO free message text.
    console.info(
      JSON.stringify({
        event: rec.kind === 'mark' ? 'approved_mark_audit' : 'approved_reply_audit',
        ...entry,
      }),
    );
  }

  private trimRecords(): void {
    if (this.records.size <= MAX_RECORDS) return;
    const excess = this.records.size - MAX_RECORDS;
    let removed = 0;
    for (const key of this.records.keys()) {
      this.records.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }

  async flush(): Promise<void> {
    if (!this.initialized) return;
    this.trimRecords();
    const recordsObj: Record<string, ApprovedReplyRecord> = {};
    for (const [k, v] of this.records.entries()) {
      recordsObj[k] = v;
    }
    await writeJsonAtomic(this.filePath, {
      version: 1,
      records: recordsObj,
      audit: this.audit.slice(-MAX_AUDIT),
    });
  }

  async createPending(input: {
    corrId: string;
    inquiryId: string;
    textSha256: string;
    approvedAt: string;
    expiresAt: string;
    kind?: 'reply' | 'mark';
    mark?: '✅' | '👍';
    sourceGroupId?: string;
    targetWaMessageId?: string;
  }): Promise<ApprovedReplyRecord> {
    await this.init();
    const now = new Date().toISOString();
    const rec: ApprovedReplyRecord = {
      corrId: input.corrId,
      inquiryId: input.inquiryId,
      textSha256: input.textSha256.toLowerCase(),
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.mark ? { mark: input.mark } : {}),
      ...(input.sourceGroupId ? { sourceGroupId: input.sourceGroupId } : {}),
      ...(input.targetWaMessageId ? { targetWaMessageId: input.targetWaMessageId } : {}),
      status: 'pending',
      approvedAt: input.approvedAt,
      expiresAt: input.expiresAt,
      createdAt: now,
      updatedAt: now,
    };
    this.inFlight.add(rec.corrId);
    this.records.set(rec.corrId, rec);
    this.emitAudit(rec);
    await this.flush();
    return rec;
  }

  async recordRejected(input: {
    corrId: string;
    inquiryId: string;
    textSha256: string;
    approvedAt: string;
    expiresAt: string;
    errorCode: string;
    kind?: 'reply' | 'mark';
    mark?: '✅' | '👍';
  }): Promise<ApprovedReplyRecord> {
    await this.init();
    const existing = this.records.get(input.corrId);
    if (existing) {
      return existing;
    }
    const now = new Date().toISOString();
    const rec: ApprovedReplyRecord = {
      corrId: input.corrId,
      inquiryId: input.inquiryId,
      textSha256: input.textSha256.toLowerCase(),
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.mark ? { mark: input.mark } : {}),
      status: 'rejected',
      approvedAt: input.approvedAt,
      expiresAt: input.expiresAt,
      createdAt: now,
      updatedAt: now,
      errorCode: input.errorCode,
    };
    this.records.set(rec.corrId, rec);
    this.emitAudit(rec);
    await this.flush();
    return rec;
  }

  async markSent(corrId: string, messageId?: string): Promise<ApprovedReplyRecord | null> {
    await this.init();
    this.inFlight.delete(corrId);
    const rec = this.records.get(corrId);
    if (!rec) return null;
    const now = new Date().toISOString();
    rec.status = 'sent';
    rec.sentAt = now;
    rec.updatedAt = now;
    if (messageId) rec.messageId = messageId;
    delete rec.errorCode;
    this.emitAudit(rec);
    await this.flush();
    return rec;
  }

  async markFailed(corrId: string, errorCode: string): Promise<ApprovedReplyRecord | null> {
    await this.init();
    this.inFlight.delete(corrId);
    const rec = this.records.get(corrId);
    if (!rec) return null;
    rec.status = 'failed';
    rec.updatedAt = new Date().toISOString();
    rec.errorCode = String(errorCode || 'send_failed').slice(0, 80);
    this.emitAudit(rec);
    await this.flush();
    return rec;
  }
}
