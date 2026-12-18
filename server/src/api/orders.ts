import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';

export function createOrdersRouter(engine: NoaEngine): Router {
  const router = Router();

  router.get('/api/order-monitors', (req, res) => {
    const limit = Number(req.query.limit || 100);
    const monitors = engine.monitors.listMonitors(limit);
    res.json({ ok: true, count: monitors.length, monitors });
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
      });

      if (normalized.isSelfEcho) {
        res.json({ ok: true, ignored: true, reason: 'self_echo_prevented', normalized });
        return;
      }

      const monitor = await engine.monitors.upsertMonitor({
        status: normalized.kind === 'order' ? 'pending_rami_approval' : 'inquiry_only',
        kind: normalized.kind,
        customerPhone: normalized.senderPhone || senderPhone,
        customerName: senderName,
        chatId: String(body.chatId || sourceGroupId || normalized.senderPhone || ''),
        sourceGroupId,
        rawRequestText: text.slice(0, 4000),
        normalizedLines: normalized.lines,
        unrecognizedItems: normalized.unrecognizedItems,
        depositsSummary: normalized.depositsSummary,
        address: normalized.address,
        unloadingType: normalized.unloadingType,
        requestedTime: normalized.requestedTime,
      });

      res.status(201).json({ ok: true, normalized, monitor });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/order-monitors/:id/approve', async (req, res, next) => {
    try {
      const updated = await engine.monitors.approveMonitor(String(req.params.id));
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Order monitor not found' });
        return;
      }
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

  return router;
}
