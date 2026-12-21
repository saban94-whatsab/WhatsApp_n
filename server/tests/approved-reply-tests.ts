import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import type { WhatsappBridgeAdapter } from '../src/integrations/whatsapp-bridge.ts';

const TEST_SERVER_SECRET = 'unit-test-server-secret-2026-alpha-999999';
const TEST_BRIDGE_READ_TOKEN = 'muse-readonly-bridge-token-2026-abcdef123456';
const TEST_CONTROL_WRITE_TOKEN = 'rami-control-write-token-2026-xyz789012345';
const TRAINING_LINE_PHONE = '972508861080';

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').toLowerCase();
}

function makeMockBridge(sendCalls: Array<{ to: string; text: string }>): WhatsappBridgeAdapter {
  let seq = 0;
  return {
    getStatus: () => ({
      connected: true,
      mode: 'external_bridge',
      qrAvailable: false,
      lastError: '',
    }),
    getQrCode: () => null,
    async sendText(to: string, text: string) {
      seq += 1;
      sendCalls.push({ to, text });
      return { ok: true, messageId: `mock_msg_${seq}` };
    },
  };
}

async function rawRequest(
  baseUrl: string,
  route: string,
  init: RequestInit = {},
): Promise<{ status: number; body: Record<string, unknown>; rawText: string; headers: Headers }> {
  const res = await fetch(`${baseUrl}${route}`, init);
  const rawText = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: res.status, body, rawText, headers: res.headers };
}

function makeWindow(offsetStartMs = -5_000, durationMs = 10 * 60_000) {
  const approvedAtMs = Date.now() + offsetStartMs;
  const expiresAtMs = approvedAtMs + durationMs;
  return {
    approvedAt: new Date(approvedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export async function runApprovedReplyTests(): Promise<void> {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-approved-reply-'));
  const sendCalls: Array<{ to: string; text: string }> = [];
  const capturedLogs: string[] = [];
  const origConsoleLog = console.log;
  const origStdoutWrite = process.stdout.write.bind(process.stdout);

  console.log = (...args: unknown[]) => {
    const joined = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    capturedLogs.push(joined);
  };
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
    const str = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    capturedLogs.push(str);
    return (origStdoutWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof process.stdout.write;

  const baseConfig = {
    ...loadServerConfig(),
    port: 0,
    host: '127.0.0.1',
    dataDir: tempDataDir,
    serverSecret: TEST_SERVER_SECRET,
    bridgeReadOnlyToken: TEST_BRIDGE_READ_TOKEN,
    controlWriteToken: TEST_CONTROL_WRITE_TOKEN,
    ownerPhone: TRAINING_LINE_PHONE,
    whatsappAppSecret: 'unit-test-app-secret-2026',
    whatsappVerifyToken: 'unit-test-verify-tok',
    rateLimitMaxRequests: 200,
    corsOrigins: ['https://allowed.example.com'],
  };

  let booted = await bootstrapServer(baseConfig, { bridge: makeMockBridge(sendCalls) });

  try {
    let server = await booted.start();
    let baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // Seed inquiries strictly inside the test server's store.
    const familyInquiry = await booted.engine.monitors.createInquiry({
      phoneKey: '972508898001',
      displayName: "ג'ולי",
      reason: 'פנייה משפחתית',
      summary: 'הודעה פרטית מהמשפחה',
      privateForRami: true,
    });

    const managementInquiry = await booted.engine.monitors.createInquiry({
      phoneKey: '972505227724',
      displayName: 'הראל סבן',
      reason: 'הנהלה',
      summary: 'עדכון פנימי',
      customerMatchStatus: 'management',
    });

    const unflaggedTestInquiry = await booted.engine.monitors.createInquiry({
      phoneKey: '972501112233',
      displayName: 'לקוח בדיקה',
      reason: 'בדיקה',
      summary: 'רשומת בדיקה רגילה',
      isTest: true,
    });

    const groupInquiry = await booted.engine.monitors.createInquiry({
      phoneKey: 'grp_120363000000000001',
      chatId: '120363000000000001@g.us',
      displayName: 'קבוצת הזמנות',
      reason: 'הזמנה מקבוצה',
      summary: 'לא מיועד למענה ישיר',
    });

    const trainingLineInquiry = await booted.engine.monitors.createInquiry({
      phoneKey: TRAINING_LINE_PHONE,
      chatId: TRAINING_LINE_PHONE,
      displayName: 'קו אימון זיקית — ראמי',
      reason: 'בדיקת מענה מאושר',
      summary: 'בדיקת קבלה מבוקרת לקו האימון בלבד',
      isTest: true,
      allowApprovedReplyTest: true,
    });

    const replyText = 'שלום, תודה על פנייתך. ההזמנה בטיפול ונחזור אליך בהקדם.';
    const replyHash = sha256Hex(replyText);
    const validWindow = makeWindow();

    // Closed CORS & OPTIONS check on /control/v1/approved-reply
    const optionsRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://allowed.example.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(optionsRes.status, 403, 'OPTIONS on /control/v1/approved-reply must be rejected with 403');
    assert.equal(optionsRes.headers.get('access-control-allow-origin'), null, 'No CORS allow-origin header on /control/v1/*');

    // CHECK #1: No token -> 401; read-only bridge token -> 403 (Bearer AND x-bridge-token); never sends.
    const noTokenRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        corrId: 'corr_auth_missing_01',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(noTokenRes.status, 401, 'Missing token must return 401');

    const readTokenBearerRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_BRIDGE_READ_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_auth_bridge_01',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(readTokenBearerRes.status, 403, 'Muse read-only token via Bearer must return 403');

    const readTokenHeaderRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-bridge-token': TEST_BRIDGE_READ_TOKEN,
      },
      body: JSON.stringify({
        corrId: 'corr_auth_bridge_02',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(readTokenHeaderRes.status, 403, 'Muse read-only token via x-bridge-token must return 403');

    const serverSecretFallbackRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_SERVER_SECRET}`,
      },
      body: JSON.stringify({
        corrId: 'corr_auth_server_secret_01',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(serverSecretFallbackRes.status, 401, 'NOA_SERVER_SECRET must NOT be accepted on /control/v1/approved-reply');
    assert.equal(sendCalls.length, 0);

    // CHECK #2: Wrong hash -> rejected; expired approval -> rejected; >30m window -> rejected; recipient field -> rejected.
    const badHashRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_bad_hash_01',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: '0'.repeat(64),
        ...validWindow,
      }),
    });
    assert.equal(badHashRes.status, 400);
    assert.equal(badHashRes.body.error, 'hash_mismatch');
    assert.equal(badHashRes.body.status, 'rejected');

    const expiredRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_expired_01',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...makeWindow(-15 * 60_000, 5 * 60_000),
      }),
    });
    assert.equal(expiredRes.status, 400);
    assert.equal(expiredRes.body.error, 'approval_expired');
    assert.equal(expiredRes.body.status, 'rejected');

    const tooLongWindowRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_long_window_01',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...makeWindow(-5_000, 45 * 60_000),
      }),
    });
    assert.equal(tooLongWindowRes.status, 400);
    assert.equal(tooLongWindowRes.body.error, 'invalid_approval_window');

    const recipientOverrideRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_override_01',
        inquiryId: trainingLineInquiry.id,
        phone: '972509999999',
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(recipientOverrideRes.status, 400);
    assert.equal(recipientOverrideRes.body.error, 'recipient_fields_forbidden');
    assert.equal(sendCalls.length, 0);

    // CHECK #3: Family / management / unflagged test / group inquiry -> rejected, never sent.
    const familyRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_block_family_01',
        inquiryId: familyInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(familyRes.status, 403);
    assert.equal(familyRes.body.error, 'family_or_personal_blocked');

    const mgmtRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_block_mgmt_01',
        inquiryId: managementInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(mgmtRes.status, 403);
    assert.equal(mgmtRes.body.error, 'management_recipient_blocked');

    const testBlockRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_block_test_01',
        inquiryId: unflaggedTestInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(testBlockRes.status, 403);
    assert.equal(testBlockRes.body.error, 'test_record_blocked');

    const groupBlockRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: 'corr_block_group_01',
        inquiryId: groupInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(groupBlockRes.status, 403);
    assert.equal(groupBlockRes.body.error, 'group_reply_forbidden');
    assert.equal(sendCalls.length, 0);

    // CHECK #4: Valid first send to Rami's training line only (972508861080).
    const validCorrId = 'corr_valid_training_01';
    const validSendRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: validCorrId,
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(validSendRes.status, 200);
    assert.equal(validSendRes.body.ok, true);
    assert.equal(validSendRes.body.duplicate, false);
    assert.equal(validSendRes.body.status, 'sent');
    assert.equal(validSendRes.body.messageId, 'mock_msg_1');
    assert.equal(sendCalls.length, 1);
    assert.equal(sendCalls[0]?.to, TRAINING_LINE_PHONE);
    assert.equal(sendCalls[0]?.text, replyText);

    // Security headers check
    assert.equal(validSendRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(validSendRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(validSendRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(validSendRes.headers.get('cache-control'), 'no-store');
    assert.equal(validSendRes.headers.get('access-control-allow-origin'), null);

    // Status GET returns redacted metadata only (NO message text, NO phone number).
    const statusRes = await rawRequest(baseUrl, `/control/v1/approved-reply/${validCorrId}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}` },
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.status, 'sent');
    assert.equal(statusRes.body.messageId, 'mock_msg_1');
    assert.ok(statusRes.body.sentAt);
    assert.ok(!statusRes.rawText.includes(replyText), 'Status endpoint must NOT return message text');
    assert.ok(!statusRes.rawText.includes(TRAINING_LINE_PHONE), 'Status endpoint must NOT return phone number');

    // CHECK #5: Replay same corrId + same hash -> duplicate:true, status:sent, NOT sent again.
    const replayRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: validCorrId,
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.body.duplicate, true);
    assert.equal(replayRes.body.status, 'sent');
    assert.equal(sendCalls.length, 1, 'Replay must NOT send a second WhatsApp message');

    // Same corrId + DIFFERENT hash -> 409 conflict, NOT sent.
    const differentHashRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: validCorrId,
        inquiryId: trainingLineInquiry.id,
        text: 'טקסט שונה לגמרי',
        textSha256: sha256Hex('טקסט שונה לגמרי'),
        ...validWindow,
      }),
    });
    assert.equal(differentHashRes.status, 409);
    assert.equal(differentHashRes.body.error, 'corr_id_hash_conflict');
    assert.equal(sendCalls.length, 1);

    // CHECK #6: Regression on /bridge/v1/health + read-only token cannot send on any route.
    const bridgeHealth = await rawRequest(baseUrl, '/bridge/v1/health', {
      method: 'GET',
      headers: { Authorization: `Bearer ${TEST_BRIDGE_READ_TOKEN}` },
    });
    assert.equal(bridgeHealth.status, 200);
    assert.equal(bridgeHealth.body.readOnly, true);
    assert.equal(bridgeHealth.body.personalDataFiltered, true);

    const bridgePostBlocked = await rawRequest(baseUrl, '/bridge/v1/health', {
      method: 'POST',
      headers: { Authorization: `Bearer ${TEST_BRIDGE_READ_TOKEN}` },
    });
    assert.equal(bridgePostBlocked.status, 405);

    const apiSendWithBridgeToken = await rawRequest(baseUrl, '/api/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_BRIDGE_READ_TOKEN}`,
      },
      body: JSON.stringify({ to: TRAINING_LINE_PHONE, text: 'blocked' }),
    });
    assert.equal(apiSendWithBridgeToken.status, 403);

    // Audit log privacy verification: no text, no full phone, no tokens.
    const auditLogs = capturedLogs.filter((line) => line.includes('approved_reply_audit'));
    assert.ok(auditLogs.length >= 1, 'Expected approved_reply_audit log entries');
    for (const entry of auditLogs) {
      assert.ok(!entry.includes(replyText), 'Audit log must NOT contain message text');
      assert.ok(!entry.includes(TRAINING_LINE_PHONE), 'Audit log must NOT contain phone number');
      assert.ok(!entry.includes(TEST_CONTROL_WRITE_TOKEN), 'Audit log must NOT contain control write token');
      assert.ok(!entry.includes(TEST_BRIDGE_READ_TOKEN), 'Audit log must NOT contain bridge read token');
    }

    // Persistence across server restart (approved_replies.json on disk).
    await booted.stop();
    booted = await bootstrapServer(baseConfig, { bridge: makeMockBridge(sendCalls) });
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const replayAfterRestart = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${TEST_CONTROL_WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        corrId: validCorrId,
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(replayAfterRestart.status, 200);
    assert.equal(replayAfterRestart.body.duplicate, true);
    assert.equal(replayAfterRestart.body.status, 'sent');
    assert.equal(sendCalls.length, 1, 'Replay after restart must NOT resend');

    // Fail-closed 503 when NOA_CONTROL_WRITE_TOKEN is unset, too short, or equals read token.
    await booted.stop();
    booted = await bootstrapServer(
      { ...baseConfig, controlWriteToken: 'too-short' },
      { bridge: makeMockBridge(sendCalls) },
    );
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const shortTokenCfgRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer too-short',
      },
      body: JSON.stringify({
        corrId: 'corr_short_cfg_01',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(shortTokenCfgRes.status, 503, 'Short NOA_CONTROL_WRITE_TOKEN must fail closed (503)');

    await booted.stop();
    booted = await bootstrapServer(
      { ...baseConfig, controlWriteToken: TEST_BRIDGE_READ_TOKEN },
      { bridge: makeMockBridge(sendCalls) },
    );
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const sameTokenCfgRes = await rawRequest(baseUrl, '/control/v1/approved-reply', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer some-other-random-token-1234567890123456',
      },
      body: JSON.stringify({
        corrId: 'corr_same_cfg_01',
        inquiryId: trainingLineInquiry.id,
        text: replyText,
        textSha256: replyHash,
        ...validWindow,
      }),
    });
    assert.equal(sameTokenCfgRes.status, 503, 'controlWriteToken equal to bridgeReadOnlyToken must fail closed (503)');
    assert.equal(sendCalls.length, 1);

    console.log('APPROVED_REPLY_TESTS_PASSED');
  } finally {
    console.log = origConsoleLog;
    process.stdout.write = origStdoutWrite;
    await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
