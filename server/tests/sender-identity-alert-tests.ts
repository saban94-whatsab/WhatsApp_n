import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import {
  buildShortAlertCard,
  DEFAULT_SENDER_IDENTITIES,
  resolveSenderIdentity,
  staffMessageContainsCustomerOrder,
} from '../src/core/sender-identity.ts';

const CUSTOMER_GROUP_ID = '120363390702096083@g.us'; // הזמנות לקוחות בלבד ח.סבן
const DELIVERY_GROUP_ID = '120363029681391313@g.us'; // שיתוף /נסיעה🚛צילום 📸תעודה

function assertCardConstraints(card: string, label: string, opts?: { expectMaskedPhone?: boolean }): void {
  const lines = card.split('\n');
  assert.ok(lines.length >= 2 && lines.length <= 3, `${label}: card must be 2-3 lines, got ${lines.length}:\n${card}`);
  assert.ok(!card.includes('@g.us'), `${label}: card must NOT contain @g.us group ID`);
  assert.ok(!card.includes('@lid') && !/lid_\d+/i.test(card), `${label}: card must NOT contain LID`);
  assert.ok(!card.includes('ניתוח סוג פנייה'), `${label}: card must NOT contain 'ניתוח סוג פנייה'`);
  assert.ok(!card.includes('פעולות מהירות'), `${label}: card must NOT contain quick actions`);
  assert.ok(!card.includes('לקוח / חשבון'), `${label}: card must NOT contain 'לקוח / חשבון'`);
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(card), `${label}: card must NOT contain full ISO timestamp`);
  assert.ok(!/\b(?:972|0)5\d[\d\-]{6,9}\b/.test(card), `${label}: card must NOT contain full unmasked phone`);
  assert.ok(/^[🟢🟠🔴]\s/u.test(lines[0]), `${label}: line 1 must start with status icon`);
  assert.ok(/\d{2}:\d{2}$/.test(lines[0]), `${label}: line 1 must end with Israel HH:MM time`);
  if (opts?.expectMaskedPhone) {
    assert.ok(/•••\d{4}/.test(card), `${label}: new_contact card must contain masked phone •••XXXX`);
  }
}

export async function runSenderIdentityAlertTests(): Promise<void> {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-sender-id-test-'));
  const readToken = 'M'.repeat(40);
  const writeToken = 'W'.repeat(40);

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
  });

  const booted = await bootstrapServer(config);
  const server = await booted.start();
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Seed a known customer in registry
    await booted.engine.customerRegistry.importUnifiedCustomers([
      {
        comaxPrimaryNo: '621041',
        customerNameUnified: 'Ben Construction',
        originalNamesAliases: ['Ben', 'בן בניה'],
        phones: ['972526596565'],
        comaxLinkedIds: [],
        siteAddresses: ['צה"ל 104 קריית אונו'],
        depositExempt: false,
        keyContractor: 'Ben',
        preferredSite: 'צה"ל 104 קריית אונו',
      },
    ]);

    // Unit verification: config-driven role resolution
    const ramiByLid = resolveSenderIdentity({
      authorRaw: 'lid_4677221065936548',
      senderName: 'ראמי מסארווה',
      groupId: CUSTOMER_GROUP_ID,
    });
    assert.equal(ramiByLid.role, 'owner');
    assert.equal(ramiByLid.matchedBy, 'lid');
    assert.equal(ramiByLid.isInternal, true);

    const ramiByPhone = resolveSenderIdentity({
      senderPhone: '050-886-1080',
      groupId: CUSTOMER_GROUP_ID,
    });
    assert.equal(ramiByPhone.role, 'owner');
    assert.equal(ramiByPhone.matchedBy, 'phone');

    const harel = resolveSenderIdentity({ senderName: 'הראל אידלסון' });
    assert.equal(harel.role, 'management');
    const vered = resolveSenderIdentity({ senderName: 'ורד אידלסון' });
    assert.equal(vered.role, 'management');

    const driverHikmat = resolveSenderIdentity({ senderName: 'חכמת' });
    assert.equal(driverHikmat.role, 'driver');
    const driverAli = resolveSenderIdentity({ senderName: 'עלי אבו עיאדה', senderPhone: '0509998684' });
    assert.equal(driverAli.role, 'driver');
    assert.equal(driverAli.maskedPhone, '•••8684');

    const staffNetanel = resolveSenderIdentity({ senderName: 'נתנאל' });
    assert.equal(staffNetanel.role, 'staff');
    const staffTamir = resolveSenderIdentity({ senderName: 'תמיר' });
    assert.equal(staffTamir.role, 'staff');
    const staffItzik = resolveSenderIdentity({ senderName: 'איציק' });
    assert.equal(staffItzik.role, 'staff');

    // Acceptance Check #1: Rami message in customer group creates NO inquiry, NO monitor, NO alert card, logged operationally only
    const beforeMonitors1 = booted.engine.monitors.listMonitors(200).length;
    const beforeInquiries1 = booted.engine.monitors.listInquiries(false).length;
    const beforeTasks1 = booted.engine.tasks.list().length;
    const silentLogBefore = booted.engine.groupIntake.getSilentOperationalLog().length;

    const origStdoutWrite = process.stdout.write.bind(process.stdout);
    const stdoutCaptured: string[] = [];
    process.stdout.write = ((chunk: unknown, ...rest: unknown[]) => {
      stdoutCaptured.push(String(chunk));
      return (origStdoutWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stdout.write;

    try {
      await booted.engine.groupIntake.enqueueMessage({
        waMessageId: 'wa_rami_silent_001',
        chatId: CUSTOMER_GROUP_ID,
        groupName: 'הזמנות לקוחות בלבד ח.סבן',
        author: 'lid_4677221065936548',
        senderName: 'ראמי מסארווה',
        body: 'מבררים מול המחסן',
        timestampMs: Date.parse('2026-12-22T05:54:00.000Z'), // 07:54 Asia/Jerusalem
        isTest: true,
      });
      await booted.engine.groupIntake.waitForIdle();
    } finally {
      process.stdout.write = origStdoutWrite;
    }

    assert.equal(booted.engine.monitors.listMonitors(200).length, beforeMonitors1, 'Rami must NOT create monitor');
    assert.equal(booted.engine.monitors.listInquiries(false).length, beforeInquiries1, 'Rami must NOT create inquiry');
    assert.equal(booted.engine.tasks.list().length, beforeTasks1, 'Rami must NOT create approval task/card');
    assert.equal(
      booted.engine.groupIntake.getSilentOperationalLog().length,
      silentLogBefore + 1,
      'Rami message must be recorded in silent operational log',
    );
    assert.ok(
      stdoutCaptured.some((l) => l.includes('group_sender_silent_log') && l.includes('owner')),
      'Expected group_sender_silent_log JSON entry for owner',
    );

    // Acceptance Check #2: Rami message in group with an open customer inquiry marks it "טופל על ידי ראמי בקבוצה" with timestamp (WITHOUT deleting)
    const openCustInq = await booted.engine.monitors.createInquiry({
      phoneKey: '972526596565',
      displayName: 'Ben Construction',
      reason: 'group_inquiry',
      summary: 'מתי מגיעה המשאית?',
      sourceGroupId: CUSTOMER_GROUP_ID,
      sourceGroupName: 'הזמנות לקוחות בלבד ח.סבן',
      sourceChannel: 'whatsapp_group',
      waMessageId: 'wa_cust_open_inq_001',
      senderRole: 'customer',
      intakeType: 'inquiry',
      intakeStatus: 'MANUAL_REVIEW',
      isTest: true,
    });
    assert.equal(openCustInq.status, 'open');

    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_rami_handles_002',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: 'lid_4677221065936548',
      senderName: 'ראמי מסארווה',
      body: 'מבררים מול המחסן, מעדכן בעוד 10 דקות',
      timestampMs: Date.parse('2026-12-22T05:56:00.000Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();

    const updatedInq = booted.engine.monitors.getInquiry(openCustInq.id);
    assert.ok(updatedInq, 'Open customer inquiry must NOT be deleted');
    assert.equal(updatedInq.handledByOwnerNote, 'טופל על ידי ראמי בקבוצה');
    assert.equal(updatedInq.resolutionNote, 'טופל על ידי ראמי בקבוצה');
    assert.ok(Boolean(updatedInq.handledByOwnerAt), 'handledByOwnerAt timestamp must be set');
    assert.equal(updatedInq.status, 'resolved');

    // Management message (Vered) is also silent-logged with no monitor/card
    const monitorsBeforeMgmt = booted.engine.monitors.listMonitors(200).length;
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_vered_mgmt_001',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: 'vered_id',
      senderName: 'ורד אידלסון',
      body: 'בודקת את החשבונית',
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(booted.engine.monitors.listMonitors(200).length, monitorsBeforeMgmt, 'Management must NOT create monitor');

    // Acceptance Check #3: Driver message (ride share / delivery photo) -> delivery_share, zero items, no customer card/monitor
    const monitorsBeforeDriver = booted.engine.monitors.listMonitors(200).length;
    const tasksBeforeDriver = booted.engine.tasks.list().length;
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_driver_ali_001',
      chatId: DELIVERY_GROUP_ID,
      groupName: 'שיתוף /נסיעה🚛צילום 📸תעודה',
      author: '972509998684@c.us',
      senderPhone: '0509998684',
      senderName: 'עלי אבו עיאדה',
      body: 'יצאתי לנסיעה עם תעודה',
      hasMedia: true,
      mediaType: 'image',
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(booted.engine.monitors.listMonitors(200).length, monitorsBeforeDriver, 'Driver must NOT create order monitor');
    assert.equal(booted.engine.tasks.list().length, tasksBeforeDriver, 'Driver must NOT create customer card/task');
    const driverInq = booted.engine.monitors.findInquiryByWaMessageId('wa_driver_ali_001');
    assert.ok(driverInq, 'Driver operational record should be logged as delivery_share');
    assert.equal(driverInq.intakeType, 'delivery_share');
    assert.equal(driverInq.senderRole, 'driver');
    assert.equal(driverInq.isInternalRecord, true);

    // Staff internal note vs staff forwarded customer order
    assert.equal(
      staffMessageContainsCustomerOrder({ text: 'תמיר מטפל במחסן', hasProductItems: false, hasExplicitCustomerHint: false }),
      false,
    );
    assert.equal(
      staffMessageContainsCustomerOrder({ text: 'לקוח: בן בניה 10 מלט', hasProductItems: true, hasExplicitCustomerHint: true }),
      true,
    );
    const monitorsBeforeStaffNote = booted.engine.monitors.listMonitors(200).length;
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_staff_note_001',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: 'staff_tamir',
      senderName: 'תמיר',
      body: 'יוצאים להעמיס בעוד חצי שעה',
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(booted.engine.monitors.listMonitors(200).length, monitorsBeforeStaffNote, 'Staff operational note must NOT create order monitor');
    const staffNoteRec = booted.engine.monitors.findInquiryByWaMessageId('wa_staff_note_001');
    assert.ok(staffNoteRec);
    assert.equal(staffNoteRec.intakeType, 'internal_note');
    assert.equal(staffNoteRec.senderRole, 'staff');

    // Acceptance Check #4 & #6: Known customer order creates 1 monitor with short max-3-line card, sourceGroupName, waMessageId, zero monitor_creation_failed, dedup on replay
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_cust_ben_order_001',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972526596565@c.us',
      senderPhone: '0526596565',
      senderName: 'Ben',
      body: '6 בלות חול\n1 בלה טיט\n25 מלט אפור\nכתובת: צה"ל 104 קריית אונו',
      timestampMs: Date.parse('2026-12-22T05:54:00.000Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();

    const benMon = booted.engine.monitors.findMonitorByWaMessageId('wa_cust_ben_order_001');
    assert.ok(benMon, 'Known customer order monitor must be created');
    assert.equal(benMon.senderRole, 'customer');
    assert.equal(benMon.sourceGroupName, 'הזמנות לקוחות בלבד ח.סבן');
    assert.equal(benMon.waMessageId, 'wa_cust_ben_order_001');
    assert.equal(benMon.customerMatchStatus, 'matched');
    assert.ok(benMon.alertCard, 'alertCard must be populated');
    assertCardConstraints(benMon.alertCard, 'known_customer_order');
    assert.ok(benMon.alertCard.includes('07:54'), `Expected Israel time 07:54 in card:\n${benMon.alertCard}`);
    assert.ok(benMon.alertCard.includes('קבוצת לקוחות'), `Expected short group name in card:\n${benMon.alertCard}`);

    // Replay same waMessageId -> zero duplicate
    const replayRes = await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_cust_ben_order_001',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972526596565@c.us',
      senderPhone: '0526596565',
      senderName: 'Ben',
      body: '6 בלות חול\n1 בלה טיט\n25 מלט אפור\nכתובת: צה"ל 104 קריית אונו',
      isTest: true,
    });
    assert.equal(replayRes.duplicate, true);
    const monCountForId = booted.engine.monitors
      .listMonitors(200)
      .filter((m) => m.waMessageId === 'wa_cust_ben_order_001').length;
    assert.equal(monCountForId, 1, 'Replay must NOT create duplicate order monitor');

    // Acceptance Check #5: New contact -> flagged "איש קשר חדש" with masked phone and reason, NO autonomous reply
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_new_contact_001',
      chatId: CUSTOMER_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      author: '972541234567@c.us',
      senderPhone: '0541234567',
      senderName: 'יואב לא מוכר',
      body: 'אפשר לברר על אספקה למחר?',
      timestampMs: Date.parse('2026-12-22T06:10:00.000Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();

    const newInq = booted.engine.monitors.findInquiryByWaMessageId('wa_new_contact_001');
    const newMon = booted.engine.monitors.findMonitorByWaMessageId('wa_new_contact_001');
    const newRec = newInq || newMon;
    assert.ok(newRec, 'New contact record (inquiry or monitor) must be created');
    assert.equal(newRec.senderRole, 'new_contact');
    assert.equal(newRec.isNewContact, true);
    assert.ok(
      String(newRec.newContactReason || newInq?.reason || '').includes('איש קשר חדש'),
      'New contact record must carry איש קשר חדש reason',
    );
    assert.ok(
      /^(?:\*{3}|•••)4567$/.test(String(newRec.contactPhoneMasked || '')),
      `Expected masked phone on record, got: ${newRec.contactPhoneMasked}`,
    );
    assert.ok(newRec.alertCard, 'New contact alertCard must be populated');
    assertCardConstraints(newRec.alertCard, 'new_contact_card', { expectMaskedPhone: true });
    assert.ok(newRec.alertCard.includes('איש קשר חדש'), 'New contact card must state איש קשר חדש');

    // 2-line card check when nothing is missing
    const cleanCard = buildShortAlertCard({
      status: 'READY_FOR_RAMI',
      intakeType: 'order',
      senderRole: 'customer',
      senderName: 'Ben',
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      timestamp: Date.parse('2026-12-22T05:54:00.000Z'),
      lines: [{ sku: '10101', normalized_desc: 'מלט אפור', qty: 25, unit: 'שק', status: 'OK', matched: true }],
      address: 'צה"ל 104 קריית אונו',
      missingItems: [],
    });
    assert.equal(cleanCard.split('\n').length, 2, `Card with no missing details must omit line 3:\n${cleanCard}`);
    assertCardConstraints(cleanCard, 'clean_2_line_card');

    // Ensure ZERO monitor_creation_failed exceptions
    const statusSnap = booted.engine.groupIntake.getStatusSnapshot();
    const monFailedExcs = statusSnap.exceptions.filter((e) => e.kind === 'monitor_creation_failed');
    assert.equal(monFailedExcs.length, 0, `Unexpected monitor_creation_failed: ${JSON.stringify(monFailedExcs)}`);

    // Acceptance Check #7: Regression on health, wrong token 401, POST bridge 405, control approved-reply 401/403
    const hRes = await fetch(`${baseUrl}/health`);
    assert.equal(hRes.status, 200);

    const wrongTokRes = await fetch(`${baseUrl}/bridge/v1/health`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(wrongTokRes.status, 401);

    const bridgePostRes = await fetch(`${baseUrl}/bridge/v1/inquiries`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(bridgePostRes.status, 405);

    const ctrlNoTok = await fetch(`${baseUrl}/control/v1/approved-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(ctrlNoTok.status, 401);

    const ctrlReadTok = await fetch(`${baseUrl}/control/v1/approved-reply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readToken}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(ctrlReadTok.status, 403);

    // Standalone script parity check via VM extraction from generated noa_server_v2_secure_bridge.mjs
    const standalonePath = path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs');
    const standaloneCode = await fs.readFile(standalonePath, 'utf8');
    const startIdx = standaloneCode.indexOf('const DEFAULT_SENDER_IDENTITIES_SERVER = [');
    const endIdx = standaloneCode.indexOf('function evaluateComaxApprovalGateServer(');
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Standalone file must contain sender identity and short alert card helpers');
    const snippet = standaloneCode.slice(startIdx, endIdx);
    const sandbox: Record<string, unknown> = {
      LIVE_CONFIG: { routingConfig: { senderIdentities: DEFAULT_SENDER_IDENTITIES } },
      process: { env: {} },
      JULIE_CANONICAL_PHONE: '972508898001',
      JULIE_PHONE_SUFFIX: '508898001',
      JULIE_LID_DIGITS: '174921535742203',
      nodeCrypto: { createHash: () => ({ update: () => ({ digest: () => '0000000000000000' }) }) },
      agentState: { customerInquiries: [] },
      orderMonitorsStore: [],
      saveAgentState: () => {},
      saveOrderMonitorsStore: () => {},
      findWatchedOrderGroupServer: () => ({ id: CUSTOMER_GROUP_ID, name: 'הזמנות לקוחות בלבד ח.סבן' }),
      Intl,
      Date,
      Set,
      Array,
      String,
      Number,
      Boolean,
      JSON,
      Object,
      console,
    };
    vm.createContext(sandbox);
    vm.runInContext(snippet, sandbox);

    const vmResolve = sandbox.resolveSenderIdentityServer as (arg: Record<string, unknown>) => { role: string; matchedBy: string };
    const vmBuildCard = sandbox.buildShortAlertCardServer as (arg: Record<string, unknown>) => string;
    const vmRami = vmResolve({ authorRaw: 'lid_4677221065936548', senderName: 'ראמי מסארווה', groupId: CUSTOMER_GROUP_ID });
    assert.equal(vmRami.role, 'owner', 'Standalone resolveSenderIdentityServer must identify owner by LID');
    const vmCard = vmBuildCard({
      status: 'pending',
      intakeType: 'order',
      senderRole: 'customer',
      senderName: 'Ben',
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      timestamp: Date.parse('2026-12-22T05:54:00.000Z'),
      lines: [{ sku: '10101', productName: 'מלט', qty: 25, unit: 'שק', matched: true }],
      address: 'צה"ל 104 קריית אונו',
      missingItems: ['שעת אספקה'],
    });
    assertCardConstraints(vmCard, 'standalone_vm_card');
  } finally {
    await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}
