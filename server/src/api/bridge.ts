import fs from 'node:fs';
import path from 'node:path';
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
  containsPersonalSummary,
  deepSanitizeForBridge,
  filterAndSanitizeInquiries,
  filterAndSanitizeMessages,
  filterAndSanitizeMonitors,
  filterAndSanitizeTasks,
  findPrivacyViolationPath,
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
  const ownerFullReadApproved = engine.config.ownerFullReadApproved === true;
  const fullReadAuditFile = path.join(engine.config.dataDir, 'bridge_full_read_audit.jsonl');

  const logFullReadAuditIfApproved = (reqPath: string, count: number): void => {
    if (!ownerFullReadApproved) return;
    // Redacted audit record: timestamp, route path (no query string), and record count ONLY.
    const entry = JSON.stringify({
      event: 'bridge_full_read_audit',
      ts: new Date().toISOString(),
      path: reqPath,
      count: Math.max(0, Math.floor(Number(count) || 0)),
    });
    console.info(entry);
    try {
      fs.mkdirSync(engine.config.dataDir, { recursive: true });
      fs.appendFileSync(fullReadAuditFile, `${entry}\n`, 'utf8');
    } catch {
      // Never fail a read-only GET request if local audit append encounters a transient disk issue.
    }
  };

  const computeFilteredFlag = (payload: unknown, reqPath = ''): boolean => {
    if (ownerFullReadApproved) return false;
    const violation = findPrivacyViolationPath(payload);
    if (violation) {
      console.warn(
        JSON.stringify({
          event: 'bridge_privacy_check_failed',
          path: reqPath,
          offendingKey: violation,
          ts: new Date().toISOString(),
        }),
      );
      return false;
    }
    return true;
  };

  const sendSafeBridgeJson = (res: import('express').Response, reqPath: string, payload: Record<string, unknown>, countForAudit = 0): void => {
    const filtered = computeFilteredFlag(payload, reqPath);
    if (!ownerFullReadApproved && !filtered) {
      res.status(500).json({
        ok: false,
        readOnly: true,
        ownerFullReadApproved: false,
        personalDataFiltered: false,
        error: 'privacy_filter_violation',
      });
      return;
    }
    logFullReadAuditIfApproved(reqPath, countForAudit);
    res.json({
      ...payload,
      personalDataFiltered: filtered,
    });
  };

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
    const filterOpts = { includePersonal: ownerFullReadApproved };
    const monitors = filterAndSanitizeMonitors(engine.monitors.listMonitors(150), contactsMap, filterOpts);
    const inquiries = filterAndSanitizeInquiries(engine.monitors.listInquiries(false), contactsMap, filterOpts);
    const tasks = filterAndSanitizeTasks(engine.tasks.list(), filterOpts);
    const messages = filterAndSanitizeMessages(engine.monitors.listMessages({ limit: 200 }), contactsMap, filterOpts);
    const exceptions = monitors.filter(
      (m) =>
        m.status === 'blocked_unknown_customer' ||
        m.status === 'needs_approval' ||
        m.intakeStatus === 'MANUAL_REVIEW' ||
        m.intakeStatus === 'FAILED' ||
        m.needsApproval === true ||
        (Array.isArray(m.unrecognizedItems) && m.unrecognizedItems.length > 0),
    );
    const rawCorrections = engine.controlCorrections.list().slice(0, 100);
    const filteredCorrections = ownerFullReadApproved
      ? rawCorrections
      : rawCorrections.filter((c) => !containsPersonalSummary(JSON.stringify(c)));
    const corrections = deepSanitizeForBridge(filteredCorrections);

    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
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

    const personalDataFiltered = computeFilteredFlag(payload, 'snapshot');
    return {
      ...payload,
      personalDataFiltered,
    };
  };

  router.get('/bridge/v1/health', (req, res) => {
    const snapshot = buildFilteredSnapshot();
    const groupStatus = engine.groupIntake.getStatusSnapshot();
    const payload = {
      ok: true,
      service: 'noa-ai-muse-control-bridge',
      readOnly: true,
      ownerFullReadApproved,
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
      quarantine: engine.monitors.getQuarantineCounts(),
    };
    const personalDataFiltered = ownerFullReadApproved
      ? false
      : verifyPrivacyClean(payload) && snapshot.personalDataFiltered;
    if (!ownerFullReadApproved && !personalDataFiltered) {
      const violation = findPrivacyViolationPath(payload) || 'snapshot_failed';
      console.warn(
        JSON.stringify({
          event: 'bridge_privacy_check_failed',
          path: req.path,
          offendingKey: violation,
          ts: new Date().toISOString(),
        }),
      );
      res.status(500).json({
        ok: false,
        service: 'noa-ai-muse-control-bridge',
        readOnly: true,
        ownerFullReadApproved: false,
        personalDataFiltered: false,
        error: 'privacy_filter_violation',
        quarantine: engine.monitors.getQuarantineCounts(),
      });
      return;
    }
    const totalCount =
      snapshot.counts.orderMonitors +
      snapshot.counts.openInquiries +
      snapshot.counts.workTasks +
      snapshot.counts.messages;
    logFullReadAuditIfApproved(req.path, totalCount);
    res.json({
      ...payload,
      personalDataFiltered,
    });
  });

  router.get('/bridge/v1/group-intake-status', (req, res) => {
    const status = deepSanitizeForBridge(engine.groupIntake.getStatusSnapshot()) as Record<string, unknown>;
    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
      ...status,
    };
    sendSafeBridgeJson(res, req.path, payload, 1);
  });

  router.get('/bridge/v1/snapshot', (req, res) => {
    const snapshot = buildFilteredSnapshot();
    const totalCount =
      snapshot.orderMonitors.length +
      snapshot.inquiries.length +
      snapshot.tasks.length +
      snapshot.recentMessages.length;
    sendSafeBridgeJson(res, req.path, snapshot, totalCount);
  });

  router.get('/bridge/v1/exceptions', (req, res) => {
    const snapshot = buildFilteredSnapshot();
    const rawIntakeExc = engine.groupIntake.getExceptions(100);
    const filteredIntakeExc = ownerFullReadApproved
      ? rawIntakeExc
      : rawIntakeExc.filter((ex) => !containsPersonalSummary(JSON.stringify(ex)));
    const intakeExceptions = deepSanitizeForBridge(filteredIntakeExc);
    const excList = Array.isArray(intakeExceptions) ? intakeExceptions : [];
    const openInquiries = snapshot.inquiries.filter((i) => i.status === 'open');
    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
      count: snapshot.exceptions.length,
      intakeExceptionsCount: excList.length,
      exceptions: snapshot.exceptions,
      intakeExceptions: excList,
      openBusinessInquiries: openInquiries,
    };
    sendSafeBridgeJson(res, req.path, payload, snapshot.exceptions.length + excList.length + openInquiries.length);
  });

  router.get('/bridge/v1/order-monitors', (req, res) => {
    const contactsMap = buildContactsMap(engine);
    const monitors = filterAndSanitizeMonitors(engine.monitors.listMonitors(200), contactsMap, {
      includePersonal: ownerFullReadApproved,
    });
    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
      count: monitors.length,
      orderMonitors: monitors,
    };
    sendSafeBridgeJson(res, req.path, payload, monitors.length);
  });

  router.get('/bridge/v1/inquiries', (req, res) => {
    const contactsMap = buildContactsMap(engine);
    const inquiries = filterAndSanitizeInquiries(engine.monitors.listInquiries(false), contactsMap, {
      includePersonal: ownerFullReadApproved,
    });
    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
      count: inquiries.length,
      inquiries,
    };
    sendSafeBridgeJson(res, req.path, payload, inquiries.length);
  });

  router.get('/bridge/v1/tasks', (req, res) => {
    const tasks = filterAndSanitizeTasks(engine.tasks.list(), {
      includePersonal: ownerFullReadApproved,
    });
    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
      count: tasks.length,
      tasks,
    };
    sendSafeBridgeJson(res, req.path, payload, tasks.length);
  });

  router.get('/bridge/v1/catalog', (req, res) => {
    const products = deepSanitizeForBridge(engine.catalog.list());
    const list = Array.isArray(products) ? products : [];
    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
      count: list.length,
      catalog: list,
    };
    sendSafeBridgeJson(res, req.path, payload, list.length);
  });

  router.get('/bridge/v1/ituran', (req, res) => {
    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
      configured: Boolean(engine.config.ituranUrl),
      status: engine.config.ituranUrl ? 'configured' : 'not_configured',
    };
    sendSafeBridgeJson(res, req.path, payload, 1);
  });

  router.get('/bridge/v1/daily-report', (req, res) => {
    const snapshot = buildFilteredSnapshot();
    const payload = {
      ok: true,
      readOnly: true,
      ownerFullReadApproved,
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
    sendSafeBridgeJson(res, req.path, payload, snapshot.counts.orderMonitors + snapshot.counts.openInquiries);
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
          ownerFullReadApproved,
          error: result.error || 'invalid_query',
        });
        return;
      }

      const payload = {
        ok: true,
        readOnly: true,
        ownerFullReadApproved,
        events: result.events,
        count: result.count,
        hasMore: result.hasMore,
        nextCursor: result.nextCursor,
        serverTime: new Date().toISOString(),
      };
      const personalDataFiltered = computeFilteredFlag(payload, req.path);
      if (!ownerFullReadApproved && !personalDataFiltered) {
        res.status(500).json({
          ok: false,
          readOnly: true,
          ownerFullReadApproved: false,
          personalDataFiltered: false,
          error: 'privacy_filter_violation',
        });
        return;
      }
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
            personalDataFiltered,
            ownerFullReadApproved,
            ts: new Date().toISOString(),
          }),
        );
      }
      logFullReadAuditIfApproved(req.path, result.count);

      res.json({
        ...payload,
        personalDataFiltered,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
