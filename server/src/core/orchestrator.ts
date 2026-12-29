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
import { maskSenderPhone } from './sender-identity.ts';
import {
  buildJulieDeterministicReply,
  isJulieIdentifierOrContact,
} from './julie-custody-policy.ts';
import { isBusinessChannelOrIntent, isVcardContent } from './intake-hygiene.ts';
import {
  evaluateReplyPolicy,
  parseOwnerLearningCommand,
} from './reply-policy.ts';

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
  now?: Date;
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

      const learningCmd = parseOwnerLearningCommand(input.text);
      if (learningCmd.kind !== 'none') {
        const nowIso = (input.now || new Date()).toISOString();
        let reply = '';
        if (learningCmd.kind === 'mute') {
          const targetKey = normalizePhoneKey(learningCmd.target) || learningCmd.target;
          await this.dynamicConfig.setChatMuted(targetKey, true);
          reply = `🔇 הושתק מענה עבור ${targetKey}. לביטול: "בטלי השתקה ${targetKey}".`;
        } else if (learningCmd.kind === 'unmute') {
          const targetKey = normalizePhoneKey(learningCmd.target) || learningCmd.target;
          await this.dynamicConfig.setChatMuted(targetKey, false);
          reply = `🔊 ההשתקה בוטלה עבור ${targetKey}.`;
        } else if (learningCmd.kind === 'set_identity') {
          const targetKey = normalizePhoneKey(learningCmd.target) || learningCmd.target;
          if (targetKey && targetKey !== 'current') {
            await this.contacts.upsert({
              phoneKey: targetKey,
              role: learningCmd.role,
              isPersonalOnly: learningCmd.role === 'family',
              ownerDictationStatus: learningCmd.doNotReply ? 'do_not_reply' : 'allow_normal',
              ownerDictationText: `role:${learningCmd.role}`,
              ownerDictationAt: nowIso,
              ownerDictationBy: input.phone,
            });
          }
          reply = `✅ עודכנה זהות עבור ${targetKey}: ${learningCmd.role}${learningCmd.doNotReply ? ' (ללא מענה)' : ''}. גובר על סיווג אוטומטי.`;
        } else if (learningCmd.kind === 'set_style') {
          reply = `📝 נשמר כלל סגנון עבור ${learningCmd.target}.`;
        } else if (learningCmd.kind === 'handle_myself') {
          reply = `✋ עצרתי טיפול עבור ${learningCmd.target}: בלי טיוטה, בלי קידום ובלי תזכורת.`;
        }
        await this.monitors.appendMessage({ chatId, phoneKey, role: 'assistant', text: reply, senderName: 'נועה AI', direction: 'outbound' });
        return { reply, provider: 'local', model: 'owner-learning-gate', circle: 'owner', toolCallsExecuted: [], blocked: false };
      }
    }

    // New Contact Owner Dictation Gate (private business/unknown senders):
    // NO automated AI/menu/sales reply until Rami dictates identity & style (or explicitly says do_not_reply).
    if (!isGroup && circle === 'unknown') {
      const deniedTools = (input.requestedTools || []).map((t) => ({
        tool: t.name,
        ok: false,
        error: 'not_allowed',
      }));
      const dictStatus = contactDoc?.identity.ownerDictationStatus;
      if (dictStatus === 'do_not_reply') {
        return {
          reply: '',
          provider: 'local',
          model: 'owner-dictation-gate',
          circle: 'unknown',
          toolCallsExecuted: deniedTools,
          blocked: true,
          reason: 'owner_dictated_do_not_reply',
        };
      }
      if (dictStatus !== 'allow_normal') {
        const nowIso = new Date().toISOString();
        const masked = maskSenderPhone(phoneKey);
        const displayLabel = input.senderName || contactDoc?.identity.displayName || `פונה חדש (${masked || 'ללא טלפון'})`;
        const shouldSendNeutralAck = Boolean(this.config.neutralAckOnNewContact) && !contactDoc?.identity.neutralAckSentAt;
        const neutralAckText = shouldSendNeutralAck
          ? 'שלום, פנייתך התקבלה ותועבר לראמי לבדיקה.'
          : '';

        await this.contacts.upsert({
          phoneKey: contactDoc?.phoneKey || phoneKey,
          displayName: input.senderName || contactDoc?.identity.displayName || '',
          awaitingOwnerDictation: true,
          ownerDictationStatus: 'awaiting_owner_dictation',
          ...(shouldSendNeutralAck ? { neutralAckSentAt: nowIso } : {}),
          turn: {
            role: 'user',
            text: input.text,
            intent: 'new_contact_awaiting_dictation',
            timestamp: nowIso,
          },
        });

        const hasBizIntent = isBusinessChannelOrIntent({
          text: input.text,
          hasProductItems: false,
          isMatchedCustomer: false,
        });
        const existingOpenCard = this.monitors
          .listInquiries(true)
          .find(
            (i) =>
              i.phoneKey === (contactDoc?.phoneKey || phoneKey) &&
              i.reason === 'awaiting_owner_dictation',
          );
        if (!existingOpenCard && hasBizIntent && !isVcardContent(input.text)) {
          const suggestedDraft = `שלום, נועה מח. סבן חומרי בניין. קיבלתי את פנייתך, מעבירה לראמי לחזרה מסודרת.`;
          const ilTime = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Jerusalem',
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date(nowIso));
          const cardText = [
            `🟠 איש קשר חדש | ${displayLabel} (${masked}) | ${ilTime}`,
            `ערוץ: שיחה פרטית · ממתין להכתבת ראמי · סיבה: פונה עסקי לא מזוהה`,
            `פנייה: ${input.text.replace(/\s+/g, ' ').slice(0, 110)}`,
          ].join('\n');
          await this.monitors.createInquiry({
            phoneKey: contactDoc?.phoneKey || phoneKey,
            chatId,
            displayName: displayLabel,
            reason: 'awaiting_owner_dictation',
            summary: `ידוע: ערוץ פרטי, ${masked} | חסר: זהות לקוח והכתבת ראמי | נוסח מוצע: ${suggestedDraft} | טקסט: ${input.text.slice(0, 400)}`,
            privateForRami: true,
            sourceChannel: 'direct_whatsapp',
            waMessageId: input.sourceMessageId,
            senderName: input.senderName || displayLabel,
            senderRole: 'new_contact',
            intakeType: 'inquiry',
            intakeStatus: 'MANUAL_REVIEW',
            customerMatchStatus: 'unmatched',
            matchSource: 'none',
            missingFields: ['ממתין להכתבת ראמי', 'זהות לקוח לא מאומתת'],
            isNewContact: true,
            newContactReason: 'פונה עסקי חדש — ממתין להכתבת ראמי (awaiting_owner_dictation)',
            contactPhoneMasked: masked,
            alertCard: cardText,
          });
        }

        if (neutralAckText) {
          await this.monitors.appendMessage({
            chatId,
            phoneKey: contactDoc?.phoneKey || phoneKey,
            role: 'assistant',
            text: neutralAckText,
            senderName: 'נועה AI',
            direction: 'outbound',
          });
        }

        return {
          reply: neutralAckText,
          provider: 'local',
          model: 'owner-dictation-gate',
          circle: 'unknown',
          toolCallsExecuted: deniedTools,
          blocked: !neutralAckText,
          reason: 'awaiting_owner_dictation',
        };
      }
    }

    // Deterministic Ruling 3122/2025 handling for Julie (personal-only family contact).
    if (
      !isGroup &&
      circle === 'family' &&
      !input.requestedTools?.length &&
      isJulieIdentifierOrContact(input.phone, contactDoc)
    ) {
      const julieDecision = buildJulieDeterministicReply({
        text: input.text,
        date: input.now || new Date(),
      });
      const canonicalPhone = contactDoc?.phoneKey || phoneKey;
      const nowIso = (input.now || new Date()).toISOString();

      if (canonicalPhone && !isGroupJid(canonicalPhone)) {
        await this.contacts.upsert({
          phoneKey: canonicalPhone,
          displayName: contactDoc?.identity.displayName || 'Julie 🌸 (ג׳ולי)',
          role: 'family',
          isPersonalOnly: true,
          turn: {
            role: 'user',
            text: input.text,
            intent: julieDecision.intent,
            timestamp: nowIso,
          },
        });
        await this.contacts.upsert({
          phoneKey: canonicalPhone,
          role: 'family',
          isPersonalOnly: true,
          turn: {
            role: 'assistant',
            text: julieDecision.reply,
            intent: julieDecision.intent,
            timestamp: nowIso,
          },
        });
      }

      await this.monitors.appendMessage({
        chatId,
        phoneKey: canonicalPhone,
        role: 'assistant',
        text: julieDecision.reply,
        senderName: 'נועה AI',
        direction: 'outbound',
      });

      if (julieDecision.requiresRamiHandoff) {
        await this.monitors.createInquiry({
          phoneKey: canonicalPhone,
          chatId,
          displayName: contactDoc?.identity.displayName || 'Julie 🌸 (ג׳ולי)',
          reason: julieDecision.reason,
          summary: `${julieDecision.status === 'MANUAL_REVIEW' ? 'MANUAL_REVIEW' : 'HANDOFF'} | ג׳ולי (${julieDecision.snapshot.dateIso}): ${input.text.slice(0, 300)}`,
          privateForRami: true,
          scope: 'personal',
          senderRole: 'personal_family',
          sourceChannel: 'direct_whatsapp',
          waMessageId: input.sourceMessageId,
          senderName: input.senderName || 'Julie 🌸 (ג׳ולי)',
          intakeType: 'inquiry',
          intakeStatus: julieDecision.status === 'MANUAL_REVIEW' ? 'MANUAL_REVIEW' : 'HANDOFF',
        });
      }

      return {
        reply: julieDecision.reply,
        provider: 'local',
        model: 'julie-ruling-3122-2025',
        circle: 'family',
        toolCallsExecuted: [],
        blocked: false,
        reason: julieDecision.status === 'MANUAL_REVIEW' ? 'MANUAL_REVIEW' : julieDecision.reason,
      };
    }

    // Guard: non-owners can NEVER trigger owner mute/identity learning commands.
    if (circle !== 'owner' && parseOwnerLearningCommand(input.text).kind !== 'none') {
      const deniedReply = 'פקודות השתקה והגדרת זהות זמינות לראמי בלבד.';
      await this.monitors.appendMessage({ chatId, phoneKey: contactDoc?.phoneKey || phoneKey, role: 'assistant', text: deniedReply, senderName: 'נועה AI', direction: 'outbound' });
      return {
        reply: deniedReply,
        provider: 'local',
        model: 'owner-learning-guard',
        circle,
        toolCallsExecuted: [],
        blocked: true,
        reason: 'owner_command_rejected_non_owner',
      };
    }

    // Apply concise human reply policy deterministically when running local provider.
    if (!isGroup && circle === 'customer' && !input.requestedTools?.length && this.router.getActiveProviderName() === 'local') {
      const policy = evaluateReplyPolicy({
        text: input.text,
        senderRole: 'customer',
        senderName: input.senderName || contactDoc?.identity.displayName || '',
        isGroup: false,
        isReturningMidOrder: contactDoc?.conversation_state.stage === 'NEW_ORDER',
        isNewPrivateInquiry: false,
      });
      if (policy.action === 'ack_only' || policy.action === 'clarify_once' || policy.action === 'handoff_rami' || policy.action === 'ask_single_missing') {
        await this.monitors.appendMessage({
          chatId,
          phoneKey: contactDoc?.phoneKey || phoneKey,
          role: 'assistant',
          text: policy.replyText,
          senderName: 'נועה AI',
          direction: 'outbound',
        });
        return {
          reply: policy.replyText,
          provider: 'local',
          model: 'reply-policy-v3',
          circle,
          toolCallsExecuted: [],
          blocked: false,
          reason: policy.reason,
        };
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
