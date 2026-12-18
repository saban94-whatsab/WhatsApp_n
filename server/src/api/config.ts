import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { LiveConfigState } from '../types/index.ts';
import { safeHttpsFetchJson } from '../integrations/dynamic-config.ts';

export function createConfigRouter(engine: NoaEngine): Router {
  const router = Router();

  router.post('/api/mute', async (_req, res, next) => {
    try {
      const state = await engine.dynamicConfig.setAllMuted(true);
      res.json({ ok: true, allMuted: state.allMuted });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/unmute', async (_req, res, next) => {
    try {
      const state = await engine.dynamicConfig.setAllMuted(false);
      res.json({ ok: true, allMuted: state.allMuted });
    } catch (err) {
      next(err);
    }
  });

  // Legacy GET compatibility for older tunnel bookmarks (prefer POST /api/unmute).
  router.get('/api/unmute', async (_req, res, next) => {
    try {
      const state = await engine.dynamicConfig.setAllMuted(false);
      res.json({ ok: true, allMuted: state.allMuted, deprecated: 'Use POST /api/unmute' });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/chat-mute', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const chatId = String(body.chatId || body.phoneKey || '').trim();
      if (!chatId) {
        res.status(400).json({ ok: false, error: 'chatId is required' });
        return;
      }
      const muted = Boolean(body.muted);
      await engine.dynamicConfig.setChatMuted(chatId, muted);
      await engine.contacts.setMuted(chatId, muted);
      res.json({ ok: true, chatId, muted });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/reload-config', async (_req, res, next) => {
    try {
      const result = await engine.dynamicConfig.reloadFromRemote();
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/routes/update', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      if (body.menuConfig && typeof body.menuConfig === 'object' && !Array.isArray(body.menuConfig)) {
        const state = await engine.dynamicConfig.updateMenuConfig({
          menuConfig: body.menuConfig as Record<string, unknown>,
          mediaPool: Array.isArray(body.mediaPool) ? body.mediaPool : undefined,
          version: typeof body.version === 'number' ? body.version : undefined,
        });
        res.json({
          ok: true,
          routes: state.routes,
          routesCount: state.routes.length,
          version: state.version,
          updatedAt: state.updatedAt,
        });
        return;
      }
      if (!Array.isArray(body.routes)) {
        res.status(400).json({ ok: false, error: 'menuConfig object or routes array is required' });
        return;
      }
      const state = await engine.dynamicConfig.updateRoutes(body.routes as LiveConfigState['routes']);
      res.json({
        ok: true,
        routes: state.routes,
        routesCount: state.routes.length,
        version: state.version,
        updatedAt: state.updatedAt,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/push/test', async (_req, res, next) => {
    try {
      const result = await engine.oneSignal.sendToOwner({
        title: 'בדיקת התראת NOA AI',
        message: 'השרת המודולרי מחובר ומוכן.',
        category: 'push_test',
      });
      res.json({ ok: true, push: result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/ituran', async (_req, res) => {
    if (!engine.config.ituranUrl) {
      res.json({ ok: false, configured: false, error: 'ITURAN_API_URL is not configured' });
      return;
    }
    const result = await safeHttpsFetchJson(engine.config.ituranUrl, { timeoutMs: 8000 });
    if (result.reason && result.status === 0) {
      res.status(result.reason.startsWith('blocked') ? 400 : 502).json({
        ok: false,
        error: result.reason.startsWith('blocked')
          ? 'Invalid or blocked ITURAN_API_URL'
          : 'Failed to reach Ituran endpoint',
      });
      return;
    }
    res.status(result.ok ? 200 : 502).json({ ok: result.ok, data: result.data });
  });

  const buildReport = () => {
    const stats = engine.monitors.stats();
    return {
      generatedAt: new Date().toISOString(),
      openMonitors: stats.openMonitors,
      totalMonitors: stats.monitors,
      openInquiries: stats.openInquiries,
      activeTasks: engine.tasks.list().filter((t) => t.status === 'active').length,
      semanticMemories: engine.semanticMemory.count(),
      contacts: engine.contacts.count(),
      toolAuditRecent: engine.toolRegistry.getAuditLog(15),
    };
  };

  router.get('/api/daily-report', (_req, res) => {
    res.json({ ok: true, report: buildReport() });
  });

  router.post('/api/daily-report/send', async (_req, res, next) => {
    try {
      const report = buildReport();
      const summary = `דוח יומי: ${report.openMonitors} הזמנות פתוחות, ${report.openInquiries} פניות, ${report.activeTasks} משימות פעילות.`;
      const push = await engine.oneSignal.sendToOwner({
        title: 'דוח יומי · NOA AI',
        message: summary,
        category: 'daily_report',
      });
      res.json({ ok: true, report, push });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
