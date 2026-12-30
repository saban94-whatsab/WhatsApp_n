import crypto from 'node:crypto';
import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import type { ApprovedReplyRecord, ContactMemoryDocument, InquiryRecord } from '../types/index.ts';
import { createRateLimitMiddleware } from '../middleware/rate-limit.ts';
import { isHarelIdentifier, normalizePhoneKey } from '../memory/contact-memory.ts';
import { CONTROL_CHANNEL_CONFIG } from '../core/control-policy.ts';
import {
  containsPersonalSummary,
  isPersonalContactIdentifier,
} from '../integrations/bridge-privacy-filter.ts';

const CORR_ID_PATTERN = /^corr_[a-zA-Z0-9_-]{4,80}$/;
const SHA256_HEX_PATTERN = /^[a-fA-F0-9]{64}$/;
const MAX_APPROVAL_WINDOW_MS = 30 * 60 * 1000;
const MAX_TEXT_LENGTH = 4000;
const MANAGEMENT_NAME_OR_EMAIL_PATTERN = /(?:הראל|ורד|אידלסון|harel|vered|idelson)/i;
const FAMILY_NAME_PATTERN = /(?:ג['׳]?ולי|julie|ניל|אדל|174921535742203|972508898001|0508898001)/i;

import { findWatchedOrderGroupServer } from '../core/control-policy.ts';

const ALLOWED_MARKS = new Set(['✅', '👍']);
const FORBIDDEN_RECIPIENT_KEYS = [
  'phone',
  'to',
  'jid',
  'chatId',
  'recipient',
  'target',
  'phoneKey',
  'rawPhone',
] as const;
const FORBIDDEN_MARK_KEYS = [
  ...FORBIDDEN_RECIPIENT_KEYS,
  'sourceGroupId',
  'groupId',
  'waMessageId',
  'text',
  'message',
  'body',
  'caption',
] as const;

function redactLogValue(raw: unknown): string {
  return String(raw || '')
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/\b[A-Za-z0-9._~-]{24,}\b/g, (m) => (/^[a-z_]+$/.test(m) ? m : '[REDACTED_TOKEN]'))
    .replace(/(?:\+?972[-\s]?|0)5\d[-\s]?\d{3}[-\s]?\d{4}/g, (m) => {
      const d = m.replace(/\D/g, '');
      return d.length >= 4 ? `•••${d.slice(-4)}` : '•••';
    })
    .slice(0, 180);
}

function classifySendErrorCode(err: unknown, fallback = 'send_failed'): string {
  const s = String(err instanceof Error ? err.message : err || '');
  if (/not attached|not ready|disconnected/i.test(s)) return 'whatsapp_not_ready';
  if (/timeout|timed out/i.test(s)) return fallback === 'reaction_send_failed' ? 'reaction_timeout' : 'send_timeout';
  if (/execution context|target closed|session closed|navigation/i.test(s)) {
    return fallback === 'reaction_send_failed' ? 'reaction_nav_error' : 'send_nav_error';
  }
  if (/forbidden|permission|not authorized|not allowed|admin/i.test(s)) {
    return fallback === 'reaction_send_failed' ? 'reaction_permission_denied' : 'send_permission_denied';
  }
  if (/rate.?limit|429|too many/i.test(s)) {
    return fallback === 'reaction_send_failed' ? 'reaction_rate_limited' : 'send_rate_limited';
  }
  if (/not found|missing message|invalid message/i.test(s)) {
    return fallback === 'reaction_send_failed' ? 'reaction_target_not_found' : 'send_target_not_found';
  }
  return fallback;
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').toLowerCase();
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a.toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.toLowerCase(), 'utf8');
  const digestA = crypto.createHash('sha256').update(bufA).digest();
  const digestB = crypto.createHash('sha256').update(bufB).digest();
  const digestMatch = crypto.timingSafeEqual(digestA, digestB);
  const lenMatch = bufA.length === bufB.length;
  return digestMatch && lenMatch;
}

function formatPublicStatus(rec: ApprovedReplyRecord) {
  return {
    corrId: rec.corrId,
    inquiryId: rec.inquiryId,
    ...(rec.kind ? { kind: rec.kind } : {}),
    ...(rec.mark ? { mark: rec.mark } : {}),
    textSha256: rec.textSha256,
    status: rec.status,
    approvedAt: rec.approvedAt,
    expiresAt: rec.expiresAt,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    ...(rec.sentAt ? { sentAt: rec.sentAt } : {}),
    ...(rec.messageId ? { messageId: rec.messageId } : {}),
    ...(rec.errorCode ? { errorCode: rec.errorCode } : {}),
  };
}

function buildContactsMap(engine: NoaEngine): Map<string, ContactMemoryDocument> {
  const map = new Map<string, ContactMemoryDocument>();
  for (const doc of engine.contacts.list(500)) {
    if (doc.phoneKey) map.set(doc.phoneKey, doc);
  }
  return map;
}

function isApprovedTrainingLineTest(inq: InquiryRecord, ownerPhone: string): boolean {
  if (!inq.isTest || inq.allowApprovedReplyTest !== true) return false;
  const targetNorm = normalizePhoneKey(inq.chatId || inq.phoneKey);
  const controlNorm = normalizePhoneKey(CONTROL_CHANNEL_CONFIG.ownerPhone);
  const ownerNorm = normalizePhoneKey(ownerPhone);
  return Boolean(targetNorm && (targetNorm === controlNorm || (ownerNorm && targetNorm === ownerNorm)));
}

function validateInquiryRecipient(
  inq: InquiryRecord,
  engine: NoaEngine,
): { ok: true; targetChatId: string } | { ok: false; errorCode: string } {
  const contactsMap = buildContactsMap(engine);
  const targetRaw = String(inq.chatId || inq.phoneKey || '').trim();
  if (!targetRaw) {
    return { ok: false, errorCode: 'recipient_missing' };
  }

  // Block group targets hermetically.
  if (targetRaw.includes('@g.us') || targetRaw.startsWith('grp_')) {
    return { ok: false, errorCode: 'group_reply_forbidden' };
  }

  // Personal / family hard block.
  const combinedMeta = [inq.displayName, inq.senderName, inq.reason, inq.summary].filter(Boolean).join(' ');
  if (
    inq.privateForRami ||
    isPersonalContactIdentifier(inq.phoneKey, contactsMap) ||
    isPersonalContactIdentifier(targetRaw, contactsMap) ||
    containsPersonalSummary(combinedMeta) ||
    FAMILY_NAME_PATTERN.test(combinedMeta)
  ) {
    return { ok: false, errorCode: 'family_or_personal_blocked' };
  }

  // Direct management hard block (Harel / Vered).
  const normTarget = normalizePhoneKey(targetRaw);
  const contactDoc = normTarget ? contactsMap.get(normTarget) : undefined;
  if (
    isHarelIdentifier(inq.phoneKey) ||
    isHarelIdentifier(targetRaw) ||
    contactDoc?.identity.isHarel ||
    contactDoc?.identity.role === 'blocked' ||
    inq.customerMatchStatus === 'management' ||
    MANAGEMENT_NAME_OR_EMAIL_PATTERN.test(inq.displayName || '') ||
    MANAGEMENT_NAME_OR_EMAIL_PATTERN.test(inq.senderName || '')
  ) {
    return { ok: false, errorCode: 'management_recipient_blocked' };
  }

  // Test record block (except Rami's explicitly marked training line 972508861080).
  if (inq.isTest && !isApprovedTrainingLineTest(inq, engine.config.ownerPhone)) {
    return { ok: false, errorCode: 'test_record_blocked' };
  }

  return { ok: true, targetChatId: targetRaw };
}

function validateInquiryGroupMarkTarget(
  inq: InquiryRecord,
  engine: NoaEngine,
): { ok: true; sourceGroupId: string; waMessageId: string } | { ok: false; status: number; errorCode: string } {
  const contactsMap = buildContactsMap(engine);
  const linkedMonitor = inq.id.startsWith('inq_') ? engine.monitors.getMonitor(inq.id.slice(4)) : null;
  const sourceGroupId = String(
    inq.sourceGroupId ||
      (inq.chatId && inq.chatId.includes('@g.us') ? inq.chatId : '') ||
      linkedMonitor?.sourceGroupId ||
      '',
  ).trim();
  const sourceGroupName = String(inq.sourceGroupName || linkedMonitor?.sourceGroupName || '').trim();
  const waMessageId = String(inq.waMessageId || linkedMonitor?.waMessageId || '').trim();

  if (!sourceGroupId || !sourceGroupId.includes('@g.us')) {
    return { ok: false, status: 422, errorCode: 'group_target_missing' };
  }
  if (!waMessageId) {
    return { ok: false, status: 422, errorCode: 'wa_message_id_missing' };
  }

  const combinedMeta = [inq.displayName, inq.senderName, inq.reason, inq.summary].filter(Boolean).join(' ');
  if (
    inq.privateForRami ||
    inq.scope === 'personal' ||
    isPersonalContactIdentifier(inq.phoneKey, contactsMap) ||
    containsPersonalSummary(combinedMeta) ||
    FAMILY_NAME_PATTERN.test(combinedMeta)
  ) {
    return { ok: false, status: 403, errorCode: 'family_or_personal_blocked' };
  }

  const normSender = normalizePhoneKey(inq.phoneKey);
  const contactDoc = normSender ? contactsMap.get(normSender) : undefined;
  if (
    isHarelIdentifier(inq.phoneKey) ||
    contactDoc?.identity.isHarel ||
    contactDoc?.identity.role === 'blocked' ||
    inq.customerMatchStatus === 'management' ||
    MANAGEMENT_NAME_OR_EMAIL_PATTERN.test(inq.displayName || '') ||
    MANAGEMENT_NAME_OR_EMAIL_PATTERN.test(inq.senderName || '')
  ) {
    return { ok: false, status: 403, errorCode: 'management_recipient_blocked' };
  }

  if (inq.isTest && inq.allowApprovedReplyTest !== true) {
    return { ok: false, status: 403, errorCode: 'test_record_blocked' };
  }

  const watched = findWatchedOrderGroupServer(sourceGroupId, sourceGroupName);
  if (!watched) {
    return { ok: false, status: 403, errorCode: 'group_not_monitored' };
  }

  return { ok: true, sourceGroupId, waMessageId };
}

export function createApprovedReplyRouter(engine: NoaEngine): Router {
  const router = Router();
  const approvedReplyLimiter = createRateLimitMiddleware({
    windowMs: 60_000,
    maxRequests: 20,
    maxTrackedClients: 500,
  });

  // Strict method guard + rate limit for /control/v1/approved-reply*
  router.use('/control/v1/approved-reply', approvedReplyLimiter);

  router.post('/control/v1/approved-reply', async (req, res, next) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

      // Never allow caller to supply recipient phone/chatId.
      for (const forbiddenKey of FORBIDDEN_RECIPIENT_KEYS) {
        if (body[forbiddenKey] !== undefined && body[forbiddenKey] !== null && body[forbiddenKey] !== '') {
          res.status(400).json({ ok: false, error: 'recipient_fields_forbidden' });
          return;
        }
      }

      const corrId = String(body.corrId || '').trim();
      const inquiryId = String(body.inquiryId || '').trim();
      const text = typeof body.text === 'string' ? body.text : '';
      const textSha256 = String(body.textSha256 || '').trim().toLowerCase();
      const approvedAt = String(body.approvedAt || '').trim();
      const expiresAt = String(body.expiresAt || '').trim();

      if (!CORR_ID_PATTERN.test(corrId)) {
        res.status(400).json({ ok: false, error: 'invalid_corr_id' });
        return;
      }
      if (!inquiryId || inquiryId.length > 120) {
        res.status(400).json({ ok: false, error: 'invalid_inquiry_id' });
        return;
      }
      if (!text || text.length > MAX_TEXT_LENGTH) {
        res.status(400).json({ ok: false, error: 'invalid_text' });
        return;
      }
      if (!SHA256_HEX_PATTERN.test(textSha256)) {
        res.status(400).json({ ok: false, error: 'invalid_text_sha256' });
        return;
      }

      // Idempotency check BEFORE any validation mutations or send.
      const existing = engine.approvedReplies.getByCorrId(corrId);
      if (existing) {
        if (!constantTimeHexEqual(existing.textSha256, textSha256)) {
          res.status(409).json({
            ok: false,
            error: 'corr_id_hash_conflict',
            ...formatPublicStatus(existing),
          });
          return;
        }
        const httpStatus = existing.status === 'pending' ? 409 : existing.status === 'sent' ? 200 : 409;
        res.status(httpStatus).json({
          ok: existing.status === 'sent',
          duplicate: true,
          ...formatPublicStatus(existing),
        });
        return;
      }

      // Verify exact SHA-256 of text.
      const computedHash = sha256Hex(text);
      if (!constantTimeHexEqual(computedHash, textSha256)) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256,
          approvedAt,
          expiresAt,
          errorCode: 'hash_mismatch',
        });
        res.status(400).json({ ok: false, error: 'hash_mismatch', ...formatPublicStatus(rejected) });
        return;
      }

      // Verify approval timestamps & max 30-minute window.
      const approvedAtMs = Date.parse(approvedAt);
      const expiresAtMs = Date.parse(expiresAt);
      const nowMs = Date.now();
      if (!Number.isFinite(approvedAtMs) || !Number.isFinite(expiresAtMs)) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256,
          approvedAt,
          expiresAt,
          errorCode: 'invalid_approval_window',
        });
        res.status(400).json({ ok: false, error: 'invalid_approval_window', ...formatPublicStatus(rejected) });
        return;
      }
      if (expiresAtMs <= approvedAtMs || expiresAtMs - approvedAtMs > MAX_APPROVAL_WINDOW_MS || approvedAtMs > nowMs + 60_000) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256,
          approvedAt,
          expiresAt,
          errorCode: 'invalid_approval_window',
        });
        res.status(400).json({ ok: false, error: 'invalid_approval_window', ...formatPublicStatus(rejected) });
        return;
      }
      if (nowMs > expiresAtMs) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256,
          approvedAt,
          expiresAt,
          errorCode: 'approval_expired',
        });
        res.status(400).json({ ok: false, error: 'approval_expired', ...formatPublicStatus(rejected) });
        return;
      }

      // Resolve recipient ONLY from server's own inquiry records.
      const inquiry = engine.monitors.getInquiry(inquiryId);
      if (!inquiry) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256,
          approvedAt,
          expiresAt,
          errorCode: 'inquiry_not_found',
        });
        res.status(404).json({ ok: false, error: 'inquiry_not_found', ...formatPublicStatus(rejected) });
        return;
      }

      const recipientCheck = validateInquiryRecipient(inquiry, engine);
      if (!recipientCheck.ok) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256,
          approvedAt,
          expiresAt,
          errorCode: recipientCheck.errorCode,
        });
        res.status(403).json({ ok: false, error: recipientCheck.errorCode, ...formatPublicStatus(rejected) });
        return;
      }

      // Atomic pending lock before calling WhatsApp adapter.
      if (engine.approvedReplies.isInFlight(corrId)) {
        res.status(409).json({ ok: false, error: 'request_in_flight', corrId });
        return;
      }
      await engine.approvedReplies.createPending({
        corrId,
        inquiryId,
        textSha256,
        approvedAt,
        expiresAt,
      });

      let sendRes: { ok: boolean; messageId?: string; error?: string };
      try {
        sendRes = await engine.whatsappBridge.sendText(recipientCheck.targetChatId, text);
      } catch (err) {
        const detail = redactLogValue(err instanceof Error ? err.message : err);
        console.warn(JSON.stringify({ event: 'approved_reply_send_error', corrId, inquiryId, detail }));
        sendRes = { ok: false, error: detail || 'send_exception' };
      }

      if (!sendRes.ok) {
        const errCode = classifySendErrorCode(sendRes.error, 'send_failed');
        const failed = await engine.approvedReplies.markFailed(corrId, errCode);
        res.status(errCode === 'whatsapp_not_ready' ? 503 : 502).json({
          ok: false,
          error: errCode,
          errorCode: errCode,
          ...(failed ? formatPublicStatus(failed) : { corrId, status: 'failed' }),
        });
        return;
      }

      const sent = await engine.approvedReplies.markSent(corrId, sendRes.messageId);
      res.status(200).json({
        ok: true,
        duplicate: false,
        ...(sent ? formatPublicStatus(sent) : { corrId, status: 'sent' }),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/control/v1/approved-reply/:corrId', (req, res) => {
    const corrId = String(req.params.corrId || '').trim();
    if (!CORR_ID_PATTERN.test(corrId)) {
      res.status(400).json({ ok: false, error: 'invalid_corr_id' });
      return;
    }
    const rec = engine.approvedReplies.getByCorrId(corrId);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'not_found' });
      return;
    }
    res.json({
      ok: true,
      ...formatPublicStatus(rec),
    });
  });

  router.all('/control/v1/approved-reply', (_req, res) => {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
  });

  router.all('/control/v1/approved-reply/:corrId', (_req, res) => {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
  });

  // Strict method guard + rate limit for /control/v1/approved-mark* (emoji-only group reaction)
  router.use('/control/v1/approved-mark', approvedReplyLimiter);

  router.post('/control/v1/approved-mark', async (req, res, next) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

      for (const forbiddenKey of FORBIDDEN_MARK_KEYS) {
        if (body[forbiddenKey] !== undefined && body[forbiddenKey] !== null && body[forbiddenKey] !== '') {
          res.status(400).json({ ok: false, error: 'recipient_or_text_fields_forbidden', errorCode: 'recipient_or_text_fields_forbidden' });
          return;
        }
      }

      const corrId = String(body.corrId || '').trim();
      const inquiryId = String(body.inquiryId || '').trim();
      const mark = typeof body.mark === 'string' ? body.mark.trim() : '';
      const markSha256 = String(body.markSha256 || body.textSha256 || '').trim().toLowerCase();
      const approvedAt = String(body.approvedAt || '').trim();
      const expiresAt = String(body.expiresAt || '').trim();

      if (!CORR_ID_PATTERN.test(corrId)) {
        res.status(400).json({ ok: false, error: 'invalid_corr_id', errorCode: 'invalid_corr_id' });
        return;
      }
      if (!inquiryId || inquiryId.length > 120) {
        res.status(400).json({ ok: false, error: 'invalid_inquiry_id', errorCode: 'invalid_inquiry_id' });
        return;
      }
      if (!ALLOWED_MARKS.has(mark)) {
        res.status(400).json({ ok: false, error: 'invalid_mark', errorCode: 'invalid_mark' });
        return;
      }
      if (!SHA256_HEX_PATTERN.test(markSha256)) {
        res.status(400).json({ ok: false, error: 'invalid_mark_sha256', errorCode: 'invalid_mark_sha256' });
        return;
      }

      const existing = engine.approvedReplies.getByCorrId(corrId);
      if (existing) {
        if (!constantTimeHexEqual(existing.textSha256, markSha256)) {
          res.status(409).json({ ok: false, error: 'corr_id_hash_conflict', errorCode: 'corr_id_hash_conflict', ...formatPublicStatus(existing) });
          return;
        }
        const httpStatus = existing.status === 'sent' ? 200 : 409;
        res.status(httpStatus).json({ ok: existing.status === 'sent', duplicate: true, ...formatPublicStatus(existing) });
        return;
      }

      const computedHash = sha256Hex(mark);
      if (!constantTimeHexEqual(computedHash, markSha256)) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256: markSha256,
          approvedAt,
          expiresAt,
          errorCode: 'hash_mismatch',
          kind: 'mark',
          mark: mark as '✅' | '👍',
        });
        res.status(400).json({ ok: false, error: 'hash_mismatch', ...formatPublicStatus(rejected) });
        return;
      }

      const approvedAtMs = Date.parse(approvedAt);
      const expiresAtMs = Date.parse(expiresAt);
      const nowMs = Date.now();
      if (
        !Number.isFinite(approvedAtMs) ||
        !Number.isFinite(expiresAtMs) ||
        expiresAtMs <= approvedAtMs ||
        expiresAtMs - approvedAtMs > MAX_APPROVAL_WINDOW_MS ||
        approvedAtMs > nowMs + 60_000
      ) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256: markSha256,
          approvedAt,
          expiresAt,
          errorCode: 'invalid_approval_window',
          kind: 'mark',
          mark: mark as '✅' | '👍',
        });
        res.status(400).json({ ok: false, error: 'invalid_approval_window', ...formatPublicStatus(rejected) });
        return;
      }
      if (nowMs > expiresAtMs) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256: markSha256,
          approvedAt,
          expiresAt,
          errorCode: 'approval_expired',
          kind: 'mark',
          mark: mark as '✅' | '👍',
        });
        res.status(400).json({ ok: false, error: 'approval_expired', ...formatPublicStatus(rejected) });
        return;
      }

      const inquiry = engine.monitors.getInquiry(inquiryId);
      if (!inquiry) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256: markSha256,
          approvedAt,
          expiresAt,
          errorCode: 'inquiry_not_found',
          kind: 'mark',
          mark: mark as '✅' | '👍',
        });
        res.status(404).json({ ok: false, error: 'inquiry_not_found', ...formatPublicStatus(rejected) });
        return;
      }

      const targetCheck = validateInquiryGroupMarkTarget(inquiry, engine);
      if (!targetCheck.ok) {
        const rejected = await engine.approvedReplies.recordRejected({
          corrId,
          inquiryId,
          textSha256: markSha256,
          approvedAt,
          expiresAt,
          errorCode: targetCheck.errorCode,
          kind: 'mark',
          mark: mark as '✅' | '👍',
        });
        res.status(targetCheck.status).json({ ok: false, error: targetCheck.errorCode, ...formatPublicStatus(rejected) });
        return;
      }

      if (engine.approvedReplies.isInFlight(corrId)) {
        res.status(409).json({ ok: false, error: 'request_in_flight', errorCode: 'request_in_flight', corrId });
        return;
      }
      await engine.approvedReplies.createPending({
        corrId,
        inquiryId,
        textSha256: markSha256,
        approvedAt,
        expiresAt,
        kind: 'mark',
        mark: mark as '✅' | '👍',
        sourceGroupId: targetCheck.sourceGroupId,
        targetWaMessageId: targetCheck.waMessageId,
      });

      if (typeof engine.whatsappBridge.sendReaction !== 'function') {
        const failed = await engine.approvedReplies.markFailed(corrId, 'reaction_api_unavailable');
        res.status(503).json({
          ok: false,
          error: 'reaction_api_unavailable',
          errorCode: 'reaction_api_unavailable',
          ...(failed ? formatPublicStatus(failed) : { corrId, status: 'failed' }),
        });
        return;
      }

      let reactRes: { ok: boolean; messageId?: string; errorCode?: string; error?: string };
      try {
        reactRes = await engine.whatsappBridge.sendReaction(
          targetCheck.sourceGroupId,
          targetCheck.waMessageId,
          mark as '✅' | '👍',
        );
      } catch (err) {
        const detail = redactLogValue(err instanceof Error ? err.message : err);
        const errCode = classifySendErrorCode(detail, 'reaction_send_failed');
        console.warn(JSON.stringify({ event: 'approved_mark_reaction_error', corrId, inquiryId, errorCode: errCode, detail }));
        reactRes = { ok: false, errorCode: errCode, error: detail };
      }

      if (!reactRes.ok) {
        const errCode = reactRes.errorCode || classifySendErrorCode(reactRes.error, 'reaction_send_failed');
        const detail = redactLogValue(reactRes.error || errCode);
        console.warn(JSON.stringify({ event: 'approved_mark_reaction_failed', corrId, inquiryId, errorCode: errCode, detail }));
        const failed = await engine.approvedReplies.markFailed(corrId, errCode);
        res.status(errCode === 'whatsapp_not_ready' || errCode === 'reaction_api_unavailable' ? 503 : 502).json({
          ok: false,
          error: errCode,
          errorCode: errCode,
          ...(failed ? formatPublicStatus(failed) : { corrId, status: 'failed' }),
        });
        return;
      }

      const sent = await engine.approvedReplies.markSent(corrId, reactRes.messageId || targetCheck.waMessageId);
      res.status(200).json({
        ok: true,
        duplicate: false,
        ...(sent ? formatPublicStatus(sent) : { corrId, status: 'sent', kind: 'mark', mark }),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/control/v1/approved-mark/:corrId', (req, res) => {
    const corrId = String(req.params.corrId || '').trim();
    if (!CORR_ID_PATTERN.test(corrId)) {
      res.status(400).json({ ok: false, error: 'invalid_corr_id' });
      return;
    }
    const rec = engine.approvedReplies.getByCorrId(corrId);
    if (!rec || rec.kind !== 'mark') {
      res.status(404).json({ ok: false, error: 'not_found' });
      return;
    }
    res.json({ ok: true, ...formatPublicStatus(rec) });
  });

  router.all('/control/v1/approved-mark', (_req, res) => {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
  });

  router.all('/control/v1/approved-mark/:corrId', (_req, res) => {
    res.status(405).json({ ok: false, error: 'method_not_allowed' });
  });

  return router;
}
