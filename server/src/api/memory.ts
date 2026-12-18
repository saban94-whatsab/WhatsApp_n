import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { MemoryCategory } from '../types/index.ts';
import { isHarelIdentifier, normalizePhoneKey } from '../memory/contact-memory.ts';

export function createMemoryRouter(engine: NoaEngine): Router {
  const router = Router();

  const resolveAuthorizedScope = (rawPhone: string, requestedCategory?: MemoryCategory) => {
    const phoneKey = normalizePhoneKey(rawPhone);
    if (!phoneKey) {
      return { ok: false as const, status: 400, error: 'Verified owner phoneKey is required' };
    }
    const contact = engine.contacts.find(phoneKey);
    if (isHarelIdentifier(phoneKey) || contact?.identity.role === 'blocked' || contact?.identity.isHarel) {
      return { ok: false as const, status: 403, error: 'Blocked contact cannot access semantic memory' };
    }
    const isPersonalOnly = Boolean(
      contact?.identity.isPersonalOnly ||
        contact?.identity.role === 'family' ||
        contact?.identity.role === 'friend',
    );
    const effectiveCategory: MemoryCategory | undefined = isPersonalOnly
      ? 'personal'
      : requestedCategory;
    return {
      ok: true as const,
      phoneKey: contact?.phoneKey || phoneKey,
      category: effectiveCategory,
    };
  };

  const handleSearch = async (params: Record<string, unknown>) => {
    const query = String(params.query || params.q || '').trim();
    if (!query) {
      return { status: 400, payload: { ok: false, error: 'query is required' } };
    }
    const categoryRaw = params.category ? String(params.category).trim().toLowerCase() : undefined;
    const requestedCategory: MemoryCategory | undefined =
      categoryRaw === 'personal' || categoryRaw === 'business' || categoryRaw === 'system'
        ? (categoryRaw as MemoryCategory)
        : undefined;

    // Never accept raw chatId as a substitute for verified owner phoneKey.
    const scope = resolveAuthorizedScope(String(params.phoneKey || ''), requestedCategory);
    if (!scope.ok) {
      return { status: scope.status, payload: { ok: false, error: scope.error } };
    }

    const limit = Number(params.topK ?? params.limit ?? 5);
    const minScore = params.minScore !== undefined ? Number(params.minScore) : undefined;

    const results = await engine.semanticMemory.search({
      query,
      category: scope.category,
      phoneKey: scope.phoneKey,
      limit,
      minScore,
    });
    const formatted = results.map(({ entry, score }) => ({
      id: entry.id,
      chatId: entry.chatId || entry.phoneKey,
      phoneKey: entry.phoneKey,
      senderName: entry.senderName || '',
      role: entry.role || '',
      category: entry.category,
      text: entry.text,
      replyText: entry.replyText || '',
      timestamp: entry.createdAt,
      score,
      entry,
    }));
    return { status: 200, payload: { ok: true, count: formatted.length, results: formatted } };
  };

  router.get('/api/memory/semantic-search', async (req, res, next) => {
    try {
      const out = await handleSearch(req.query as Record<string, unknown>);
      res.status(out.status).json(out.payload);
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/memory/semantic-search', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const out = await handleSearch(body);
      res.status(out.status).json(out.payload);
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/memory/semantic-save', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const text = String(body.text || '').trim();
      if (!text) {
        res.status(400).json({ ok: false, error: 'text is required' });
        return;
      }
      const categoryRaw = String(body.category || 'business').trim().toLowerCase();
      const requestedCategory: MemoryCategory =
        categoryRaw === 'personal' || categoryRaw === 'system'
          ? (categoryRaw as MemoryCategory)
          : 'business';

      // Never treat chatId as a substitute for verified owner phoneKey.
      const scope = resolveAuthorizedScope(String(body.phoneKey || ''), requestedCategory);
      if (!scope.ok) {
        res.status(scope.status).json({ ok: false, error: scope.error });
        return;
      }

      const entry = await engine.semanticMemory.save({
        text,
        category: scope.category || 'business',
        phoneKey: scope.phoneKey,
        chatId: body.chatId ? String(body.chatId) : scope.phoneKey,
        senderName: body.senderName ? String(body.senderName) : undefined,
        role: body.role ? String(body.role) : undefined,
        replyText: body.replyText ? String(body.replyText) : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
        source: body.source ? String(body.source) : 'api',
      });
      res.status(201).json({ ok: true, entry });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
