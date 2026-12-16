export type KnowledgeHubScreenId =
  | 'contacts'
  | 'rami_room'
  | 'card'
  | 'simulator'
  | 'group_intake'
  | 'knowledge'
  | 'sync';

export type ContactCardTabId =
  | 'identity'
  | 'business'
  | 'personal'
  | 'memory'
  | 'knowledge'
  | 'actions';

export type ContactTypeFilter = 'all' | 'business' | 'friend' | 'family' | 'pending';

export type SyncStepStatus =
  | 'idle'
  | 'dirty'
  | 'saving_local'
  | 'uploading_cloud'
  | 'synced'
  | 'queued_offline'
  | 'error';

export type KnowledgeCategory =
  | 'preference'
  | 'site'
  | 'product_rule'
  | 'tone_rule'
  | 'general';

export type KnowledgeSource = 'manual' | 'simulator' | 'whatsapp';

export interface ContactKnowledgeItemDoc {
  id: string;
  ownerId: string;
  contactPhoneKey: string;
  scope: 'business' | 'personal';
  category: KnowledgeCategory;
  title: string;
  content: string;
  source: KnowledgeSource;
  pinned: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface NoaSimulatorRunDoc {
  id: string;
  ownerId: string;
  contactPhoneKey: string;
  contactName: string;
  question: string;
  answer: string;
  toolUsed: string;
  memoryUsed: string;
  scope: 'business' | 'personal';
  confidence: number;
  expectedStage: string;
  handoffRequired: boolean;
  handoffReason: string;
  savedAsRule: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export type OutboxMutationType =
  | 'contact_upsert'
  | 'knowledge_upsert'
  | 'knowledge_delete'
  | 'simulator_run_create'
  | 'simulator_run_mark_saved';

export interface OutboxMutationItem {
  id: string;
  type: OutboxMutationType;
  targetPhoneKey: string;
  label: string;
  payload: Record<string, unknown>;
  status: 'queued' | 'syncing' | 'pending_retry' | 'failed';
  attempts: number;
  lastError?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SavePipelineResult {
  ok: boolean;
  localSaved: boolean;
  cloudSynced: boolean;
  queuedForRetry: boolean;
  message: string;
  error?: string;
}

export interface SyncStatusSnapshot {
  isOnline: boolean;
  pendingCount: number;
  outbox: OutboxMutationItem[];
  lastSuccessfulSyncAtMs: number | null;
  lastError: string | null;
  isFlushing: boolean;
}
