import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import { JULIE_CANONICAL_PHONE } from '../src/memory/contact-memory.ts';
import { FORBIDDEN_BRIDGE_KEYS } from '../src/integrations/bridge-privacy-filter.ts';

const ADMIN_SECRET = 'muse-test-admin-secret-2026';
const BRIDGE_TOKEN = 'muse-test-readonly-bridge-token-2026-secure';
const WRITE_TOKEN = 'muse-test-control-write-token-2026';
const RAMI_PHONE = '+972508861080';

function assertNoForbiddenKeys(obj: unknown, trail = 'root'): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => assertNoForbiddenKeys(item, `${trail}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    assert.ok(!FORBIDDEN_BRIDGE_KEYS.has(k), `Forbidden key "${k}" leaked at ${trail}`);
    assertNoForbiddenKeys(v, `${trail}.${k}`);
  }
}

export async function runMuseControlTests(): Promise<void> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-muse-control-test-'));
  const config = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    isProd: false,
    dataDir: tempDir,
    serverSecret: ADMIN_SECRET,
    bridgeReadOnlyToken: BRIDGE_TOKEN,
    controlWriteToken: WRITE_TOKEN,
    allowUnauthLoopbackDev: false,
    allowedOrigins: ['http://localhost:3000'],
    ownerPhone: '972508861080',
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
  });

  const mockBridge = {
    connected: true,
    getStatus() {
      return {
        connected: this.connected,
        mode: 'external_bridge' as const,
        qrAvailable: false,
        lastError: '',
      };
    },
    getQrCode() {
      return null;
    },
    async sendText() {
      return { ok: false, error: 'disabled_in_test' };
    },
  };

  let booted = await bootstrapServer(config, { bridge: mockBridge });
  let server = await booted.start();
  let addr = server.address() as AddressInfo;
  assert.equal(addr.address, '127.0.0.1', 'Server must bind locally to 127.0.0.1');
  let baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Seed personal/family + business data to verify strict privacy filtering on /bridge/v1/*
    await booted.engine.contacts.upsert({
      phoneKey: JULIE_CANONICAL_PHONE,
      displayName: 'Julie',
      isMom: true,
      role: 'family',
      personal_context: {
        relationshipNotes: 'הערה משפחתית סודית',
        preferences: 'טון עדין',
        toneRules: 'ללא ויכוחים',
      },
      turn: { role: 'user', text: 'שיחה אישית על ניל ואדל', timestamp: new Date().toISOString() },
    });

    await booted.engine.monitors.createInquiry({
      phoneKey: JULIE_CANONICAL_PHONE,
      displayName: 'Julie',
      reason: 'family',
      summary: 'פנייה משפחתית סודית על משמורת',
      privateForRami: true,
    });
    await booted.engine.monitors.createInquiry({
      phoneKey: '972521234567',
      displayName: 'דוד קבלן',
      reason: 'stock_check',
      summary: 'מתי מגיעה אספקת בלוקים לאתר הרצל 10',
      privateForRami: false,
    });

    await booted.engine.tasks.create({ title: 'משימה פרטית עם הילדים', kind: 'private' });
    await booted.engine.tasks.create({ title: 'בדיקת מלאי מלט בבוקר', kind: 'work' });

    // Outbound message sent to Rami containing a personal/family summary — MUST be blocked from bridge!
    await booted.engine.monitors.appendMessage({
      chatId: '972508861080',
      phoneKey: '972508861080',
      role: 'assistant',
      text: 'סיכום אישי: שיחה עם ג׳ולי לגבי הילדים ניל ואדל',
      senderName: 'נועה AI',
      direction: 'outbound',
    });
    // Normal business message — MUST appear with masked phone!
    await booted.engine.monitors.appendMessage({
      chatId: '972521234567',
      phoneKey: '972521234567',
      role: 'user',
      text: 'צריך בלה חול למחר, הטלפון שלי 052-123-4567',
      senderName: 'דוד קבלן',
      direction: 'inbound',
    });

    // 2. Unauthenticated bridge request -> 401
    const noAuthHealth = await fetch(`${baseUrl}/bridge/v1/health`);
    assert.equal(noAuthHealth.status, 401, 'Bridge without token must return 401');

    // 3. Non-GET/HEAD method on bridge -> 405
    const postBridge = await fetch(`${baseUrl}/bridge/v1/snapshot`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    assert.equal(postBridge.status, 405, 'Bridge must reject non-GET/HEAD methods with 405');

    // 4. Bridge read-only token on /api/send -> 403
    const bridgeSendAttempt = await fetch(`${baseUrl}/api/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${BRIDGE_TOKEN}`,
      },
      body: JSON.stringify({ to: '972521234567', text: 'אסור לשלוח' }),
    });
    assert.equal(bridgeSendAttempt.status, 403, 'Bridge token must get 403 on /api/send');

    // 5. Bridge read-only token on /api/control/corrections -> 403
    const bridgeControlAttempt = await fetch(`${baseUrl}/api/control/corrections`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${BRIDGE_TOKEN}`,
      },
      body: JSON.stringify({ targetId: 'ord_1', originalText: 'test' }),
    });
    assert.equal(bridgeControlAttempt.status, 403, 'Bridge token must get 403 on /api/control/corrections');

    // 6. All 9 required read-only bridge endpoints return 200 and pass privacy verification
    const endpoints = [
      '/bridge/v1/health',
      '/bridge/v1/snapshot',
      '/bridge/v1/exceptions',
      '/bridge/v1/order-monitors',
      '/bridge/v1/inquiries',
      '/bridge/v1/tasks',
      '/bridge/v1/catalog',
      '/bridge/v1/ituran',
      '/bridge/v1/daily-report',
    ];
    for (const ep of endpoints) {
      const r = await fetch(`${baseUrl}${ep}`, {
        headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
      });
      assert.equal(r.status, 200, `${ep} should return 200`);
      const json = (await r.json()) as Record<string, unknown>;
      assert.equal(json.readOnly, true, `${ep} must report readOnly=true`);
      assert.equal(json.personalDataFiltered, true, `${ep} must verify personalDataFiltered=true`);
      assertNoForbiddenKeys(json, ep);
    }

    // 7. Deep snapshot privacy assertions
    const snapRes = await fetch(`${baseUrl}/bridge/v1/snapshot`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    const snapJson = (await snapRes.json()) as Record<string, unknown>;
    const snapSerialized = JSON.stringify(snapJson);
    assert.ok(!snapSerialized.includes('ג׳ולי'), 'Snapshot must block Julie');
    assert.ok(!snapSerialized.includes('משמורת'), 'Snapshot must block personal inquiries');
    assert.ok(!snapSerialized.includes('משימה פרטית'), 'Snapshot must block private tasks');
    assert.ok(!snapSerialized.includes('סיכום אישי'), 'Snapshot must block outbound personal summaries to Rami');
    assert.ok(!snapSerialized.includes('052-123-4567'), 'Snapshot must mask full phone numbers');
    assert.ok(!snapSerialized.includes('972508861080'), 'Snapshot must not expose Rami full phone');
    assert.ok(snapSerialized.includes('בדיקת מלאי מלט בבוקר'), 'Snapshot must keep work tasks');
    assert.ok(snapSerialized.includes('אספקת בלוקים'), 'Snapshot must keep business inquiries');

    // 8. Cement regression test: "5 שקי מלט 42.5, הוד השרון"
    const cementNorm = booted.engine.normalizer.normalize({
      text: '5 שקי מלט 42.5, הוד השרון',
      senderPhone: '972521234567',
      senderName: 'בדיקת מלט',
    });
    assert.equal(cementNorm.lines.length, 1, 'Cement input must produce 1 product line, no extra transport line');
    const cLine = cementNorm.lines[0];
    assert.equal(cLine.normalized_desc, 'מלט', 'Product must be normalized as מלט');
    assert.equal(cLine.qty, 5, 'Qty must be 5');
    assert.equal(cLine.unit, 'שק', 'Unit must be שק');
    assert.equal(cLine.sku, null, 'Cement 42.5 SKU must NOT be auto-approved');
    assert.equal(cLine.status, 'MANUAL_REVIEW', 'Cement 42.5 must be MANUAL_REVIEW');
    assert.equal(cementNorm.transportSummary, '', 'NO transport line allowed');
    assert.equal(cementNorm.address, '', 'City alone without street must remain missing');

    // 9. Control corrections: NEVER applied before explicit Rami approval; bare "כן" rejected; explicit ID applies ONLY that monitor!
    const monA = await booted.engine.monitors.upsertMonitor({
      status: 'needs_approval',
      kind: 'order',
      customerPhone: '972521234567',
      customerName: 'לקוח א',
      chatId: '972521234567',
      sourceGroupId: 'grp_orders',
      rawRequestText: '5 שקי מלט 42.5, הוד השרון',
      normalizedLines: cementNorm.lines,
      unrecognizedItems: cementNorm.unrecognizedItems,
      depositsSummary: '',
      address: '',
      unloadingType: '',
      requestedTime: '',
    });
    const monB = await booted.engine.monitors.upsertMonitor({
      status: 'needs_approval',
      kind: 'order',
      customerPhone: '972529998888',
      customerName: 'לקוח ב',
      chatId: '972529998888',
      sourceGroupId: 'grp_orders',
      rawRequestText: '5 שקי מלט 42.5, רעננה',
      normalizedLines: [ { ...cLine } ],
      unrecognizedItems: ['5 שקי מלט 42.5, רעננה'],
      depositsSummary: '',
      address: '',
      unloadingType: '',
      requestedTime: '',
    });

    const proposeRes = await fetch(`${baseUrl}/api/control/corrections`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${WRITE_TOKEN}`,
      },
      body: JSON.stringify({
        source: 'claude_control',
        type: 'normalization',
        targetId: monA.id,
        originalText: '5 שקי מלט 42.5, הוד השרון',
        previousNormalization: { sku: null, qty: 5, unit: 'שק' },
        proposedNormalization: { lineNumber: 1, sku: '10101', productName: 'מלט פורטלנד 25 ק״ג (אפור)', qty: 5, unit: 'שק' },
        reason: 'אימות סוג מלט מול לקוח',
      }),
    });
    assert.equal(proposeRes.status, 201);
    const propBody = (await proposeRes.json()) as { record: { id: string; status: string } };
    assert.equal(propBody.record.status, 'PROPOSED');
    const corrId = propBody.record.id;

    // Attempt apply before approval -> 403
    const earlyApply = await fetch(`${baseUrl}/api/control/corrections/${corrId}/apply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WRITE_TOKEN}` },
    });
    assert.equal(earlyApply.status, 403, 'Must refuse apply before Rami approval');
    assert.equal(booted.engine.monitors.getMonitor(monA.id)?.normalizedLines[0].sku, null);

    // Send bare "כן" on Rami's private control channel -> MUST be rejected!
    const vagueYes = await booted.engine.orchestrator.handleMessage({
      requestId: 'req_vague_yes',
      phone: RAMI_PHONE,
      text: 'כן',
    });
    assert.ok(vagueYes.reply.includes('corr_'), 'Bare כן must ask for explicit correction ID');
    assert.equal(booted.engine.controlCorrections.get(corrId)?.status, 'PROPOSED');

    // Send explicit approval referencing exact corrId from +972508861080 -> applies ONLY to monA!
    const explicitApproval = await booted.engine.orchestrator.handleMessage({
      requestId: 'req_explicit_approve',
      phone: RAMI_PHONE,
      text: `מאשר ${corrId}`,
      sourceMessageId: 'wa_rami_approve_1',
    });
    assert.ok(explicitApproval.reply.includes('APPLIED'));
    assert.equal(booted.engine.controlCorrections.get(corrId)?.status, 'APPLIED');
    assert.equal(booted.engine.monitors.getMonitor(monA.id)?.normalizedLines[0].sku, '10101', 'Approved correction applied to monA');
    assert.equal(booted.engine.monitors.getMonitor(monB.id)?.normalizedLines[0].sku, null, 'monB MUST remain untouched');

    // 10. Chameleon context simulation from +972508861080 does not block tests
    const chameleonRes = await booted.engine.orchestrator.handleMessage({
      requestId: 'req_chameleon',
      phone: RAMI_PHONE,
      text: 'הקשר מוצהר: לקוח חוזר',
    });
    assert.equal(chameleonRes.blocked, false);
    assert.ok(chameleonRes.reply.includes('לקוח חוזר'));

    // 11. Redacted audit log check (no secrets, no full phone)
    const auditRes = await fetch(`${baseUrl}/api/control/audit`, {
      headers: { Authorization: `Bearer ${WRITE_TOKEN}` },
    });
    assert.equal(auditRes.status, 200);
    const auditRaw = await auditRes.text();
    assert.ok(!auditRaw.includes(ADMIN_SECRET));
    assert.ok(!auditRaw.includes(BRIDGE_TOKEN));
    assert.ok(!auditRaw.includes(WRITE_TOKEN));
    assert.ok(!auditRaw.includes('972508861080'));
    assert.ok(!auditRaw.includes('+972508861080'));

    // 12. Business Events endpoint acceptance tests
    // 12a. Unauthenticated -> 401
    const noAuthEvents = await fetch(`${baseUrl}/bridge/v1/business-events`);
    assert.equal(noAuthEvents.status, 401, 'business-events without token must return 401');

    // 12b. POST -> 405
    const postEvents = await fetch(`${baseUrl}/bridge/v1/business-events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    assert.equal(postEvents.status, 405, 'POST business-events must return 405');

    // 12c. Invalid cursor -> 400
    const badCursorRes = await fetch(`${baseUrl}/bridge/v1/business-events?cursor=not_a_valid_cursor!`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    assert.equal(badCursorRes.status, 400, 'Invalid cursor must return 400');

    // 12d. Initial read returns business events ONLY (no Julie, no personal summaries, no full phones)
    const evRes1 = await fetch(`${baseUrl}/bridge/v1/business-events?limit=50`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    assert.equal(evRes1.status, 200);
    const evBody1 = (await evRes1.json()) as {
      ok: boolean;
      readOnly: boolean;
      personalDataFiltered: boolean;
      count: number;
      nextCursor: string | null;
      events: Array<Record<string, unknown>>;
    };
    assert.equal(evBody1.readOnly, true);
    assert.equal(evBody1.personalDataFiltered, true);
    assert.ok(evBody1.count >= 1, 'Expected business inquiry/order events');
    assert.ok(evBody1.nextCursor, 'Expected nextCursor');
    const evRaw1 = JSON.stringify(evBody1);
    assert.ok(!evRaw1.includes('ג׳ולי'), 'business-events must block Julie');
    assert.ok(!evRaw1.includes('משמורת'), 'business-events must block personal inquiries');
    assert.ok(!evRaw1.includes('סיכום אישי'), 'business-events must block outbound personal summaries to Rami');
    assert.ok(!evRaw1.includes('052-123-4567'), 'business-events must mask full phones');
    assert.ok(!evRaw1.includes('972521234567'), 'business-events must mask raw chat ids');
    assertNoForbiddenKeys(evBody1, 'business-events');

    // 12e. Management inquiry (Vered Idelson) tagged scope: "management"
    const veredInq = await booted.engine.monitors.createInquiry({
      phoneKey: '972527776655',
      displayName: 'ורד אידלסון',
      reason: 'audit',
      summary: 'בקרת תעודת משלוח ופיקדון בלה',
      privateForRami: false,
    });
    const evRes2 = await fetch(`${baseUrl}/bridge/v1/business-events?cursor=${encodeURIComponent(evBody1.nextCursor!)}&limit=50`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    const evBody2 = (await evRes2.json()) as {
      count: number;
      nextCursor: string | null;
      events: Array<{ eventId: string; type: string; scope: string; sourceId: string; phoneMasked: string }>;
    };
    assert.equal(evBody2.count, 1, 'Only new Vered inquiry should appear after cursor');
    assert.equal(evBody2.events[0].type, 'business_inquiry_created');
    assert.equal(evBody2.events[0].scope, 'management');
    assert.equal(evBody2.events[0].sourceId, veredInq.id);
    assert.equal(evBody2.events[0].phoneMasked, '•••6655');

    // 12f. Repeat call with nextCursor returns 0 duplicates
    const evResDup = await fetch(`${baseUrl}/bridge/v1/business-events?cursor=${encodeURIComponent(evBody2.nextCursor!)}&limit=50`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    const evBodyDup = (await evResDup.json()) as { count: number };
    assert.equal(evBodyDup.count, 0, 'Repeat poll with nextCursor must return 0 duplicates');

    // 12g. Status change generates ONE new update event with a new stable eventId
    await booted.engine.monitors.resolveInquiries({ id: veredInq.id, note: 'נבדק ואושר' });
    const evResUpd = await fetch(`${baseUrl}/bridge/v1/business-events?cursor=${encodeURIComponent(evBody2.nextCursor!)}&limit=50`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    const evBodyUpd = (await evResUpd.json()) as {
      count: number;
      nextCursor: string | null;
      events: Array<{ eventId: string; type: string; sourceId: string }>;
    };
    assert.equal(evBodyUpd.count, 1);
    assert.equal(evBodyUpd.events[0].type, 'business_inquiry_updated');
    assert.equal(evBodyUpd.events[0].sourceId, veredInq.id);
    assert.notEqual(evBodyUpd.events[0].eventId, evBody2.events[0].eventId);

    // 12h. WhatsApp disconnect -> 1 event; reconnect -> 1 event; global mute -> 1 event
    mockBridge.connected = false;
    const evResDisc = await fetch(`${baseUrl}/bridge/v1/business-events?cursor=${encodeURIComponent(evBodyUpd.nextCursor!)}&limit=50`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    const evBodyDisc = (await evResDisc.json()) as {
      count: number;
      nextCursor: string | null;
      events: Array<{ type: string }>;
    };
    assert.equal(evBodyDisc.count, 1);
    assert.equal(evBodyDisc.events[0].type, 'whatsapp_disconnected');

    mockBridge.connected = true;
    const evResRec = await fetch(`${baseUrl}/bridge/v1/business-events?cursor=${encodeURIComponent(evBodyDisc.nextCursor!)}&limit=50`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    const evBodyRec = (await evResRec.json()) as {
      count: number;
      nextCursor: string | null;
      events: Array<{ type: string }>;
    };
    assert.equal(evBodyRec.count, 1);
    assert.equal(evBodyRec.events[0].type, 'whatsapp_reconnected');

    // 12i. Server restart preserves cursor & produces zero duplicates!
    const savedCursor = evBodyRec.nextCursor!;
    await booted.stop();
    booted = await bootstrapServer(config, { bridge: mockBridge });
    server = await booted.start();
    addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const evResAfterRestart = await fetch(`${baseUrl}/bridge/v1/business-events?cursor=${encodeURIComponent(savedCursor)}&limit=50`, {
      headers: { Authorization: `Bearer ${BRIDGE_TOKEN}` },
    });
    assert.equal(evResAfterRestart.status, 200);
    const evBodyAfterRestart = (await evResAfterRestart.json()) as { count: number };
    assert.equal(evBodyAfterRestart.count, 0, 'Cursor must continue seamlessly after server restart with zero duplicates');

    // 12j. Fail-closed check when bridge token is shorter than 32 chars -> 503
    await booted.stop();
    booted = await bootstrapServer({ ...config, bridgeReadOnlyToken: 'too-short-token' }, { bridge: mockBridge });
    server = await booted.start();
    addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    const shortTokenRes = await fetch(`${baseUrl}/bridge/v1/business-events`, {
      headers: { Authorization: 'Bearer too-short-token' },
    });
    assert.equal(shortTokenRes.status, 503, 'Bridge token shorter than 32 chars must fail closed with 503');

    console.log('ALL_MUSE_CONTROL_TESTS_PASSED');
  } finally {
    await booted.stop();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}
