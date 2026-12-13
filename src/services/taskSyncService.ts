import {NoaTaskItem} from '../types/noaServer';
import {buildBridgeHeaders, normalizePhoneKey, resolveLocalBridgeUrl} from './firestoreWorkspace';
import {
  OneSignalPushTriggerResult,
  triggerOneSignalPushViaServer,
} from './oneSignalClient';
import {sendWhatsAppMessage} from './whatsappApi';

export type TaskChannelMode = 'auto' | 'local' | 'cloud';

export interface TaskWhatsAppDispatchResult {
  ok: boolean;
  channelUsed: 'local' | 'cloud' | 'preview' | 'none';
  savedToBridge: boolean;
  messageId?: string;
  error?: string;
  cardText: string;
  pushResult?: OneSignalPushTriggerResult;
}

const WEEK_DAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

export function formatTaskWhatsAppCardClient(
  task: NoaTaskItem,
  opts: {isTest?: boolean; isCheck?: boolean; action?: 'create' | 'activate'} = {},
): string {
  const isPrivate = task.kind === 'private';
  const kindLabel = isPrivate ? 'פרטי 🔒' : 'עבודה 💼';
  const emoji = opts.isTest
    ? '🧪'
    : opts.isCheck
      ? '🔎'
      : opts.action === 'activate'
        ? '⚡'
        : isPrivate
          ? '🔒'
          : '💼';
  const headline = opts.isTest
    ? 'בדיקת משימה וווטסאפ לראמי'
    : opts.isCheck
      ? 'בדיקת משימה פעילה'
      : opts.action === 'activate'
        ? 'משימה הופעלה בלוח המשימות'
        : isPrivate
          ? 'משימה פרטית חדשה נוספה'
          : 'משימת עבודה חדשה נוספה';

  const scheduleLabel =
    task.dow != null && WEEK_DAYS_HE[Number(task.dow)]
      ? `כל יום ${WEEK_DAYS_HE[Number(task.dow)]}${task.dueTime ? ` · ${task.dueTime}` : ''}`
      : [task.dueDate || '', task.dueTime || ''].filter(Boolean).join(' · ') || 'ללא שעה קבועה';

  const sep = '━━━━━━━━━━━━━━━━━━━━━━━━━━━━';
  const lines = [
    `${emoji} *${headline}*`,
    sep,
    `📝 *כותרת:* ${task.title}`,
    `🏷️ *סוג:* ${kindLabel}`,
    `⏰ *מועד:* ${scheduleLabel}`,
    task.place ? `📍 *מיקום:* ${task.place}` : null,
    `📌 *סטטוס:* ${task.status === 'done' ? 'בוצעה ✅' : 'פעילה 🟢'}`,
    `🔢 *מזהה:* ${task.id}`,
    '',
    opts.isTest
      ? 'בדיקת סנכרון (ממשק + Firestore + tasks.json + וואטסאפ ראמי) הושלמה.'
      : 'נשמר ב-Firestore וביומן · תזכורת נוספת תישלח לפני שעת היעד.',
  ].filter((l) => l !== null);

  return lines.join('\n');
}

function parseBridgePushResult(data?: Record<string, unknown>): OneSignalPushTriggerResult | undefined {
  const raw =
    (data?.push as Record<string, unknown> | undefined) ||
    ((data?.whatsapp as Record<string, unknown> | undefined)?.push as
      | Record<string, unknown>
      | undefined);
  if (!raw || typeof raw !== 'object') return undefined;
  if (raw.ok === true && !raw.skipped) {
    return {
      ok: true,
      deduplicated: Boolean(raw.deduplicated),
      channel: 'local_bridge',
      notificationId: typeof raw.notificationId === 'string' ? raw.notificationId : undefined,
      recipients: typeof raw.recipients === 'number' ? raw.recipients : undefined,
    };
  }
  return undefined;
}

function buildTaskPushInput(
  task: NoaTaskItem,
  opts: {
    isTest?: boolean;
    isCheck?: boolean;
    action?: 'create' | 'activate';
    bridgeUrl?: string;
    bridgeReachable?: boolean;
  },
) {
  const actionKey = opts.isTest
    ? 'test'
    : opts.isCheck
      ? 'check'
      : opts.action === 'activate'
        ? 'activate'
        : 'create';

  const title = opts.isTest
    ? '🧪 בדיקת משימה והתראה — נועה AI'
    : opts.isCheck
      ? '🔎 בדיקת משימה פעילה'
      : opts.action === 'activate'
        ? '⚡ משימה הופעלה בלוח המשימות'
        : task.kind === 'private'
          ? '🔒 משימה פרטית חדשה'
          : '💼 משימת עבודה חדשה';

  const message =
    [task.title, task.dueTime || task.dueDate || '', task.place || ''].filter(Boolean).join(' · ') ||
    task.title;

  return {
    title,
    message,
    category: 'task' as const,
    dedupKey: `task:${task.id}:${actionKey}`,
    url: '/?screen=knowledge',
    ignoreMute: true,
    bridgeUrl: opts.bridgeUrl,
    bridgeReachable: opts.bridgeReachable,
    data: {
      taskId: task.id,
      kind: task.kind,
      action: actionKey,
    },
  };
}

export async function dispatchTaskToRamiWhatsApp(params: {
  task: NoaTaskItem;
  ownerPhone: string;
  bridgeUrl?: string;
  bridgeReachable?: boolean;
  bridgeNoaReady?: boolean;
  channelMode: TaskChannelMode;
  isTest?: boolean;
  isCheck?: boolean;
  action?: 'create' | 'activate';
}): Promise<TaskWhatsAppDispatchResult> {
  const {
    task,
    ownerPhone,
    bridgeUrl,
    bridgeReachable,
    bridgeNoaReady,
    channelMode,
    isTest,
    isCheck,
    action,
  } = params;
  const cardText = formatTaskWhatsAppCardClient(task, {isTest, isCheck, action});
  const trimmedBridge = resolveLocalBridgeUrl(bridgeUrl);
  const normalizedOwner = normalizePhoneKey(ownerPhone || '972508861080') || '972508861080';

  const ensureOneSignalPush = async (
    bridgePush?: OneSignalPushTriggerResult,
  ): Promise<OneSignalPushTriggerResult> => {
    if (bridgePush?.ok) return bridgePush;
    return triggerOneSignalPushViaServer(
      buildTaskPushInput(task, {
        isTest,
        isCheck,
        action,
        bridgeUrl: trimmedBridge,
        bridgeReachable,
      }),
    );
  };

  const postToBridge = async (
    endpoint: string,
    payload: Record<string, unknown>,
  ): Promise<{ok: boolean; data?: Record<string, unknown>; error?: string}> => {
    if (!trimmedBridge) return {ok: false, error: 'לא הוגדרה כתובת שרת מקומי (Bridge URL)'};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(`${trimmedBridge}${endpoint}`, {
        method: 'POST',
        headers: buildBridgeHeaders(trimmedBridge, true),
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        return {ok: false, data, error: String(data.error || `HTTP ${res.status}`)};
      }
      return {ok: true, data};
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.name === 'AbortError'
              ? 'השרת המקומי לא הגיב בזמן'
              : err.message
            : 'שגיאת חיבור לשרת המקומי',
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let savedToBridge = false;
  let capturedBridgePush: OneSignalPushTriggerResult | undefined;

  // 1) Local bridge route (when channelMode === 'local' OR 'auto' with reachable bridge)
  if (trimmedBridge && (channelMode === 'local' || (channelMode === 'auto' && bridgeReachable))) {
    if (isCheck) {
      const checkRes = await postToBridge(`/api/tasks/${encodeURIComponent(task.id)}/test`, {
        channel: channelMode,
        task,
      });
      capturedBridgePush = parseBridgePushResult(checkRes.data) || capturedBridgePush;
      if (checkRes.ok) {
        const wa = (checkRes.data?.whatsapp || {}) as Record<string, unknown>;
        if (wa.ok) {
          const pushResult = await ensureOneSignalPush(capturedBridgePush);
          return {
            ok: true,
            channelUsed: wa.channelUsed === 'cloud' ? 'cloud' : 'local',
            savedToBridge: true,
            messageId: typeof wa.messageId === 'string' ? wa.messageId : undefined,
            cardText,
            pushResult,
          };
        }
        if (channelMode === 'local') {
          const pushResult = await ensureOneSignalPush(capturedBridgePush);
          return {
            ok: false,
            channelUsed: 'local',
            savedToBridge: true,
            error: String(wa.error || 'וואטסאפ מקומי בשרת אינו מוכן לשליחה'),
            cardText,
            pushResult,
          };
        }
      } else if (channelMode === 'local') {
        const fallbackSend = await postToBridge('/api/send', {
          jid: `${normalizedOwner}@c.us`,
          text: cardText,
        });
        const pushResult = await ensureOneSignalPush(capturedBridgePush);
        if (fallbackSend.ok) {
          return {ok: true, channelUsed: 'local', savedToBridge: false, cardText, pushResult};
        }
        return {
          ok: false,
          channelUsed: 'local',
          savedToBridge: false,
          error: checkRes.error || fallbackSend.error || 'שליחה דרך השרת המקומי נכשלה',
          cardText,
          pushResult,
        };
      }
    } else if (action === 'activate') {
      const activateRes = await postToBridge(`/api/tasks/${encodeURIComponent(task.id)}/activate`, {
        channel: channelMode,
      });
      capturedBridgePush = parseBridgePushResult(activateRes.data) || capturedBridgePush;
      if (activateRes.ok) {
        savedToBridge = true;
        const wa = (activateRes.data?.whatsapp || {}) as Record<string, unknown>;
        if (wa.ok) {
          const pushResult = await ensureOneSignalPush(capturedBridgePush);
          return {
            ok: true,
            channelUsed: wa.channelUsed === 'cloud' ? 'cloud' : 'local',
            savedToBridge: true,
            messageId: typeof wa.messageId === 'string' ? wa.messageId : undefined,
            cardText,
            pushResult,
          };
        }
        if (channelMode === 'local') {
          const pushResult = await ensureOneSignalPush(capturedBridgePush);
          return {
            ok: false,
            channelUsed: 'local',
            savedToBridge: true,
            error: String(wa.error || 'המשימה הופעלה אך הוואטסאפ המקומי אינו מחובר'),
            cardText,
            pushResult,
          };
        }
      }
    }

    if (!isCheck) {
      const createRes = await postToBridge('/api/tasks', {
        ...task,
        channel: channelMode,
        isTest: Boolean(isTest),
        skipNotify: false,
      });
      capturedBridgePush = parseBridgePushResult(createRes.data) || capturedBridgePush;
      if (createRes.ok) {
        savedToBridge = true;
        const wa = (createRes.data?.whatsapp || {}) as Record<string, unknown>;
        if (wa.ok) {
          const pushResult = await ensureOneSignalPush(capturedBridgePush);
          return {
            ok: true,
            channelUsed: wa.channelUsed === 'cloud' ? 'cloud' : 'local',
            savedToBridge: true,
            messageId: typeof wa.messageId === 'string' ? wa.messageId : undefined,
            cardText,
            pushResult,
          };
        }
        if (channelMode === 'local') {
          const pushResult = await ensureOneSignalPush(capturedBridgePush);
          return {
            ok: false,
            channelUsed: 'local',
            savedToBridge: true,
            error: String(wa.error || 'המשימה נשמרה ב-tasks.json אך הוואטסאפ המקומי לא מחובר'),
            cardText,
            pushResult,
          };
        }
      } else if (channelMode === 'local') {
        const directSend = await postToBridge('/api/send', {
          jid: `${normalizedOwner}@c.us`,
          text: cardText,
        });
        const pushResult = await ensureOneSignalPush(capturedBridgePush);
        if (directSend.ok) {
          return {ok: true, channelUsed: 'local', savedToBridge: false, cardText, pushResult};
        }
        return {
          ok: false,
          channelUsed: 'local',
          savedToBridge: false,
          error: createRes.error || directSend.error || 'השרת המקומי אינו זמין לשליחה',
          cardText,
          pushResult,
        };
      }
    }
  } else if (channelMode === 'local') {
    const pushResult = await ensureOneSignalPush();
    return {
      ok: false,
      channelUsed: 'local',
      savedToBridge: false,
      error: !trimmedBridge
        ? 'לא הוגדרה כתובת שרת מקומי (Bridge URL) בהגדרות שרת נועה'
        : bridgeNoaReady === false
          ? 'השרת המקומי אינו מחובר כרגע'
          : 'השרת המקומי אינו זמין',
      cardText,
      pushResult,
    };
  }

  // If channelMode === 'cloud' and bridge is reachable, silently sync task to tasks.json without double-sending
  if (channelMode === 'cloud' && !isCheck && trimmedBridge && bridgeReachable) {
    const syncOnly = await postToBridge('/api/tasks', {
      ...task,
      skipNotify: true,
      skipPush: true,
    });
    savedToBridge = syncOnly.ok;
  }

  // 2) Meta Cloud API dispatch + OneSignal Push concurrently
  const [cloudRes, pushResult] = await Promise.all([
    sendWhatsAppMessage({
      to: `+${normalizedOwner}`,
      type: 'text',
      text: cardText,
    }),
    ensureOneSignalPush(capturedBridgePush),
  ]);

  if (cloudRes.ok) {
    return {
      ok: true,
      channelUsed: cloudRes.mode === 'live' ? 'cloud' : 'preview',
      savedToBridge,
      messageId: cloudRes.wamid,
      cardText,
      pushResult,
    };
  }

  return {
    ok: false,
    channelUsed: 'cloud',
    savedToBridge,
    error: cloudRes.error || 'שליחת הודעת הווטסאפ לראמי נכשלה',
    cardText,
    pushResult,
  };
}

export async function dispatchOwnerTextToRamiWhatsApp(params: {
  text: string;
  ownerPhone?: string;
  bridgeUrl?: string;
  bridgeReachable?: boolean;
  preferDailyReportEndpoint?: boolean;
}): Promise<{
  ok: boolean;
  channelUsed: 'local' | 'cloud' | 'preview' | 'none';
  error?: string;
}> {
  const normalizedOwner = normalizePhoneKey(params.ownerPhone || '972508861080') || '972508861080';
  const trimmedBridge = resolveLocalBridgeUrl(params.bridgeUrl);

  if (trimmedBridge && params.bridgeReachable) {
    try {
      const endpoint = params.preferDailyReportEndpoint ? '/api/daily-report/send' : '/api/send';
      const payload = {jid: `${normalizedOwner}@c.us`, text: params.text};
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(`${trimmedBridge}${endpoint}`, {
        method: 'POST',
        headers: buildBridgeHeaders(trimmedBridge, true),
        body: JSON.stringify(payload),
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timer);
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok && data.ok !== false) {
        return {ok: true, channelUsed: 'local'};
      }
    } catch {
      // Fall through to Cloud API
    }
  }

  const cloudRes = await sendWhatsAppMessage({
    to: `+${normalizedOwner}`,
    type: 'text',
    text: params.text,
  });

  if (cloudRes.ok) {
    return {ok: true, channelUsed: cloudRes.mode === 'live' ? 'cloud' : 'preview'};
  }

  return {
    ok: false,
    channelUsed: 'none',
    error: cloudRes.error || 'לא ניתן היה לשלוח דרך השרת המקומי או Cloud API',
  };
}
