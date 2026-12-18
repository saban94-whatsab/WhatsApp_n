import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';
import { BrainProviderRouter } from '../src/brain/provider-router.ts';
import { runBrainLoop } from '../src/brain/brain-loop.ts';
import { AllProvidersFailedError, classifyAiError, parseRetryAfterMs, ProviderHttpError } from '../src/brain/resilience.ts';
import { SemanticMemoryStore } from '../src/memory/semantic-store.ts';
import { BrainToolRegistry } from '../src/tools/registry.ts';
import { routeIntent } from '../src/core/intent-router.ts';

async function runResilienceSimulations(): Promise<void> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-resilience-test-'));
  try {
    const baseCfg = loadServerConfig({
      port: 0,
      host: '127.0.0.1',
      nodeEnv: 'test',
      isProd: false,
      dataDir: tempDir,
      serverSecret: 'resilience-test-secret',
      allowUnauthLoopbackDev: false,
      brainProvider: 'gemini',
      geminiApiKey: 'sim-key',
      geminiModel: 'gemini-4-hydrogen',
      anthropicApiKey: 'sim-claude-key',
      claudeModel: 'claude-sonnet-4-5',
      ownerPhone: '972508861080',
      whatsappVerifyToken: 'sim-verify',
      whatsappAppSecret: 'sim-app-secret',
    });

    const semanticMemory = new SemanticMemoryStore({ dataDir: tempDir });
    await semanticMemory.init();

    // --- Simulation 1: Gemini available ---
    {
      const router = new BrainProviderRouter(baseCfg, {
        gemini: {
          createInteractionFn: async () => ({
            steps: [{ type: 'text', text: 'תשובה תקינה מג׳מיני' }],
          }),
        },
        claude: { fetchFn: async () => { throw new Error('Should not be called'); } },
      });
      const res = await router.generate({
        systemPrompt: 'sys',
        history: [],
        userMessage: 'שלום',
        tools: [],
      });
      assert.equal(res.provider, 'gemini');
      assert.equal(res.text, 'תשובה תקינה מג׳מיני');
      assert.equal(res.fallbackUsed, false);
      assert.equal(res.retryAttempts, 0);
      console.log('SIM_1_PASS: Gemini available');
    }

    // --- Simulation 2: Gemini returns HTTP 503 UNAVAILABLE twice then succeeds on attempt 3 ---
    {
      let calls = 0;
      const recordedDelays: number[] = [];
      const logs: string[] = [];
      const router = new BrainProviderRouter(baseCfg, {
        gemini: {
          retry: {
            maxRetries: 2,
            baseDelayMs: 200,
            maxDelayMs: 2000,
            randomFn: () => 0.5,
            sleepFn: async (ms) => { recordedDelays.push(ms); },
            onLog: (evt) => logs.push(`${evt.attempt}/${evt.maxAttempts}:${evt.outcome}:${evt.status ?? ''}`),
          },
          createInteractionFn: async () => {
            calls += 1;
            if (calls <= 2) {
              throw new ProviderHttpError('Service UNAVAILABLE', 503);
            }
            return { steps: [{ type: 'text', text: 'התאוששות אחרי 503' }] };
          },
        },
        claude: { fetchFn: async () => { throw new Error('Claude should not run when Gemini recovers'); } },
      });
      const res = await router.generate({
        systemPrompt: 'sys',
        history: [],
        userMessage: 'בדיקה',
        tools: [],
      });
      assert.equal(calls, 3);
      assert.equal(recordedDelays.length, 2);
      assert.ok(recordedDelays[1] > recordedDelays[0], 'Exponential backoff must increase delay');
      assert.equal(res.provider, 'gemini');
      assert.equal(res.retryAttempts, 2);
      assert.equal(res.fallbackUsed, false);
      assert.ok(logs.some((l) => l.includes('retry:503')));
      assert.ok(logs.some((l) => l.includes('success:200')));
      console.log(`SIM_2_PASS: Gemini 503 recovery (calls=${calls}, delays=${JSON.stringify(recordedDelays)})`);
    }

    // --- Simulation 3: Gemini returns HTTP 429 RESOURCE_EXHAUSTED with Retry-After ---
    {
      assert.equal(parseRetryAfterMs('2'), 2000);
      assert.equal(classifyAiError(new Error('429 RESOURCE_EXHAUSTED')).kind, 'rate_limit_429');
      let calls = 0;
      const delays: number[] = [];
      const router = new BrainProviderRouter(baseCfg, {
        gemini: {
          retry: {
            maxRetries: 2,
            baseDelayMs: 200,
            maxDelayMs: 5000,
            sleepFn: async (ms) => { delays.push(ms); },
            onLog: () => {},
          },
          createInteractionFn: async () => {
            calls += 1;
            if (calls === 1) {
              throw new ProviderHttpError('RESOURCE_EXHAUSTED quota exceeded', 429, '2');
            }
            return { steps: [{ type: 'text', text: 'הצלחה אחרי 429' }] };
          },
        },
        claude: { fetchFn: async () => { throw new Error('Should not be called'); } },
      });
      const res = await router.generate({
        systemPrompt: 'sys',
        history: [],
        userMessage: 'בדיקה 429',
        tools: [],
      });
      assert.equal(calls, 2);
      assert.equal(delays[0], 2000, 'Retry-After header (2s -> 2000ms) must be respected');
      assert.equal(res.text, 'הצלחה אחרי 429');
      console.log(`SIM_3_PASS: Gemini 429 Retry-After respected (delay=${delays[0]}ms)`);
    }

    // --- Simulation 4: Gemini fails (503 exhausted) -> Claude fallback preserves context & never double-executes tool ---
    {
      const registry = new BrainToolRegistry();
      let businessToolCalls = 0;
      registry.register(
        {
          name: 'normalize_order',
          description: 'Test order tool',
          properties: { text: { type: 'string', description: 'order' } },
          required: ['text'],
          allowedCircles: ['owner', 'customer'],
        },
        async () => {
          businessToolCalls += 1;
          return { ok: true, orderId: 'ORD-SIM-1' };
        },
      );

      let claudeReceivedHistory = false;
      let claudeTurn = 0;
      const router = new BrainProviderRouter(baseCfg, {
        gemini: {
          retry: { maxRetries: 1, baseDelayMs: 50, sleepFn: async () => {}, onLog: () => {} },
          createInteractionFn: async () => {
            throw new ProviderHttpError('UNAVAILABLE', 503);
          },
        },
        claude: {
          retry: { maxRetries: 0, sleepFn: async () => {}, onLog: () => {} },
          fetchFn: async (_url, init) => {
            const body = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ content: string }> };
            claudeReceivedHistory = Boolean(body.messages?.some((m) => String(m.content).includes('הודעה קודמת חשובה')));
            claudeTurn += 1;
            if (claudeTurn === 1) {
              return new Response(
                JSON.stringify({
                  content: [
                    { type: 'tool_use', id: 'tu1', name: 'normalize_order', input: { text: '10 מלט' } },
                  ],
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
              );
            }
            if (claudeTurn === 2) {
              // Simulate duplicate tool_use request for exact same business call
              return new Response(
                JSON.stringify({
                  content: [
                    { type: 'tool_use', id: 'tu2', name: 'normalize_order', input: { text: '10 מלט' } },
                  ],
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
              );
            }
            return new Response(
              JSON.stringify({
                content: [{ type: 'text', text: 'מענה מלא מקלוד תוך שמירת הקשר' }],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          },
        },
      });

      const out = await runBrainLoop({
        input: {
          requestId: 'sim4',
          userMessage: 'תמשיכי את ההזמנה',
          circle: 'owner',
          phoneKey: '972508861080',
          chatId: '972508861080',
          contactName: 'ראמי',
          contactDoc: {
            ownerId: 'owner',
            phoneKey: '972508861080',
            rawIdentifiers: ['972508861080'],
            identity: {
              phoneKey: '972508861080',
              rawIdentifiers: ['972508861080'],
              displayName: 'ראמי',
              role: 'owner',
              tier: 'OWNER',
              isMom: false,
              isFriend: false,
              isHarel: false,
              isPersonalOnly: false,
            },
            business_context: { customerNo: '', companyName: '', sites: [], defaultUnloading: '', preferredBranch: '', openOrdersSummary: '', lastOrderAt: '' },
            personal_context: { relationshipNotes: '', preferences: '', toneRules: '', lastPersonalNoteAt: '' },
            conversation_state: { stage: 'ROOT', lastIntent: '', sharedLocation: null, lastSeenAt: '', messageCount: 1, muted: false },
            recent_turns: [{ role: 'user', text: 'הודעה קודמת חשובה', timestamp: new Date().toISOString() }],
            createdAt: '',
            updatedAt: '',
          },
          isGroup: false,
          maxRounds: 4,
        },
        router,
        registry,
        semanticMemory,
      });

      assert.equal(out.provider, 'claude');
      assert.equal(out.fallbackUsed, true);
      assert.equal(out.aiFailed, false);
      assert.equal(claudeReceivedHistory, true, 'Claude fallback must receive conversation history');
      assert.equal(businessToolCalls, 1, 'Business tool must NEVER execute twice across failover/rounds');
      console.log(`SIM_4_PASS: Claude fallback preserved context, tool executions=${businessToolCalls}`);
    }

    // --- Simulation 5: Both providers unavailable -> honest outage reply, no fake success, no business action ---
    {
      const registry = new BrainToolRegistry();
      let sideEffects = 0;
      registry.register(
        {
          name: 'normalize_order',
          description: 'Test order',
          properties: { text: { type: 'string', description: 'order' } },
          required: ['text'],
          allowedCircles: ['owner', 'customer'],
        },
        async () => {
          sideEffects += 1;
          return { ok: true };
        },
      );
      registry.register(
        {
          name: 'find_customer',
          description: 'Failing tool',
          properties: {},
          required: [],
          allowedCircles: ['owner', 'customer'],
        },
        async () => {
          throw new Error('backend_unreachable');
        },
      );
      registry.register(
        {
          name: 'manage_task',
          description: 'Owner only tool',
          properties: {},
          required: [],
          allowedCircles: ['owner'],
        },
        async () => ({ ok: true }),
      );
      registry.register(
        {
          name: 'lookup_logistics_product',
          description: 'Untested tool',
          properties: {},
          required: [],
          allowedCircles: ['owner', 'customer'],
        },
        async () => ({ ok: true }),
      );

      const router = new BrainProviderRouter(baseCfg, {
        gemini: {
          retry: { maxRetries: 1, baseDelayMs: 10, sleepFn: async () => {}, onLog: () => {} },
          createInteractionFn: async () => { throw new ProviderHttpError('UNAVAILABLE', 503); },
        },
        claude: {
          retry: { maxRetries: 1, baseDelayMs: 10, sleepFn: async () => {}, onLog: () => {} },
          fetchFn: async () =>
            new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 503 }),
        },
      });

      await assert.rejects(
        () => router.generate({ systemPrompt: 'sys', history: [], userMessage: 'x', tools: [] }),
        AllProvidersFailedError,
      );

      const outage = await runBrainLoop({
        input: {
          requestId: 'sim5',
          userMessage: '10 שקים מלט בבקשה',
          circle: 'customer',
          phoneKey: '972526596565',
          chatId: '972526596565',
          contactName: 'לקוח',
          contactDoc: null,
          isGroup: false,
        },
        router,
        registry,
        semanticMemory,
      });

      assert.equal(outage.aiFailed, true);
      assert.equal(outage.reason, 'ai_providers_unavailable');
      assert.equal(sideEffects, 0, 'No business side effect may run on AI outage');
      assert.ok(outage.reply.includes('אינו זמין כרגע'));
      assert.ok(!outage.reply.includes('קלטתי את פרטי ההזמנה'));
      console.log('SIM_5_PASS: Both providers failed -> honest outage, 0 side effects');

      // --- Simulation 6: Capabilities request during active AI outage ---
      await registry.execute('normalize_order', { text: 'test' }, { phoneKey: '972508861080', chatId: '972508861080', contactName: 'ראמי', circle: 'owner', contactDoc: null, isGroup: false, requestId: 'cap-ok' });
      await registry.execute('find_customer', {}, { phoneKey: '972508861080', chatId: '972508861080', contactName: 'ראמי', circle: 'owner', contactDoc: null, isGroup: false, requestId: 'cap-fail' });

      const routedCap = routeIntent('הציגי לי את כל היכולות שלך', 'customer');
      assert.equal(routedCap.intent, 'capabilities_report');
      const capRes = await runBrainLoop({
        input: {
          requestId: 'sim6',
          userMessage: 'הציגי לי את כל היכולות שלך',
          circle: 'customer',
          phoneKey: '972526596565',
          chatId: '972526596565',
          contactName: 'לקוח',
          contactDoc: null,
          isGroup: false,
          intent: routedCap.intent,
        },
        router,
        registry,
        semanticMemory,
      });
      assert.equal(capRes.aiFailed, false);
      assert.ok(capRes.reply.includes('כלים רשומים (4)'));
      assert.ok(capRes.reply.includes('כלים זמינים שאומתו בריצה (1): normalize_order'));
      assert.ok(capRes.reply.includes('כלים שהחיבור/הרצה שלהם נכשלה (1): find_customer'));
      assert.ok(capRes.reply.includes('כלים שדורשים הרשאה גבוהה יותר (1): manage_task'));
      assert.ok(capRes.reply.includes('כלים שטרם נבדקו בריצה בפועל (1): lookup_logistics_product'));
      assert.ok(!capRes.reply.includes('כל הכלים פעילים'));
      console.log('SIM_6_PASS: Truthful capability report during AI outage');
    }

    // --- Simulation 7: Duplicate incoming WhatsApp message ID produces exactly 1 response & preserves message ---
    {
      const booted = await bootstrapServer({
        ...baseCfg,
        geminiApiKey: '',
        anthropicApiKey: '',
        brainProvider: 'local',
      });
      const srv = await booted.start();
      const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
      try {
        const raw = JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    contacts: [{ profile: { name: 'לקוח בדיקה' } }],
                    messages: [
                      { id: 'wamid.SIM_DUP_777', from: '972526596565', text: { body: 'היי נועה' } },
                    ],
                  },
                },
              ],
            },
          ],
        });
        const sig = `sha256=${crypto.createHmac('sha256', baseCfg.whatsappAppSecret).update(Buffer.from(raw, 'utf8')).digest('hex')}`;
        const batch = await Promise.all(
          Array.from({ length: 4 }, () =>
            fetch(`${url}/api/webhooks/whatsapp`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
              body: raw,
            }).then(async (r) => ({ status: r.status, body: (await r.json()) as { processed: number } })),
          ),
        );
        const processedTotal = batch.reduce((sum, x) => sum + x.body.processed, 0);
        assert.equal(processedTotal, 1);
        const inboundSaved = booted.engine.monitors.listMessages({ phoneKey: '972526596565' }).filter((m) => m.direction === 'inbound');
        const outboundSaved = booted.engine.monitors.listMessages({ phoneKey: '972526596565' }).filter((m) => m.direction === 'outbound');
        assert.equal(inboundSaved.length, 1, 'Inbound message saved once, never lost');
        assert.equal(outboundSaved.length, 1, 'Exactly one reply sent for duplicate message IDs');
        console.log(`SIM_7_PASS: Duplicate wamid suppressed (inbound=${inboundSaved.length}, outbound=${outboundSaved.length})`);
      } finally {
        await booted.stop();
      }
    }

    console.log('ALL_7_RESILIENCE_SIMULATIONS_PASSED');
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

runResilienceSimulations().catch((err) => {
  console.error('RESILIENCE_SIMULATIONS_FAILED:', err);
  process.exit(1);
});
