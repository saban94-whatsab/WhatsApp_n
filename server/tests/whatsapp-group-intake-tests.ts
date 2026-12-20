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

  // Check #1: exact 8 watched groups
  assert.equal(WATCHED_ORDER_GROUPS_SERVER.length, 8, 'Must contain exactly 8 watched WhatsApp groups');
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
    assert.equal(unknownMon.customerMatchStatus, 'not_found');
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
    assert.equal((mgmtMon?.customerMatchStatus || mgmtInq?.customerMatchStatus), 'management');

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
    assert.equal((bGroupStatus.body.groups as Array<unknown>).length, 8);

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
  } finally {
    await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
