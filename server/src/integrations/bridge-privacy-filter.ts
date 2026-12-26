import type {
  ChatMessageRecord,
  ContactMemoryDocument,
  InquiryRecord,
  NoaTask,
  OrderMonitorRecord,
} from '../types/index.ts';
import { JULIE_CANONICAL_PHONE, normalizePhoneKey } from '../memory/contact-memory.ts';
import { maskPhoneForAudit } from '../core/control-policy.ts';
import {
  isPrivateNonBusinessRole,
  isTranscriptionOrSummaryHeader,
  isVcardContent,
  sanitizeAddressField,
  sanitizeIdentityField,
} from '../core/intake-hygiene.ts';

export const FORBIDDEN_BRIDGE_KEYS = new Set([
  'personal_context',
  'personalContext',
  'recent_turns',
  'recentTurns',
  'relationshipNotes',
  'preferences',
  'toneRules',
  'lastPersonalNoteAt',
  'custodySnapshot',
  'serverSecret',
  'bridgeReadOnlyToken',
  'controlWriteToken',
  'geminiApiKey',
  'anthropicApiKey',
  'oneSignalRestApiKey',
  'whatsappAccessToken',
  'whatsappAppSecret',
  'whatsappVerifyToken',
  'qr',
  'qrDataUrl',
  'session',
]);

const PERSONAL_CONTENT_PATTERN =
  /(?:ג['׳]?ולי|julie|174921535742203|972508898001|0508898001|ניל|אדל|משמורת|מזונות|גירושין|סיכום\s+אישי|הערה\s+אישית|שיחה\s+אישית|שיחה\s+פרטית|פרופיל\s+משפחתי|custody)/i;

const FULL_PHONE_PATTERN = /(?:\+?972[-\s]?5\d[-\s]?\d{3}[-\s]?\d{4}|\b05\d[-\s]?\d{3}[-\s]?\d{4}\b|\b972\d{8,10}(?=-\d+@g\.us)|\b\d{11,16}@(?:lid|s\.whatsapp\.net|c\.us)\b|\blid_\d{8,}\b)/gi;

export function containsPersonalSummary(text: string): boolean {
  if (!text) return false;
  return PERSONAL_CONTENT_PATTERN.test(text);
}

export function isPersonalContactIdentifier(phoneOrChatId: string, contactsByKey?: Map<string, ContactMemoryDocument>): boolean {
  const norm = normalizePhoneKey(phoneOrChatId);
  if (!norm) return false;
  if (norm === JULIE_CANONICAL_PHONE || norm.includes('174921535742203')) return true;
  if (contactsByKey) {
    const doc = contactsByKey.get(norm);
    if (doc) {
      if (
        doc.identity.isMom ||
        doc.identity.isPersonalOnly ||
        doc.identity.role === 'family' ||
        doc.identity.role === 'friend'
      ) {
        return true;
      }
    }
  }
  return false;
}

export function redactTextForBridge(input: string): string {
  if (!input) return '';
  return String(input).replace(FULL_PHONE_PATTERN, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 4 ? `[טלפון-מוסתר:**${digits.slice(-4)}]` : '[מזהה-מוסתר]';
  });
}

export function deepSanitizeForBridge(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactTextForBridge(value);
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => deepSanitizeForBridge(item));
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_BRIDGE_KEYS.has(key)) continue;
    out[key] = deepSanitizeForBridge(val);
  }
  return out;
}

export function sanitizeMonitorForBridge(
  rec: OrderMonitorRecord,
  options: { includePersonal?: boolean } = {},
): Record<string, unknown> {
  const includePersonal = options.includePersonal === true;
  const isMatched = rec.customerMatchStatus === 'matched' && Boolean(String(rec.customerNo || '').trim());
  const cleanCustomerNo = isMatched ? String(rec.customerNo || '').trim() : null;
  const cleanCompany = sanitizeIdentityField(rec.companyName) || null;
  const cleanSender = sanitizeIdentityField(rec.senderName) || null;
  const cleanCustomerName = sanitizeIdentityField(rec.customerName) || null;
  const addrInfo = sanitizeAddressField(rec.address);
  const cleanAddress = addrInfo.address || null;
  const safeObj = {
    id: rec.id,
    status: rec.status,
    kind: rec.kind,
    customerRef: maskPhoneForAudit(rec.customerPhone),
    customerName: cleanCustomerName,
    customerNo: cleanCustomerNo,
    companyName: cleanCompany,
    customerMatchStatus: rec.customerMatchStatus || 'unmatched',
    customerMatchSource: rec.customerMatchSource,
    matchSource: rec.matchSource || 'none',
    candidateCustomers: rec.candidateCustomers,
    sourceGroupId: rec.sourceGroupId,
    sourceGroupName: rec.sourceGroupName,
    sourceChannel: rec.sourceChannel,
    waMessageId: rec.waMessageId || rec.sourceMessageId,
    senderName: cleanSender,
    senderRole: rec.senderRole,
    receivedAt: rec.receivedAt || rec.createdAt,
    intakeType: rec.intakeType,
    intakeStatus: rec.intakeStatus,
    missingItems: rec.missingItems,
    missingFields: rec.missingFields || rec.missingItems || [],
    possibleDuplicateOf: rec.possibleDuplicateOf ?? null,
    possibleUpdateOf: rec.possibleUpdateOf ?? null,
    splitSuspect: Boolean(rec.splitSuspect),
    splitSuspectOf: rec.splitSuspectOf ?? null,
    operationalNotes: rec.operationalNotes || [],
    isInternalRecord: Boolean(rec.isInternalRecord),
    isDepositOnly: Boolean(rec.isDepositOnly),
    duplicateSkuLines: Boolean(rec.duplicateSkuLines),
    suspiciousUnitLines: Boolean(rec.suspiciousUnitLines),
    linkedTaskId: rec.linkedTaskId,
    isTest: Boolean(rec.isTest),
    rawRequestText: includePersonal ? String(rec.rawRequestText || '') : redactTextForBridge(rec.rawRequestText),
    normalizedLines: rec.normalizedLines,
    unrecognizedItems: rec.unrecognizedItems,
    depositsSummary: rec.depositsSummary,
    address: cleanAddress,
    unloadingType: rec.unloadingType,
    requestedTime: rec.requestedTime,
    comaxOrderNumber: rec.comaxOrderNumber,
    inquiryNote: includePersonal ? String(rec.inquiryNote || '') : redactTextForBridge(rec.inquiryNote),
    orderAction: rec.orderAction,
    needsApproval: rec.needsApproval,
    approvalReason: rec.approvalReason,
    resolved: rec.resolved,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
  return deepSanitizeForBridge(safeObj) as Record<string, unknown>;
}

export function isPersonalMonitorRecord(
  rec: OrderMonitorRecord,
  contactsByKey?: Map<string, ContactMemoryDocument>,
): boolean {
  if (rec.scope === 'personal') return true;
  if (isPrivateNonBusinessRole(rec.senderRole)) return true;
  if (isPersonalContactIdentifier(rec.customerPhone, contactsByKey)) return true;
  if (isPersonalContactIdentifier(rec.chatId, contactsByKey)) return true;
  const hayParts = [
    rec.rawRequestText,
    rec.customerName,
    rec.senderName,
    rec.companyName,
    rec.address,
    rec.inquiryNote,
    rec.approvalReason,
    rec.depositsSummary,
    rec.alertCard,
    rec.newContactReason,
    ...(Array.isArray(rec.operationalNotes) ? rec.operationalNotes : []),
    ...(Array.isArray(rec.unrecognizedItems) ? rec.unrecognizedItems : []),
    ...(Array.isArray(rec.normalizedLines)
      ? rec.normalizedLines.map((l) => [l.productName, l.rawLine, l.raw_match].filter(Boolean).join(' '))
      : []),
  ];
  return hayParts.some((part) => containsPersonalSummary(String(part || '')));
}

export function filterAndSanitizeMonitors(
  monitors: OrderMonitorRecord[],
  contactsByKey: Map<string, ContactMemoryDocument>,
  options: { includePersonal?: boolean } = {},
): Array<Record<string, unknown>> {
  const includePersonal = options.includePersonal === true;
  return monitors
    .filter((m) => {
      if (m.quarantined || m.legacySuspect) return false;
      if (includePersonal) return true;
      return !isPersonalMonitorRecord(m, contactsByKey);
    })
    .map((m) => sanitizeMonitorForBridge(m, options));
}

export function filterAndSanitizeInquiries(
  inquiries: InquiryRecord[],
  contactsByKey: Map<string, ContactMemoryDocument>,
  options: { includePersonal?: boolean } = {},
): Array<Record<string, unknown>> {
  const includePersonal = options.includePersonal === true;
  return inquiries
    .filter((inq) => {
      if (inq.quarantined || inq.legacySuspect) return false;
      if (includePersonal) return true;
      if (inq.privateForRami || inq.scope === 'personal') return false;
      if (isPrivateNonBusinessRole(inq.senderRole)) return false;
      if (isPersonalContactIdentifier(inq.phoneKey, contactsByKey)) return false;
      if (inq.chatId && isPersonalContactIdentifier(inq.chatId, contactsByKey)) return false;
      const fields = [
        inq.summary,
        inq.reason,
        inq.displayName,
        inq.senderName,
        inq.newContactReason,
        inq.alertCard,
        inq.resolutionNote,
        ...(Array.isArray(inq.operationalNotes) ? inq.operationalNotes : []),
      ];
      if (fields.some((f) => containsPersonalSummary(String(f || '')))) {
        return false;
      }
      return true;
    })
    .map((inq) =>
      deepSanitizeForBridge({
        id: inq.id,
        contactRef: maskPhoneForAudit(inq.phoneKey),
        displayName: inq.displayName,
        reason: inq.reason,
        summary: inq.summary,
        ...(includePersonal ? { privateForRami: Boolean(inq.privateForRami) } : {}),
        status: inq.status,
        sourceGroupId: inq.sourceGroupId,
        sourceGroupName: inq.sourceGroupName,
        sourceChannel: inq.sourceChannel,
        waMessageId: inq.waMessageId,
        senderName: inq.senderName,
        intakeType: inq.intakeType,
        intakeStatus: inq.intakeStatus,
        customerMatchStatus: inq.customerMatchStatus || 'unmatched',
        matchSource: inq.matchSource || 'none',
        missingFields: inq.missingFields || [],
        possibleDuplicateOf: inq.possibleDuplicateOf ?? null,
        operationalNotes: inq.operationalNotes || [],
        isInternalRecord: Boolean(inq.isInternalRecord),
        isDepositOnly: Boolean(inq.isDepositOnly),
        linkedTaskId: inq.linkedTaskId,
        isTest: Boolean(inq.isTest),
        createdAt: inq.createdAt,
        resolvedAt: inq.resolvedAt,
        resolutionNote: inq.resolutionNote,
      }) as Record<string, unknown>,
    );
}

export function filterAndSanitizeTasks(
  tasks: NoaTask[],
  options: { includePersonal?: boolean } = {},
): Array<Record<string, unknown>> {
  const includePersonal = options.includePersonal === true;
  return tasks
    .filter((t) => {
      if (includePersonal) return true;
      if (t.kind !== 'work') return false;
      if (containsPersonalSummary(t.title) || containsPersonalSummary(t.place) || containsPersonalSummary(t.description || '')) return false;
      return true;
    })
    .map((t) =>
      deepSanitizeForBridge({
        id: t.id,
        status: t.status,
        kind: t.kind,
        title: t.title,
        description: t.description,
        dueDate: t.dueDate,
        dow: t.dow,
        dueTime: t.dueTime,
        place: t.place,
        sourceGroupId: t.sourceGroupId,
        sourceGroupName: t.sourceGroupName,
        waMessageId: t.waMessageId,
        linkedMonitorId: t.linkedMonitorId,
        linkedInquiryId: t.linkedInquiryId,
        intakeStatus: t.intakeStatus,
        isTest: Boolean(t.isTest),
        lastRunAt: t.lastRunAt,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      }) as Record<string, unknown>,
    );
}

export function filterAndSanitizeMessages(
  messages: ChatMessageRecord[],
  contactsByKey: Map<string, ContactMemoryDocument>,
  options: { includePersonal?: boolean } = {},
): Array<Record<string, unknown>> {
  const includePersonal = options.includePersonal === true;
  return messages
    .filter((m) => {
      if (includePersonal) return true;
      // Drop personal/family conversations entirely
      if (isPersonalContactIdentifier(m.phoneKey, contactsByKey)) return false;
      if (isPersonalContactIdentifier(m.chatId, contactsByKey)) return false;
      // Drop ANY message (including outbound summaries sent to Rami!) containing personal/family content
      if (containsPersonalSummary(m.text) || containsPersonalSummary(m.senderName)) return false;
      return true;
    })
    .map((m) =>
      deepSanitizeForBridge({
        id: m.id,
        chatRef: maskPhoneForAudit(m.phoneKey || m.chatId),
        role: m.role,
        direction: m.direction,
        text: m.text,
        senderName: m.senderName,
        groupId: m.groupId,
        timestamp: m.timestamp,
      }) as Record<string, unknown>,
    );
}

export function findPrivacyViolationPath(payload: unknown): string | null {
  const walk = (node: unknown, curPath: string): string | null => {
    if (node === null || node === undefined) return null;
    if (typeof node === 'string') {
      if (PERSONAL_CONTENT_PATTERN.test(node)) return `${curPath}:personal_content`;
      const stripped = node.replace(/\[טלפון-מוסתר:\*\*\d{4}\]/g, '');
      const hit = FULL_PHONE_PATTERN.test(stripped);
      FULL_PHONE_PATTERN.lastIndex = 0;
      if (hit) return `${curPath}:full_phone`;
      return null;
    }
    if (typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        const res = walk(node[i], `${curPath}[${i}]`);
        if (res) return res;
      }
      return null;
    }
    const obj = node as Record<string, unknown>;
    if (obj.quarantined === true || obj.legacySuspect === true) return `${curPath}:quarantined_record`;
    if (obj.privateForRami === true || obj.scope === 'personal') return `${curPath}:private_scope`;
    if (typeof obj.senderRole === 'string' && isPrivateNonBusinessRole(obj.senderRole)) {
      return `${curPath}:private_sender_role`;
    }
    for (const idField of ['senderName', 'customerName', 'companyName', 'address']) {
      if (typeof obj[idField] === 'string' && (isVcardContent(obj[idField] as string) || isTranscriptionOrSummaryHeader(obj[idField] as string))) {
        return `${curPath}.${idField}:polluted_identity_field`;
      }
    }
    for (const [k, v] of Object.entries(obj)) {
      const nextPath = curPath ? `${curPath}.${k}` : k;
      if (FORBIDDEN_BRIDGE_KEYS.has(k)) return `${nextPath}:forbidden_key`;
      const res = walk(v, nextPath);
      if (res) return res;
    }
    return null;
  };
  return walk(payload, '');
}

export function verifyPrivacyClean(payload: unknown): boolean {
  return findPrivacyViolationPath(payload) === null;
}
