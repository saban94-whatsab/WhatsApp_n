import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import { extractHebrewAddressFromText } from '../src/core/address-extractor.ts';

const CUSTOMER_GROUP_ID = '120363390702096083@g.us'; // הזמנות לקוחות בלבד ח.סבן

async function jsonPost(baseUrl: string, route: string, body: unknown, token: string) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

function extractStandaloneFn(source: string, marker: string, endMarker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `Standalone missing marker: ${marker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `Standalone missing endMarker after ${marker}: ${endMarker}`);
  return source.slice(start, end);
}

export async function runTrainingDynamicsTests(): Promise<void> {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-training-dynamics-test-'));
  const serverSecret = 'S'.repeat(40);
  const readToken = 'M'.repeat(40);
  const writeToken = 'W'.repeat(40);

  const config = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    isProd: false,
    dataDir: tempDataDir,
    serverSecret,
    bridgeReadOnlyToken: readToken,
    controlWriteToken: writeToken,
    allowUnauthLoopbackDev: false,
    allowedOrigins: ['http://localhost:3000'],
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
    ownerPhone: '972508861080',
    ownerLid: '140901368230048',
    orderReminderDelayMinutes: 30,
    groupAggregationWindowSeconds: 90,
    neutralAckOnNewContact: false,
  });

  const booted = await bootstrapServer(config);
  const server = await booted.start();
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // === Check 1: New private sender -> awaiting_owner_dictation gate ===
    const newPhone = '972547778899';
    const firstNewMsg = await jsonPost(
      baseUrl,
      '/api/chat',
      { phone: newPhone, senderName: 'גטראק', text: 'שלום, אפשר הצעת מחיר לצינור 110?' },
      serverSecret,
    );
    assert.equal(firstNewMsg.status, 200);
    assert.equal(firstNewMsg.body.reply, '', 'Check 1: default must NOT send autonomous reply to new private sender');
    assert.equal(firstNewMsg.body.reason, 'awaiting_owner_dictation');

    const contactAfterGate = booted.engine.contacts.find(newPhone);
    assert.equal(contactAfterGate?.identity.awaitingOwnerDictation, true);
    assert.equal(contactAfterGate?.identity.ownerDictationStatus, 'awaiting_owner_dictation');

    const newContactCards = booted.engine.monitors
      .listInquiries(true)
      .filter((i) => i.phoneKey === newPhone && i.reason === 'awaiting_owner_dictation');
    assert.equal(newContactCards.length, 1, 'Check 1: exactly 1 contact card created for Rami');
    assert.ok(!newContactCards[0].alertCard?.includes(newPhone), 'Check 1: alertCard must NOT leak full phone');
    assert.ok(newContactCards[0].alertCard?.includes('8899'), 'Check 1: alertCard must include masked last 4 digits');

    // Second message while still awaiting dictation -> still no autonomous reply, no duplicate card
    const secondNewMsg = await jsonPost(
      baseUrl,
      '/api/chat',
      { phone: newPhone, senderName: 'גטראק', text: 'יש עדכון?' },
      serverSecret,
    );
    assert.equal(secondNewMsg.body.reply, '');
    assert.equal(secondNewMsg.body.reason, 'awaiting_owner_dictation');
    const cardsAfterSecond = booted.engine.monitors
      .listInquiries(true)
      .filter((i) => i.phoneKey === newPhone && i.reason === 'awaiting_owner_dictation');
    assert.equal(cardsAfterSecond.length, 1, 'Check 1: no duplicate contact card');

    // Owner dictates allow_normal via API -> normal replies flow
    const dictRes = await jsonPost(
      baseUrl,
      `/api/contacts/${newPhone}/dictation`,
      { action: 'allow_normal', dictationText: 'לקוח מוכר מעבודות עפר, לענות מקצועי', displayName: 'גטראק עבודות עפר', role: 'customer' },
      serverSecret,
    );
    assert.equal(dictRes.status, 200);
    assert.equal(dictRes.body.status, 'allow_normal');

    const afterDictMsg = await jsonPost(
      baseUrl,
      '/api/chat',
      { phone: newPhone, senderName: 'גטראק', text: 'שלום, צריך עזרה עם הזמנה' },
      serverSecret,
    );
    assert.equal(afterDictMsg.status, 200);
    assert.notEqual(afterDictMsg.body.reason, 'awaiting_owner_dictation', 'Check 1: normal flow unlocked after dictation');
    assert.ok(String(afterDictMsg.body.reply || '').length > 0, 'Check 1: reply flows after allow_normal');

    // Test do_not_reply suppression
    const dnrPhone = '972546665544';
    await jsonPost(
      baseUrl,
      `/api/contacts/${dnrPhone}/dictation`,
      { action: 'do_not_reply', dictationText: 'ספאם - לא לענות' },
      serverSecret,
    );
    const dnrMsg = await jsonPost(
      baseUrl,
      '/api/chat',
      { phone: dnrPhone, text: 'פרסומת' },
      serverSecret,
    );
    assert.equal(dnrMsg.body.reply, '');
    assert.equal(dnrMsg.body.reason, 'owner_dictated_do_not_reply');

    // === Check 1b: Optional single neutral ack when NEUTRAL_ACK_ON_NEW_CONTACT=true ===
    const tempAckDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-neutral-ack-test-'));
    const ackBooted = await bootstrapServer({
      ...config,
      dataDir: tempAckDir,
      neutralAckOnNewContact: true,
    });
    const ackServer = await ackBooted.start();
    const ackAddr = ackServer.address();
    assert.ok(ackAddr && typeof ackAddr !== 'string');
    const ackBaseUrl = `http://127.0.0.1:${ackAddr.port}`;
    try {
      const ackPhone = '972543332211';
      const ack1 = await jsonPost(ackBaseUrl, '/api/chat', { phone: ackPhone, text: 'היי פנייה ראשונה' }, serverSecret);
      assert.equal(ack1.body.reply, 'שלום, פנייתך התקבלה ותועבר לראמי לבדיקה.');
      const ack2 = await jsonPost(ackBaseUrl, '/api/chat', { phone: ackPhone, text: 'היי פנייה שנייה' }, serverSecret);
      assert.equal(ack2.body.reply, '', 'Neutral ack must be sent at most once');
    } finally {
      await ackBooted.stop();
      await fs.rm(tempAckDir, { recursive: true, force: true });
    }

    // === Check 2: Adi Renovations (עדי שיפוצים) — 4 messages merge into 1 record ===
    const intake = booted.engine.groupIntake;
    const baseMs = Date.parse('2026-12-22T08:10:00.000Z');
    const adiPhone = '972509998877';

    const alertsBeforeAdi = intake.getInitialAlertCount();
    await intake.enqueueMessage({
      waMessageId: 'wa_adi_1',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: `${adiPhone}@c.us`,
      senderPhone: adiPhone,
      senderName: 'עדי שיפוצים',
      body: '5 שקים מלט אפור\n3 שקים דבק 109',
      timestampMs: baseMs,
    });
    await intake.enqueueMessage({
      waMessageId: 'wa_adi_2',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: `${adiPhone}@c.us`,
      senderPhone: adiPhone,
      senderName: 'עדי שיפוצים',
      body: 'עדי שיפוצים\nהסנדרין 3 פתח תקווה',
      timestampMs: baseMs + 15_000,
    });
    await intake.enqueueMessage({
      waMessageId: 'wa_adi_3',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: `${adiPhone}@c.us`,
      senderPhone: adiPhone,
      senderName: 'עדי שיפוצים',
      body: 'תוסיף 2 בלות טיט',
      timestampMs: baseMs + 35_000,
    });
    await intake.enqueueMessage({
      waMessageId: 'wa_adi_4',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: `${adiPhone}@c.us`,
      senderPhone: adiPhone,
      senderName: 'עדי שיפוצים',
      body: 'בודק',
      timestampMs: baseMs + 50_000,
    });
    await intake.waitForIdle();

    const adiMonitors = booted.engine.monitors.listMonitors(50).filter((m) => m.customerPhone === adiPhone || m.sourceMessageId === 'wa_adi_1');
    assert.equal(adiMonitors.length, 1, 'Check 2: 4 consecutive group messages must merge into exactly 1 monitor');
    const adiMon = adiMonitors[0];
    assert.equal(adiMon.address, 'הסנדרין 3 פתח תקווה', 'Check 2: explicit street+house+city extracted without prefix');
    assert.ok(!adiMon.addressPartial, 'Check 2: complete address must not be marked partial');
    assert.ok(adiMon.normalizedLines.length >= 3, `Check 2: expected 3 product lines, got ${adiMon.normalizedLines.length}`);
    assert.deepEqual(
      [...(adiMon.mergedWaMessageIds || [])].sort(),
      ['wa_adi_1', 'wa_adi_2', 'wa_adi_3', 'wa_adi_4'],
      'Check 2: all 4 part IDs stored in mergedWaMessageIds',
    );
    assert.ok(
      (adiMon.operationalNotes || []).some((n) => n.includes('בודק')),
      'Check 2: "בודק" must be logged in operationalNotes, not unrecognizedItems',
    );
    assert.ok(
      !(adiMon.unrecognizedItems || []).some((u) => u.includes('בודק')),
      'Check 2: "בודק" must not be an unrecognized product',
    );
    const adiTasks = booted.engine.tasks.list().filter((t) => t.linkedMonitorId === adiMon.id);
    assert.equal(adiTasks.length, 1, 'Check 2: merged monitor has exactly 1 task/card');
    assert.equal(intake.getInitialAlertCount() - alertsBeforeAdi, 1, 'Check 2: exactly 1 initial alert for all 4 merged messages');

    // Replay of merged part wa_adi_3 must be skipped as duplicate
    const replayAdi3 = await intake.enqueueMessage({
      waMessageId: 'wa_adi_3',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: `${adiPhone}@c.us`,
      senderPhone: adiPhone,
      senderName: 'עדי שיפוצים',
      body: 'תוסיף 2 בלות טיט',
      timestampMs: baseMs + 55_000,
    });
    assert.equal(replayAdi3.duplicate, true, 'Check 2: replay of merged part ID must be skipped as duplicate');

    // Append message AFTER 90s (10 minutes later) with "תוסיף" still merges into open record
    await intake.enqueueMessage({
      waMessageId: 'wa_adi_5_late_append',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: `${adiPhone}@c.us`,
      senderPhone: adiPhone,
      senderName: 'עדי שיפוצים',
      body: 'תוסיף 10 שקים חול',
      timestampMs: baseMs + 10 * 60_000,
    });
    await intake.waitForIdle();
    const adiAfterLate = booted.engine.monitors.listMonitors(50).filter((m) => m.customerPhone === adiPhone || m.sourceMessageId === 'wa_adi_1');
    assert.equal(adiAfterLate.length, 1, 'Check 2: late "תוסיף" append must still merge into existing open monitor');
    assert.ok((adiAfterLate[0].mergedWaMessageIds || []).includes('wa_adi_5_late_append'));

    // === Check 3: Asaf Bonek partial address & explicit complete address ===
    const asafAddr = extractHebrewAddressFromText('רחוב סחלב מודיעין');
    assert.equal(asafAddr.address, 'רחוב סחלב מודיעין');
    assert.equal(asafAddr.partial, true);
    assert.equal(asafAddr.missingHouseNumber, true);
    assert.ok(asafAddr.missingFields.includes('חסר מספר בית'));

    const zahalAddr = extractHebrewAddressFromText('צה"ל 104 קריית אונו');
    assert.equal(zahalAddr.address, 'צה"ל 104 קריית אונו');
    assert.equal(zahalAddr.partial, false);
    assert.equal(zahalAddr.missingHouseNumber, false);

    const asafPhone = '972524443322';
    await intake.enqueueMessage({
      waMessageId: 'wa_asaf_1',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: `${asafPhone}@c.us`,
      senderPhone: asafPhone,
      senderName: 'אסף בונק',
      body: '4 שקים מלט אפור\nרחוב סחלב מודיעין',
      timestampMs: baseMs + 20 * 60_000,
    });
    await intake.waitForIdle();
    const asafMon = booted.engine.monitors.listMonitors(50).find((m) => m.sourceMessageId === 'wa_asaf_1');
    assert.ok(asafMon, 'Check 3: Asaf monitor created');
    assert.equal(asafMon.address, 'רחוב סחלב מודיעין');
    assert.equal(asafMon.addressPartial, true);
    assert.equal(asafMon.addressMissingHouseNumber, true);
    assert.ok((asafMon.missingFields || []).includes('חסר מספר בית'), 'Check 3: missingFields must include חסר מספר בית');

    // === Check 4: Miron regression ===
    await intake.enqueueMessage({
      waMessageId: 'wa_miron_reg',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972521112233@c.us',
      senderPhone: '972521112233',
      senderName: 'מירון',
      body: '13: בוקר טוב, צריך קרטון קרה קולור 130\nNew client at id: 13',
      timestampMs: baseMs + 25 * 60_000,
    });
    await intake.waitForIdle();
    const mironMon = booted.engine.monitors.listMonitors(50).find((m) => m.sourceMessageId === 'wa_miron_reg');
    assert.ok(mironMon);
    assert.ok(!/sikalatex|15761/i.test(JSON.stringify(mironMon)), 'Check 4: no SikaLatex / 15761');
    for (const l of mironMon.normalizedLines) {
      assert.notEqual(l.qty, 13);
    }

    // === Check 5: Reminder regression (0 immediate, 1 after 30 min, once only) ===
    const dueNow = await intake.evaluateDueOrderReminders(baseMs + 29 * 60_000);
    assert.equal(dueNow.length, 0, 'Check 5: no reminder before 30 min delay');
    const dueAt30 = await intake.evaluateDueOrderReminders(baseMs + 31 * 60_000);
    assert.ok(dueAt30.length >= 1, 'Check 5: unified reminder fires after 30 min');
    const dueAgain = await intake.evaluateDueOrderReminders(baseMs + 35 * 60_000);
    assert.equal(dueAgain.length, 0, 'Check 5: reminder fires only once');

    // === Check 6: Sender role & family regression ===
    const monitorsBeforeRami = booted.engine.monitors.listMonitors(50).length;
    await intake.enqueueMessage({
      waMessageId: 'wa_rami_silent_reg',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972508861080@c.us',
      senderPhone: '972508861080',
      senderName: 'ראמי מסארווה',
      body: 'מבררים מול המחסן',
      timestampMs: baseMs + 40 * 60_000,
    });
    await intake.waitForIdle();
    assert.equal(booted.engine.monitors.listMonitors(50).length, monitorsBeforeRami, 'Check 6: Rami message creates no card');

    const familyRes = await jsonPost(
      baseUrl,
      '/api/chat',
      { phone: '972507778899', text: 'מה שלומך מאמי?' },
      serverSecret,
    );
    // Register family role first if not pre-seeded, then verify no business menu
    await jsonPost(baseUrl, '/api/contacts/972507778899', { displayName: 'אחות', role: 'family' }, serverSecret);
    const famAfter = await jsonPost(baseUrl, '/api/chat', { phone: '972507778899', text: 'היי מה קורה?' }, serverSecret);
    assert.ok(!/הזמנת חומרי בניין|בחר מספר מהתפריט|1\.\s*הזמנה/i.test(String(famAfter.body.reply || '')), 'Check 6: family gets no business menu');
    assert.ok(familyRes.status === 200);

    // === Check 7: Bridge & health security regression ===
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const wrongTok = await fetch(`${baseUrl}/bridge/v1/health`, {
      headers: { Authorization: `Bearer ${'X'.repeat(40)}` },
    });
    assert.equal(wrongTok.status, 401);
    const postBridge = await fetch(`${baseUrl}/bridge/v1/health`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken}` },
    });
    assert.equal(postBridge.status, 405);
    assert.equal(
      intake.getExceptions().filter((e) => e.kind === 'monitor_creation_failed').length,
      0,
      'Check 7: zero monitor_creation_failed exceptions',
    );

    // === Check 8: Standalone VM parity check directly on noa_server_v2_secure_bridge.mjs ===
    const standalonePath = path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs');
    const standaloneSrc = await fs.readFile(standalonePath, 'utf8');

    const addrSnippet = extractStandaloneFn(standaloneSrc, 'const KNOWN_ISRAELI_CITIES_SERVER =', 'function extractOrderMetadataServer');
    const opSnippet = extractStandaloneFn(standaloneSrc, 'function isOperationalLineServer(', 'function isSuspiciousUnitMismatchServer');
    const aggSnippet = extractStandaloneFn(standaloneSrc, 'const GROUP_APPEND_PREFIX_RE_SERVER =', 'function recordOwnerDictationServer');

    const sandbox: Record<string, unknown> = {
      process: { env: {} },
      LIVE_CONFIG: { routingConfig: { groupAggregationWindowSeconds: 90, neutralAckOnNewContact: false } },
      orderMonitorsStore: [
        {
          id: 'ord_test_1',
          sourceGroupId: CUSTOMER_GROUP_ID,
          phoneKey: adiPhone,
          canonicalKey: adiPhone,
          status: 'pending_rami_approval',
          intakeType: 'order',
          isInternalRecord: false,
          createdAtMs: 1_000_000,
          updatedAtMs: 1_000_000,
          lastAggregatedAtMs: 1_000_000,
        },
      ],
    };
    const hygieneSnippet = extractStandaloneFn(
      standaloneSrc,
      'const PRIVATE_NON_BUSINESS_ROLE_SET_SERVER',
      'function getConfiguredSenderIdentitiesServer()',
    );
    vm.createContext(sandbox);
    vm.runInContext(`${hygieneSnippet}\n${addrSnippet}\n${opSnippet}\n${aggSnippet}`, sandbox);

    const vmExtract = sandbox.extractHebrewAddressFromTextServer as (t: string) => { address: string; partial: boolean; missingFields: string[] };
    const vmOp = sandbox.isOperationalLineServer as (t: string) => boolean;
    const vmAppend = sandbox.isAppendContinuationMessageServer as (t: string) => boolean;
    const vmFindAgg = sandbox.findOpenAggregatableMonitorServer as (o: Record<string, unknown>) => { id: string } | null;

    assert.equal(vmExtract('הסנדרין 3 פתח תקווה').address, 'הסנדרין 3 פתח תקווה');
    assert.equal(vmExtract('הסנדרין 3 פתח תקווה').partial, false);
    const vmAsaf = vmExtract('רחוב סחלב מודיעין');
    assert.equal(vmAsaf.address, 'רחוב סחלב מודיעין');
    assert.equal(vmAsaf.partial, true);
    assert.ok(vmAsaf.missingFields.includes('חסר מספר בית'));
    assert.equal(vmExtract('צה"ל 104 קריית אונו').address, 'צה"ל 104 קריית אונו');
    assert.equal(vmOp('בודק'), true);
    assert.equal(vmOp('5 שקים מלט'), false);
    assert.equal(vmAppend('תוסיף 2 בלות טיט'), true);
    assert.equal(vmAppend('5 שקים מלט'), false);
    assert.equal(vmFindAgg({ groupId: CUSTOMER_GROUP_ID, senderKey: adiPhone, msgTsMs: 1_040_000, text: 'עוד שורה' })?.id, 'ord_test_1');
    assert.equal(vmFindAgg({ groupId: CUSTOMER_GROUP_ID, senderKey: adiPhone, msgTsMs: 1_200_000, text: 'עוד שורה' })?.id, 'ord_test_1'); // 'עוד' append beyond 90s
    assert.equal(vmFindAgg({ groupId: CUSTOMER_GROUP_ID, senderKey: adiPhone, msgTsMs: 1_200_000, text: 'הודעה חדשה לגמרי' }), null); // beyond 90s, not append

    assert.ok(standaloneSrc.includes('function recordOwnerDictationServer('), 'Standalone has recordOwnerDictationServer');
    assert.ok(standaloneSrc.includes('async function checkNewContactDictationGateServer('), 'Standalone has checkNewContactDictationGateServer');
    assert.ok(standaloneSrc.includes("app.post('/api/contacts/:key/dictation'"), 'Standalone has POST /api/contacts/:key/dictation route');
    assert.ok(standaloneSrc.includes('mergedWaMessageIds'), 'Standalone tracks mergedWaMessageIds');

    console.log('TRAINING_DYNAMICS_TESTS_PASSED');
  } finally {
    await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
