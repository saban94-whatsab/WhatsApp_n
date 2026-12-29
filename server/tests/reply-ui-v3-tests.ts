import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import {
  CUSTOMER_ACTION_MENU_BUTTONS,
  evaluateReplyPolicy,
  isGratitudeOrAckOnly,
  parseOwnerLearningCommand,
} from '../src/core/reply-policy.ts';
import { resolveSenderIdentity } from '../src/core/sender-identity.ts';

const BRIDGE_TOKEN = 'synthetic-v3-bridge-token-2026-secure-min32';
const SERVER_SECRET = 'synthetic-v3-server-secret-2026-secure-min32';
const ORDERS_GROUP_ID = '120363151639755211@g.us';

async function loadStandaloneReplyHelpers() {
  const code = await fs.readFile(path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs'), 'utf8');
  const start = code.indexOf('const GRATITUDE_ACK_RE_SERVER');
  const end = code.indexOf('const VCARD_CONTENT_RE_SERVER');
  assert.ok(start > 0 && end > start, 'Standalone reply-policy helpers must exist in noa_server_v2_secure_bridge.mjs');
  const snippet = code.slice(start, end);
  const sandbox: Record<string, unknown> = {
    ownerLearningLogServer: [],
    Date,
    Math,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    JSON,
  };
  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);
  return sandbox as {
    isGratitudeOrAckOnlyServer: (t: string) => boolean;
    isNonOrderFragmentServer: (t: string) => boolean;
    evaluateReplyPolicyServer: (p: Record<string, unknown>) => {
      intent: string;
      action: string;
      allowProductCard: boolean;
      allowCustomerMenu: boolean;
      allowAutonomousPrice: boolean;
      replyText: string;
      menuButtons?: Array<{ id: string; label: string }>;
      reason: string;
    };
    parseOwnerLearningCommandServer: (t: string) => { kind: string; target?: string; role?: string; styleText?: string };
    recordOwnerLearningEventServer: (e: Record<string, unknown>) => { id: string };
  };
}

export async function runReplyUiV3Tests(): Promise<void> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-v3-tests-'));
  const results: Array<{ num: number; name: string; status: 'PASS'; evidence: string }> = [];
  const standalone = await loadStandaloneReplyHelpers();

  const config = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    isProd: false,
    dataDir: tempDir,
    serverSecret: SERVER_SECRET,
    bridgeReadOnlyToken: BRIDGE_TOKEN,
    ownerFullReadApproved: false,
    allowUnauthLoopbackDev: false,
    allowedOrigins: ['http://localhost:3000'],
    ownerPhone: '972508861080',
    ownerLid: '140901368230048',
    dispatchGroupId: ORDERS_GROUP_ID,
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
    dynamicConfigUrl: '',
    sabanBackendUrl: '',
    maxBrainToolRounds: 2,
    neutralAckOnNewContact: false,
  });

  const booted = await bootstrapServer(config);
  const server = await booted.start();
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bridgeHeaders = { Authorization: `Bearer ${BRIDGE_TOKEN}` };

  try {
    // 1. "תודה" מלקוח מוכר לא יוצרת כרטיס מוצר ולא הזמנה
    assert.equal(isGratitudeOrAckOnly('תודה'), true);
    assert.equal(standalone.isGratitudeOrAckOnlyServer('תודה'), true);
    const t1 = evaluateReplyPolicy({ text: 'תודה', senderRole: 'customer', senderName: 'איתן' });
    const t1s = standalone.evaluateReplyPolicyServer({ text: 'תודה', senderRole: 'customer', senderName: 'איתן' });
    assert.equal(t1.action, 'ack_only');
    assert.equal(t1.allowProductCard, false);
    assert.equal(t1.allowCustomerMenu, false);
    assert.equal(t1.createProductCardOrOrder, false);
    assert.equal(t1s.action, 'ack_only');
    assert.equal(t1s.allowProductCard, false);
    results.push({ num: 1, name: 'Gratitude creates no product card/order', status: 'PASS', evidence: 'action=ack_only, card=false, menu=false' });

    // 2. מילה בודדת לא ברורה מקבלת משפט בירור אחד, לא תפריט ולא כרטיס
    for (const frag of ['הצעה', '295 לפני']) {
      const t2 = evaluateReplyPolicy({ text: frag, senderRole: 'customer' });
      const t2s = standalone.evaluateReplyPolicyServer({ text: frag, senderRole: 'customer' });
      assert.equal(t2.action, 'clarify_once');
      assert.equal(t2.allowCustomerMenu, false);
      assert.equal(t2.allowProductCard, false);
      assert.equal(t2s.action, 'clarify_once');
      assert.equal(t2s.allowCustomerMenu, false);
      assert.equal(t2s.allowProductCard, false);
    }
    results.push({ num: 2, name: 'Ambiguous single word clarifies once', status: 'PASS', evidence: 'הצעה & "295 לפני" -> clarify_once, no menu/card' });

    // 3. פנייה חדשה פרטית מקבלת בירור צורך קצר ואז תפריט 4 כפתורים
    const t3 = evaluateReplyPolicy({ text: 'שלום, אני צריך עזרה', senderRole: 'unknown_private', isNewPrivateInquiry: true });
    assert.equal(t3.action, 'clarify_then_menu');
    assert.equal(t3.allowCustomerMenu, true);
    assert.equal(t3.menuButtons?.length, 4);
    assert.deepEqual(t3.menuButtons, CUSTOMER_ACTION_MENU_BUTTONS);
    const t3s = standalone.evaluateReplyPolicyServer({ text: 'שלום, אני צריך עזרה', senderRole: 'unknown_private', isNewPrivateInquiry: true });
    assert.equal(t3s.menuButtons?.length, 4);
    results.push({ num: 3, name: 'New private inquiry gets clarify + 4 buttons', status: 'PASS', evidence: 'clarify_then_menu with 4 buttons' });

    // 4. ראמי, הראל, ורד, איציק, עלי וחכמת לא מסווגים כלקוח חדש ולא מקבלים תפריט
    const internalChecks = [
      { senderPhone: '972508861080', senderName: 'ראמי מסארווה', role: 'owner' },
      { senderPhone: '972505227724', senderName: 'הראל אידלסון', role: 'management' },
      { senderName: 'ורד אידלסון', role: 'management' },
      { senderName: 'איציק זהבי', role: 'staff' },
      { senderName: 'עלי אבו עיאדה', role: 'driver' },
      { senderName: 'חכמת', role: 'driver' },
      { senderName: 'אורן', role: 'staff' },
      { senderName: 'שאול', role: 'driver' },
    ];
    for (const c of internalChecks) {
      const id = resolveSenderIdentity({ senderPhone: c.senderPhone, senderName: c.senderName, groupId: ORDERS_GROUP_ID });
      assert.equal(id.role, c.role);
      assert.equal(id.isInternal, true);
      const dec = evaluateReplyPolicy({ text: 'שלום', senderRole: id.role });
      assert.equal(dec.allowCustomerMenu, false);
      assert.equal(dec.allowProductCard, false);
    }
    results.push({ num: 4, name: 'Internal roles never new_contact or menu', status: 'PASS', evidence: 'All 8 internal identities verified with menu=false' });

    // 5. ג'ולי לא מקבלת תפריט עסקי; חריגה עוברת לראמי
    const julieRes = await booted.engine.orchestrator.handleMessage({
      requestId: 'v3_julie_1',
      phone: '972508898001',
      text: 'צריכה לשאול לגבי תשלום וחריג ביום שישי',
      now: new Date('2026-12-29T10:00:00Z'),
    });
    assert.equal(julieRes.circle, 'family');
    assert.ok(!julieRes.reply.includes('הזמנה חדשה'));
    const t5 = evaluateReplyPolicy({ text: 'שלום לגבי הילדים', senderRole: 'personal_family' });
    assert.equal(t5.allowCustomerMenu, false);
    assert.equal(t5.action, 'family_boundary');
    results.push({ num: 5, name: 'Julie family boundary & handoff', status: 'PASS', evidence: 'circle=family, no business menu' });

    // 6. הזמנה עם פריט חסר כמות שואלת שאלה אחת בלבד
    const t6 = evaluateReplyPolicy({ text: 'צריך שקים מלט אפור בבקשה', senderRole: 'customer', senderName: 'יוסי' });
    assert.equal(t6.intent, 'order');
    assert.equal(t6.action, 'ask_single_missing');
    assert.equal(t6.missingField, 'כמות');
    assert.equal((t6.replyText.match(/\?/g) || []).length, 1);
    const t6s = standalone.evaluateReplyPolicyServer({ text: 'צריך שקים מלט אפור בבקשה', senderRole: 'customer', senderName: 'יוסי' });
    assert.equal(t6s.action, 'ask_single_missing');
    results.push({ num: 6, name: 'Missing qty asks single question', status: 'PASS', evidence: '1 question mark, missingField=כמות' });

    // 7. בקשת מחיר עוברת לראמי בלי מחיר בתשובה
    const t7 = evaluateReplyPolicy({ text: 'כמה עולה משטח בלוק 20 עם הנחה?', senderRole: 'customer', senderName: 'דני' });
    assert.equal(t7.action, 'handoff_rami');
    assert.equal(t7.allowAutonomousPrice, false);
    assert.ok(!/\d/.test(t7.replyText));
    results.push({ num: 7, name: 'Price request escalates without price', status: 'PASS', evidence: 'action=handoff_rami, no digits/price in reply' });

    // 8. פקודת השתקה מראמי משתיקה איש קשר; פקודה דומה מלקוח נדחית
    const parsedMute = parseOwnerLearningCommand('השתקי 0541112233');
    assert.equal(parsedMute.kind, 'mute');
    assert.equal(standalone.parseOwnerLearningCommandServer('השתקי 0541112233').kind, 'mute');
    await booted.engine.orchestrator.handleMessage({
      requestId: 'v3_owner_mute',
      phone: '972508861080',
      text: 'השתקי 0541112233',
    });
    assert.equal(booted.engine.dynamicConfig.isChatMuted('972541112233'), true);
    await booted.engine.contacts.upsert({ phoneKey: '972529998877', role: 'customer', displayName: 'לקוח בדיקה' });
    const custMuteAttempt = await booted.engine.orchestrator.handleMessage({
      requestId: 'v3_cust_mute',
      phone: '972529998877',
      text: 'השתקי 0549990000',
    });
    assert.equal(custMuteAttempt.reason, 'owner_command_rejected_non_owner');
    assert.equal(booted.engine.dynamicConfig.isChatMuted('972549990000'), false);
    results.push({ num: 8, name: 'Owner mute works; customer mute rejected', status: 'PASS', evidence: 'owner muted 972541112233; customer blocked' });

    // 9. הכתבת זהות מראמי ("זה לקוח") נשמרת וגוברת בסיווג הבא
    await booted.engine.orchestrator.handleMessage({
      requestId: 'v3_owner_id',
      phone: '972508861080',
      text: 'זה לקוח 0547776655',
    });
    const learnedDoc = booted.engine.contacts.find('972547776655');
    assert.equal(learnedDoc?.identity.role, 'customer');
    assert.equal(learnedDoc?.identity.ownerDictationStatus, 'allow_normal');
    results.push({ num: 9, name: 'Owner identity dictation persists', status: 'PASS', evidence: '972547776655 -> role=customer, allow_normal' });

    // 10. הודעה אחת בקבוצה = רשומה אחת וכרטיס אחד; בלי מענה בתוך קבוצה
    const grpPolicy = evaluateReplyPolicy({ text: '10 שקים מלט אפור הרצל 10 נתניה', senderRole: 'customer', isGroup: true });
    assert.equal(grpPolicy.replyText, '');
    assert.equal(grpPolicy.action, 'silent_log');
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_v3_grp_1',
      chatId: ORDERS_GROUP_ID,
      senderPhone: '972526596565',
      senderName: 'איתן',
      body: '10 שקים מלט אפור\nכתובת: הרצל 10 נתניה',
      timestampMs: Date.parse('2026-12-29T08:00:00Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_v3_grp_1',
      chatId: ORDERS_GROUP_ID,
      senderPhone: '972526596565',
      senderName: 'איתן',
      body: '10 שקים מלט אפור\nכתובת: הרצל 10 נתניה',
      timestampMs: Date.parse('2026-12-29T08:00:00Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    const grpMons = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_v3_grp_1');
    assert.equal(grpMons.length, 1);
    results.push({ num: 10, name: 'Single group record & passive listen', status: 'PASS', evidence: '1 monitor for duplicated wa_v3_grp_1; reply=""' });

    // 11. שיתוף עלי נרשם כאירוע נהג, לא כהזמנה
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_v3_ali_1',
      chatId: ORDERS_GROUP_ID,
      senderPhone: '972540008684',
      senderName: 'עלי אבו עיאדה',
      body: 'יצאתי עכשיו לכיוון הוד השרון',
      timestampMs: Date.parse('2026-12-29T08:05:00Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_v3_ali_1').length, 0);
    const aliInq = booted.engine.monitors.listInquiries(true).find((i) => i.waMessageId === 'wa_v3_ali_1');
    assert.equal(aliInq?.intakeType, 'delivery_share');
    results.push({ num: 11, name: 'Ali share logged as driver event', status: 'PASS', evidence: '0 orders; intakeType=delivery_share' });

    // 12. ממשק v3: מעבר בהיר/כהה, טקסט גדול, RTL, כרטיס 3 שורות, אפס טוקנים ב-frontend
    const uiSrc = await fs.readFile(path.resolve(process.cwd(), 'src/components/NoaV3Dashboard.tsx'), 'utf8');
    assert.ok(uiSrc.includes('dir="rtl"'));
    assert.ok(uiSrc.includes('noa_v3_theme'));
    assert.ok(uiSrc.includes('noa_v3_large_text'));
    assert.ok(uiSrc.includes('ממתין לאישור ראמי'));
    assert.ok(uiSrc.includes('פניות והזמנות היום'));
    assert.ok(uiSrc.includes('נהגים ומנוף'));
    assert.ok(uiSrc.includes('למידה והשתקות'));
    assert.ok(!uiSrc.includes('MUSE_BRIDGE_TOKEN'));
    results.push({ num: 12, name: 'Noa v3 UI contract verified', status: 'PASS', evidence: 'RTL, dark/light, large text, 4 sections, zero secrets' });

    // 13. גשר /bridge/v1 קריאה בלבד + personalDataFiltered + 127.0.0.1
    const healthRes = await fetch(`${baseUrl}/bridge/v1/health`, { headers: bridgeHeaders });
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthRes.status, 200);
    assert.equal(healthBody.readOnly, true);
    assert.equal(healthBody.personalDataFiltered, true);
    const postRes = await fetch(`${baseUrl}/bridge/v1/health`, { method: 'POST', headers: bridgeHeaders });
    assert.equal(postRes.status, 405);
    assert.equal(config.host, '127.0.0.1');
    results.push({ num: 13, name: 'Bridge read-only & loopback guard', status: 'PASS', evidence: 'GET 200 readOnly=true personalDataFiltered=true; POST 405; host=127.0.0.1' });

    // 14. גרסה עודכנה מעל 171 (172+), resolveMenuImageSource מוגדר לפני buildHealthPayload, buildHealthPayload לא זורק לעולם, ונסרין=אחות
    const standaloneRaw = await fs.readFile(path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs'), 'utf8');
    const verMatch = standaloneRaw.match(/"version"\s*:\s*(\d+)/);
    assert.ok(verMatch && Number(verMatch[1]) > 171, `Expected standalone version > 171, got ${verMatch?.[1]}`);

    const defIdx = standaloneRaw.indexOf('function resolveMenuImageSource()');
    const healthIdx = standaloneRaw.indexOf('function buildHealthPayload()');
    assert.ok(defIdx > 0 && healthIdx > defIdx, 'resolveMenuImageSource must be defined before buildHealthPayload');

    const nasrinCheck = resolveSenderIdentity({ senderName: 'נסרין' });
    assert.equal(nasrinCheck.role, 'personal_family');
    assert.ok(nasrinCheck.displayName.includes('אחות'), `Expected Nasrin displayName to include אחות, got ${nasrinCheck.displayName}`);
    const momNotNasrin = resolveSenderIdentity({ senderName: 'אמא' });
    assert.ok(!momNotNasrin.displayName.includes('נסרין'), 'אמא must not resolve to נסרין');
    assert.ok(!standaloneRaw.includes("names: ['נסרין', 'אמא']"), 'Standalone file must not list אמא under נסרין');

    // Run extracted buildHealthPayload in a bare VM context where optional helpers are missing or throw
    const healthEndIdx = standaloneRaw.indexOf("\napp.get('/health'", healthIdx);
    assert.ok(healthEndIdx > healthIdx, 'Could not locate end of buildHealthPayload');
    const healthSnippet = standaloneRaw.slice(healthIdx, healthEndIdx);
    const bareCtx: Record<string, unknown> = {
      getBrainToolsRegistry: () => { throw new Error('boom'); },
      listOrderMonitors: () => { throw new Error('boom'); },
      listAllLocalContacts: () => { throw new Error('boom'); },
      getMediaPool: () => { throw new Error('boom'); },
      activeBrainProvider: () => { throw new Error('boom'); },
      brainAvailable: () => { throw new Error('boom'); },
      process: { env: {} },
    };
    vm.createContext(bareCtx);
    vm.runInContext(healthSnippet, bareCtx);
    const fallbackHealth = (bareCtx.buildHealthPayload as () => Record<string, unknown>)();
    assert.equal(fallbackHealth.ok, true);
    assert.equal(fallbackHealth.menuImageSource, 'unavailable');
    assert.equal(fallbackHealth.orderMonitorsCount, 0);
    assert.equal(fallbackHealth.messagesCount, 0);

    // Also test with resolveMenuImageSource defined returning local_file / remote_url / none
    const fullCtx: Record<string, unknown> = {
      ...bareCtx,
      LIVE_CONFIG: { version: 172, brainModel: 'gemini-2.5-flash' },
      isNoaReady: true,
      agentState: { allMuted: false, commandMode: 'scheduled' },
      chatMessagesByKey: new Map([['c1', [{ id: 1 }, { id: 2 }]]]),
      resolveMenuImageSource: () => 'remote_url',
      getBrainToolsRegistry: () => ({ tools: { a: {}, b: {} } }),
      listOrderMonitors: () => [{ id: 'm1' }],
      listAllLocalContacts: () => [{ id: 'ct1' }],
      getMediaPool: () => [{ id: 'md1' }],
      activeBrainProvider: () => 'gemini',
      brainAvailable: () => true,
    };
    vm.createContext(fullCtx);
    vm.runInContext(healthSnippet, fullCtx);
    const okHealth = (fullCtx.buildHealthPayload as () => Record<string, unknown>)();
    assert.equal(okHealth.ok, true);
    assert.equal(okHealth.configVersion, 172);
    assert.equal(okHealth.menuImageSource, 'remote_url');
    assert.equal(okHealth.messagesCount, 2);
    assert.equal(okHealth.orderMonitorsCount, 1);

    results.push({
      num: 14,
      name: 'Standalone v172+, safe health & Nasrin sister fix',
      status: 'PASS',
      evidence: `configVersion=${verMatch[1]}; resolveMenuImageSource@${defIdx} < buildHealthPayload@${healthIdx}; bare fallback ok=true; Nasrin=${nasrinCheck.displayName}`,
    });

    console.log('REPLY_UI_V3_TESTS_PASSED', JSON.stringify(results));
  } finally {
    await booted.stop();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
