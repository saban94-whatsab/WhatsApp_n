import assert from 'node:assert/strict';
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
import { validateExternalHttpsUrl } from '../src/integrations/dynamic-config.ts';
import { resolveSafePath } from '../src/memory/json-atomic.ts';

const TEST_SECRET = 'unit-test-secret-token-2026';

async function jsonRequest(
  baseUrl: string,
  route: string,
  init: RequestInit = {},
  token?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${route}`, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

async function runTests(): Promise<void> {
  const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-server-test-'));
  const config = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    nodeEnv: 'test',
    isProd: false,
    dataDir: tempDataDir,
    serverSecret: TEST_SECRET,
    allowUnauthLoopbackDev: false,
    brainProvider: 'local',
    geminiApiKey: '',
    anthropicApiKey: '',
    ownerPhone: '972508861080',
    ownerLid: '140901368230048',
    whatsappVerifyToken: 'test-verify-tok',
  });

  let booted = await bootstrapServer(config);
  let server = await booted.start();
  let baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // 1. Security helpers: path traversal & SSRF protection
    assert.throws(() => resolveSafePath(tempDataDir, '../../etc/passwd'));
    assert.equal(validateExternalHttpsUrl('http://example.com/api'), null);
    assert.equal(validateExternalHttpsUrl('https://127.0.0.1/secret'), null);
    assert.equal(validateExternalHttpsUrl('https://169.254.169.254/latest/meta-data/'), null);
    assert.ok(validateExternalHttpsUrl('https://wts-app-noa.vercel.app/api/noa/config'));

    // 2. Public health endpoints & auth protection
    const h1 = await jsonRequest(baseUrl, '/health');
    assert.equal(h1.status, 200);
    assert.equal(h1.body.ok, true);

    const h2 = await jsonRequest(baseUrl, '/api/health');
    assert.equal(h2.status, 200);
    assert.equal(h2.body.version, '3.0.0');

    const unauth = await jsonRequest(baseUrl, '/api/contacts');
    assert.equal(unauth.status, 401);

    const wrongToken = await jsonRequest(baseUrl, '/api/contacts', {}, 'bad-token');
    assert.equal(wrongToken.status, 401);

    // 3. Semantic memory save/search + Hebrew normalization + category isolation
    const saveBiz = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-save',
      {
        method: 'POST',
        body: JSON.stringify({
          text: 'הובלת מנוף רמת גן-גבעתיים מק״ט 18075 כוללת פריקה',
          category: 'business',
          phoneKey: '972526596565',
        }),
      },
      TEST_SECRET,
    );
    assert.equal(saveBiz.status, 201);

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

    const bizSearch = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-search',
      {
        method: 'POST',
        body: JSON.stringify({ query: 'מנוף גבעתיים', category: 'business' }),
      },
      TEST_SECRET,
    );
    assert.equal(bizSearch.status, 200);
    assert.ok(Number(bizSearch.body.count) >= 1);

    const crossCategorySearch = await jsonRequest(
      baseUrl,
      '/api/memory/semantic-search',
      {
        method: 'POST',
        body: JSON.stringify({ query: 'מנוף גבעתיים', category: 'personal' }),
      },
      TEST_SECRET,
    );
    assert.equal(crossCategorySearch.status, 200);
    assert.equal(crossCategorySearch.body.count, 0, 'Business memory must never leak into personal category');

    // 4. Contact memory, @lid unification & Julie reconciliation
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

    // 5. Hard block on Harel and unsolicited groups
    const harelChat = await jsonRequest(
      baseUrl,
      '/api/chat',
      {
        method: 'POST',
        body: JSON.stringify({ phone: '972505227724', text: 'היי נועה' }),
      },
      TEST_SECRET,
    );
    assert.equal(harelChat.status, 200);
    assert.equal(harelChat.body.blocked, true);

    const groupChat = await jsonRequest(
      baseUrl,
      '/api/chat',
      {
        method: 'POST',
        body: JSON.stringify({ phone: '120363134593065960@g.us', text: 'הודעת קבוצה' }),
      },
      TEST_SECRET,
    );
    assert.equal(groupChat.status, 200);
    assert.equal(groupChat.body.blocked, true);

    // 6. Circle permission denial: personal contact cannot run owner tools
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
    assert.equal(forbiddenTool.status, 200);
    const executed = forbiddenTool.body.toolCallsExecuted as Array<{ tool: string; ok: boolean; error?: string }>;
    assert.equal(executed[0]?.tool, 'manage_task');
    assert.equal(executed[0]?.ok, false);
    assert.equal(executed[0]?.error, 'not_allowed');

    // 7. Order normalization: metadata strip, deposit 60060, crane 18075, self-echo prevention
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
    assert.equal(norm.unrecognizedItems.length, 0, 'Metadata lines must be stripped from unrecognized items');
    assert.ok(norm.lines.some((l) => l.sku === '10101' && l.quantity === 10));
    assert.ok(norm.lines.some((l) => l.sku === '60060'));
    assert.ok(norm.lines.some((l) => l.sku === '18075'));
    assert.ok(norm.depositsSummary.includes('60060'));
    assert.ok(norm.transportSummary.includes('18075'));

    // Self-echo loop guard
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

    // Comax closure updates monitor & resolves unrecognized items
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

    // 8. Owner daily report & task CRUD + persistence across server restart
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
      {
        method: 'POST',
        body: JSON.stringify({ phone: '972508861080', text: 'תני לי דוח יומי' }),
      },
      TEST_SECRET,
    );
    assert.equal(ownerReport.status, 200);
    assert.equal(ownerReport.body.blocked, false);
    assert.ok(String(ownerReport.body.reply).includes('סיכום מצב'));

    // Webhook verification challenge
    const whRes = await fetch(
      `${baseUrl}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify-tok&hub.challenge=123456`,
    );
    assert.equal(whRes.status, 200);
    assert.equal(await whRes.text(), '123456');

    // Restart server & verify atomic persistence survived restart
    await booted.stop();
    booted = await bootstrapServer(config);
    server = await booted.start();
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const tasksAfterRestart = await jsonRequest(baseUrl, '/api/tasks', {}, TEST_SECRET);
    assert.equal(tasksAfterRestart.status, 200);
    const persistedTaskList = tasksAfterRestart.body.tasks as Array<{ id: string }>;
    assert.ok(persistedTaskList.some((t) => t.id === taskId), 'Task must persist across restart');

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
