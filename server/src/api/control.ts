import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type {
  ControlCorrectionSource,
  ControlCorrectionStatus,
  ControlCorrectionType,
  NormalizedOrderLine,
} from '../types/index.ts';
import {
  CONTROL_CHANNEL_CONFIG,
  CONTROL_SUPERVISOR_KNOWLEDGE,
  CONTROL_SUPERVISOR_RULE_TEXT,
  KNOWN_ORDER_GROUPS,
  ROLE_HIERARCHY,
} from '../core/control-policy.ts';

const VALID_SOURCES = new Set<ControlCorrectionSource>(['claude_control', 'rami_training_line', 'noa_server']);
const VALID_TYPES = new Set<ControlCorrectionType>(['normalization', 'style', 'duplicate', 'missing_info']);
const VALID_STATUSES = new Set<ControlCorrectionStatus>([
  'PROPOSED',
  'MANUAL_REVIEW',
  'APPROVED',
  'APPLIED',
  'REJECTED',
  'FAILED',
]);

export function createControlRouter(engine: NoaEngine): Router {
  const router = Router();

  router.get('/api/control/info', (_req, res) => {
    res.json({
      ok: true,
      controlChannel: CONTROL_CHANNEL_CONFIG,
      controlSupervisorKnowledge: CONTROL_SUPERVISOR_KNOWLEDGE,
      ruleText: CONTROL_SUPERVISOR_RULE_TEXT,
      roleHierarchy: ROLE_HIERARCHY,
      orderGroups: KNOWN_ORDER_GROUPS,
      correctionCounts: engine.controlCorrections.countByStatus(),
    });
  });

  router.get('/api/control/corrections', (req, res) => {
    const rawStatus = String(req.query.status || '').trim().toUpperCase();
    const status = VALID_STATUSES.has(rawStatus as ControlCorrectionStatus)
      ? (rawStatus as ControlCorrectionStatus)
      : undefined;
    const corrections = engine.controlCorrections.list(status);
    res.json({ ok: true, count: corrections.length, corrections });
  });

  router.post('/api/control/corrections', async (req, res, next) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const rawSource = String(body.source || 'claude_control').trim();
      const rawType = String(body.type || 'normalization').trim();
      const source: ControlCorrectionSource = VALID_SOURCES.has(rawSource as ControlCorrectionSource)
        ? (rawSource as ControlCorrectionSource)
        : 'claude_control';
      const type: ControlCorrectionType = VALID_TYPES.has(rawType as ControlCorrectionType)
        ? (rawType as ControlCorrectionType)
        : 'normalization';
      const targetId = String(body.targetId || '').trim();
      const originalText = String(body.originalText || '').trim();
      if (!targetId || !originalText) {
        res.status(400).json({ ok: false, error: 'Both targetId and originalText are required' });
        return;
      }

      const record = await engine.controlCorrections.proposeCorrection({
        source,
        type,
        targetId,
        originalText,
        previousNormalization:
          body.previousNormalization && typeof body.previousNormalization === 'object'
            ? (body.previousNormalization as Record<string, unknown>)
            : {},
        proposedNormalization:
          body.proposedNormalization && typeof body.proposedNormalization === 'object'
            ? (body.proposedNormalization as Record<string, unknown>)
            : {},
        reason: String(body.reason || 'Proposed by control supervisor'),
        initialStatus: body.initialStatus === 'MANUAL_REVIEW' ? 'MANUAL_REVIEW' : 'PROPOSED',
        actor: String(body.actor || source),
        actionId: body.actionId ? String(body.actionId) : undefined,
      });

      res.status(201).json({ ok: true, record });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/control/corrections/:id/approve', async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const explicitReference = String(body.explicitReference || body.approvalText || '').trim();
      const approvedBy = String(body.approvedBy || CONTROL_CHANNEL_CONFIG.ownerPhone).trim();
      const actionId = body.actionId ? String(body.actionId) : undefined;

      const result = await engine.controlCorrections.approveCorrection({
        id,
        approvedBy,
        explicitReference,
        actionId,
        note: body.note ? String(body.note) : undefined,
      });

      if (!result.ok) {
        const status =
          result.error === 'correction_not_found'
            ? 404
            : result.error === 'explicit_reference_required'
              ? 400
              : 409;
        res.status(status).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/control/corrections/:id/apply', async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const actor = String(body.actor || CONTROL_CHANNEL_CONFIG.ownerPhone).trim();
      const actionId = body.actionId ? String(body.actionId) : undefined;

      const result = await engine.controlCorrections.applyCorrection({
        id,
        actor,
        actionId,
        applyFn: async (rec) => {
          if (rec.type === 'normalization') {
            const monitor = engine.monitors.getMonitor(rec.targetId);
            if (!monitor) {
              return { ok: false, error: `target_order_monitor_not_found:${rec.targetId}` };
            }
            const prop = rec.proposedNormalization;
            const lineNumber = Number(prop.lineNumber || 1);
            const patch: Partial<NormalizedOrderLine> = {};
            if (typeof prop.sku === 'string' && prop.sku.trim()) patch.sku = prop.sku.trim();
            if (typeof prop.productName === 'string' && prop.productName.trim()) {
              patch.productName = prop.productName.trim();
              patch.normalized_desc = prop.productName.trim();
            }
            if (typeof prop.qty === 'number' && Number.isFinite(prop.qty)) {
              patch.qty = prop.qty;
              patch.quantity = prop.qty;
            }
            if (typeof prop.unit === 'string' && prop.unit.trim()) {
              patch.unit = prop.unit.trim();
              patch.unitOrDeposit = prop.unit.trim();
            }
            const updated = await engine.monitors.matchMonitorItem(monitor.id, lineNumber, patch);
            if (!updated) return { ok: false, error: 'monitor_update_failed' };
            return { ok: true, note: `Updated order monitor ${monitor.id} line #${lineNumber}` };
          }

          if (rec.type === 'style') {
            return { ok: true, note: 'Style correction approved and recorded in control audit' };
          }

          return { ok: true, note: `Correction type ${rec.type} marked applied after verification` };
        },
      });

      if (!result.ok) {
        const status =
          result.error === 'correction_not_found'
            ? 404
            : result.error === 'explicit_rami_approval_required'
              ? 403
              : 409;
        res.status(status).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/control/corrections/:id/reject', async (req, res, next) => {
    try {
      const id = String(req.params.id || '').trim();
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await engine.controlCorrections.rejectCorrection({
        id,
        actor: String(body.actor || CONTROL_CHANNEL_CONFIG.ownerPhone),
        reason: body.reason ? String(body.reason) : undefined,
        actionId: body.actionId ? String(body.actionId) : undefined,
      });
      res.status(result.ok ? 200 : 404).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/api/control/audit', (req, res) => {
    const limit = Number(req.query.limit || 100);
    const entries = engine.controlCorrections.listAudit(limit);
    res.json({ ok: true, count: entries.length, entries });
  });

  return router;
}
