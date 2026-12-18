import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';

export function createHealthRouter(engine: NoaEngine, authMiddleware: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>): Router {
  const router = Router();

  const buildHealthPayload = () => ({
    ok: true,
    service: 'noa-ai-enterprise-server',
    version: '3.0.0',
    timestamp: new Date().toISOString(),
    uptimeSec: Math.floor(process.uptime()),
    brain: engine.providerRouter.getStatus(),
    bridge: engine.whatsappBridge.getStatus(),
    cloudApiConfigured: engine.whatsappCloud.isConfigured(),
    oneSignalConfigured: engine.oneSignal.isConfigured(),
    stores: {
      contacts: engine.contacts.count(),
      semanticMemories: engine.semanticMemory.count(),
      tasks: engine.tasks.count(),
      ...engine.monitors.stats(),
    },
    allMuted: engine.dynamicConfig.getState().allMuted,
  });

  router.get('/health', (_req, res) => {
    res.json(buildHealthPayload());
  });

  router.get('/api/health', (_req, res) => {
    res.json(buildHealthPayload());
  });

  router.get('/api/qr', authMiddleware, (_req, res) => {
    const qr = engine.whatsappBridge.getQrCode();
    res.json({
      ok: true,
      connected: engine.whatsappBridge.getStatus().connected,
      qr,
    });
  });

  router.get('/api/live-snapshot', authMiddleware, (_req, res) => {
    const live = engine.dynamicConfig.getState();
    res.json({
      ok: true,
      timestamp: new Date().toISOString(),
      allMuted: live.allMuted,
      commandMode: live.commandMode,
      routes: live.routes,
      brain: engine.providerRouter.getStatus(),
      contacts: engine.contacts.list(150),
      orderMonitors: engine.monitors.listMonitors(100),
      openInquiries: engine.monitors.listInquiries(true),
      tasks: engine.tasks.list(),
      stats: engine.monitors.stats(),
    });
  });

  return router;
}
