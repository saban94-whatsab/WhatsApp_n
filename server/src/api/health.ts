import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';

export function createHealthRouter(engine: NoaEngine, authMiddleware: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>): Router {
  const router = Router();

  const buildHealthPayload = () => {
    const safe = <T,>(fn: () => T, fallback: T): T => {
      try {
        const value = fn();
        return value === undefined ? fallback : value;
      } catch {
        return fallback;
      }
    };
    const bridgeStatus = safe(() => engine.whatsappBridge.getStatus(), { connected: false } as ReturnType<typeof engine.whatsappBridge.getStatus>);
    const live = safe(() => engine.dynamicConfig.getState(), { version: 0, mediaPool: [], allMuted: false } as unknown as ReturnType<typeof engine.dynamicConfig.getState>);
    const monitorStats = safe(() => engine.monitors.stats(), { monitors: 0, openMonitors: 0, messages: 0, openInquiries: 0, sseClients: 0 });
    const isNoaReady = Boolean(bridgeStatus?.connected);
    return {
      ok: true,
      service: 'noa-ai-enterprise-server',
      version: '3.0.0',
      timestamp: new Date().toISOString(),
      uptimeSec: Math.floor(process.uptime()),
      isNoaReady,
      whatsappConnected: isNoaReady,
      toolsCount: safe(() => engine.toolRegistry.getToolSchemasForCircle('owner').length, 0),
      mediaPoolCount: safe(() => (Array.isArray(live.mediaPool) ? live.mediaPool.length : 0), 0),
      configVersion: safe(() => live.version ?? 0, 0),
      messagesCount: safe(() => monitorStats.messages ?? 0, 0),
      chatsCount: safe(() => engine.monitors.chatsCount(), 0),
      orderMonitorsCount: safe(() => monitorStats.monitors ?? 0, 0),
      memoryEngine: safe(() => (engine.semanticMemory.count() >= 0 ? 'semantic-store-v2' : 'local'), 'local'),
      brain: safe(() => engine.providerRouter.getStatus(), null),
      bridge: bridgeStatus,
      cloudApiConfigured: safe(() => engine.whatsappCloud.isConfigured(), false),
      oneSignalConfigured: safe(() => engine.oneSignal.isConfigured(), false),
      stores: {
        contacts: safe(() => engine.contacts.count(), 0),
        semanticMemories: safe(() => engine.semanticMemory.count(), 0),
        quarantinedMemories: safe(() => engine.semanticMemory.quarantinedCount(), 0),
        tasks: safe(() => engine.tasks.count(), 0),
        ...monitorStats,
      },
      allMuted: Boolean(live?.allMuted),
    };
  };

  router.get('/health', (_req, res) => {
    res.json(buildHealthPayload());
  });

  router.get('/api/health', (_req, res) => {
    res.json(buildHealthPayload());
  });

  router.get('/status', (_req, res) => {
    res.json(buildHealthPayload());
  });

  router.get('/api/qr', authMiddleware, (_req, res) => {
    const qr = engine.whatsappBridge.getQrCode();
    const connected = Boolean(engine.whatsappBridge.getStatus().connected);
    res.json({
      ok: true,
      ready: connected,
      connected,
      qr,
      qrDataUrl: qr || null,
    });
  });

  router.get('/api/live-snapshot', authMiddleware, (req, res) => {
    const live = engine.dynamicConfig.getState();
    const limitRaw = Number(req.query.limit || 80);
    const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, Math.floor(limitRaw))) : 80;
    const isNoaReady = Boolean(engine.whatsappBridge.getStatus().connected);
    const rawInquiries = engine.monitors.listInquiries(false);
    const normalizedInquiries = rawInquiries.map((inq) => ({
      id: inq.id,
      phone: inq.phoneKey,
      phoneKey: inq.phoneKey,
      contactName: inq.displayName,
      scope: inq.privateForRami ? 'personal' : 'business',
      reason: inq.reason,
      summary: inq.summary,
      status: inq.status === 'resolved' ? 'done' : 'handed_off',
      timestamp: inq.resolvedAt || inq.createdAt,
    }));
    const { chatSummaries, recentMessages } = engine.monitors.buildChatSummariesAndRecent(limit);

    res.json({
      ok: true,
      timestamp: new Date().toISOString(),
      isNoaReady,
      allMuted: live.allMuted,
      commandMode: live.commandMode,
      chatMutes: live.mutedChats,
      routes: live.routes,
      brain: engine.providerRouter.getStatus(),
      contacts: engine.contacts.list(150),
      orderMonitors: engine.monitors.listMonitors(100),
      openInquiries: engine.monitors.listInquiries(true),
      inquiries: normalizedInquiries,
      chatSummaries,
      recentMessages,
      tasks: engine.tasks.list(),
      stats: engine.monitors.stats(),
    });
  });

  return router;
}
