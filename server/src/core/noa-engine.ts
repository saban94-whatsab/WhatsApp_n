import type { ServerConfig } from '../types/index.ts';
import { ApprovedReplyStore } from '../memory/approved-reply-store.ts';
import { ContactMemoryStore } from '../memory/contact-memory.ts';
import { ControlCorrectionStore } from '../memory/control-correction-store.ts';
import { OrderMonitorStore } from '../memory/order-monitor-store.ts';
import { BusinessEventsIndex } from './business-events.ts';
import { SemanticMemoryStore } from '../memory/semantic-store.ts';
import { TaskStore } from '../memory/task-store.ts';
import { WebhookIdempotencyStore } from '../memory/webhook-idempotency-store.ts';
import { CatalogMatcher } from '../integrations/catalog-matcher.ts';
import { CustomerSiteRegistry } from '../integrations/customer-site-registry.ts';
import { OrderNormalizer } from '../integrations/order-normalizer.ts';
import { DynamicConfigManager } from '../integrations/dynamic-config.ts';
import { GoogleSheetsOrdersClient } from '../integrations/google-sheets-orders.ts';
import { OneSignalClient } from '../integrations/onesignal.ts';
import { DetachedWhatsappBridge, type WhatsappBridgeAdapter } from '../integrations/whatsapp-bridge.ts';
import { WhatsappCloudClient } from '../integrations/whatsapp-cloud.ts';
import { createBuiltinToolRegistry } from '../tools/builtin-tools.ts';
import type { BrainToolRegistry } from '../tools/registry.ts';
import { BrainProviderRouter } from '../brain/provider-router.ts';
import { NoaOrchestrator } from './orchestrator.ts';
import { WhatsappGroupOnlineIntake } from './whatsapp-group-online-intake.ts';

export class NoaEngine {
  readonly config: ServerConfig;
  readonly contacts: ContactMemoryStore;
  readonly semanticMemory: SemanticMemoryStore;
  readonly tasks: TaskStore;
  readonly monitors: OrderMonitorStore;
  readonly businessEvents: BusinessEventsIndex;
  readonly controlCorrections: ControlCorrectionStore;
  readonly approvedReplies: ApprovedReplyStore;
  readonly webhookIdempotency: WebhookIdempotencyStore;
  readonly catalog: CatalogMatcher;
  readonly customerRegistry: CustomerSiteRegistry;
  readonly normalizer: OrderNormalizer;
  readonly googleSheetsOrders: GoogleSheetsOrdersClient;
  readonly dynamicConfig: DynamicConfigManager;
  readonly oneSignal: OneSignalClient;
  readonly whatsappCloud: WhatsappCloudClient;
  readonly whatsappBridge: WhatsappBridgeAdapter;
  readonly toolRegistry: BrainToolRegistry;
  readonly providerRouter: BrainProviderRouter;
  readonly orchestrator: NoaOrchestrator;
  readonly groupIntake: WhatsappGroupOnlineIntake;

  constructor(config: ServerConfig, bridge?: WhatsappBridgeAdapter) {
    this.config = config;
    this.contacts = new ContactMemoryStore({ dataDir: config.dataDir, ownerUid: config.ownerUid });
    this.semanticMemory = new SemanticMemoryStore({
      dataDir: config.dataDir,
      geminiApiKey: config.geminiApiKey,
      embeddingModel: config.geminiEmbeddingModel,
    });
    this.tasks = new TaskStore({ dataDir: config.dataDir });
    this.monitors = new OrderMonitorStore({ dataDir: config.dataDir });
    this.businessEvents = new BusinessEventsIndex({ dataDir: config.dataDir });
    this.controlCorrections = new ControlCorrectionStore({ dataDir: config.dataDir });
    this.approvedReplies = new ApprovedReplyStore({ dataDir: config.dataDir });
    this.webhookIdempotency = new WebhookIdempotencyStore({ dataDir: config.dataDir });
    this.catalog = new CatalogMatcher(undefined, config.dataDir);
    this.customerRegistry = new CustomerSiteRegistry({ dataDir: config.dataDir });
    this.normalizer = new OrderNormalizer(this.catalog, this.customerRegistry);
    this.googleSheetsOrders = new GoogleSheetsOrdersClient();
    this.dynamicConfig = new DynamicConfigManager(config);
    this.oneSignal = new OneSignalClient(config);
    this.whatsappCloud = new WhatsappCloudClient(config);
    this.whatsappBridge = bridge || new DetachedWhatsappBridge();
    this.toolRegistry = createBuiltinToolRegistry({
      contacts: this.contacts,
      semanticMemory: this.semanticMemory,
      tasks: this.tasks,
      monitors: this.monitors,
      catalog: this.catalog,
      normalizer: this.normalizer,
      oneSignal: this.oneSignal,
    });
    this.providerRouter = new BrainProviderRouter(config);
    this.orchestrator = new NoaOrchestrator(
      config,
      this.contacts,
      this.semanticMemory,
      this.monitors,
      this.dynamicConfig,
      this.providerRouter,
      this.toolRegistry,
      this.controlCorrections,
    );
    this.groupIntake = new WhatsappGroupOnlineIntake({
      dataDir: config.dataDir,
      contacts: this.contacts,
      monitors: this.monitors,
      tasks: this.tasks,
      customerRegistry: this.customerRegistry,
      normalizer: this.normalizer,
      bridge: this.whatsappBridge,
      reminderDelayMinutes: config.orderReminderDelayMinutes,
      groupAggregationWindowSeconds: config.groupAggregationWindowSeconds,
    });
  }

  async init(): Promise<void> {
    await Promise.all([
      this.contacts.init(),
      this.semanticMemory.init(),
      this.tasks.init(),
      this.monitors.init(),
      this.businessEvents.init(),
      this.controlCorrections.init(),
      this.approvedReplies.init(),
      this.webhookIdempotency.init(),
      this.dynamicConfig.init(),
      this.catalog.init(),
      this.customerRegistry.init(),
      this.groupIntake.init(),
    ]);
  }

  async flushAndClose(): Promise<void> {
    this.groupIntake.close();
    this.monitors.closeAllSseClients();
    await Promise.all([
      this.contacts.flush(),
      this.semanticMemory.flush(),
      this.tasks.flush(),
      this.monitors.flush(),
      this.businessEvents.flush(),
      this.controlCorrections.flush(),
      this.approvedReplies.flush(),
      this.webhookIdempotency.flush(),
      this.dynamicConfig.flush(),
      this.customerRegistry.flush(),
      this.groupIntake.flush(),
    ]);
  }
}
