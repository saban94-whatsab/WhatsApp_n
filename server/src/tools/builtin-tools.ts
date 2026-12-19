import type { MemoryCategory } from '../types/index.ts';
import { isHarelIdentifier, type ContactMemoryStore } from '../memory/contact-memory.ts';
import type { OrderMonitorStore } from '../memory/order-monitor-store.ts';
import type { SemanticMemoryStore } from '../memory/semantic-store.ts';
import type { TaskStore } from '../memory/task-store.ts';
import type { CatalogMatcher } from '../integrations/catalog-matcher.ts';
import type { OrderNormalizer } from '../integrations/order-normalizer.ts';
import type { OneSignalClient } from '../integrations/onesignal.ts';
import { BrainToolRegistry } from './registry.ts';

export interface BuiltinToolsDeps {
  contacts: ContactMemoryStore;
  semanticMemory: SemanticMemoryStore;
  tasks: TaskStore;
  monitors: OrderMonitorStore;
  catalog: CatalogMatcher;
  normalizer: OrderNormalizer;
  oneSignal: OneSignalClient;
}

export function createBuiltinToolRegistry(deps: BuiltinToolsDeps): BrainToolRegistry {
  const registry = new BrainToolRegistry();

  registry.register(
    {
      name: 'find_customer',
      description: 'Fetch canonical contact profile for the current sender.',
      properties: {
        phone: { type: 'string', description: 'Optional phone key to look up (defaults to sender)' },
      },
      required: [],
      allowedCircles: ['owner', 'customer', 'family', 'friend', 'unknown'],
    },
    async (input, ctx) => {
      // Non-owners may only inspect their own canonical profile.
      const lookupKey = ctx.circle === 'owner' ? String(input.phone || ctx.phoneKey) : ctx.phoneKey;
      const doc = deps.contacts.find(lookupKey);
      if (!doc) return { found: false, phoneKey: lookupKey };
      if (doc.identity.isPersonalOnly) {
        return {
          found: true,
          phoneKey: doc.phoneKey,
          displayName: doc.identity.displayName,
          role: doc.identity.role,
          isPersonalOnly: true,
          personal_context: doc.personal_context,
        };
      }
      return {
        found: true,
        phoneKey: doc.phoneKey,
        displayName: doc.identity.displayName,
        role: doc.identity.role,
        business_context: doc.business_context,
      };
    },
  );

  registry.register(
    {
      name: 'lookup_logistics_product',
      description: 'Search the logistics product catalog by Hebrew/Arabic/English name or SKU.',
      properties: {
        query: { type: 'string', description: 'Product name, slang, or SKU' },
      },
      required: ['query'],
      allowedCircles: ['owner', 'customer', 'unknown'],
    },
    async (input) => {
      const query = String(input.query || '');
      const top = deps.catalog.matchProductFromCatalog(query);
      const list = deps.catalog.search(query, 5);
      return {
        found: Boolean(top),
        topMatch: top,
        matches: list,
      };
    },
  );

  registry.register(
    {
      name: 'normalize_order',
      description: 'Normalize a raw WhatsApp order text into structured SKUs, quantities, deposits, and transport.',
      properties: {
        text: { type: 'string', description: 'Raw order message text' },
        address: { type: 'string', description: 'Optional delivery address' },
        unloadingType: { type: 'string', description: 'Optional unloading type (מנוף/רמפה/ידני)' },
      },
      required: ['text'],
      allowedCircles: ['owner', 'customer'],
    },
    async (input, ctx) => {
      const normalized = deps.normalizer.normalize({
        text: String(input.text || ''),
        senderPhone: ctx.phoneKey,
        senderName: ctx.contactName,
        sourceGroupId: ctx.groupId,
        address: input.address ? String(input.address) : undefined,
        unloadingType: input.unloadingType ? String(input.unloadingType) : undefined,
      });
      if (normalized.blockedUnknownCustomer) {
        const inquiry = await deps.monitors.createInquiry({
          phoneKey: normalized.senderPhone || ctx.phoneKey,
          displayName: ctx.contactName || normalized.senderName || ctx.phoneKey,
          reason: 'unknown_customer_order_blocked',
          summary: `לקוח לא נמצא במאגר_לקוחות_מאוחד. פרטים חסרים: ${(normalized.customerResolution?.missingFields || ['שם', 'טלפון', 'כתובת אתר']).join(', ')}`,
          privateForRami: false,
        });
        return {
          blocked: true,
          reason: 'unknown_customer_blocked',
          missingFields: normalized.customerResolution?.missingFields || ['שם', 'טלפון', 'כתובת אתר'],
          inquiryId: inquiry.id,
          normalized,
        };
      }
      if (!normalized.isSelfEcho && normalized.kind === 'order') {
        const monitor = await deps.monitors.upsertMonitor({
          status: normalized.needsApproval || normalized.customerResolution?.needsSiteVerification
            ? 'needs_approval'
            : 'pending_rami_approval',
          kind: normalized.kind,
          customerPhone: normalized.senderPhone || ctx.phoneKey,
          customerName: ctx.contactName || normalized.senderName,
          chatId: ctx.chatId,
          sourceGroupId: ctx.groupId || '',
          rawRequestText: String(input.text || '').slice(0, 2000),
          normalizedLines: normalized.lines,
          unrecognizedItems: normalized.unrecognizedItems,
          depositsSummary: normalized.depositsSummary,
          address: normalized.address,
          unloadingType: normalized.unloadingType,
          requestedTime: normalized.requestedTime,
          sourceMessageId: ctx.sourceMessageId,
          orderAction: normalized.orderAction,
          delegatedBy: normalized.delegatedBy,
          accountNote: normalized.accountNote,
          needsApproval: Boolean(normalized.needsApproval || normalized.customerResolution?.needsSiteVerification),
          approvalReason: [normalized.approvalReason, normalized.customerResolution?.siteWarning].filter(Boolean).join(' | ') || undefined,
        });
        return { normalized, monitorId: monitor.id };
      }
      return { normalized };
    },
  );

  registry.register(
    {
      name: 'search_semantic_memory',
      description: 'Search persistent semantic memory respecting strict business/personal isolation.',
      properties: {
        query: { type: 'string', description: 'Natural language search query' },
        category: { type: 'string', description: 'Memory category', enum: ['business', 'personal', 'system'] },
        limit: { type: 'number', description: 'Max results to return (1-10)' },
      },
      required: ['query'],
      allowedCircles: ['owner', 'customer', 'family', 'friend'],
    },
    async (input, ctx) => {
      const requestedCategory = input.category as MemoryCategory | undefined;
      const enforcedCategory: MemoryCategory =
        ctx.circle === 'family' || ctx.circle === 'friend' || ctx.contactDoc?.identity.isPersonalOnly
          ? 'personal'
          : ctx.circle === 'customer'
            ? 'business'
            : requestedCategory || 'business';
      const targetPhone =
        ctx.circle === 'owner'
          ? String((input as Record<string, unknown>).phoneKey || ctx.phoneKey).trim()
          : ctx.phoneKey;
      if (!targetPhone) {
        return { category: enforcedCategory, count: 0, results: [] };
      }
      const results = await deps.semanticMemory.search({
        query: String(input.query || ''),
        category: enforcedCategory,
        phoneKey: targetPhone,
        limit: Math.min(10, Math.max(1, Number(input.limit || 5))),
      });
      return { category: enforcedCategory, count: results.length, results };
    },
  );

  registry.register(
    {
      name: 'save_semantic_memory',
      description: 'Save durable knowledge, decision, or preference into semantic memory.',
      properties: {
        text: { type: 'string', description: 'Knowledge text to store' },
        category: { type: 'string', description: 'Category', enum: ['business', 'personal', 'system'] },
        phoneKey: { type: 'string', description: 'Verified contact phoneKey (defaults to current owner)' },
      },
      required: ['text'],
      allowedCircles: ['owner'],
    },
    async (input, ctx) => {
      const targetPhone = String(input.phoneKey || ctx.phoneKey || '').trim();
      if (!targetPhone) {
        throw new Error('Verified owner phoneKey is required');
      }
      const targetDoc = deps.contacts.find(targetPhone);
      if (isHarelIdentifier(targetPhone) || targetDoc?.identity.role === 'blocked' || targetDoc?.identity.isHarel) {
        throw new Error('Cannot save memory for blocked contact');
      }
      const category: MemoryCategory = targetDoc?.identity.isPersonalOnly
        ? 'personal'
        : ((input.category as MemoryCategory) || 'business');
      const saved = await deps.semanticMemory.save({
        text: String(input.text || ''),
        category,
        phoneKey: targetDoc?.phoneKey || targetPhone,
        source: 'brain_tool',
      });
      return { saved };
    },
  );

  registry.register(
    {
      name: 'manage_task',
      description: 'Create or list NOA tasks and reminders for Rami.',
      properties: {
        action: { type: 'string', description: 'Action', enum: ['create', 'list', 'done'] },
        title: { type: 'string', description: 'Task title (for create)' },
        kind: { type: 'string', description: 'Task kind', enum: ['work', 'private'] },
        dueDate: { type: 'string', description: 'Optional YYYY-MM-DD' },
        dueTime: { type: 'string', description: 'Optional HH:MM' },
        taskId: { type: 'string', description: 'Task ID (for done)' },
      },
      required: ['action'],
      allowedCircles: ['owner'],
    },
    async (input) => {
      const action = String(input.action || 'list');
      if (action === 'create') {
        const task = await deps.tasks.create({
          title: String(input.title || ''),
          kind: input.kind === 'private' ? 'private' : 'work',
          dueDate: input.dueDate ? String(input.dueDate) : '',
          dueTime: input.dueTime ? String(input.dueTime) : '',
        });
        return { task };
      }
      if (action === 'done' && input.taskId) {
        const updated = await deps.tasks.updateStatus(String(input.taskId), 'done');
        return { updated };
      }
      return { tasks: deps.tasks.list() };
    },
  );

  registry.register(
    {
      name: 'handoff_to_human',
      description: 'Open an inquiry waiting for Rami and optionally send push notification.',
      properties: {
        reason: { type: 'string', description: 'Short handoff reason' },
        summary: { type: 'string', description: 'Summary for Rami' },
        privateForRami: { type: 'boolean', description: 'Mark as private personal handoff' },
      },
      required: ['reason', 'summary'],
      allowedCircles: ['owner', 'customer', 'family', 'friend', 'unknown'],
    },
    async (input, ctx) => {
      const privateForRami =
        Boolean(input.privateForRami) || ctx.circle === 'family' || ctx.circle === 'friend';
      const inquiry = await deps.monitors.createInquiry({
        phoneKey: ctx.phoneKey,
        displayName: ctx.contactName || ctx.phoneKey,
        reason: String(input.reason || ''),
        summary: String(input.summary || ''),
        privateForRami,
      });
      deps.oneSignal
        .sendToOwner({
          title: `${privateForRami ? 'פנייה אישית' : 'פנייה חדשה'} · ${ctx.contactName || ctx.phoneKey}`,
          message: `${inquiry.reason}: ${inquiry.summary}`.slice(0, 180),
          dedupKey: `handoff:${ctx.phoneKey}:${inquiry.reason.slice(0, 24)}`,
          category: 'handoff',
          data: { phoneKey: ctx.phoneKey, inquiryId: inquiry.id, privateForRami },
        })
        .catch(() => {});
      return { inquiry };
    },
  );

  registry.register(
    {
      name: 'inject_knowledge',
      description: 'Store an owner-approved rule or knowledge snippet into semantic memory.',
      properties: {
        text: { type: 'string', description: 'Rule or knowledge snippet' },
        category: { type: 'string', description: 'Category', enum: ['business', 'personal', 'system'] },
        phoneKey: { type: 'string', description: 'Optional contact phoneKey' },
      },
      required: ['text'],
      allowedCircles: ['owner'],
    },
    async (input, ctx) => {
      const targetPhone = String(input.phoneKey || ctx.phoneKey || '').trim();
      if (!targetPhone) {
        throw new Error('Verified owner phoneKey is required');
      }
      const targetDoc = deps.contacts.find(targetPhone);
      if (isHarelIdentifier(targetPhone) || targetDoc?.identity.role === 'blocked' || targetDoc?.identity.isHarel) {
        throw new Error('Cannot inject knowledge for blocked contact');
      }
      const category: MemoryCategory = targetDoc?.identity.isPersonalOnly
        ? 'personal'
        : ((input.category as MemoryCategory) || 'business');
      const saved = await deps.semanticMemory.save({
        text: String(input.text || ''),
        category,
        phoneKey: targetDoc?.phoneKey || targetPhone,
        tags: ['owner_knowledge'],
        source: 'inject_knowledge',
      });
      return { saved };
    },
  );

  registry.register(
    {
      name: 'get_daily_report',
      description: 'Compile a daily summary report of tasks, open inquiries, and order monitors for Rami.',
      properties: {},
      required: [],
      allowedCircles: ['owner'],
    },
    async () => {
      const stats = deps.monitors.stats();
      return {
        generatedAt: new Date().toISOString(),
        openMonitors: stats.openMonitors,
        totalMonitors: stats.monitors,
        openInquiries: stats.openInquiries,
        activeTasks: deps.tasks.list().filter((t) => t.status === 'active').length,
        semanticMemories: deps.semanticMemory.count(),
        contacts: deps.contacts.count(),
      };
    },
  );

  return registry;
}
