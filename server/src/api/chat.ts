import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { RequestWithId } from '../middleware/error-handler.ts';

export function createChatRouter(engine: NoaEngine): Router {
  const router = Router();

  router.post('/api/chat', async (req: RequestWithId, res, next) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const phone = String(body.phone || body.phoneKey || body.from || '').trim();
      const text = String(body.text || body.message || '').trim();
      if (!phone || !text) {
        res.status(400).json({ ok: false, error: 'Both phone and text are required' });
        return;
      }

      const requestedTools = Array.isArray(body.requestedTools)
        ? body.requestedTools
            .filter((t) => t && typeof t === 'object' && typeof (t as { name?: unknown }).name === 'string')
            .map((t) => {
              const rec = t as { name: string; input?: Record<string, unknown> };
              return { name: rec.name, input: rec.input && typeof rec.input === 'object' ? rec.input : {} };
            })
        : undefined;

      const result = await engine.orchestrator.handleMessage({
        requestId: req.requestId || '',
        phone,
        chatId: body.chatId ? String(body.chatId) : undefined,
        senderName: body.senderName ? String(body.senderName) : undefined,
        text,
        groupId: body.groupId ? String(body.groupId) : undefined,
        allowGroupIngest: Boolean(body.allowGroupIngest),
        requestedTools,
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/messages', (req, res) => {
    const chatId = req.query.chatId ? String(req.query.chatId) : undefined;
    const phoneKey = req.query.phoneKey ? String(req.query.phoneKey) : undefined;
    const limit = Number(req.query.limit || 100);
    const messages = engine.monitors.listMessages({ chatId, phoneKey, limit });
    res.json({ ok: true, count: messages.length, messages });
  });

  router.get('/api/messages/history', (req, res) => {
    const chatId = req.query.chatId ? String(req.query.chatId) : undefined;
    const phoneKey = req.query.phoneKey ? String(req.query.phoneKey) : undefined;
    const limit = Number(req.query.limit || 150);
    const messages = engine.monitors.listMessages({ chatId, phoneKey, limit });
    res.json({ ok: true, count: messages.length, messages });
  });

  router.get('/api/chats/:chatId/messages', (req, res) => {
    const chatId = String(req.params.chatId || '').trim();
    const limit = Number(req.query.limit || 150);
    const messages = engine.monitors.listMessages({ chatId, limit });
    res.json({ ok: true, chatId, count: messages.length, messages });
  });

  router.get('/api/messages/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: new Date().toISOString() })}\n\n`);
    const unregister = engine.monitors.addSseClient(res);

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregister();
    });
  });

  router.post('/api/send', async (req, res, next) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const to = String(body.to || body.phone || body.chatId || '').trim();
      const text = String(body.text || body.message || '').trim();
      if (!to || !text) {
        res.status(400).json({ ok: false, error: 'Both to and text are required' });
        return;
      }

      const bridgeResult = engine.whatsappBridge.getStatus().connected
        ? await engine.whatsappBridge.sendText(to, text)
        : null;

      const sendResult = bridgeResult?.ok
        ? { ok: true, channel: 'whatsapp_bridge' as const, to, messageId: bridgeResult.messageId }
        : await engine.whatsappCloud.sendText(to, text);

      if (sendResult.ok) {
        await engine.monitors.appendMessage({
          chatId: to,
          phoneKey: to,
          role: 'assistant',
          text,
          senderName: 'נועה AI',
          direction: 'outbound',
        });
      }

      res.status(sendResult.ok ? 200 : 502).json(sendResult);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
