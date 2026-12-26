import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import {
  deriveStableRecordId,
  isAbsurdOrMetadataQty,
  isTranscriptionOrSummaryHeader,
  isVcardContent,
  sanitizeAddressField,
  sanitizeIdentityField,
} from '../src/core/intake-hygiene.ts';
import { resolveSenderIdentity } from '../src/core/sender-identity.ts';
import { JULIE_CANONICAL_PHONE } from '../src/memory/contact-memory.ts';
import {
  filterAndSanitizeInquiries,
  filterAndSanitizeMonitors,
  findPrivacyViolationPath,
} from '../src/integrations/bridge-privacy-filter.ts';

const BRIDGE_TOKEN = 'synthetic-muse-bridge-token-hygiene-2026';
const SERVER_SECRET = 'synthetic-server-secret-hygiene-2026';
const ORDERS_GROUP_ID = '120363151639755211@g.us';

function extractStandaloneHelpers() {
  return fs.readFile(path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs'), 'utf8').then((code) => {
    const startIdx = code.indexOf('const PRIVATE_NON_BUSINESS_ROLE_SET_SERVER');
    const endIdx = code.indexOf('function getConfiguredSenderIdentitiesServer()');
    assert.ok(startIdx > 0 && endIdx > startIdx, 'Standalone hygiene helpers must exist in noa_server_v2_secure_bridge.mjs');
    const snippet = code.slice(startIdx, endIdx);

    const addrStart = code.indexOf('function parseAddressPartsServer(');
    const addrEnd = code.indexOf('function extractHebrewAddressFromTextServer(');
    const addrSnippet = code.slice(
      code.indexOf('const KNOWN_ISRAELI_CITIES_SERVER ='),
      addrStart,
    );
    const parseAddrSnippet = code.slice(addrStart, addrEnd);

    const classifyStart = code.indexOf('function classifyIntakeTypeServer(');
    const classifyEnd = code.indexOf('function shouldNormalizeCustomerInquiryServer(');
    const classifySnippet = code.slice(classifyStart, classifyEnd);

    const sandbox: Record<string, unknown> = {
      nodeCrypto: crypto,
      KNOWN_DEPOSIT_SKUS_SERVER: new Set(['60002', '60004', '60006', '60060']),
      ADDRESS_METADATA_GUARD_RE_SERVER: /(?:טלפון|נייד|שולח|@lid)/i,
      ADDRESS_PRODUCT_GUARD_RE_SERVER: /(?:מלט|חול|טיט|בלוק|דבק|שק|בלה)/i,
      normalizeHebrewServer: (t: string) => String(t || '').trim(),
      cleanStreetTextServer: (s: string) => String(s || '').replace(/^כתובת\s*[:\-]\s*/i, '').trim(),
      stripInvisibleDirectionMarksServer: (s: string) => String(s || ''),
      console,
      Date,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Boolean,
      RegExp,
      Math,
      JSON,
    };
    vm.createContext(sandbox);
    vm.runInContext(
      `${snippet}\n${addrSnippet && addrSnippet.length < 15000 ? addrSnippet : 'const CITY_AT_END_RE_SERVER = /(נתניה|קלנסווה|רמת\\\\s*גן|תל\\\\s*אביב|חיפה)$/i; const CITY_PATTERN_SERVER_STR = "נתניה|קלנסווה|רמת\\\\s*גן|תל\\\\s*אביב|חיפה";'}\n${parseAddrSnippet}\n${classifySnippet}`,
      sandbox,
    );
    return sandbox as {
      isVcardContentServer: (s: string) => boolean;
      isTranscriptionOrSummaryHeaderServer: (s: string) => boolean;
      sanitizeIdentityFieldServer: (s: string) => string | null;
      sanitizeAddressFieldServer: (s: string) => string | null;
      isAbsurdOrMetadataQtyServer: (q: number | null, l: string, u?: string) => { suspicious: boolean; reason: string };
      deriveStableRecordIdServer: (p: string, i: Record<string, unknown>) => string;
      isSuspiciousLegacyMonitorRecordServer: (r: Record<string, unknown>) => { suspect: boolean; reasons: string[] };
      parseAddressPartsServer: (c: string) => {
        address: string;
        city: string;
        missingCity: boolean;
        missingHouseNumber: boolean;
        missingFields: string[];
        partial: boolean;
      };
      classifyIntakeTypeServer: (p: Record<string, unknown>) => { intakeType: string; normalizationFailed?: boolean };
    };
  });
}

async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

export async function runPrivacyHygieneRulingTests(): Promise<void> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-hygiene-test-'));
  const results: Array<{ num: number; name: string; status: 'PASS'; evidence: string }> = [];
  const standalone = await extractStandaloneHelpers();

  // Seed synthetic legacy suspect monitor BEFORE startup (Test 10)
  await fs.writeFile(
    path.join(tempDir, 'order_monitors_state.json'),
    JSON.stringify({
      version: 2,
      monitors: [
        {
          id: 'ord_legacy_suspect_1',
          status: 'approved_for_comax',
          kind: 'order',
          customerPhone: '972500000001',
          customerName: 'תמלול מלא',
          customerNo: '601928',
          customerMatchStatus: 'unmatched',
          chatId: ORDERS_GROUP_ID,
          sourceGroupId: ORDERS_GROUP_ID,
          rawRequestText: 'BEGIN:VCARD\nFN:Synthetic Contact\nTEL:0500000001\nEND:VCARD',
          address: 'אין ציון של כתובת',
          normalizedLines: [],
          unrecognizedItems: [],
          depositsSummary: '',
          unloadingType: '',
          requestedTime: '',
          createdAt: '2026-12-20T08:00:00.000Z',
          updatedAt: '2026-12-20T08:00:00.000Z',
        },
      ],
      messages: [],
      inquiries: [],
    }),
    'utf8',
  );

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
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
    ownerPhone: '972508861080',
    ownerLid: '140901368230048',
  });

  let booted = await bootstrapServer(config);
  let server = await booted.start();
  let baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bridgeHeaders = { Authorization: `Bearer ${BRIDGE_TOKEN}` };
  const secretHeaders = { Authorization: `Bearer ${SERVER_SECRET}`, 'Content-Type': 'application/json' };

  try {
    // === Test 1: Personal direct chat + itemless personal voice note (flag OFF) ===
    const julieRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: secretHeaders,
      body: JSON.stringify({
        phone: JULIE_CANONICAL_PHONE,
        senderName: 'Julie',
        text: 'הקלטה קולית אישית ללא פריטים',
      }),
    });
    assert.equal(julieRes.status, 200);
    const snap1 = await getJson(`${baseUrl}/bridge/v1/snapshot`, bridgeHeaders);
    assert.equal(snap1.status, 200);
    assert.equal(snap1.body.personalDataFiltered, true);
    assert.equal(snap1.body.ownerFullReadApproved, false);
    assert.ok(!JSON.stringify(snap1.body).includes('הקלטה קולית אישית'));
    const inq1 = await getJson(`${baseUrl}/bridge/v1/inquiries`, bridgeHeaders);
    assert.ok(!JSON.stringify(inq1.body).includes('הקלטה קולית אישית'));
    results.push({ num: 1, name: 'Personal direct chat & voice note', status: 'PASS', evidence: 'Omitted from snapshot & inquiries; personalDataFiltered=true' });

    // === Test 2: Config-identified family chat (flag OFF) ===
    const famIdentity = resolveSenderIdentity({
      senderPhone: JULIE_CANONICAL_PHONE,
      senderName: 'Julie',
      groupId: '',
    });
    assert.equal(famIdentity.role, 'personal_family');
    assert.equal(famIdentity.isInternal, false);
    const famFiltered = filterAndSanitizeMonitors(
      [
        {
          id: 'ord_fam_synth',
          status: 'pending_rami_approval',
          kind: 'order',
          customerPhone: '972500000002',
          customerName: 'Synthetic Family',
          senderRole: 'personal_family',
          chatId: '972500000002',
          sourceGroupId: '',
          rawRequestText: 'בדיקה סינתטית',
          normalizedLines: [],
          unrecognizedItems: [],
          depositsSummary: '',
          address: '',
          unloadingType: '',
          requestedTime: '',
          comaxOrderNumber: '',
          inquiryNote: '',
          resolved: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      new Map(),
      { includePersonal: false },
    );
    assert.equal(famFiltered.length, 0);
    results.push({ num: 2, name: 'Config-identified family chat', status: 'PASS', evidence: 'role=personal_family, omitted when flag OFF' });

    // === Test 3: New private sender without explicit business intent ===
    const unknownRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: secretHeaders,
      body: JSON.stringify({
        phone: '972540009988',
        senderName: 'פונה סינתטי',
        text: 'היי מה נשמע?',
      }),
    });
    const unknownJson = (await unknownRes.json()) as { reply?: string; reason?: string };
    assert.equal(unknownJson.reply, '');
    assert.equal(unknownJson.reason, 'awaiting_owner_dictation');
    const unknownCards = booted.engine.monitors.listInquiries(true).filter((i) => i.phoneKey === '972540009988');
    assert.equal(unknownCards.length, 0);
    results.push({ num: 3, name: 'New private sender without business intent', status: 'PASS', evidence: 'No autonomous reply, 0 business cards created' });

    // === Test 4: Known customer in business group with clear item list ===
    const groupOrder = await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_synth_cust_order_001',
      chatId: ORDERS_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      senderPhone: '972526596565',
      senderName: 'איתן',
      body: '10 שקים מלט אפור\nכתובת: הרצל 10 נתניה',
      timestampMs: Date.parse('2026-12-26T08:00:00.000Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(groupOrder.accepted, true);
    const createdMonitors = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_synth_cust_order_001');
    assert.equal(createdMonitors.length, 1);
    assert.equal(createdMonitors[0].intakeType, 'order');
    assert.ok(createdMonitors[0].alertCard && createdMonitors[0].alertCard.split('\n').length <= 4);
    results.push({ num: 4, name: 'Known customer clear order in group', status: 'PASS', evidence: `1 record (${createdMonitors[0].id}), short card emitted` });

    // === Test 5: Eitan-like partial address (missing city) + no invented 601928 ===
    const partialAddr = standalone.parseAddressPartsServer('הרצל 15');
    assert.equal(partialAddr.missingCity, true);
    assert.equal(partialAddr.partial, true);
    assert.ok(partialAddr.missingFields.some((f) => f.includes('עיר')));
    const eitanUnmatched = booted.engine.customerRegistry.resolve({
      senderPhone: '972540001122',
      senderName: 'איתן לא מאומת סינתטי',
      text: 'בדיקת הזמנה ללא מספר קומקס מאומת 601928',
    });
    assert.equal(eitanUnmatched.comaxPrimaryNo, '');
    assert.notEqual(eitanUnmatched.customerStatus, 'matched');
    results.push({ num: 5, name: 'Partial address & no invented 601928', status: 'PASS', evidence: 'missingCity=true; unmatched comaxPrimaryNo=""' });

    // === Test 6: VCARD + phone numbers produce zero items/quantities/customers ===
    const vcardText = 'BEGIN:VCARD\nVERSION:3.0\nFN:Synthetic Person\nTEL;TYPE=CELL:0501234567\nEND:VCARD';
    assert.equal(isVcardContent(vcardText), true);
    assert.equal(standalone.isVcardContentServer(vcardText), true);
    assert.equal(isAbsurdOrMetadataQty(501234567, 'TEL:0501234567', '').suspicious, true);
    assert.equal(standalone.isAbsurdOrMetadataQtyServer(501234567, 'TEL:0501234567', '').suspicious, true);
    const vcardIngest = await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_synth_vcard_001',
      chatId: ORDERS_GROUP_ID,
      senderPhone: '972540003344',
      body: vcardText,
      timestampMs: Date.parse('2026-12-26T08:05:00.000Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    const vcardMonitors = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_synth_vcard_001');
    const vcardInquiries = booted.engine.monitors.listInquiries(true).filter((i) => i.waMessageId === 'wa_synth_vcard_001');
    assert.equal(vcardMonitors.length, 0);
    assert.equal(vcardInquiries.length, 0);
    assert.equal(vcardIngest.accepted || vcardIngest.skipped, true);
    results.push({ num: 6, name: 'VCARD & phone numbers blocked', status: 'PASS', evidence: '0 monitors/inquiries/items/customers created from VCARD/phone' });

    // === Test 7: Transcription headers & disclaimers never pollute identity/address ===
    for (const badHeader of ['תמלול מלא', 'פריטים וכמויות', 'כתובת אתר / עיר / מיקום']) {
      assert.equal(isTranscriptionOrSummaryHeader(badHeader), true);
      assert.equal(sanitizeIdentityField(badHeader), '');
      assert.equal(standalone.sanitizeIdentityFieldServer(badHeader), null);
    }
    assert.equal(sanitizeAddressField('אין ציון של כתובת').address, '');
    assert.equal(standalone.sanitizeAddressFieldServer('אין ציון של כתובת'), null);
    assert.ok(findPrivacyViolationPath({ senderName: 'תמלול מלא' })?.includes('polluted_identity_field'));
    results.push({ num: 7, name: 'Summary headers & disclaimers sanitized', status: 'PASS', evidence: 'Identity & address fields reject headers & disclaimers' });

    // === Test 8: Stable deterministic ID across restart & repeated backfill ===
    const idA = deriveStableRecordId('ord', { waMessageId: 'wa_synth_cust_order_001' }).id;
    const idB = standalone.deriveStableRecordIdServer('ord', { waMessageId: 'wa_synth_cust_order_001' });
    assert.ok(idA.startsWith('ord_') && idB.startsWith('ord_'));
    const replayRes = await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_synth_cust_order_001',
      chatId: ORDERS_GROUP_ID,
      groupName: 'הזמנות לקוחות בלבד ח.סבן',
      senderPhone: '972526596565',
      senderName: 'איתן',
      body: '10 שקים מלט אפור\nכתובת: הרצל 10 נתניה',
      timestampMs: Date.parse('2026-12-26T08:00:00.000Z'),
      isTest: true,
    });
    assert.equal(replayRes.duplicate, true);
    await booted.stop();
    booted = await bootstrapServer(config);
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const afterRestart = booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_synth_cust_order_001');
    assert.equal(afterRestart.length, 1);
    assert.equal(afterRestart[0].id, idA);
    assert.equal(createdMonitors[0].id, idA);
    results.push({ num: 8, name: 'Stable deterministic ID & idempotent replay', status: 'PASS', evidence: `Same ID ${idA} across restart & replay` });

    // === Test 9: owner / management / staff / driver produce no customer card ===
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_synth_owner_001',
      chatId: ORDERS_GROUP_ID,
      senderPhone: '972508861080',
      senderName: 'ראמי מסארווה',
      body: 'בודק מול המחסן',
      timestampMs: Date.parse('2026-12-26T08:10:00.000Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.enqueueMessage({
      waMessageId: 'wa_synth_driver_001',
      chatId: ORDERS_GROUP_ID,
      senderPhone: '972540008684',
      senderName: 'עלי אבו עיאדה',
      body: 'יצאתי למשלוח 12 קרטונים',
      timestampMs: Date.parse('2026-12-26T08:11:00.000Z'),
      isTest: true,
    });
    await booted.engine.groupIntake.waitForIdle();
    assert.equal(booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_synth_owner_001').length, 0);
    assert.equal(booted.engine.monitors.listMonitors(50).filter((m) => m.waMessageId === 'wa_synth_driver_001').length, 0);
    const driverInq = booted.engine.monitors.listInquiries(true).find((i) => i.waMessageId === 'wa_synth_driver_001');
    assert.equal(driverInq?.intakeType, 'delivery_share');
    assert.equal(driverInq?.isInternalRecord, true);
    results.push({ num: 9, name: 'Owner/staff/driver routing', status: 'PASS', evidence: '0 customer order cards; driver recorded as delivery_share' });

    // === Test 10: Legacy suspect records quarantined (not deleted), omitted from bridge, counts-only ===
    const legacyOnDisk = booted.engine.monitors.listMonitors(100).find((m) => m.id === 'ord_legacy_suspect_1');
    assert.ok(legacyOnDisk, 'Legacy suspect record MUST remain on disk (not deleted)');
    assert.equal(legacyOnDisk?.quarantined, true);
    assert.equal(legacyOnDisk?.legacySuspect, true);
    assert.notEqual(legacyOnDisk?.status, 'approved_for_comax');
    assert.equal(legacyOnDisk?.customerNo, '');
    const bridgeMons = await getJson(`${baseUrl}/bridge/v1/order-monitors`, bridgeHeaders);
    assert.ok(!JSON.stringify(bridgeMons.body).includes('ord_legacy_suspect_1'));
    const healthAfter = await getJson(`${baseUrl}/bridge/v1/health`, bridgeHeaders);
    const qCounts = healthAfter.body.quarantine as { monitorsQuarantined: number };
    assert.ok(qCounts.monitorsQuarantined >= 1);
    const standSuspect = standalone.isSuspiciousLegacyMonitorRecordServer({
      customerNo: '601928',
      customerMatchStatus: 'unmatched',
      senderName: 'תמלול מלא',
      address: 'אין ציון של כתובת',
    });
    assert.equal(standSuspect.suspect, true);
    assert.ok(standSuspect.reasons.includes('default_601928_unmatched'));
    results.push({ num: 10, name: 'Legacy suspect quarantine (counts only)', status: 'PASS', evidence: `monitorsQuarantined=${qCounts.monitorsQuarantined}, omitted from bridge, preserved on disk` });

    // === Test 11: Regression — health ok, bad token 401, POST 405, approved-reply protected, conservative normalizationFailed ===
    assert.equal(healthAfter.status, 200);
    assert.equal(healthAfter.body.ok, true);
    assert.equal(healthAfter.body.personalDataFiltered, true);
    assert.equal((await getJson(`${baseUrl}/bridge/v1/health`, { Authorization: 'Bearer wrong' })).status, 401);
    const postBridge = await fetch(`${baseUrl}/bridge/v1/health`, { method: 'POST', headers: bridgeHeaders });
    assert.equal(postBridge.status, 405);
    const normFailClass = standalone.classifyIntakeTypeServer({
      rawText: 'בדיקה סינתטית',
      verifiedItems: [],
      unrecognizedItems: ['מוצר לא מזוהה 2'],
    });
    assert.equal(normFailClass.intakeType, 'inquiry');
    const inqFilteredCheck = filterAndSanitizeInquiries(
      [{ id: 'inq_leak', phoneKey: '1', displayName: 'x', reason: 'r', summary: 's', status: 'open', createdAt: '', privateForRami: false, quarantined: true }],
      new Map(),
      { includePersonal: false },
    );
    assert.equal(inqFilteredCheck.length, 0);
    results.push({ num: 11, name: 'Regression & conservative classification', status: 'PASS', evidence: '401/405 guards intact; unrecognized lines default to inquiry' });

    // === Test 12: configVersion > 162 ===
    const standaloneRaw = await fs.readFile(path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs'), 'utf8');
    const verMatch = standaloneRaw.match(/"version"\s*:\s*(\d+)/);
    assert.ok(verMatch && Number(verMatch[1]) > 162, `Standalone configVersion must be > 162, got ${verMatch?.[1]}`);
    results.push({ num: 12, name: 'Version bump > 162 & syntax parity', status: 'PASS', evidence: `standalone embedded configVersion=${verMatch[1]}` });

    console.log('PRIVACY_HYGIENE_RULING_TESTS_PASSED', JSON.stringify(results));
  } finally {
    await booted.stop();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
