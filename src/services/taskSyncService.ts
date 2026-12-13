import {NoaTaskItem} from '../types/noaServer';
import {buildBridgeHeaders, normalizePhoneKey, resolveLocalBridgeUrl} from './firestoreWorkspace';
import {sendWhatsAppMessage} from './whatsappApi';

export type TaskChannelMode = 'auto' | 'local' | 'cloud';

export interface TaskWhatsAppDispatchResult {
  ok: boolean;
  channelUsed: 'local' | 'cloud' | 'preview' | 'none';
  savedToBridge: boolean;
  messageId?: string;
  error?: string;
  cardText: string;
}

const WEEK_DAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

export function formatTaskWhatsAppCardClient(
  task: NoaTaskItem,
  opts: {isTest?: boolean; isCheck?: boolean} = {},
): string {
  const isPrivate = task.kind === 'private';
  const kindLabel = isPrivate ? 'פרטי 🔒' : 'עבודה 💼';
  const emoji = opts.isTest ? '🧪' : opts.isCheck ? '🔎' : isPrivate ? '🔒' : '💼';
  const headline = opts.isTest
    ? 'בדיקת משימה וווטסאפ לראמי'
    : opts.isCheck
      ? 'בדיקת משימה פעילה'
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

export async function dispatchTaskToRamiWhatsApp(params: {
  task: NoaTaskItem;
  ownerPhone: string;
  bridgeUrl?: string;
  bridgeReachable?: boolean;
  bridgeNoaReady?: boolean;
  channelMode: TaskChannelMode;
  isTest?: boolean;
  isCheck?: boolean;
}): Promise<TaskWhatsAppDispatchResult> {
  const {task, ownerPhone, bridgeUrl, bridgeReachable, bridgeNoaReady, channelMode, isTest, isCheck} =
    params;
  const cardText = formatTaskWhatsAppCardClient(task, {isTest, isCheck});
  const trimmedBridge = resolveLocalBridgeUrl(bridgeUrl);
  const normalizedOwner = normalizePhoneKey(ownerPhone || '972508861080') || '972508861080';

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

  // 1) Local bridge route (when channelMode === 'local' OR 'auto' with reachable bridge)
  if (trimmedBridge && (channelMode === 'local' || (channelMode === 'auto' && bridgeReachable))) {
    if (isCheck) {
      const checkRes = await postToBridge(`/api/tasks/${encodeURIComponent(task.id)}/test`, {
        channel: channelMode,
        task,
      });
      if (checkRes.ok) {
        const wa = (checkRes.data?.whatsapp || {}) as Record<string, unknown>;
        if (wa.ok) {
          return {
            ok: true,
            channelUsed: wa.channelUsed === 'cloud' ? 'cloud' : 'local',
            savedToBridge: true,
            messageId: typeof wa.messageId === 'string' ? wa.messageId : undefined,
            cardText,
          };
        }
        if (channelMode === 'local') {
          return {
            ok: false,
            channelUsed: 'local',
            savedToBridge: true,
            error: String(wa.error || 'וואטסאפ מקומי בשרת אינו מוכן לשליחה'),
            cardText,
          };
        }
      } else if (channelMode === 'local') {
        // Fallback for older local server without /api/tasks/:id/test: try /api/send
        const fallbackSend = await postToBridge('/api/send', {
          jid: `${normalizedOwner}@c.us`,
          text: cardText,
        });
        if (fallbackSend.ok) {
          return {ok: true, channelUsed: 'local', savedToBridge: false, cardText};
        }
        return {
          ok: false,
          channelUsed: 'local',
          savedToBridge: false,
          error: checkRes.error || fallbackSend.error || 'שליחה דרך השרת המקומי נכשלה',
          cardText,
        };
      }
    } else {
      const createRes = await postToBridge('/api/tasks', {
        ...task,
        channel: channelMode,
        isTest: Boolean(isTest),
        skipNotify: false,
      });
      if (createRes.ok) {
        savedToBridge = true;
        const wa = (createRes.data?.whatsapp || {}) as Record<string, unknown>;
        if (wa.ok) {
          return {
            ok: true,
            channelUsed: wa.channelUsed === 'cloud' ? 'cloud' : 'local',
            savedToBridge: true,
            messageId: typeof wa.messageId === 'string' ? wa.messageId : undefined,
            cardText,
          };
        }
        if (channelMode === 'local') {
          return {
            ok: false,
            channelUsed: 'local',
            savedToBridge: true,
            error: String(wa.error || 'המשימה נשמרה ב-tasks.json אך הוואטסאפ המקומי לא מחובר'),
            cardText,
          };
        }
      } else if (channelMode === 'local') {
        const directSend = await postToBridge('/api/send', {
          jid: `${normalizedOwner}@c.us`,
          text: cardText,
        });
        if (directSend.ok) {
          return {ok: true, channelUsed: 'local', savedToBridge: false, cardText};
        }
        return {
          ok: false,
          channelUsed: 'local',
          savedToBridge: false,
          error: createRes.error || directSend.error || 'השרת המקומי אינו זמין לשליחה',
          cardText,
        };
      }
    }
  } else if (channelMode === 'local') {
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
    };
  }

  // If channelMode === 'cloud' and bridge is reachable, silently sync task to tasks.json without double-sending
  if (channelMode === 'cloud' && !isCheck && trimmedBridge && bridgeReachable) {
    const syncOnly = await postToBridge('/api/tasks', {
      ...task,
      skipNotify: true,
    });
    savedToBridge = syncOnly.ok;
  }

  // 2) Meta Cloud API dispatch (explicit 'cloud' OR 'auto' fallback)
  const cloudRes = await sendWhatsAppMessage({
    to: `+${normalizedOwner}`,
    type: 'text',
    text: cardText,
  });

  if (cloudRes.ok) {
    return {
      ok: true,
      channelUsed: cloudRes.mode === 'live' ? 'cloud' : 'preview',
      savedToBridge,
      messageId: cloudRes.wamid,
      cardText,
    };
  }

  return {
    ok: false,
    channelUsed: 'cloud',
    savedToBridge,
    error: cloudRes.error || 'שליחת הודעת הווטסאפ לראמי נכשלה',
    cardText,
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
      const payload = params.preferDailyReportEndpoint
        ? {jid: `${normalizedOwner}@c.us`, text: params.text}
        : {jid: `${normalizedOwner}@c.us`, text: params.text};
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
