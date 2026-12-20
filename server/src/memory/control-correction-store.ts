import crypto from 'node:crypto';
import type {
  ControlAuditEntry,
  ControlCorrectionRecord,
  ControlCorrectionSource,
  ControlCorrectionStatus,
  ControlCorrectionType,
} from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from './json-atomic.ts';
import { maskPhoneForAudit } from '../core/control-policy.ts';

const MAX_CORRECTIONS = 500;
const MAX_AUDIT_ENTRIES = 1000;

interface PersistedControlState {
  version: number;
  corrections: ControlCorrectionRecord[];
  processedActionIds: Record<string, { correctionId: string; action: string; timestamp: string }>;
  auditLog: ControlAuditEntry[];
}

export class ControlCorrectionStore {
  private readonly filePath: string;
  private corrections: ControlCorrectionRecord[] = [];
  private processedActionIds: Record<string, { correctionId: string; action: string; timestamp: string }> = {};
  private auditLog: ControlAuditEntry[] = [];
  private initialized = false;

  constructor(options: { dataDir: string }) {
    this.filePath = resolveSafePath(options.dataDir, 'control_corrections.json');
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedControlState>(this.filePath, {
      version: 1,
      corrections: [],
      processedActionIds: {},
      auditLog: [],
    });
    this.corrections = Array.isArray(loaded.corrections) ? loaded.corrections.slice(-MAX_CORRECTIONS) : [];
    this.processedActionIds =
      loaded.processedActionIds && typeof loaded.processedActionIds === 'object'
        ? loaded.processedActionIds
        : {};
    this.auditLog = Array.isArray(loaded.auditLog) ? loaded.auditLog.slice(-MAX_AUDIT_ENTRIES) : [];
    this.initialized = true;
  }

  list(status?: ControlCorrectionStatus): ControlCorrectionRecord[] {
    const items = status ? this.corrections.filter((c) => c.status === status) : [...this.corrections];
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(id: string): ControlCorrectionRecord | null {
    return this.corrections.find((c) => c.id === id) || null;
  }

  listAudit(limit = 100): ControlAuditEntry[] {
    return this.auditLog.slice(-Math.min(500, Math.max(1, limit))).reverse();
  }

  private pushAudit(rec: ControlCorrectionRecord | null, entry: Omit<ControlAuditEntry, 'timestamp'>): void {
    const fullEntry: ControlAuditEntry = {
      timestamp: new Date().toISOString(),
      action: entry.action,
      actor: entry.actor,
      ...(entry.actorMasked ? { actorMasked: entry.actorMasked } : {}),
      ...(entry.statusFrom ? { statusFrom: entry.statusFrom } : {}),
      ...(entry.statusTo ? { statusTo: entry.statusTo } : {}),
      ...(entry.actionId ? { actionId: entry.actionId } : {}),
      ...(entry.note ? { note: String(entry.note).slice(0, 300) } : {}),
    };
    if (rec) {
      rec.audit.push(fullEntry);
    }
    this.auditLog.push(fullEntry);
    if (this.auditLog.length > MAX_AUDIT_ENTRIES) {
      this.auditLog = this.auditLog.slice(-MAX_AUDIT_ENTRIES);
    }
  }

  async proposeCorrection(input: {
    source: ControlCorrectionSource;
    type: ControlCorrectionType;
    targetId: string;
    originalText: string;
    previousNormalization?: Record<string, unknown>;
    proposedNormalization?: Record<string, unknown>;
    reason: string;
    initialStatus?: 'PROPOSED' | 'MANUAL_REVIEW';
    actor?: string;
    actionId?: string;
  }): Promise<ControlCorrectionRecord> {
    await this.init();
    if (input.actionId && this.processedActionIds[input.actionId]) {
      const existing = this.get(this.processedActionIds[input.actionId].correctionId);
      if (existing) return existing;
    }

    const now = new Date().toISOString();
    const status: ControlCorrectionStatus =
      input.initialStatus === 'MANUAL_REVIEW' ? 'MANUAL_REVIEW' : 'PROPOSED';
    const record: ControlCorrectionRecord = {
      id: `corr_${crypto.randomBytes(5).toString('hex')}`,
      source: input.source,
      type: input.type,
      targetId: String(input.targetId || '').trim().slice(0, 120),
      originalText: String(input.originalText || '').slice(0, 2000),
      previousNormalization:
        input.previousNormalization && typeof input.previousNormalization === 'object'
          ? input.previousNormalization
          : {},
      proposedNormalization:
        input.proposedNormalization && typeof input.proposedNormalization === 'object'
          ? input.proposedNormalization
          : {},
      reason: String(input.reason || '').slice(0, 500),
      status,
      approvedBy: null,
      approvedAt: null,
      appliedAt: null,
      audit: [],
      createdAt: now,
      updatedAt: now,
    };

    const actor = input.actor || input.source;
    this.pushAudit(record, {
      action: 'correction_proposed',
      actor: actor === 'rami_training_line' ? 'rami_training_line' : input.source,
      actorMasked: actor.replace(/\D/g, '').length >= 7 ? maskPhoneForAudit(actor) : undefined,
      statusTo: status,
      actionId: input.actionId,
      note: `Correction drafted for target ${record.targetId} (${record.type})`,
    });

    this.corrections.push(record);
    if (this.corrections.length > MAX_CORRECTIONS) {
      this.corrections = this.corrections.slice(-MAX_CORRECTIONS);
    }
    if (input.actionId) {
      this.processedActionIds[input.actionId] = {
        correctionId: record.id,
        action: 'propose',
        timestamp: now,
      };
    }
    await this.flush();
    return record;
  }

  async approveCorrection(input: {
    id: string;
    approvedBy: string;
    explicitReference: string;
    actionId?: string;
    note?: string;
  }): Promise<{ ok: boolean; error?: string; record?: ControlCorrectionRecord }> {
    await this.init();
    const rec = this.get(input.id);
    if (!rec) return { ok: false, error: 'correction_not_found' };

    if (input.actionId && this.processedActionIds[input.actionId]) {
      return { ok: true, record: rec };
    }

    if (rec.status === 'APPLIED') {
      return { ok: false, error: 'correction_already_applied', record: rec };
    }
    if (rec.status === 'REJECTED') {
      return { ok: false, error: 'correction_rejected', record: rec };
    }
    if (rec.status !== 'PROPOSED' && rec.status !== 'MANUAL_REVIEW' && rec.status !== 'APPROVED') {
      return { ok: false, error: `invalid_status_${rec.status}`, record: rec };
    }

    // Explicit approval gate: vague "כן" or empty ref MUST be rejected.
    const ref = String(input.explicitReference || '').trim();
    const referencesId = ref.includes(rec.id);
    const exactProposed =
      typeof rec.proposedNormalization.text === 'string' &&
      rec.proposedNormalization.text.trim().length >= 3 &&
      ref.includes(rec.proposedNormalization.text.trim());
    if (!ref || /^(?:כן|מאשר|אוקיי|סבבה|בסדר|ok|yes)[.!?\s]*$/i.test(ref) || (!referencesId && !exactProposed)) {
      return {
        ok: false,
        error: 'explicit_reference_required',
        record: rec,
      };
    }

    const now = new Date().toISOString();
    const prevStatus = rec.status;
    rec.status = 'APPROVED';
    rec.approvedBy = maskPhoneForAudit(input.approvedBy) || 'rami_owner';
    rec.approvedAt = now;
    rec.updatedAt = now;

    this.pushAudit(rec, {
      action: 'correction_approved',
      actor: 'rami_owner',
      actorMasked: rec.approvedBy,
      statusFrom: prevStatus,
      statusTo: 'APPROVED',
      actionId: input.actionId,
      note: input.note || 'Explicit Rami approval recorded',
    });

    if (input.actionId) {
      this.processedActionIds[input.actionId] = {
        correctionId: rec.id,
        action: 'approve',
        timestamp: now,
      };
    }
    await this.flush();
    return { ok: true, record: rec };
  }

  async rejectCorrection(input: {
    id: string;
    actor: string;
    reason?: string;
    actionId?: string;
  }): Promise<{ ok: boolean; error?: string; record?: ControlCorrectionRecord }> {
    await this.init();
    const rec = this.get(input.id);
    if (!rec) return { ok: false, error: 'correction_not_found' };
    if (rec.status === 'APPLIED') {
      return { ok: false, error: 'cannot_reject_applied_correction', record: rec };
    }

    const now = new Date().toISOString();
    const prevStatus = rec.status;
    rec.status = 'REJECTED';
    rec.updatedAt = now;

    this.pushAudit(rec, {
      action: 'correction_rejected',
      actor: 'rami_owner',
      actorMasked: maskPhoneForAudit(input.actor) || 'rami_owner',
      statusFrom: prevStatus,
      statusTo: 'REJECTED',
      actionId: input.actionId,
      note: input.reason || 'Rejected by owner',
    });

    await this.flush();
    return { ok: true, record: rec };
  }

  async applyCorrection(input: {
    id: string;
    actor: string;
    actionId?: string;
    applyFn: (rec: ControlCorrectionRecord) => Promise<{ ok: boolean; note?: string; error?: string }>;
  }): Promise<{ ok: boolean; error?: string; record?: ControlCorrectionRecord }> {
    await this.init();
    const rec = this.get(input.id);
    if (!rec) return { ok: false, error: 'correction_not_found' };

    if (input.actionId && this.processedActionIds[input.actionId]) {
      return { ok: rec.status === 'APPLIED', record: rec };
    }

    if (rec.status !== 'APPROVED') {
      return {
        ok: false,
        error: rec.status === 'APPLIED' ? 'correction_already_applied' : 'explicit_rami_approval_required',
        record: rec,
      };
    }

    const now = new Date().toISOString();
    try {
      // Single-shot application: NO automatic retry on failure to avoid duplicates.
      const res = await input.applyFn(rec);
      if (res.ok) {
        rec.status = 'APPLIED';
        rec.appliedAt = now;
        rec.updatedAt = now;
        this.pushAudit(rec, {
          action: 'correction_applied',
          actor: 'control_apply',
          actorMasked: maskPhoneForAudit(input.actor) || 'admin',
          statusFrom: 'APPROVED',
          statusTo: 'APPLIED',
          actionId: input.actionId,
          note: res.note || `Applied to target ${rec.targetId}`,
        });
        if (input.actionId) {
          this.processedActionIds[input.actionId] = {
            correctionId: rec.id,
            action: 'apply',
            timestamp: now,
          };
        }
        await this.flush();
        return { ok: true, record: rec };
      }

      rec.status = 'FAILED';
      rec.updatedAt = now;
      this.pushAudit(rec, {
        action: 'correction_apply_failed',
        actor: 'control_apply',
        actorMasked: maskPhoneForAudit(input.actor) || 'admin',
        statusFrom: 'APPROVED',
        statusTo: 'FAILED',
        actionId: input.actionId,
        note: res.error || 'apply_handler_returned_false',
      });
      await this.flush();
      return { ok: false, error: res.error || 'apply_failed', record: rec };
    } catch (err) {
      rec.status = 'FAILED';
      rec.updatedAt = now;
      const msg = err instanceof Error ? err.message : 'apply_exception';
      this.pushAudit(rec, {
        action: 'correction_apply_failed',
        actor: 'control_apply',
        actorMasked: maskPhoneForAudit(input.actor) || 'admin',
        statusFrom: 'APPROVED',
        statusTo: 'FAILED',
        actionId: input.actionId,
        note: msg,
      });
      await this.flush();
      return { ok: false, error: msg, record: rec };
    }
  }

  countByStatus(): Record<ControlCorrectionStatus, number> {
    const counts: Record<ControlCorrectionStatus, number> = {
      PROPOSED: 0,
      MANUAL_REVIEW: 0,
      APPROVED: 0,
      APPLIED: 0,
      REJECTED: 0,
      FAILED: 0,
    };
    for (const c of this.corrections) {
      counts[c.status] = (counts[c.status] || 0) + 1;
    }
    return counts;
  }

  async flush(): Promise<void> {
    await writeJsonAtomic(this.filePath, {
      version: 1,
      corrections: this.corrections,
      processedActionIds: this.processedActionIds,
      auditLog: this.auditLog,
    });
  }
}
