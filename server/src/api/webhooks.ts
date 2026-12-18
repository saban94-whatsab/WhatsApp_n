import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { RequestWithId } from '../middleware/error-handler.ts';

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  appSecret: string,
): { ok: true } | { ok: false; status: 403 | 503; error: string } {
  if (!appSecret) {
    return { ok: false, status: 503, error: 'WHATSAPP_APP_SECRET is not configured' };
  }
  if (!rawBody || !Buffer.isBuffer(rawBody)) {
    return { ok: false, status: 403, error: 'Missing raw request body for signature verification' };
  }
  const header = String(signatureHeader || '').trim();
  if (!header.startsWith('sha256=')) {
    return { ok: false, status: 403, error: 'Missing or malformed X-Hub-Signature-256 header' };
  }
  const providedHex = header.slice('sha256='.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return { ok: false, status: 403, error: 'Invalid signature format' };
  }
  const expectedHex = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { ok: false, status: 403, error: 'Invalid webhook signature' };
  }
  return { ok: true };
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
      const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
      const sigHeader = req.header('x-hub-signature-256');
      const sigCheck = verifyMetaWebhookSignature(rawBody, sigHeader, engine.config.whatsappAppSecret);
      if (!sigCheck.ok) {
        res.status(sigCheck.status).json({ ok: false, error: sigCheck.error });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const entries = Array.isArray(body.entry) ? body.entry : [];
      const results: Array<{
        messageId: string;
        from: string;
        blocked?: boolean;
        duplicate?: boolean;
        reason?: string;
        error?: string;
      }> = [];

      let hadFailure = false;

      for (const entry of entries) {
        const changes = Array.isArray((entry as { changes?: unknown }).changes)
          ? (
              entry as {
                changes: Array<{
                  value?: {
                    messages?: Array<Record<string, unknown>>;
                    contacts?: Array<Record<string, unknown>>;
                  };
                }>;
              }
            ).changes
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

            const messageId = String(msg.id || '').trim();
            if (!messageId) {
              results.push({ messageId: '', from, error: 'missing_source_message_id' });
              continue;
            }

            const lock = await engine.webhookIdempotency.acquire(messageId);
            if (!lock.acquired) {
              results.push({
                messageId,
                from,
                duplicate: true,
                reason: lock.reason,
              });
              continue;
            }

            try {
              const out = await engine.orchestrator.handleMessage({
                requestId: req.requestId || '',
                sourceMessageId: messageId,
                phone: from,
                senderName: contactName || undefined,
                text,
              });
              await engine.webhookIdempotency.complete(messageId);
              results.push({ messageId, from, blocked: out.blocked });
            } catch (msgErr) {
              hadFailure = true;
              const errMsg = msgErr instanceof Error ? msgErr.message : 'message_processing_failed';
              await engine.webhookIdempotency.fail(messageId, errMsg);
              results.push({ messageId, from, error: 'processing_failed' });
            }
          }
        }
      }

      const processed = results.filter((r) => !r.duplicate && !r.error).length;
      res.status(hadFailure ? 500 : 200).json({
        ok: !hadFailure,
        processed,
        results,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
