import {NoaTaskItem} from './noaServer';
import {MessageAttachment, ProductCardPayload} from './whatsapp';

export type ContactRole = 'business' | 'family' | 'friend' | 'owner' | 'blocked' | 'unknown';
export type ContextScope = 'business' | 'personal';
export type UnifiedChatFilter = 'all' | 'business' | 'personal' | 'open_inquiries';
export type CalendarEventStatus = 'scheduled' | 'confirmed' | 'completed' | 'cancelled';
export type InquiryCategory = 'handoff' | 'order' | 'task' | 'callback';
export type InquiryStatus = 'open' | 'handed_off' | 'done' | 'muted';
export type DeliveryChannelMode = 'auto' | 'local' | 'cloud';

export interface SharedLocationInfo {
  lat?: number;
  lng?: number;
  address?: string;
  mapsUrl?: string;
  summary?: string;
  updatedAt?: string;
}

export interface ContactMemoryTurn {
  role: 'user' | 'assistant';
  text: string;
  caption?: string;
  imageUrl?: string;
  mediaUrl?: string;
  base64?: string;
  mimeType?: string;
  attachment?: MessageAttachment;
  productCard?: ProductCardPayload;
  mediaSummary?: string;
  timestamp: string;
}

export interface WhatsappContactMemory {
  phoneKey: string;
  ownerId?: string;
  rawIdentifiers: string[];
  identity: {
    phoneKey: string;
    rawIdentifiers: string[];
    displayName: string;
    role: ContactRole;
    tier: string;
    isMom: boolean;
    isFriend: boolean;
    isHarel: boolean;
    avatarUrl?: string;
  };
  business_context: {
    customerNo: string;
    companyName: string;
    sites: string[];
    defaultUnloading: string;
    preferredBranch: string;
    openOrdersSummary: string;
    lastOrderAt: string;
  };
  personal_context: {
    relationshipNotes: string;
    preferences: string;
    toneRules: string;
    lastPersonalNoteAt: string;
  };
  conversation_state: {
    stage: string;
    lastIntent: string;
    sharedLocation: SharedLocationInfo | null;
    lastSeenAt: string;
    messageCount: number;
    isMuted?: boolean;
  };
  recent_turns: ContactMemoryTurn[];
  updatedAtMs?: number;
  source?: 'firestore' | 'bridge';
}

export interface CalendarEventDoc {
  id: string;
  ownerId: string;
  calendarEmail: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  contactName: string;
  contactPhoneKey: string;
  conversationId: string;
  location: string;
  notes: string;
  scope: ContextScope;
  status: CalendarEventStatus;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface NoaInquiryDoc {
  id: string;
  ownerId: string;
  contactPhoneKey: string;
  conversationId: string;
  contactName: string;
  scope: ContextScope;
  category: InquiryCategory;
  summary: string;
  status: InquiryStatus;
  assignee: string;
  dueTime: string;
  createdAtMs: number;
  updatedAtMs: number;
  source?: 'firestore' | 'bridge';
}

export interface BridgeChatMessage {
  id: string;
  clientMsgId?: string;
  waMessageId?: string;
  chatId: string;
  rawChatId?: string;
  lid?: string;
  phoneKey: string;
  canonicalKey?: string;
  aliases?: string[];
  senderName?: string;
  direction: 'inbound' | 'outbound';
  type: 'text' | 'template' | 'image';
  text: string;
  caption?: string;
  imageUrl?: string;
  mediaUrl?: string;
  base64?: string;
  mimeType?: string;
  productCard?: ProductCardPayload;
  mediaSummary?: string;
  status: 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
  channel?: 'local' | 'cloud';
  timestamp: string;
  timestampMs: number;
  createdAt?: string;
}

export interface BridgeChatSummary {
  key: string;
  phoneKey: string;
  canonicalKey: string;
  chatId: string;
  rawChatId?: string;
  lid?: string;
  displayName?: string;
  lastMessagePreview: string;
  lastDirection: 'inbound' | 'outbound';
  lastTimestamp: string;
  lastTimestampMs: number;
  messageCount: number;
}

export type OrderMonitorStatus =
  | 'pending_rami_approval'
  | 'approved_for_comax'
  | 'comax_recorded'
  | 'rejected';

export type OrderExceptionType =
  | 'none'
  | 'container_swap'
  | 'unrecognized_items'
  | 'deposit_check'
  | 'special_logistics';

export interface OrderVerifiedItem {
  id: string;
  lineNumber?: number;
  sku: string;
  name: string;
  productName?: string;
  quantity: number;
  unit: string;
  unitOrDeposit?: string;
  rawText: string;
  source: 'catalog' | 'logistics_dictionary' | 'delivery_sheet' | 'manual_match';
  depositNote?: string;
}

export interface OrderUnrecognizedItem {
  id: string;
  rawText: string;
  requestedQty: number;
  requestedUnit: string;
  status: 'unrecognized' | 'matched';
  statusLabel: string;
  assignedSku: string;
  assignedName: string;
  matchedAtIL?: string;
}

export type IntakeClassification = 'order' | 'inquiry' | 'delivery_share' | 'exception' | 'internal_note';

export interface OrderMonitorDoc {
  id: string;
  ownerId: string;
  contactPhoneKey: string;
  rawPhone: string;
  customerNo: string;
  accountName?: string;
  companyName?: string;
  comaxCustomerId?: string;
  senderName?: string;
  contactName: string;
  customerMatchStatus?: 'matched' | 'unmatched' | 'ambiguous' | 'not_found' | 'management' | 'unknown';
  matchSource?: 'sender' | 'text' | 'quoted' | 'none';
  missingFields?: string[];
  possibleDuplicateOf?: string | null;
  possibleUpdateOf?: string | null;
  splitSuspect?: boolean;
  splitSuspectOf?: string | null;
  operationalNotes?: string[];
  isInternalRecord?: boolean;
  isDepositOnly?: boolean;
  duplicateSkuLines?: boolean;
  suspiciousUnitLines?: boolean;
  intakeStatus?: string;
  sourceGroupId?: string;
  sourceGroupName?: string;
  waMessageId?: string;
  isTest?: boolean;
  intakeType?: IntakeClassification;
  intakeTypeReason?: string;
  exceptionType: OrderExceptionType;
  exceptionReason: string;
  status: OrderMonitorStatus;
  comaxOrderNumber: string;
  rawRequestText: string;
  verifiedItems: OrderVerifiedItem[];
  unrecognizedItems: OrderUnrecognizedItem[];
  openDepositsSummary: string;
  targetSite: string;
  unloadingType: string;
  requestedTime: string;
  localTimeIL: string;
  approvedAtIL: string;
  comaxRecordedAtIL: string;
  inHistory: boolean;
  inquiryOpened: boolean;
  sourceChannel: 'whatsapp' | 'simulator' | 'manual' | 'bridge';
  notes: string;
  createdAtMs: number;
  updatedAtMs: number;
  source?: 'firestore' | 'bridge';
}

export interface GroupRuntimeStatusDoc {
  id: string;
  name: string;
  membership: 'member' | 'not_member' | 'unknown';
  lastCheckedAt: string | null;
  lastMessageSeenAt: string | null;
  lastSuccessfulIntakeAt: string | null;
  ordersCount: number;
  inquiriesCount: number;
  deliverySharesCount: number;
  exceptionsCount: number;
  testRecordsCount: number;
  lastBackfillStatus: 'ok' | 'backfill_failed' | 'not_member' | 'unknown';
  lastError: string | null;
}

export interface GroupIntakeRuntimeSnapshot {
  checkedAt: string;
  whatsappConnected: boolean;
  backfillInProgress: boolean;
  lastBackfillAt: string | null;
  dedupCount: number;
  reconnectAttempts: number;
  lastReconnectAt: string | null;
  lastClientError: string | null;
  groups: GroupRuntimeStatusDoc[];
  exceptions?: Array<{
    id: string;
    kind: string;
    sourceGroupId: string;
    sourceGroupName: string;
    reason: string;
    createdAt: string;
  }>;
}

export interface BridgeLiveSnapshot {
  reachable: boolean;
  checkedAt: string;
  error?: string;
  isNoaReady: boolean;
  allMuted: boolean;
  commandMode: string;
  contacts: WhatsappContactMemory[];
  inquiries: NoaInquiryDoc[];
  chatMutes: Record<string, boolean>;
  chatSummaries?: BridgeChatSummary[];
  recentMessages?: BridgeChatMessage[];
  orderMonitors?: OrderMonitorDoc[];
  tasks?: NoaTaskItem[];
  statusOnlyMode?: boolean;
  serviceName?: string;
}

export interface UnifiedChatSummary {
  key: string; // canonical phoneKey or conversationId
  phoneKey: string;
  conversationId: string | null;
  contactName: string;
  displayPhone: string;
  scope: ContextScope;
  role: ContactRole;
  isMom: boolean;
  isFriend: boolean;
  isHarel: boolean;
  isGroupBlocked: boolean;
  isMuted: boolean;
  hasOpenInquiry: boolean;
  inquiryStatus: InquiryStatus | null;
  conversationStatus: 'open' | 'pending' | 'closed';
  unreadCount: number;
  windowOpen: boolean;
  windowExpiresLabel: string;
  lastMessagePreview: string;
  lastMessageAt: string;
  updatedAtMs: number;
  hasLocation: boolean;
  hasVoice: boolean;
  hasImage: boolean;
  sourceLabel: string;
  contactMemory: WhatsappContactMemory | null;
  upcomingMeetingsCount: number;
  avatarUrl?: string;
}
