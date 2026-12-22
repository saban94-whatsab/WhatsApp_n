export type NoaBrainProvider = 'gemini' | 'claude';
export type NoaCommandMode = 'scheduled' | 'manual_on' | 'manual_off';

export interface NoaSubRouteMediaItem {
  id: string;
  title: string;
  url: string;
}

export interface NoaProductCardFollowUpButton {
  id: string;
  label: string;
  action: 'add_to_order' | 'schedule_delivery' | 'main_menu' | 'custom';
  replyText?: string;
}

export interface NoaProductCardSpec {
  sku: string;
  name: string;
  manufacturer: string;
  usage: string;
  standard: string;
  consumption: string;
  packaging: string;
  imageUrl: string;
  followUpQuestion: string;
  followUpButtons: NoaProductCardFollowUpButton[];
}

export interface NoaSubRouteButton {
  id: string;
  subRouteId?: string;
  kind?: 'standard' | 'product_card';
  label: string;
  replyText: string;
  triggers?: string[];
  mediaCodes?: string[];
  imageUrls?: string[];
  media?: NoaSubRouteMediaItem[];
  wazeUrl?: string;
  productCard?: NoaProductCardSpec;
}

export interface NoaSubRouteQuestion {
  id: string;
  promptText: string;
  buttons: NoaSubRouteButton[];
}

export interface NoaMenuRoute {
  key: string;
  emoji: string;
  label: string;
  stage: string;
  autoReply: string;
  imageUrl?: string;
  subQuestions?: NoaSubRouteQuestion[];
}

export interface NoaReplyCardStyle {
  defaultEmoji: string;
  bulletIcon: string;
  questionPrefix: string;
  sampleHeadline: string;
}

export interface NoaMenuConfig {
  title: string;
  greetingKnown: string;
  greetingGuest: string;
  subtitle: string;
  separator: string;
  footer: string;
  menuImageUrl: string;
  routes: NoaMenuRoute[];
  replyCardStyle: NoaReplyCardStyle;
}

export interface NoaFriendEntry {
  id: string;
  name: string;
  phone: string;
  notes: string;
}

export interface NoaChameleonRole {
  keyword: string;
  tier: string;
}

export interface NoaRoutingConfig {
  ramiPhones: string[];
  harelPhones: string[];
  momPhones: string[];
  chameleonSimPhones: string[];
  friendsList: NoaFriendEntry[];
  chameleonRoles: NoaChameleonRole[];
  botMenuMarkers: string[];
  customerOrdersGroupId?: string;
  customerOrdersGroupName?: string;
  watchedOrderGroups?: Array<{id: string; name: string}>;
  autoNormalizeCustomerInquiries?: boolean;
  reminderDelayMinutes?: number;
  groupAggregationWindowSeconds?: number;
  neutralAckOnNewContact?: boolean;
  senderIdentities?: Array<{
    role: 'owner' | 'management' | 'driver' | 'staff';
    displayName: string;
    phones?: string[];
    lids?: string[];
    names?: string[];
    groupIds?: string[];
    maskedPhone?: string;
  }>;
}

export interface NoaMediaItem {
  code: string;
  eventType: string;
  url: string;
  active: boolean;
  triggers?: string;
}

export interface NoaToolConfig {
  name: string;
  description: string;
  customerEnabled: boolean;
  ownerEnabled: boolean;
}

export interface NoaTaskItem {
  id: string;
  kind: 'work' | 'private';
  title: string;
  dueDate?: string;
  dow?: number | null;
  dueTime?: string;
  place?: string;
  leadMin?: number;
  status: 'active' | 'done';
}

export interface NoaServerConfig {
  version: number;
  brainProvider: NoaBrainProvider;
  brainModel: string;
  temperaturePercent: number;
  maxHistory: number;
  maxRounds: number;
  agentHours: string;
  commandMode: NoaCommandMode;
  allMuted: boolean;
  draftMode: boolean;
  ownerPhone: string;
  dispatchGroupId: string;
  bridgeUrl: string;
  systemPrompt: string;
  runtimeRules: string;
  menuConfig: NoaMenuConfig;
  routingConfig: NoaRoutingConfig;
  mediaPool: NoaMediaItem[];
  toolsConfig: NoaToolConfig[];
  tasks: NoaTaskItem[];
  updatedBy: string;
  updatedAtMs?: number;
}
