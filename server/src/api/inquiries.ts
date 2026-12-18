import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { MemoryCategory } from '../types/index.ts';
import { isHarelIdentifier, JULIE_CANONICAL_PHONE, normalizePhoneKey } from '../memory/contact-memory.ts';

export function createInquiriesRouter(engine: NoaEngine): Router {
  const router = Router();

  router.post('/api/inquiries/resolve', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const phoneKey = normalizePhoneKey(String(body.phoneKey || body.phone || ''));
      const inquiryIds = Array.isArray(body.inquiryIds)
        ? body.inquiryIds.map((v) => String(v || '').trim()).filter(Boolean)
        : [];
      const phoneKeys = Array.isArray(body.phoneKeys)
        ? body.phoneKeys.map((v) => normalizePhoneKey(String(v || ''))).filter(Boolean)
        : [];
      const statusRaw = String(body.status || 'done').trim().toLowerCase();
      const targetStatus: 'done' | 'resolved' | 'open' =
        statusRaw === 'open' || statusRaw === 'handed_off' ? 'open' : 'done';
      const nameHint =
        body.nameHint
          ? String(body.nameHint)
          : phoneKey === JULIE_CANONICAL_PHONE || phoneKeys.includes(JULIE_CANONICAL_PHONE)
            ? 'julie'
            : undefined;
      const resolved = await engine.monitors.resolveInquiries({
        id: body.id ? String(body.id) : undefined,
        inquiryIds,
        phoneKey: phoneKey || undefined,
        phoneKeys,
        nameHint,
        note: body.note ? String(body.note) : 'Resolved by owner',
        targetStatus,
      });
      res.json({
        ok: true,
        updatedCount: resolved.length,
        resolvedCount: resolved.length,
        resolved,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/knowledge/inject', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const rawPhone = String(body.phoneKey || body.phone || '').trim();
      const phoneKey = normalizePhoneKey(rawPhone);
      if (!phoneKey) {
        res.status(400).json({ ok: false, error: 'Valid phoneKey is required for knowledge injection' });
        return;
      }

      const existingContact = engine.contacts.find(phoneKey);
      if (isHarelIdentifier(phoneKey) || existingContact?.identity.role === 'blocked' || existingContact?.identity.isHarel) {
        res.status(403).json({ ok: false, error: 'Cannot inject knowledge for blocked contact' });
        return;
      }

      const title = String(body.title || '').trim();
      const content = String(body.content || body.text || body.rule || '').trim();
      const text = title && content && !content.startsWith(`[${title}]`) ? `[${title}] ${content}` : content || title;
      if (!text) {
        res.status(400).json({ ok: false, error: 'content or text is required' });
        return;
      }

      const scopeRaw = String(body.scope || body.category || '').trim().toLowerCase();
      const isPersonalContact = Boolean(
        existingContact?.identity.isPersonalOnly ||
          existingContact?.identity.role === 'family' ||
          existingContact?.identity.role === 'friend',
      );
      const category: MemoryCategory = isPersonalContact
        ? 'personal'
        : scopeRaw === 'personal' || scopeRaw === 'system'
          ? (scopeRaw as MemoryCategory)
          : 'business';

      const displayName = body.displayName ? String(body.displayName).trim().slice(0, 120) : undefined;
      const site = body.site ? String(body.site).trim().slice(0, 160) : '';
      const customerNo = body.customerNo ? String(body.customerNo).trim().slice(0, 64) : '';

      // Update contact card while strictly respecting personal-only isolation.
      const canonicalPhone = existingContact?.phoneKey || phoneKey;
      const contactDoc = await engine.contacts.upsert({
        phoneKey: canonicalPhone,
        ...(displayName ? { displayName } : {}),
        ...(isPersonalContact
          ? {
              personal_context: {
                preferences: content.slice(0, 1000),
              },
            }
          : customerNo || site
            ? {
                business_context: {
                  ...(customerNo ? { customerNo } : {}),
                  ...(site ? { sites: [site] } : {}),
                },
              }
            : {}),
      });

      const entry = await engine.semanticMemory.save({
        text,
        category,
        phoneKey: contactDoc.phoneKey,
        chatId: contactDoc.phoneKey,
        senderName: displayName || contactDoc.identity.displayName || contactDoc.phoneKey,
        tags: ['knowledge_inject', ...(category === 'personal' ? ['personal'] : [])],
        source: body.source ? String(body.source).slice(0, 64) : 'api_knowledge_inject',
      });
      res.status(201).json({ ok: true, entry, contact: contactDoc });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
