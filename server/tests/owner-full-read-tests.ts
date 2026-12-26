import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import { findPrivacyViolationPath, verifyPrivacyClean } from '../src/integrations/bridge-privacy-filter.ts';

const BRIDGE_TOKEN = 'muse-owner-full-read-bridge-token-2026-abcdef';
const CONTROL_TOKEN = 'rami-owner-full-read-control-token-2026-xyz123';
const WRONG_TOKEN = 'wrong-token-value-for-full-read-test-000000000';
const FAMILY_PHONE = '972508898001';
const FAMILY_SECRET_MSG = 'איסוף מהגן של ניל ואדל בשעה 16:00 בדיקה פרטית';

export async function runOwnerFullReadTests(): Promise<void> {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-owner-full-read-'));
  const prevFlag = process.env.NOA_OWNER_FULL_READ_APPROVED;
  const origConsoleInfo = console.info;
  const capturedAudit: string[] = [];

  console.info = (...args: unknown[]) => {
    capturedAudit.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };

  let booted: Awaited<ReturnType<typeof bootstrapServer>> | null = null;

  try {
    // Non-'true' values must keep flag OFF by default.
    for (const rawVal of [undefined, '', 'false', 'TRUE', '1', 'yes']) {
      if (rawVal === undefined) delete process.env.NOA_OWNER_FULL_READ_APPROVED;
      else process.env.NOA_OWNER_FULL_READ_APPROVED = rawVal;
      const cfgCheck = loadServerConfig({ dataDir: tempDataDir });
      assert.equal(cfgCheck.ownerFullReadApproved, false, `Value "${String(rawVal)}" must NOT enable full read`);
    }

    // 1. Flag OFF (default): seed personal/family + business data, confirm strict filtering.
    delete process.env.NOA_OWNER_FULL_READ_APPROVED;
    const baseCfg = loadServerConfig({
      port: 0,
      host: '127.0.0.1',
      dataDir: tempDataDir,
      bridgeReadOnlyToken: BRIDGE_TOKEN,
      controlWriteToken: CONTROL_TOKEN,
      rateLimitMaxRequests: 200,
    });
    assert.equal(baseCfg.ownerFullReadApproved, false);

    booted = await bootstrapServer(baseCfg);
    let server = await booted.start();
    let baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    await booted.engine.monitors.createInquiry({
      phoneKey: FAMILY_PHONE,
      displayName: "ג'ולי",
      reason: 'פנייה משפחתית',
      summary: FAMILY_SECRET_MSG,
      privateForRami: true,
    });
    await booted.engine.monitors.createInquiry({
      phoneKey: '972521234567',
      displayName: 'קבלן עסקי',
      reason: 'הזמנת מלט',
      summary: 'בקשה להזמנת 10 שקי מלט למחר',
      privateForRami: false,
    });
    await booted.engine.tasks.create({
      kind: 'private',
      title: FAMILY_SECRET_MSG,
      dueTime: '16:00',
    });
    await booted.engine.tasks.create({
      kind: 'work',
      title: 'בדיקת אספקת מלט ללקוח',
      dueTime: '09:00',
    });
    await booted.engine.monitors.appendMessage({
      phoneKey: FAMILY_PHONE,
      chatId: FAMILY_PHONE,
      role: 'user',
      direction: 'inbound',
      text: FAMILY_SECRET_MSG,
      senderName: "ג'ולי",
    });

    // Seed non-Julie family contact + personal/family order monitors (exact live failure scenario!)
    const NON_JULIE_FAMILY_PHONE = '972541119988';
    await booted.engine.contacts.upsert({
      phoneKey: NON_JULIE_FAMILY_PHONE,
      displayName: 'אחותי',
      role: 'family',
      isPersonalOnly: true,
    });
    await booted.engine.monitors.upsertMonitor({
      status: 'pending_rami_approval',
      kind: 'order',
      customerPhone: '972521234567',
      customerName: 'לקוח עסקי',
      senderName: "ג'ולי",
      chatId: '972521234567',
      sourceGroupId: '',
      rawRequestText: '10 שקים מלט אפור',
      normalizedLines: [],
      unrecognizedItems: [],
      depositsSummary: '',
      address: '',
      unloadingType: '',
      requestedTime: '',
      sourceMessageId: 'wa_personal_mon_sender',
    });
    await booted.engine.monitors.upsertMonitor({
      status: 'pending_rami_approval',
      kind: 'order',
      customerPhone: NON_JULIE_FAMILY_PHONE,
      customerName: 'אחותי',
      chatId: NON_JULIE_FAMILY_PHONE,
      sourceGroupId: '',
      rawRequestText: 'הודעה פרטית מהבית',
      normalizedLines: [],
      unrecognizedItems: [],
      depositsSummary: '',
      address: '',
      unloadingType: '',
      requestedTime: '',
      sourceMessageId: 'wa_personal_mon_role',
    });
    await booted.engine.monitors.upsertMonitor({
      status: 'pending_rami_approval',
      kind: 'order',
      customerPhone: '972529991111',
      customerName: 'פונה חדש',
      chatId: '972529991111',
      sourceGroupId: '',
      rawRequestText: 'ערוץ: שיחה פרטית · ממתין להכתבת ראמי',
      normalizedLines: [],
      unrecognizedItems: [],
      depositsSummary: '',
      address: '',
      unloadingType: '',
      requestedTime: '',
      sourceMessageId: 'wa_personal_mon_phrase',
    });
    await booted.engine.monitors.createInquiry({
      phoneKey: NON_JULIE_FAMILY_PHONE,
      displayName: 'אחותי',
      reason: 'עניין ביתי',
      summary: 'פנייה משפחתית לא לשתף בגשר',
      privateForRami: false,
    });

    // Truthfulness check: verifyPrivacyClean MUST return false if personal content slips into a payload.
    assert.equal(verifyPrivacyClean({ orderMonitors: [{ senderName: "ג'ולי" }] }), false);
    assert.equal(findPrivacyViolationPath({ orderMonitors: [{ senderName: "ג'ולי" }] }), 'orderMonitors[0].senderName:personal_content');
    assert.equal(verifyPrivacyClean({ orderMonitors: [{ customerName: 'ח. סבן לקוח עסקי' }] }), true);

    const authHeaders = { Authorization: `Bearer ${BRIDGE_TOKEN}` };
    const offRoutes = [
      '/bridge/v1/health',
      '/bridge/v1/inquiries',
      '/bridge/v1/exceptions',
      '/bridge/v1/order-monitors',
      '/bridge/v1/snapshot',
      '/bridge/v1/tasks',
    ];

    for (const route of offRoutes) {
      const res = await fetch(`${baseUrl}${route}`, { headers: authHeaders });
      assert.equal(res.status, 200, `Flag OFF: expected 200 on ${route}`);
      const raw = await res.text();
      assert.ok(!raw.includes(FAMILY_SECRET_MSG), `Flag OFF: personal content leaked on ${route}`);
      assert.ok(!raw.includes('הודעה פרטית מהבית'), `Flag OFF: non-Julie family monitor leaked on ${route}`);
      assert.ok(!raw.includes('פנייה משפחתית לא לשתף בגשר'), `Flag OFF: non-Julie family inquiry leaked on ${route}`);
      assert.ok(!raw.includes('שיחה פרטית'), `Flag OFF: private-chat phrase leaked on ${route}`);
      assert.ok(!raw.includes("ג'ולי"), `Flag OFF: Julie senderName leaked on ${route}`);
      const body = JSON.parse(raw) as { personalDataFiltered: boolean; ownerFullReadApproved: boolean };
      assert.equal(body.personalDataFiltered, true, `Flag OFF: personalDataFiltered must be true on ${route}`);
      assert.equal(body.ownerFullReadApproved, false, `Flag OFF: ownerFullReadApproved must be false on ${route}`);
      assert.equal(res.headers.get('access-control-allow-origin'), null, `No CORS header on ${route}`);
    }

    // Security matrix while flag OFF: POST 405, wrong token 401, control token 403, OPTIONS 403.
    const offPost = await fetch(`${baseUrl}/bridge/v1/health`, { method: 'POST', headers: authHeaders });
    assert.equal(offPost.status, 405);
    const offWrong = await fetch(`${baseUrl}/bridge/v1/inquiries`, {
      headers: { Authorization: `Bearer ${WRONG_TOKEN}` },
    });
    assert.equal(offWrong.status, 401);
    const offCtrl = await fetch(`${baseUrl}/bridge/v1/inquiries`, {
      headers: { Authorization: `Bearer ${CONTROL_TOKEN}` },
    });
    assert.equal(offCtrl.status, 403);
    const offOpt = await fetch(`${baseUrl}/bridge/v1/inquiries`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3000' },
    });
    assert.equal(offOpt.status, 403);

    // 2. Restart with NOA_OWNER_FULL_READ_APPROVED=true
    await booted.stop();
    capturedAudit.length = 0;
    process.env.NOA_OWNER_FULL_READ_APPROVED = 'true';
    const onCfg = loadServerConfig({
      port: 0,
      host: '127.0.0.1',
      dataDir: tempDataDir,
      bridgeReadOnlyToken: BRIDGE_TOKEN,
      controlWriteToken: CONTROL_TOKEN,
      rateLimitMaxRequests: 200,
    });
    assert.equal(onCfg.ownerFullReadApproved, true);

    booted = await bootstrapServer(onCfg);
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    for (const route of offRoutes) {
      const res = await fetch(`${baseUrl}${route}`, { headers: authHeaders });
      assert.equal(res.status, 200, `Flag ON: expected 200 on ${route}`);
      const raw = await res.text();
      const body = JSON.parse(raw) as { personalDataFiltered: boolean; ownerFullReadApproved: boolean };
      assert.equal(body.personalDataFiltered, false, `Flag ON: personalDataFiltered must be false on ${route}`);
      assert.equal(body.ownerFullReadApproved, true, `Flag ON: ownerFullReadApproved must be true on ${route}`);
      assert.equal(res.headers.get('access-control-allow-origin'), null, `No CORS header on ${route}`);
      if (route === '/bridge/v1/inquiries' || route === '/bridge/v1/tasks' || route === '/bridge/v1/snapshot' || route === '/bridge/v1/exceptions') {
        assert.ok(raw.includes(FAMILY_SECRET_MSG), `Flag ON: expected personal/family record returned on ${route}`);
      }
      // Tokens must NEVER appear in responses even when full read is approved.
      assert.ok(!raw.includes(BRIDGE_TOKEN));
      assert.ok(!raw.includes(CONTROL_TOKEN));
    }

    // Security matrix while flag ON: still strictly read-only!
    const onPost = await fetch(`${baseUrl}/bridge/v1/inquiries`, { method: 'POST', headers: authHeaders });
    assert.equal(onPost.status, 405);
    const onWrong = await fetch(`${baseUrl}/bridge/v1/inquiries`, {
      headers: { Authorization: `Bearer ${WRONG_TOKEN}` },
    });
    assert.equal(onWrong.status, 401);
    const onCtrl = await fetch(`${baseUrl}/bridge/v1/inquiries`, {
      headers: { Authorization: `Bearer ${CONTROL_TOKEN}` },
    });
    assert.equal(onCtrl.status, 403);
    const onOpt = await fetch(`${baseUrl}/bridge/v1/inquiries`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:3000' },
    });
    assert.equal(onOpt.status, 403);

    // 4. Redacted audit log check (both console and local jsonl file): ONLY event, ts, path, count.
    const auditFilePath = path.join(tempDataDir, 'bridge_full_read_audit.jsonl');
    const auditFileContent = await fs.readFile(auditFilePath, 'utf8');
    const auditLines = auditFileContent.trim().split('\n').filter(Boolean);
    assert.ok(auditLines.length >= offRoutes.length, 'Expected audit log entries written for each full-read bridge call');
    for (const line of auditLines) {
      assert.ok(!line.includes(FAMILY_SECRET_MSG), 'Audit log must NOT contain message content');
      assert.ok(!line.includes(FAMILY_PHONE), 'Audit log must NOT contain full phone number');
      assert.ok(!line.includes(BRIDGE_TOKEN), 'Audit log must NOT contain bridge token');
      assert.ok(!line.includes(CONTROL_TOKEN), 'Audit log must NOT contain control token');
      const parsed = JSON.parse(line) as Record<string, unknown>;
      assert.deepEqual(
        Object.keys(parsed).sort(),
        ['count', 'event', 'path', 'ts'],
        'Audit entry must strictly contain only event, ts, path, count',
      );
      assert.equal(parsed.event, 'bridge_full_read_audit');
      assert.equal(typeof parsed.ts, 'string');
      assert.equal(typeof parsed.path, 'string');
      assert.equal(typeof parsed.count, 'number');
    }
    assert.ok(capturedAudit.some((l) => l.includes('bridge_full_read_audit')));

    // 5. Immediate revocation: turn flag OFF and restart -> full filtering restored immediately.
    await booted.stop();
    delete process.env.NOA_OWNER_FULL_READ_APPROVED;
    const revokedCfg = loadServerConfig({
      port: 0,
      host: '127.0.0.1',
      dataDir: tempDataDir,
      bridgeReadOnlyToken: BRIDGE_TOKEN,
      controlWriteToken: CONTROL_TOKEN,
      rateLimitMaxRequests: 200,
    });
    assert.equal(revokedCfg.ownerFullReadApproved, false);

    booted = await bootstrapServer(revokedCfg);
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    for (const route of offRoutes) {
      const res = await fetch(`${baseUrl}${route}`, { headers: authHeaders });
      assert.equal(res.status, 200);
      const raw = await res.text();
      assert.ok(!raw.includes(FAMILY_SECRET_MSG), `After revocation: personal content must NOT appear on ${route}`);
      const body = JSON.parse(raw) as { personalDataFiltered: boolean; ownerFullReadApproved: boolean };
      assert.equal(body.personalDataFiltered, true);
      assert.equal(body.ownerFullReadApproved, false);
    }

    // 6. Standalone VM parity test directly on noa_server_v2_secure_bridge.mjs for BOTH modes (false & true)
    const standalonePath = path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs');
    const standaloneSrc = await fs.readFile(standalonePath, 'utf8');
    const startIdx = standaloneSrc.indexOf('const FORBIDDEN_BRIDGE_KEYS_SERVER =');
    const endIdx = standaloneSrc.indexOf("app.get('/bridge/v1/health'", startIdx);
    assert.ok(startIdx >= 0 && endIdx > startIdx, 'Standalone bridge filter block must exist');
    const hygieneStart = standaloneSrc.indexOf('const PRIVATE_NON_BUSINESS_ROLE_SET_SERVER');
    const hygieneEnd = standaloneSrc.indexOf('function getConfiguredSenderIdentitiesServer()');
    assert.ok(hygieneStart >= 0 && hygieneEnd > hygieneStart, 'Standalone hygiene helpers must exist');
    const hygieneBlock = standaloneSrc.slice(hygieneStart, hygieneEnd);
    const bridgeBlock = `${hygieneBlock}\n${standaloneSrc.slice(startIdx, endIdx)}`;

    const runStandaloneCheck = (flagApproved: boolean) => {
      const ctx: Record<string, unknown> = {
        __dirname: tempDataDir,
        path,
        fs: { existsSync: () => false, mkdirSync: () => {}, appendFileSync: () => {} },
        console: { info: () => {}, warn: () => {} },
        NOA_OWNER_FULL_READ_APPROVED: flagApproved,
        LIVE_CONFIG: { version: 155 },
        isNoaReady: true,
        agentState: {
          commandMode: 'auto',
          allMuted: false,
          customerInquiries: [
            { id: 'inq_fam', phoneKey: '972541119988', contactName: 'אחותי', summary: 'פנייה משפחתית', status: 'open', privateForRami: false },
            { id: 'inq_biz', phoneKey: '972521234567', contactName: 'לקוח עסקי', summary: 'בקשת 10 מלט', status: 'open', privateForRami: false },
          ],
        },
        noaTasks: [
          { id: 't_priv', kind: 'private', status: 'active', title: 'שיחה אישית' },
          { id: 't_work', kind: 'work', status: 'active', title: 'אספקת מלט' },
        ],
        orderMonitorsStore: [
          { id: 'm_julie', phoneKey: '972521234567', customerName: 'עסקי', senderName: "ג'ולי", rawRequestText: '10 מלט', status: 'pending_rami_approval' },
          { id: 'm_fam', phoneKey: '972541119988', customerName: 'אחותי', rawRequestText: 'מהבית', status: 'pending_rami_approval' },
          { id: 'm_biz', phoneKey: '972521234567', customerName: 'קבלן ב', rawRequestText: '5 שקים חול', status: 'pending_rami_approval' },
        ],
        onlyDigits: (s: string) => String(s || '').replace(/\D/g, ''),
        isJulieContactServer: (id: string) => String(id).includes('972508898001') || String(id).includes('174921535742203'),
        readContactMemoryDisk: (id: string) =>
          String(id).includes('972541119988') ? { identity: { role: 'family', isPersonalOnly: true } } : null,
        ensureOrderMonitorsLoaded: () => {},
        evaluateComaxApprovalGateServer: () => ({ allowed: false }),
      };
      vm.createContext(ctx);
      vm.runInContext(bridgeBlock, ctx);
      const buildSnap = ctx.buildBridgeSnapshotServer as () => {
        personalDataFiltered: boolean;
        ownerFullReadApproved: boolean;
        orderMonitors: Array<{ id: string }>;
        inquiries: Array<{ id: string }>;
        tasks: Array<{ id: string }>;
      };
      const verifyFn = ctx.verifyPrivacyCleanServer as (p: unknown) => boolean;
      assert.equal(verifyFn({ orderMonitors: [{ senderName: "ג'ולי" }] }), false, 'Standalone verifier must catch leak');
      return buildSnap();
    };

    const offSnap = runStandaloneCheck(false);
    assert.equal(offSnap.ownerFullReadApproved, false);
    assert.equal(offSnap.personalDataFiltered, true);
    assert.deepEqual(offSnap.orderMonitors.map((m) => m.id), ['m_biz']);
    assert.deepEqual(offSnap.inquiries.map((i) => i.id), ['inq_biz']);
    assert.deepEqual(offSnap.tasks.map((t) => t.id), ['t_work']);

    const onSnap = runStandaloneCheck(true);
    assert.equal(onSnap.ownerFullReadApproved, true);
    assert.equal(onSnap.personalDataFiltered, false);
    assert.equal(onSnap.orderMonitors.length, 3);
    assert.equal(onSnap.inquiries.length, 2);
    assert.equal(onSnap.tasks.length, 2);

    console.log('OWNER_FULL_READ_TESTS_PASSED');
  } finally {
    console.info = origConsoleInfo;
    if (prevFlag === undefined) delete process.env.NOA_OWNER_FULL_READ_APPROVED;
    else process.env.NOA_OWNER_FULL_READ_APPROVED = prevFlag;
    if (booted) await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
