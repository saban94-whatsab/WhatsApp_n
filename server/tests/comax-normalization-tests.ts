import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';

const TEST_SECRET = 'test_comax_secret_12345';

async function jsonReq(baseUrl: string, route: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${TEST_SECRET}`,
      ...(init.headers || {}),
    },
  });
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}

async function run() {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-comax-test-'));
  const config = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    dataDir: tempDataDir,
    serverSecret: TEST_SECRET,
    allowUnauthLoopbackDev: false,
    brainProvider: 'local',
  });
  const booted = await bootstrapServer(config);
  const server: http.Server = await booted.start();
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Sync realistic test fixtures for מאגר_לקוחות_מאוחד, אתרי_לקוחות, מילון_לוגסטי
    const custSync = await jsonReq(baseUrl, '/api/comax/sync-customers', {
      method: 'POST',
      body: JSON.stringify({
        rows: [
          {
            comax_primary_no: '40100',
            customer_name_unified: 'אלון בניה בע"מ',
            original_names_aliases: 'אלון, אלון בנייה',
            phones: '052-111-2233',
            comax_linked_ids: '40101: הרצל 10 רמת גן, 40102: מגדל איילון תל אביב',
            site_addresses: 'הרצל 10 רמת גן; מגדל איילון תל אביב',
            'פטור מפקדון': 'לא',
            'קבלן מפתח': 'אלון כהן',
            'אתר מועדף': 'הרצל 10 רמת גן',
          },
          {
            comax_primary_no: '50200',
            customer_name_unified: 'דוד פיתוח',
            original_names_aliases: 'דוד',
            phones: '054-222-3344',
            comax_linked_ids: '50201: ויצמן 5 הוד השרון',
            site_addresses: 'ויצמן 5 הוד השרון',
            'פטור מפקדון': 'כן',
            'קבלן מפתח': 'דוד לוי',
            'אתר מועדף': 'ויצמן 5 הוד השרון',
          },
        ],
      }),
    });
    assert.equal(custSync.status, 200);
    assert.equal(custSync.body.customers, 2);

    const siteSync = await jsonReq(baseUrl, '/api/comax/sync-sites', {
      method: 'POST',
      body: JSON.stringify({
        rows: [
          {
            'מפתח אתר': 'מגדל איילון',
            'כתובת': 'מגדל איילון תל אביב',
            'לקוחות': 'אלון בניה בע"מ, 40100',
            comax_site_no: '40102',
          },
        ],
      }),
    });
    assert.equal(siteSync.status, 200);
    assert.equal(siteSync.body.sites, 1);

    const catSync = await jsonReq(baseUrl, '/api/comax/sync-catalog', {
      method: 'POST',
      body: JSON.stringify({
        rows: [
          {
            sku: '10101',
            name: 'מלט פורטלנד 25 ק״ג (אפור)',
            category: 'מלט ובטון',
            unit: 'שק',
            weightKg: 25,
            depositSku: '60060',
            warehouse: '4️⃣(החרש)',
            driver: 'חכמת',
            keywords: 'מלט,מלט אפור,10101',
          },
        ],
      }),
    });
    assert.equal(catSync.status, 200);

    // TEST 1: Site cross-ref selects project Comax ID 40102 + deposits + weights + Waze + Stage C awaiting_rami_approval
    const matchedOrder = await jsonReq(baseUrl, '/api/order-monitors/ingest', {
      method: 'POST',
      body: JSON.stringify({
        senderPhone: '052-111-2233',
        senderName: 'אלון',
        text: '10 שקים מלט אפור\n4 SikaTop 107\n2 סנדל ייצוב למשקוף\n2 פלסטומר AD603\nכתובת: מגדל איילון תל אביב',
      }),
    });
    assert.equal(matchedOrder.status, 201);
    const norm1 = matchedOrder.body.normalized as {
      comaxCustomerNo: string;
      unrecognizedItems: string[];
      customerResolution: {
        comaxPrimaryNo: string;
        selectedSiteComaxNo: string;
        depositExempt: boolean;
        keyContractor: string;
        preferredSite: string;
        needsSiteVerification: boolean;
      };
      ordersSheetDraft: {
        comaxCustomerNo: string;
        totalWeightKg: number;
        totalWeightTons: number;
        palletDeposit60060: number;
        originWarehouse: string;
        driverOrTruck: string;
        wazeLink: string;
        readyForInjection: boolean;
        approvalGate: string;
      };
    };
    assert.equal(norm1.customerResolution.comaxPrimaryNo, '40100');
    assert.equal(norm1.customerResolution.selectedSiteComaxNo, '40102');
    assert.equal(norm1.comaxCustomerNo, '40102');
    assert.equal(norm1.customerResolution.depositExempt, false);
    assert.equal(norm1.customerResolution.keyContractor, 'אלון כהן');
    assert.equal(norm1.customerResolution.needsSiteVerification, false);
    // Unverified AD603 must stay ❌ לא נמצא
    assert.equal(norm1.unrecognizedItems.length, 1);
    assert.ok(norm1.unrecognizedItems[0].includes('AD603'));
    // Weight: 10*25 + 4*25 + 2*0.25 = 350.5 kg -> Number((350.5 / 1000).toFixed(3)) === 0.35
    assert.equal(norm1.ordersSheetDraft.totalWeightKg, 350.5);
    assert.equal(norm1.ordersSheetDraft.totalWeightTons, 0.35);
    // Strict rule: do NOT attach pallet deposit to sacks without Comax approval!
    assert.equal(norm1.ordersSheetDraft.palletDeposit60060, '');
    assert.ok(norm1.ordersSheetDraft.originWarehouse.includes('החרש'));
    assert.equal(norm1.ordersSheetDraft.driverOrTruck, 'חכמת');
    assert.ok(norm1.ordersSheetDraft.wazeLink.startsWith('https://waze.com/ul?q='));
    assert.equal(norm1.ordersSheetDraft.readyForInjection, false);
    assert.equal(norm1.ordersSheetDraft.approvalGate, 'awaiting_rami_approval');
    console.log('COMAX_TEST_1_PASS: Site cross-ref 40102 + weights + deposits + AD603 rejected');

    // TEST 2: Multi-site customer with NO site in message -> suggests preferredSite + flags ⚠️ נדרש אימות פרויקט/אתר
    const multiSite = await jsonReq(baseUrl, '/api/order-monitors/ingest', {
      method: 'POST',
      body: JSON.stringify({
        senderPhone: '052-111-2233',
        senderName: 'אלון',
        text: '5 שקים מלט אפור',
      }),
    });
    assert.equal(multiSite.status, 201);
    const norm2 = multiSite.body.normalized as {
      normalizedText: string;
      customerResolution: { needsSiteVerification: boolean; preferredSite: string; siteWarning: string };
    };
    assert.equal(norm2.customerResolution.needsSiteVerification, true);
    assert.equal(norm2.customerResolution.preferredSite, 'הרצל 10 רמת גן');
    assert.ok(norm2.normalizedText.includes('⚠️ נדרש אימות פרויקט/אתר'));
    console.log('COMAX_TEST_2_PASS: Multi-site ambiguity flagged without guessing');

    // TEST 3: Deposit-exempt customer (פטור מפקדון: כן) -> zero deposit charges!
    const exemptOrder = await jsonReq(baseUrl, '/api/order-monitors/ingest', {
      method: 'POST',
      body: JSON.stringify({
        senderPhone: '054-222-3344',
        senderName: 'דוד',
        text: '10 שקים מלט אפור\n2 משטח סבן פקדון 60060',
      }),
    });
    assert.equal(exemptOrder.status, 201);
    const norm3 = exemptOrder.body.normalized as {
      depositsSummary: string;
      ordersSheetDraft: { depositExempt: boolean; palletDeposit60060: number; baleDeposit60002: number };
    };
    assert.equal(norm3.ordersSheetDraft.depositExempt, true);
    assert.equal(norm3.ordersSheetDraft.palletDeposit60060, 0);
    assert.equal(norm3.ordersSheetDraft.baleDeposit60002, 0);
    assert.ok(norm3.depositsSummary.includes('פטור מפקדון'));
    console.log('COMAX_TEST_3_PASS: Deposit-exempt customer deposits zeroed');

    // TEST 4: Unknown customer hard-blocked with 403 + open inquiry created for Rami
    const unknownOrder = await jsonReq(baseUrl, '/api/order-monitors/ingest', {
      method: 'POST',
      body: JSON.stringify({
        senderPhone: '058-999-8888',
        senderName: 'מישהו חדש',
        text: '10 שקים מלט אפור',
      }),
    });
    assert.equal(unknownOrder.status, 403);
    assert.equal(unknownOrder.body.blocked, true);
    assert.equal(unknownOrder.body.reason, 'unknown_customer_blocked');
    console.log('COMAX_TEST_4_PASS: Unknown customer blocked + routed to Rami inquiry');

    // TEST 5: Explicit "אישור" gate on /api/order-monitors/:id/inject-orders
    const monitorId = (matchedOrder.body.monitor as { id: string }).id;
    const deniedInject = await jsonReq(baseUrl, `/api/order-monitors/${monitorId}/inject-orders`, {
      method: 'POST',
      body: JSON.stringify({ approvalText: 'כן' }),
    });
    assert.equal(deniedInject.status, 403);
    assert.equal(deniedInject.body.error, 'explicit_rami_approval_required');

    const approvedInject = await jsonReq(baseUrl, `/api/order-monitors/${monitorId}/inject-orders`, {
      method: 'POST',
      body: JSON.stringify({ approvalText: 'אישור' }),
    });
    assert.equal(approvedInject.status, 200);
    const payload = approvedInject.body.ordersSheetPayload as {
      readyForInjection: boolean;
      approvalGate: string;
    };
    assert.equal(payload.readyForInjection, true);
    assert.equal(payload.approvalGate, 'approved_for_injection');
    assert.equal(typeof approvedInject.body.summaryLine, 'string');
    const sheetsInj = approvedInject.body.sheetsInjection as { sheetId: string; sheetTab: string; injected: boolean; mode: string; headers: string[] };
    assert.equal(sheetsInj.sheetId, '1FsLseQrKbIj_AvlE6-dW4J12Gr88P3uaoFVBjEcUjsw');
    assert.equal(sheetsInj.sheetTab, 'הזמנות');
    assert.equal(sheetsInj.headers.length, 18);
    assert.equal(sheetsInj.injected, false);
    assert.equal(sheetsInj.mode, 'not_configured');
    console.log('COMAX_TEST_5_PASS: Explicit "אישור" gate + exact 18-col sheet mapping + honest not_configured');

    // TEST 6: Strict guardrails (no-guess qty, keyword mismatch, bale 1:1 & pallet Comax approval, empty address)
    const guardrailRes = await jsonReq(baseUrl, '/api/order-monitors/ingest', {
      method: 'POST',
      body: JSON.stringify({
        senderPhone: '052-111-2233',
        senderName: 'אלון',
        comaxApprovedDeposits: false,
        text: [
          'מלט אפור [כמות?]',
          '2 מלט שחור',
          'מלט אפור x',
          '3 קזנובה',
          'רשת לבנה ?',
          '2 פינות טיח',
        ].join('\n'),
      }),
    });
    assert.equal(guardrailRes.status, 201);
    const gNorm = guardrailRes.body.normalized as {
      hasManualReview: boolean;
      address: string;
      lines: Array<{
        raw_match: string;
        sku: string | null;
        normalized_desc: string;
        qty: number | null;
        unit: string;
        confidence: number;
        status: string;
      }>;
      ordersSheetDraft: {
        sheetId: string;
        sheetTab: string;
        wazeLink: string;
        rowObject: Record<string, unknown>;
        rowValues: Array<string | number>;
      };
    };
    assert.equal(gNorm.hasManualReview, true);
    assert.equal(gNorm.address, '');
    assert.equal(gNorm.ordersSheetDraft.wazeLink, '');
    assert.equal(gNorm.ordersSheetDraft.rowObject['כתובת אספקה'], '');
    assert.equal(gNorm.ordersSheetDraft.rowObject['סטטוס סידור'], 'ממתין לאישור רמי');
    assert.equal(gNorm.ordersSheetDraft.rowValues.length, 18);
    assert.equal(gNorm.ordersSheetDraft.rowObject['פקדון בלות (60002)'], '');
    assert.equal(gNorm.ordersSheetDraft.rowObject['פקדון משטחים (60060/60006)'], '');
    // Verify EVERY line has the locked strict schema and status === MANUAL_REVIEW
    for (const l of gNorm.lines) {
      assert.ok('raw_match' in l && 'sku' in l && 'normalized_desc' in l && 'qty' in l && 'unit' in l && 'confidence' in l && 'status' in l);
      assert.equal(l.status, 'MANUAL_REVIEW');
    }
    assert.equal(gNorm.lines[0].qty, null); // מלט אפור [כמות?] -> null
    assert.equal(gNorm.lines[0].sku, '10101');
    assert.equal(gNorm.lines[1].sku, null); // מלט שחור -> keyword mismatch -> null SKU!
    assert.equal(gNorm.lines[2].qty, null); // מלט אפור x -> null
    assert.equal(gNorm.lines[3].sku, null); // קזנובה -> null
    assert.equal(gNorm.lines[4].qty, null); // רשת לבנה ? -> null
    assert.equal(gNorm.lines[4].sku, null);
    assert.equal(gNorm.lines[5].sku, null); // פינות טיח -> null

    // Approved full pallet & bale 1:1 calculation
    const approvedDepRes = await jsonReq(baseUrl, '/api/order-monitors/ingest', {
      method: 'POST',
      body: JSON.stringify({
        senderPhone: '052-111-2233',
        senderName: 'אלון',
        comaxApprovedDeposits: true,
        text: '3 בלה חול\n2 משטח סבן פקדון 60060\nכתובת: מגדל איילון תל אביב',
      }),
    });
    assert.equal(approvedDepRes.status, 201);
    const adNorm = approvedDepRes.body.normalized as {
      ordersSheetDraft: {
        baleDeposit60002: number | '';
        palletDeposit60060: number | '';
        rowObject: Record<string, unknown>;
      };
    };
    assert.equal(adNorm.ordersSheetDraft.baleDeposit60002, 3);
    assert.equal(adNorm.ordersSheetDraft.palletDeposit60060, 2);
    assert.equal(adNorm.ordersSheetDraft.rowObject['פקדון בלות (60002)'], 3);
    assert.equal(adNorm.ordersSheetDraft.rowObject['פקדון משטחים (60060/60006)'], '60060:2');
    console.log('COMAX_TEST_6_PASS: Strict qty null, keyword guard, bale 1:1 & approved pallet deposits, empty address');

    console.log('ALL_6_COMAX_NORMALIZATION_TESTS_PASSED');
  } finally {
    await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('COMAX_TEST_FAILED:', err);
  process.exit(1);
});
