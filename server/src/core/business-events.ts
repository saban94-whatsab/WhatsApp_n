import crypto from 'node:crypto';
import type {
  ContactMemoryDocument,
  InquiryRecord,
  NormalizedOrderLine,
  OrderMonitorRecord,
} from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from '../memory/json-atomic.ts';
import { isHarelIdentifier, normalizePhoneKey } from '../memory/contact-memory.ts';
import { CONTROL_CHANNEL_CONFIG, KNOWN_ORDER_GROUPS } from './control-policy.ts';
import {
  containsPersonalSummary,
  deepSanitizeForBridge,
  isPersonalContactIdentifier,
  redactTextForBridge,
  verifyPrivacyClean,
} from '../integrations/bridge-privacy-filter.ts';

export type BusinessEventType =
  | 'business_inquiry_created'
  | 'business_inquiry_updated'
  | 'order_monitor_created'
  | 'order_monitor_updated'
  | 'manual_review_required'
  | 'pending_rami_approval'
  | 'whatsapp_disconnected'
  | 'whatsapp_reconnected'
  | 'global_mute_changed';

export interface BusinessEventOrderPayload {
  monitorId: string;
  customerName: string;
  companyName: string;
  address: string;
  unloadingType: string;
  requestedTime: string;
  verifiedItems: Array<{
    sku: string | null;
    name: string;
    qty: number | null;
    unit: string;
    status: 'OK' | 'MANUAL_REVIEW';
  }>;
  unrecognizedItems: string[];
  comaxOrderNumber: string;
  requiresDepositCheck: boolean;
  depositsSummary: string;
  status: string;
}

export interface BusinessEventRecord {
  eventId: string;
  type: BusinessEventType;
  occurredAt: string;
  updatedAt: string;
  source: 'customer_inquiry' | 'order_monitor' | 'whatsapp_bridge' | 'global_mute';
  sourceId: string;
  scope: 'business' | 'management';
  status: string;
  contactName: string;
  phoneMasked: string;
  sourceGroupName: string;
  summary: string;
  manualReview: boolean;
  manualReviewReason: string | null;
  order: BusinessEventOrderPayload | null;
}

interface PersistedEventIndexState {
  version: number;
  lastMaterialHashBySource: Record<string, string>;
  lastSeenStatus?: {
    whatsappConnected: boolean | null;
    allMuted: boolean | null;
  };
  events: BusinessEventRecord[];
}

interface DecodedCursor {
  v: 1;
  t: string;
  id: string;
}

const MAX_DERIVED_EVENTS = 1500;
const MANAGEMENT_NAME_PATTERN = /(?:הראל\s*אידלסון|ורד\s*אידלסון|harel\s*idelson|vered\s*idelson)/i;

export function formatPhoneMaskedBullets(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length <= 4) return '••••';
  return `•••${digits.slice(-4)}`;
}

function stableHash(parts: unknown[]): string {
  const hash = crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return hash.slice(0, 20);
}

function resolveGroupName(sourceGroupId: string): string {
  const s = String(sourceGroupId || '').trim();
  if (!s) return '';
  const match = KNOWN_ORDER_GROUPS.find((g) => g.name === s);
  if (match) return match.name;
  // Never expose long raw WhatsApp group JIDs (@g.us) to the bridge
  if (/@g\.us$/i.test(s) || /^\d{12,}$/.test(s)) return 'קבוצת הזמנות';
  return redactTextForBridge(s);
}

function isManagementContact(
  phoneOrId: string,
  displayName: string,
  contactsByKey: Map<string, ContactMemoryDocument>,
): boolean {
  if (isHarelIdentifier(phoneOrId)) return true;
  if (MANAGEMENT_NAME_PATTERN.test(displayName)) return true;
  const norm = normalizePhoneKey(phoneOrId);
  const doc = norm ? contactsByKey.get(norm) : undefined;
  if (doc) {
    if (doc.identity.isHarel) return true;
    if (MANAGEMENT_NAME_PATTERN.test(doc.identity.displayName)) return true;
  }
  return false;
}

function isRamiControlPhone(phoneOrId: string, ownerPhoneConfig: string): boolean {
  const norm = normalizePhoneKey(phoneOrId);
  if (!norm) return false;
  const controlNorm = normalizePhoneKey(CONTROL_CHANNEL_CONFIG.ownerPhone);
  const ownerNorm = normalizePhoneKey(ownerPhoneConfig);
  return norm === controlNorm || (Boolean(ownerNorm) && norm === ownerNorm);
}

function buildSafeOrderPayload(rec: OrderMonitorRecord, contactsByKey: Map<string, ContactMemoryDocument>): BusinessEventOrderPayload {
  const normPhone = normalizePhoneKey(rec.customerPhone);
  const contactDoc = normPhone ? contactsByKey.get(normPhone) : undefined;
  const lines = Array.isArray(rec.normalizedLines) ? rec.normalizedLines : [];
  const verifiedItems = lines.map((line: NormalizedOrderLine) => ({
    sku: line.sku || null,
    name: redactTextForBridge(line.normalized_desc || line.productName || ''),
    qty: typeof line.qty === 'number' ? line.qty : typeof line.quantity === 'number' ? line.quantity : null,
    unit: String(line.unit || ''),
    status: line.status === 'MANUAL_REVIEW' || !line.matched ? ('MANUAL_REVIEW' as const) : ('OK' as const),
  }));
  const unrecognizedItems = Array.isArray(rec.unrecognizedItems)
    ? rec.unrecognizedItems.map((item) => redactTextForBridge(String(item || '')))
    : [];
  const requiresDepositCheck =
    /פקדון|פיקדון|בלה|משטח|60002|60060|60006/.test(rec.depositsSummary || '') ||
    lines.some((l) => Boolean(l.depositSku));

  return {
    monitorId: rec.id,
    customerName: redactTextForBridge(rec.customerName || ''),
    companyName: redactTextForBridge(contactDoc?.business_context.companyName || ''),
    address: redactTextForBridge(rec.address || ''),
    unloadingType: String(rec.unloadingType || ''),
    requestedTime: redactTextForBridge(rec.requestedTime || ''),
    verifiedItems,
    unrecognizedItems,
    comaxOrderNumber: String(rec.comaxOrderNumber || ''),
    requiresDepositCheck,
    depositsSummary: redactTextForBridge(rec.depositsSummary || ''),
    status: String(rec.status || ''),
  };
}

export function encodeEventCursor(occurredAt: string, eventId: string): string {
  const payload: DecodedCursor = { v: 1, t: occurredAt, id: eventId };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeEventCursor(rawCursor: string): DecodedCursor | null {
  const trimmed = String(rawCursor || '').trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  try {
    const json = JSON.parse(Buffer.from(trimmed, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (!json || typeof json !== 'object') return null;
    if (json.v !== 1) return null;
    if (typeof json.t !== 'string' || typeof json.id !== 'string') return null;
    if (!json.id.startsWith('evt_') || !/^[a-zA-Z0-9_]+$/.test(json.id)) return null;
    const ms = Date.parse(json.t);
    if (!Number.isFinite(ms)) return null;
    return { v: 1, t: new Date(ms).toISOString(), id: json.id };
  } catch {
    return null;
  }
}

export function sortEventsDeterministic(events: BusinessEventRecord[]): BusinessEventRecord[] {
  return [...events].sort((a, b) => {
    const tA = Date.parse(a.occurredAt) || 0;
    const tB = Date.parse(b.occurredAt) || 0;
    if (tA !== tB) return tA - tB;
    return a.eventId.localeCompare(b.eventId);
  });
}

export class BusinessEventsIndex {
  private readonly filePath: string;
  private lastMaterialHashBySource: Record<string, string> = {};
  private lastSeenStatus: { whatsappConnected: boolean | null; allMuted: boolean | null } = {
    whatsappConnected: null,
    allMuted: null,
  };
  private events: BusinessEventRecord[] = [];
  private initialized = false;

  constructor(options: { dataDir: string }) {
    this.filePath = resolveSafePath(options.dataDir, 'business_events_index.json');
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedEventIndexState>(this.filePath, {
      version: 1,
      lastMaterialHashBySource: {},
      lastSeenStatus: { whatsappConnected: null, allMuted: null },
      events: [],
    });
    this.lastMaterialHashBySource =
      loaded.lastMaterialHashBySource && typeof loaded.lastMaterialHashBySource === 'object'
        ? loaded.lastMaterialHashBySource
        : {};
    this.lastSeenStatus = {
      whatsappConnected:
        typeof loaded.lastSeenStatus?.whatsappConnected === 'boolean'
          ? loaded.lastSeenStatus.whatsappConnected
          : null,
      allMuted:
        typeof loaded.lastSeenStatus?.allMuted === 'boolean'
          ? loaded.lastSeenStatus.allMuted
          : null,
    };
    this.events = Array.isArray(loaded.events) ? loaded.events.slice(-MAX_DERIVED_EVENTS) : [];
    this.initialized = true;
  }

  private pushIfAbsent(evt: BusinessEventRecord): boolean {
    if (this.events.some((e) => e.eventId === evt.eventId)) return false;
    this.events.push(evt);
    if (this.events.length > MAX_DERIVED_EVENTS) {
      this.events = sortEventsDeterministic(this.events).slice(-MAX_DERIVED_EVENTS);
    }
    return true;
  }

  /**
   * Synchronizes the derived read-only index from existing truth stores ONLY.
   * Never creates a competing source of truth and never writes personal data.
   */
  async syncFromStores(params: {
    inquiries: InquiryRecord[];
    monitors: OrderMonitorRecord[];
    contactsByKey: Map<string, ContactMemoryDocument>;
    whatsappConnected: boolean;
    allMuted: boolean;
    ownerPhone: string;
    nowIso?: string;
  }): Promise<void> {
    await this.init();
    const nowIso = params.nowIso || new Date().toISOString();
    let changed = false;

    // 1. Business / Management inquiries (strictly filtered)
    for (const inq of params.inquiries) {
      if (inq.privateForRami) continue;
      if (isPersonalContactIdentifier(inq.phoneKey, params.contactsByKey)) continue;
      if (
        containsPersonalSummary(inq.summary) ||
        containsPersonalSummary(inq.reason) ||
        containsPersonalSummary(inq.displayName)
      ) {
        continue;
      }

      const isMgmt = isManagementContact(inq.phoneKey, inq.displayName, params.contactsByKey);
      const sourceKey = `inq:${inq.id}`;
      const materialPayload = {
        status: inq.status,
        summary: inq.summary,
        reason: inq.reason,
        resolutionNote: inq.resolutionNote || '',
      };
      const matHash = stableHash([sourceKey, materialPayload]);
      const prevHash = this.lastMaterialHashBySource[sourceKey];

      if (prevHash === matHash) continue;

      const isUpdate = Boolean(prevHash);
      const occurredAt = inq.resolvedAt || inq.createdAt || nowIso;
      const type: BusinessEventType = isUpdate ? 'business_inquiry_updated' : 'business_inquiry_created';
      const eventId = `evt_${stableHash([sourceKey, type, matHash])}`;

      const evt = deepSanitizeForBridge({
        eventId,
        type,
        occurredAt,
        updatedAt: occurredAt,
        source: 'customer_inquiry',
        sourceId: inq.id,
        scope: isMgmt ? 'management' : 'business',
        status: inq.status === 'resolved' ? 'resolved' : 'handed_off',
        contactName: redactTextForBridge(inq.displayName || ''),
        phoneMasked: formatPhoneMaskedBullets(inq.phoneKey),
        sourceGroupName: '',
        summary: redactTextForBridge(inq.summary || inq.reason || 'פנייה עסקית'),
        manualReview: inq.status === 'open',
        manualReviewReason: inq.status === 'open' ? redactTextForBridge(inq.reason || 'ממתין לטיפול') : null,
        order: null,
      }) as BusinessEventRecord;

      if (verifyPrivacyClean(evt) && this.pushIfAbsent(evt)) {
        changed = true;
      }
      this.lastMaterialHashBySource[sourceKey] = matHash;
      changed = true;
    }

    // 2. Order monitors (strictly excluding personal/family and Rami's private control/training line)
    for (const mon of params.monitors) {
      if (mon.kind === 'self_echo' || mon.kind === 'media_only') continue;
      if (!mon.sourceGroupId && isRamiControlPhone(mon.customerPhone, params.ownerPhone)) continue;
      if (isPersonalContactIdentifier(mon.customerPhone, params.contactsByKey)) continue;
      if (containsPersonalSummary(mon.customerName) || containsPersonalSummary(mon.inquiryNote)) continue;

      const isMgmt = isManagementContact(mon.customerPhone, mon.customerName, params.contactsByKey);
      const orderPayload = buildSafeOrderPayload(mon, params.contactsByKey);
      const manualReviewLines = orderPayload.verifiedItems.filter((i) => i.status === 'MANUAL_REVIEW');
      const needsManualReview =
        manualReviewLines.length > 0 ||
        orderPayload.unrecognizedItems.length > 0 ||
        mon.status === 'blocked_unknown_customer' ||
        mon.status === 'needs_approval';
      const needsRamiApproval =
        mon.status === 'pending_rami_approval' || mon.status === 'needs_approval' || Boolean(mon.needsApproval);

      const sourceKey = `mon:${mon.id}`;
      const materialPayload = {
        status: mon.status,
        resolved: mon.resolved,
        comaxOrderNumber: mon.comaxOrderNumber,
        unrecognizedItems: orderPayload.unrecognizedItems,
        verifiedItems: orderPayload.verifiedItems,
        inquiryNote: mon.inquiryNote,
        needsManualReview,
        needsRamiApproval,
      };
      const matHash = stableHash([sourceKey, materialPayload]);
      const prevHash = this.lastMaterialHashBySource[sourceKey];
      if (prevHash === matHash) continue;

      const isUpdate = Boolean(prevHash);
      const occurredAt = mon.updatedAt || mon.createdAt || nowIso;

      let type: BusinessEventType = isUpdate ? 'order_monitor_updated' : 'order_monitor_created';
      if (needsRamiApproval) type = 'pending_rami_approval';
      else if (needsManualReview) type = 'manual_review_required';

      const eventId = `evt_${stableHash([sourceKey, type, matHash])}`;
      const reviewReasons: string[] = [];
      if (mon.status === 'blocked_unknown_customer') reviewReasons.push('לקוח לא מזוהה בקומקס');
      if (mon.approvalReason) reviewReasons.push(redactTextForBridge(mon.approvalReason));
      if (orderPayload.unrecognizedItems.length > 0) {
        reviewReasons.push(`פריטים לבדיקה ידנית: ${orderPayload.unrecognizedItems.length}`);
      }
      if (manualReviewLines.length > 0 && orderPayload.unrecognizedItems.length === 0) {
        reviewReasons.push(`שורות MANUAL_REVIEW: ${manualReviewLines.length}`);
      }

      const evt = deepSanitizeForBridge({
        eventId,
        type,
        occurredAt,
        updatedAt: mon.updatedAt || occurredAt,
        source: 'order_monitor',
        sourceId: mon.id,
        scope: isMgmt ? 'management' : 'business',
        status: mon.status,
        contactName: redactTextForBridge(mon.customerName || ''),
        phoneMasked: formatPhoneMaskedBullets(mon.customerPhone),
        sourceGroupName: resolveGroupName(mon.sourceGroupId),
        summary: redactTextForBridge(
          `${mon.customerName || 'לקוח'} — ${orderPayload.verifiedItems.length} שורות מוצר · סטטוס: ${mon.status}`,
        ),
        manualReview: needsManualReview,
        manualReviewReason: reviewReasons.length > 0 ? reviewReasons.join(' | ') : null,
        order: orderPayload,
      }) as BusinessEventRecord;

      if (verifyPrivacyClean(evt) && this.pushIfAbsent(evt)) {
        changed = true;
      }
      this.lastMaterialHashBySource[sourceKey] = matHash;
      changed = true;
    }

    // 3. WhatsApp connection transitions (emit ONCE per transition)
    if (this.lastSeenStatus.whatsappConnected === null) {
      this.lastSeenStatus.whatsappConnected = params.whatsappConnected;
      changed = true;
    } else if (this.lastSeenStatus.whatsappConnected !== params.whatsappConnected) {
      const nextConnected = params.whatsappConnected;
      const type: BusinessEventType = nextConnected ? 'whatsapp_reconnected' : 'whatsapp_disconnected';
      const bucket = nowIso.slice(0, 19);
      const eventId = `evt_${stableHash(['whatsapp_bridge', type, nextConnected, bucket])}`;
      const evt: BusinessEventRecord = {
        eventId,
        type,
        occurredAt: nowIso,
        updatedAt: nowIso,
        source: 'whatsapp_bridge',
        sourceId: 'whatsapp_connection',
        scope: 'business',
        status: nextConnected ? 'connected' : 'disconnected',
        contactName: '',
        phoneMasked: '',
        sourceGroupName: '',
        summary: nextConnected ? 'חיבור WhatsApp חזר לתקינות' : 'חיבור WhatsApp נותק',
        manualReview: !nextConnected,
        manualReviewReason: nextConnected ? null : 'נדרשת בדיקת חיבור WhatsApp בשרת המקומי',
        order: null,
      };
      if (this.pushIfAbsent(evt)) {
        changed = true;
      }
      this.lastSeenStatus.whatsappConnected = nextConnected;
      changed = true;
    }

    // 4. Global mute transitions (emit ONCE per change)
    if (this.lastSeenStatus.allMuted === null) {
      this.lastSeenStatus.allMuted = params.allMuted;
      changed = true;
    } else if (this.lastSeenStatus.allMuted !== params.allMuted) {
      const nextMuted = params.allMuted;
      const bucket = nowIso.slice(0, 19);
      const eventId = `evt_${stableHash(['global_mute', nextMuted, bucket])}`;
      const evt: BusinessEventRecord = {
        eventId,
        type: 'global_mute_changed',
        occurredAt: nowIso,
        updatedAt: nowIso,
        source: 'global_mute',
        sourceId: 'all_muted',
        scope: 'business',
        status: nextMuted ? 'muted' : 'active',
        contactName: '',
        phoneMasked: '',
        sourceGroupName: '',
        summary: nextMuted ? 'השתקה גלובלית הופעלה (allMuted=true)' : 'השתקה גלובלית בוטלה (allMuted=false)',
        manualReview: false,
        manualReviewReason: null,
        order: null,
      };
      if (this.pushIfAbsent(evt)) {
        changed = true;
      }
      this.lastSeenStatus.allMuted = nextMuted;
      changed = true;
    }

    if (changed) {
      await this.flush();
    }
  }

  query(params: {
    since?: string;
    cursor?: string;
    limit?: number;
  }): {
    ok: boolean;
    error?: string;
    events: BusinessEventRecord[];
    hasMore: boolean;
    nextCursor: string | null;
    count: number;
  } {
    const rawLimit = Number(params.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 50;

    let decodedCursor: DecodedCursor | null = null;
    if (params.cursor !== undefined && String(params.cursor).trim() !== '') {
      decodedCursor = decodeEventCursor(String(params.cursor));
      if (!decodedCursor) {
        return {
          ok: false,
          error: 'invalid_cursor',
          events: [],
          hasMore: false,
          nextCursor: null,
          count: 0,
        };
      }
    }

    let sinceMs: number | null = null;
    // Cursor takes precedence over since when both are sent.
    if (!decodedCursor && params.since !== undefined && String(params.since).trim() !== '') {
      const parsedSince = Date.parse(String(params.since).trim());
      if (!Number.isFinite(parsedSince)) {
        return {
          ok: false,
          error: 'invalid_since',
          events: [],
          hasMore: false,
          nextCursor: null,
          count: 0,
        };
      }
      sinceMs = parsedSince;
    }

    const sorted = sortEventsDeterministic(this.events);
    const filtered = sorted.filter((evt) => {
      const evtMs = Date.parse(evt.occurredAt) || 0;
      if (decodedCursor) {
        const curMs = Date.parse(decodedCursor.t);
        if (evtMs > curMs) return true;
        if (evtMs === curMs && evt.eventId > decodedCursor.id) return true;
        return false;
      }
      if (sinceMs !== null) {
        return evtMs >= sinceMs;
      }
      return true;
    });

    const page = filtered.slice(0, limit);
    const hasMore = filtered.length > limit;
    const lastEvent = page.length > 0 ? page[page.length - 1] : null;
    const nextCursor = lastEvent
      ? encodeEventCursor(lastEvent.occurredAt, lastEvent.eventId)
      : decodedCursor
        ? encodeEventCursor(decodedCursor.t, decodedCursor.id)
        : null;

    return {
      ok: true,
      events: page,
      hasMore,
      nextCursor,
      count: page.length,
    };
  }

  async flush(): Promise<void> {
    await writeJsonAtomic(this.filePath, {
      version: 1,
      lastMaterialHashBySource: this.lastMaterialHashBySource,
      lastSeenStatus: this.lastSeenStatus,
      events: this.events.slice(-MAX_DERIVED_EVENTS),
    });
  }
}
