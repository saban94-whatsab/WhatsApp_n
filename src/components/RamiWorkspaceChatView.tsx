import {
  Activity,
  Bell,
  BookOpen,
  Check,
  CheckCheck,
  ClipboardCheck,
  Cloud,
  Database,
  ExternalLink,
  HelpCircle,
  MessageSquarePlus,
  RefreshCw,
  Send,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  isNoaAudioEnabled,
  playNoaAlertSound,
  setNoaAudioEnabled,
  subscribeNoaAudioPreference,
  unlockNoaAlertAudio,
} from '../services/noaAudioService';
import {
  ONESIGNAL_APP_ID,
  getOneSignalClientStatus,
  requestRamiPushOptIn,
  triggerOneSignalPushViaServer,
} from '../services/oneSignalClient';
import {formatIsraelClock} from '../services/orderMonitoringService';
import {
  RamiBubbleAction,
  RamiPendingFlowState,
  RamiQuickActionId,
  RamiWorkspaceMessage,
  buildCandidateSelectionTurn,
  computeConversationFlowAudits,
  injectKnowledgeDual,
  processRamiFreeFormTurn,
} from '../services/ramiWorkspaceEngine';
import {ContactKnowledgeItemDoc} from '../types/knowledgeHub';
import {NoaServerConfig, NoaTaskItem} from '../types/noaServer';
import {
  NoaInquiryDoc,
  OrderMonitorDoc,
  WhatsappContactMemory,
} from '../types/noaWorkspace';

const CHAT_STORAGE_KEY = 'noa_rami_workspace_chat_v1';

export interface RamiWorkspaceChatViewProps {
  uid: string;
  contacts: WhatsappContactMemory[];
  knowledgeItems: ContactKnowledgeItemDoc[];
  inquiries: NoaInquiryDoc[];
  orderMonitors: OrderMonitorDoc[];
  noaConfig: NoaServerConfig;
  bridgeUrl?: string;
  bridgeReachable: boolean;
  bridgeStreamConnected?: boolean;
  isMobileHub?: boolean;
  initialPrompt?: string | null;
  initialContactPhoneKey?: string | null;
  onConsumeInitialContext?: () => void;
  onCreateTask: (input: {
    title: string;
    kind: 'work' | 'private';
    place?: string;
  }) => Promise<{task: NoaTaskItem; savedToCalendar: boolean; bridgeOk: boolean}>;
  onOpenContactCard?: (phoneKey: string) => void;
  onKnowledgeInjected?: (
    updatedContact: WhatsappContactMemory,
    item: ContactKnowledgeItemDoc,
  ) => void;
  onRefreshBridge?: () => void;
}

const QUICK_ACTIONS: Array<{
  id: RamiQuickActionId;
  label: string;
  prompt: string;
  Icon: React.ComponentType<{className?: string; 'aria-hidden'?: boolean}>;
}> = [
  {id: 'update_knowledge', label: 'עדכון ידע', prompt: 'עדכון ידע', Icon: BookOpen},
  {id: 'ask_knowledge', label: 'שאל על ידע', prompt: 'שאל על ידע', Icon: HelpCircle},
  {id: 'send_to_task', label: 'שלח למשימה', prompt: 'שלח למשימה', Icon: ClipboardCheck},
  {id: 'who_contacted', label: 'מי פנה / זרימות', prompt: 'מי פנה', Icon: Users},
  {id: 'conversation_score', label: 'מדד שיחה', prompt: 'מדד שיחה', Icon: Activity},
];

function createWelcomeMessage(): RamiWorkspaceMessage {
  const now = Date.now();
  const localTimeIL = formatIsraelClock(now);
  return {
    id: 'noa_welcome_rami',
    sender: 'noa',
    headline: 'נועה · חדר עבודה ראמי',
    text: 'היי ראמי, אני מחוברת במקביל ל-Firebase ולשרת המקומי שלך. אפשר לכתוב לי חופשי או להשתמש בכפתורים למטה כדי לעדכן ידע, לשאול על לקוח, לבדוק מי פנה ומדדי שיחה, או לפתוח משימה.',
    actions: [
      {
        id: 'welcome_who',
        label: 'מי פנה / זרימות',
        kind: 'quick_action',
        actionId: 'who_contacted',
        variant: 'primary',
      },
      {
        id: 'welcome_upd',
        label: 'עדכון ידע',
        kind: 'quick_action',
        actionId: 'update_knowledge',
        variant: 'secondary',
      },
      {
        id: 'welcome_ask',
        label: 'שאל על ידע',
        kind: 'quick_action',
        actionId: 'ask_knowledge',
        variant: 'secondary',
      },
      {
        id: 'welcome_score',
        label: 'מדד שיחה',
        kind: 'quick_action',
        actionId: 'conversation_score',
        variant: 'secondary',
      },
    ],
    timestampMs: now,
    localTimeIL,
  };
}

function loadStoredMessages(): RamiWorkspaceMessage[] {
  if (typeof window === 'undefined') return [createWelcomeMessage()];
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [createWelcomeMessage()];
    const parsed = JSON.parse(raw) as RamiWorkspaceMessage[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.slice(-60);
    }
  } catch {
    // Ignore malformed history
  }
  return [createWelcomeMessage()];
}

export const RamiWorkspaceChatView: React.FC<RamiWorkspaceChatViewProps> = ({
  uid,
  contacts,
  knowledgeItems,
  inquiries,
  orderMonitors,
  noaConfig,
  bridgeUrl,
  bridgeReachable,
  bridgeStreamConnected = false,
  isMobileHub = false,
  initialPrompt,
  initialContactPhoneKey,
  onConsumeInitialContext,
  onCreateTask,
  onOpenContactCard,
  onKnowledgeInjected,
  onRefreshBridge,
}) => {
  const [messages, setMessages] = useState<RamiWorkspaceMessage[]>(loadStoredMessages);
  const [pendingState, setPendingState] = useState<RamiPendingFlowState>({mode: 'idle'});
  const [composerText, setComposerText] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  const [audioEnabled, setAudioEnabled] = useState<boolean>(isNoaAudioEnabled);
  const [pushReady, setPushReady] = useState<boolean>(false);
  const [enablingPush, setEnablingPush] = useState<boolean>(false);
  const [israelClockNow, setIsraelClockNow] = useState<string>(() =>
    formatIsraelClock(Date.now()),
  );

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const handledInitialRef = useRef<string>('');

  // Persist thread locally across screen switches
  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-60)));
    } catch {
      // Ignore quota errors
    }
  }, [messages]);

  // Keep Asia/Jerusalem clock fresh every 30s
  useEffect(() => {
    setIsraelClockNow(formatIsraelClock(Date.now()));
    const timer = setInterval(() => {
      setIsraelClockNow(formatIsraelClock(Date.now()));
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Sync audio preference & OneSignal status
  useEffect(() => {
    const unsub = subscribeNoaAudioPreference(setAudioEnabled);
    void getOneSignalClientStatus().then((st) => {
      setPushReady(st.permission === 'granted' && st.optedIn);
    });
    return unsub;
  }, []);

  // Scroll smoothly to bottom on new bubbles
  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({behavior: 'smooth', block: 'end'});
  }, [messages.length, isProcessing]);

  const auditsSummary = useMemo(() => {
    const audits = computeConversationFlowAudits({
      contacts,
      knowledgeItems,
      inquiries,
      orderMonitors,
      routingConfig: noaConfig.routingConfig,
    });
    const avg = audits.length
      ? Math.round(audits.reduce((sum, a) => sum + a.score, 0) / audits.length)
      : 100;
    const needsImprovement = audits.filter((a) => a.needsImprovement).length;
    return {total: audits.length, avg, needsImprovement};
  }, [contacts, knowledgeItems, inquiries, orderMonitors, noaConfig.routingConfig]);

  const appendMessages = useCallback((...newItems: RamiWorkspaceMessage[]) => {
    setMessages((prev) => [...prev, ...newItems].slice(-60));
  }, []);

  const submitFreeFormText = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean || isProcessing) return;

      void unlockNoaAlertAudio();
      const now = Date.now();
      const localTimeIL = formatIsraelClock(now);
      const userBubble: RamiWorkspaceMessage = {
        id: `rami_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        sender: 'rami',
        text: clean,
        timestampMs: now,
        localTimeIL,
      };

      appendMessages(userBubble);
      setComposerText('');
      setIsProcessing(true);

      try {
        const result = await processRamiFreeFormTurn({
          rawInput: clean,
          pendingState,
          uid,
          contacts,
          knowledgeItems,
          inquiries,
          orderMonitors,
          noaConfig,
          bridgeUrl,
          bridgeReachable,
          onCreateTask,
          onKnowledgeInjected,
        });
        appendMessages(result.reply);
        setPendingState(result.nextState);
        if (result.shouldPlayChime) {
          void playNoaAlertSound();
        }
      } finally {
        setIsProcessing(false);
      }
    },
    [
      isProcessing,
      appendMessages,
      pendingState,
      uid,
      contacts,
      knowledgeItems,
      inquiries,
      orderMonitors,
      noaConfig,
      bridgeUrl,
      bridgeReachable,
      onCreateTask,
      onKnowledgeInjected,
    ],
  );

  // Handle jump from Extended Knowledge / Contact Card / Studio with prefilled prompt or contact
  useEffect(() => {
    const signature = `${initialContactPhoneKey || ''}::${initialPrompt || ''}`;
    if ((!initialContactPhoneKey && !initialPrompt) || handledInitialRef.current === signature) {
      return;
    }
    handledInitialRef.current = signature;

    if (initialPrompt) {
      void submitFreeFormText(initialPrompt);
      onConsumeInitialContext?.();
      return;
    }

    if (initialContactPhoneKey) {
      const contact = contacts.find((c) => c.phoneKey === initialContactPhoneKey);
      if (contact) {
        const name = contact.identity.displayName || initialContactPhoneKey;
        void submitFreeFormText(`שאל על ידע ${name}`);
      }
      onConsumeInitialContext?.();
    }
  }, [
    initialPrompt,
    initialContactPhoneKey,
    contacts,
    submitFreeFormText,
    onConsumeInitialContext,
  ]);

  const handleQuickAction = (actionId: RamiQuickActionId) => {
    void unlockNoaAlertAudio();
    const item = QUICK_ACTIONS.find((q) => q.id === actionId);
    if (!item) return;
    // Reset any stale flow when pressing a top-level quick action button
    setPendingState({mode: 'idle'});
    const now = Date.now();
    const localTimeIL = formatIsraelClock(now);
    const userBubble: RamiWorkspaceMessage = {
      id: `rami_qa_${now.toString(36)}`,
      sender: 'rami',
      text: item.label,
      timestampMs: now,
      localTimeIL,
    };
    appendMessages(userBubble);
    setIsProcessing(true);
    void processRamiFreeFormTurn({
      rawInput: item.prompt,
      pendingState: {mode: 'idle'},
      uid,
      contacts,
      knowledgeItems,
      inquiries,
      orderMonitors,
      noaConfig,
      bridgeUrl,
      bridgeReachable,
      onCreateTask,
      onKnowledgeInjected,
    })
      .then((res) => {
        appendMessages(res.reply);
        setPendingState(res.nextState);
        if (res.shouldPlayChime) {
          void playNoaAlertSound();
        }
      })
      .finally(() => {
        setIsProcessing(false);
        inputRef.current?.focus();
      });
  };

  const handleBubbleActionClick = async (action: RamiBubbleAction) => {
    void unlockNoaAlertAudio();
    const now = Date.now();
    const localTimeIL = formatIsraelClock(now);

    if (action.kind === 'quick_action') {
      handleQuickAction(action.actionId);
      return;
    }

    if (action.kind === 'open_contact') {
      onOpenContactCard?.(action.phoneKey);
      return;
    }

    if (action.kind === 'select_candidate') {
      const userBubble: RamiWorkspaceMessage = {
        id: `rami_sel_${now.toString(36)}`,
        sender: 'rami',
        text: action.label,
        timestampMs: now,
        localTimeIL,
      };
      const turn = buildCandidateSelectionTurn({
        candidate: action.candidate,
        pendingState,
        nextIntent: action.nextIntent,
        knowledgeItems,
        orderMonitors,
        inquiries,
      });
      appendMessages(userBubble, turn.reply);
      setPendingState(turn.nextState);
      inputRef.current?.focus();
      return;
    }

    if (action.kind === 'save_training_rule') {
      const userBubble: RamiWorkspaceMessage = {
        id: `rami_tr_${now.toString(36)}`,
        sender: 'rami',
        text: `שמור כלל אימון חדש עבור ${action.displayName}`,
        timestampMs: now,
        localTimeIL,
      };
      const promptBubble: RamiWorkspaceMessage = {
        id: `noa_tr_${now.toString(36)}`,
        sender: 'noa',
        headline: `כלל אימון חדש עבור ${action.displayName}`,
        text: action.suggestedRule
          ? `כתוב את הכלל החדש בהודעה למטה, או לחץ לאישור ההמלצה המוכנה:\n"${action.suggestedRule}"`
          : `איזה כלל קבוע תרצה שאטמיע לשיחות עם ${action.displayName}?`,
        actions: action.suggestedRule
          ? [
              {
                id: `confirm_rule_${action.phoneKey}_${now}`,
                label: 'אשר ושמור כלל מומלץ זה עכשיו',
                kind: 'confirm_suggested_rule',
                variant: 'primary',
                phoneKey: action.phoneKey,
                displayName: action.displayName,
                ruleText: action.suggestedRule,
              },
            ]
          : undefined,
        timestampMs: now + 1,
        localTimeIL,
      };
      appendMessages(userBubble, promptBubble);
      setPendingState({
        mode: 'awaiting_training_rule',
        phoneKey: action.phoneKey,
        displayName: action.displayName,
        suggestedRule: action.suggestedRule,
      });
      inputRef.current?.focus();
      return;
    }

    if (action.kind === 'confirm_suggested_rule') {
      const targetContact = contacts.find((c) => c.phoneKey === action.phoneKey);
      if (!targetContact) return;
      setIsProcessing(true);
      try {
        const injected = await injectKnowledgeDual({
          uid,
          contact: targetContact,
          title: 'כלל אימון חדש מראמי',
          content: action.ruleText,
          category: 'tone_rule',
          site: action.site,
          bridgeUrl,
          bridgeReachable,
          noaConfig,
        });
        onKnowledgeInjected?.(injected.updatedContact, injected.savedItem);
        appendMessages({
          id: `noa_rule_ok_${Date.now().toString(36)}`,
          sender: 'noa',
          headline: `כלל האימון נשמר ל-${action.displayName}`,
          text: `"${action.ruleText}" נכנס לכרטיס הידע בענן ובשרת המקומי.`,
          htmlBlocks: [
            {
              type: 'sync_receipt',
              firebaseOk: injected.firebaseOk,
              localServerOk: injected.localServerOk,
              localTimeIL: injected.localTimeIL,
              detail: `כלל אימון קבוע · ${action.displayName}`,
            },
          ],
          syncState: {
            firebaseOk: injected.firebaseOk,
            localServerOk: injected.localServerOk,
            localTimeIL: injected.localTimeIL,
          },
          timestampMs: Date.now(),
          localTimeIL: injected.localTimeIL,
        });
        setPendingState({mode: 'idle'});
        void playNoaAlertSound();
      } finally {
        setIsProcessing(false);
      }
      return;
    }

    if (action.kind === 'send_task') {
      setIsProcessing(true);
      try {
        const res = await onCreateTask({
          title: action.title,
          kind: 'work',
          place: action.place || 'חדר עבודה ראמי · ח. סבן',
        });
        const taskTimeIL = formatIsraelClock(Date.now());
        void triggerOneSignalPushViaServer({
          title: `📌 משימה מראמי: ${res.task.title}`,
          message: `${res.task.place || 'ח. סבן'} · ${taskTimeIL}`,
          category: 'task',
          dedupKey: `rami_act_task_${res.task.id}`,
          url: '/?screen=rami_room',
          bridgeUrl,
          bridgeReachable,
        });
        appendMessages({
          id: `noa_task_act_${Date.now().toString(36)}`,
          sender: 'noa',
          headline: 'המשימה נשמרה ונשלחה להתראה',
          text: `"${res.task.title}" הועברה ללוח המשימות, ליומן ולשרת המקומי.`,
          htmlBlocks: [
            {
              type: 'sync_receipt',
              firebaseOk: true,
              localServerOk: res.bridgeOk,
              localTimeIL: taskTimeIL,
              detail: `משימה #${res.task.id}${res.savedToCalendar ? ' · מתוזמנת ביומן' : ''}`,
            },
          ],
          syncState: {
            firebaseOk: true,
            localServerOk: res.bridgeOk,
            localTimeIL: taskTimeIL,
          },
          timestampMs: Date.now(),
          localTimeIL: taskTimeIL,
        });
        void playNoaAlertSound();
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const handleToggleAudio = () => {
    const next = !audioEnabled;
    setNoaAudioEnabled(next);
    setAudioEnabled(next);
    if (next) {
      void unlockNoaAlertAudio().then(() => playNoaAlertSound({force: true}));
    }
  };

  const handleEnableOneSignal = async () => {
    setEnablingPush(true);
    const res = await requestRamiPushOptIn('rami_owner', uid);
    setEnablingPush(false);
    setPushReady(res.permission === 'granted' && res.optedIn);
    if (res.ok) {
      void playNoaAlertSound();
    }
  };

  const pendingHintLabel = useMemo(() => {
    switch (pendingState.mode) {
      case 'awaiting_update_target':
        return 'ממתין לשם הלקוח או הנושא לעדכון הידע';
      case 'awaiting_update_content':
        return `ממתין לתוכן העדכון עבור ${pendingState.target.displayName}`;
      case 'awaiting_query_target':
        return 'ממתין לשם הלקוח או המוצר לשאילתה';
      case 'awaiting_disambiguation':
        return `בחר כרטיס מתאים מתוך ההתאמות ל-"${pendingState.originalQuery}"`;
      case 'awaiting_task_text':
        return 'ממתין לתיאור המשימה לשליחה';
      case 'awaiting_training_rule':
        return `ממתין לכלל האימון החדש עבור ${pendingState.displayName}`;
      default:
        return null;
    }
  }, [pendingState]);

  const containerHeightClass = isMobileHub
    ? 'h-[calc(100dvh-3.5rem-3.75rem-env(safe-area-inset-bottom))]'
    : 'flex-1 min-h-0';

  return (
    <div
      className={`mx-auto flex w-full max-w-7xl flex-1 gap-4 overflow-hidden ${containerHeightClass} lg:px-4 lg:py-3`}
    >
      {/* Main WhatsApp Chat Column */}
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden border-[#CBD5E1] bg-[#EFEAE2] lg:rounded-2xl lg:border">
        {/* WhatsApp-Style Top Header */}
        <header className="flex shrink-0 items-center justify-between gap-2 bg-[#075E54] px-3 py-2.5 text-white">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 font-bold text-white">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold leading-tight">
                נועה · חדר עבודה ראמי
              </h1>
              <p className="truncate text-[11px] text-emerald-100 tabular-nums">
                {bridgeReachable
                  ? bridgeStreamConnected
                    ? 'שרת מקומי מחובר · זרם חי'
                    : 'שרת מקומי + Firebase מסונכרנים'
                  : 'ענן Firebase פעיל · שרת מקומי ממתין'}
                {' · '}
                {israelClockNow}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleAudio}
              aria-label={audioEnabled ? 'השתק צלילי התראה' : 'הפעל צליל התראה MP3'}
              title={audioEnabled ? 'שמע MP3 פעיל' : 'שמע מושתק'}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap"
            >
              {audioEnabled ? (
                <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{audioEnabled ? 'שמע פעיל' : 'מושתק'}</span>
            </button>

            <button
              type="button"
              disabled={enablingPush}
              onClick={() => void handleEnableOneSignal()}
              title={`OneSignal App: ${ONESIGNAL_APP_ID}`}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/25 disabled:opacity-60 whitespace-nowrap"
            >
              <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">
                {pushReady ? 'Push מחובר' : enablingPush ? 'מחבר...' : 'חבר Push'}
              </span>
            </button>

            {onRefreshBridge && (
              <button
                type="button"
                onClick={() => onRefreshBridge()}
                aria-label="רענן חיבור שרת מקומי"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </header>

        {/* Active Flow Context Strip (only when inside multi-turn prompt) */}
        {pendingHintLabel && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-[#0F172A]">
            <span className="truncate font-medium">{pendingHintLabel}</span>
            <button
              type="button"
              onClick={() => setPendingState({mode: 'idle'})}
              className="shrink-0 font-bold text-[#075E54] underline whitespace-nowrap"
            >
              חזור לשיחה חופשית
            </button>
          </div>
        )}

        {/* Messages Stream (HTML Bubbles) */}
        <div
          className="flex-1 overflow-y-auto px-3 py-3 space-y-3"
          style={{
            backgroundImage:
              'radial-gradient(rgba(7, 94, 84, 0.05) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        >
          {messages.map((msg) => {
            const isRami = msg.sender === 'rami';
            return (
              <div
                key={msg.id}
                className={`flex w-full ${isRami ? 'justify-start' : 'justify-end'}`}
              >
                <article
                  className={`flex max-w-[92%] sm:max-w-[80%] flex-col gap-2 rounded-2xl px-3.5 py-2.5 text-sm shadow-xs ${
                    isRami
                      ? 'rounded-tr-xs border border-[#BBF7D0] bg-[#E7F8EE] text-[#0F172A]'
                      : 'rounded-tl-xs border border-[#E2E8F0] bg-white text-[#0F172A]'
                  }`}
                >
                  {msg.headline && (
                    <h2 className="text-sm font-bold leading-snug text-[#075E54]">
                      {msg.headline}
                    </h2>
                  )}

                  {msg.text && (
                    <p className="whitespace-pre-line text-[13px] leading-relaxed text-[#1E293B]">
                      {msg.text}
                    </p>
                  )}

                  {/* Rich HTML Structured Blocks Inside Bubble */}
                  {msg.htmlBlocks && msg.htmlBlocks.length > 0 && (
                    <div className="flex flex-col gap-2">
                      {msg.htmlBlocks.map((block, bIdx) => {
                        if (block.type === 'paragraph') {
                          return (
                            <p
                              key={bIdx}
                              className="whitespace-pre-line text-[13px] leading-relaxed text-[#1E293B]"
                            >
                              {block.text}
                            </p>
                          );
                        }

                        if (block.type === 'kv_card') {
                          return (
                            <div
                              key={bIdx}
                              className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs"
                            >
                              <div className="font-bold text-[#0F172A]">{block.title}</div>
                              {block.subtitle && (
                                <div className="mt-0.5 text-[11px] text-[#475569]">
                                  {block.subtitle}
                                </div>
                              )}
                              <dl className="mt-2 divide-y divide-slate-200">
                                {block.rows.map((r, rIdx) => (
                                  <div key={rIdx} className="py-1.5">
                                    <dt className="text-[11px] font-semibold text-[#475569]">
                                      {r.label}
                                    </dt>
                                    <dd className="mt-0.5 whitespace-pre-line text-xs font-medium text-[#0F172A]">
                                      {r.value}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            </div>
                          );
                        }

                        if (block.type === 'flow_item') {
                          const {audit} = block;
                          return (
                            <div
                              key={audit.phoneKey}
                              className="flex flex-col gap-2 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-bold text-[#0F172A]">
                                    {audit.displayName}
                                  </p>
                                  <p className="text-[11px] text-[#475569] tabular-nums">
                                    {audit.formattedPhone} · {audit.lastTimestampIL}
                                  </p>
                                </div>

                                <div className="shrink-0 text-left">
                                  <span
                                    className={`block text-xs font-bold tabular-nums ${
                                      audit.needsImprovement
                                        ? 'text-[#B45309]'
                                        : 'text-[#15803D]'
                                    }`}
                                  >
                                    מדד שיחה: {audit.score}/100
                                  </span>
                                  <span
                                    className={`block text-[11px] font-bold ${
                                      audit.needsImprovement
                                        ? 'text-[#B45309]'
                                        : 'text-[#15803D]'
                                    }`}
                                  >
                                    {audit.statusLabel}
                                  </span>
                                </div>
                              </div>

                              <p className="line-clamp-2 text-[11px] text-[#334155]">
                                {audit.lastMessagePreview}
                              </p>

                              <p className="text-[11px] font-medium text-[#475569]">
                                אבחנה: {audit.reasons.join(' · ')}
                              </p>

                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleBubbleActionClick({
                                      id: `inline_rule_${audit.phoneKey}`,
                                      label: 'שמור כלל אימון חדש',
                                      kind: 'save_training_rule',
                                      phoneKey: audit.phoneKey,
                                      displayName: audit.displayName,
                                      suggestedRule: audit.suggestedTrainingRule,
                                    })
                                  }
                                  className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-[#075E54] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#064e46] whitespace-nowrap"
                                >
                                  <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>שמור כלל אימון חדש</span>
                                </button>

                                {onOpenContactCard && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenContactCard(audit.phoneKey)}
                                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#0F172A] hover:bg-slate-50 whitespace-nowrap"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>כרטיס לקוח</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        }

                        if (block.type === 'sync_receipt') {
                          return (
                            <div
                              key={bIdx}
                              className="flex flex-col gap-1 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-[#0F172A]"
                            >
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
                                <span
                                  className={
                                    block.firebaseOk ? 'text-[#15803D]' : 'text-[#B45309]'
                                  }
                                >
                                  Firebase: {block.firebaseOk ? 'הוזרק וסונכרן ✓' : 'שמירה מקומית בלבד'}
                                </span>
                                <span
                                  className={
                                    block.localServerOk ? 'text-[#15803D]' : 'text-[#475569]'
                                  }
                                >
                                  שרת מקומי: {block.localServerOk ? 'הוזרק בזמן אמת ✓' : 'ממתין לחיבור'}
                                </span>
                              </div>
                              <div className="text-[#475569] tabular-nums">
                                {block.detail} · {block.localTimeIL}
                              </div>
                            </div>
                          );
                        }

                        return null;
                      })}
                    </div>
                  )}

                  {/* Interactive Bubble Action Buttons */}
                  {msg.actions && msg.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {msg.actions.map((act) => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => void handleBubbleActionClick(act)}
                          className={`inline-flex min-h-10 items-center justify-center rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${
                            act.variant === 'primary'
                              ? 'bg-[#075E54] text-white hover:bg-[#064e46]'
                              : act.variant === 'warning'
                                ? 'border border-amber-300 bg-amber-50 text-[#B45309] hover:bg-amber-100'
                                : 'border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] hover:bg-slate-100'
                          }`}
                        >
                          {act.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Message Footer Timestamp (Asia/Jerusalem) */}
                  <div className="flex items-center justify-end gap-1 text-[10px] text-[#64748B] tabular-nums">
                    <span>{msg.localTimeIL}</span>
                    {isRami && (
                      <CheckCheck
                        className="h-3.5 w-3.5 text-[#0284C7]"
                        aria-hidden="true"
                      />
                    )}
                    {!isRami && msg.syncState && (
                      <Check
                        className="h-3 w-3 text-[#15803D]"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                </article>
              </div>
            );
          })}

          {isProcessing && (
            <div className="flex justify-end">
              <div className="rounded-2xl rounded-tl-xs border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-medium text-[#475569]">
                נועה בודקת ומעדכנת בענן ובשרת המקומי...
              </div>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Sticky Bottom Quick-Action Bar + Free-Form Input */}
        <footer className="shrink-0 border-t border-[#CBD5E1] bg-[#F0F2F5] px-2.5 pb-2.5 pt-2">
          <div className="no-scrollbar mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {QUICK_ACTIONS.map(({id, label, Icon}) => (
              <button
                key={id}
                type="button"
                disabled={isProcessing}
                onClick={() => handleQuickAction(id)}
                className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-bold text-[#075E54] hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap"
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitFreeFormText(composerText);
            }}
            className="flex items-center gap-2"
          >
            <input
              ref={inputRef}
              type="text"
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              placeholder="כתוב לנועה בשפה חופשית (למשל: דודי, מי פנה, עדכון ידע)..."
              className="min-h-11 flex-1 rounded-2xl border border-[#CBD5E1] bg-white px-4 py-2 text-base text-[#0F172A] placeholder:text-[#64748B] focus:border-[#075E54] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!composerText.trim() || isProcessing}
              aria-label="שלח הודעה לנועה"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#075E54] text-white transition-colors hover:bg-[#064e46] disabled:opacity-50"
            >
              <Send className="h-5 w-5" aria-hidden="true" />
            </button>
          </form>
        </footer>
      </section>

      {/* Desktop Context & Dual-Injection Monitor Sidebar */}
      <aside className="hidden w-80 shrink-0 flex-col gap-3 overflow-y-auto lg:flex">
        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-4">
          <h2 className="text-sm font-bold text-[#0F172A]">סנכרון כפול בזמן אמת</h2>
          <p className="mt-1 text-xs text-[#475569]">
            כל פקודה, כלל אימון או משימה מוזרקים במקביל לענן ולשרת המקומי.
          </p>

          <div className="mt-3 flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between rounded-xl bg-[#F4F6F8] px-3 py-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                <Cloud className="h-4 w-4 text-[#075E54]" aria-hidden="true" />
                Firebase Firestore
              </span>
              <span className="font-bold text-[#15803D]">פעיל</span>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-[#F4F6F8] px-3 py-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                <Database className="h-4 w-4 text-[#075E54]" aria-hidden="true" />
                שרת נועה מקומי
              </span>
              <span
                className={`font-bold ${
                  bridgeReachable ? 'text-[#15803D]' : 'text-[#B45309]'
                }`}
              >
                {bridgeReachable ? 'מחובר' : 'ממתין לכתובת'}
              </span>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-[#F4F6F8] px-3 py-2">
              <span className="font-semibold text-[#0F172A]">שעון ישראל</span>
              <span className="font-mono text-[11px] font-bold text-[#0F172A] tabular-nums">
                {israelClockNow}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-4">
          <h2 className="text-sm font-bold text-[#0F172A]">מדד שיחה ואימון חי</h2>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-[#F4F6F8] p-2.5">
              <p className="text-[11px] text-[#475569]">ציון ממוצע</p>
              <p className="mt-0.5 text-lg font-bold text-[#075E54] tabular-nums">
                {auditsSummary.avg}/100
              </p>
            </div>
            <div className="rounded-xl bg-[#F4F6F8] p-2.5">
              <p className="text-[11px] text-[#475569]">טעון שיפור</p>
              <p className="mt-0.5 text-lg font-bold text-[#B45309] tabular-nums">
                {auditsSummary.needsImprovement}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleQuickAction('who_contacted')}
            className="mt-3 inline-flex min-h-10 w-full items-center justify-center rounded-xl border border-[#075E54] bg-white px-3 py-2 text-xs font-bold text-[#075E54] hover:bg-emerald-50"
          >
            הצג זרימות שיחה ומדדים
          </button>
        </div>

        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-4">
          <h2 className="text-sm font-bold text-[#0F172A]">התראות ושמע MP3</h2>
          <p className="mt-1 text-xs text-[#475569]">
            צליל התראה מובנה מסונכרן עם OneSignal ופוש למכשיר של ראמי.
          </p>
          <div className="mt-3 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                void unlockNoaAlertAudio().then(() => playNoaAlertSound({force: true}));
              }}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-[#075E54] px-3 py-2 text-xs font-bold text-white hover:bg-[#064e46]"
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
              <span>נגן בדיקת התראה (MP3)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMessages([createWelcomeMessage()]);
                setPendingState({mode: 'idle'});
              }}
              className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#475569] hover:text-[#0F172A]"
            >
              נקה תצוגת שיחה
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
