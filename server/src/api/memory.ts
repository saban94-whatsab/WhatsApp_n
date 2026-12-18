import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { MemoryCategory } from '../types/index.ts';

export function createMemoryRouter(engine: NoaEngine): Router {
  const router = Router();

  const handleSearch = async (params: Record<string, unknown>) => {
    const query = String(params.query || params.q || '').trim();
    if (!query) {
      return { status: 400, payload: { ok: false, error: 'query is required' } };
    }
    const categoryRaw = params.category ? String(params.category) : undefined;
    const category: MemoryCategory | undefined =
      categoryRaw === 'personal' || categoryRaw === 'business' || categoryRaw === 'system'
        ? categoryRaw
        : undefined;
    const phoneKey = params.phoneKey ? String(params.phoneKey) : undefined;
    const limit = Number(params.limit || 5);
    const minScore = params.minScore !== undefined ? Number(params.minScore) : undefined;

    const results = await engine.semanticMemory.search({
      query,
      category,
      phoneKey,
      limit,
      minScore,
    });
    return { status: 200, payload: { ok: true, count: results.length, results } };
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
      const categoryRaw = String(body.category || 'business');
      const category: MemoryCategory =
        categoryRaw === 'personal' || categoryRaw === 'system' ? categoryRaw : 'business';
      const entry = await engine.semanticMemory.save({
        text,
        category,
        phoneKey: body.phoneKey ? String(body.phoneKey) : '',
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
