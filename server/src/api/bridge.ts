import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { ContactMemoryDocument } from '../types/index.ts';
import {
  CONTROL_CHANNEL_CONFIG,
  CONTROL_SUPERVISOR_KNOWLEDGE,
  CONTROL_SUPERVISOR_RULE_TEXT,
  KNOWN_ORDER_GROUPS,
  maskPhoneForAudit,
} from '../core/control-policy.ts';
import {
  deepSanitizeForBridge,
  filterAndSanitizeInquiries,
  filterAndSanitizeMessages,
  filterAndSanitizeTasks,
  sanitizeMonitorForBridge,
  verifyPrivacyClean,
} from '../integrations/bridge-privacy-filter.ts';

function buildContactsMap(engine: NoaEngine): Map<string, ContactMemoryDocument> {
  const map = new Map<string, ContactMemoryDocument>();
  for (const doc of engine.contacts.list(500)) {
    if (doc.phoneKey) map.set(doc.phoneKey, doc);
  }
  return map;
}

export function createBridgeRouter(engine: NoaEngine): Router {
  const router = Router();

  const buildSanitizedSupervisorMeta = () => ({
    controlChannel: {
      ...CONTROL_CHANNEL_CONFIG,
      ownerPhone: maskPhoneForAudit(CONTROL_CHANNEL_CONFIG.ownerPhone),
    },
    controlSupervisorKnowledge: {
      ...CONTROL_SUPERVISOR_KNOWLEDGE,
      approvalChannel: maskPhoneForAudit(CONTROL_SUPERVISOR_KNOWLEDGE.approvalChannel),
    },
    ruleText: CONTROL_SUPERVISOR_RULE_TEXT.replace('+972508861080', maskPhoneForAudit('+972508861080')),
    orderGroups: deepSanitizeForBridge(KNOWN_ORDER_GROUPS),
  });

  const buildFilteredSnapshot = () => {
    const contactsMap = buildContactsMap(engine);
    const live = engine.dynamicConfig.getState();
    const monitors = engine.monitors.listMonitors(150).map(sanitizeMonitorForBridge);
    const inquiries = filterAndSanitizeInquiries(engine.monitors.listInquiries(false), contactsMap);
    const tasks = filterAndSanitizeTasks(engine.tasks.list());
    const messages = filterAndSanitizeMessages(engine.monitors.listMessages({ limit: 200 }), contactsMap);
    const exceptions = monitors.filter(
      (m) =>
        m.status === 'blocked_unknown_customer' ||
        m.status === 'needs_approval' ||
        m.intakeStatus === 'MANUAL_REVIEW' ||
        m.intakeStatus === 'FAILED' ||
        m.needsApproval === true ||
        (Array.isArray(m.unrecognizedItems) && m.unrecognizedItems.length > 0),
    );
    const corrections = deepSanitizeForBridge(engine.controlCorrections.list().slice(0, 100));

    const payload = {
      ok: true,
      readOnly: true,
      configVersion: live.version,
      timestamp: new Date().toISOString(),
      whatsappConnected: Boolean(engine.whatsappBridge.getStatus().connected),
      commandMode: live.commandMode,
      allMuted: live.allMuted,
      ...buildSanitizedSupervisorMeta(),
      orderMonitors: monitors,
      exceptions,
      inquiries,
      tasks,
      recentMessages: messages,
      corrections,
      counts: {
        orderMonitors: monitors.length,
        exceptions: exceptions.length,
        openInquiries: inquiries.filter((i) => i.status === 'open').length,
        workTasks: tasks.length,
        messages: messages.length,
        correctionsByStatus: engine.controlCorrections.countByStatus(),
      },
    };

    const clean = verifyPrivacyClean(payload);
    return {
      ...payload,
      personalDataFiltered: clean,
    };
  };

  router.get('/bridge/v1/health', (_req, res) => {
    const snapshot = buildFilteredSnapshot();
    const groupStatus = engine.groupIntake.getStatusSnapshot();
    const payload = {
      ok: true,
      service: 'noa-ai-muse-control-bridge',
      readOnly: true,
      personalDataFiltered: snapshot.personalDataFiltered,
      configVersion: snapshot.configVersion,
      whatsappConnected: snapshot.whatsappConnected,
      commandMode: snapshot.commandMode,
      timestamp: new Date().toISOString(),
      groupIntake: {
        backfillInProgress: groupStatus.backfillInProgress,
        lastBackfillAt: groupStatus.lastBackfillAt,
        dedupCount: groupStatus.dedupCount,
        reconnectAttempts: groupStatus.reconnectAttempts,
        totals: groupStatus.totals,
      },
      ...buildSanitizedSupervisorMeta(),
      counts: snapshot.counts,
    };
    const isClean = verifyPrivacyClean(payload);
    res.json({
      ...payload,
      personalDataFiltered: isClean && snapshot.personalDataFiltered,
    });
  });

  router.get('/bridge/v1/group-intake-status', (_req, res) => {
    const status = deepSanitizeForBridge(engine.groupIntake.getStatusSnapshot()) as Record<string, unknown>;
    const payload = {
      ok: true,
      readOnly: true,
      ...status,
    };
    res.json({
      ...payload,
      personalDataFiltered: verifyPrivacyClean(payload),
    });
  });

  router.get('/bridge/v1/snapshot', (_req, res) => {
    res.json(buildFilteredSnapshot());
  });

  router.get('/bridge/v1/exceptions', (_req, res) => {
    const snapshot = buildFilteredSnapshot();
    const intakeExceptions = deepSanitizeForBridge(engine.groupIntake.getExceptions(100));
    const excList = Array.isArray(intakeExceptions) ? intakeExceptions : [];
    const payload = {
      ok: true,
      readOnly: true,
      personalDataFiltered: snapshot.personalDataFiltered,
      count: snapshot.exceptions.length,
      intakeExceptionsCount: excList.length,
      exceptions: snapshot.exceptions,
      intakeExceptions: excList,
      openBusinessInquiries: snapshot.inquiries.filter((i) => i.status === 'open'),
    };
    res.json({ ...payload, personalDataFiltered: verifyPrivacyClean(payload) });
  });

  router.get('/bridge/v1/order-monitors', (_req, res) => {
    const monitors = engine.monitors.listMonitors(200).map(sanitizeMonitorForBridge);
    const payload = {
      ok: true,
      readOnly: true,
      count: monitors.length,
      orderMonitors: monitors,
    };
    res.json({ ...payload, personalDataFiltered: verifyPrivacyClean(payload) });
  });

  router.get('/bridge/v1/inquiries', (_req, res) => {
    const contactsMap = buildContactsMap(engine);
    const inquiries = filterAndSanitizeInquiries(engine.monitors.listInquiries(false), contactsMap);
    const payload = {
      ok: true,
      readOnly: true,
      count: inquiries.length,
      inquiries,
    };
    res.json({ ...payload, personalDataFiltered: verifyPrivacyClean(payload) });
  });

  router.get('/bridge/v1/tasks', (_req, res) => {
    const tasks = filterAndSanitizeTasks(engine.tasks.list());
    const payload = {
      ok: true,
      readOnly: true,
      count: tasks.length,
      tasks,
    };
    res.json({ ...payload, personalDataFiltered: verifyPrivacyClean(payload) });
  });

  router.get('/bridge/v1/catalog', (_req, res) => {
    const products = deepSanitizeForBridge(engine.catalog.list());
    const list = Array.isArray(products) ? products : [];
    const payload = {
      ok: true,
      readOnly: true,
      count: list.length,
      catalog: list,
    };
    res.json({ ...payload, personalDataFiltered: verifyPrivacyClean(payload) });
  });

  router.get('/bridge/v1/ituran', (_req, res) => {
    const payload = {
      ok: true,
      readOnly: true,
      configured: Boolean(engine.config.ituranUrl),
      status: engine.config.ituranUrl ? 'configured' : 'not_configured',
    };
    res.json({ ...payload, personalDataFiltered: verifyPrivacyClean(payload) });
  });

  router.get('/bridge/v1/daily-report', (_req, res) => {
    const snapshot = buildFilteredSnapshot();
    const payload = {
      ok: true,
      readOnly: true,
      date: new Date().toISOString().slice(0, 10),
      configVersion: snapshot.configVersion,
      whatsappConnected: snapshot.whatsappConnected,
      summary: {
        totalOrderMonitors: snapshot.counts.orderMonitors,
        exceptionsCount: snapshot.counts.exceptions,
        openBusinessInquiries: snapshot.counts.openInquiries,
        activeWorkTasks: snapshot.counts.workTasks,
        correctionsByStatus: snapshot.counts.correctionsByStatus,
      },
      orderGroups: deepSanitizeForBridge(KNOWN_ORDER_GROUPS),
    };
    res.json({ ...payload, personalDataFiltered: verifyPrivacyClean(payload) });
  });

  router.get('/bridge/v1/business-events', async (req, res, next) => {
    try {
      const contactsMap = buildContactsMap(engine);
      const live = engine.dynamicConfig.getState();
      await engine.businessEvents.syncFromStores({
        inquiries: engine.monitors.listInquiries(false),
        monitors: engine.monitors.listMonitors(300),
        contactsByKey: contactsMap,
        whatsappConnected: Boolean(engine.whatsappBridge.getStatus().connected),
        allMuted: Boolean(live.allMuted),
        ownerPhone: engine.config.ownerPhone,
      });

      const since = req.query.since !== undefined ? String(req.query.since) : undefined;
      const cursor = req.query.cursor !== undefined ? String(req.query.cursor) : undefined;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;

      const result = engine.businessEvents.query({ since, cursor, limit });
      if (!result.ok) {
        res.status(400).json({
          ok: false,
          readOnly: true,
          error: result.error || 'invalid_query',
        });
        return;
      }

      const payload = {
        ok: true,
        readOnly: true,
        events: result.events,
        count: result.count,
        hasMore: result.hasMore,
        nextCursor: result.nextCursor,
        serverTime: new Date().toISOString(),
      };
      const clean = verifyPrivacyClean(payload);
      // Redacted audit log (no tokens, no message content, no full phone numbers).
      const reqId = (req as { requestId?: string }).requestId || '';
      if (process.env.NODE_ENV !== 'test') {
        console.info(
          JSON.stringify({
            event: 'bridge_business_events_read',
            requestId: reqId,
            method: req.method,
            status: 200,
            count: result.count,
            hasMore: result.hasMore,
            personalDataFiltered: clean,
            ts: new Date().toISOString(),
          }),
        );
      }

      res.json({
        ...payload,
        personalDataFiltered: clean,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
