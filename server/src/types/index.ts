export type ContactCircle = 'owner' | 'customer' | 'family' | 'friend' | 'blocked' | 'unknown';

export type MemoryCategory = 'business' | 'personal' | 'system';

export type BrainProviderName = 'gemini' | 'claude' | 'local';

export type UnloadingType = 'מנוף' | 'רמפה' | 'ידני' | 'עצמי' | '';

export interface ContactTurnRecord {
  role: 'user' | 'assistant';
  text: string;
  mediaSummary?: string;
  intent?: string;
  timestamp: string;
}

export interface ContactIdentity {
  phoneKey: string;
  rawIdentifiers: string[];
  displayName: string;
  role: ContactCircle;
  tier: string;
  isMom: boolean;
  isFriend: boolean;
  isHarel: boolean;
  isPersonalOnly: boolean;
  awaitingOwnerDictation?: boolean;
  ownerDictationStatus?: 'awaiting_owner_dictation' | 'allow_normal' | 'do_not_reply';
  ownerDictationText?: string;
  ownerDictationAt?: string;
  ownerDictationBy?: string;
  neutralAckSentAt?: string;
}

export interface ContactBusinessContext {
  customerNo: string;
  companyName: string;
  sites: string[];
  defaultUnloading: string;
  preferredBranch: string;
  openOrdersSummary: string;
  lastOrderAt: string;
}

export interface ContactPersonalContext {
  relationshipNotes: string;
  preferences: string;
  toneRules: string;
  lastPersonalNoteAt: string;
}

export interface ContactConversationState {
  stage: string;
  lastIntent: string;
  sharedLocation: Record<string, unknown> | null;
  lastSeenAt: string;
  messageCount: number;
  muted: boolean;
}

export interface ContactMemoryDocument {
  ownerId: string;
  phoneKey: string;
  rawIdentifiers: string[];
  identity: ContactIdentity;
  business_context: ContactBusinessContext;
  personal_context: ContactPersonalContext;
  conversation_state: ContactConversationState;
  recent_turns: ContactTurnRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface SemanticMemoryEntry {
  id: string;
  text: string;
  normalizedText: string;
  category: MemoryCategory;
  phoneKey: string;
  chatId?: string;
  senderName?: string;
  role?: string;
  replyText?: string;
  tags: string[];
  embedding: number[];
  embeddingModel: string;
  source: string;
  createdAt: string;
  ruleId?: string;
  scopeLabel?: string;
  metadata?: Record<string, unknown>;
  quarantined?: boolean;
  legacyNoOwner?: boolean;
}

export interface SemanticSearchResult {
  entry: Omit<SemanticMemoryEntry, 'embedding'>;
  score: number;
}

export interface NoaTask {
  id: string;
  status: 'active' | 'paused' | 'done';
  kind: 'work' | 'private';
  title: string;
  description?: string;
  dueDate: string;
  dow: number | null;
  dueTime: string;
  place: string;
  notify: boolean;
  children: string[];
  sourceGroupId?: string;
  sourceGroupName?: string;
  waMessageId?: string;
  linkedMonitorId?: string;
  linkedInquiryId?: string;
  intakeStatus?: GroupIntakeProcessingStatus;
  reminderAfterAt?: string;
  reminderSentAt?: string;
  isTest?: boolean;
  lastRunAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogProduct {
  sku: string;
  name: string;
  category: string;
  unit: string;
  weightKg?: number;
  techSpec?: string;
  deposit?: string;
  depositSku?: string;
  warehouse?: string;
  driver?: string;
  keywords: string[];
  isTransport?: boolean;
  isDeposit?: boolean;
}

export interface UnifiedComaxCustomer {
  comaxPrimaryNo: string;
  customerNameUnified: string;
  originalNamesAliases: string[];
  phones: string[];
  comaxLinkedIds: Array<{ id: string; label?: string }>;
  siteAddresses: string[];
  depositExempt: boolean;
  keyContractor: string;
  preferredSite: string;
  updatedAt?: string;
}

export interface CustomerSiteRecord {
  siteKey: string;
  address: string;
  customers: string[];
  comaxSiteNo?: string;
  updatedAt?: string;
}

export interface CustomerResolutionResult {
  matched: boolean;
  registryPopulated: boolean;
  customerStatus: 'matched' | 'unknown' | 'ambiguous' | 'registry_empty';
  matchReason?: 'phone' | 'comax_id' | 'name_alias';
  comaxPrimaryNo: string;
  customerNameUnified: string;
  selectedSiteComaxNo: string;
  selectedSiteAddress: string;
  depositExempt: boolean;
  keyContractor: string;
  preferredSite: string;
  needsSiteVerification: boolean;
  siteWarning: string;
  missingFields: string[];
  availableSitesCount: number;
  candidateSites: Array<{ address: string; comaxSiteNo: string; siteKey?: string }>;
}

export interface OrdersSheetRowMap {
  'תאריך קליטה': string;
  'תאריך אספקה': string;
  'שעה': string;
  "מס' הזמנה": string;
  "מס' לקוח": string;
  'שם לקוח': string;
  'איש קשר וטלפון': string;
  'כתובת אספקה': string;
  'מחסן מוצא': string;
  'נהג / משאית': string;
  'פירוט מוצרים': string;
  'משקל (טון)': string | number;
  'פקדון בלות (60002)': string | number;
  'פקדון משטחים (60060/60006)': string | number;
  "מס' תעודת משלוח": string;
  'סטטוס סידור': string;
  'קישור Waze': string;
  'הערות': string;
}

export interface OrdersSheetDraft {
  comaxCustomerNo: string;
  comaxPrimaryNo: string;
  customerOrProjectName: string;
  contactAndPhone: string;
  deliveryAddress: string;
  originWarehouse: string;
  driverOrTruck: string;
  normalizedProducts: string;
  totalWeightKg: number;
  totalWeightTons: number;
  baleDeposit60002: number | '';
  palletDeposit60060: number | '';
  palletDeposit60006: number | '';
  deposit60004: number | '';
  depositExempt: boolean;
  wazeLink: string;
  readyForInjection: boolean;
  approvalGate: 'awaiting_rami_approval' | 'blocked_unknown_customer' | 'approved_for_injection';
  blockers: string[];
  sheetId?: string;
  sheetTab?: string;
  dispatchStatus?: string;
  notes?: string;
  rowObject?: OrdersSheetRowMap;
  rowValues?: Array<string | number>;
}

export type NormalizedLineStatus = 'OK' | 'MANUAL_REVIEW';

export interface NormalizedOrderLine {
  lineNumber: number;
  // Locked strict schema required for every output line
  raw_match: string;
  sku: string | null;
  normalized_desc: string;
  qty: number | null;
  unit: string;
  confidence: number;
  status: NormalizedLineStatus;
  reviewReason?: string;
  // Existing fields kept for backward compatibility
  productName: string;
  quantity: number | null;
  unitOrDeposit: string;
  rawLine: string;
  matched: boolean;
  weightKg?: number;
  lineWeightKg?: number;
  warehouse?: string;
  driver?: string;
  depositSku?: string;
}

export interface NormalizedOrderPayload {
  kind: 'order' | 'inquiry' | 'media_only' | 'self_echo';
  senderPhone: string;
  senderName: string;
  sourceGroupId: string;
  normalizedText: string;
  lines: NormalizedOrderLine[];
  unrecognizedItems: string[];
  depositsSummary: string;
  transportSummary: string;
  comaxCustomerNo: string;
  address: string;
  addressPartial?: boolean;
  addressMissingHouseNumber?: boolean;
  unloadingType: string;
  requestedTime: string;
  timestampIl: string;
  isSelfEcho: boolean;
  orderAction?: 'new' | 'append_update';
  delegatedBy?: string;
  accountNote?: string;
  needsApproval?: boolean;
  approvalReason?: string;
  customerResolution?: CustomerResolutionResult;
  ordersSheetDraft?: OrdersSheetDraft;
  blockedUnknownCustomer?: boolean;
  summaryLine?: string;
  hasManualReview?: boolean;
  operationalNotes?: string[];
  isDepositOnly?: boolean;
  duplicateSkuLines?: boolean;
  suspiciousUnitLines?: boolean;
}

export type OrderMonitorStatus =
  | 'pending_rami_approval'
  | 'needs_approval'
  | 'blocked_unknown_customer'
  | 'approved'
  | 'approved_for_comax'
  | 'comax_recorded'
  | 'inquiry_only'
  | 'closed';

export type SenderRole =
  | 'owner'
  | 'management'
  | 'driver'
  | 'staff'
  | 'customer'
  | 'new_contact'
  | 'personal_family'
  | 'unknown_private';

export interface SenderIdentityEntry {
  role: Exclude<SenderRole, 'new_contact' | 'unknown_private'>;
  displayName: string;
  phones?: string[];
  lids?: string[];
  names?: string[];
  groupIds?: string[];
  maskedPhone?: string;
  matchBySuffixOnly?: boolean;
}

export interface SenderIdentityResolution {
  role: SenderRole;
  displayName: string;
  matchedBy: 'phone' | 'lid' | 'name' | 'customer_registry' | 'default_new_contact';
  maskedPhone: string;
  isInternal: boolean;
}

export type GroupIntakeType = 'order' | 'inquiry' | 'delivery_share' | 'exception' | 'internal_note';
export type GroupIntakeProcessingStatus =
  | 'RECEIVED'
  | 'ANALYZING'
  | 'NORMALIZING'
  | 'READY_FOR_RAMI'
  | 'MANUAL_REVIEW'
  | 'HANDOFF'
  | 'FAILED'
  | 'SKIPPED_DUPLICATE';

export type CustomerMatchStatus = 'matched' | 'unmatched' | 'ambiguous' | 'not_found' | 'management' | 'unknown';
export type CustomerMatchSource = 'phone' | 'whatsapp_id' | 'customer_no' | 'company_name' | 'none';
export type MatchSource = 'sender' | 'text' | 'quoted' | 'none';

export interface OrderMonitorRecord {
  id: string;
  status: OrderMonitorStatus;
  kind: 'order' | 'inquiry' | 'media_only' | 'self_echo';
  customerPhone: string;
  customerName: string;
  contactPhoneMasked?: string;
  customerNo?: string;
  companyName?: string;
  customerMatchStatus?: CustomerMatchStatus;
  customerMatchSource?: CustomerMatchSource;
  matchSource?: MatchSource;
  candidateCustomers?: Array<{ customerNo: string; name: string }>;
  chatId: string;
  sourceGroupId: string;
  sourceGroupName?: string;
  sourceChannel?: 'whatsapp_group' | 'direct_whatsapp' | 'api' | 'ui';
  waMessageId?: string;
  senderName?: string;
  senderRole?: SenderRole;
  receivedAt?: string;
  intakeType?: GroupIntakeType;
  intakeStatus?: GroupIntakeProcessingStatus;
  missingItems?: string[];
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
  forwardedByStaff?: boolean;
  isNewContact?: boolean;
  newContactReason?: string;
  handledByOwnerAt?: string;
  handledByOwnerNote?: string;
  alertCard?: string;
  reminderAfterAt?: string;
  reminderSentAt?: string;
  linkedTaskId?: string;
  isTest?: boolean;
  rawRequestText: string;
  normalizedLines: NormalizedOrderLine[];
  unrecognizedItems: string[];
  depositsSummary: string;
  address: string;
  addressPartial?: boolean;
  addressMissingHouseNumber?: boolean;
  mergedWaMessageIds?: string[];
  lastAggregatedAtMs?: number;
  unloadingType: string;
  requestedTime: string;
  comaxOrderNumber: string;
  inquiryNote: string;
  sourceMessageId?: string;
  orderAction?: 'new' | 'append_update';
  delegatedBy?: string;
  accountNote?: string;
  needsApproval?: boolean;
  approvalReason?: string;
  legacySuspect?: boolean;
  quarantined?: boolean;
  quarantineReason?: string;
  scope?: 'business' | 'personal';
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageRecord {
  id: string;
  chatId: string;
  phoneKey: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  senderName: string;
  groupId?: string;
  direction: 'inbound' | 'outbound';
  timestamp: string;
  meta?: Record<string, unknown>;
}

export interface InquiryRecord {
  id: string;
  phoneKey: string;
  chatId?: string;
  displayName: string;
  reason: string;
  summary: string;
  privateForRami: boolean;
  status: 'open' | 'resolved';
  sourceGroupId?: string;
  sourceGroupName?: string;
  sourceChannel?: 'whatsapp_group' | 'direct_whatsapp' | 'api' | 'ui';
  waMessageId?: string;
  mergedWaMessageIds?: string[];
  senderName?: string;
  senderRole?: SenderRole;
  intakeType?: GroupIntakeType;
  intakeStatus?: GroupIntakeProcessingStatus;
  customerMatchStatus?: CustomerMatchStatus;
  matchSource?: MatchSource;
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
  allowApprovedReplyTest?: boolean;
  legacySuspect?: boolean;
  quarantined?: boolean;
  quarantineReason?: string;
  scope?: 'business' | 'personal';
  createdAt: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export type ApprovedReplyStatus = 'pending' | 'sent' | 'failed' | 'rejected';

export interface ApprovedReplyRecord {
  corrId: string;
  inquiryId: string;
  textSha256: string;
  kind?: 'reply' | 'mark';
  mark?: '✅' | '👍';
  sourceGroupId?: string;
  targetWaMessageId?: string;
  status: ApprovedReplyStatus;
  approvedAt: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
  messageId?: string;
  errorCode?: string;
}

export interface ServerConfig {
  port: number;
  host: string;
  nodeEnv: string;
  isProd: boolean;
  dataDir: string;
  serverSecret: string;
  bridgeReadOnlyToken: string;
  controlWriteToken: string;
  ownerFullReadApproved: boolean;
  allowUnauthLoopbackDev: boolean;
  allowedOrigins: string[];
  ownerPhone: string;
  ownerLid: string;
  ownerUid: string;
  dispatchGroupId: string;
  brainProvider: BrainProviderName;
  geminiApiKey: string;
  geminiModel: string;
  geminiEmbeddingModel: string;
  anthropicApiKey: string;
  claudeModel: string;
  whatsappAccessToken: string;
  whatsappPhoneNumberId: string;
  whatsappBusinessAccountId: string;
  whatsappVerifyToken: string;
  whatsappAppSecret: string;
  whatsappApiVersion: string;
  oneSignalAppId: string;
  oneSignalRestApiKey: string;
  oneSignalTargetExternalIds: string[];
  dynamicConfigUrl: string;
  sabanBackendUrl: string;
  ituranUrl: string;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  maxBodyBytes: string;
  maxBrainToolRounds: number;
  orderReminderDelayMinutes?: number;
  groupAggregationWindowSeconds?: number;
  neutralAckOnNewContact?: boolean;
}

export interface ToolContext {
  phoneKey: string;
  chatId: string;
  contactName: string;
  circle: ContactCircle;
  contactDoc: ContactMemoryDocument | null;
  groupId?: string;
  isGroup: boolean;
  requestId: string;
  sourceMessageId?: string;
}

export interface ToolSchema {
  name: string;
  description: string;
  properties: Record<string, { type: string; description: string; enum?: string[] }>;
  required: string[];
  allowedCircles: ContactCircle[];
}

export interface ToolExecutionResult {
  ok: boolean;
  tool: string;
  data?: unknown;
  error?: string;
}

export interface ToolAuditEntry {
  timestamp: string;
  requestId: string;
  tool: string;
  circle: ContactCircle;
  phoneKey: string;
  allowed: boolean;
  ok: boolean;
  error?: string;
}

export interface BrainToolCall {
  id?: string;
  name: string;
  input: Record<string, unknown>;
}

export interface BrainProviderResponse {
  provider: BrainProviderName;
  model: string;
  text: string;
  toolCalls: BrainToolCall[];
}

export interface BrainLoopResult {
  reply: string;
  provider: BrainProviderName;
  model: string;
  circle: ContactCircle;
  toolCallsExecuted: Array<{ tool: string; ok: boolean; error?: string }>;
  blocked: boolean;
  reason?: string;
  aiFailed?: boolean;
  fallbackUsed?: boolean;
  retryAttempts?: number;
}

export interface LiveConfigState {
  version: number;
  commandMode: 'auto' | 'manual' | 'paused';
  allMuted: boolean;
  ownerPhone: string;
  dispatchGroupId: string;
  brainProvider: BrainProviderName;
  friendsList: string[];
  mutedChats: Record<string, boolean>;
  routes: Array<{ id: string; groupId: string; label: string; enabled: boolean }>;
  menuConfig?: Record<string, unknown>;
  mediaPool?: unknown[];
  updatedAt: string;
}

export interface ControlChannelConfig {
  ownerName: string;
  ownerPhone: string;
  role: 'rami_control_and_training';
  chameleonMode: boolean;
  purposes: Array<'normalization_approval' | 'style_correction' | 'exception_review' | 'training_simulation'>;
  requiresExplicitApprovalForWrites: boolean;
}

export interface ControlSupervisorKnowledge {
  name: string;
  role: 'control_supervisor';
  responsibilities: Array<
    | 'exception_review'
    | 'normalization_audit'
    | 'duplicate_detection'
    | 'style_training'
    | 'correction_drafting'
    | 'rami_approval_gate'
  >;
  writePolicy: 'explicit_rami_approval_only';
  customerFacing: false;
  approvalChannel: string;
}

export type ControlCorrectionSource = 'claude_control' | 'rami_training_line' | 'noa_server';
export type ControlCorrectionType = 'normalization' | 'style' | 'duplicate' | 'missing_info';
export type ControlCorrectionStatus =
  | 'PROPOSED'
  | 'MANUAL_REVIEW'
  | 'APPROVED'
  | 'APPLIED'
  | 'REJECTED'
  | 'FAILED';

export interface ControlAuditEntry {
  timestamp: string;
  action: string;
  actor: string;
  actorMasked?: string;
  statusFrom?: ControlCorrectionStatus;
  statusTo?: ControlCorrectionStatus;
  actionId?: string;
  note?: string;
}

export interface ControlCorrectionRecord {
  id: string;
  source: ControlCorrectionSource;
  type: ControlCorrectionType;
  targetId: string;
  originalText: string;
  previousNormalization: Record<string, unknown>;
  proposedNormalization: Record<string, unknown>;
  reason: string;
  status: ControlCorrectionStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  appliedAt: string | null;
  audit: ControlAuditEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface WatchedGroupDefinition {
  id: string;
  name: string;
  isOrderGroup: boolean;
  classification: 'customer_order' | 'dispatch_coordination' | 'delivery_photo_share' | 'internal_report';
  passiveOnly?: boolean;
}

export type GroupMembershipState = 'member' | 'not_member' | 'unknown';
export type GroupBackfillState = 'ok' | 'backfill_failed' | 'not_member' | 'unknown';

export interface GroupIntakeDedupEntry {
  waMessageId: string;
  sourceGroupId: string;
  sourceGroupName: string;
  intakeId: string;
  intakeType: GroupIntakeType;
  status: GroupIntakeProcessingStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  processingState: 'processed' | 'skipped' | 'failed';
  skipReason?: string;
  isTest?: boolean;
}

export interface GroupRuntimeStatus {
  id: string;
  name: string;
  isOrderGroup: boolean;
  classification: WatchedGroupDefinition['classification'];
  membership: GroupMembershipState;
  lastCheckedAt: string | null;
  lastMessageSeenAt: string | null;
  lastSuccessfulIntakeAt: string | null;
  ordersCount: number;
  inquiriesCount: number;
  deliverySharesCount: number;
  exceptionsCount: number;
  testRecordsCount: number;
  lastBackfillStatus: GroupBackfillState;
  lastError: string | null;
}

export interface GroupIntakeException {
  id: string;
  kind: 'group_not_member' | 'backfill_failed' | 'processing_failed' | 'manual_review' | 'puppeteer_navigation_error' | 'monitor_creation_failed';
  sourceGroupId: string;
  sourceGroupName: string;
  waMessageId?: string;
  reason: string;
  createdAt: string;
  isTest?: boolean;
}

export interface IncomingWhatsappGroupMessage {
  waMessageId: string;
  chatId: string;
  groupName?: string;
  author?: string;
  from?: string;
  to?: string;
  senderName?: string;
  senderPhone?: string;
  body?: string;
  caption?: string;
  quotedText?: string;
  quotedAuthor?: string;
  type?: string;
  hasMedia?: boolean;
  mediaType?: string;
  location?: { lat?: number; lng?: number; latitude?: number; longitude?: number; description?: string; address?: string } | null;
  timestampMs?: number;
  fromMe?: boolean;
  isTest?: boolean;
}

export interface GroupIntakeStatusSnapshot {
  checkedAt: string;
  whatsappConnected: boolean;
  backfillInProgress: boolean;
  lastBackfillAt: string | null;
  queuePending: number;
  queueActive: number;
  dedupCount: number;
  reconnectAttempts: number;
  lastReconnectAt: string | null;
  lastClientError: string | null;
  totals: {
    realOrders: number;
    realInquiries: number;
    realDeliveryShares: number;
    realExceptions: number;
    testRecords: number;
    memberGroups: number;
    notMemberGroups: number;
    unknownGroups: number;
  };
  groups: GroupRuntimeStatus[];
  exceptions: GroupIntakeException[];
}
