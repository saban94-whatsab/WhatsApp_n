import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import { findWatchedOrderGroupServer } from '../src/core/control-policy.ts';
import { resolveSenderIdentity } from '../src/core/sender-identity.ts';
import type { WhatsappBridgeAdapter } from '../src/integrations/whatsapp-bridge.ts';

const BRIDGE_TOKEN = 'synthetic-mark-bridge-token-2026-min32';
const CONTROL_TOKEN = 'synthetic-mark-control-token-2026-min32';
const SERVER_SECRET = 'synthetic-mark-server-secret-2026-min32';
const ZVULUN_GROUP_ID = '120363239019649670@g.us';
const MORNING_GROUP_ID = '120363999900001111@g.us';
const UNMONITORED_GROUP_ID = '120363888877776666@g.us';

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex').toLowerCase();
}

function windowNow(minutesAhead = 10) {
  const approvedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + minutesAhead * 60_000).toISOString();
  return { approvedAt, expiresAt };
}

export async function runApprovedMarkTests(): Promise<void> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-approved-mark-'));
  const sentTexts: Array<{ to: string; text: string }> = [];
  const sentReactions: Array<{ chatId: string; waMessageId: string; mark: string }> = [];
  let reactBehavior: 'ok' | 'not_found' | 'permission_denied' | 'throw_secret' = 'ok';

  const mockBridge: WhatsappBridgeAdapter = {
    getStatus: () => ({ connected: true, mode: 'whatsapp_web_js', qrAvailable: false, lastError: '' }),
    getQrCode: () => null,
    async sendText(to: string, text: string) {
      sentTexts.push({ to, text });
      return { ok: true, messageId: `mock_txt_${sentTexts.length}` };
    },
    async sendReaction(chatId: string, waMessageId: string, mark: '✅' | '👍') {
      if (reactBehavior === 'not_found') {
        return { ok: false, errorCode: 'reaction_target_not_found', error: 'original_group_message_not_found' };
      }
      if (reactBehavior === 'permission_denied') {
        return { ok: false, errorCode: 'reaction_permission_denied', error: 'not authorized in group' };
      }
      if (reactBehavior === 'throw_secret') {
        throw new Error(`timeout sending to 0521234567 with token ${CONTROL_TOKEN}`);
      }
      sentReactions.push({ chatId, waMessageId, mark });
      return { ok: true, messageId: `mock_react_${sentReactions.length}` };
    },
  };

  const config = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    isProd: false,
    dataDir: tempDir,
    serverSecret: SERVER_SECRET,
    bridgeReadOnlyToken: BRIDGE_TOKEN,
    controlWriteToken: CONTROL_TOKEN,
    ownerFullReadApproved: false,
    allowUnauthLoopbackDev: false,
    allowedOrigins: ['http://localhost:3000'],
    ownerPhone: '972508861080',
    ownerLid: '140901368230048',
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
    dynamicConfigUrl: '',
    sabanBackendUrl: '',
  });

  const booted = await bootstrapServer(config, { bridge: mockBridge });
  const server = await booted.start();
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const ctrlHeaders = { Authorization: `Bearer ${CONTROL_TOKEN}`, 'Content-Type': 'application/json' };
  const readHeaders = { Authorization: `Bearer ${BRIDGE_TOKEN}`, 'Content-Type': 'application/json' };

  try {
    // 1. Seed group, private, unmonitored, family, and management inquiries
    const groupInq = await booted.engine.monitors.createInquiry({
      phoneKey: 'lid_999111222333',
      displayName: 'זבולון עדירן הזמנות',
      reason: 'group_order',
      summary: '5 משטחים מלט',
      sourceGroupId: ZVULUN_GROUP_ID,
      sourceGroupName: 'זבולון עדירן הזמנות',
      waMessageId: 'true_120363239019649670@g.us_MSG001',
    });
    const privateInq = await booted.engine.monitors.createInquiry({
      phoneKey: '972541112233',
      displayName: 'איתן לקוח',
      reason: 'wait_rami',
      summary: 'שואל על זמינות',
    });
    const unmonitoredInq = await booted.engine.monitors.createInquiry({
      phoneKey: 'lid_444555666777',
      displayName: 'קבוצה זרה',
      reason: 'group_order',
      summary: 'בדיקה',
      sourceGroupId: UNMONITORED_GROUP_ID,
      sourceGroupName: 'קבוצה לא מנוטרת',
      waMessageId: 'true_unmon_MSG002',
    });
    const familyInq = await booted.engine.monitors.createInquiry({
      phoneKey: '972508898001',
      displayName: 'Julie',
      reason: 'family',
      summary: 'משפחה',
      sourceGroupId: ZVULUN_GROUP_ID,
      waMessageId: 'true_fam_MSG003',
      privateForRami: true,
    });
    const mgmtInq = await booted.engine.monitors.createInquiry({
      phoneKey: '972505227724',
      displayName: 'הראל אידלסון',
      reason: 'management',
      summary: 'הנהלה',
      sourceGroupId: ZVULUN_GROUP_ID,
      waMessageId: 'true_mgmt_MSG004',
      customerMatchStatus: 'management',
    });

    const w = windowNow(10);
    const checkHash = sha256('✅');
    const thumbHash = sha256('👍');

    // 2. Auth & CORS guards on /control/v1/approved-mark
    const optRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(optRes.status, 403);
    assert.equal(optRes.headers.get('access-control-allow-origin'), null);

    const noTokRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ corrId: 'corr_mark_notok', inquiryId: groupInq.id, mark: '✅', markSha256: checkHash, ...w }),
    });
    assert.equal(noTokRes.status, 401);

    const readTokRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: readHeaders,
      body: JSON.stringify({ corrId: 'corr_mark_readtok', inquiryId: groupInq.id, mark: '✅', markSha256: checkHash, ...w }),
    });
    assert.equal(readTokRes.status, 403);

    // 3. Reject free text & recipient override & invalid emoji & bad hash
    const freeTextRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_mark_txt', inquiryId: groupInq.id, mark: '✅', markSha256: checkHash, text: 'hello', ...w }),
    });
    assert.equal(freeTextRes.status, 400);

    const overrideRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_mark_ovr', inquiryId: groupInq.id, mark: '✅', markSha256: checkHash, chatId: ZVULUN_GROUP_ID, ...w }),
    });
    assert.equal(overrideRes.status, 400);

    const badEmojiRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_mark_emoji', inquiryId: groupInq.id, mark: '🔥', markSha256: sha256('🔥'), ...w }),
    });
    assert.equal(badEmojiRes.status, 400);
    assert.equal(((await badEmojiRes.json()) as { errorCode?: string }).errorCode, 'invalid_mark');

    // 4. Hard blocks: unmonitored group, family/Julie, management/Harel
    const unmonRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_mark_unmon', inquiryId: unmonitoredInq.id, mark: '✅', markSha256: checkHash, ...w }),
    });
    assert.equal(unmonRes.status, 403);
    assert.equal(((await unmonRes.json()) as { error?: string }).error, 'group_not_monitored');

    const famRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_mark_fam', inquiryId: familyInq.id, mark: '✅', markSha256: checkHash, ...w }),
    });
    assert.equal(famRes.status, 403);
    assert.equal(((await famRes.json()) as { error?: string }).error, 'family_or_personal_blocked');

    const mgmtRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_mark_mgmt', inquiryId: mgmtInq.id, mark: '✅', markSha256: checkHash, ...w }),
    });
    assert.equal(mgmtRes.status, 403);
    assert.equal(((await mgmtRes.json()) as { error?: string }).error, 'management_recipient_blocked');

    // 5. Valid ✅ reaction on group inquiry -> exactly 1 reaction, replay -> duplicate, hash conflict -> 409
    const markOk = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_20261230_zvulun_mark1', inquiryId: groupInq.id, mark: '✅', markSha256: checkHash, ...w }),
    });
    const markOkBody = (await markOk.json()) as Record<string, unknown>;
    assert.equal(markOk.status, 200);
    assert.equal(markOkBody.ok, true);
    assert.equal(markOkBody.duplicate, false);
    assert.equal(markOkBody.status, 'sent');
    assert.equal(markOkBody.mark, '✅');
    assert.equal(sentReactions.length, 1);
    assert.equal(sentReactions[0].chatId, ZVULUN_GROUP_ID);
    assert.equal(sentReactions[0].waMessageId, 'true_120363239019649670@g.us_MSG001');
    assert.equal(sentReactions[0].mark, '✅');

    const replayOk = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_20261230_zvulun_mark1', inquiryId: groupInq.id, mark: '✅', markSha256: checkHash, ...w }),
    });
    const replayBody = (await replayOk.json()) as Record<string, unknown>;
    assert.equal(replayOk.status, 200);
    assert.equal(replayBody.duplicate, true);
    assert.equal(sentReactions.length, 1, 'Replay with same corrId must NOT send duplicate reaction');

    const conflictRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_20261230_zvulun_mark1', inquiryId: groupInq.id, mark: '👍', markSha256: thumbHash, ...w }),
    });
    assert.equal(conflictRes.status, 409);

    const getMarkRes = await fetch(`${baseUrl}/control/v1/approved-mark/corr_20261230_zvulun_mark1`, { headers: ctrlHeaders });
    assert.equal(getMarkRes.status, 200);
    const delMarkRes = await fetch(`${baseUrl}/control/v1/approved-mark`, { method: 'DELETE', headers: ctrlHeaders });
    assert.equal(delMarkRes.status, 405);

    // 6. Specific reaction errorCodes (never generic send_failed) & redacted log on throw
    reactBehavior = 'not_found';
    const nfRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_mark_nf', inquiryId: groupInq.id, mark: '👍', markSha256: thumbHash, ...w }),
    });
    assert.equal(nfRes.status, 502);
    assert.equal(((await nfRes.json()) as { errorCode?: string }).errorCode, 'reaction_target_not_found');

    reactBehavior = 'throw_secret';
    const origWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
    try {
      const errRes = await fetch(`${baseUrl}/control/v1/approved-mark`, {
        method: 'POST',
        headers: ctrlHeaders,
        body: JSON.stringify({ corrId: 'corr_mark_err_redact', inquiryId: groupInq.id, mark: '👍', markSha256: thumbHash, ...w }),
      });
      assert.equal(errRes.status, 502);
      assert.equal(((await errRes.json()) as { errorCode?: string }).errorCode, 'reaction_timeout');
    } finally {
      console.warn = origWarn;
    }
    const warnJoined = warnings.join('\n');
    assert.ok(!warnJoined.includes(CONTROL_TOKEN), 'Log must NOT contain control token');
    assert.ok(!warnJoined.includes('0521234567'), 'Log must NOT contain full phone number');
    assert.ok(warnJoined.includes('•••4567'), 'Log should mask phone to last 4 digits');
    reactBehavior = 'ok';

    // 7. Text reply to group STILL blocked; private approved text reply STILL works
    const replyText = 'מאושר לטיפול';
    const groupTextInq = await booted.engine.monitors.createInquiry({
      phoneKey: ZVULUN_GROUP_ID,
      chatId: ZVULUN_GROUP_ID,
      displayName: 'קבוצת זבולון',
      reason: 'group_order',
      summary: 'טקסט לקבוצה',
    });
    const grpReplyRes = await fetch(`${baseUrl}/control/v1/approved-reply`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_grp_txt_block', inquiryId: groupTextInq.id, text: replyText, textSha256: sha256(replyText), ...w }),
    });
    assert.equal(grpReplyRes.status, 403);
    assert.equal(((await grpReplyRes.json()) as { error?: string }).error, 'group_reply_forbidden');

    const privReplyRes = await fetch(`${baseUrl}/control/v1/approved-reply`, {
      method: 'POST',
      headers: ctrlHeaders,
      body: JSON.stringify({ corrId: 'corr_priv_txt_ok', inquiryId: privateInq.id, text: replyText, textSha256: sha256(replyText), ...w }),
    });
    assert.equal(privReplyRes.status, 200);
    assert.equal(((await privReplyRes.json()) as { status?: string }).status, 'sent');
    assert.equal(sentTexts.length, 1);

    // 8. Morning report group monitored (passive) & Yoav treated as staff (not new_contact)
    const morningGroup = findWatchedOrderGroupServer(MORNING_GROUP_ID, 'דוח בוקר');
    assert.ok(morningGroup, 'דוח בוקר must match watched groups allowlist');
    assert.equal(morningGroup?.passiveOnly, true);
    assert.equal(morningGroup?.isOrderGroup, false);

    const morningIngest = await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_morning_yoav_1',
      chatId: MORNING_GROUP_ID,
      groupName: 'דוח בוקר',
      author: '972540006203@c.us',
      senderPhone: '972540006203',
      senderName: 'יואב',
      body: 'יצאו 4 משאיות הבוקר',
      timestampMs: Date.now(),
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(morningIngest.accepted, true);
    assert.equal(resolveSenderIdentity({ senderPhone: '972540006203', senderName: 'יואב', groupId: MORNING_GROUP_ID }).role, 'staff');
    assert.equal(sentTexts.length, 1, 'No automatic reply may be sent in דוח בוקר');

    // 9. Trained 2026-12-30 identities (Daniel •••6948 NOT Oren!)
    const danielByPhone = resolveSenderIdentity({ senderPhone: '972501116948', senderName: 'אורן', groupId: ZVULUN_GROUP_ID });
    assert.equal(danielByPhone.role, 'customer');
    assert.ok(danielByPhone.displayName.includes('דניאל'), `Expected Daniel, got ${danielByPhone.displayName}`);
    assert.ok(danielByPhone.displayName.includes('זבולון'));
    const netanel = resolveSenderIdentity({ senderPhone: '972501113933', senderName: '' });
    assert.equal(netanel.role, 'staff');
    assert.ok(netanel.displayName.includes('נתנאל'));
    const yoav = resolveSenderIdentity({ senderPhone: '972501116203', senderName: '' });
    assert.equal(yoav.role, 'staff');
    assert.ok(yoav.displayName.includes('יואב'));
    const galia = resolveSenderIdentity({ senderPhone: '972501119926', senderName: '' });
    assert.equal(galia.role, 'staff');
    assert.ok(galia.displayName.includes('גליה'));
    const itzik = resolveSenderIdentity({ senderName: 'איציק' });
    assert.equal(itzik.role, 'staff');
    assert.ok(itzik.displayName.includes('מנהל החרש'));
    const tamir = resolveSenderIdentity({ senderName: 'תמיר מעודד' });
    assert.equal(tamir.role, 'staff');
    assert.ok(tamir.displayName.includes('מחסן התלמיד'));
    const oren = resolveSenderIdentity({ senderName: 'אורן' });
    assert.equal(oren.role, 'staff');
    assert.ok(oren.displayName.includes('מחסן החרש'));

    // 10. Standalone noa_server_v2_secure_bridge.mjs VM verification (v173, sendGroupReactionAsNoa, sendAsNoa group block)
    const standalone = await fs.readFile(path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs'), 'utf8');
    const verMatch = standalone.match(/"version"\s*:\s*(\d+)/);
    assert.ok(verMatch && Number(verMatch[1]) >= 173, `Expected standalone version >= 173, got ${verMatch?.[1]}`);
    assert.ok(standalone.includes("app.post('/control/v1/approved-mark'"));
    assert.ok(standalone.includes("name: 'דוח בוקר'"));
    assert.ok(standalone.includes("displayName: 'דניאל (קניין זבולון עדירן)'"));

    const reactStart = standalone.indexOf('async function sendGroupReactionAsNoa(');
    const reactEnd = standalone.indexOf('\nfunction recordRejectedApprovedMarkServer(', reactStart);
    assert.ok(reactStart > 0 && reactEnd > reactStart);
    const vmReactions: string[] = [];
    const vmCtx: Record<string, unknown> = {
      APPROVED_MARK_ALLOWED_SET: new Set(['✅', '👍']),
      findWatchedOrderGroupServer: (gid: string) => (gid === ZVULUN_GROUP_ID ? { id: gid, name: 'זבולון' } : null),
      isCustomerOrdersGroupTarget: (gid: string) => gid === ZVULUN_GROUP_ID,
      isHarelBlocked: () => false,
      isJulieContactServer: () => false,
      isNoaReady: true,
      clientNoa: {
        getMessageById: async (id: string) =>
          id === 'MSG_OK'
            ? { id: { _serialized: id }, from: ZVULUN_GROUP_ID, react: async (m: string) => { vmReactions.push(m); } }
            : id === 'MSG_NO_REACT'
              ? { id: { _serialized: id }, from: ZVULUN_GROUP_ID }
              : null,
      },
      redactLogTextServer: (x: unknown) => String(x || ''),
      classifyControlSendErrorCodeServer: () => 'reaction_send_failed',
      console: { warn: () => {} },
    };
    vm.createContext(vmCtx);
    vm.runInContext(standalone.slice(reactStart, reactEnd), vmCtx);
    const runReact = vmCtx.sendGroupReactionAsNoa as (g: string, wId: string, m: string) => Promise<{ ok: boolean; errorCode?: string }>;
    assert.equal((await runReact(ZVULUN_GROUP_ID, 'MSG_OK', '✅')).ok, true);
    assert.deepEqual(vmReactions, ['✅']);
    assert.equal((await runReact(ZVULUN_GROUP_ID, 'MSG_MISSING', '✅')).errorCode, 'reaction_target_not_found');
    assert.equal((await runReact(ZVULUN_GROUP_ID, 'MSG_NO_REACT', '✅')).errorCode, 'reaction_api_unavailable');
    assert.equal((await runReact(UNMONITORED_GROUP_ID, 'MSG_OK', '✅')).errorCode, 'group_not_monitored');
    assert.equal((await runReact(ZVULUN_GROUP_ID, 'MSG_OK', '🔥')).errorCode, 'invalid_mark');

    // Verify sendAsNoa still hermetically blocks @g.us
    assert.ok(standalone.includes("if (String(jid || '').includes('@g.us'))"));

    console.log('APPROVED_MARK_TESTS_PASSED', JSON.stringify({ version: Number(verMatch[1]), reactionsSent: sentReactions.length, textsSent: sentTexts.length }));
  } finally {
    await booted.stop();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
