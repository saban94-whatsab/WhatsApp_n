import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import {
  JULIE_CANONICAL_PHONE,
  JULIE_LINKED_LID,
} from '../src/memory/contact-memory.ts';
import {
  isBlockedIpAddress,
  resolveAndValidateHttpsUrl,
  validateExternalHttpsUrl,
} from '../src/integrations/dynamic-config.ts';
import { resolveSafePath } from '../src/memory/json-atomic.ts';
import { runMuseControlTests } from './muse-control-tests.ts';
import { runWhatsappGroupIntakeTests } from './whatsapp-group-intake-tests.ts';
import { runApprovedReplyTests } from './approved-reply-tests.ts';
import { runBridgeEnvHardeningTests } from './bridge-env-hardening-tests.ts';
import { runOwnerFullReadTests } from './owner-full-read-tests.ts';
import { runHebrewNormalizeIntakeTests } from './hebrew-normalize-intake-tests.ts';
import { runSenderIdentityAlertTests } from './sender-identity-alert-tests.ts';
import { runSingleAlertMetadataTests } from './single-alert-metadata-tests.ts';
import { runTrainingDynamicsTests } from './training-dynamics-tests.ts';
import { runJulieCustodyRulingTests } from './julie-custody-ruling-tests.ts';
import { runPrivacyHygieneRulingTests } from './privacy-hygiene-ruling-tests.ts';
import { runReplyUiV3Tests } from './reply-ui-v3-tests.ts';
import { runApprovedMarkTests } from './approved-mark-tests.ts';

const TEST_SECRET = 'unit-test-secret-token-2026';
const TEST_WEBHOOK_SECRET = 'unit-test-meta-app-secret-2026';

async function jsonRequest(
  baseUrl: string,
  route: string,
  init: RequestInit = {},
  token?: string,
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${route}`, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body, headers: res.headers };
}

function signWebhookBody(rawBody: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('hex')}`;
}

async function runTests(): Promise<void> {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-server-test-'));
  const baseConfig = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    isProd: false,
    dataDir: tempDataDir,
    serverSecret: TEST_SECRET,
    allowUnauthLoopbackDev: false,
    allowedOrigins: ['http://localhost:3000'],
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
    ownerPhone: '972508861080',
    ownerLid: '140901368230048',
    whatsappVerifyToken: 'test-verify-tok',
    whatsappAppSecret: TEST_WEBHOOK_SECRET,
  });

  // Seed a legacy empty-phoneKey record on disk BEFORE server init to verify quarantine without deletion.
  await fs.writeFile(
    path.join(tempDataDir, 'semantic_memory.json'),
    JSON.stringify({
      version: 2,
      entries: [
        {
          id: 'mem_legacy_no_owner',
          text: 'רשומה ישנה ללא בעלים סודי ביותר',
          normalizedText: 'רשומה ישנה ללא בעלים סודי ביותר',
          category: 'personal',
          phoneKey: '',
          tags: ['legacy'],
          embedding: new Array(192).fill(0.05),
          embeddingModel: 'local-ngram-v2',
          source: 'legacy_test',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }),
    'utf8',
  );

  let booted = await bootstrapServer(baseConfig);
  let server = await booted.start();
  let baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Security helpers: path traversal & hardened SSRF protection (IPv4/IPv6/mapped/DNS pinning)
    assert.throws(() => resolveSafePath(tempDataDir, '../../etc/passwd'));

    const blockedUrls = [
      'http://example.com/api',
      'https://user:pass@example.com/api',
      'https://example.com:8443/api',
      'https://localhost/secret',
      'https://sub.localhost/secret',
      'https://127.0.0.1/secret',
      'https://127.1/secret',
      'https://2130706433/secret',
      'https://0x7f000001/secret',
      'https://0177.0.0.1/secret',
      'https://10.0.0.1/internal',
      'https://100.64.0.1/cgnat',
      'https://172.16.0.1/internal',
      'https://192.168.1.1/router',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/secret',
      'https://[::]/secret',
      'https://[fc00::1]/secret',
      'https://[fd12:3456::1]/secret',
      'https://[fe80::1]/secret',
      'https://[::ffff:127.0.0.1]/secret',
      'https://[::ffff:7f00:1]/secret',
      'https://[::ffff:169.254.169.254]/latest/meta-data/',
      'https://[::ffff:a9fe:a9fe]/latest/meta-data/',
      'https://[64:ff9b::127.0.0.1]/secret',
      'https://[2002:7f00:0001::]/secret',
    ];
    for (const bad of blockedUrls) {
      assert.equal(validateExternalHttpsUrl(bad), null, `SSRF URL must be blocked: ${bad}`);
    }
    assert.ok(validateExternalHttpsUrl('https://wts-app-noa.vercel.app/api/noa/config'));
    assert.equal(isBlockedIpAddress('::ffff:7f00:1'), true);
    assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
    assert.equal(isBlockedIpAddress('::ffff:93.184.216.34'), false);
    assert.equal(isBlockedIpAddress('93.184.216.34'), false);

    // DNS resolution validation: reject mixed public + private, reject mapped IPv6, pin public IP
    const mixedDns = await resolveAndValidateHttpsUrl('https://rebind.example.test/cfg', async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
    assert.equal(mixedDns.ok, false);

    const mappedDns = await resolveAndValidateHttpsUrl('https://mapped.example.test/cfg', async () => [
      { address: '::ffff:169.254.169.254', family: 6 },
    ]);
    assert.equal(mappedDns.ok, false);

    const goodDns = await resolveAndValidateHttpsUrl('https://public.example.test/cfg', async () => [
      { address: '93.184.216.34', family: 4 },
    ]);
    assert.equal(goodDns.ok, true);
    if (goodDns.ok) {
      assert.equal(goodDns.target.pinnedAddress, '93.184.216.34');
      assert.equal(goodDns.target.hostname, 'public.example.test');
    }

    // 2. CORS preflight headers (no wildcard, strict origin allowlist)
    const allowedPreflight = await fetch(`${baseUrl}/api/live-snapshot`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Authorization,Accept,Last-Event-ID,ngrok-skip-browser-warning,bypass-tunnel-reminder',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), 'http://localhost:3000');
    assert.notEqual(allowedPreflight.headers.get('access-control-allow-origin'), '*');
    const allowHdrs = allowedPreflight.headers.get('access-control-allow-headers') || '';
    assert.ok(allowHdrs.includes('ngrok-skip-browser-warning'));
    assert.ok(allowHdrs.includes('bypass-tunnel-reminder'));
    assert.ok(allowHdrs.includes('Last-Event-ID'));
    assert.ok(allowHdrs.includes('Accept'));
    assert.equal(allowedPreflight.headers.get('access-control-allow-private-network'), 'true');

    const deniedPreflight = await fetch(`${baseUrl}/api/live-snapshot`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(deniedPreflight.status, 403);

    // 3. Public health endpoints, v71 fields & auth protection
    const h1 = await jsonRequest(baseUrl, '/health');
    assert.equal(h1.status, 200);
    assert.equal(h1.body.ok, true);
    assert.equal(typeof h1.body.isNoaReady, 'boolean');
    assert.equal(typeof h1.body.toolsCount, 'number');
    assert.equal(typeof h1.body.mediaPoolCount, 'number');
    assert.equal(typeof h1.body.configVersion, 'number');
    assert.equal(typeof h1.body.messagesCount, 'number');
    assert.equal(typeof h1.body.chatsCount, 'number');
    assert.equal(typeof h1.body.orderMonitorsCount, 'number');
    assert.equal(typeof h1.body.memoryEngine, 'string');

    const h2 = await jsonRequest(baseUrl, '/api/health');
    assert.equal(h2.status, 200);
    assert.equal(h2.body.version, '3.0.0');

    const qrRes = await jsonRequest(baseUrl, '/api/qr', {}, TEST_SECRET);
    assert.equal(qrRes.status, 200);
    assert.equal(typeof qrRes.body.ready, 'boolean');
    assert.ok('qrDataUrl' in qrRes.body);

    const unauth = await jsonRequest(baseUrl, '/api/contacts');
    assert.equal(unauth.status, 401);

    const wrongToken = await jsonRequest(baseUrl, '/api/contacts', {}, 'bad-token');
    assert.equal(wrongToken.status, 401);

    // 4. Semantic memory isolation: quarantine preserved on disk, strict owner phoneKey, zero cross-user/category leakage
    assert.equal(booted.engine.semanticMemory.quarantinedCount(), 1, 'Legacy no-owner entry must be quarantined');
    const diskRaw = JSON.parse(await fs.readFile(path.join(tempDataDir, 'semantic_memory.json'), 'utf8')) as {
      entries: Array<{ id: string; quarantined?: boolean; legacyNoOwner?: boolean }>;
    };
    assert.ok(
      diskRaw.entries.some((e) => e.id === 'mem_legacy_no_owner' && e.quarantined && e.legacyNoOwner),
      'Legacy record must remain on disk (quarantined, NOT deleted)',
    );

    // Reject save without verified phoneKey even if chatId is supplied
    const saveNoOwner = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-save',
      {
        method: 'POST',
        body: JSON.stringify({
          chatId: '972526596565',
          text: 'אסור לשמור ללא phoneKey מאומת',
          category: 'business',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(saveNoOwner.status, 400);

    // Reject search without verified phoneKey even if chatId is supplied
    const searchNoOwner = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-search',
      {
        method: 'POST',
        body: JSON.stringify({
          chatId: '972526596565',
          query: 'מנוף',
          category: 'business',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(searchNoOwner.status, 400);

    // Save two separate business users and two personal users
    const saveBizA = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-save',
      {
        method: 'POST',
        body: JSON.stringify({
          text: 'הובלת מנוף רמת גן-גבעתיים מק״ט 18075 כוללת פריקה',
          category: 'business',
          phoneKey: '972526596565',
          senderName: 'איתן',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(saveBizA.status, 201);

    const saveBizB = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-save',
      {
        method: 'POST',
        body: JSON.stringify({
          text: 'הובלת מנוף חיפה סודית של לקוח ב',
          category: 'business',
          phoneKey: '972541112233',
          senderName: 'לקוח ב',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(saveBizB.status, 201);

    const savePersonal = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-save',
      {
        method: 'POST',
        body: JSON.stringify({
          text: 'ימי שישי רגישים אצל ג׳ולי — טון רגוע וללא ויכוחים',
          category: 'personal',
          phoneKey: JULIE_CANONICAL_PHONE,
        }),
      },
      TEST_SECRET,
    );
    assert.equal(savePersonal.status, 201);

    // User A sees ONLY User A's business record (flat v71 shape + nested entry)
    const bizSearchA = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-search',
      {
        method: 'POST',
        body: JSON.stringify({
          query: 'מנוף',
          category: 'business',
          phoneKey: '972526596565',
          topK: 5,
        }),
      },
      TEST_SECRET,
    );
    assert.equal(bizSearchA.status, 200);
    assert.equal(bizSearchA.body.count, 1);
    const bizResultsA = bizSearchA.body.results as Array<{ text: string; phoneKey: string; id: string; score: number }>;
    assert.equal(bizResultsA[0].phoneKey, '972526596565');
    assert.ok(bizResultsA[0].text.includes('18075'));
    assert.equal(typeof bizResultsA[0].score, 'number');

    // Cross-category & quarantined legacy search returns 0
    const crossCategorySearch = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-search',
      {
        method: 'POST',
        body: JSON.stringify({
          query: 'מנוף גבעתיים',
          category: 'personal',
          phoneKey: JULIE_CANONICAL_PHONE,
        }),
      },
      TEST_SECRET,
    );
    assert.equal(crossCategorySearch.status, 200);
    assert.equal(crossCategorySearch.body.count, 0);

    const quarantinedSearch = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-search',
      {
        method: 'POST',
        body: JSON.stringify({
          query: 'רשומה ישנה סודי',
          category: 'personal',
          phoneKey: JULIE_CANONICAL_PHONE,
        }),
      },
      TEST_SECRET,
    );
    assert.equal(quarantinedSearch.status, 200);
    assert.equal(quarantinedSearch.body.count, 0, 'Quarantined legacy record must never leak');

    // 5. Contact memory, @lid unification, Julie reconciliation, knowledge inject, & inquiries/resolve array contract
    await jsonRequest(
      baseUrl,
      `/api/contacts/${encodeURIComponent(JULIE_LINKED_LID)}`,
      {
        method: 'POST',
        body: JSON.stringify({ displayName: 'Julie', role: 'family' }),
      },
      TEST_SECRET,
    );
    const reconcile = await jsonRequest(
      baseUrl,
      '/api/contacts/reconcile-julie',
      { method: 'POST' },
      TEST_SECRET,
    );
    assert.equal(reconcile.status, 200);
    const julieContact = reconcile.body.contact as {
      phoneKey: string;
      identity: { isPersonalOnly: boolean; role: string };
      rawIdentifiers: string[];
    };
    assert.equal(julieContact.phoneKey, JULIE_CANONICAL_PHONE);
    assert.equal(julieContact.identity.isPersonalOnly, true);
    assert.equal(julieContact.identity.role, 'family');
    assert.ok(julieContact.rawIdentifiers.includes(JULIE_LINKED_LID));

    // Knowledge inject forces personal category for Julie & rejects empty phoneKey
    const badInject = await jsonRequest(
      baseUrl,
      '/api/knowledge/inject',
      { method: 'POST', body: JSON.stringify({ content: 'ללא טלפון' }) },
      TEST_SECRET,
    );
    assert.equal(badInject.status, 400);

    const julieInject = await jsonRequest(
      baseUrl,
      '/api/knowledge/inject',
      {
        method: 'POST',
        body: JSON.stringify({
          phoneKey: JULIE_CANONICAL_PHONE,
          displayName: 'Julie 🌸',
          scope: 'business', // Should be overridden to personal!
          title: 'הנחיית משפחה',
          content: 'לא לשלוח הצעות מחיר או קומקס',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(julieInject.status, 201);
    assert.equal((julieInject.body.entry as { category: string }).category, 'personal');

    // Inquiries resolve array payload compatibility
    const inq = await booted.engine.monitors.createInquiry({
      phoneKey: JULIE_CANONICAL_PHONE,
      displayName: 'Julie 🌸',
      reason: 'wait_rami',
      summary: 'פנייה לבדיקת איחוד',
      privateForRami: true,
    });
    const resolveArr = await jsonRequest(
      baseUrl,
      '/api/inquiries/resolve',
      {
        method: 'POST',
        body: JSON.stringify({ inquiryIds: [inq.id], phoneKeys: [JULIE_CANONICAL_PHONE], status: 'done' }),
      },
      TEST_SECRET,
    );
    assert.equal(resolveArr.status, 200);
    assert.equal(resolveArr.body.updatedCount, 1);
    assert.equal(resolveArr.body.resolvedCount, 1);

    // Routes update supports menuConfig without wiping routes
    const routesRes = await jsonRequest(
      baseUrl,
      '/api/routes/update',
      {
        method: 'POST',
        body: JSON.stringify({
          menuConfig: {
            routes: [
              { id: 'r1', groupId: '120363134593065960@g.us', label: 'ד.ניב הזמנות', enabled: true },
              { id: 'r2', groupId: '120363151639755211@g.us', label: 'הזמנות', enabled: true },
            ],
          },
          mediaPool: [{ id: 'm1', title: 'מחירון' }],
          version: 72,
        }),
      },
      TEST_SECRET,
    );
    assert.equal(routesRes.status, 200);
    assert.equal(routesRes.body.routesCount, 2);
    assert.equal(routesRes.body.version, 72);

    // Live-snapshot v71 fields
    const snap = await jsonRequest(baseUrl, '/api/live-snapshot?limit=40', {}, TEST_SECRET);
    assert.equal(snap.status, 200);
    assert.equal(typeof snap.body.isNoaReady, 'boolean');
    assert.ok(snap.body.chatMutes && typeof snap.body.chatMutes === 'object');
    assert.ok(Array.isArray(snap.body.inquiries));
    assert.ok(Array.isArray(snap.body.chatSummaries));
    assert.ok(Array.isArray(snap.body.recentMessages));

    // 6. Blocked Harel & groups + circle permissions + Stage 6 unknown unchanged policy
    const harelChat = await jsonRequest(
      baseUrl,
      '/api/chat',
      { method: 'POST', body: JSON.stringify({ phone: '972505227724', text: 'היי נועה' }) },
      TEST_SECRET,
    );
    assert.equal(harelChat.status, 200);
    assert.equal(harelChat.body.blocked, true);

    const harelMemBlocked = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-save',
      {
        method: 'POST',
        body: JSON.stringify({ phoneKey: '972505227724', text: 'חסום', category: 'personal' }),
      },
      TEST_SECRET,
    );
    assert.equal(harelMemBlocked.status, 403);

    const groupChat = await jsonRequest(
      baseUrl,
      '/api/chat',
      { method: 'POST', body: JSON.stringify({ phone: '120363134593065960@g.us', text: 'הודעת קבוצה' }) },
      TEST_SECRET,
    );
    assert.equal(groupChat.status, 200);
    assert.equal(groupChat.body.blocked, true);

    const forbiddenTool = await jsonRequest(
      baseUrl,
      '/api/chat',
      {
        method: 'POST',
        body: JSON.stringify({
          phone: JULIE_CANONICAL_PHONE,
          text: 'בדיקה',
          requestedTools: [{ name: 'manage_task', input: { action: 'list' } }],
        }),
      },
      TEST_SECRET,
    );
    const executed = forbiddenTool.body.toolCallsExecuted as Array<{ tool: string; ok: boolean; error?: string }>;
    assert.equal(executed[0]?.tool, 'manage_task');
    assert.equal(executed[0]?.ok, false);
    assert.equal(executed[0]?.error, 'not_allowed');

    // Stage 6: unknown sender remains blocked from normalize_order (no unapproved policy change)
    const unknownOrderTool = await jsonRequest(
      baseUrl,
      '/api/chat',
      {
        method: 'POST',
        body: JSON.stringify({
          phone: '972599000111',
          text: '10 שקים מלט',
          requestedTools: [{ name: 'normalize_order', input: { text: '10 שקים מלט' } }],
        }),
      },
      TEST_SECRET,
    );
    const unknownExec = unknownOrderTool.body.toolCallsExecuted as Array<{ tool: string; ok: boolean; error?: string }>;
    assert.equal(unknownExec[0]?.tool, 'normalize_order');
    assert.equal(unknownExec[0]?.ok, false);
    assert.equal(unknownExec[0]?.error, 'not_allowed');

    // 7. Webhook HMAC verification & durable atomic idempotency (sequential + concurrent + crash retry + restart)
    const whPayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ profile: { name: 'בדיקת לקוח' } }],
                messages: [
                  { id: 'wamid.TEST_UNIQUE_001', from: '972526596565', text: { body: 'שלום נועה בדיקה' } },
                ],
              },
            },
          ],
        },
      ],
    });

    // Missing signature -> 403
    const whNoSig = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: whPayload,
    });
    assert.equal(whNoSig.status, 403);

    // Invalid signature -> 403
    const whBadSig = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': `sha256=${'0'.repeat(64)}`,
      },
      body: whPayload,
    });
    assert.equal(whBadSig.status, 403);

    // Valid signature + 5 concurrent duplicate deliveries -> EXACTLY 1 processed!
    const validSig = signWebhookBody(whPayload, TEST_WEBHOOK_SECRET);
    const concurrentResponses = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${baseUrl}/api/webhooks/whatsapp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': validSig },
          body: whPayload,
        }).then(async (r) => ({ status: r.status, body: (await r.json()) as { processed: number; results: Array<{ duplicate?: boolean }> } })),
      ),
    );
    const totalProcessed = concurrentResponses.reduce((sum, r) => sum + r.body.processed, 0);
    assert.equal(totalProcessed, 1, 'Concurrent duplicate webhook deliveries must process exactly once');

    // Retry state test: failed -> safely re-acquired; expired lease -> recovered
    const lockFail = await booted.engine.webhookIdempotency.acquire('wamid.RETRY_CASE');
    assert.equal(lockFail.acquired, true);
    await booted.engine.webhookIdempotency.fail('wamid.RETRY_CASE', 'simulated_error');
    const lockRetry = await booted.engine.webhookIdempotency.acquire('wamid.RETRY_CASE');
    assert.equal(lockRetry.acquired, true);
    assert.equal(lockRetry.record.attempts, 2);
    await booted.engine.webhookIdempotency.complete('wamid.RETRY_CASE');
    const lockAfterDone = await booted.engine.webhookIdempotency.acquire('wamid.RETRY_CASE');
    assert.equal(lockAfterDone.acquired, false);
    assert.equal(lockAfterDone.reason, 'already_completed');

    // Expired lease crash recovery
    await booted.engine.webhookIdempotency.acquire('wamid.LEASE_EXPIRED', 1000);
    const activeBlock = await booted.engine.webhookIdempotency.acquire('wamid.LEASE_EXPIRED', 2000);
    assert.equal(activeBlock.acquired, false);
    assert.equal(activeBlock.reason, 'in_progress_active');
    const recovered = await booted.engine.webhookIdempotency.acquire('wamid.LEASE_EXPIRED', 100_000);
    assert.equal(recovered.acquired, true);
    await booted.engine.webhookIdempotency.complete('wamid.LEASE_EXPIRED', 100_100);

    // OrderMonitorStore sourceMessageId deduplication
    const m1 = await booted.engine.monitors.upsertMonitor({
      status: 'pending_rami_approval',
      kind: 'order',
      customerPhone: '972526596565',
      customerName: 'איתן',
      chatId: '972526596565',
      sourceGroupId: '',
      rawRequestText: '10 מלט',
      normalizedLines: [],
      unrecognizedItems: [],
      depositsSummary: '',
      address: '',
      unloadingType: '',
      requestedTime: '',
      sourceMessageId: 'wamid.ORDER_DEDUP_1',
    });
    const m2 = await booted.engine.monitors.upsertMonitor({
      status: 'pending_rami_approval',
      kind: 'order',
      customerPhone: '972526596565',
      customerName: 'איתן',
      chatId: '972526596565',
      sourceGroupId: '',
      rawRequestText: '10 מלט',
      normalizedLines: [],
      unrecognizedItems: [],
      depositsSummary: '',
      address: '',
      unloadingType: '',
      requestedTime: '',
      sourceMessageId: 'wamid.ORDER_DEDUP_1',
    });
    assert.equal(m1.id, m2.id, 'Duplicate sourceMessageId must not create duplicate order monitor');

    // 8. Order normalization regression: metadata strip, 60060, 18075, self-echo, Comax closure
    const orderIngest = await jsonRequest(
      baseUrl,
      '/api/order-monitors/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          senderPhone: '052-659-6565',
          senderName: 'איתן',
          text: [
            '👤 איתן',
            '📱 052-659-6565',
            '174921535742203@lid',
            '10 שקים מלט אפור',
            '1 משטח סבן פקדון 60060',
            '1 הובלת מנוף רמת גן-גבעתיים 18075',
            'כתובת: הרצל 10 רמת גן',
          ].join('\n'),
        }),
      },
      TEST_SECRET,
    );
    assert.equal(orderIngest.status, 201);
    const norm = orderIngest.body.normalized as {
      senderPhone: string;
      lines: Array<{ sku: string; quantity: number }>;
      unrecognizedItems: string[];
      depositsSummary: string;
      transportSummary: string;
    };
    assert.equal(norm.senderPhone, '972526596565');
    assert.equal(norm.unrecognizedItems.length, 0);
    assert.ok(norm.lines.some((l) => l.sku === '10101' && l.quantity === 10));
    assert.ok(norm.lines.some((l) => l.sku === '60060'));
    assert.ok(norm.lines.some((l) => l.sku === '18075'));
    assert.ok(!norm.depositsSummary.includes('60060'), 'Unapproved deposit 60060 must not be billed in approved depositsSummary');
    assert.ok(norm.transportSummary.includes('18075'));

    const selfEcho = await jsonRequest(
      baseUrl,
      '/api/order-monitors/ingest',
      {
        method: 'POST',
        body: JSON.stringify({
          senderPhone: '972526596565',
          text: 'מס׳ לקוח קומקס: 12345\nפריטים מאומתים:\n1. מלט',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(selfEcho.status, 200);
    assert.equal(selfEcho.body.ignored, true);

    const monitorId = (orderIngest.body.monitor as { id: string }).id;
    const comaxRes = await jsonRequest(
      baseUrl,
      `/api/order-monitors/${monitorId}/comax`,
      {
        method: 'POST',
        body: JSON.stringify({ comaxOrderNumber: '6217037', unloadingType: 'מנוף' }),
      },
      TEST_SECRET,
    );
    assert.equal(comaxRes.status, 200);
    assert.equal((comaxRes.body.monitor as { status: string }).status, 'comax_recorded');

    // 9. Daily report, tasks CRUD & webhook GET challenge
    const createdTask = await jsonRequest(
      baseUrl,
      '/api/tasks',
      {
        method: 'POST',
        body: JSON.stringify({ title: 'איסוף מהגן יום שני', kind: 'private', dueTime: '15:00' }),
      },
      TEST_SECRET,
    );
    assert.equal(createdTask.status, 201);
    const taskId = (createdTask.body.task as { id: string }).id;

    const ownerReport = await jsonRequest(
      baseUrl,
      '/api/chat',
      { method: 'POST', body: JSON.stringify({ phone: '972508861080', text: 'תני לי דוח יומי' }) },
      TEST_SECRET,
    );
    assert.equal(ownerReport.status, 200);
    assert.equal(ownerReport.body.blocked, false);
    assert.ok(String(ownerReport.body.reply).includes('סיכום מצב'));

    const whGetRes = await fetch(
      `${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify-tok&hub.challenge=123456`,
    );
    assert.equal(whGetRes.status, 200);
    assert.equal(await whGetRes.text(), '123456');

    // 10. Restart durability: tasks + routes + webhook idempotency survive restart
    await booted.stop();
    booted = await bootstrapServer(baseConfig);
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const tasksAfterRestart = await jsonRequest(baseUrl, '/api/tasks', {}, TEST_SECRET);
    assert.equal(tasksAfterRestart.status, 200);
    const persistedTaskList = tasksAfterRestart.body.tasks as Array<{ id: string }>;
    assert.ok(persistedTaskList.some((t) => t.id === taskId));

    const whReplayAfterRestart = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': validSig },
      body: whPayload,
    });
    assert.equal(whReplayAfterRestart.status, 200);
    const replayJson = (await whReplayAfterRestart.json()) as {
      processed: number;
      results: Array<{ duplicate?: boolean; reason?: string }>;
    };
    assert.equal(replayJson.processed, 0);
    assert.equal(replayJson.results[0]?.duplicate, true);
    assert.equal(replayJson.results[0]?.reason, 'already_completed');

    // Fail-closed check when WHATSAPP_APP_SECRET is unset
    await booted.stop();
    booted = await bootstrapServer({ ...baseConfig, whatsappAppSecret: '' });
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const whNoSecret = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': validSig },
      body: whPayload,
    });
    assert.equal(whNoSecret.status, 503, 'Webhook must fail closed (503) when WHATSAPP_APP_SECRET is unset');

    await runMuseControlTests();
    await runWhatsappGroupIntakeTests();
    await runApprovedReplyTests();
    await runBridgeEnvHardeningTests();
    await runOwnerFullReadTests();
    await runHebrewNormalizeIntakeTests();
    await runSenderIdentityAlertTests();
    await runSingleAlertMetadataTests();
    await runTrainingDynamicsTests();
    await runJulieCustodyRulingTests();
    await runPrivacyHygieneRulingTests();
    await runReplyUiV3Tests();
    await runApprovedMarkTests();

    console.log('ALL_NOA_SERVER_TESTS_PASSED');
  } finally {
    await booted.stop();
    await fs.rm(tempDataDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('NOA_SERVER_TESTS_FAILED:', err);
  process.exit(1);
});
