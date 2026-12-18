import type { BrainLoopResult, ServerConfig } from '../types/index.ts';
import type { ContactMemoryStore } from '../memory/contact-memory.ts';
import { isGroupJid, normalizePhoneKey } from '../memory/contact-memory.ts';
import type { OrderMonitorStore } from '../memory/order-monitor-store.ts';
import type { SemanticMemoryStore } from '../memory/semantic-store.ts';
import type { DynamicConfigManager } from '../integrations/dynamic-config.ts';
import type { BrainProviderRouter } from '../brain/provider-router.ts';
import type { BrainToolRegistry } from '../tools/registry.ts';
import { runBrainLoop } from '../brain/brain-loop.ts';
import { resolveContactCircle } from './circle-policy.ts';
import { routeIntent } from './intent-router.ts';

export interface OrchestrateMessageInput {
  requestId: string;
  phone: string;
  chatId?: string;
  senderName?: string;
  text: string;
  groupId?: string;
  allowGroupIngest?: boolean;
  sourceMessageId?: string;
  requestedTools?: Array<{ name: string; input: Record<string, unknown> }>;
}

export class NoaOrchestrator {
  constructor(
    private readonly config: ServerConfig,
    private readonly contacts: ContactMemoryStore,
    private readonly semanticMemory: SemanticMemoryStore,
    private readonly monitors: OrderMonitorStore,
    private readonly dynamicConfig: DynamicConfigManager,
    private readonly router: BrainProviderRouter,
    private readonly registry: BrainToolRegistry,
  ) {}

  async handleMessage(input: OrchestrateMessageInput): Promise<BrainLoopResult> {
    const phoneKey = normalizePhoneKey(input.phone);
    const chatId = String(input.chatId || phoneKey).trim();
    const isGroup = isGroupJid(chatId) || Boolean(input.groupId);
    const contactDoc = this.contacts.find(phoneKey) || this.contacts.find(chatId);

    const circle = resolveContactCircle({
      phoneRaw: input.phone,
      chatIdRaw: chatId,
      contactDoc,
      config: this.config,
      allowGroupIngest: input.allowGroupIngest,
    });

    const liveState = this.dynamicConfig.getState();
    if (circle === 'blocked') {
      return {
        reply: '',
        provider: 'local',
        model: 'policy-guard',
        circle: 'blocked',
        toolCallsExecuted: [],
        blocked: true,
        reason: 'blocked_circle',
      };
    }

    if (circle !== 'owner' && (liveState.allMuted || this.dynamicConfig.isChatMuted(chatId) || contactDoc?.conversation_state.muted)) {
      return {
        reply: '',
        provider: 'local',
        model: 'mute-guard',
        circle,
        toolCallsExecuted: [],
        blocked: true,
        reason: 'muted',
      };
    }

    // Record inbound message history.
    await this.monitors.appendMessage({
      chatId,
      phoneKey: contactDoc?.phoneKey || phoneKey,
      role: 'user',
      text: input.text,
      senderName: input.senderName || contactDoc?.identity.displayName || phoneKey,
      groupId: input.groupId,
      direction: 'inbound',
    });

    const routed = routeIntent(input.text, circle);
    // When an AI provider is active, avoid firing side-effecting business pre-tools before reasoning succeeds
    // (explicit requestedTools from owner/tests still run through normal permission checks).
    const deterministicTools = input.requestedTools?.length
      ? input.requestedTools
      : this.router.getActiveProviderName() === 'local'
        ? routed.suggestedTools
        : routed.intent === 'capabilities_report'
          ? []
          : [];

    const result = await runBrainLoop({
      input: {
        requestId: input.requestId,
        userMessage: input.text,
        circle,
        phoneKey: contactDoc?.phoneKey || phoneKey,
        chatId,
        contactName: input.senderName || contactDoc?.identity.displayName || phoneKey,
        contactDoc,
        groupId: input.groupId,
        isGroup,
        maxRounds: this.config.maxBrainToolRounds,
        sourceMessageId: input.sourceMessageId,
        intent: routed.intent,
      },
      router: this.router,
      registry: this.registry,
      semanticMemory: this.semanticMemory,
      deterministicTools,
    });

    // Save turns into canonical contact memory and chat history.
    const canonicalPhone = contactDoc?.phoneKey || phoneKey;
    if (canonicalPhone && !isGroupJid(canonicalPhone)) {
      await this.contacts.upsert({
        phoneKey: canonicalPhone,
        displayName: input.senderName || contactDoc?.identity.displayName,
        turn: {
          role: 'user',
          text: input.text,
          intent: routed.intent,
          timestamp: new Date().toISOString(),
        },
      });
      if (result.reply) {
        await this.contacts.upsert({
          phoneKey: canonicalPhone,
          turn: {
            role: 'assistant',
            text: result.reply,
            intent: routed.intent,
            timestamp: new Date().toISOString(),
          },
        });
      }
    }

    if (result.reply) {
      await this.monitors.appendMessage({
        chatId,
        phoneKey: canonicalPhone,
        role: 'assistant',
        text: result.reply,
        senderName: 'נועה AI',
        groupId: input.groupId,
        direction: 'outbound',
      });
    }

    return result;
  }
}
