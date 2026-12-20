import type { BrainLoopResult, ServerConfig } from '../types/index.ts';
import type { ContactMemoryStore } from '../memory/contact-memory.ts';
import { isGroupJid, normalizePhoneKey } from '../memory/contact-memory.ts';
import type { OrderMonitorStore } from '../memory/order-monitor-store.ts';
import type { ControlCorrectionStore } from '../memory/control-correction-store.ts';
import type { SemanticMemoryStore } from '../memory/semantic-store.ts';
import type { DynamicConfigManager } from '../integrations/dynamic-config.ts';
import type { BrainProviderRouter } from '../brain/provider-router.ts';
import type { BrainToolRegistry } from '../tools/registry.ts';
import type { NormalizedOrderLine } from '../types/index.ts';
import { runBrainLoop } from '../brain/brain-loop.ts';
import { resolveContactCircle } from './circle-policy.ts';
import {
  detectDeclaredTrainingContext,
  isControlChannelSender,
  parseExplicitApprovalIntent,
} from './control-policy.ts';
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
    private readonly controlCorrections?: ControlCorrectionStore,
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

    // Private Control & Training Channel (+972508861080): NEVER treated automatically as a customer order.
    if (
      !isGroup &&
      this.controlCorrections &&
      isControlChannelSender(input.phone, this.config)
    ) {
      const approvalIntent = parseExplicitApprovalIntent(input.text);
      const declaredContext = detectDeclaredTrainingContext(input.text);

      if (approvalIntent.kind === 'ambiguous_yes') {
        const reply = 'כדי לאשר כתיבה או שינוי, נא לציין את מזהה התיקון המדויק (למשל: מאשר corr_xxxxx) — ״כן״ כללי אינו מספיק.';
        await this.monitors.appendMessage({ chatId, phoneKey, role: 'assistant', text: reply, senderName: 'נועה AI', direction: 'outbound' });
        return { reply, provider: 'local', model: 'control-approval-gate', circle: 'owner', toolCallsExecuted: [], blocked: false };
      }

      if (approvalIntent.kind === 'approve') {
        const approveRes = await this.controlCorrections.approveCorrection({
          id: approvalIntent.correctionId,
          approvedBy: input.phone,
          explicitReference: input.text,
          actionId: input.sourceMessageId ? `approve_${input.sourceMessageId}` : undefined,
        });
        if (!approveRes.ok || !approveRes.record) {
          const reply = `לא ניתן לאשר את ${approvalIntent.correctionId} (${approveRes.error || 'unknown'}). בדוק את המזהה ונסה שוב.`;
          await this.monitors.appendMessage({ chatId, phoneKey, role: 'assistant', text: reply, senderName: 'נועה AI', direction: 'outbound' });
          return { reply, provider: 'local', model: 'control-approval-gate', circle: 'owner', toolCallsExecuted: [], blocked: false };
        }
        const applyRes = await this.controlCorrections.applyCorrection({
          id: approvalIntent.correctionId,
          actor: input.phone,
          actionId: input.sourceMessageId ? `apply_${input.sourceMessageId}` : undefined,
          applyFn: async (rec) => {
            if (rec.type === 'normalization') {
              const monitor = this.monitors.getMonitor(rec.targetId);
              if (!monitor) return { ok: false, error: `target_order_monitor_not_found:${rec.targetId}` };
              const prop = rec.proposedNormalization;
              const lineNumber = Number(prop.lineNumber || 1);
              const patch: Partial<NormalizedOrderLine> = {};
              if (typeof prop.sku === 'string' && prop.sku.trim()) patch.sku = prop.sku.trim();
              if (typeof prop.productName === 'string' && prop.productName.trim()) {
                patch.productName = prop.productName.trim();
                patch.normalized_desc = prop.productName.trim();
              }
              if (typeof prop.qty === 'number' && Number.isFinite(prop.qty)) {
                patch.qty = prop.qty;
                patch.quantity = prop.qty;
              }
              if (typeof prop.unit === 'string' && prop.unit.trim()) {
                patch.unit = prop.unit.trim();
                patch.unitOrDeposit = prop.unit.trim();
              }
              const updated = await this.monitors.matchMonitorItem(monitor.id, lineNumber, patch);
              if (!updated) return { ok: false, error: 'monitor_update_failed' };
              return { ok: true, note: `Applied ONLY to ${monitor.id} line #${lineNumber}` };
            }
            return { ok: true, note: `Correction ${rec.id} (${rec.type}) applied and audited` };
          },
        });
        const reply = applyRes.ok
          ? `אושר ויושם רק תיקון ${approvalIntent.correctionId} (סטטוס: APPLIED). נרשם בלוג הביקורת.`
          : `תיקון ${approvalIntent.correctionId} אושר אך היישום נכשל (${applyRes.error || 'failed'}) וסומן FAILED ללא ניסיון חוזר אוטומטי.`;
        await this.monitors.appendMessage({ chatId, phoneKey, role: 'assistant', text: reply, senderName: 'נועה AI', direction: 'outbound' });
        return { reply, provider: 'local', model: 'control-approval-gate', circle: 'owner', toolCallsExecuted: [], blocked: false };
      }

      if (approvalIntent.kind === 'reject') {
        const rejRes = await this.controlCorrections.rejectCorrection({
          id: approvalIntent.correctionId,
          actor: input.phone,
        });
        const reply = rejRes.ok
          ? `תיקון ${approvalIntent.correctionId} נדחה וסומן REJECTED.`
          : `לא נמצא תיקון ${approvalIntent.correctionId}.`;
        await this.monitors.appendMessage({ chatId, phoneKey, role: 'assistant', text: reply, senderName: 'נועה AI', direction: 'outbound' });
        return { reply, provider: 'local', model: 'control-approval-gate', circle: 'owner', toolCallsExecuted: [], blocked: false };
      }

      if (approvalIntent.kind === 'propose_correction') {
        const created = await this.controlCorrections.proposeCorrection({
          source: 'rami_training_line',
          type: approvalIntent.type,
          targetId: approvalIntent.targetId,
          originalText: input.text,
          proposedNormalization: { text: approvalIntent.proposedText },
          reason: 'הוצע מקו האימון והבקרה הפרטי של ראמי',
          initialStatus: 'PROPOSED',
          actor: input.phone,
          actionId: input.sourceMessageId ? `propose_${input.sourceMessageId}` : undefined,
        });
        const reply = `נשמרה הצעת תיקון ${created.id} בסטטוס ${created.status} (לא יושמה עדיין). לאישור מדויק השב: מאשר ${created.id}`;
        await this.monitors.appendMessage({ chatId, phoneKey, role: 'assistant', text: reply, senderName: 'נועה AI', direction: 'outbound' });
        return { reply, provider: 'local', model: 'control-proposal-gate', circle: 'owner', toolCallsExecuted: [], blocked: false };
      }

      if (declaredContext) {
        const reply = `מצב זיקית הופעל להקשר מוצהר: ${declaredContext}. שרת נועה מוכן לאימון ללא חסימת בדיקות וללא שינוי הזמנות.`;
        await this.monitors.appendMessage({ chatId, phoneKey, role: 'assistant', text: reply, senderName: 'נועה AI', direction: 'outbound' });
        return { reply, provider: 'local', model: 'control-chameleon', circle: 'owner', toolCallsExecuted: [], blocked: false };
      }
    }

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
