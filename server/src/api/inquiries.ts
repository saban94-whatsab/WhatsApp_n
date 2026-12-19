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

  const BUSINESS_KNOWLEDGE_NAMESPACE = 'biz_h_saban_1994';

  router.post('/api/knowledge/inject', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const rawPhone = String(body.phoneKey || body.phone || '').trim();
      const isBusinessNamespace = rawPhone === BUSINESS_KNOWLEDGE_NAMESPACE;
      const phoneKey = isBusinessNamespace ? BUSINESS_KNOWLEDGE_NAMESPACE : normalizePhoneKey(rawPhone);
      if (!phoneKey) {
        res.status(400).json({ ok: false, error: 'Valid phoneKey is required for knowledge injection' });
        return;
      }

      const existingContact = isBusinessNamespace ? null : engine.contacts.find(phoneKey);
      if (
        !isBusinessNamespace &&
        (isHarelIdentifier(phoneKey) || existingContact?.identity.role === 'blocked' || existingContact?.identity.isHarel)
      ) {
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

      const scopeInput = String(body.scope || body.category || '').trim();
      const scopeRaw = scopeInput.toLowerCase();
      const isPersonalContact = Boolean(
        !isBusinessNamespace &&
          (existingContact?.identity.isPersonalOnly ||
            existingContact?.identity.role === 'family' ||
            existingContact?.identity.role === 'friend'),
      );
      const category: MemoryCategory = isBusinessNamespace
        ? 'business'
        : isPersonalContact
          ? 'personal'
          : scopeRaw === 'personal' || scopeRaw === 'system'
            ? (scopeRaw as MemoryCategory)
            : 'business';

      const ruleId = body.ruleId ? String(body.ruleId).trim().slice(0, 120) : undefined;
      const scopeLabel = isBusinessNamespace
        ? scopeInput || 'business ח.סבן חומרי בנין 1994 בעמ'
        : scopeInput
          ? scopeInput.slice(0, 160)
          : undefined;
      const delegatedBy = body.delegatedBy ? String(body.delegatedBy).trim().slice(0, 120) : undefined;
      const accountNote = body.accountNote ? String(body.accountNote).trim().slice(0, 240) : undefined;
      const extraMeta =
        body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
          ? (body.metadata as Record<string, unknown>)
          : undefined;
      const metadata: Record<string, unknown> | undefined =
        delegatedBy || accountNote || extraMeta
          ? {
              ...(extraMeta || {}),
              ...(delegatedBy ? { delegatedBy } : {}),
              ...(accountNote ? { accountNote } : {}),
            }
          : undefined;

      const displayName = body.displayName ? String(body.displayName).trim().slice(0, 120) : undefined;
      const site = body.site ? String(body.site).trim().slice(0, 160) : '';
      const customerNo = body.customerNo ? String(body.customerNo).trim().slice(0, 64) : '';
      const existingCustomerNo = existingContact?.business_context.customerNo || '';
      const confirmCustomerOverwrite = body.confirmCustomerOverwrite === true;
      const customerOverwriteBlocked = Boolean(
        !isBusinessNamespace &&
          !isPersonalContact &&
          customerNo &&
          existingCustomerNo &&
          existingCustomerNo !== customerNo &&
          !confirmCustomerOverwrite,
      );

      // Update contact card while strictly respecting personal-only isolation and never overwriting existing Comax customerNo unapproved.
      let contactDoc = null;
      if (!isBusinessNamespace) {
        const canonicalPhone = existingContact?.phoneKey || phoneKey;
        contactDoc = await engine.contacts.upsert({
          phoneKey: canonicalPhone,
          ...(displayName ? { displayName } : {}),
          ...(isPersonalContact
            ? {
                personal_context: {
                  preferences: content.slice(0, 1000),
                },
              }
            : (customerNo && !customerOverwriteBlocked) || site
              ? {
                  business_context: {
                    ...(customerNo && !customerOverwriteBlocked ? { customerNo } : {}),
                    ...(site ? { sites: [site] } : {}),
                  },
                }
              : {}),
        });
      }

      const rawTags = Array.isArray(body.tags) ? body.tags.map((t) => String(t || '').trim()).filter(Boolean) : [];
      const savedResult = await engine.semanticMemory.saveWithStatus({
        text,
        category,
        phoneKey: contactDoc ? contactDoc.phoneKey : BUSINESS_KNOWLEDGE_NAMESPACE,
        chatId: contactDoc ? contactDoc.phoneKey : BUSINESS_KNOWLEDGE_NAMESPACE,
        senderName: displayName || contactDoc?.identity.displayName || (isBusinessNamespace ? 'ח. סבן חומרי בניין (1994) בע״מ' : phoneKey),
        tags: ['knowledge_inject', ...(category === 'personal' ? ['personal'] : []), ...rawTags],
        source: body.source ? String(body.source).slice(0, 64) : 'api_knowledge_inject',
        ruleId,
        scopeLabel,
        metadata: customerOverwriteBlocked
          ? { ...(metadata || {}), customerOverwriteBlocked: true, proposedCustomerNo: customerNo }
          : metadata,
      });

      const statusCode = savedResult.action === 'inserted' ? 201 : 200;
      res.status(statusCode).json({
        ok: true,
        action: savedResult.action,
        ...(ruleId ? { ruleId } : {}),
        ...(customerOverwriteBlocked ? { warning: 'existing_comax_customer_preserved_pending_owner_approval' } : {}),
        entry: savedResult.entry,
        contact: contactDoc,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
