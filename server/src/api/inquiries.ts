import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { MemoryCategory } from '../types/index.ts';
import { JULIE_CANONICAL_PHONE, normalizePhoneKey } from '../memory/contact-memory.ts';

export function createInquiriesRouter(engine: NoaEngine): Router {
  const router = Router();

  router.post('/api/inquiries/resolve', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const phoneKey = normalizePhoneKey(String(body.phoneKey || body.phone || ''));
      const nameHint =
        body.nameHint
          ? String(body.nameHint)
          : phoneKey === JULIE_CANONICAL_PHONE
            ? 'julie'
            : undefined;
      const resolved = await engine.monitors.resolveInquiries({
        id: body.id ? String(body.id) : undefined,
        phoneKey: phoneKey || undefined,
        nameHint,
        note: body.note ? String(body.note) : 'Resolved by owner',
      });
      res.json({ ok: true, resolvedCount: resolved.length, resolved });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/knowledge/inject', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const text = String(body.text || body.rule || body.content || '').trim();
      if (!text) {
        res.status(400).json({ ok: false, error: 'text is required' });
        return;
      }
      const categoryRaw = String(body.category || 'business');
      const category: MemoryCategory =
        categoryRaw === 'personal' || categoryRaw === 'system' ? categoryRaw : 'business';
      const entry = await engine.semanticMemory.save({
        text,
        category,
        phoneKey: body.phoneKey ? normalizePhoneKey(String(body.phoneKey)) : '',
        tags: ['knowledge_inject'],
        source: 'api_knowledge_inject',
      });
      res.status(201).json({ ok: true, entry });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
