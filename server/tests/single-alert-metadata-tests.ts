import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import { isMetadataLine, isMetadataOnlyMessage, stripLeadingSerialPrefix } from '../src/integrations/order-normalizer.ts';

const CUSTOMER_GROUP_ID = '120363390702096083@g.us'; // הזמנות לקוחות בלבד ח.סבן

export async function runSingleAlertMetadataTests(): Promise<void> {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-single-alert-test-'));
  const readToken = 'M'.repeat(40);
  const writeToken = 'W'.repeat(40);
  const delayMin = 30;

  const config = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    isProd: false,
    dataDir: tempDataDir,
    serverSecret: 'S'.repeat(40),
    bridgeReadOnlyToken: readToken,
    controlWriteToken: writeToken,
    allowUnauthLoopbackDev: false,
    allowedOrigins: ['http://localhost:3000'],
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
    ownerPhone: '972508861080',
    ownerLid: '140901368230048',
    orderReminderDelayMinutes: delayMin,
  });

  const booted = await bootstrapServer(config);
  const server = await booted.start();
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const intake = booted.engine.groupIntake;
    const baseMs = Date.parse('2026-12-22T07:51:00.000Z'); // 09:51 IST

    // --- Check 1: Exact Miron message ("13: בוקר טוב, צריך קרטון קרה קולור 130" + metadata) ---
    // Expect: 1 record, 1 card, NO SikaLatex, NO qty 13
    const mironText = [
      '13: בוקר טוב, צריך קרטון קרה קולור 130',
      'New client at id: 13',
      '👤 מירון',
      '📱 972521112233',
    ].join('\n');

    assert.equal(isMetadataLine('New client at id: 13'), true);
    assert.equal(isMetadataLine('client id: 42'), true);
    assert.equal(isMetadataLine('contact id: 9'), true);
    assert.equal(isMetadataLine('lid_140901368230048'), true);
    assert.equal(isMetadataLine('13:'), true);
    assert.equal(stripLeadingSerialPrefix('13: בוקר טוב, צריך קרטון קרה קולור 130'), 'בוקר טוב, צריך קרטון קרה קולור 130');
    assert.equal(isMetadataOnlyMessage('New client at id: 13'), true);
    assert.equal(isMetadataOnlyMessage(mironText, 'מירון'), false);

    const resMiron = await intake.enqueueMessage({
      waMessageId: 'wa_miron_0951',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972521112233@c.us',
      senderPhone: '972521112233',
      senderName: 'מירון',
      body: mironText,
      timestampMs: baseMs,
    });
    assert.equal(resMiron.accepted, true);
    await intake.waitForIdle();

    const mironMonitors = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_miron_0951');
    const mironInquiries = booted.engine.monitors.listInquiries(false).filter((i) => i.waMessageId === 'wa_miron_0951');
    const mironTasks = booted.engine.tasks.list().filter((t) => t.waMessageId === 'wa_miron_0951');

    assert.equal(mironMonitors.length + mironInquiries.length, 1, 'Check 1: exactly 1 record (monitor or inquiry)');
    assert.equal(mironTasks.length, 1, 'Check 1: exactly 1 task/card');
    const serializedMiron = JSON.stringify({ mironMonitors, mironInquiries, mironTasks });
    assert.ok(!/sikalatex|15761/i.test(serializedMiron), 'Check 1: must NOT fabricate SikaLatex / SKU 15761');
    for (const m of mironMonitors) {
      for (const l of m.normalizedLines) {
        assert.notEqual(l.qty, 13, 'Check 1: metadata id: 13 must NEVER become qty 13');
        assert.notEqual(l.quantity, 13, 'Check 1: metadata id: 13 must NEVER become quantity 13');
      }
      assert.ok(
        !m.unrecognizedItems.some((u) => /new client at id/i.test(u)),
        'Check 1: metadata line must NOT appear in unrecognizedItems',
      );
    }

    // --- Check 2: Metadata-only message creates NO record, NO card, NO alert ---
    const monitorsBeforeMeta = booted.engine.monitors.listMonitors(50).length;
    const inquiriesBeforeMeta = booted.engine.monitors.listInquiries(false).length;
    const tasksBeforeMeta = booted.engine.tasks.list().length;
    const alertsBeforeMeta = intake.getInitialAlertCount();

    const resMetaOnly = await intake.enqueueMessage({
      waMessageId: 'wa_meta_only_13',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972521112233@c.us',
      senderPhone: '972521112233',
      senderName: 'מירון',
      body: 'New client at id: 13',
      timestampMs: baseMs + 1000,
    });
    assert.equal(resMetaOnly.skipped, true);
    assert.equal(resMetaOnly.skipReason, 'metadata_only_message');
    await intake.waitForIdle();

    assert.equal(booted.engine.monitors.listMonitors(50).length, monitorsBeforeMeta, 'Check 2: no monitor created');
    assert.equal(booted.engine.monitors.listInquiries(false).length, inquiriesBeforeMeta, 'Check 2: no inquiry created');
    assert.equal(booted.engine.tasks.list().length, tasksBeforeMeta, 'Check 2: no task created');
    assert.equal(intake.getInitialAlertCount(), alertsBeforeMeta, 'Check 2: no alert emitted');

    // --- Check 3: Replay of same waMessageId creates NO second record and NO second alert ---
    const alertsAfterMiron = intake.getInitialAlertCount();
    const resReplay = await intake.enqueueMessage({
      waMessageId: 'wa_miron_0951',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972521112233@c.us',
      senderPhone: '972521112233',
      senderName: 'מירון',
      body: mironText,
      timestampMs: baseMs + 2000,
    });
    assert.equal(resReplay.duplicate, true);
    await intake.waitForIdle();

    assert.equal(
      booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_miron_0951').length +
        booted.engine.monitors.listInquiries(false).filter((i) => i.waMessageId === 'wa_miron_0951').length,
      1,
      'Check 3: replay must NOT create second record',
    );
    assert.equal(intake.getInitialAlertCount(), alertsAfterMiron, 'Check 3: replay must NOT send second alert');

    // --- Check 4: No immediate reminder; exactly 1 unified reminder after delayMin (30m), once only ---
    const mironTask = mironTasks[0];
    assert.ok(mironTask.reminderAfterAt, 'Check 4: reminderAfterAt must be set');
    const dueMs = Date.parse(mironTask.reminderAfterAt!);
    assert.equal(dueMs, baseMs + delayMin * 60_000, 'Check 4: reminder must be scheduled +30 minutes');

    const immediateReminders = await intake.evaluateDueOrderReminders(baseMs + 60_000); // +1 min
    assert.equal(immediateReminders.length, 0, 'Check 4: NO immediate reminder allowed');

    const beforeDelayReminders = await intake.evaluateDueOrderReminders(baseMs + (delayMin - 1) * 60_000); // +29 min
    assert.equal(beforeDelayReminders.length, 0, 'Check 4: NO reminder before delay expires');

    const dueReminders = await intake.evaluateDueOrderReminders(baseMs + delayMin * 60_000 + 1000); // +30m01s
    assert.equal(dueReminders.length, 1, 'Check 4: EXACTLY 1 unified reminder after delay');
    assert.equal(dueReminders[0].waMessageId, 'wa_miron_0951');
    assert.ok(dueReminders[0].text.startsWith('⏰'));

    const secondPassReminders = await intake.evaluateDueOrderReminders(baseMs + (delayMin + 15) * 60_000); // +45m
    assert.equal(secondPassReminders.length, 0, 'Check 4: reminder must fire AT MOST ONCE per inquiry/monitor');

    // --- Check 5: Normal customer message with 2 products creates 1 record with 2 lines and 1 card ---
    const resTwoItems = await intake.enqueueMessage({
      waMessageId: 'wa_two_items_01',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972529998877@c.us',
      senderPhone: '972529998877',
      senderName: 'דני קבלן',
      body: '10 שקים מלט אפור\n5 שקים טיט\nכתובת: הרצל 5 הוד השרון',
      timestampMs: baseMs + 5000,
    });
    assert.equal(resTwoItems.accepted, true);
    await intake.waitForIdle();

    const twoMonitors = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_two_items_01');
    const twoTasks = booted.engine.tasks.list().filter((t) => t.waMessageId === 'wa_two_items_01');
    assert.equal(twoMonitors.length, 1, 'Check 5: 1 record for 2-product message');
    assert.ok(twoMonitors[0].normalizedLines.length >= 2, 'Check 5: at least 2 normalized lines');
    assert.equal(twoTasks.length, 1, 'Check 5: 1 card/task for 2-product message');

    // --- Check 6: Regression — Rami owner message creates NO inquiry/card; driver creates delivery_share with no items ---
    const monBeforeRami = booted.engine.monitors.listMonitors(50).length;
    const inqBeforeRami = booted.engine.monitors.listInquiries(false).length;
    const taskBeforeRami = booted.engine.tasks.list().length;
    await intake.enqueueMessage({
      waMessageId: 'wa_rami_reg_01',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972508861080@c.us',
      senderPhone: '972508861080',
      senderName: 'ראמי מסארווה',
      body: 'מבררים מול המחסן',
      timestampMs: baseMs + 6000,
    });
    await intake.waitForIdle();
    assert.equal(booted.engine.monitors.listMonitors(50).length, monBeforeRami, 'Check 6: Rami creates no monitor');
    assert.equal(booted.engine.monitors.listInquiries(false).length, inqBeforeRami, 'Check 6: Rami creates no inquiry');
    assert.equal(booted.engine.tasks.list().length, taskBeforeRami, 'Check 6: Rami creates no task');

    // --- Check 7: Regression — health 200, wrong token 401, POST bridge 405, zero monitor_creation_failed ---
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200, 'Check 7: /health must be 200');

    const badTokenRes = await fetch(`${baseUrl}/bridge/v1/health`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(badTokenRes.status, 401, 'Check 7: wrong token must be 401');

    const postBridgeRes = await fetch(`${baseUrl}/bridge/v1/health`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken}` },
    });
    assert.equal(postBridgeRes.status, 405, 'Check 7: POST to bridge must be 405');

    const failedExceptions = intake.getExceptions(100).filter((e) => e.kind === 'monitor_creation_failed');
    assert.equal(failedExceptions.length, 0, 'Check 7: zero monitor_creation_failed exceptions');

    // --- Check 8 (Standalone bundle VM parity verification of noa_server_v2_secure_bridge.mjs) ---
    const standalonePath = path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs');
    const standaloneSrc = await fs.readFile(standalonePath, 'utf8');

    const extractBlock = (startMarker: string, endMarker: string): string => {
      const start = standaloneSrc.indexOf(startMarker);
      assert.ok(start >= 0, `Standalone missing marker: ${startMarker}`);
      const end = standaloneSrc.indexOf(endMarker, start);
      assert.ok(end > start, `Standalone missing end marker: ${endMarker}`);
      return standaloneSrc.slice(start, end);
    };

    const metaSnippet = extractBlock(
      'const SYSTEM_CLIENT_ID_PATTERN_SERVER =',
      'function formatNormalizedOrderForDisplay',
    );
    const parseQtySnippet = extractBlock(
      'function parseOrderLineSkuQtyUnitServer',
      'function extractDepositsSummaryServer',
    );
    const reminderSnippet = extractBlock(
      'const inFlightMonitorPromisesServer = new Map();',
      'const GROUP_INTAKE_STATE_PATH =',
    );

    const savedTasks: Array<Record<string, unknown>> = [];
    const sentNotifications: string[] = [];
    const sentPushes: Array<Record<string, unknown>> = [];
    const monitorsDisk: Array<Record<string, unknown>> = [];

    const ctx: Record<string, unknown> = {
      process: { env: { ORDER_REMINDER_DELAY_MINUTES: '30' } },
      LIVE_CONFIG: { routingConfig: { reminderDelayMinutes: 30 } },
      KNOWN_HEADER_SENDER_NAMES_SERVER: new Set(['איתן']),
      stripInvisibleDirectionMarksServer: (s: string) => String(s || '').replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ''),
      isStickerOrMediaOnlyServer: () => false,
      isLikelyProductLineServer: (s: string) => /מלט|קרטון|שק/.test(String(s || '')),
      normalizeHebrewAndTextSemantic: (s: string) => String(s || '').trim().toLowerCase(),
      normalizeOrderUnitServer: (u: string) => u,
      noaTasks: savedTasks,
      orderMonitorsStore: monitorsDisk,
      agentState: { allMuted: false },
      saveNoaTasks: () => {},
      saveOrderMonitorsStore: () => {},
      broadcastTaskSSE: () => {},
      notifyRami: async (msg: string) => {
        sentNotifications.push(msg);
      },
      sendOneSignalPushToRami: async (payload: Record<string, unknown>) => {
        sentPushes.push(payload);
      },
      Intl,
      Date,
      Map,
      Set,
      Math,
      Number,
      String,
      Boolean,
      Array,
      RegExp,
    };

    vm.createContext(ctx);
    const hygieneStart = standaloneSrc.indexOf('const PRIVATE_NON_BUSINESS_ROLE_SET_SERVER');
    const hygieneEnd = standaloneSrc.indexOf('function getConfiguredSenderIdentitiesServer()');
    const hygieneSnippet = hygieneStart >= 0 && hygieneEnd > hygieneStart ? standaloneSrc.slice(hygieneStart, hygieneEnd) : '';
    vm.runInContext(`${hygieneSnippet}\n${metaSnippet}\n${parseQtySnippet}\n${reminderSnippet}`, ctx);

    const sIsMeta = ctx.isSenderOrMetadataLine as (l: string, senders?: string[]) => boolean;
    const sIsMetaOnly = ctx.isMetadataOnlyMessageServer as (t: string, senders?: string[]) => boolean;
    const sStrip = ctx.stripLeadingSerialPrefixServer as (l: string) => string;
    const sParseQty = ctx.parseOrderLineSkuQtyUnitServer as (l: string) => { qty: number | null; isMetadata?: boolean; cleanText: string };
    const sSyncTask = ctx.syncOrderMonitorToRamiTask as (m: Record<string, unknown>) => Record<string, unknown>;
    const sEvalRem = ctx.evaluatePendingOrderRemindersServer as (opts: { nowMs: number; delayMinutes?: number }) => Array<Record<string, unknown>>;

    assert.equal(sIsMeta('New client at id: 13'), true, 'Standalone: New client at id: 13 must be metadata');
    assert.equal(sIsMeta('13:'), true, 'Standalone: pure serial prefix must be metadata');
    assert.equal(sIsMetaOnly('New client at id: 13\n👤 מירון\n📱 972521112233', ['מירון']), true, 'Standalone: metadata-only message detected');
    assert.equal(sStrip('13: בוקר טוב, צריך קרטון קרה קולור 130'), 'בוקר טוב, צריך קרטון קרה קולור 130');
    const parsedMeta = sParseQty('New client at id: 13');
    assert.equal(parsedMeta.isMetadata, true, 'Standalone: parseOrderLineSkuQtyUnitServer must reject metadata line');
    assert.equal(parsedMeta.qty, null, 'Standalone: metadata id: 13 must NEVER become qty');
    const parsedMiron = sParseQty('13: בוקר טוב, צריך קרטון קרה קולור 130');
    assert.equal(parsedMiron.qty, null, 'Standalone: leading serial 13 and color code 130 must NOT become qty');

    const fakeMon = {
      id: 'om_miron_1',
      waMessageId: 'wa_standalone_01',
      customerName: 'מירון',
      sourceGroupName: 'הזמנות לקוחות בלבד ח.סבן',
      status: 'needs_approval',
      createdAtMs: baseMs,
      alertCard: '🟠 הזמנה חדשה | מירון | 09:51\nלא זוהה: קרטון קרה קולור 130',
      verifiedItems: [],
      unrecognizedItems: [{ rawText: 'קרטון קרה קולור 130' }],
    };
    monitorsDisk.push(fakeMon);
    const task1 = sSyncTask(fakeMon);
    const task2 = sSyncTask(fakeMon);
    assert.equal(savedTasks.length, 1, 'Standalone: syncOrderMonitorToRamiTask must dedup by waMessageId');
    assert.equal(task1.id, task2.id);
    assert.equal(task1.leadMin, 0, 'Standalone: leadMin must be 0 (no immediate alert)');
    assert.equal(task1.reminderAfterMs, baseMs + 30 * 60_000, 'Standalone: reminderAfterMs must be +30 min');

    assert.equal(sEvalRem({ nowMs: baseMs + 60_000 }).length, 0, 'Standalone: NO immediate reminder');
    assert.equal(sEvalRem({ nowMs: baseMs + 30 * 60_000 + 500 }).length, 1, 'Standalone: EXACTLY 1 reminder after 30 min');
    assert.equal(sentNotifications.length, 1, 'Standalone: notifyRami called exactly once');
    assert.equal(sentPushes.length, 1, 'Standalone: push called exactly once');
    assert.equal(sEvalRem({ nowMs: baseMs + 60 * 60_000 }).length, 0, 'Standalone: reminder NEVER fires twice');

    console.log('SINGLE_ALERT_METADATA_TESTS_PASSED');
  } finally {
    await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
