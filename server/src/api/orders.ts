import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import { evaluateComaxApprovalGate } from '../memory/order-monitor-store.ts';

export function createOrdersRouter(engine: NoaEngine): Router {
  const router = Router();

  router.get('/api/order-monitors', (req, res) => {
    const limit = Number(req.query.limit || 100);
    const monitors = engine.monitors.listMonitors(limit);
    res.json({ ok: true, count: monitors.length, monitors });
  });

  router.get('/api/group-intake/status', (_req, res) => {
    const snapshot = engine.groupIntake.getStatusSnapshot();
    res.json({ ok: true, ...snapshot });
  });

  router.post('/api/group-intake/check-now', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const limit = body.limit !== undefined ? Number(body.limit) : 50;
      const result = await engine.groupIntake.runBackfill({
        limit: Number.isFinite(limit) ? limit : 50,
        reason: 'manual_check_now',
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/group-intake/ingest', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const enq = await engine.groupIntake.enqueueMessage({
        waMessageId: String(body.waMessageId || ''),
        chatId: String(body.chatId || body.sourceGroupId || body.groupId || ''),
        groupName: body.groupName ? String(body.groupName) : undefined,
        author: body.author ? String(body.author) : undefined,
        senderName: body.senderName ? String(body.senderName) : undefined,
        senderPhone: body.senderPhone ? String(body.senderPhone) : undefined,
        body: body.body !== undefined ? String(body.body) : body.text !== undefined ? String(body.text) : undefined,
        caption: body.caption ? String(body.caption) : undefined,
        quotedText: body.quotedText ? String(body.quotedText) : undefined,
        quotedAuthor: body.quotedAuthor ? String(body.quotedAuthor) : undefined,
        type: body.type ? String(body.type) : 'chat',
        hasMedia: Boolean(body.hasMedia),
        mediaType: body.mediaType ? String(body.mediaType) : undefined,
        location: body.location && typeof body.location === 'object' ? (body.location as Record<string, unknown>) : null,
        timestampMs: body.timestampMs ? Number(body.timestampMs) : Date.now(),
        fromMe: Boolean(body.fromMe),
        isTest: Boolean(body.isTest),
      });
      if (body.waitForProcessing !== false && enq.accepted) {
        await engine.groupIntake.waitForIdle();
      }
      const monitor = enq.waMessageId ? engine.monitors.findMonitorByWaMessageId(enq.waMessageId) : null;
      const inquiry = enq.waMessageId ? engine.monitors.findInquiryByWaMessageId(enq.waMessageId) : null;
      const task = enq.waMessageId ? engine.tasks.findByWaMessageId(enq.waMessageId) : null;
      res.status(enq.duplicate ? 200 : enq.accepted ? 202 : 200).json({
        ok: true,
        ...enq,
        monitor,
        inquiry,
        task,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/group-intake/quarantine-legacy', async (_req, res, next) => {
    try {
      const result = await engine.monitors.quarantineLegacyBackfillMonitors();
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/order-monitors/ingest', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const text = String(body.text || body.rawRequestText || '').trim();
      const senderPhone = String(body.senderPhone || body.customerPhone || '').trim();
      const senderName = String(body.senderName || body.customerName || '').trim();
      const sourceGroupId = String(body.sourceGroupId || body.groupId || '').trim();

      const normalized = engine.normalizer.normalize({
        text,
        senderPhone,
        senderName,
        sourceGroupId,
        mediaType: body.mediaType ? String(body.mediaType) : undefined,
        address: body.address ? String(body.address) : undefined,
        unloadingType: body.unloadingType ? String(body.unloadingType) : undefined,
        requestedTime: body.requestedTime ? String(body.requestedTime) : undefined,
        comaxApprovedDeposits: body.comaxApprovedDeposits === true,
        deliveryDate: body.deliveryDate ? String(body.deliveryDate) : undefined,
        orderNumber: body.orderNumber ? String(body.orderNumber) : undefined,
        deliveryNoteNumber: body.deliveryNoteNumber ? String(body.deliveryNoteNumber) : undefined,
      });

      if (normalized.isSelfEcho) {
        res.json({ ok: true, ignored: true, reason: 'self_echo_prevented', normalized });
        return;
      }

      // Stage A hard block: if מאגר_לקוחות_מאוחד is loaded and sender is unknown, block order injection and route to Rami approval only.
      if (normalized.blockedUnknownCustomer) {
        const inquiry = await engine.monitors.createInquiry({
          phoneKey: normalized.senderPhone || senderPhone || 'unknown',
          displayName: senderName || normalized.senderPhone || 'לקוח לא מזוהה',
          reason: 'unknown_customer_order_blocked',
          summary: `לקוח לא נמצא במאגר_לקוחות_מאוחד. נאספו פרטים: שם=${senderName || 'חסר'}, טלפון=${normalized.senderPhone || 'חסר'}, כתובת=${normalized.address || 'חסר'}`,
          privateForRami: false,
        });
        res.status(403).json({
          ok: false,
          blocked: true,
          reason: 'unknown_customer_blocked',
          missingFields: normalized.customerResolution?.missingFields || ['שם', 'טלפון', 'כתובת אתר'],
          inquiry,
          normalized,
        });
        return;
      }

      const monitor = await engine.monitors.upsertMonitor({
        status:
          normalized.kind === 'order'
            ? normalized.needsApproval || normalized.customerResolution?.needsSiteVerification
              ? 'needs_approval'
              : 'pending_rami_approval'
            : 'inquiry_only',
        kind: normalized.kind,
        customerPhone: normalized.senderPhone || senderPhone,
        customerName: normalized.customerResolution?.customerNameUnified || senderName,
        chatId: String(body.chatId || sourceGroupId || normalized.senderPhone || ''),
        sourceGroupId,
        rawRequestText: text.slice(0, 4000),
        normalizedLines: normalized.lines,
        unrecognizedItems: normalized.unrecognizedItems,
        depositsSummary: normalized.depositsSummary,
        address: normalized.address,
        unloadingType: normalized.unloadingType,
        requestedTime: normalized.requestedTime,
        orderAction: normalized.orderAction,
        delegatedBy: normalized.delegatedBy,
        accountNote: normalized.accountNote,
        needsApproval: Boolean(normalized.needsApproval || normalized.customerResolution?.needsSiteVerification),
        approvalReason: [normalized.approvalReason, normalized.customerResolution?.siteWarning].filter(Boolean).join(' | ') || undefined,
      });

      res.status(201).json({ ok: true, normalized, monitor });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/order-monitors/:id/approve', async (req, res, next) => {
    try {
      const existing = engine.monitors.getMonitor(String(req.params.id));
      if (!existing) {
        res.status(404).json({ ok: false, error: 'Order monitor not found' });
        return;
      }
      const gate = evaluateComaxApprovalGate(existing);
      if (existing.sourceChannel === 'whatsapp_group' && !gate.allowed) {
        const updated = await engine.monitors.approveMonitor(String(req.params.id));
        res.status(409).json({
          ok: false,
          error: 'comax_gate_blocked',
          missingFields: gate.missingFields,
          monitor: updated,
        });
        return;
      }
      const updated = await engine.monitors.approveMonitor(String(req.params.id));
      res.json({ ok: true, monitor: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/order-monitors/:id/match-item', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const lineNumber = Number(body.lineNumber || 0);
      if (!lineNumber) {
        res.status(400).json({ ok: false, error: 'lineNumber is required' });
        return;
      }
      const updated = await engine.monitors.matchMonitorItem(String(req.params.id), lineNumber, {
        sku: body.sku ? String(body.sku) : undefined,
        productName: body.productName ? String(body.productName) : undefined,
        quantity: body.quantity !== undefined ? Number(body.quantity) : undefined,
        unitOrDeposit: body.unitOrDeposit !== undefined ? String(body.unitOrDeposit) : undefined,
      });
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Order monitor not found' });
        return;
      }
      res.json({ ok: true, monitor: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/order-monitors/:id/comax', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const comaxOrderNumber = String(body.comaxOrderNumber || body.orderNumber || '').trim();
      if (!comaxOrderNumber) {
        res.status(400).json({ ok: false, error: 'comaxOrderNumber is required' });
        return;
      }
      const unloadingType = body.unloadingType ? String(body.unloadingType) : undefined;
      const updated = await engine.monitors.recordComax(String(req.params.id), comaxOrderNumber, unloadingType);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Order monitor not found' });
        return;
      }
      // Update customer card defaults when Comax loop closes (skip personal-only contacts).
      if (updated.customerPhone) {
        const contact = engine.contacts.find(updated.customerPhone);
        if (!contact?.identity.isPersonalOnly) {
          await engine.contacts.upsert({
            phoneKey: updated.customerPhone,
            displayName: updated.customerName || undefined,
            role: 'customer',
            business_context: {
              defaultUnloading: updated.unloadingType || undefined,
              sites: updated.address ? [updated.address] : undefined,
              openOrdersSummary: `קומקס #${comaxOrderNumber}`,
              lastOrderAt: new Date().toISOString(),
            },
          });
        }
      }
      res.json({ ok: true, monitor: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/order-monitors/:id/inquiry', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const updated = await engine.monitors.markMonitorInquiry(
        String(req.params.id),
        String(body.note || body.inquiryNote || ''),
      );
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Order monitor not found' });
        return;
      }
      res.json({ ok: true, monitor: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/catalog', (req, res) => {
    const q = String(req.query.q || req.query.query || '').trim();
    if (q) {
      const matches = engine.catalog.search(q, 20);
      res.json({ ok: true, count: matches.length, matches });
      return;
    }
    const products = engine.catalog.list();
    res.json({ ok: true, count: products.length, products });
  });

  // Explicit Rami approval gate ("אישור") before releasing an order draft for "הזמנות" sheet injection.
  router.post('/api/order-monitors/:id/inject-orders', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const approvalText = String(body.approvalText || '').trim();
      if (approvalText !== 'אישור') {
        res.status(403).json({
          ok: false,
          error: 'explicit_rami_approval_required',
          message: 'לא ניתן להזריק ללשונית "הזמנות" לפני אישור מפורש של ראמי ("אישור").',
        });
        return;
      }
      const monitor = engine.monitors.getMonitor(String(req.params.id));
      if (!monitor) {
        res.status(404).json({ ok: false, error: 'Order monitor not found' });
        return;
      }
      if (monitor.status === 'blocked_unknown_customer') {
        res.status(403).json({ ok: false, error: 'unknown_customer_blocked' });
        return;
      }
      const approved = await engine.monitors.approveMonitor(monitor.id);
      const reNormalized = engine.normalizer.normalize({
        text: monitor.rawRequestText,
        senderPhone: monitor.customerPhone,
        senderName: monitor.customerName,
        address: monitor.address,
        unloadingType: monitor.unloadingType,
        requestedTime: monitor.requestedTime,
        comaxApprovedDeposits: body.comaxApprovedDeposits === true,
        deliveryDate: body.deliveryDate ? String(body.deliveryDate) : undefined,
        orderNumber: body.orderNumber ? String(body.orderNumber) : monitor.comaxOrderNumber || undefined,
        deliveryNoteNumber: body.deliveryNoteNumber ? String(body.deliveryNoteNumber) : undefined,
      });
      const rowObject = reNormalized.ordersSheetDraft?.rowObject;
      const sheetsResult = rowObject && body.skipLiveSheets !== true
        ? await engine.googleSheetsOrders.appendOrderRow(rowObject)
        : null;
      res.json({
        ok: true,
        monitor: approved,
        summaryLine: reNormalized.summaryLine || '',
        ordersSheetPayload: reNormalized.ordersSheetDraft
          ? {
              ...reNormalized.ordersSheetDraft,
              readyForInjection: true,
              approvalGate: 'approved_for_injection',
            }
          : null,
        sheetsInjection: sheetsResult,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/comax/status', (_req, res) => {
    res.json({
      ok: true,
      ...engine.customerRegistry.counts(),
      catalogProducts: engine.catalog.list().length,
    });
  });

  router.post('/api/comax/sync-customers', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
      if (!rows.length) {
        res.status(400).json({ ok: false, error: 'rows array is required' });
        return;
      }
      const result = await engine.customerRegistry.importUnifiedCustomers(rows);
      res.json({ ok: true, ...result, ...engine.customerRegistry.counts() });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/comax/sync-sites', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
      if (!rows.length) {
        res.status(400).json({ ok: false, error: 'rows array is required' });
        return;
      }
      const result = await engine.customerRegistry.importCustomerSites(rows);
      res.json({ ok: true, ...result, ...engine.customerRegistry.counts() });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/comax/sync-catalog', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
      if (!rows.length) {
        res.status(400).json({ ok: false, error: 'rows array is required' });
        return;
      }
      const result = await engine.catalog.importCatalogRows(rows);
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
