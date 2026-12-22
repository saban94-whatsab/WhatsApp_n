import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';

export function createContactsRouter(engine: NoaEngine): Router {
  const router = Router();

  router.get('/api/contacts', (req, res) => {
    const limit = Number(req.query.limit || 200);
    const contacts = engine.contacts.list(limit);
    res.json({ ok: true, count: contacts.length, contacts });
  });

  // Register static sub-route before :key parameter route.
  router.post('/api/contacts/reconcile-julie', async (_req, res, next) => {
    try {
      const result = await engine.contacts.reconcileJulie();
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/contacts/:key', (req, res) => {
    const contact = engine.contacts.find(String(req.params.key || ''));
    if (!contact) {
      res.status(404).json({ ok: false, error: 'Contact not found' });
      return;
    }
    res.json({ ok: true, contact });
  });

  router.post('/api/contacts/:key', async (req, res, next) => {
    try {
      const key = String(req.params.key || '').trim();
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const identity = body.identity && typeof body.identity === 'object' ? (body.identity as Record<string, unknown>) : {};
      const updated = await engine.contacts.upsert({
        phoneKey: key || String(body.phoneKey || ''),
        rawIdentifiers: Array.isArray(body.rawIdentifiers) ? body.rawIdentifiers.map(String) : undefined,
        displayName: (identity.displayName ?? body.displayName) as string | undefined,
        role: (identity.role ?? body.role) as string | undefined,
        tier: (identity.tier ?? body.tier) as string | undefined,
        isMom: (identity.isMom ?? body.isMom) as boolean | undefined,
        isFriend: (identity.isFriend ?? body.isFriend) as boolean | undefined,
        isHarel: (identity.isHarel ?? body.isHarel) as boolean | undefined,
        isPersonalOnly: (identity.isPersonalOnly ?? body.isPersonalOnly) as boolean | undefined,
        business_context: body.business_context as Record<string, unknown> | undefined,
        personal_context: body.personal_context as Record<string, unknown> | undefined,
        conversation_state: body.conversation_state as Record<string, unknown> | undefined,
      });
      res.json({ ok: true, contact: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/contacts/:key/dictation', async (req, res, next) => {
    try {
      const key = String(req.params.key || '').trim();
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const action = body.action === 'do_not_reply' ? 'do_not_reply' : 'allow_normal';
      const contact = await engine.contacts.recordOwnerDictation({
        phoneKey: key || String(body.phoneKey || ''),
        action,
        dictationText: body.dictationText ? String(body.dictationText) : '',
        displayName: body.displayName ? String(body.displayName) : undefined,
        role: body.role ? String(body.role) : undefined,
        actor: body.actor ? String(body.actor) : 'ראמי',
      });
      res.json({ ok: true, phoneKey: contact.phoneKey, status: contact.identity.ownerDictationStatus, contact });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
