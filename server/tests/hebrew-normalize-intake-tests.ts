import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import { normalizeHebrewServer } from '../src/core/hebrew-normalize.ts';

const BRIDGE_TOKEN = 'muse-hebrew-fix-bridge-token-2026-abcdef1234';
const CUSTOMER_ORDERS_GROUP_ID = '120363390702096083@g.us';
const CUSTOMER_ORDERS_GROUP_NAME = 'הזמנות לקוחות בלבד ח.סבן';

export async function runHebrewNormalizeIntakeTests(): Promise<void> {
  // 1 & 2. Unit tests for canonical normalizeHebrewServer (modular + standalone parity)
  const messyHebrew =
    '\uFEFF\u200F  ח.\u200E סבן   ״חומרי  בניין״  מק׳ט\u0007 10101  —  10  שקי  מלט  “בדיקה”  maps.google.com  \u200B';
  const expectedNormalized = 'ח. סבן "חומרי בניין" מק\'ט 10101 — 10 שקי מלט "בדיקה" maps.google.com';

  assert.equal(normalizeHebrewServer(messyHebrew), expectedNormalized);
  assert.equal(normalizeHebrewServer(null), '');
  assert.equal(normalizeHebrewServer(undefined), '');
  assert.equal(normalizeHebrewServer(12345 as unknown), '');
  assert.equal(normalizeHebrewServer({} as unknown), '');
  assert.equal(normalizeHebrewServer(''), '');
  assert.equal(normalizeHebrewServer('מלט \uD80010\uDC00 שקים'), 'מלט 10 שקים');

  // Verify standalone noa_server_v2_secure_bridge.mjs defines and runs normalizeHebrewServer identically
  const standaloneCode = await fs.readFile(path.join(process.cwd(), 'noa_server_v2_secure_bridge.mjs'), 'utf8');
  const fnMatch = standaloneCode.match(/function normalizeHebrewServer\(input = ''\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'Standalone file must define normalizeHebrewServer');
  const standaloneNormalize = vm.runInNewContext(`(${fnMatch[0]})`) as (input?: unknown) => string;
  assert.equal(standaloneNormalize(messyHebrew), expectedNormalized);
  assert.equal(standaloneNormalize(null), '');
  assert.equal(standaloneNormalize(undefined), '');
  assert.equal(standaloneNormalize(12345), '');
  assert.equal(standaloneNormalize(''), '');
  assert.equal(standaloneNormalize('מלט \uD80010\uDC00 שקים'), 'מלט 10 שקים');

  // 3, 4, 5. Group intake simulation: normal order, malformed surrogates, injected normalizer error, duplicate
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-hebrew-intake-fix-'));
  let booted: Awaited<ReturnType<typeof bootstrapServer>> | null = null;

  try {
    const cfg = loadServerConfig({
      port: 0,
      host: '127.0.0.1',
      dataDir: tempDataDir,
      bridgeReadOnlyToken: BRIDGE_TOKEN,
      rateLimitMaxRequests: 200,
    });
    booted = await bootstrapServer(cfg);
    const server = await booted.start();
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // Check #3: Valid customer order message creates 1 monitor with sourceGroupName & waMessageId, zero monitor_creation_failed
    const waOrderId = 'wa.hebfix.order.001';
    const orderResult = await booted.engine.groupIntake.enqueueMessage({
      waMessageId: waOrderId,
      chatId: CUSTOMER_ORDERS_GROUP_ID,
      groupName: CUSTOMER_ORDERS_GROUP_NAME,
      senderName: 'קבלן בדיקה',
      senderPhone: '972521234567',
      body: '\u200Fלקוח: קבלן בדיקה\n10 שקי מלט 10101\nכתובת: הרצל 10 רמת גן\u200E',
      timestampMs: Date.now(),
      type: 'chat',
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(orderResult.accepted, true);
    const monitorsAfterOrder = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === waOrderId);
    assert.equal(monitorsAfterOrder.length, 1, 'Expected exactly 1 monitor created for customer order');
    assert.equal(monitorsAfterOrder[0]?.sourceGroupName, CUSTOMER_ORDERS_GROUP_NAME);
    assert.equal(monitorsAfterOrder[0]?.waMessageId, waOrderId);

    const monitorCreationFailures = booted.engine.groupIntake
      .getExceptions(100)
      .filter((e) => e.kind === 'monitor_creation_failed');
    assert.equal(monitorCreationFailures.length, 0, 'Must have zero monitor_creation_failed exceptions');

    // Check #5: Duplicate waMessageId does NOT create a second monitor record
    const dupResult = await booted.engine.groupIntake.enqueueMessage({
      waMessageId: waOrderId,
      chatId: CUSTOMER_ORDERS_GROUP_ID,
      groupName: CUSTOMER_ORDERS_GROUP_NAME,
      senderName: 'קבלן בדיקה',
      senderPhone: '972521234567',
      body: '10 שקי מלט 10101\nכתובת: הרצל 10 רמת גן',
      timestampMs: Date.now(),
      type: 'chat',
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(dupResult.duplicate, true, 'Duplicate waMessageId must be ignored');
    const monitorsAfterDup = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === waOrderId);
    assert.equal(monitorsAfterDup.length, 1, 'Duplicate must NOT create a second monitor');

    // Check #4a: Message with lone surrogates / control chars does NOT crash intake
    const weirdId = 'wa.hebfix.weird.002';
    const weirdText = 'הזמנה \uD800\u0007 5 שקי מלט \uDC00 10101 \u200Fרמת גן';
    const weirdResult = await booted.engine.groupIntake.enqueueMessage({
      waMessageId: weirdId,
      chatId: CUSTOMER_ORDERS_GROUP_ID,
      groupName: CUSTOMER_ORDERS_GROUP_NAME,
      senderName: 'בדיקת סורוגייט',
      senderPhone: '972521234568',
      body: weirdText,
      timestampMs: Date.now(),
      type: 'chat',
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(weirdResult.accepted, true, 'Weird surrogate/control message must still be ingested');

    // Check #4b: Injected normalizer throw falls back to MANUAL_REVIEW with raw text + logged exception (never dropped!)
    const failNormId = 'wa.hebfix.normfail.003';
    const rawFailText = 'הזמנת חירום 20 שקי מלט 10101 לכתובת יפו 5';
    const origNormalize = booted.engine.normalizer.normalize.bind(booted.engine.normalizer);
    booted.engine.normalizer.normalize = () => {
      throw new Error('simulated_normalizer_failure');
    };
    try {
      const failResult = await booted.engine.groupIntake.enqueueMessage({
        waMessageId: failNormId,
        chatId: CUSTOMER_ORDERS_GROUP_ID,
        groupName: CUSTOMER_ORDERS_GROUP_NAME,
        senderName: 'לקוח כשל נרמול',
        senderPhone: '972521234569',
        body: rawFailText,
        timestampMs: Date.now(),
        type: 'chat',
        isTest: true,
      });
      await booted.engine.groupIntake.waitForIdle();
      assert.equal(failResult.accepted, true, 'Normalization failure must NOT drop customer message');
      const fallbackMonitors = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === failNormId);
      assert.equal(fallbackMonitors.length, 0, 'Normalization failure must NOT default to an order monitor');
      const fallbackInquiries = booted.engine.monitors.listInquiries(true).filter((i) => i.waMessageId === failNormId);
      assert.equal(fallbackInquiries.length, 1, 'Expected conservative fallback inquiry record created on normalizer error');
      assert.equal(fallbackInquiries[0]?.intakeType, 'inquiry');
      assert.equal(fallbackInquiries[0]?.intakeStatus, 'MANUAL_REVIEW');
      assert.ok(
        String(fallbackInquiries[0]?.summary || '').includes(rawFailText),
        'Original raw text must be preserved in fallback MANUAL_REVIEW inquiry',
      );
      const normFailureExcs = booted.engine.groupIntake
        .getExceptions(100)
        .filter((e) => e.waMessageId === failNormId && e.kind === 'manual_review');
      assert.ok(normFailureExcs.length >= 1, 'Normalization failure must log a manual_review exception with reason');
      assert.ok(
        normFailureExcs.some((e) => e.reason.includes('simulated_normalizer_failure')),
        'Expected manual_review exception reason to include simulated_normalizer_failure',
      );
    } finally {
      booted.engine.normalizer.normalize = origNormalize;
    }

    // Check #6 (quick sanity regression on bridge health/auth)
    const healthRes = await fetch(`${baseUrl}/bridge/v1/health`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    assert.equal(healthRes.status, 200);
    const badRes = await fetch(`${baseUrl}/bridge/v1/health`, {
      headers: { Authorization: 'Bearer wrong-token-000000000000000000000000000' },
    });
    assert.equal(badRes.status, 401);
    const postRes = await fetch(`${baseUrl}/bridge/v1/health`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    assert.equal(postRes.status, 405);

    console.log('HEBREW_NORMALIZE_INTAKE_TESTS_PASSED');
  } finally {
    if (booted) await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
