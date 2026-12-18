import type {
  BrainLoopResult,
  BrainProviderName,
  ContactCircle,
  ContactMemoryDocument,
  MemoryCategory,
  ToolContext,
} from '../types/index.ts';
import type { SemanticMemoryStore } from '../memory/semantic-store.ts';
import type { BrainToolRegistry } from '../tools/registry.ts';
import { buildSystemPrompt } from './system-prompt.ts';
import type { BrainProviderRouter } from './provider-router.ts';
import { AllProvidersFailedError } from './resilience.ts';

export interface BrainLoopInput {
  requestId: string;
  userMessage: string;
  circle: ContactCircle;
  phoneKey: string;
  chatId: string;
  contactName: string;
  contactDoc: ContactMemoryDocument | null;
  groupId?: string;
  isGroup: boolean;
  maxRounds?: number;
  sourceMessageId?: string;
  intent?: string;
}

function stableArgsKey(toolName: string, input: Record<string, unknown>): string {
  const sortedEntries = Object.entries(input || {}).sort(([a], [b]) => a.localeCompare(b));
  return `${toolName}:${JSON.stringify(Object.fromEntries(sortedEntries))}`;
}

function buildLocalFallbackReply(params: {
  circle: ContactCircle;
  toolResults: Array<{ tool: string; data?: unknown; ok: boolean }>;
  userMessage: string;
}): string {
  const { circle, toolResults } = params;
  if (circle === 'family' || circle === 'friend') {
    return 'קיבלתי את ההודעה שלך. אני כאן ועדכנתי את ראמי במידת הצורך.';
  }
  const normResult = toolResults.find((r) => r.tool === 'normalize_order' && r.ok);
  if (normResult && normResult.data && typeof normResult.data === 'object') {
    const rec = normResult.data as { normalized?: { normalizedText?: string } };
    if (rec.normalized?.normalizedText) {
      return `${rec.normalized.normalizedText}\n\nההזמנה הועברה לבדיקה ואישור ראמי.`;
    }
  }
  const catResult = toolResults.find((r) => r.tool === 'lookup_logistics_product' && r.ok);
  if (catResult && catResult.data && typeof catResult.data === 'object') {
    const rec = catResult.data as { topMatch?: { product?: { sku?: string; name?: string; unit?: string } } };
    if (rec.topMatch?.product) {
      const p = rec.topMatch.product;
      return `נמצא מוצר תואם בקטלוג: ${p.name} (מק״ט ${p.sku}, יחידה: ${p.unit}). רוצה שאעביר כהזמנה לאישור ראמי?`;
    }
  }
  const reportResult = toolResults.find((r) => r.tool === 'get_daily_report' && r.ok);
  if (reportResult && reportResult.data && typeof reportResult.data === 'object') {
    const r = reportResult.data as { openMonitors?: number; openInquiries?: number; activeTasks?: number };
    return `סיכום מצב: ${r.openMonitors ?? 0} הזמנות פתוחות, ${r.openInquiries ?? 0} פניות ממתינות, ${r.activeTasks ?? 0} משימות פעילות.`;
  }
  return 'קיבלתי את ההודעה. שירות ה-AI החופשי אינו מוגדר כרגע במערכת; פנייתך תועדה.';
}

export async function runBrainLoop(params: {
  input: BrainLoopInput;
  router: BrainProviderRouter;
  registry: BrainToolRegistry;
  semanticMemory: SemanticMemoryStore;
  deterministicTools?: Array<{ name: string; input: Record<string, unknown> }>;
}): Promise<BrainLoopResult> {
  const { input, router, registry, semanticMemory, deterministicTools } = params;

  if (input.circle === 'blocked') {
    return {
      reply: '',
      provider: 'local',
      model: 'policy-guard',
      circle: 'blocked',
      toolCallsExecuted: [],
      blocked: true,
      reason: 'contact_blocked',
    };
  }

  // Deterministic truthful capability report: never relies on freeform AI or outage state.
  if (input.intent === 'capabilities_report') {
    const report = registry.buildCapabilitiesReport(input.circle, router.getStatus());
    return {
      reply: report.formattedText,
      provider: 'local',
      model: 'registry-capabilities-v1',
      circle: input.circle,
      toolCallsExecuted: [],
      blocked: false,
      aiFailed: false,
      fallbackUsed: false,
      retryAttempts: 0,
    };
  }

  const memoryCategory: MemoryCategory =
    input.circle === 'family' || input.circle === 'friend' || input.contactDoc?.identity.isPersonalOnly
      ? 'personal'
      : input.circle === 'customer'
        ? 'business'
        : 'business';

  const memories = input.phoneKey
    ? await semanticMemory.search({
        query: input.userMessage,
        category: memoryCategory,
        phoneKey: input.phoneKey,
        limit: 5,
      })
    : [];

  const systemPrompt = buildSystemPrompt({
    circle: input.circle,
    contactDoc: input.contactDoc,
    memories,
  });

  const allowedSchemas = registry.getToolSchemasForCircle(input.circle);
  const ctx: ToolContext = {
    phoneKey: input.phoneKey,
    chatId: input.chatId,
    contactName: input.contactName,
    circle: input.circle,
    contactDoc: input.contactDoc,
    groupId: input.groupId,
    isGroup: input.isGroup,
    requestId: input.requestId,
    sourceMessageId: input.sourceMessageId,
  };

  const history = (input.contactDoc?.recent_turns || []).slice(-8).map((t) => ({
    role: t.role,
    text: t.text,
  }));

  const executedAudit: Array<{ tool: string; ok: boolean; error?: string }> = [];
  const toolResults: Array<{ id?: string; name: string; result: unknown; ok: boolean }> = [];
  const executedFingerprints = new Set<string>();

  // Optional deterministic pre-tools (e.g. from intent router or test verification).
  if (Array.isArray(deterministicTools) && deterministicTools.length > 0) {
    for (const call of deterministicTools) {
      const fp = stableArgsKey(call.name, call.input);
      if (executedFingerprints.has(fp)) continue;
      executedFingerprints.add(fp);
      const execRes = await registry.execute(call.name, call.input, ctx);
      executedAudit.push({ tool: call.name, ok: execRes.ok, error: execRes.error });
      toolResults.push({
        name: call.name,
        ok: execRes.ok,
        result: execRes.ok ? execRes.data : { error: execRes.error },
      });
    }
  }

  const maxRounds = Math.min(8, Math.max(1, input.maxRounds ?? 4));
  let finalReply = '';
  let usedProvider: BrainProviderName = router.getActiveProviderName();
  let usedModel = 'local-deterministic-v1';
  let aiFailed = false;
  let fallbackUsed = false;
  let retryAttempts = 0;

  if (usedProvider !== 'local') {
    try {
      for (let round = 0; round < maxRounds; round += 1) {
        const response = await router.generate({
          systemPrompt,
          history,
          userMessage: input.userMessage,
          tools: allowedSchemas,
          toolResults: toolResults.map((t) => ({ id: t.id, name: t.name, result: t.result })),
        });
        usedProvider = response.provider;
        usedModel = response.model;
        if (response.fallbackUsed) fallbackUsed = true;
        retryAttempts += response.retryAttempts ?? 0;

        if (!response.toolCalls.length) {
          finalReply = response.text;
          break;
        }

        for (const tc of response.toolCalls) {
          const fp = stableArgsKey(tc.name, tc.input);
          if (executedFingerprints.has(fp)) {
            // Prevent duplicate execution of business tools across rounds or provider failover.
            toolResults.push({
              id: tc.id,
              name: tc.name,
              ok: true,
              result: { skipped: true, reason: 'already_executed_in_turn' },
            });
            continue;
          }
          executedFingerprints.add(fp);
          const execRes = await registry.execute(tc.name, tc.input, ctx);
          executedAudit.push({ tool: tc.name, ok: execRes.ok, error: execRes.error });
          toolResults.push({
            id: tc.id,
            name: tc.name,
            ok: execRes.ok,
            result: execRes.ok ? execRes.data : { error: execRes.error },
          });
        }

        if (response.text) {
          finalReply = response.text;
        }
      }
    } catch (err) {
      aiFailed = true;
      const details =
        err instanceof AllProvidersFailedError
          ? err.attempts.map((a) => `${a.provider}:${a.kind}`).join(', ')
          : err instanceof Error
            ? err.message
            : 'ai_unavailable';
      console.error(`[AI:brain-loop] Outage reply returned (no fake success): ${details}`);
      // Do NOT send partial replies or pretend AI succeeded; return a short, honest outage message.
      return {
        reply: 'מצטערת, מנוע ה-AI אינו זמין כרגע עקב תקלה זמנית. ההודעה נשמרה ולא בוצעה פעולה עסקית אוטומטית מהשיחה — נסה שוב בעוד מספר רגעים.',
        provider: usedProvider,
        model: usedModel,
        circle: input.circle,
        toolCallsExecuted: executedAudit,
        blocked: false,
        reason: 'ai_providers_unavailable',
        aiFailed: true,
        fallbackUsed,
        retryAttempts,
      };
    }
  }

  if (!finalReply) {
    if (usedProvider !== 'local') {
      aiFailed = true;
      finalReply =
        'לא התקבלה תשובה מלאה ממנוע ה-AI. ההודעה נשמרה כדי שלא תלך לאיבוד; לא נשלחה תשובת הצלחה.';
    } else {
      finalReply = buildLocalFallbackReply({
        circle: input.circle,
        toolResults: toolResults.map((t) => ({ tool: t.name, data: t.result, ok: t.ok })),
        userMessage: input.userMessage,
      });
    }
  }

  return {
    reply: finalReply,
    provider: usedProvider,
    model: usedModel,
    circle: input.circle,
    toolCallsExecuted: executedAudit,
    blocked: false,
    aiFailed,
    fallbackUsed,
    retryAttempts,
  };
}
