import crypto from 'node:crypto';
import type { Response } from 'express';
import type {
  ChatMessageRecord,
  InquiryRecord,
  OrderMonitorRecord,
  NormalizedOrderLine,
} from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from './json-atomic.ts';
import {
  deriveStableRecordId,
  isPrivateNonBusinessRole,
  isSuspiciousLegacyMonitorRecord,
} from '../core/intake-hygiene.ts';

const MAX_MONITORS = 500;
const MAX_MESSAGES = 2000;
const MAX_INQUIRIES = 500;

export const LEGACY_BACKFILL_REVIEW_REASON = 'שיוך לקוח לא מאומת — ממתין לתיקון ולאימות מול הודעה מקורית';
const KNOWN_DEPOSIT_SKUS_SET = new Set(['60002', '60004', '60006', '60060']);

export interface ComaxGateResult {
  allowed: boolean;
  missingFields: string[];
}

export function evaluateComaxApprovalGate(rec: Partial<OrderMonitorRecord>): ComaxGateResult {
  const missing: string[] = [];
  if (rec.customerMatchStatus !== 'matched' || !String(rec.customerNo || '').trim()) {
    missing.push('שיוך לקוח ודאי עם מספר לקוח חסר');
  }
  const lines = Array.isArray(rec.normalizedLines) ? rec.normalizedLines : [];
  const validProductLines = lines.filter(
    (l) =>
      l.status === 'OK' &&
      Boolean(l.sku) &&
      !KNOWN_DEPOSIT_SKUS_SET.has(String(l.sku)) &&
      !/הובל|מנוף/.test(String(l.normalized_desc || '')),
  );
  if (validProductLines.length === 0) {
    missing.push('חסרה לפחות שורת מוצר אחת מאומתת');
  }
  const unrec = Array.isArray(rec.unrecognizedItems) ? rec.unrecognizedItems : [];
  if (unrec.length > 0 || lines.some((l) => l.status === 'MANUAL_REVIEW')) {
    missing.push('קיימים פריטים לא מזוהים או שורות לבדיקה ידנית');
  }
  if (!String(rec.address || '').trim()) {
    missing.push('כתובת אתר חסרה');
  }
  if (rec.possibleDuplicateOf) {
    missing.push('חשד לכפילות תוכן פתוח');
  }
  if (rec.possibleUpdateOf) {
    missing.push('חשד לעדכון של הזמנה קודמת');
  }
  if (rec.splitSuspect) {
    missing.push('חשד לפיצול הודעה (אותו מק״ט בכמויות עולות)');
  }
  if (rec.duplicateSkuLines) {
    missing.push('קיימות שורות מק״ט כפולות לא מאוחדות');
  }
  if (rec.suspiciousUnitLines) {
    missing.push('קיימות שורות עם יחידת מידה חשודה');
  }
  if (rec.intakeType === 'inquiry' || rec.kind === 'inquiry') {
    missing.push('רשומת פנייה ללא הזמנה אינה מקודמת לקומקס');
  }
  if (rec.intakeType === 'internal_note' || rec.isInternalRecord) {
    missing.push('רשומה פנימית אינה הזמנת לקוח');
  }
  if (rec.intakeType === 'delivery_share') {
    missing.push('רשומת שיתוף/תעודה אינה הזמנה לקומקס');
  }
  if (rec.isDepositOnly) {
    missing.push('שורת פיקדון בלבד ללא מוצרים אינה הזמנה');
  }
  return {
    allowed: missing.length === 0,
    missingFields: missing,
  };
}

interface PersistedMonitorState {
  version: number;
  monitors: OrderMonitorRecord[];
  messages: ChatMessageRecord[];
  inquiries: InquiryRecord[];
}

export class OrderMonitorStore {
  private readonly filePath: string;
  private monitors: OrderMonitorRecord[] = [];
  private messages: ChatMessageRecord[] = [];
  private inquiries: InquiryRecord[] = [];
  private sseClients = new Set<Response>();
  private initialized = false;

  constructor(options: { dataDir: string }) {
    this.filePath = resolveSafePath(options.dataDir, 'order_monitors_state.json');
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedMonitorState>(this.filePath, {
      version: 2,
      monitors: [],
      messages: [],
      inquiries: [],
    });
    this.monitors = Array.isArray(loaded.monitors) ? loaded.monitors.slice(-MAX_MONITORS) : [];
    this.messages = Array.isArray(loaded.messages) ? loaded.messages.slice(-MAX_MESSAGES) : [];
    this.inquiries = Array.isArray(loaded.inquiries) ? loaded.inquiries.slice(-MAX_INQUIRIES) : [];
    this.initialized = true;
    const quarantined = this.applyLegacyBackfillQuarantineInMemory();
    if (quarantined > 0) {
      await this.flush();
    }
  }

  private applyLegacyBackfillQuarantineInMemory(): number {
    let touched = 0;
    const now = new Date().toISOString();
    for (const m of this.monitors) {
      if (m.status === 'comax_recorded' || m.status === 'closed') continue;
      const isGroupBackfill = Boolean(m.sourceGroupId || m.sourceChannel === 'whatsapp_group');
      const missingStatus = isGroupBackfill && !m.customerMatchStatus;
      const invalidApproved =
        isGroupBackfill && m.status === 'approved_for_comax' && !evaluateComaxApprovalGate(m).allowed;
      const suspectCheck = isSuspiciousLegacyMonitorRecord(m);
      if (missingStatus || invalidApproved || suspectCheck.suspect) {
        if (!m.customerMatchStatus) m.customerMatchStatus = 'unmatched';
        if (!m.matchSource) m.matchSource = 'none';
        if (m.customerMatchStatus !== 'matched' && m.customerNo) {
          m.customerNo = '';
        }
        if (m.status === 'approved_for_comax') m.status = 'pending_rami_approval';
        m.intakeStatus = 'MANUAL_REVIEW';
        m.needsApproval = true;
        if (!m.quarantined || !m.legacySuspect) {
          m.legacySuspect = true;
          m.quarantined = true;
          m.quarantineReason = suspectCheck.reason || (invalidApproved ? 'invalid_approved_for_comax' : 'missing_match_status');
          touched += 1;
        }
        const fields = new Set<string>(Array.isArray(m.missingFields) ? m.missingFields : []);
        fields.add(LEGACY_BACKFILL_REVIEW_REASON);
        m.missingFields = Array.from(fields);
        m.approvalReason = m.missingFields.join(' | ');
        m.updatedAt = now;
      }
    }
    for (const inq of this.inquiries) {
      const suspect =
        isPrivateNonBusinessRole(inq.senderRole) ||
        inq.scope === 'personal' ||
        /BEGIN:VCARD|תמלול\s*מלא|פריטים\s*וכמויות/i.test(`${inq.displayName || ''} ${inq.senderName || ''}`);
      if (suspect && (!inq.quarantined || !inq.legacySuspect)) {
        inq.legacySuspect = true;
        inq.quarantined = true;
        inq.quarantineReason = isPrivateNonBusinessRole(inq.senderRole) || inq.scope === 'personal'
          ? 'private_or_personal_role'
          : 'vcard_or_transcription_header';
        touched += 1;
      }
    }
    return touched;
  }

  getQuarantineCounts(): {
    monitorsTotal: number;
    monitorsQuarantined: number;
    inquiriesTotal: number;
    inquiriesQuarantined: number;
  } {
    return {
      monitorsTotal: this.monitors.length,
      monitorsQuarantined: this.monitors.filter((m) => Boolean(m.quarantined || m.legacySuspect)).length,
      inquiriesTotal: this.inquiries.length,
      inquiriesQuarantined: this.inquiries.filter((i) => Boolean(i.quarantined || i.legacySuspect)).length,
    };
  }

  async quarantineLegacyBackfillMonitors(): Promise<{
    total: number;
    quarantined: number;
    counts: ReturnType<OrderMonitorStore['getQuarantineCounts']>;
  }> {
    await this.init();
    const quarantined = this.applyLegacyBackfillQuarantineInMemory();
    if (quarantined > 0) {
      await this.flush();
    }
    return { total: this.monitors.length, quarantined, counts: this.getQuarantineCounts() };
  }

  // --- SSE streaming ---
  addSseClient(res: Response): () => void {
    this.sseClients.add(res);
    return () => {
      this.sseClients.delete(res);
    };
  }

  broadcast(event: string, payload: unknown): void {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of Array.from(this.sseClients)) {
      if (client.writableEnded) {
        this.sseClients.delete(client);
        continue;
      }
      client.write(chunk);
    }
  }

  // --- Order Monitors ---
  listMonitors(limit = 100): OrderMonitorRecord[] {
    return [...this.monitors]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, Math.min(300, Math.max(1, limit)));
  }

  getMonitor(id: string): OrderMonitorRecord | null {
    return this.monitors.find((m) => m.id === id) || null;
  }

  findMonitorByWaMessageId(waMessageId: string): OrderMonitorRecord | null {
    const id = String(waMessageId || '').trim();
    if (!id) return null;
    return (
      this.monitors.find(
        (m) =>
          m.waMessageId === id ||
          m.sourceMessageId === id ||
          (Array.isArray(m.mergedWaMessageIds) && m.mergedWaMessageIds.includes(id)),
      ) || null
    );
  }

  async upsertMonitor(input: Omit<OrderMonitorRecord, 'id' | 'createdAt' | 'updatedAt' | 'resolved' | 'comaxOrderNumber' | 'inquiryNote'> & {
    id?: string;
    comaxOrderNumber?: string;
    inquiryNote?: string;
    sourceMessageId?: string;
    waMessageId?: string;
    resolved?: boolean;
  }): Promise<OrderMonitorRecord> {
    await this.init();
    const now = new Date().toISOString();
    const lookupWaId = input.waMessageId || input.sourceMessageId || '';
    const derived = deriveStableRecordId('ord', {
      waMessageId: lookupWaId,
      chatId: input.chatId || input.sourceGroupId || input.customerPhone,
      timestamp: input.receivedAt || '',
      text: input.rawRequestText,
    });
    const resolvedId = input.id || derived.id;
    const existingById = this.monitors.find((m) => m.id === resolvedId) || null;
    const existingBySource =
      !existingById && lookupWaId
        ? this.monitors.find((m) => m.sourceMessageId === lookupWaId || m.waMessageId === lookupWaId)
        : null;
    const existing = existingById || existingBySource;
    if (existing) {
      const mergedIds = Array.from(
        new Set([
          ...(Array.isArray(existing.mergedWaMessageIds) ? existing.mergedWaMessageIds : []),
          ...(existing.waMessageId ? [existing.waMessageId] : []),
          ...(Array.isArray(input.mergedWaMessageIds) ? input.mergedWaMessageIds : []),
          ...(lookupWaId ? [lookupWaId] : []),
        ].filter(Boolean)),
      );
      Object.assign(existing, input, {
        id: existing.id,
        waMessageId: existing.waMessageId || lookupWaId || undefined,
        sourceMessageId: existing.sourceMessageId || lookupWaId || undefined,
        ...(mergedIds.length > 0 ? { mergedWaMessageIds: mergedIds } : {}),
        updatedAt: now,
      });
      await this.flush();
      this.broadcast('order_monitor', existing);
      return existing;
    }

    const record: OrderMonitorRecord = {
      id: resolvedId,
      status: input.status,
      kind: input.kind,
      customerPhone: input.customerPhone,
      customerName: input.customerName,
      ...(input.contactPhoneMasked ? { contactPhoneMasked: input.contactPhoneMasked } : {}),
      ...(input.customerNo ? { customerNo: input.customerNo } : {}),
      ...(input.companyName ? { companyName: input.companyName } : {}),
      customerMatchStatus: input.customerMatchStatus || 'unmatched',
      ...(input.customerMatchSource ? { customerMatchSource: input.customerMatchSource } : {}),
      matchSource: input.matchSource || 'none',
      ...(input.candidateCustomers ? { candidateCustomers: input.candidateCustomers } : {}),
      chatId: input.chatId,
      sourceGroupId: input.sourceGroupId,
      ...(input.sourceGroupName ? { sourceGroupName: input.sourceGroupName } : {}),
      ...(input.sourceChannel ? { sourceChannel: input.sourceChannel } : {}),
      ...(lookupWaId ? { waMessageId: lookupWaId, sourceMessageId: lookupWaId } : {}),
      ...(input.senderName ? { senderName: input.senderName } : {}),
      ...(input.senderRole ? { senderRole: input.senderRole } : {}),
      ...(input.receivedAt ? { receivedAt: input.receivedAt } : {}),
      ...(input.intakeType ? { intakeType: input.intakeType } : {}),
      ...(input.intakeStatus ? { intakeStatus: input.intakeStatus } : {}),
      ...(input.missingItems ? { missingItems: input.missingItems } : {}),
      missingFields: input.missingFields || input.missingItems || [],
      possibleDuplicateOf: input.possibleDuplicateOf ?? null,
      possibleUpdateOf: input.possibleUpdateOf ?? null,
      splitSuspect: Boolean(input.splitSuspect),
      splitSuspectOf: input.splitSuspectOf ?? null,
      operationalNotes: input.operationalNotes || [],
      isInternalRecord: Boolean(input.isInternalRecord),
      isDepositOnly: Boolean(input.isDepositOnly),
      duplicateSkuLines: Boolean(input.duplicateSkuLines),
      suspiciousUnitLines: Boolean(input.suspiciousUnitLines),
      ...(input.forwardedByStaff ? { forwardedByStaff: true } : {}),
      ...(input.isNewContact ? { isNewContact: true } : {}),
      ...(input.newContactReason ? { newContactReason: input.newContactReason } : {}),
      ...(input.handledByOwnerAt ? { handledByOwnerAt: input.handledByOwnerAt } : {}),
      ...(input.handledByOwnerNote ? { handledByOwnerNote: input.handledByOwnerNote } : {}),
      ...(input.alertCard ? { alertCard: input.alertCard } : {}),
      ...(input.reminderAfterAt ? { reminderAfterAt: input.reminderAfterAt } : {}),
      ...(input.reminderSentAt ? { reminderSentAt: input.reminderSentAt } : {}),
      ...(input.linkedTaskId ? { linkedTaskId: input.linkedTaskId } : {}),
      ...(input.isTest !== undefined ? { isTest: Boolean(input.isTest) } : {}),
      rawRequestText: input.rawRequestText,
      normalizedLines: input.normalizedLines,
      unrecognizedItems: input.unrecognizedItems,
      depositsSummary: input.depositsSummary,
      address: input.address,
      ...(input.addressPartial ? { addressPartial: true } : {}),
      ...(input.addressMissingHouseNumber ? { addressMissingHouseNumber: true } : {}),
      ...(lookupWaId || (Array.isArray(input.mergedWaMessageIds) && input.mergedWaMessageIds.length > 0)
        ? {
            mergedWaMessageIds: Array.from(
              new Set([...(input.mergedWaMessageIds || []), ...(lookupWaId ? [lookupWaId] : [])].filter(Boolean)),
            ),
          }
        : {}),
      ...(input.lastAggregatedAtMs ? { lastAggregatedAtMs: input.lastAggregatedAtMs } : {}),
      unloadingType: input.unloadingType,
      requestedTime: input.requestedTime,
      comaxOrderNumber: input.comaxOrderNumber || '',
      inquiryNote: input.inquiryNote || '',
      ...(input.orderAction ? { orderAction: input.orderAction } : {}),
      ...(input.delegatedBy ? { delegatedBy: input.delegatedBy } : {}),
      ...(input.accountNote ? { accountNote: input.accountNote } : {}),
      ...(input.needsApproval !== undefined ? { needsApproval: Boolean(input.needsApproval) } : {}),
      ...(input.approvalReason ? { approvalReason: input.approvalReason } : {}),
      ...(input.legacySuspect ? { legacySuspect: true } : {}),
      ...(input.quarantined ? { quarantined: true } : {}),
      ...(input.quarantineReason ? { quarantineReason: input.quarantineReason } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
      resolved: Boolean(input.resolved),
      createdAt: now,
      updatedAt: now,
    };

    this.monitors.push(record);
    if (this.monitors.length > MAX_MONITORS) {
      this.monitors = this.monitors.slice(-MAX_MONITORS);
    }
    await this.flush();
    this.broadcast('order_monitor', record);
    return record;
  }

  async attachMonitorTaskId(id: string, taskId: string): Promise<OrderMonitorRecord | null> {
    await this.init();
    const rec = this.getMonitor(id);
    if (!rec) return null;
    rec.linkedTaskId = taskId;
    rec.updatedAt = new Date().toISOString();
    await this.flush();
    return rec;
  }

  async approveMonitor(id: string): Promise<OrderMonitorRecord | null> {
    await this.init();
    const rec = this.getMonitor(id);
    if (!rec) return null;
    const gate = evaluateComaxApprovalGate(rec);
    if (rec.sourceChannel === 'whatsapp_group' && !gate.allowed) {
      rec.status = 'pending_rami_approval';
      rec.intakeStatus = 'MANUAL_REVIEW';
      rec.missingFields = gate.missingFields;
      rec.approvalReason = gate.missingFields.join(' | ');
      rec.needsApproval = true;
    } else {
      rec.status = gate.allowed ? 'approved_for_comax' : 'approved';
      rec.missingFields = gate.missingFields;
    }
    rec.updatedAt = new Date().toISOString();
    await this.flush();
    this.broadcast('order_monitor', rec);
    return rec;
  }

  async matchMonitorItem(id: string, lineNumber: number, match: Partial<NormalizedOrderLine>): Promise<OrderMonitorRecord | null> {
    await this.init();
    const rec = this.getMonitor(id);
    if (!rec) return null;
    const line = rec.normalizedLines.find((l) => l.lineNumber === lineNumber);
    if (line) {
      if (match.sku) line.sku = match.sku;
      if (match.productName) line.productName = match.productName;
      if (typeof match.quantity === 'number' && Number.isFinite(match.quantity)) line.quantity = match.quantity;
      if (match.unitOrDeposit !== undefined) line.unitOrDeposit = match.unitOrDeposit;
      line.matched = true;
      line.confidence = 1;
      rec.unrecognizedItems = rec.normalizedLines.filter((l) => !l.matched).map((l) => l.rawLine);
    }
    rec.updatedAt = new Date().toISOString();
    await this.flush();
    this.broadcast('order_monitor', rec);
    return rec;
  }

  async recordComax(id: string, comaxOrderNumber: string, unloadingType?: string): Promise<OrderMonitorRecord | null> {
    await this.init();
    const rec = this.getMonitor(id);
    if (!rec) return null;
    rec.comaxOrderNumber = String(comaxOrderNumber || '').trim().slice(0, 64);
    rec.status = 'comax_recorded';
    rec.resolved = true;
    // Closing Comax loop automatically clears open unrecognized items for this order.
    rec.unrecognizedItems = [];
    if (unloadingType) rec.unloadingType = unloadingType;
    rec.updatedAt = new Date().toISOString();
    await this.flush();
    this.broadcast('order_monitor', rec);
    return rec;
  }

  async markMonitorInquiry(id: string, note: string): Promise<OrderMonitorRecord | null> {
    await this.init();
    const rec = this.getMonitor(id);
    if (!rec) return null;
    rec.status = 'inquiry_only';
    rec.inquiryNote = String(note || '').trim().slice(0, 1000);
    rec.updatedAt = new Date().toISOString();
    await this.flush();
    this.broadcast('order_monitor', rec);
    return rec;
  }

  // --- Messages ---
  async appendMessage(input: Omit<ChatMessageRecord, 'id' | 'timestamp'> & { id?: string; timestamp?: string }): Promise<ChatMessageRecord> {
    await this.init();
    const msg: ChatMessageRecord = {
      id: input.id || `msg_${crypto.randomBytes(6).toString('hex')}`,
      chatId: input.chatId,
      phoneKey: input.phoneKey,
      role: input.role,
      text: String(input.text || '').slice(0, 4000),
      senderName: String(input.senderName || '').slice(0, 120),
      groupId: input.groupId,
      direction: input.direction,
      timestamp: input.timestamp || new Date().toISOString(),
      meta: input.meta,
    };
    this.messages.push(msg);
    if (this.messages.length > MAX_MESSAGES) {
      this.messages = this.messages.slice(-MAX_MESSAGES);
    }
    await this.flush();
    this.broadcast('message', msg);
    return msg;
  }

  listMessages(opts: { chatId?: string; phoneKey?: string; limit?: number } = {}): ChatMessageRecord[] {
    const limit = Math.min(300, Math.max(1, opts.limit || 100));
    const filtered = this.messages.filter((m) => {
      if (opts.chatId && m.chatId !== opts.chatId) return false;
      if (opts.phoneKey && m.phoneKey !== opts.phoneKey) return false;
      return true;
    });
    return filtered.slice(-limit);
  }

  // --- Inquiries ---
  findInquiryByWaMessageId(waMessageId: string): InquiryRecord | null {
    const id = String(waMessageId || '').trim();
    if (!id) return null;
    return (
      this.inquiries.find(
        (i) => i.waMessageId === id || (Array.isArray(i.mergedWaMessageIds) && i.mergedWaMessageIds.includes(id)),
      ) || null
    );
  }

  async createInquiry(input: {
    phoneKey: string;
    displayName: string;
    reason: string;
    summary: string;
    privateForRami?: boolean;
    sourceGroupId?: string;
    sourceGroupName?: string;
    sourceChannel?: InquiryRecord['sourceChannel'];
    waMessageId?: string;
    senderName?: string;
    senderRole?: InquiryRecord['senderRole'];
    intakeType?: InquiryRecord['intakeType'];
    intakeStatus?: InquiryRecord['intakeStatus'];
    customerMatchStatus?: InquiryRecord['customerMatchStatus'];
    matchSource?: InquiryRecord['matchSource'];
    missingFields?: string[];
    possibleDuplicateOf?: string | null;
    operationalNotes?: string[];
    isInternalRecord?: boolean;
    isDepositOnly?: boolean;
    forwardedByStaff?: boolean;
    isNewContact?: boolean;
    newContactReason?: string;
    contactPhoneMasked?: string;
    handledByOwnerAt?: string;
    handledByOwnerNote?: string;
    alertCard?: string;
    reminderAfterAt?: string;
    reminderSentAt?: string;
    linkedTaskId?: string;
    isTest?: boolean;
    chatId?: string;
    allowApprovedReplyTest?: boolean;
    legacySuspect?: boolean;
    quarantined?: boolean;
    quarantineReason?: string;
    scope?: 'business' | 'personal';
  }): Promise<InquiryRecord> {
    await this.init();
    const derived = deriveStableRecordId('inq', {
      waMessageId: input.waMessageId,
      chatId: input.chatId || input.sourceGroupId || input.phoneKey,
      text: input.summary,
    });
    if (input.waMessageId) {
      const existingByWa = this.findInquiryByWaMessageId(input.waMessageId);
      if (existingByWa) return existingByWa;
    }
    const existingById = this.inquiries.find((i) => i.id === derived.id);
    if (existingById) return existingById;
    const inquiry: InquiryRecord = {
      id: derived.id,
      phoneKey: input.phoneKey,
      ...(input.chatId ? { chatId: input.chatId } : {}),
      displayName: input.displayName,
      reason: String(input.reason || '').slice(0, 240),
      summary: String(input.summary || '').slice(0, 1500),
      privateForRami: Boolean(input.privateForRami),
      status: 'open',
      ...(input.sourceGroupId ? { sourceGroupId: input.sourceGroupId } : {}),
      ...(input.sourceGroupName ? { sourceGroupName: input.sourceGroupName } : {}),
      ...(input.sourceChannel ? { sourceChannel: input.sourceChannel } : {}),
      ...(input.waMessageId ? { waMessageId: input.waMessageId } : {}),
      ...(input.senderName ? { senderName: input.senderName } : {}),
      ...(input.senderRole ? { senderRole: input.senderRole } : {}),
      ...(input.intakeType ? { intakeType: input.intakeType } : {}),
      ...(input.intakeStatus ? { intakeStatus: input.intakeStatus } : {}),
      customerMatchStatus: input.customerMatchStatus || 'unmatched',
      matchSource: input.matchSource || 'none',
      missingFields: input.missingFields || [],
      possibleDuplicateOf: input.possibleDuplicateOf ?? null,
      operationalNotes: input.operationalNotes || [],
      isInternalRecord: Boolean(input.isInternalRecord),
      isDepositOnly: Boolean(input.isDepositOnly),
      ...(input.forwardedByStaff ? { forwardedByStaff: true } : {}),
      ...(input.isNewContact ? { isNewContact: true } : {}),
      ...(input.newContactReason ? { newContactReason: input.newContactReason } : {}),
      ...(input.contactPhoneMasked ? { contactPhoneMasked: input.contactPhoneMasked } : {}),
      ...(input.handledByOwnerAt ? { handledByOwnerAt: input.handledByOwnerAt } : {}),
      ...(input.handledByOwnerNote ? { handledByOwnerNote: input.handledByOwnerNote } : {}),
      ...(input.alertCard ? { alertCard: input.alertCard } : {}),
      ...(input.reminderAfterAt ? { reminderAfterAt: input.reminderAfterAt } : {}),
      ...(input.reminderSentAt ? { reminderSentAt: input.reminderSentAt } : {}),
      ...(input.linkedTaskId ? { linkedTaskId: input.linkedTaskId } : {}),
      ...(input.isTest !== undefined ? { isTest: Boolean(input.isTest) } : {}),
      ...(input.allowApprovedReplyTest ? { allowApprovedReplyTest: true } : {}),
      ...(input.legacySuspect ? { legacySuspect: true } : {}),
      ...(input.quarantined ? { quarantined: true } : {}),
      ...(input.quarantineReason ? { quarantineReason: input.quarantineReason } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
      createdAt: new Date().toISOString(),
    };
    this.inquiries.unshift(inquiry);
    if (this.inquiries.length > MAX_INQUIRIES) {
      this.inquiries = this.inquiries.slice(0, MAX_INQUIRIES);
    }
    await this.flush();
    this.broadcast('inquiry', inquiry);
    return inquiry;
  }

  getInquiry(id: string): InquiryRecord | null {
    return this.inquiries.find((i) => i.id === id) || null;
  }

  async attachInquiryTaskId(id: string, taskId: string): Promise<InquiryRecord | null> {
    await this.init();
    const inq = this.inquiries.find((i) => i.id === id);
    if (!inq) return null;
    inq.linkedTaskId = taskId;
    await this.flush();
    return inq;
  }

  async markReminderSent(opts: {
    monitorId?: string;
    inquiryId?: string;
    timestampIso?: string;
  }): Promise<{ monitor: OrderMonitorRecord | null; inquiry: InquiryRecord | null }> {
    await this.init();
    const ts = opts.timestampIso || new Date().toISOString();
    let monitor: OrderMonitorRecord | null = null;
    let inquiry: InquiryRecord | null = null;
    let changed = false;
    if (opts.monitorId) {
      const m = this.monitors.find((x) => x.id === opts.monitorId);
      if (m && !m.reminderSentAt) {
        m.reminderSentAt = ts;
        m.updatedAt = ts;
        monitor = m;
        changed = true;
      }
    }
    if (opts.inquiryId) {
      const i = this.inquiries.find((x) => x.id === opts.inquiryId);
      if (i && !i.reminderSentAt) {
        i.reminderSentAt = ts;
        inquiry = i;
        changed = true;
      }
    }
    if (changed) {
      await this.flush();
    }
    return { monitor, inquiry };
  }

  listInquiries(onlyOpen = false): InquiryRecord[] {
    return onlyOpen ? this.inquiries.filter((i) => i.status === 'open') : [...this.inquiries];
  }

  async resolveInquiries(opts: {
    id?: string;
    inquiryIds?: string[];
    phoneKey?: string;
    phoneKeys?: string[];
    nameHint?: string;
    note?: string;
    targetStatus?: 'done' | 'resolved' | 'open';
  }): Promise<InquiryRecord[]> {
    await this.init();
    const now = new Date().toISOString();
    const idSet = new Set<string>([
      ...(opts.id ? [opts.id] : []),
      ...(Array.isArray(opts.inquiryIds) ? opts.inquiryIds.filter(Boolean) : []),
    ]);
    const phoneSet = new Set<string>([
      ...(opts.phoneKey ? [opts.phoneKey] : []),
      ...(Array.isArray(opts.phoneKeys) ? opts.phoneKeys.filter(Boolean) : []),
    ]);
    const nextStatus: 'open' | 'resolved' = opts.targetStatus === 'open' ? 'open' : 'resolved';
    const matched: InquiryRecord[] = [];
    for (const inq of this.inquiries) {
      if (nextStatus === 'resolved' && inq.status === 'resolved') continue;
      const byId = idSet.size > 0 && idSet.has(inq.id);
      const byPhone = phoneSet.size > 0 && phoneSet.has(inq.phoneKey);
      const byName = Boolean(
        opts.nameHint && inq.displayName.toLowerCase().includes(opts.nameHint.toLowerCase()),
      );
      if (byId || byPhone || byName) {
        inq.status = nextStatus;
        if (nextStatus === 'resolved') {
          inq.resolvedAt = now;
          inq.resolutionNote = String(opts.note || 'Resolved').slice(0, 400);
        } else {
          delete inq.resolvedAt;
        }
        matched.push(inq);
      }
    }
    if (matched.length > 0) {
      await this.flush();
      this.broadcast('inquiries_resolved', { ids: matched.map((m) => m.id), status: nextStatus });
    }
    return matched;
  }

  /**
   * Marks open customer inquiries and order monitors inside the specified group
   * as handled by Rami in-group with a timestamp — WITHOUT deleting any record.
   */
  async markGroupInquiriesHandledByOwner(
    sourceGroupId: string,
    note = 'טופל על ידי ראמי בקבוצה',
    timestampIso = new Date().toISOString(),
  ): Promise<{ updatedInquiries: InquiryRecord[]; updatedMonitors: OrderMonitorRecord[] }> {
    await this.init();
    const gid = String(sourceGroupId || '').trim();
    const updatedInquiries: InquiryRecord[] = [];
    const updatedMonitors: OrderMonitorRecord[] = [];
    if (!gid) return { updatedInquiries, updatedMonitors };

    for (const inq of this.inquiries) {
      if (inq.sourceGroupId !== gid) continue;
      if (inq.status !== 'open') continue;
      if (inq.isInternalRecord || inq.intakeType === 'delivery_share' || inq.intakeType === 'internal_note') continue;
      if (inq.senderRole === 'owner' || inq.senderRole === 'management' || inq.senderRole === 'driver') continue;
      inq.handledByOwnerAt = timestampIso;
      inq.handledByOwnerNote = note;
      inq.resolutionNote = note;
      inq.resolvedAt = timestampIso;
      inq.status = 'resolved';
      updatedInquiries.push(inq);
    }

    for (const mon of this.monitors) {
      if (mon.sourceGroupId !== gid) continue;
      if (mon.resolved || mon.status === 'comax_recorded' || mon.status === 'closed') continue;
      if (mon.isInternalRecord || mon.intakeType === 'delivery_share' || mon.intakeType === 'internal_note') continue;
      if (mon.senderRole === 'owner' || mon.senderRole === 'management' || mon.senderRole === 'driver') continue;
      mon.handledByOwnerAt = timestampIso;
      mon.handledByOwnerNote = note;
      mon.inquiryNote = note;
      mon.updatedAt = timestampIso;
      updatedMonitors.push(mon);
    }

    if (updatedInquiries.length > 0 || updatedMonitors.length > 0) {
      await this.flush();
      if (updatedInquiries.length > 0) {
        this.broadcast('inquiries_resolved', {
          ids: updatedInquiries.map((m) => m.id),
          status: 'resolved',
          note,
        });
      }
      for (const mon of updatedMonitors) {
        this.broadcast('order_monitor', mon);
      }
    }

    return { updatedInquiries, updatedMonitors };
  }

  buildChatSummariesAndRecent(limit = 80): {
    chatSummaries: Array<{
      chatId: string;
      phoneKey: string;
      displayName: string;
      lastMessage: string;
      lastTimestamp: string;
      messageCount: number;
    }>;
    recentMessages: ChatMessageRecord[];
  } {
    const safeLimit = Math.min(200, Math.max(1, limit));
    const recentMessages = this.messages.slice(-safeLimit);
    const summaryMap = new Map<
      string,
      {
        chatId: string;
        phoneKey: string;
        displayName: string;
        lastMessage: string;
        lastTimestamp: string;
        messageCount: number;
      }
    >();
    for (const msg of this.messages) {
      const key = msg.chatId || msg.phoneKey;
      if (!key) continue;
      const existing = summaryMap.get(key);
      if (!existing) {
        summaryMap.set(key, {
          chatId: msg.chatId,
          phoneKey: msg.phoneKey,
          displayName: msg.senderName || msg.phoneKey || msg.chatId,
          lastMessage: msg.text.slice(0, 200),
          lastTimestamp: msg.timestamp,
          messageCount: 1,
        });
      } else {
        existing.messageCount += 1;
        if (msg.timestamp >= existing.lastTimestamp) {
          existing.lastMessage = msg.text.slice(0, 200);
          existing.lastTimestamp = msg.timestamp;
          if (msg.role === 'user' && msg.senderName) existing.displayName = msg.senderName;
        }
      }
    }
    const chatSummaries = Array.from(summaryMap.values())
      .sort((a, b) => b.lastTimestamp.localeCompare(a.lastTimestamp))
      .slice(0, safeLimit);
    return { chatSummaries, recentMessages };
  }

  chatsCount(): number {
    const ids = new Set<string>();
    for (const m of this.messages) {
      if (m.chatId) ids.add(m.chatId);
    }
    return ids.size;
  }

  closeAllSseClients(): void {
    for (const res of Array.from(this.sseClients)) {
      try {
        res.end();
      } catch {
        // Ignore already-closed streams.
      }
    }
    this.sseClients.clear();
  }

  stats() {
    return {
      monitors: this.monitors.length,
      openMonitors: this.monitors.filter((m) => !m.resolved).length,
      messages: this.messages.length,
      openInquiries: this.inquiries.filter((i) => i.status === 'open').length,
      sseClients: this.sseClients.size,
    };
  }

  async flush(): Promise<void> {
    await writeJsonAtomic(this.filePath, {
      version: 2,
      monitors: this.monitors,
      messages: this.messages,
      inquiries: this.inquiries,
    } satisfies PersistedMonitorState);
  }
}
