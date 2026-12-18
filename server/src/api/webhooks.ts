import crypto from 'node:crypto';
import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { RequestWithId } from '../middleware/error-handler.ts';

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function createWebhooksRouter(engine: NoaEngine): Router {
  const router = Router();

  router.get('/api/webhooks/whatsapp', (req, res) => {
    const mode = String(req.query['hub.mode'] || '');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    const expected = engine.config.whatsappVerifyToken;

    if (!expected || mode !== 'subscribe' || !safeEqual(token, expected)) {
      res.status(403).send('Forbidden');
      return;
    }
    res.status(200).send(challenge);
  });

  router.post('/api/webhooks/whatsapp', async (req: RequestWithId, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const entries = Array.isArray(body.entry) ? body.entry : [];
      const results: Array<{ from: string; blocked: boolean }> = [];

      for (const entry of entries) {
        const changes = Array.isArray((entry as { changes?: unknown }).changes)
          ? ((entry as { changes: Array<{ value?: { messages?: Array<Record<string, unknown>>; contacts?: Array<Record<string, unknown>> } }> }).changes)
          : [];
        for (const change of changes) {
          const messages = change.value?.messages || [];
          const contactName = String(
            (change.value?.contacts?.[0]?.profile as { name?: unknown } | undefined)?.name || '',
          );
          for (const msg of messages) {
            const from = String(msg.from || '').trim();
            const textObj = msg.text as { body?: unknown } | undefined;
            const text = typeof textObj?.body === 'string' ? textObj.body.trim() : '';
            if (!from || !text) continue;

            const out = await engine.orchestrator.handleMessage({
              requestId: req.requestId || '',
              phone: from,
              senderName: contactName || undefined,
              text,
            });
            results.push({ from, blocked: out.blocked });
          }
        }
      }

      res.status(200).json({ ok: true, processed: results.length, results });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
