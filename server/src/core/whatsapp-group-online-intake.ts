import crypto from 'node:crypto';
import type {
  CustomerMatchSource,
  CustomerMatchStatus,
  GroupBackfillState,
  GroupIntakeDedupEntry,
  GroupIntakeException,
  GroupIntakeProcessingStatus,
  GroupIntakeStatusSnapshot,
  GroupIntakeType,
  GroupMembershipState,
  GroupRuntimeStatus,
  IncomingWhatsappGroupMessage,
  MatchSource,
  NormalizedOrderLine,
  OrderMonitorRecord,
  SenderIdentityEntry,
} from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from '../memory/json-atomic.ts';
import {
  isHarelIdentifier,
  JULIE_CANONICAL_PHONE,
  normalizePhoneKey,
} from '../memory/contact-memory.ts';
import type { ContactMemoryStore } from '../memory/contact-memory.ts';
import { evaluateComaxApprovalGate, type OrderMonitorStore } from '../memory/order-monitor-store.ts';
import type { TaskStore } from '../memory/task-store.ts';
import type { CustomerSiteRegistry } from '../integrations/customer-site-registry.ts';
import type { OrderNormalizer } from '../integrations/order-normalizer.ts';
import {
  formatIsraelTimestamp,
  isMetadataOnlyMessage,
  isSelfNormalizedEcho,
} from '../integrations/order-normalizer.ts';
import type { WhatsappBridgeAdapter } from '../integrations/whatsapp-bridge.ts';
import {
  containsPersonalSummary,
  isPersonalContactIdentifier,
  redactTextForBridge,
} from '../integrations/bridge-privacy-filter.ts';
import {
  findWatchedOrderGroupServer,
  isMorningReportGroupName,
  maskPhoneForAudit,
  WATCHED_ORDER_GROUPS_SERVER,
} from './control-policy.ts';
import { normalizeHebrewServer } from './hebrew-normalize.ts';
import {
  buildShortAlertCard,
  maskSenderPhone,
  resolveSenderIdentity,
  staffMessageContainsCustomerOrder,
} from './sender-identity.ts';
import {
  deriveStableRecordId,
  isPrivateNonBusinessRole,
  isVcardContent,
  sanitizeAddressField,
  sanitizeIdentityField,
} from './intake-hygiene.ts';

const IGNORED_WA_MSG_TYPES = new Set([
  'e2e_notification',
  'notification_template',
  'protocol',
  'revoked',
  'call_log',
  'gp2',
  'ciphertext',
]);

const BOT_MENU_OR_ECHO_PATTERN =
  /(?:כרטיס\s+הזמנה\s+חדש\s+לסידור|ניטור\s+הזמנה\s+ח\.\s*סבן|אושר\s+על\s+ידי\s+רמי|מספר\s+הזמנת\s+קומקס|קליטה\s+ונרמול\s+—|להלן\s+התפריט|הקש\s+1\s+ל)/i;

const MANAGEMENT_NAME_PATTERN = /(?:הראל\s*אידלסון|ורד\s*אידלסון|harel\s*idelson|vered\s*idelson)/i;
const INTERNAL_STAFF_GROUP_IDS = new Set([
  '972505227724-1495359481@g.us', // סידור+רכש ₪₪₪
  '120363425596690234@g.us', // סידור+תמיר
  '972505227724-1444274028@g.us', // סידור+איציק
  '120363029681391313@g.us', // שיתוף /נסיעה🚛צילום 📸תעודה
]);
const INTERNAL_STAFF_ROLES = new Set(['employee', 'manager', 'admin', 'staff', 'owner']);
const COMMERCIAL_HANDOFF_PATTERN = /(?:מחיר|כמה\s+עולה|הנחה|תשלום|חשבונית|תלונה|מאוכזב|החזר|זיכוי|אשראי|שייקים)/i;
const DELIVERY_SHARE_GROUP_ID = '120363029681391313@g.us';
const DELIVERY_SHARE_TEXT_PATTERN =
  /(?:צילום\s*תעודה|תעודת\s*משלוח|שיתוף\s*(?:מיקום|נסיעה)|יצאתי\s*לנסיעה|הוכחת\s*מסירה|הגעתי\s*לאתר|נמסר)/i;
const DUPLICATE_WINDOW_MS = 2 * 60 * 60 * 1000;

const MAX_DEDUP_ENTRIES = 5000;
const MAX_EXCEPTIONS = 300;
const DEFAULT_CONCURRENCY = 3;
const BACKFILL_DEFAULT_LIMIT = 50;
const BACKFILL_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const PUPPETEER_NAV_ERROR_PATTERN =
  /(?:Execution context was destroyed|most likely because of a navigation|Target closed|Session closed|Protocol error.*context)/i;

interface PersistedGroupState {
  version: number;
  dedup: Record<string, GroupIntakeDedupEntry>;
  groupMeta: Record<
    string,
    {
      membership: GroupMembershipState;
      lastCheckedAt: string | null;
      lastMessageSeenAt: string | null;
      lastSuccessfulIntakeAt: string | null;
      lastBackfillStatus: GroupBackfillState;
      lastError: string | null;
    }
  >;
  exceptions: GroupIntakeException[];
  lastBackfillAt: string | null;
  reconnectAttempts: number;
  lastReconnectAt: string | null;
  lastClientError: string | null;
}

export interface GroupIntakeStructuredLog {
  event: 'whatsapp_group_intake';
  waMessageId: string;
  sourceGroupId: string;
  sourceGroupName: string;
  action: 'received' | 'queued' | 'processed' | 'skipped' | 'failed' | 'duplicate';
  intakeType: GroupIntakeType;
  status: GroupIntakeProcessingStatus;
  reason: string;
  durationMs: number;
}

export interface EnqueueGroupMessageResult {
  accepted: boolean;
  duplicate: boolean;
  skipped: boolean;
  skipReason?: string;
  waMessageId: string;
  sourceGroupId: string;
  sourceGroupName: string;
  status: GroupIntakeProcessingStatus;
}

interface ResolvedCustomerInfo {
  customerNo: string;
  customerName: string;
  companyName: string;
  contactPhoneMasked: string;
  customerMatchStatus: CustomerMatchStatus;
  customerMatchSource: CustomerMatchSource;
  matchSource: MatchSource;
  candidateCustomers: Array<{ customerNo: string; name: string }>;
  isManagement: boolean;
  isInternalStaffSender: boolean;
  isInternalGroup: boolean;
}

function isPersonalFamilySender(rawId: string, text: string, contacts: ContactMemoryStore): boolean {
  const norm = normalizePhoneKey(rawId);
  if (norm === JULIE_CANONICAL_PHONE || norm.includes('174921535742203')) return true;
  const doc = norm ? contacts.find(norm) : null;
  if (
    doc &&
    (doc.identity.isMom ||
      doc.identity.isPersonalOnly ||
      doc.identity.role === 'family' ||
      doc.identity.role === 'friend')
  ) {
    return true;
  }
  if (containsPersonalSummary(text)) return true;
  return false;
}

function extractPhoneFromText(text: string): string {
  const match = String(text || '').match(/(?:\+?972[-\s]?|0)5\d[-\s]?\d{3}[-\s]?\d{4}/);
  return match ? normalizePhoneKey(match[0]) : '';
}

function formatLocationSummary(loc: IncomingWhatsappGroupMessage['location']): string {
  if (!loc) return '';
  const lat = loc.latitude ?? loc.lat;
  const lng = loc.longitude ?? loc.lng;
  const label = [loc.description, loc.address].filter(Boolean).join(' ').trim();
  if (lat != null && lng != null) {
    const coords = `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
    return label ? `${label} (${coords})` : `https://maps.google.com/?q=${coords}`;
  }
  return label;
}

function emitIntakeLog(entry: GroupIntakeStructuredLog): void {
  if (process.env.NODE_ENV === 'test') return;
  console.info(
    JSON.stringify({
      ...entry,
      reason: redactTextForBridge(String(entry.reason || '').slice(0, 220)),
      ts: new Date().toISOString(),
    }),
  );
}

export function isPuppeteerNavigationError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return PUPPETEER_NAV_ERROR_PATTERN.test(msg);
}

export class WhatsappGroupOnlineIntake {
  private readonly filePath: string;
  private readonly contacts: ContactMemoryStore;
  private readonly monitors: OrderMonitorStore;
  private readonly tasks: TaskStore;
  private readonly customerRegistry: CustomerSiteRegistry;
  private readonly normalizer: OrderNormalizer;
  private readonly bridge: WhatsappBridgeAdapter;
  private readonly concurrency: number;
  private readonly reminderDelayMinutes: number;
  private readonly groupAggregationWindowSeconds: number;
  private readonly senderIdentities?: SenderIdentityEntry[];
  private readonly notifiedWaIds = new Set<string>();
  private readonly sentUnifiedReminderKeys = new Set<string>();
  private readonly silentOperationalLog: Array<{
    ts: string;
    waMessageId: string;
    sourceGroupId: string;
    sourceGroupName: string;
    senderRole: string;
    senderName: string;
    text: string;
    markedInquiriesCount: number;
    markedMonitorsCount: number;
  }> = [];

  private dedup = new Map<string, GroupIntakeDedupEntry>();
  private groupMeta = new Map<
    string,
    {
      membership: GroupMembershipState;
      lastCheckedAt: string | null;
      lastMessageSeenAt: string | null;
      lastSuccessfulIntakeAt: string | null;
      lastBackfillStatus: GroupBackfillState;
      lastError: string | null;
    }
  >();
  private exceptions: GroupIntakeException[] = [];
  private lastBackfillAt: string | null = null;
  private reconnectAttempts = 0;
  private lastReconnectAt: string | null = null;
  private lastClientError: string | null = null;
  private initialized = false;

  // Bounded concurrency queue
  private queue: Array<{ msg: IncomingWhatsappGroupMessage; enqueuedAtMs: number; resolve: () => void }> = [];
  private activeWorkers = 0;
  private inFlightWaIds = new Set<string>();
  private drainWaiters: Array<() => void> = [];

  // Single-flight locks
  private backfillInProgress = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectInProgress = false;

  constructor(options: {
    dataDir: string;
    contacts: ContactMemoryStore;
    monitors: OrderMonitorStore;
    tasks: TaskStore;
    customerRegistry: CustomerSiteRegistry;
    normalizer: OrderNormalizer;
    bridge: WhatsappBridgeAdapter;
    concurrency?: number;
    reminderDelayMinutes?: number;
    groupAggregationWindowSeconds?: number;
    senderIdentities?: SenderIdentityEntry[];
  }) {
    this.filePath = resolveSafePath(options.dataDir, 'whatsapp-group-intake-state.json');
    this.contacts = options.contacts;
    this.monitors = options.monitors;
    this.tasks = options.tasks;
    this.customerRegistry = options.customerRegistry;
    this.normalizer = options.normalizer;
    this.bridge = options.bridge;
    this.concurrency = Math.max(1, Math.min(8, options.concurrency ?? DEFAULT_CONCURRENCY));
    const parsedDelay = Number(options.reminderDelayMinutes ?? process.env.ORDER_REMINDER_DELAY_MINUTES ?? 30);
    this.reminderDelayMinutes = Number.isFinite(parsedDelay) && parsedDelay >= 1 && parsedDelay <= 1440
      ? Math.floor(parsedDelay)
      : 30;
    const parsedAgg = Number(options.groupAggregationWindowSeconds ?? process.env.GROUP_AGGREGATION_WINDOW_SECONDS ?? 90);
    this.groupAggregationWindowSeconds = Number.isFinite(parsedAgg) && parsedAgg >= 10 && parsedAgg <= 600
      ? Math.floor(parsedAgg)
      : 90;
    this.senderIdentities = options.senderIdentities;
  }

  getInitialAlertCount(): number {
    return this.notifiedWaIds.size;
  }

  getReminderDelayMinutes(): number {
    return this.reminderDelayMinutes;
  }

  getSilentOperationalLog() {
    return [...this.silentOperationalLog];
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedGroupState>(this.filePath, {
      version: 1,
      dedup: {},
      groupMeta: {},
      exceptions: [],
      lastBackfillAt: null,
      reconnectAttempts: 0,
      lastReconnectAt: null,
      lastClientError: null,
    });
    if (loaded.dedup && typeof loaded.dedup === 'object') {
      for (const [k, v] of Object.entries(loaded.dedup)) {
        if (k && v && typeof v === 'object') {
          this.dedup.set(k, v);
        }
      }
    }
    if (loaded.groupMeta && typeof loaded.groupMeta === 'object') {
      for (const [gid, meta] of Object.entries(loaded.groupMeta)) {
        if (gid && meta && typeof meta === 'object') {
          this.groupMeta.set(gid, meta);
        }
      }
    }
    for (const grp of WATCHED_ORDER_GROUPS_SERVER) {
      if (!this.groupMeta.has(grp.id)) {
        this.groupMeta.set(grp.id, {
          membership: 'unknown',
          lastCheckedAt: null,
          lastMessageSeenAt: null,
          lastSuccessfulIntakeAt: null,
          lastBackfillStatus: 'unknown',
          lastError: null,
        });
      }
    }
    this.exceptions = Array.isArray(loaded.exceptions) ? loaded.exceptions.slice(-MAX_EXCEPTIONS) : [];
    this.lastBackfillAt = loaded.lastBackfillAt || null;
    this.reconnectAttempts = Number(loaded.reconnectAttempts || 0);
    this.lastReconnectAt = loaded.lastReconnectAt || null;
    this.lastClientError = loaded.lastClientError || null;
    this.initialized = true;
  }

  private getOrCreateGroupMeta(groupId: string) {
    let meta = this.groupMeta.get(groupId);
    if (!meta) {
      meta = {
        membership: 'unknown',
        lastCheckedAt: null,
        lastMessageSeenAt: null,
        lastSuccessfulIntakeAt: null,
        lastBackfillStatus: 'unknown',
        lastError: null,
      };
      this.groupMeta.set(groupId, meta);
    }
    return meta;
  }

  private pushException(exc: Omit<GroupIntakeException, 'id' | 'createdAt'>): GroupIntakeException {
    const id = deriveStableRecordId('gexc', {
      waMessageId: exc.waMessageId,
      chatId: exc.sourceGroupId,
      text: `${exc.kind}|${exc.reason}`,
    }).id;
    const existing = this.exceptions.find((e) => e.id === id);
    if (existing) return existing;
    const record: GroupIntakeException = {
      id,
      createdAt: new Date().toISOString(),
      ...exc,
      reason: redactTextForBridge(String(exc.reason || '').slice(0, 320)),
    };
    this.exceptions.unshift(record);
    if (this.exceptions.length > MAX_EXCEPTIONS) {
      this.exceptions = this.exceptions.slice(0, MAX_EXCEPTIONS);
    }
    return record;
  }

  private recordDedup(entry: GroupIntakeDedupEntry): void {
    this.dedup.set(entry.waMessageId, entry);
    if (this.dedup.size > MAX_DEDUP_ENTRIES) {
      const oldestKey = this.dedup.keys().next().value;
      if (oldestKey) this.dedup.delete(oldestKey);
    }
  }

  private resolveCustomer(input: {
    sourceGroupId: string;
    authorRaw: string;
    senderPhone: string;
    senderName: string;
    text: string;
    quotedText?: string;
  }): ResolvedCustomerInfo {
    const isInternalGroup = INTERNAL_STAFF_GROUP_IDS.has(input.sourceGroupId) || isMorningReportGroupName(input.sourceGroupId);
    const senderPhoneOnly = normalizePhoneKey(input.senderPhone || input.authorRaw);
    const phoneInText = extractPhoneFromText(input.text);
    const quotedText = String(input.quotedText || '').trim();
    const phoneInQuoted = extractPhoneFromText(quotedText);

    const contactBySender = senderPhoneOnly ? this.contacts.find(senderPhoneOnly) : null;
    const contactByLid = input.authorRaw && !contactBySender ? this.contacts.find(input.authorRaw) : null;
    const senderContact = contactBySender || contactByLid;
    const senderRole = String(senderContact?.identity?.role || '').toLowerCase();

    const isMgmt =
      isHarelIdentifier(input.authorRaw) ||
      isHarelIdentifier(senderPhoneOnly) ||
      MANAGEMENT_NAME_PATTERN.test(input.senderName);
    const isInternalStaffSender =
      isMgmt ||
      INTERNAL_STAFF_ROLES.has(senderRole) ||
      Boolean(isInternalGroup && !phoneInText && !phoneInQuoted && !this.hasExplicitCustomerHint(input.text));

    const explicitNoInText = input.text.match(/(?:קומקס|מס['׳]?\s*לקוח)\s*[:#\-]?\s*(\d{4,10})/i)?.[1] || '';
    const explicitNoInQuoted = quotedText.match(/(?:קומקס|מס['׳]?\s*לקוח)\s*[:#\-]?\s*(\d{4,10})/i)?.[1] || '';

    const toMatchedInfo = (
      cust: { comaxPrimaryNo: string; customerNameUnified: string },
      matchSource: MatchSource,
      sourceDetail: CustomerMatchSource,
      phoneForMask: string,
    ): ResolvedCustomerInfo => ({
      customerNo: cust.comaxPrimaryNo,
      customerName: cust.customerNameUnified,
      companyName: cust.customerNameUnified,
      contactPhoneMasked: maskPhoneForAudit(phoneForMask),
      customerMatchStatus: 'matched',
      customerMatchSource: sourceDetail,
      matchSource,
      candidateCustomers: [],
      isManagement: isMgmt,
      isInternalStaffSender,
      isInternalGroup,
    });

    const toAmbiguousInfo = (
      matches: Array<{ comaxPrimaryNo: string; customerNameUnified: string }>,
      phoneForMask: string,
    ): ResolvedCustomerInfo => ({
      customerNo: '',
      customerName: input.senderName || 'לא זוהה',
      companyName: '',
      contactPhoneMasked: maskPhoneForAudit(phoneForMask),
      customerMatchStatus: 'ambiguous',
      customerMatchSource: 'none',
      matchSource: 'none',
      candidateCustomers: matches.slice(0, 6).map((c) => ({
        customerNo: c.comaxPrimaryNo,
        name: c.customerNameUnified,
      })),
      isManagement: isMgmt,
      isInternalStaffSender,
      isInternalGroup,
    });

    // Step 1: Current message TEXT (works for both customers and internal staff forwarding orders!)
    if (explicitNoInText || phoneInText || input.text.trim()) {
      const textLookup = this.customerRegistry.findCustomerMatchesStrict({
        phone: phoneInText,
        explicitComaxNo: explicitNoInText,
        text: input.text,
      });
      if (textLookup.status === 'ambiguous') {
        return toAmbiguousInfo(textLookup.matches, phoneInText || senderPhoneOnly);
      }
      if (textLookup.status === 'matched') {
        const srcDetail: CustomerMatchSource =
          textLookup.reason === 'phone' ? 'phone' : textLookup.reason === 'customer_no' ? 'customer_no' : 'company_name';
        return toMatchedInfo(textLookup.matches[0], 'text', srcDetail, phoneInText || senderPhoneOnly);
      }
    }

    // Step 2: QUOTED message inside the exact same message (if present)
    if (quotedText) {
      const quotedLookup = this.customerRegistry.findCustomerMatchesStrict({
        phone: phoneInQuoted,
        explicitComaxNo: explicitNoInQuoted,
        text: quotedText,
      });
      if (quotedLookup.status === 'ambiguous') {
        return toAmbiguousInfo(quotedLookup.matches, phoneInQuoted || senderPhoneOnly);
      }
      if (quotedLookup.status === 'matched') {
        const srcDetail: CustomerMatchSource =
          quotedLookup.reason === 'phone' ? 'phone' : quotedLookup.reason === 'customer_no' ? 'customer_no' : 'company_name';
        return toMatchedInfo(quotedLookup.matches[0], 'quoted', srcDetail, phoneInQuoted || senderPhoneOnly);
      }
    }

    // Step 3: Management / internal staff sender with NO explicit customer in text/quoted -> NEVER inherit staff/group as customer!
    if (isMgmt) {
      return {
        customerNo: '',
        customerName: input.senderName || 'הנהלה',
        companyName: '',
        contactPhoneMasked: maskPhoneForAudit(senderPhoneOnly || input.authorRaw),
        customerMatchStatus: 'management',
        customerMatchSource: 'none',
        matchSource: 'none',
        candidateCustomers: [],
        isManagement: true,
        isInternalStaffSender: true,
        isInternalGroup,
      };
    }

    if (isInternalGroup || INTERNAL_STAFF_ROLES.has(senderRole)) {
      return {
        customerNo: '',
        customerName: input.senderName || 'צוות פנימי',
        companyName: '',
        contactPhoneMasked: maskPhoneForAudit(senderPhoneOnly || input.authorRaw),
        customerMatchStatus: 'unmatched',
        customerMatchSource: 'none',
        matchSource: 'none',
        candidateCustomers: [],
        isManagement: false,
        isInternalStaffSender: true,
        isInternalGroup,
      };
    }

    // Step 4: SENDER identity ONLY (never from previous/nearby messages or group name!)
    if (senderPhoneOnly || input.senderName) {
      const senderLookup = this.customerRegistry.findCustomerMatchesStrict({
        phone: senderPhoneOnly,
        senderName: input.senderName && !/שולח קבוצה/.test(input.senderName) ? input.senderName : '',
      });
      if (senderLookup.status === 'ambiguous') {
        return toAmbiguousInfo(senderLookup.matches, senderPhoneOnly);
      }
      if (senderLookup.status === 'matched') {
        const srcDetail: CustomerMatchSource =
          senderLookup.reason === 'phone' ? 'phone' : 'company_name';
        return toMatchedInfo(senderLookup.matches[0], 'sender', srcDetail, senderPhoneOnly);
      }
    }

    // Contact memory fallback ONLY for exact verified customerNo on the sender's own record (not personal, not staff)
    if (
      senderContact &&
      senderContact.business_context.customerNo &&
      !senderContact.identity.isPersonalOnly &&
      !INTERNAL_STAFF_ROLES.has(senderRole)
    ) {
      const officialName = senderContact.business_context.companyName || senderContact.identity.displayName;
      return {
        customerNo: senderContact.business_context.customerNo,
        customerName: officialName,
        companyName: officialName,
        contactPhoneMasked: maskPhoneForAudit(senderContact.phoneKey),
        customerMatchStatus: 'matched',
        customerMatchSource: contactByLid && !contactBySender ? 'whatsapp_id' : 'phone',
        matchSource: 'sender',
        candidateCustomers: [],
        isManagement: false,
        isInternalStaffSender: false,
        isInternalGroup,
      };
    }

    // Unmatched: keep customerName strictly as written in senderName/message, companyName empty (never inherited!)
    return {
      customerNo: '',
      customerName: input.senderName || 'לא זוהה',
      companyName: '',
      contactPhoneMasked: maskPhoneForAudit(phoneInText || senderPhoneOnly),
      customerMatchStatus: 'unmatched',
      customerMatchSource: 'none',
      matchSource: 'none',
      candidateCustomers: [],
      isManagement: false,
      isInternalStaffSender: false,
      isInternalGroup,
    };
  }

  private hasExplicitCustomerHint(text: string): boolean {
    if (extractPhoneFromText(text)) return true;
    if (/(?:קומקס|מס['׳]?\s*לקוח|לקוח\s*[:\-]|חברה\s*[:\-])/i.test(text)) return true;
    return false;
  }

  private detectDuplicateUpdateOrSplit(params: {
    sourceGroupId: string;
    senderName: string;
    customerPhone: string;
    customerNo: string;
    lines: NormalizedOrderLine[];
    receivedAtMs: number;
  }): {
    possibleDuplicateOf: string | null;
    possibleUpdateOf: string | null;
    splitSuspect: boolean;
    splitSuspectOf: string | null;
    reasons: string[];
  } {
    const reasons: string[] = [];
    let possibleDuplicateOf: string | null = null;
    let possibleUpdateOf: string | null = null;
    let splitSuspect = false;
    let splitSuspectOf: string | null = null;

    const currentSigMap = new Map<string, number>();
    for (const l of params.lines) {
      const key = l.sku || l.raw_match.trim().toLowerCase();
      if (!key) continue;
      currentSigMap.set(key, Number(l.qty ?? 0));
    }
    if (currentSigMap.size === 0) {
      return { possibleDuplicateOf, possibleUpdateOf, splitSuspect, splitSuspectOf, reasons };
    }

    const recent = this.monitors
      .listMonitors(120)
      .filter((m) => {
        if (m.sourceGroupId !== params.sourceGroupId) return false;
        const mMs = Date.parse(m.receivedAt || m.createdAt || '') || 0;
        return mMs > 0 && Math.abs(params.receivedAtMs - mMs) <= DUPLICATE_WINDOW_MS;
      });

    for (const prev of recent) {
      const prevLines = Array.isArray(prev.normalizedLines) ? prev.normalizedLines : [];
      if (prevLines.length === 0) continue;
      const prevSigMap = new Map<string, number>();
      for (const l of prevLines) {
        const key = l.sku || l.raw_match.trim().toLowerCase();
        if (!key) continue;
        prevSigMap.set(key, Number(l.qty ?? 0));
      }
      if (prevSigMap.size === 0) continue;

      const sameSender =
        Boolean(params.customerPhone && prev.customerPhone && normalizePhoneKey(params.customerPhone) === normalizePhoneKey(prev.customerPhone)) ||
        Boolean(params.senderName && prev.senderName && params.senderName.trim() === prev.senderName.trim());
      const sameCustomer =
        Boolean(params.customerNo && prev.customerNo && params.customerNo === prev.customerNo);

      if (sameSender || sameCustomer) {
        const exactSame =
          prevSigMap.size === currentSigMap.size &&
          Array.from(prevSigMap.entries()).every(([k, v]) => currentSigMap.get(k) === v);
        if (exactSame && !possibleDuplicateOf) {
          possibleDuplicateOf = prev.id;
          reasons.push(`חשד לכפילות תוכן של רשומה ${prev.id}`);
          continue;
        }
        const isSuperset =
          currentSigMap.size > prevSigMap.size &&
          Array.from(prevSigMap.entries()).every(([k, v]) => currentSigMap.has(k) && currentSigMap.get(k) === v);
        if (isSuperset && !possibleUpdateOf) {
          possibleUpdateOf = prev.id;
          possibleDuplicateOf = possibleDuplicateOf || prev.id;
          reasons.push(`חשד לעדכון של הזמנה קודמת ${prev.id} (מכילה את כל הפריטים ועוד פריטים)`);
          continue;
        }
      }

      // Consecutive ascending quantity split detection on same SKU inside same group (even across names!)
      for (const [k, currQty] of currentSigMap.entries()) {
        if (!prevSigMap.has(k) || !currQty) continue;
        const prevQty = prevSigMap.get(k) || 0;
        if (prevQty > 0 && currQty > prevQty && currQty - prevQty <= 2) {
          splitSuspect = true;
          splitSuspectOf = prev.id;
          reasons.push(`חשד לפיצול הודעה: אותו מק״ט/פריט (${k}) בכמות עולה (${prevQty} → ${currQty}) לעומת ${prev.id}`);
          break;
        }
      }
    }

    return { possibleDuplicateOf, possibleUpdateOf, splitSuspect, splitSuspectOf, reasons };
  }

  private classifyMessage(params: {
    groupId: string;
    bodyStr: string;
    hasMedia: boolean;
    hasLoc: boolean;
    normalizedKind: 'order' | 'inquiry' | 'media_only' | 'self_echo';
    normalizedLines: NormalizedOrderLine[];
    hasManualReview: boolean;
    operationalNotes: string[];
    isDepositOnly: boolean;
    isInternalGroup: boolean;
    customerMatchStatus: CustomerMatchStatus;
  }): { intakeType: GroupIntakeType; reason: string; isCommercialHandoff: boolean; isInternalRecord: boolean } {
    const isDeliveryGroup = params.groupId === DELIVERY_SHARE_GROUP_ID;
    const isCommercialHandoff = COMMERCIAL_HANDOFF_PATTERN.test(params.bodyStr);

    if (isDeliveryGroup && (!params.bodyStr || params.hasMedia || DELIVERY_SHARE_TEXT_PATTERN.test(params.bodyStr))) {
      return {
        intakeType: 'delivery_share',
        reason: params.bodyStr
          ? 'שיתוף נסיעה / צילום תעודה בקבוצת תעודות'
          : 'תמונה או מסמך בלי טקסט בקבוצת תעודות — לא הומר להזמנה',
        isCommercialHandoff: false,
        isInternalRecord: true,
      };
    }

    if (DELIVERY_SHARE_TEXT_PATTERN.test(params.bodyStr) && params.normalizedLines.length === 0) {
      return {
        intakeType: 'delivery_share',
        reason: 'תיעוד נסיעה או תעודת משלוח',
        isCommercialHandoff: false,
        isInternalRecord: true,
      };
    }

    if (!params.bodyStr && params.hasMedia) {
      return {
        intakeType: 'exception',
        reason: 'תמונה או מסמך בלי טקסט — דורש בדיקה ידנית (אין OCR מאומת)',
        isCommercialHandoff: false,
        isInternalRecord: params.isInternalGroup,
      };
    }

    // Pure operational/team messages (e.g. "יטופל", "הצבה ליום ג", "מסלול 3") -> internal_note, NEVER unrecognized item!
    if (params.normalizedLines.length === 0 && params.operationalNotes.length > 0 && !params.hasLoc && !params.hasMedia) {
      return {
        intakeType: 'internal_note',
        reason: 'הודעה תפעולית / ניהולית פנימית (לא שורת מוצר)',
        isCommercialHandoff: false,
        isInternalRecord: true,
      };
    }

    // Deposit-only lines without products -> NOT a valid product order!
    if (params.isDepositOnly) {
      return {
        intakeType: 'exception',
        reason: 'שורת פיקדון בלבד ללא מוצרים — אינה הזמנה אוטומטית (MANUAL_REVIEW)',
        isCommercialHandoff: false,
        isInternalRecord: params.isInternalGroup && params.customerMatchStatus !== 'matched',
      };
    }

    if (isCommercialHandoff && params.normalizedLines.filter((l) => l.matched).length === 0) {
      return {
        intakeType: 'inquiry',
        reason: 'שאלת מחיר / הנחה / תשלום / תלונה — להעברה לראמי (HANDOFF)',
        isCommercialHandoff: true,
        isInternalRecord: params.isInternalGroup && params.customerMatchStatus !== 'matched',
      };
    }

    if (params.isInternalGroup && params.customerMatchStatus !== 'matched' && params.normalizedLines.length === 0) {
      return {
        intakeType: 'internal_note',
        reason: 'רשומה פנימית מקבוצת סידור ללא לקוח מזוהה — לא הזמנת לקוח',
        isCommercialHandoff: false,
        isInternalRecord: true,
      };
    }

    if (params.normalizedKind === 'order' || params.normalizedLines.length > 0) {
      return {
        intakeType: 'order',
        reason: params.hasManualReview
          ? 'הזמנת מוצרים עם חוסרים או שורות לבדיקה ידנית'
          : 'הזמנת מוצרים מזוהה מקבוצת WhatsApp',
        isCommercialHandoff,
        isInternalRecord: params.isInternalGroup && params.customerMatchStatus !== 'matched',
      };
    }

    if (params.bodyStr || params.hasLoc) {
      return {
        intakeType: 'inquiry',
        reason: 'פניית לקוח / תיאום כללי',
        isCommercialHandoff,
        isInternalRecord: params.isInternalGroup && params.customerMatchStatus !== 'matched',
      };
    }

    return {
      intakeType: 'exception',
      reason: 'תוכן לא ברור לבדיקה ידנית',
      isCommercialHandoff: false,
      isInternalRecord: params.isInternalGroup,
    };
  }

  private buildHebrewTaskDescription(params: {
    groupName: string;
    waMessageId: string;
    customer: ResolvedCustomerInfo;
    senderName: string;
    receivedAtIl: string;
    address: string;
    intakeType: GroupIntakeType;
    intakeStatus: GroupIntakeProcessingStatus;
    lines: NormalizedOrderLine[];
    transportSummary: string;
    unloadingType: string;
    missingItems: string[];
    rawText: string;
  }): string {
    const typeLabel =
      params.intakeType === 'order'
        ? 'הזמנה'
        : params.intakeType === 'inquiry'
          ? 'פנייה'
          : params.intakeType === 'delivery_share'
            ? 'תעודה'
            : 'חריג';

    const productLines = params.lines
      .filter((l) => !/הובלת|מנוף/.test(l.normalized_desc))
      .map((l) => {
        if (l.sku && l.status === 'OK') {
          const dep = l.depositSku ? ` — פיקדון ${l.depositSku}` : '';
          return `- [${l.sku}] ${l.normalized_desc} — כמות ${l.qty ?? '?'} ${l.unit}${dep}`;
        }
        return `- [פריט לא מזוהה] — טקסט מקורי: "${l.raw_match}"${l.reviewReason ? ` (${l.reviewReason})` : ''}`;
      });

    const serviceLines: string[] = [];
    if (params.transportSummary) serviceLines.push(`- הובלה: ${params.transportSummary}`);
    if (params.unloadingType) serviceLines.push(`- פריקה: ${params.unloadingType}`);

    const missingLines = params.missingItems.length > 0
      ? params.missingItems.map((m) => `- ${m}`)
      : ['- אין חוסרים פתוחים'];

    return [
      `קליטה חדשה מקבוצת WhatsApp: ${params.groupName}`,
      `לקוח: ${params.customer.customerName || 'לא זוהה'}${params.customer.companyName && params.customer.companyName !== params.customer.customerName ? ` / ${params.customer.companyName}` : ''}`,
      `מספר לקוח: ${params.customer.customerNo || 'חסר'}`,
      `איש קשר: ${params.senderName || 'לא צוין'}${params.customer.contactPhoneMasked ? ` (${params.customer.contactPhoneMasked})` : ''}`,
      `זמן קליטה: ${params.receivedAtIl}`,
      `כתובת אתר: ${params.address || 'חסרה'}`,
      `סוג: ${typeLabel}`,
      `סטטוס: ${params.intakeStatus}`,
      '',
      'מוצרים מנורמלים:',
      ...(productLines.length > 0 ? productLines : ['- ללא שורות מוצר']),
      '',
      'שירותים נפרדים:',
      ...(serviceLines.length > 0 ? serviceLines : ['- לא התבקשו במפורש']),
      '',
      'חוסרים וספקות:',
      ...missingLines,
      '',
      'טקסט מקורי:',
      redactTextForBridge(params.rawText || '[מדיה ללא טקסט]'),
      '',
      `מקור: ${params.groupName} · מזהה הודעה ${params.waMessageId}`,
    ].join('\n');
  }

  /**
   * Non-blocking passive intake entrypoint hooked to `message` / `message_create` / backfill.
   * Immediately validates group & dedup, queues async processing with bounded concurrency.
   */
  async enqueueMessage(msg: IncomingWhatsappGroupMessage): Promise<EnqueueGroupMessageResult> {
    await this.init();
    const startMs = Date.now();
    const nowIso = new Date().toISOString();
    const rawChatId = String(msg.chatId || msg.from || msg.to || '').trim();
    const waMessageId = String(msg.waMessageId || '').trim();

    const matchedGroup = findWatchedOrderGroupServer(rawChatId, msg.groupName || '');
    if (!matchedGroup) {
      return {
        accepted: false,
        duplicate: false,
        skipped: true,
        skipReason: 'group_not_in_allowlist',
        waMessageId,
        sourceGroupId: rawChatId,
        sourceGroupName: String(msg.groupName || ''),
        status: 'SKIPPED_DUPLICATE',
      };
    }

    const sourceGroupId = matchedGroup.id || rawChatId;
    const sourceGroupName = matchedGroup.name || String(msg.groupName || '');
    const gMeta = this.getOrCreateGroupMeta(sourceGroupId);
    gMeta.membership = 'member';
    gMeta.lastCheckedAt = nowIso;
    gMeta.lastMessageSeenAt = msg.timestampMs ? new Date(msg.timestampMs).toISOString() : nowIso;

    // 1. Filter WhatsApp system/broadcast/newsletter types
    if (
      rawChatId.endsWith('@newsletter') ||
      rawChatId.endsWith('@broadcast') ||
      IGNORED_WA_MSG_TYPES.has(String(msg.type || '').trim())
    ) {
      if (waMessageId) {
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: '',
          intakeType: 'exception',
          status: 'SKIPPED_DUPLICATE',
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          processingState: 'skipped',
          skipReason: `ignored_system_type:${msg.type || 'broadcast'}`,
          isTest: msg.isTest,
        });
        await this.flush();
      }
      emitIntakeLog({
        event: 'whatsapp_group_intake',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        action: 'skipped',
        intakeType: 'exception',
        status: 'SKIPPED_DUPLICATE',
        reason: `system_type:${msg.type || 'broadcast'}`,
        durationMs: Date.now() - startMs,
      });
      return {
        accepted: false,
        duplicate: false,
        skipped: true,
        skipReason: 'ignored_system_type',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        status: 'SKIPPED_DUPLICATE',
      };
    }

    const bodyStr = String(msg.body || msg.caption || '').trim();
    const hasLoc = Boolean(msg.location && (msg.location.latitude != null || msg.location.lat != null));
    if (!bodyStr && !hasLoc && !msg.hasMedia) {
      return {
        accepted: false,
        duplicate: false,
        skipped: true,
        skipReason: 'empty_message',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        status: 'SKIPPED_DUPLICATE',
      };
    }

    // 1b. Skip metadata-only messages (e.g., "New client at id: 13", icon sender lines, phones, LIDs) — NO record, NO card, NO alert
    if (!hasLoc && !msg.hasMedia && bodyStr && isMetadataOnlyMessage(bodyStr, String(msg.senderName || ''))) {
      if (waMessageId) {
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: '',
          intakeType: 'internal_note',
          status: 'SKIPPED_DUPLICATE',
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          processingState: 'skipped',
          skipReason: 'metadata_only_message',
          isTest: msg.isTest,
        });
        await this.flush();
      }
      emitIntakeLog({
        event: 'whatsapp_group_intake',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        action: 'skipped',
        intakeType: 'internal_note',
        status: 'SKIPPED_DUPLICATE',
        reason: 'metadata_only_message',
        durationMs: Date.now() - startMs,
      });
      return {
        accepted: false,
        duplicate: false,
        skipped: true,
        skipReason: 'metadata_only_message',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        status: 'SKIPPED_DUPLICATE',
      };
    }

    // 2. Persistent dedup check BEFORE normalization or task creation (allow retry on previously failed records!)
    if (waMessageId) {
      const existing = this.dedup.get(waMessageId);
      const isRetryableFailure = existing?.processingState === 'failed';
      if ((existing && !isRetryableFailure) || this.inFlightWaIds.has(waMessageId)) {
        if (existing) {
          existing.lastSeenAt = nowIso;
          await this.flush();
        }
        emitIntakeLog({
          event: 'whatsapp_group_intake',
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          action: 'duplicate',
          intakeType: existing?.intakeType || 'order',
          status: 'SKIPPED_DUPLICATE',
          reason: 'duplicate_wa_message_id',
          durationMs: Date.now() - startMs,
        });
        return {
          accepted: false,
          duplicate: true,
          skipped: true,
          skipReason: 'duplicate_wa_message_id',
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          status: 'SKIPPED_DUPLICATE',
        };
      }
    }

    // 3. Skip bot menu, self normalized echo, or personal/family content
    if (bodyStr && (BOT_MENU_OR_ECHO_PATTERN.test(bodyStr) || isSelfNormalizedEcho(bodyStr))) {
      if (waMessageId) {
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: '',
          intakeType: 'exception',
          status: 'SKIPPED_DUPLICATE',
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          processingState: 'skipped',
          skipReason: 'bot_or_self_echo',
          isTest: msg.isTest,
        });
        await this.flush();
      }
      emitIntakeLog({
        event: 'whatsapp_group_intake',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        action: 'skipped',
        intakeType: 'exception',
        status: 'SKIPPED_DUPLICATE',
        reason: 'bot_menu_or_self_echo',
        durationMs: Date.now() - startMs,
      });
      return {
        accepted: false,
        duplicate: false,
        skipped: true,
        skipReason: 'bot_menu_or_self_echo',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        status: 'SKIPPED_DUPLICATE',
      };
    }

    const authorRaw = String(msg.author || msg.senderPhone || msg.from || '').trim();
    if (isPersonalFamilySender(authorRaw, bodyStr, this.contacts)) {
      if (waMessageId) {
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: '',
          intakeType: 'exception',
          status: 'SKIPPED_DUPLICATE',
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          processingState: 'skipped',
          skipReason: 'personal_family_filtered',
          isTest: msg.isTest,
        });
        await this.flush();
      }
      emitIntakeLog({
        event: 'whatsapp_group_intake',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        action: 'skipped',
        intakeType: 'exception',
        status: 'SKIPPED_DUPLICATE',
        reason: 'personal_family_filtered',
        durationMs: Date.now() - startMs,
      });
      return {
        accepted: false,
        duplicate: false,
        skipped: true,
        skipReason: 'personal_family_filtered',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        status: 'SKIPPED_DUPLICATE',
      };
    }

    if (waMessageId) {
      this.inFlightWaIds.add(waMessageId);
      this.recordDedup({
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        intakeId: '',
        intakeType: 'order',
        status: 'RECEIVED',
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        processingState: 'processed',
        isTest: msg.isTest,
      });
    }

    await new Promise<void>((resolve) => {
      this.queue.push({ msg, enqueuedAtMs: startMs, resolve });
      emitIntakeLog({
        event: 'whatsapp_group_intake',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        action: 'queued',
        intakeType: 'order',
        status: 'RECEIVED',
        reason: 'queued_for_parallel_normalization',
        durationMs: Date.now() - startMs,
      });
      this.pumpQueue();
      resolve();
    });

    return {
      accepted: true,
      duplicate: false,
      skipped: false,
      waMessageId,
      sourceGroupId,
      sourceGroupName,
      status: 'RECEIVED',
    };
  }

  private pumpQueue(): void {
    while (this.activeWorkers < this.concurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) break;
      this.activeWorkers += 1;
      void this.processQueuedMessage(job.msg, job.enqueuedAtMs)
        .catch((err) => {
          console.error('[WhatsappGroupOnlineIntake] Unexpected worker error:', err instanceof Error ? err.message : err);
        })
        .finally(() => {
          this.activeWorkers -= 1;
          if (job.msg.waMessageId) {
            this.inFlightWaIds.delete(job.msg.waMessageId);
          }
          if (this.queue.length > 0) {
            this.pumpQueue();
          } else if (this.activeWorkers === 0) {
            const waiters = this.drainWaiters.splice(0);
            for (const w of waiters) w();
          }
        });
    }
  }

  async waitForIdle(): Promise<void> {
    if (this.queue.length === 0 && this.activeWorkers === 0) return;
    await new Promise<void>((resolve) => {
      this.drainWaiters.push(resolve);
    });
  }

  private async processQueuedMessage(msg: IncomingWhatsappGroupMessage, startMs: number): Promise<void> {
    const rawChatId = String(msg.chatId || msg.from || msg.to || '').trim();
    const matchedGroup = findWatchedOrderGroupServer(rawChatId, msg.groupName || '');
    if (!matchedGroup) return;

    const sourceGroupId = matchedGroup.id || rawChatId;
    const sourceGroupName = matchedGroup.name || String(msg.groupName || '');
    const bodyStr = String(msg.body || msg.caption || '').trim();
    const waMessageId = String(
      msg.waMessageId ||
        deriveStableRecordId('msg', {
          chatId: sourceGroupId,
          timestamp: msg.timestampMs || 0,
          text: `${msg.author || msg.senderPhone || ''}|${bodyStr}`,
        }).id,
    ).trim();
    const nowIso = new Date().toISOString();
    const receivedDate = msg.timestampMs ? new Date(msg.timestampMs) : new Date();
    const receivedAtIso = receivedDate.toISOString();
    const receivedAtIl = formatIsraelTimestamp(receivedDate);
    const locSummary = formatLocationSummary(msg.location);
    const authorRaw = String(msg.author || msg.senderPhone || msg.from || '').trim();
    const senderName = sanitizeIdentityField(String(msg.senderName || '').trim()) || 'שולח קבוצה';
    const isTest = Boolean(msg.isTest);
    const gMeta = this.getOrCreateGroupMeta(sourceGroupId);

    try {
      // Stage 0: Resolve sender identity BEFORE classification or creating any inquiry/monitor
      const preIdentity = resolveSenderIdentity({
        authorRaw,
        senderPhone: msg.senderPhone || '',
        senderName,
        groupId: sourceGroupId,
        configIdentities: this.senderIdentities,
      });

      // Rule 0: personal_family / unknown_private / VCARD-only -> never create business monitor, inquiry, or alert.
      if (isPrivateNonBusinessRole(preIdentity.role) || (bodyStr && isVcardContent(bodyStr))) {
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: '',
          intakeType: 'internal_note',
          status: 'SKIPPED_DUPLICATE',
          firstSeenAt: this.dedup.get(waMessageId)?.firstSeenAt || nowIso,
          lastSeenAt: nowIso,
          processingState: 'skipped',
          skipReason: isPrivateNonBusinessRole(preIdentity.role) ? 'personal_family_filtered' : 'vcard_metadata_ignored',
          isTest,
        });
        await this.flush();
        return;
      }

      // Rule 1: Owner / Management — silent operational log ONLY, NEVER create inquiry/monitor/card/approval alert!
      // If the group has an open customer inquiry/monitor, mark it "טופל על ידי ראמי בקבוצה" with timestamp (WITHOUT deleting).
      if (preIdentity.role === 'owner' || preIdentity.role === 'management') {
        const ownerNote = 'טופל על ידי ראמי בקבוצה';
        const handled = await this.monitors.markGroupInquiriesHandledByOwner(
          sourceGroupId,
          ownerNote,
          receivedAtIso,
        );
        const silentEntry = {
          ts: receivedAtIso,
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          senderRole: preIdentity.role,
          senderName: preIdentity.displayName,
          text: redactTextForBridge(bodyStr).slice(0, 500),
          markedInquiriesCount: handled.updatedInquiries.length,
          markedMonitorsCount: handled.updatedMonitors.length,
        };
        this.silentOperationalLog.push(silentEntry);
        if (this.silentOperationalLog.length > 300) {
          this.silentOperationalLog.shift();
        }
        process.stdout.write(
          `${JSON.stringify({ event: 'group_sender_silent_log', ...silentEntry })}\n`,
        );
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: '',
          intakeType: 'internal_note',
          status: 'SKIPPED_DUPLICATE',
          firstSeenAt: this.dedup.get(waMessageId)?.firstSeenAt || nowIso,
          lastSeenAt: nowIso,
          processingState: 'skipped',
          skipReason: `internal_role_${preIdentity.role}`,
          isTest,
        });
        gMeta.lastCheckedAt = nowIso;
        gMeta.lastError = null;
        await this.flush();
        emitIntakeLog({
          event: 'whatsapp_group_intake',
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          action: 'skipped',
          intakeType: 'internal_note',
          status: 'SKIPPED_DUPLICATE',
          reason: `silent_log_${preIdentity.role}`,
          durationMs: Date.now() - startMs,
        });
        return;
      }

      // Rule 2: Driver — operational event only (delivery_share), NO order, NO assigned items, NO customer card!
      if (preIdentity.role === 'driver') {
        const driverText = bodyStr || (msg.hasMedia ? `[מדיה נהג: ${msg.mediaType || msg.type || 'image'}]` : locSummary);
        const driverInquiry = await this.monitors.createInquiry({
          phoneKey: `drv_${preIdentity.displayName.replace(/\s+/g, '_')}`,
          displayName: preIdentity.displayName,
          reason: 'delivery_share',
          summary: redactTextForBridge(driverText).slice(0, 1400),
          privateForRami: false,
          sourceGroupId,
          sourceGroupName,
          sourceChannel: 'whatsapp_group',
          waMessageId,
          senderName: preIdentity.displayName,
          senderRole: 'driver',
          intakeType: 'delivery_share',
          intakeStatus: 'MANUAL_REVIEW',
          customerMatchStatus: 'unmatched',
          matchSource: 'none',
          missingFields: [],
          operationalNotes: ['אירוע נהג תפעולי בלבד (לא הזמנת לקוח)'],
          isInternalRecord: true,
          isDepositOnly: false,
          isTest,
        });
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: driverInquiry.id,
          intakeType: 'delivery_share',
          status: 'MANUAL_REVIEW',
          firstSeenAt: this.dedup.get(waMessageId)?.firstSeenAt || nowIso,
          lastSeenAt: nowIso,
          processingState: 'processed',
          isTest,
        });
        gMeta.lastSuccessfulIntakeAt = nowIso;
        gMeta.lastError = null;
        await this.flush();
        emitIntakeLog({
          event: 'whatsapp_group_intake',
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          action: 'processed',
          intakeType: 'delivery_share',
          status: 'MANUAL_REVIEW',
          reason: 'driver_operational_event',
          durationMs: Date.now() - startMs,
        });
        return;
      }

      // Stage 1: Strict customer attribution ONLY from current message (sender / text / quotedText)
      const customer = this.resolveCustomer({
        sourceGroupId,
        authorRaw,
        senderPhone: msg.senderPhone || '',
        senderName,
        text: bodyStr,
        quotedText: msg.quotedText || '',
      });

      const resolvedIdentity =
        preIdentity.role === 'staff'
          ? preIdentity
          : resolveSenderIdentity({
              authorRaw,
              senderPhone: msg.senderPhone || '',
              senderName: customer.customerMatchStatus === 'matched' ? (customer.customerName || senderName) : senderName,
              groupId: sourceGroupId,
              isMatchedCustomer: customer.customerMatchStatus === 'matched',
              configIdentities: this.senderIdentities,
            });
      const isNewContact = resolvedIdentity.role === 'new_contact';
      const isStaffRole = resolvedIdentity.role === 'staff';
      const maskedPhone = resolvedIdentity.maskedPhone || maskSenderPhone(msg.senderPhone || extractPhoneFromText(bodyStr) || authorRaw);

      // Stage 1b: Group message aggregation window (default 90s) + explicit "תוסיף" append for same sender in same group
      const senderMatchKey = normalizePhoneKey(msg.senderPhone || extractPhoneFromText(bodyStr) || authorRaw);
      const isAppendKeywordMsg = /^(?:תוסיף|תוסיפו|להוסיף|ועוד|בנוסף|עוד|גם)(?:\s|$|[.,:!])/i.test(bodyStr.trim());
      const incomingPreviewNorm = !isAppendKeywordMsg
        ? (() => {
            try {
              return this.normalizer.normalize({ text: bodyStr, senderPhone: msg.senderPhone || '', senderName });
            } catch {
              return null;
            }
          })()
        : null;
      const incomingHasAddr = Boolean(incomingPreviewNorm?.address?.trim());
      const incomingSkus = new Set(
        (incomingPreviewNorm?.lines || [])
          .map((l) => String(l.sku || '').trim())
          .filter((s) => s && s !== 'GEN'),
      );
      const aggregationWindowMs = this.groupAggregationWindowSeconds * 1000;
      const msgTsMs = receivedDate.getTime();
      const aggregatableMonitor =
        senderMatchKey && !isStaffRole
          ? this.monitors.listMonitors(80).find((m) => {
              if (m.sourceGroupId !== sourceGroupId) return false;
              if (m.resolved || m.status === 'comax_recorded' || m.status === 'closed' || m.handledByOwnerAt) return false;
              if (m.isInternalRecord || m.intakeType === 'delivery_share' || m.intakeType === 'internal_note') return false;
              if (m.senderRole === 'owner' || m.senderRole === 'management' || m.senderRole === 'driver') return false;
              const mSenderKey = normalizePhoneKey(m.customerPhone || '');
              if (!mSenderKey || mSenderKey !== senderMatchKey) return false;
              const lastMs = m.lastAggregatedAtMs || Date.parse(m.receivedAt || m.createdAt || '');
              if (!Number.isFinite(lastMs)) return false;
              const ageMs = msgTsMs - lastMs;
              if (ageMs < -5_000) return false;
              if (isAppendKeywordMsg) {
                return ageMs <= 24 * 60 * 60 * 1000;
              }
              if (ageMs > aggregationWindowMs) return false;
              // Do NOT auto-merge non-append messages that look like standalone/repeated/re-sent orders
              if (incomingHasAddr && Boolean(m.address?.trim())) return false;
              if (incomingSkus.size > 0) {
                const existingSkus = new Set(
                  (m.normalizedLines || [])
                    .map((l) => String(l.sku || '').trim())
                    .filter((s) => s && s !== 'GEN'),
                );
                if (Array.from(incomingSkus).some((s) => existingSkus.has(s))) return false;
              }
              return true;
            }) || null
          : null;
      const effectiveBodyForMerge = aggregatableMonitor
        ? [aggregatableMonitor.rawRequestText, bodyStr].filter(Boolean).join('\n')
        : bodyStr;

      // Stage 2: Normalize text safely & normalize products against existing logistics dictionary & catalog
      let normalizationFailed = false;
      let normalizationError = '';
      let safeNormText = effectiveBodyForMerge;
      try {
        safeNormText = normalizeHebrewServer(effectiveBodyForMerge);
      } catch (normErr) {
        normalizationFailed = true;
        normalizationError = normErr instanceof Error ? normErr.message : String(normErr);
        safeNormText = typeof effectiveBodyForMerge === 'string' ? effectiveBodyForMerge : '';
      }

      const rawCombinedForNormalizer = [
        effectiveBodyForMerge,
        locSummary ? `כתובת: ${locSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      let normalized: ReturnType<OrderNormalizer['normalize']>;
      try {
        normalized = this.normalizer.normalize({
          text: rawCombinedForNormalizer,
          senderPhone: msg.senderPhone || extractPhoneFromText(safeNormText) || '',
          senderName: customer.customerMatchStatus === 'matched' ? customer.customerName : senderName,
          sourceGroupId,
          mediaType: msg.hasMedia && !effectiveBodyForMerge ? msg.mediaType || msg.type || 'image' : undefined,
          address: locSummary || undefined,
        });
      } catch (normErr) {
        normalizationFailed = true;
        normalizationError = normErr instanceof Error ? normErr.message : String(normErr);
        normalized = {
          kind: 'order',
          senderPhone: msg.senderPhone || extractPhoneFromText(safeNormText) || '',
          customerNo: customer.customerNo || '',
          customerName: customer.customerMatchStatus === 'matched' ? customer.customerName : senderName,
          lines: [],
          unrecognizedItems: [],
          depositsSummary: '',
          transportSummary: '',
          address: locSummary || '',
          unloadingType: '',
          requestedTime: '',
          orderAction: 'new_order',
          hasManualReview: true,
          needsApproval: true,
          approvalReason: `כשל בנרמול הודעה: ${normalizationError.slice(0, 180)}`,
          operationalNotes: [],
          isDepositOnly: false,
          duplicateSkuLines: false,
          suspiciousUnitLines: false,
          formattedMessage: bodyStr,
        } as unknown as ReturnType<OrderNormalizer['normalize']>;
      }

      if (normalizationFailed) {
        this.pushException({
          kind: 'manual_review',
          sourceGroupId,
          sourceGroupName,
          waMessageId,
          reason: `כשל בנרמול הודעה — נוצרה רשומת MANUAL_REVIEW עם הטקסט המקורי: ${normalizationError.slice(0, 180)}`,
          isTest,
        });
      }

      // Rule 3: Staff — internal operational message UNLESS explicitly contains an order on behalf of a customer
      const hasProductLines = normalized.lines.some((l) => l.status === 'OK' || Boolean(l.qty && l.raw_match));
      const staffForwardedOrder = isStaffRole && staffMessageContainsCustomerOrder({
        text: bodyStr,
        hasProductItems: hasProductLines,
        hasExplicitCustomerHint: this.hasExplicitCustomerHint(bodyStr) || customer.customerMatchStatus === 'matched',
      });

      if (isStaffRole && !staffForwardedOrder) {
        const staffNote = await this.monitors.createInquiry({
          phoneKey: `staff_${resolvedIdentity.displayName.replace(/\s+/g, '_')}`,
          displayName: resolvedIdentity.displayName,
          reason: 'internal_note',
          summary: redactTextForBridge(bodyStr || '[הודעת צוות]').slice(0, 1400),
          privateForRami: false,
          sourceGroupId,
          sourceGroupName,
          sourceChannel: 'whatsapp_group',
          waMessageId,
          senderName: resolvedIdentity.displayName,
          senderRole: 'staff',
          intakeType: 'internal_note',
          intakeStatus: 'MANUAL_REVIEW',
          customerMatchStatus: 'unmatched',
          matchSource: 'none',
          missingFields: [],
          operationalNotes: ['הודעה תפעולית פנימית של צוות'],
          isInternalRecord: true,
          isDepositOnly: false,
          isTest,
        });
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: staffNote.id,
          intakeType: 'internal_note',
          status: 'MANUAL_REVIEW',
          firstSeenAt: this.dedup.get(waMessageId)?.firstSeenAt || nowIso,
          lastSeenAt: nowIso,
          processingState: 'processed',
          isTest,
        });
        gMeta.lastSuccessfulIntakeAt = nowIso;
        gMeta.lastError = null;
        await this.flush();
        emitIntakeLog({
          event: 'whatsapp_group_intake',
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          action: 'processed',
          intakeType: 'internal_note',
          status: 'MANUAL_REVIEW',
          reason: 'staff_internal_message',
          durationMs: Date.now() - startMs,
        });
        return;
      }

      // Stage 3: Classify intake type (including internal_note & deposit-only guard)
      const classified = normalizationFailed
        ? {
            intakeType: 'inquiry' as GroupIntakeType,
            reason: 'כשל בנרמול הודעה — נשמר הטקסט המקורי לבדיקה ידנית',
            isInternalRecord: false,
            isCommercialHandoff: false,
          }
        : staffForwardedOrder
          ? {
              intakeType: 'order' as GroupIntakeType,
              reason: 'הועבר על ידי צוות',
              isInternalRecord: false,
              isCommercialHandoff: false,
            }
          : this.classifyMessage({
              groupId: sourceGroupId,
              bodyStr,
              hasMedia: Boolean(msg.hasMedia),
              hasLoc: Boolean(locSummary),
              normalizedKind: normalized.kind,
              normalizedLines: normalized.lines,
              hasManualReview: Boolean(normalized.hasManualReview),
              operationalNotes: normalized.operationalNotes || [],
              isDepositOnly: Boolean(normalized.isDepositOnly),
              isInternalGroup: customer.isInternalGroup,
              customerMatchStatus: customer.customerMatchStatus,
            });

      // Stage 4: Detect content duplicate, superset update, and ascending-qty split
      const dupCheck = this.detectDuplicateUpdateOrSplit({
        sourceGroupId,
        senderName,
        customerPhone: msg.senderPhone || extractPhoneFromText(bodyStr) || authorRaw,
        customerNo: customer.customerNo,
        lines: normalized.lines,
        receivedAtMs: receivedDate.getTime(),
      });

      // Stage 5: Compute missing items & run strict approved_for_comax gate
      const missingItems: string[] = [];
      if (staffForwardedOrder) {
        missingItems.push('הועבר על ידי צוות');
      }
      if (isNewContact && customer.customerMatchStatus !== 'matched') {
        missingItems.push('שיוך לקוח');
      } else if (customer.customerMatchStatus === 'unmatched' || customer.customerMatchStatus === 'not_found') {
        missingItems.push('לקוח לא זוהה באופן ודאי מההודעה');
      }
      if (customer.customerMatchStatus === 'ambiguous') {
        missingItems.push('נמצאו כמה לקוחות אפשריים — נדרשת הכרעת ראמי');
      }
      if (classified.isInternalRecord) {
        missingItems.push('רשומה פנימית מקבוצת סידור/תעודות — אינה הזמנת לקוח');
      }
      if (normalized.isDepositOnly) {
        missingItems.push('שורת פיקדון בלבד ללא מוצרים — אינה הזמנה');
      }
      if (classified.intakeType === 'order' && !normalized.address) {
        missingItems.push('כתובת אתר חסרה');
      } else if (normalized.addressMissingHouseNumber) {
        missingItems.push('חסר מספר בית');
      }
      if (!bodyStr && msg.hasMedia) {
        missingItems.push('מדיה בלי טקסט — נדרשת בדיקה ידנית (ללא ניחוש מוצרים)');
      }
      if (normalized.duplicateSkuLines) {
        missingItems.push('שורות מק״ט כפולות עם כמות או יחידה שונה — נדרש אימות');
      }
      if (normalized.suspiciousUnitLines) {
        missingItems.push('יחידת מידה חשודה שאינה תואמת את יחידת הקטלוג');
      }
      for (const line of normalized.lines) {
        if (line.status === 'MANUAL_REVIEW') {
          missingItems.push(`פריט לבדיקה ידנית: "${line.raw_match}"${line.reviewReason ? ` (${line.reviewReason})` : ''}`);
        }
      }
      for (const reason of dupCheck.reasons) {
        missingItems.push(reason);
      }
      if (normalized.needsApproval && normalized.approvalReason) {
        missingItems.push(normalized.approvalReason);
      }

      const gate = evaluateComaxApprovalGate({
        customerMatchStatus: customer.customerMatchStatus,
        customerNo: customer.customerNo,
        normalizedLines: normalized.lines,
        unrecognizedItems: normalized.unrecognizedItems,
        address: normalized.address,
        possibleDuplicateOf: dupCheck.possibleDuplicateOf,
        possibleUpdateOf: dupCheck.possibleUpdateOf,
        splitSuspect: dupCheck.splitSuspect,
        duplicateSkuLines: Boolean(normalized.duplicateSkuLines),
        suspiciousUnitLines: Boolean(normalized.suspiciousUnitLines),
        intakeType: classified.intakeType,
        isInternalRecord: classified.isInternalRecord,
        isDepositOnly: Boolean(normalized.isDepositOnly),
      });
      const missingFields = Array.from(new Set([...missingItems, ...gate.missingFields]));

      let intakeStatus: GroupIntakeProcessingStatus = 'READY_FOR_RAMI';
      if (staffForwardedOrder || isNewContact) {
        intakeStatus = 'MANUAL_REVIEW';
      } else if (classified.isCommercialHandoff || customer.isManagement) {
        intakeStatus = 'HANDOFF';
      } else if (
        classified.intakeType === 'exception' ||
        classified.intakeType === 'delivery_share' ||
        classified.intakeType === 'internal_note' ||
        missingItems.length > 0 ||
        normalized.hasManualReview ||
        !gate.allowed
      ) {
        intakeStatus = 'MANUAL_REVIEW';
      }
      if (normalizationFailed) {
        intakeStatus = 'MANUAL_REVIEW';
        if (!missingFields.includes('כשל בנרמול הודעה — נדרשת בדיקה ידנית')) {
          missingFields.push('כשל בנרמול הודעה — נדרשת בדיקה ידנית');
        }
      }

      const fullRawText = effectiveBodyForMerge || (msg.hasMedia ? `[מדיה: ${msg.mediaType || msg.type || 'file'}]` : locSummary);
      const safeCustomerPhone = msg.senderPhone || extractPhoneFromText(bodyStr) || authorRaw;
      const newContactReason = isNewContact ? 'איש קשר חדש לא מזוהה במאגר הלקוחות' : undefined;
      const operationalNotesFinal = staffForwardedOrder
        ? Array.from(new Set([...(normalized.operationalNotes || []), 'הועבר על ידי צוות']))
        : (normalized.operationalNotes || []);

      const alertCard = buildShortAlertCard({
        status: intakeStatus,
        intakeType: isNewContact && classified.intakeType !== 'order' ? 'new_contact' : classified.intakeType,
        senderRole: resolvedIdentity.role,
        senderName: resolvedIdentity.role === 'staff' ? resolvedIdentity.displayName : (customer.customerName || senderName),
        companyName: customer.companyName,
        groupName: sourceGroupName,
        timestamp: receivedDate,
        lines: normalized.lines,
        unrecognizedItems: normalized.unrecognizedItems,
        rawText: fullRawText,
        address: normalized.address,
        missingItems: missingFields,
        decisionHint: dupCheck.possibleDuplicateOf ? 'חשד כפילות' : undefined,
        maskedPhone: isNewContact ? maskedPhone : undefined,
        forwardedByStaff: staffForwardedOrder,
        isNewContact,
        newContactReason,
      });

      // Stage 6: Persist OrderMonitor or Inquiry strictly deduplicated by waMessageId (NEVER swallow errors, NEVER auto-promote to approved_for_comax!)
      const hasLoc = Boolean(msg.location && (msg.location.latitude != null || msg.location.lat != null));
      if (!hasLoc && !msg.hasMedia && bodyStr && isMetadataOnlyMessage(bodyStr, senderName)) {
        this.recordDedup({
          waMessageId,
          sourceGroupId,
          sourceGroupName,
          intakeId: '',
          intakeType: 'internal_note',
          status: 'SKIPPED_DUPLICATE',
          firstSeenAt: this.dedup.get(waMessageId)?.firstSeenAt || nowIso,
          lastSeenAt: nowIso,
          processingState: 'skipped',
          skipReason: 'metadata_only_message',
          isTest,
        });
        await this.flush();
        return;
      }

      const reminderAfterDate = new Date(receivedDate.getTime() + this.reminderDelayMinutes * 60_000);
      const reminderAfterAt = reminderAfterDate.toISOString();
      const reminderParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jerusalem',
        hour12: false,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).formatToParts(reminderAfterDate);
      const rPart = (type: string) => reminderParts.find((p) => p.type === type)?.value || '';
      const reminderDueDate = `${rPart('year')}-${rPart('month')}-${rPart('day')}`;
      const reminderDueTime = `${rPart('hour') === '24' ? '00' : rPart('hour')}:${rPart('minute')}`;

      const existingMonitorByWa = aggregatableMonitor || this.monitors.findMonitorByWaMessageId(waMessageId);
      const existingInquiryByWa = !aggregatableMonitor ? this.monitors.findInquiryByWaMessageId(waMessageId) : null;
      let intakeId = '';
      let linkedMonitorId: string | undefined;
      let linkedInquiryId: string | undefined;
      let isExistingRecord = false;

      if (aggregatableMonitor) {
        const mergedIds = Array.from(
          new Set([
            ...(Array.isArray(aggregatableMonitor.mergedWaMessageIds) ? aggregatableMonitor.mergedWaMessageIds : []),
            ...(aggregatableMonitor.waMessageId ? [aggregatableMonitor.waMessageId] : []),
            waMessageId,
          ].filter(Boolean)),
        );
        const updatedMon = await this.monitors.upsertMonitor({
          id: aggregatableMonitor.id,
          status: aggregatableMonitor.status,
          kind: 'order',
          customerPhone: aggregatableMonitor.customerPhone || safeCustomerPhone,
          customerName: customer.customerMatchStatus === 'matched' ? customer.customerName : (aggregatableMonitor.customerName || customer.customerName),
          contactPhoneMasked: aggregatableMonitor.contactPhoneMasked || customer.contactPhoneMasked,
          customerNo: customer.customerNo || aggregatableMonitor.customerNo,
          companyName: customer.companyName || aggregatableMonitor.companyName,
          customerMatchStatus: customer.customerMatchStatus === 'matched' ? 'matched' : (aggregatableMonitor.customerMatchStatus || customer.customerMatchStatus),
          matchSource: customer.customerMatchStatus === 'matched' ? customer.matchSource : (aggregatableMonitor.matchSource || customer.matchSource),
          chatId: aggregatableMonitor.chatId,
          sourceGroupId,
          sourceGroupName,
          sourceChannel: 'whatsapp_group',
          waMessageId: aggregatableMonitor.waMessageId,
          sourceMessageId: aggregatableMonitor.sourceMessageId,
          mergedWaMessageIds: mergedIds,
          lastAggregatedAtMs: Math.max(aggregatableMonitor.lastAggregatedAtMs || 0, msgTsMs),
          senderName: aggregatableMonitor.senderName || senderName,
          senderRole: aggregatableMonitor.senderRole || resolvedIdentity.role,
          receivedAt: aggregatableMonitor.receivedAt || receivedAtIso,
          intakeType: 'order',
          intakeStatus,
          missingItems,
          missingFields,
          possibleDuplicateOf:
            aggregatableMonitor.possibleDuplicateOf ??
            (dupCheck.possibleDuplicateOf !== aggregatableMonitor.id ? dupCheck.possibleDuplicateOf : null),
          possibleUpdateOf:
            aggregatableMonitor.possibleUpdateOf ??
            (dupCheck.possibleUpdateOf !== aggregatableMonitor.id ? dupCheck.possibleUpdateOf : null),
          splitSuspect: Boolean(
            aggregatableMonitor.splitSuspect ||
              (dupCheck.splitSuspect && dupCheck.splitSuspectOf !== aggregatableMonitor.id),
          ),
          splitSuspectOf:
            aggregatableMonitor.splitSuspectOf ??
            (dupCheck.splitSuspectOf !== aggregatableMonitor.id ? dupCheck.splitSuspectOf : null),
          operationalNotes: Array.from(new Set([...(aggregatableMonitor.operationalNotes || []), ...operationalNotesFinal])),
          isInternalRecord: aggregatableMonitor.isInternalRecord,
          isDepositOnly: Boolean(normalized.isDepositOnly),
          duplicateSkuLines: Boolean(normalized.duplicateSkuLines),
          suspiciousUnitLines: Boolean(normalized.suspiciousUnitLines),
          forwardedByStaff: Boolean(aggregatableMonitor.forwardedByStaff || staffForwardedOrder),
          isNewContact: Boolean(aggregatableMonitor.isNewContact ?? isNewContact),
          newContactReason: aggregatableMonitor.newContactReason || newContactReason,
          alertCard,
          reminderAfterAt: aggregatableMonitor.reminderAfterAt || reminderAfterAt,
          isTest: Boolean(aggregatableMonitor.isTest || isTest),
          rawRequestText: fullRawText.slice(0, 4000),
          normalizedLines: normalized.lines,
          unrecognizedItems: normalized.unrecognizedItems,
          depositsSummary: normalized.depositsSummary,
          address: normalized.address || aggregatableMonitor.address,
          addressPartial: Boolean(normalized.addressPartial),
          addressMissingHouseNumber: Boolean(normalized.addressMissingHouseNumber),
          unloadingType: normalized.unloadingType || aggregatableMonitor.unloadingType,
          requestedTime: normalized.requestedTime || aggregatableMonitor.requestedTime,
          orderAction: isAppendKeywordMsg ? 'append_update' : (aggregatableMonitor.orderAction || normalized.orderAction),
          needsApproval: intakeStatus !== 'READY_FOR_RAMI' || !gate.allowed,
          approvalReason: missingFields.join(' | ') || undefined,
        });
        intakeId = updatedMon.id;
        linkedMonitorId = updatedMon.id;
        isExistingRecord = true;
      } else if (existingMonitorByWa) {
        intakeId = existingMonitorByWa.id;
        linkedMonitorId = existingMonitorByWa.id;
        isExistingRecord = true;
      } else if (existingInquiryByWa) {
        intakeId = existingInquiryByWa.id;
        linkedInquiryId = existingInquiryByWa.id;
        isExistingRecord = true;
      } else if (classified.intakeType === 'order') {
        const monitorStatus: OrderMonitorRecord['status'] =
          gate.allowed && intakeStatus === 'READY_FOR_RAMI'
            ? 'pending_rami_approval'
            : 'needs_approval';

        let monitor: OrderMonitorRecord;
        try {
          monitor = await this.monitors.upsertMonitor({
            status: monitorStatus,
            kind: 'order',
            customerPhone: safeCustomerPhone,
            customerName: sanitizeIdentityField(customer.customerName) || '',
            contactPhoneMasked: customer.contactPhoneMasked,
            customerNo: customer.customerMatchStatus === 'matched' ? customer.customerNo : '',
            companyName: customer.customerMatchStatus === 'matched' ? (sanitizeIdentityField(customer.companyName) || '') : '',
            customerMatchStatus: customer.customerMatchStatus,
            customerMatchSource: customer.customerMatchSource,
            matchSource: customer.matchSource,
            candidateCustomers: customer.candidateCustomers,
            chatId: sourceGroupId,
            sourceGroupId,
            sourceGroupName,
            sourceChannel: 'whatsapp_group',
            waMessageId,
            sourceMessageId: waMessageId,
            mergedWaMessageIds: [waMessageId],
            lastAggregatedAtMs: msgTsMs,
            senderName,
            senderRole: resolvedIdentity.role,
            receivedAt: receivedAtIso,
            intakeType: 'order',
            intakeStatus,
            missingItems,
            missingFields,
            possibleDuplicateOf: dupCheck.possibleDuplicateOf,
            possibleUpdateOf: dupCheck.possibleUpdateOf,
            splitSuspect: dupCheck.splitSuspect,
            splitSuspectOf: dupCheck.splitSuspectOf,
            operationalNotes: operationalNotesFinal,
            isInternalRecord: classified.isInternalRecord,
            isDepositOnly: Boolean(normalized.isDepositOnly),
            duplicateSkuLines: Boolean(normalized.duplicateSkuLines),
            suspiciousUnitLines: Boolean(normalized.suspiciousUnitLines),
            forwardedByStaff: staffForwardedOrder,
            isNewContact,
            newContactReason,
            alertCard,
            reminderAfterAt,
            isTest,
            rawRequestText: fullRawText.slice(0, 4000),
            normalizedLines: normalized.lines,
            unrecognizedItems: normalized.unrecognizedItems,
            depositsSummary: normalized.depositsSummary,
            address: sanitizeAddressField(normalized.address).address || '',
            addressPartial: Boolean(normalized.addressPartial),
            addressMissingHouseNumber: Boolean(normalized.addressMissingHouseNumber),
            unloadingType: normalized.unloadingType,
            requestedTime: normalized.requestedTime,
            orderAction: dupCheck.possibleUpdateOf ? 'append_update' : normalized.orderAction,
            delegatedBy: staffForwardedOrder ? resolvedIdentity.displayName : normalized.delegatedBy,
            accountNote: normalized.accountNote,
            needsApproval: intakeStatus !== 'READY_FOR_RAMI' || !gate.allowed,
            approvalReason: missingFields.join(' | ') || undefined,
          });
        } catch (monErr) {
          const errMsg = monErr instanceof Error ? monErr.message : String(monErr);
          this.pushException({
            kind: 'monitor_creation_failed',
            sourceGroupId,
            sourceGroupName,
            waMessageId,
            reason: `כשל ביצירת הזמנה מנוטרת: ${errMsg}`,
            isTest,
          });
          throw monErr;
        }
        intakeId = monitor.id;
        linkedMonitorId = monitor.id;
      } else {
        const inquiry = await this.monitors.createInquiry({
          phoneKey: safeCustomerPhone || `grp_${sourceGroupId.replace(/\D/g, '').slice(-10)}`,
          displayName: customer.customerName || senderName,
          reason:
            isNewContact
              ? 'איש קשר חדש'
              : classified.intakeType === 'delivery_share'
                ? 'delivery_share'
                : classified.intakeType === 'internal_note'
                  ? 'internal_note'
                  : normalized.isDepositOnly
                    ? 'deposit_only_manual_review'
                    : classified.isCommercialHandoff
                      ? 'commercial_handoff'
                      : 'group_inquiry',
          summary: redactTextForBridge(fullRawText).slice(0, 1400),
          privateForRami: false,
          sourceGroupId,
          sourceGroupName,
          sourceChannel: 'whatsapp_group',
          waMessageId,
          senderName,
          senderRole: resolvedIdentity.role,
          intakeType: classified.intakeType,
          intakeStatus,
          customerMatchStatus: customer.customerMatchStatus,
          matchSource: customer.matchSource,
          missingFields,
          possibleDuplicateOf: dupCheck.possibleDuplicateOf,
          operationalNotes: operationalNotesFinal,
          isInternalRecord: classified.isInternalRecord,
          isDepositOnly: Boolean(normalized.isDepositOnly),
          forwardedByStaff: staffForwardedOrder,
          isNewContact,
          newContactReason,
          contactPhoneMasked: isNewContact ? maskedPhone : undefined,
          alertCard,
          reminderAfterAt,
          isTest,
        });
        intakeId = inquiry.id;
        linkedInquiryId = inquiry.id;
      }

      // Stage 7: Create single structured Hebrew task for Rami scheduled AFTER reminderDelayMinutes (NEVER immediate!), deduplicated by waMessageId
      const existingTaskByWa =
        (aggregatableMonitor?.linkedTaskId ? this.tasks.get(aggregatableMonitor.linkedTaskId) : null) ||
        (aggregatableMonitor?.waMessageId ? this.tasks.findByWaMessageId(aggregatableMonitor.waMessageId) : null) ||
        this.tasks.findByWaMessageId(waMessageId);
      const task = existingTaskByWa || (await this.tasks.create({
        kind: 'work',
        title: alertCard.split('\n')[0] || `קליטה מקבוצת ${sourceGroupName}`,
        description: alertCard,
        dueDate: reminderDueDate,
        dueTime: reminderDueTime,
        place: normalized.address || sourceGroupName,
        sourceGroupId,
        sourceGroupName,
        waMessageId,
        linkedMonitorId,
        linkedInquiryId,
        intakeStatus,
        reminderAfterAt,
        isTest,
      }));

      if (!isExistingRecord) {
        if (linkedMonitorId) {
          await this.monitors.attachMonitorTaskId(linkedMonitorId, task.id);
        } else if (linkedInquiryId) {
          await this.monitors.attachInquiryTaskId(linkedInquiryId, task.id);
        }
        // Single initial card alert per waMessageId (no immediate ⏰ reminder!)
        if (!this.notifiedWaIds.has(waMessageId)) {
          this.notifiedWaIds.add(waMessageId);
          process.stdout.write(
            `${JSON.stringify({ event: 'group_intake_single_alert', waMessageId, intakeId, sourceGroupId, reminderAfterAt })}\n`,
          );
        }
      }

      if (!isExistingRecord && (intakeStatus === 'MANUAL_REVIEW' || classified.intakeType === 'exception')) {
        this.pushException({
          kind: 'manual_review',
          sourceGroupId,
          sourceGroupName,
          waMessageId,
          reason: missingItems[0] || classified.reason,
          isTest,
        });
      }

      this.recordDedup({
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        intakeId,
        intakeType: classified.intakeType,
        status: intakeStatus,
        firstSeenAt: this.dedup.get(waMessageId)?.firstSeenAt || nowIso,
        lastSeenAt: nowIso,
        processingState: 'processed',
        isTest,
      });

      gMeta.lastSuccessfulIntakeAt = nowIso;
      gMeta.lastError = null;
      await this.flush();

      emitIntakeLog({
        event: 'whatsapp_group_intake',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        action: 'processed',
        intakeType: classified.intakeType,
        status: intakeStatus,
        reason: classified.reason,
        durationMs: Date.now() - startMs,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.recordDedup({
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        intakeId: '',
        intakeType: 'exception',
        status: 'FAILED',
        firstSeenAt: this.dedup.get(waMessageId)?.firstSeenAt || nowIso,
        lastSeenAt: nowIso,
        processingState: 'failed',
        skipReason: redactTextForBridge(errMsg).slice(0, 200),
        isTest,
      });
      gMeta.lastError = redactTextForBridge(errMsg).slice(0, 240);
      this.pushException({
        kind: 'processing_failed',
        sourceGroupId,
        sourceGroupName,
        waMessageId,
        reason: errMsg,
        isTest,
      });
      await this.flush();
      emitIntakeLog({
        event: 'whatsapp_group_intake',
        waMessageId,
        sourceGroupId,
        sourceGroupName,
        action: 'failed',
        intakeType: 'exception',
        status: 'FAILED',
        reason: errMsg,
        durationMs: Date.now() - startMs,
      });
    }
  }

  /**
   * Single-flight backfill executed after WhatsApp `ready` or reconnect (or manual "בדוק קבוצות עכשיו").
   * Verifies group membership, fetches recent messages, and queues unseen message IDs only.
   */
  async runBackfill(options: {
    limit?: number;
    sinceMs?: number;
    reason?: string;
  } = {}): Promise<{ started: boolean; alreadyRunning: boolean; snapshot: GroupIntakeStatusSnapshot; queuedCount: number }> {
    await this.init();
    if (this.backfillInProgress) {
      return {
        started: false,
        alreadyRunning: true,
        snapshot: this.getStatusSnapshot(),
        queuedCount: 0,
      };
    }

    this.backfillInProgress = true;
    const nowIso = new Date().toISOString();
    const limit = Math.min(100, Math.max(1, options.limit ?? BACKFILL_DEFAULT_LIMIT));
    const sinceMs = options.sinceMs ?? Date.now() - BACKFILL_LOOKBACK_MS;
    let queuedCount = 0;

    try {
      const bridgeConnected = Boolean(this.bridge.getStatus().connected);
      if (!bridgeConnected || !this.bridge.listGroupIds || !this.bridge.fetchGroupMessages) {
        for (const grp of WATCHED_ORDER_GROUPS_SERVER) {
          const gMeta = this.getOrCreateGroupMeta(grp.id);
          gMeta.lastCheckedAt = nowIso;
          if (!bridgeConnected) {
            gMeta.membership = 'unknown';
            gMeta.lastBackfillStatus = 'unknown';
            gMeta.lastError = 'whatsapp_not_connected';
          }
        }
        this.lastBackfillAt = nowIso;
        await this.flush();
        return {
          started: true,
          alreadyRunning: false,
          snapshot: this.getStatusSnapshot(),
          queuedCount: 0,
        };
      }

      const memberIds = new Set(await this.bridge.listGroupIds());

      for (const grp of WATCHED_ORDER_GROUPS_SERVER) {
        if (!grp.id) continue;
        const gMeta = this.getOrCreateGroupMeta(grp.id);
        gMeta.lastCheckedAt = nowIso;

        if (!memberIds.has(grp.id)) {
          gMeta.membership = 'not_member';
          gMeta.lastBackfillStatus = 'not_member';
          gMeta.lastError = 'החשבון המחובר אינו חבר בקבוצה או שהקבוצה לא נמצאה';
          this.pushException({
            kind: 'group_not_member',
            sourceGroupId: grp.id,
            sourceGroupName: grp.name,
            reason: `הקבוצה "${grp.name}" לא נמצאה בחשבון המחובר (${options.reason || 'backfill'})`,
          });
          emitIntakeLog({
            event: 'whatsapp_group_intake',
            waMessageId: '',
            sourceGroupId: grp.id,
            sourceGroupName: grp.name,
            action: 'failed',
            intakeType: 'exception',
            status: 'FAILED',
            reason: 'group_not_member',
            durationMs: 0,
          });
          continue;
        }

        gMeta.membership = 'member';
        try {
          const msgs = await this.bridge.fetchGroupMessages(grp.id, { limit, sinceMs });
          for (const rawMsg of msgs) {
            const enq = await this.enqueueMessage({
              ...rawMsg,
              chatId: grp.id,
              groupName: rawMsg.groupName || grp.name,
            });
            if (enq.accepted) queuedCount += 1;
          }
          gMeta.lastBackfillStatus = 'ok';
          gMeta.lastError = null;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          gMeta.lastBackfillStatus = 'backfill_failed';
          gMeta.lastError = redactTextForBridge(errMsg).slice(0, 240);
          this.pushException({
            kind: 'backfill_failed',
            sourceGroupId: grp.id,
            sourceGroupName: grp.name,
            reason: `כשל בהשלמת היסטוריה לקבוצה "${grp.name}": ${errMsg}`,
          });
          emitIntakeLog({
            event: 'whatsapp_group_intake',
            waMessageId: '',
            sourceGroupId: grp.id,
            sourceGroupName: grp.name,
            action: 'failed',
            intakeType: 'exception',
            status: 'FAILED',
            reason: `backfill_failed: ${errMsg}`,
            durationMs: 0,
          });
        }
      }

      this.lastBackfillAt = nowIso;
      await this.flush();
      await this.waitForIdle();
      return {
        started: true,
        alreadyRunning: false,
        snapshot: this.getStatusSnapshot(),
        queuedCount,
      };
    } finally {
      this.backfillInProgress = false;
    }
  }

  /**
   * Prevents known Puppeteer navigation crashes from crashing the whole server.
   * Marks WhatsApp disconnected, records visible diagnostic exception, and schedules a single controlled reconnect.
   */
  async handleClientError(err: unknown, options: { reconnectDelayMs?: number } = {}): Promise<{
    handled: boolean;
    isNavigationError: boolean;
    reconnectScheduled: boolean;
  }> {
    await this.init();
    const errMsg = err instanceof Error ? err.message : String(err || 'unknown_client_error');
    const isNav = isPuppeteerNavigationError(err);
    const safeMsg = redactTextForBridge(errMsg).slice(0, 300);
    this.lastClientError = safeMsg;

    if (isNav) {
      this.bridge.setConnected?.(false, safeMsg);
      this.pushException({
        kind: 'puppeteer_navigation_error',
        sourceGroupId: '',
        sourceGroupName: 'whatsapp-web.js',
        reason: `שגיאת ניווט Puppeteer (התהליך לא הופל): ${safeMsg}`,
      });
      await this.flush();
      emitIntakeLog({
        event: 'whatsapp_group_intake',
        waMessageId: '',
        sourceGroupId: '',
        sourceGroupName: 'whatsapp-web.js',
        action: 'failed',
        intakeType: 'exception',
        status: 'FAILED',
        reason: 'puppeteer_navigation_error_caught',
        durationMs: 0,
      });

      const scheduled = this.scheduleControlledReconnect(options.reconnectDelayMs ?? 1500);
      return { handled: true, isNavigationError: true, reconnectScheduled: scheduled };
    }

    this.pushException({
      kind: 'processing_failed',
      sourceGroupId: '',
      sourceGroupName: 'whatsapp-web.js',
      reason: `שגיאת לקוח WhatsApp: ${safeMsg}`,
    });
    await this.flush();
    return { handled: false, isNavigationError: false, reconnectScheduled: false };
  }

  private scheduleControlledReconnect(delayMs: number): boolean {
    if (!this.bridge.reconnect) return false;
    if (this.reconnectTimer || this.reconnectInProgress) return false;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.reconnectInProgress) return;
      this.reconnectInProgress = true;
      this.reconnectAttempts += 1;
      this.lastReconnectAt = new Date().toISOString();

      void this.bridge
        .reconnect!()
        .then(async (res) => {
          if (res.ok) {
            await this.runBackfill({ reason: 'after_controlled_reconnect' });
          } else {
            this.lastClientError = redactTextForBridge(res.error || 'reconnect_failed');
          }
          await this.flush();
        })
        .catch(async (recErr) => {
          this.lastClientError = redactTextForBridge(recErr instanceof Error ? recErr.message : String(recErr));
          await this.flush();
        })
        .finally(() => {
          this.reconnectInProgress = false;
        });
    }, Math.max(25, delayMs));
    return true;
  }

  getExceptions(limit = 50): GroupIntakeException[] {
    return this.exceptions.slice(0, Math.min(200, Math.max(1, limit)));
  }

  getStatusSnapshot(): GroupIntakeStatusSnapshot {
    const monitors = this.monitors.listMonitors(500);
    const inquiries = this.monitors.listInquiries(false);

    const groups: GroupRuntimeStatus[] = WATCHED_ORDER_GROUPS_SERVER.map((grp) => {
      const meta = this.groupMeta.get(grp.id);
      const grpMonitors = monitors.filter((m) => m.sourceGroupId === grp.id);
      const grpInquiries = inquiries.filter((i) => i.sourceGroupId === grp.id);

      const realOrders = grpMonitors.filter((m) => !m.isTest && (m.intakeType === 'order' || !m.intakeType)).length;
      const realInquiries = grpInquiries.filter((i) => !i.isTest && (i.intakeType === 'inquiry' || !i.intakeType)).length;
      const realDeliveryShares = grpInquiries.filter((i) => !i.isTest && i.intakeType === 'delivery_share').length;
      const realExceptions =
        grpMonitors.filter((m) => !m.isTest && m.intakeStatus === 'MANUAL_REVIEW').length +
        grpInquiries.filter((i) => !i.isTest && (i.intakeType === 'exception' || i.intakeStatus === 'MANUAL_REVIEW')).length +
        this.exceptions.filter((e) => !e.isTest && e.sourceGroupId === grp.id && (e.kind === 'backfill_failed' || e.kind === 'group_not_member' || e.kind === 'processing_failed')).length;
      const testRecordsCount =
        grpMonitors.filter((m) => Boolean(m.isTest)).length +
        grpInquiries.filter((i) => Boolean(i.isTest)).length;

      return {
        id: grp.id,
        name: grp.name,
        isOrderGroup: grp.isOrderGroup,
        classification: grp.classification,
        membership: meta?.membership || 'unknown',
        lastCheckedAt: meta?.lastCheckedAt || null,
        lastMessageSeenAt: meta?.lastMessageSeenAt || null,
        lastSuccessfulIntakeAt: meta?.lastSuccessfulIntakeAt || null,
        ordersCount: realOrders,
        inquiriesCount: realInquiries,
        deliverySharesCount: realDeliveryShares,
        exceptionsCount: realExceptions,
        testRecordsCount,
        lastBackfillStatus: meta?.lastBackfillStatus || 'unknown',
        lastError: meta?.lastError || null,
      };
    });

    const totals = groups.reduce(
      (acc, g) => {
        acc.realOrders += g.ordersCount;
        acc.realInquiries += g.inquiriesCount;
        acc.realDeliveryShares += g.deliverySharesCount;
        acc.realExceptions += g.exceptionsCount;
        acc.testRecords += g.testRecordsCount;
        if (g.membership === 'member') acc.memberGroups += 1;
        else if (g.membership === 'not_member') acc.notMemberGroups += 1;
        else acc.unknownGroups += 1;
        return acc;
      },
      {
        realOrders: 0,
        realInquiries: 0,
        realDeliveryShares: 0,
        realExceptions: 0,
        testRecords: 0,
        memberGroups: 0,
        notMemberGroups: 0,
        unknownGroups: 0,
      },
    );

    return {
      checkedAt: new Date().toISOString(),
      whatsappConnected: Boolean(this.bridge.getStatus().connected),
      backfillInProgress: this.backfillInProgress,
      lastBackfillAt: this.lastBackfillAt,
      queuePending: this.queue.length,
      queueActive: this.activeWorkers,
      dedupCount: this.dedup.size,
      reconnectAttempts: this.reconnectAttempts,
      lastReconnectAt: this.lastReconnectAt,
      lastClientError: this.lastClientError,
      totals,
      groups,
      exceptions: this.exceptions.slice(0, 50),
    };
  }

  /**
   * Evaluates active order-monitor / inquiry tasks and emits AT MOST ONE unified reminder
   * strictly AFTER reminderDelayMinutes (default 30 min) if the record is still unhandled.
   */
  async evaluateDueOrderReminders(nowMs = Date.now()): Promise<Array<{
    key: string;
    taskId: string;
    waMessageId?: string;
    linkedMonitorId?: string;
    linkedInquiryId?: string;
    text: string;
    sentAt: string;
  }>> {
    await this.init();
    const tasks = this.tasks.list();
    const sent: Array<{
      key: string;
      taskId: string;
      waMessageId?: string;
      linkedMonitorId?: string;
      linkedInquiryId?: string;
      text: string;
      sentAt: string;
    }> = [];
    const nowIso = new Date(nowMs).toISOString();

    for (const task of tasks) {
      if (task.status !== 'active' || task.notify === false) continue;
      if (!task.linkedMonitorId && !task.linkedInquiryId) continue;
      if (task.reminderSentAt) continue;

      const key = String(task.waMessageId || task.linkedMonitorId || task.linkedInquiryId || task.id).trim();
      if (!key || this.sentUnifiedReminderKeys.has(key)) continue;

      const dueAtMs = task.reminderAfterAt
        ? Date.parse(task.reminderAfterAt)
        : (Date.parse(task.createdAt || '') + this.reminderDelayMinutes * 60_000);
      if (!Number.isFinite(dueAtMs) || nowMs < dueAtMs) continue;

      const monitor = task.linkedMonitorId ? this.monitors.getMonitor(task.linkedMonitorId) : null;
      const inquiry = task.linkedInquiryId ? this.monitors.getInquiry(task.linkedInquiryId) : null;
      if (monitor && (monitor.resolved || monitor.status === 'comax_recorded' || monitor.status === 'closed' || monitor.handledByOwnerAt || monitor.reminderSentAt)) {
        continue;
      }
      if (inquiry && (inquiry.status === 'resolved' || inquiry.handledByOwnerAt || inquiry.reminderSentAt)) {
        continue;
      }

      const label = (monitor?.customerName || inquiry?.displayName || task.sourceGroupName || 'לקוח').trim();
      const firstLine = (monitor?.alertCard || inquiry?.alertCard || task.title || '').split('\n')[0].trim();
      const reminderText = `⏰ תזכורת פנייה פתוחה (${this.reminderDelayMinutes} דק׳): ${firstLine || label}`;

      this.sentUnifiedReminderKeys.add(key);
      await this.tasks.markReminderSent(task.id, nowIso);
      await this.monitors.markReminderSent({
        monitorId: monitor?.id,
        inquiryId: inquiry?.id,
        timestampIso: nowIso,
      });

      const entry = {
        key,
        taskId: task.id,
        waMessageId: task.waMessageId,
        linkedMonitorId: monitor?.id,
        linkedInquiryId: inquiry?.id,
        text: reminderText,
        sentAt: nowIso,
      };
      sent.push(entry);
      process.stdout.write(`${JSON.stringify({ event: 'group_intake_unified_reminder', ...entry })}\n`);
    }

    return sent;
  }

  close(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async flush(): Promise<void> {
    const dedupObj: Record<string, GroupIntakeDedupEntry> = {};
    for (const [k, v] of this.dedup.entries()) {
      dedupObj[k] = v;
    }
    const metaObj: PersistedGroupState['groupMeta'] = {};
    for (const [k, v] of this.groupMeta.entries()) {
      metaObj[k] = v;
    }
    await writeJsonAtomic(this.filePath, {
      version: 1,
      dedup: dedupObj,
      groupMeta: metaObj,
      exceptions: this.exceptions.slice(0, MAX_EXCEPTIONS),
      lastBackfillAt: this.lastBackfillAt,
      reconnectAttempts: this.reconnectAttempts,
      lastReconnectAt: this.lastReconnectAt,
      lastClientError: this.lastClientError,
    } satisfies PersistedGroupState);
  }
}
