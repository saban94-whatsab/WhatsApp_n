import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import { WATCHED_ORDER_GROUPS_SERVER } from '../src/core/control-policy.ts';
import { JULIE_CANONICAL_PHONE } from '../src/memory/contact-memory.ts';
import { verifyPrivacyClean } from '../src/integrations/bridge-privacy-filter.ts';
import type { IncomingWhatsappGroupMessage } from '../src/types/index.ts';

const TEST_SECRET = 'wa-group-intake-admin-secret-2026';
const TEST_BRIDGE_TOKEN = 'muse-readonly-bridge-token-0123456789abcdef';

async function jsonReq(
  baseUrl: string,
  route: string,
  init: RequestInit = {},
  token?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

export async function runWhatsappGroupIntakeTests(): Promise<void> {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-wa-group-intake-test-'));
  const customerOrdersGroupId = '120363390702096083@g.us';
  const customerOrdersGroupName = 'הזמנות לקוחות בלבד ח.סבן';
  const deliveryShareGroupId = '120363029681391313@g.us';
  const missingGroupId = '120363239019649670@g.us'; // זבולון עדירן הזמנות
  const failBackfillGroupId = '120363151639755211@g.us'; // הזמנות

  const baseConfig = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    isProd: false,
    dataDir: tempDataDir,
    serverSecret: TEST_SECRET,
    bridgeReadOnlyToken: TEST_BRIDGE_TOKEN,
    allowUnauthLoopbackDev: false,
    allowedOrigins: ['https://wts-app-noa.vercel.app', 'http://localhost:3000'],
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
    ownerPhone: '972508861080',
    ownerLid: '140901368230048',
  });

  // Check #1: exact 9 watched groups (including passive Morning Report)
  assert.equal(WATCHED_ORDER_GROUPS_SERVER.length, 9, 'Must contain exactly 9 watched WhatsApp groups');
  assert.equal(
    WATCHED_ORDER_GROUPS_SERVER.find((g) => g.id === deliveryShareGroupId)?.isOrderGroup,
    false,
    'Delivery share group must have isOrderGroup=false',
  );

  let booted = await bootstrapServer(baseConfig);
  let server = await booted.start();
  let baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // Seed known customer + catalog items including pack-unit wire for conversion guardrail
    await booted.engine.customerRegistry.importUnifiedCustomers([
      {
        comaxPrimaryNo: '90412',
        customerNameUnified: 'בדיקת בניה בעמ',
        phones: ['0526596565'],
        sites: ['הרצל 10 רמת גן'],
      },
    ]);
    await booted.engine.catalog.importCatalogRows([
      { sku: '33010', name: 'מסמר 6', unit: 'קופסה', keywords: ['מסמר 6'] },
      { sku: '44020', name: 'חוט שזור', unit: 'חבילה', keywords: ['חוט שזור'] },
      { sku: '55030', name: 'כפפות עבודה', unit: 'זוג', keywords: ['כפפות'] },
    ]);

    // Check #2: /bridge/v1/health exposes readOnly, personalDataFiltered, whatsappConnected, groupIntake
    const healthRes = await jsonReq(baseUrl, '/bridge/v1/health', {}, TEST_BRIDGE_TOKEN);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.body.readOnly, true);
    assert.equal(healthRes.body.personalDataFiltered, true);
    assert.equal(typeof healthRes.body.whatsappConnected, 'boolean');
    assert.ok(healthRes.body.groupIntake && typeof healthRes.body.groupIntake === 'object');

    // Check #3: Bridge auth & read-only enforcement (401 missing, 403 bridge token on /api/send, 405 POST on bridge)
    const noTok = await jsonReq(baseUrl, '/bridge/v1/group-intake-status');
    assert.equal(noTok.status, 401, 'Missing bridge token must return 401');

    const bridgeWriteAdmin = await jsonReq(
      baseUrl,
      '/api/send',
      { method: 'POST', body: JSON.stringify({ to: '972526596565', text: 'אסור' }) },
      TEST_BRIDGE_TOKEN,
    );
    assert.equal(bridgeWriteAdmin.status, 403, 'Read-only bridge token must be rejected with 403 on /api/send');

    const bridgePost = await jsonReq(
      baseUrl,
      '/bridge/v1/group-intake-status',
      { method: 'POST', body: JSON.stringify({}) },
      TEST_BRIDGE_TOKEN,
    );
    assert.equal(bridgePost.status, 405, 'POST on /bridge/v1/* must be rejected with 405');

    // Check #4: New message in הזמנות לקוחות בלבד ח.סבן creates 1 monitor + 1 Hebrew task linked to it
    const orderWaId = 'wa.grp.order.001';
    const ingest1 = await jsonReq(
      baseUrl,
      '/api/group-intake/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: orderWaId,
          chatId: customerOrdersGroupId,
          groupName: customerOrdersGroupName,
          senderPhone: '052-659-6565',
          senderName: 'איתן',
          body: '10 שקים מלט אפור\n1 משטח סבן פקדון 60060\nכתובת: הרצל 10 רמת גן',
          timestampMs: Date.now(),
        }),
      },
      TEST_SECRET,
    );
    assert.equal(ingest1.status, 202);
    assert.equal(ingest1.body.accepted, true);
    const mon1 = ingest1.body.monitor as Record<string, unknown>;
    const task1 = ingest1.body.task as Record<string, unknown>;
    assert.ok(mon1, 'Order message must create an order monitor');
    assert.equal(mon1.sourceGroupId, customerOrdersGroupId);
    assert.equal(mon1.sourceGroupName, customerOrdersGroupName);
    assert.equal(mon1.waMessageId, orderWaId);
    assert.equal(mon1.customerMatchStatus, 'matched');
    assert.equal(mon1.customerMatchSource, 'phone');
    assert.ok(task1, 'Order message must create one linked Hebrew task');
    assert.equal(task1.waMessageId, orderWaId);
    assert.equal(task1.sourceGroupId, customerOrdersGroupId);
    assert.equal(task1.linkedMonitorId, mon1.id);
    assert.equal(mon1.linkedTaskId, task1.id);

    // Check #5: Duplicate waMessageId creates 0 duplicates
    const dup1 = await jsonReq(
      baseUrl,
      '/api/group-intake/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: orderWaId,
          chatId: customerOrdersGroupId,
          groupName: customerOrdersGroupName,
          senderPhone: '052-659-6565',
          body: '10 שקים מלט אפור',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(dup1.status, 200);
    assert.equal(dup1.body.duplicate, true);
    assert.equal(dup1.body.status, 'SKIPPED_DUPLICATE');
    assert.equal(
      booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === orderWaId).length,
      1,
    );
    assert.equal(
      booted.engine.tasks.list().filter((t) => t.waMessageId === orderWaId).length,
      1,
    );

    // Check #6 & #7: Restart durability of dedup state file on disk
    const stateFile = path.join(tempDataDir, 'whatsapp-group-intake-state.json');
    const stateDisk = JSON.parse(await fs.readFile(stateFile, 'utf8')) as { dedup: Record<string, unknown> };
    assert.ok(stateDisk.dedup[orderWaId], 'Dedup state must be persisted atomically on disk');

    await booted.stop();
    booted = await bootstrapServer(baseConfig);
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // Re-seed registry/catalog in restarted engine instance
    await booted.engine.customerRegistry.importUnifiedCustomers([
      { comaxPrimaryNo: '90412', customerNameUnified: 'בדיקת בניה בעמ', phones: ['0526596565'], sites: ['הרצל 10 רמת גן'] },
    ]);
    await booted.engine.catalog.importCatalogRows([
      { sku: '33010', name: 'מסמר 6', unit: 'קופסה', keywords: ['מסמר 6'] },
      { sku: '44020', name: 'חוט שזור', unit: 'חבילה', keywords: ['חוט שזור'] },
      { sku: '55030', name: 'כפפות עבודה', unit: 'זוג', keywords: ['כפפות'] },
    ]);

    const dupAfterRestart = await jsonReq(
      baseUrl,
      '/api/group-intake/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: orderWaId,
          chatId: customerOrdersGroupId,
          body: '10 שקים מלט אפור',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(dupAfterRestart.body.duplicate, true, 'Dedup must survive server restart');

    // Check #8: Backfill after ready/reconnect fetches missed message once, marks not_member & backfill_failed visibly
    let waConnected = true;
    let reconnectCalls = 0;
    const missedBackfillWaId = 'wa.grp.backfill.missed.002';
    const adapter = booted.engine.whatsappBridge as unknown as {
      getStatus: () => { connected: boolean; mode: string; detail: string };
      listGroupIds: () => Promise<string[]>;
      fetchGroupMessages: (groupId: string, opts: { limit: number; sinceMs: number }) => Promise<IncomingWhatsappGroupMessage[]>;
      reconnect: () => Promise<void>;
      setConnected: (connected: boolean) => void;
    };
    const origGetStatus = adapter.getStatus.bind(adapter);
    adapter.getStatus = () => ({ ...origGetStatus(), connected: waConnected });
    adapter.setConnected = (c: boolean) => {
      waConnected = c;
    };
    adapter.reconnect = async () => {
      reconnectCalls += 1;
      waConnected = true;
    };
    adapter.listGroupIds = async () =>
      WATCHED_ORDER_GROUPS_SERVER.map((g) => g.id).filter((id) => id !== missingGroupId);
    adapter.fetchGroupMessages = async (gid) => {
      if (gid === failBackfillGroupId) {
        throw new Error('Simulated fetchMessages timeout');
      }
      if (gid === customerOrdersGroupId) {
        return [
          {
            waMessageId: orderWaId, // already processed prior to restart
            chatId: customerOrdersGroupId,
            groupName: customerOrdersGroupName,
            senderPhone: '0526596565',
            body: '10 שקים מלט אפור',
            timestampMs: Date.now() - 60_000,
          },
          {
            waMessageId: missedBackfillWaId,
            chatId: customerOrdersGroupId,
            groupName: customerOrdersGroupName,
            senderPhone: '0526596565',
            body: '5 שקי מלט 42.5, הוד השרון',
            timestampMs: Date.now() - 30_000,
          },
        ];
      }
      return [];
    };

    const bfRes = await jsonReq(baseUrl, '/api/group-intake/check-now', { method: 'POST', body: JSON.stringify({ limit: 50 }) }, TEST_SECRET);
    assert.equal(bfRes.status, 200);
    await booted.engine.groupIntake.waitForIdle();

    const snapAfterBf = booted.engine.groupIntake.getStatusSnapshot();
    const missingGrp = snapAfterBf.groups.find((g) => g.id === missingGroupId);
    assert.equal(missingGrp?.membership, 'not_member', 'Group missing from listGroupIds must report not_member');
    assert.equal(missingGrp?.lastBackfillStatus, 'not_member');

    const failGrp = snapAfterBf.groups.find((g) => g.id === failBackfillGroupId);
    assert.equal(failGrp?.lastBackfillStatus, 'backfill_failed', 'fetchGroupMessages failure must report backfill_failed');

    // Check #9: Cement 42.5 regression guardrail
    const cementMon = booted.engine.monitors.findMonitorByWaMessageId(missedBackfillWaId);
    assert.ok(cementMon, 'Missed backfill message must be ingested');
    assert.equal(cementMon?.intakeStatus, 'MANUAL_REVIEW');
    const cementLine = cementMon?.normalizedLines.find((l) => /מלט/.test(l.rawLine));
    assert.ok(cementLine, 'Cement line must exist');
    assert.equal(cementLine?.quantity, 5);
    assert.equal(cementLine?.unit, 'שק');
    assert.equal(cementLine?.sku, null);
    assert.ok(!cementMon?.normalizedLines.some((l) => /הובל|180/.test(l.productName || l.rawLine)), 'No invented transport line allowed');

    // Check #10: Unknown customer -> not_found + MANUAL_REVIEW, Management -> management, Personal/Julie filtered out
    const unknownRes = await jsonReq(
      baseUrl,
      '/api/group-intake/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: 'wa.grp.unknown.003',
          chatId: customerOrdersGroupId,
          senderPhone: '0549998877',
          senderName: 'קבלן לא רשום',
          body: '10 שקים מלט אפור',
        }),
      },
      TEST_SECRET,
    );
    const unknownMon = unknownRes.body.monitor as Record<string, unknown>;
    assert.equal(unknownMon.customerMatchStatus, 'unmatched');
    assert.equal(unknownMon.intakeStatus, 'MANUAL_REVIEW');
    assert.equal(unknownMon.sourceGroupId, customerOrdersGroupId);

    const mgmtRes = await jsonReq(
      baseUrl,
      '/api/group-intake/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: 'wa.grp.mgmt.004',
          chatId: customerOrdersGroupId,
          senderName: 'ורד אידלסון',
          body: 'הערה פנימית מהנהלה לבדוק מלאי מלט',
        }),
      },
      TEST_SECRET,
    );
    const mgmtMon = mgmtRes.body.monitor as Record<string, unknown> | null;
    const mgmtInq = mgmtRes.body.inquiry as Record<string, unknown> | null;
    assert.equal(mgmtMon ?? null, null, 'Management message must NOT create order monitor');
    assert.equal(mgmtInq ?? null, null, 'Management message must NOT create customer inquiry');
    assert.ok(
      booted.engine.groupIntake
        .getSilentOperationalLog()
        .some((e) => e.waMessageId === 'wa.grp.mgmt.004' && e.senderRole === 'management'),
      'Management message must be written to silent operational log only',
    );

    const julieRes = await jsonReq(
      baseUrl,
      '/api/group-intake/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: 'wa.grp.julie.005',
          chatId: customerOrdersGroupId,
          senderPhone: JULIE_CANONICAL_PHONE,
          senderName: 'ג׳ולי',
          body: 'הודעה פרטית משמורת ילדים אדל וניל',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(julieRes.body.skipped, true, 'Julie personal message must be completely filtered out');
    assert.equal(booted.engine.monitors.findMonitorByWaMessageId('wa.grp.julie.005'), null);
    assert.equal(booted.engine.tasks.findByWaMessageId('wa.grp.julie.005'), null);

    // Check #11: Onyx normalization examples (nail size vs qty, kg-to-pack conversion, gloves size, diameter 60)
    const nailNorm = booted.engine.normalizer.normalize({ text: 'מסמר 6 5 קופסאות' });
    assert.equal(nailNorm.lines[0]?.quantity, 5, 'Should extract qty 5, not size 6');

    const wireNorm = booted.engine.normalizer.normalize({ text: 'חוט שזור 100 קג' });
    assert.equal(wireNorm.lines[0]?.status, 'MANUAL_REVIEW', 'Unverified kg-to-pack conversion must require MANUAL_REVIEW');

    const glovesNorm = booted.engine.normalizer.normalize({ text: 'כפפות 10' });
    assert.equal(glovesNorm.lines[0]?.status, 'MANUAL_REVIEW', '"כפפות 10" must trigger MANUAL_REVIEW without guessing qty 10');

    const cartonNorm = booted.engine.normalizer.normalize({ text: '2 קרטון ליציקה קוטר 60' });
    assert.equal(cartonNorm.lines[0]?.status, 'MANUAL_REVIEW', 'Missing SKU with diameter 60 must trigger MANUAL_REVIEW');

    // Check #12: Image without text in delivery share group -> delivery_share + MANUAL_REVIEW, NOT order
    const shareRes = await jsonReq(
      baseUrl,
      '/api/group-intake/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: 'wa.grp.share.006',
          chatId: deliveryShareGroupId,
          groupName: 'שיתוף /נסיעה🚛צילום 📸תעודה',
          hasMedia: true,
          mediaType: 'image',
          type: 'image',
          body: '',
        }),
      },
      TEST_SECRET,
    );
    const shareMon = shareRes.body.monitor as Record<string, unknown> | null;
    const shareInq = shareRes.body.inquiry as Record<string, unknown> | null;
    assert.equal(shareMon, null, 'Image-only delivery share must not create an order monitor');
    assert.ok(shareInq, 'Image-only delivery share must be stored as an inquiry/share record');
    assert.equal(shareInq?.intakeType, 'delivery_share');
    assert.equal(shareInq?.intakeStatus, 'MANUAL_REVIEW');

    // Check #13: isTest separation from real business counts
    const realOrdersBefore = booted.engine.groupIntake.getStatusSnapshot().totals.realOrders;
    const testsBefore = booted.engine.groupIntake.getStatusSnapshot().totals.testRecords;
    await jsonReq(
      baseUrl,
      '/api/group-intake/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: 'wa.grp.test.007',
          chatId: customerOrdersGroupId,
          senderPhone: '0526596565',
          body: '10 שקים מלט אפור',
          isTest: true,
        }),
      },
      TEST_SECRET,
    );
    const snapAfterTest = booted.engine.groupIntake.getStatusSnapshot();
    assert.equal(snapAfterTest.totals.realOrders, realOrdersBefore, 'isTest record must not increment realOrders');
    assert.equal(snapAfterTest.totals.testRecords, testsBefore + 1, 'isTest record must increment testRecords');

    // Check #14: /bridge/v1/order-monitors, /bridge/v1/exceptions, /bridge/v1/group-intake-status expose metadata & exceptions
    const bMonitors = await jsonReq(baseUrl, '/bridge/v1/order-monitors', {}, TEST_BRIDGE_TOKEN);
    assert.equal(bMonitors.status, 200);
    assert.equal(bMonitors.body.personalDataFiltered, true);
    const bMonList = bMonitors.body.orderMonitors as Array<Record<string, unknown>>;
    assert.ok(bMonList.some((m) => m.waMessageId === orderWaId && m.sourceGroupId === customerOrdersGroupId));

    const bExceptions = await jsonReq(baseUrl, '/bridge/v1/exceptions', {}, TEST_BRIDGE_TOKEN);
    assert.equal(bExceptions.status, 200);
    assert.equal(bExceptions.body.personalDataFiltered, true);
    const bIntakeExc = bExceptions.body.intakeExceptions as Array<Record<string, unknown>>;
    assert.ok(bIntakeExc.some((e) => e.kind === 'group_not_member' && e.sourceGroupId === missingGroupId));
    assert.ok(bIntakeExc.some((e) => e.kind === 'backfill_failed' && e.sourceGroupId === failBackfillGroupId));

    const bGroupStatus = await jsonReq(baseUrl, '/bridge/v1/group-intake-status', {}, TEST_BRIDGE_TOKEN);
    assert.equal(bGroupStatus.status, 200);
    assert.equal(bGroupStatus.body.personalDataFiltered, true);
    assert.equal((bGroupStatus.body.groups as Array<unknown>).length, 9);

    // Check #15: Puppeteer "Execution context was destroyed" error handled safely without crash, triggers controlled reconnect
    await booted.engine.groupIntake.handleClientError(
      new Error('Protocol error (Runtime.callFunctionOn): Execution context was destroyed, most likely because of a navigation.'),
      { reconnectDelayMs: 20 },
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
    const snapAfterCrash = booted.engine.groupIntake.getStatusSnapshot();
    assert.ok(snapAfterCrash.reconnectAttempts >= 1, 'Puppeteer navigation error must schedule reconnect');
    assert.ok(reconnectCalls >= 1, 'Controlled reconnect must invoke adapter.reconnect');
    assert.ok(
      snapAfterCrash.exceptions.some((e) => e.kind === 'puppeteer_navigation_error'),
      'Puppeteer navigation error must be recorded in exceptions',
    );

    // Check #16: Strict privacy verification across all bridge payloads (no personal text, no Julie/Adele/Nil, no raw full phones, no tokens)
    const combinedPayloads = { bMonitors: bMonitors.body, bExceptions: bExceptions.body, bGroupStatus: bGroupStatus.body, healthRes: healthRes.body };
    const serialized = JSON.stringify(combinedPayloads);
    assert.equal(verifyPrivacyClean(combinedPayloads), true);
    assert.ok(!serialized.includes('personal_context'));
    assert.ok(!serialized.includes('recent_turns'));
    assert.ok(!serialized.includes('משמורת'));
    assert.ok(!serialized.includes('ג׳ולי'));
    assert.ok(!serialized.includes('972526596565'));
    assert.ok(!serialized.includes('0526596565'));
    assert.ok(!serialized.includes(TEST_BRIDGE_TOKEN));
    assert.ok(!serialized.includes(TEST_SECRET));

    // =========================================================================
    // Acceptance Checks (2026-12-20 Fix Verification): Strict customer attribution,
    // 6-point Comax approval gate, legacy quarantine, operational notes,
    // deposit-only, duplicate/update/split detection, duplicate SKU & unit checks
    // =========================================================================
    await booted.engine.customerRegistry.importUnifiedCustomers([
      { comaxPrimaryNo: '71001', customerNameUnified: 'אלפא בניה בעמ', phones: ['0501112233'], sites: ['ז׳בוטינסקי 1 תל אביב'] },
      { comaxPrimaryNo: '71002', customerNameUnified: 'בטא תשתיות בעמ', phones: ['0504445566'], sites: ['ויצמן 5 הוד השרון'] },
      { comaxPrimaryNo: '71003', customerNameUnified: 'אביגיל כהן בניה', phones: ['0507778801'], sites: [] },
      { comaxPrimaryNo: '71004', customerNameUnified: 'אביגיל כהן שיפוצים', phones: ['0507778802'], sites: [] },
    ]);
    await booted.engine.catalog.importCatalogRows([
      { sku: '10101', name: 'מלט אפור', unit: 'שק', keywords: ['מלט אפור', 'מלט'] },
      { sku: '20202', name: 'בלוק איטונג 10', unit: 'יחידה', keywords: ['בלוק איטונג'] },
      { sku: '60060', name: 'משטח סבן פקדון', unit: 'משטח', keywords: ['משטח סבן', '60060'] },
      { sku: '60002', name: 'פיקדון בלה', unit: 'בלה', keywords: ['פיקדון בלה', '60002'] },
    ]);

    // Fix #1: Two consecutive messages from two different senders in same group do NOT share customerNo or phone
    const s1 = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.sender1',
        chatId: customerOrdersGroupId,
        senderPhone: '0501112233',
        senderName: 'אלפא',
        body: '5 שקים מלט אפור\nכתובת: ז׳בוטינסקי 1 תל אביב',
      }),
    }, TEST_SECRET);
    const s2 = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.sender2',
        chatId: customerOrdersGroupId,
        senderPhone: '0504445566',
        senderName: 'בטא',
        body: '6 שקים מלט אפור\nכתובת: ויצמן 5 הוד השרון',
      }),
    }, TEST_SECRET);
    const sm1 = s1.body.monitor as Record<string, unknown>;
    const sm2 = s2.body.monitor as Record<string, unknown>;
    assert.equal(sm1.customerNo, '71001');
    assert.equal(sm2.customerNo, '71002');
    assert.notEqual(sm1.customerNo, sm2.customerNo, 'Different senders must never share customerNo');
    assert.equal(sm1.matchSource, 'sender');
    assert.equal(sm2.matchSource, 'sender');
    assert.equal(sm1.customerMatchStatus, 'matched');
    assert.equal(sm2.customerMatchStatus, 'matched');

    // Fix #2: Internal dispatch group message without explicit customer -> unmatched + MANUAL_REVIEW, no inherited customer
    const internalGroupId = '972505227724-1495359481@g.us'; // סידור+רכש ₪₪₪
    const intRes = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.internal.01',
        chatId: internalGroupId,
        groupName: 'סידור+רכש ₪₪₪',
        senderPhone: '0501112233',
        body: 'הצבה ליום ג\nיטופל',
      }),
    }, TEST_SECRET);
    const intRec = (intRes.body.monitor || intRes.body.inquiry) as Record<string, unknown>;
    assert.ok(intRec, 'Internal message must be recorded');
    assert.equal(intRec.customerMatchStatus, 'unmatched');
    assert.equal(intRec.intakeStatus, 'MANUAL_REVIEW');
    assert.equal(intRec.isInternalRecord, true);
    assert.equal(intRec.customerNo || '', '', 'Internal group message must not inherit sender/previous customerNo');

    // Fix #3: Multiple possible customers -> ambiguous, no arbitrary choice
    const ambRes = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.ambiguous.01',
        chatId: customerOrdersGroupId,
        senderPhone: '0540000099',
        body: 'עבור אביגיל כהן 3 שקים מלט אפור\nכתובת: הרצל 5',
      }),
    }, TEST_SECRET);
    const ambMon = ambRes.body.monitor as Record<string, unknown>;
    assert.equal(ambMon.customerMatchStatus, 'ambiguous');
    assert.equal(ambMon.customerNo || '', '');
    assert.equal(ambMon.intakeStatus, 'MANUAL_REVIEW');
    assert.ok(Array.isArray(ambMon.candidateCustomers) && ambMon.candidateCustomers.length >= 2);

    // Fix #4: Match via text AND via quotedText
    const textMatchRes = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.textmatch.01',
        chatId: internalGroupId,
        senderName: 'נתנאל',
        body: 'לקוח קומקס 71001\n4 שקים מלט אפור\nכתובת: ז׳בוטינסקי 1',
      }),
    }, TEST_SECRET);
    const textMon = textMatchRes.body.monitor as Record<string, unknown>;
    assert.equal(textMon.customerMatchStatus, 'matched');
    assert.equal(textMon.customerNo, '71001');
    assert.equal(textMon.matchSource, 'text');

    const quotedMatchRes = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.quotedmatch.01',
        chatId: internalGroupId,
        senderName: 'נתנאל',
        quotedText: 'הזמנה עבור 0504445566 בטא תשתיות',
        body: '3 שקים מלט אפור\nכתובת: ויצמן 5 הוד השרון',
      }),
    }, TEST_SECRET);
    const quotedMon = quotedMatchRes.body.monitor as Record<string, unknown>;
    assert.equal(quotedMon.customerMatchStatus, 'matched');
    assert.equal(quotedMon.customerNo, '71002');
    assert.equal(quotedMon.matchSource, 'quoted');

    // Fix #5 & #6: Inquiry with no items cannot reach approved_for_comax (approve returns 409)
    const inqOnlyMon = await booted.engine.monitors.upsertMonitor({
      customerPhone: '972501112233',
      chatId: customerOrdersGroupId,
      customerName: 'אלפא בניה בעמ',
      customerNo: '71001',
      customerMatchStatus: 'matched',
      matchSource: 'sender',
      sourceGroupId: customerOrdersGroupId,
      sourceChannel: 'whatsapp_group',
      kind: 'inquiry',
      intakeType: 'inquiry',
      intakeStatus: 'MANUAL_REVIEW',
      rawRequestText: 'מתי מגיעה ההובלה מחר?',
      address: 'ז׳בוטינסקי 1 תל אביב',
      depositsSummary: '',
      unloadingType: '',
      requestedTime: '',
      normalizedLines: [],
      unrecognizedItems: [],
      status: 'pending_rami_approval',
    });
    const approveInq = await jsonReq(baseUrl, `/api/order-monitors/${inqOnlyMon.id}/approve`, { method: 'POST', body: '{}' }, TEST_SECRET);
    assert.equal(approveInq.status, 409, 'Inquiry with no items must be blocked from approved_for_comax with 409');
    assert.equal(approveInq.body.error, 'comax_gate_blocked');

    // Fix #7: Missing site address blocks approved_for_comax with explicit Hebrew reason
    const noAddrRes = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.noaddr.01',
        chatId: customerOrdersGroupId,
        senderPhone: '0501112233',
        body: '4 שקים מלט אפור',
      }),
    }, TEST_SECRET);
    const noAddrMon = noAddrRes.body.monitor as Record<string, unknown>;
    assert.equal(noAddrMon.intakeStatus, 'MANUAL_REVIEW');
    assert.ok((noAddrMon.missingFields as string[]).includes('כתובת אתר חסרה'));
    const approveNoAddr = await jsonReq(baseUrl, `/api/order-monitors/${noAddrMon.id}/approve`, { method: 'POST', body: '{}' }, TEST_SECRET);
    assert.equal(approveNoAddr.status, 409);

    // Fix #8: Operational text ('יטופל', 'הצבה ליום ג') routed to operationalNotes, NOT unrecognizedItems
    const opNorm = booted.engine.normalizer.normalize({ text: '5 שקים מלט אפור\nיטופל\nהצבה ליום ג' });
    assert.ok(opNorm.operationalNotes?.some((n) => /יטופל/.test(n)));
    assert.ok(opNorm.operationalNotes?.some((n) => /הצבה ליום ג/.test(n)));
    assert.ok(!opNorm.unrecognizedItems.some((u) => /יטופל|הצבה ליום ג/.test(u)));

    // Fix #9: Deposit-only message -> isDepositOnly=true, NOT order, MANUAL_REVIEW
    const depOnlyNorm = booted.engine.normalizer.normalize({ text: '1 משטח סבן 60060' });
    assert.equal(depOnlyNorm.isDepositOnly, true);
    assert.equal(depOnlyNorm.kind, 'inquiry');
    assert.equal(depOnlyNorm.hasManualReview, true);

    // Fix #10: Near-duplicate / superset update detection
    const baseSup = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.sup.01',
        chatId: customerOrdersGroupId,
        senderPhone: '0501112233',
        body: '10 שקים מלט אפור\nכתובת: הרצל 1',
      }),
    }, TEST_SECRET);
    const updSup = await jsonReq(baseUrl, '/api/group-intake/ingest', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: 'wa.fix.sup.02',
        chatId: customerOrdersGroupId,
        senderPhone: '0501112233',
        body: '10 שקים מלט אפור\n2 קופסאות מסמר 6\nכתובת: הרצל 1',
      }),
    }, TEST_SECRET);
    const baseSupMon = baseSup.body.monitor as Record<string, unknown>;
    const updSupMon = updSup.body.monitor as Record<string, unknown>;
    assert.equal(updSupMon.possibleDuplicateOf, baseSupMon.id);
    assert.equal(updSupMon.possibleUpdateOf, baseSupMon.id);
    assert.equal(updSupMon.intakeStatus, 'MANUAL_REVIEW');

    // Fix #11: Split suspect across consecutive records with ascending quantities on same SKU
    for (let q = 1; q <= 3; q++) {
      await jsonReq(baseUrl, '/api/group-intake/ingest', {
        method: 'POST',
        body: JSON.stringify({
          waMessageId: `wa.fix.split.${q}`,
          chatId: customerOrdersGroupId,
          senderPhone: q % 2 === 0 ? '0501112233' : '0504445566',
          body: `${q} יחידות בלוק איטונג 10\nכתובת: אתר ${q}`,
        }),
      }, TEST_SECRET);
    }
    const splitRec3 = booted.engine.monitors.findMonitorByWaMessageId('wa.fix.split.3');
    assert.equal(splitRec3?.splitSuspect, true);
    assert.equal(splitRec3?.intakeStatus, 'MANUAL_REVIEW');

    // Fix #12: Duplicate SKU lines within same message + suspicious unit mismatch -> MANUAL_REVIEW
    const dupSkuNorm = booted.engine.normalizer.normalize({ text: '2 שקים מלט אפור\n5 שקים מלט אפור' });
    assert.equal(dupSkuNorm.duplicateSkuLines, true);
    assert.equal(dupSkuNorm.hasManualReview, true);

    const badUnitNorm = booted.engine.normalizer.normalize({ text: '3 קרטון בלוק איטונג 10' });
    assert.equal(badUnitNorm.suspiciousUnitLines, true);
    assert.equal(badUnitNorm.hasManualReview, true);

    // Fix #15: Seed 24 legacy backfill monitors lacking customerMatchStatus & wrongly approved_for_comax -> quarantine non-destructively
    const legacyIds: string[] = [];
    for (let i = 1; i <= 24; i++) {
      const m = await booted.engine.monitors.upsertMonitor({
        customerPhone: '972501112233',
        chatId: customerOrdersGroupId,
        customerName: `לקוח ישן ${i}`,
        customerNo: '71001',
        sourceGroupId: customerOrdersGroupId,
        sourceChannel: 'whatsapp_group',
        kind: 'order',
        rawRequestText: `הזמנת בקפיל ישנה ${i}`,
        address: '',
        depositsSummary: '',
        unloadingType: '',
        requestedTime: '',
        status: i <= 15 ? 'approved_for_comax' : 'pending_rami_approval',
        normalizedLines: [],
        unrecognizedItems: [],
      });
      // Strip customerMatchStatus to simulate pre-fix backfill records
      (m as unknown as Record<string, unknown>).customerMatchStatus = undefined;
      legacyIds.push(m.id);
    }
    const qRes = await jsonReq(baseUrl, '/api/group-intake/quarantine-legacy', { method: 'POST', body: '{}' }, TEST_SECRET);
    assert.equal(qRes.status, 200);
    assert.ok(Number(qRes.body.quarantined) >= 24, 'All 24 legacy backfill records must be quarantined');
    for (const id of legacyIds) {
      const rec = booted.engine.monitors.getMonitor(id);
      assert.ok(rec, 'Legacy backfill records must never be deleted');
      assert.notEqual(rec?.status, 'approved_for_comax', 'No legacy record may stay approved_for_comax');
      assert.equal(rec?.intakeStatus, 'MANUAL_REVIEW');
      assert.ok(String(rec?.approvalReason || '').includes('שיוך לקוח לא מאומת'));
    }

    // Check every monitor has non-empty customerMatchStatus and bridge exposes required fix metadata
    const finalBridge = await jsonReq(baseUrl, '/bridge/v1/order-monitors', {}, TEST_BRIDGE_TOKEN);
    const finalList = finalBridge.body.orderMonitors as Array<Record<string, unknown>>;
    assert.equal(finalBridge.body.personalDataFiltered, true);
    for (const bm of finalList) {
      assert.ok(bm.customerMatchStatus, 'Every bridge monitor must expose non-empty customerMatchStatus');
      assert.ok('matchSource' in bm);
      assert.ok(Array.isArray(bm.missingFields));
      assert.ok('possibleDuplicateOf' in bm);
    }
  } finally {
    await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
