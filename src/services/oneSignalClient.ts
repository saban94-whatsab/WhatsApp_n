import {auth} from '../firebase';
import {buildBridgeHeaders, resolveLocalBridgeUrl} from './firestoreWorkspace';

export const ONESIGNAL_APP_ID = '84b888ea-c334-4529-abb4-5616fbaa6f5c';
export const RAMI_ONESIGNAL_EXTERNAL_ID = 'rami_owner';

export interface OneSignalClientStatus {
  supported: boolean;
  ready: boolean;
  permission: NotificationPermission | 'unsupported';
  optedIn: boolean;
  subscriptionId: string;
  externalId: string;
}

export interface OneSignalPushTriggerResult {
  ok: boolean;
  skipped?: boolean;
  deduplicated?: boolean;
  channel?: 'vercel_api' | 'local_bridge' | 'none';
  notificationId?: string;
  recipients?: number;
  error?: string;
}

interface NoaOneSignalWindowHelper {
  appId?: string;
  ready?: boolean;
  loginExternalId?: (
    externalId: string,
    tags?: Record<string, string>,
  ) => Promise<{ok: boolean; externalId?: string; error?: string}>;
  requestPushOptIn?: (
    externalId: string,
    tags?: Record<string, string>,
  ) => Promise<{
    ok: boolean;
    permission?: NotificationPermission | 'unsupported';
    optedIn?: boolean;
    subscriptionId?: string;
    externalId?: string;
    error?: string;
  }>;
  getPushState?: () => Promise<{
    ready?: boolean;
    permission?: NotificationPermission | 'unsupported';
    optedIn?: boolean;
    subscriptionId?: string;
    externalId?: string;
  }>;
}

function getWindowOneSignalHelper(): NoaOneSignalWindowHelper | null {
  if (typeof window === 'undefined') return null;
  const helper = (window as unknown as {__noaOneSignal?: NoaOneSignalWindowHelper}).__noaOneSignal;
  return helper || null;
}

function buildRamiTags(uid?: string): Record<string, string> {
  return {
    role: 'owner',
    owner_name: 'rami',
    owner_phone: '972508861080',
    owner_lid: '140901368230048',
    ...(uid ? {firebase_uid: uid} : {}),
  };
}

export async function getOneSignalClientStatus(): Promise<OneSignalClientStatus> {
  const supported = typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;
  const fallbackPermission: NotificationPermission | 'unsupported' =
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported';

  const helper = getWindowOneSignalHelper();
  if (!helper?.getPushState) {
    return {
      supported,
      ready: false,
      permission: fallbackPermission,
      optedIn: false,
      subscriptionId: '',
      externalId: '',
    };
  }

  try {
    const state = await helper.getPushState();
    return {
      supported,
      ready: Boolean(state.ready),
      permission: state.permission || fallbackPermission,
      optedIn: Boolean(state.optedIn),
      subscriptionId: String(state.subscriptionId || ''),
      externalId: String(state.externalId || ''),
    };
  } catch {
    return {
      supported,
      ready: false,
      permission: fallbackPermission,
      optedIn: false,
      subscriptionId: '',
      externalId: '',
    };
  }
}

export async function syncRamiOneSignalIdentity(
  externalId: string = RAMI_ONESIGNAL_EXTERNAL_ID,
  uid?: string,
): Promise<{ok: boolean; error?: string}> {
  const helper = getWindowOneSignalHelper();
  if (!helper?.loginExternalId) {
    return {ok: false, error: 'OneSignal SDK helper is not loaded'};
  }
  return helper.loginExternalId(externalId, buildRamiTags(uid));
}

export async function syncOneSignalIfGranted(
  externalId: string = RAMI_ONESIGNAL_EXTERNAL_ID,
  uid?: string,
): Promise<void> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  await syncRamiOneSignalIdentity(externalId, uid).catch(() => {});
}

export async function requestRamiPushOptIn(
  externalId: string = RAMI_ONESIGNAL_EXTERNAL_ID,
  uid?: string,
): Promise<OneSignalClientStatus & {ok: boolean; error?: string}> {
  const supported = typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;
  if (!supported) {
    return {
      ok: false,
      supported: false,
      ready: false,
      permission: 'unsupported',
      optedIn: false,
      subscriptionId: '',
      externalId: '',
      error: 'הדפדפן או המכשיר הנוכחי אינם תומכים בהתראות Push.',
    };
  }

  const helper = getWindowOneSignalHelper();
  if (!helper?.requestPushOptIn) {
    return {
      ok: false,
      supported,
      ready: false,
      permission: Notification.permission,
      optedIn: false,
      subscriptionId: '',
      externalId: '',
      error: 'רכיב OneSignal Web SDK עדיין נטען. נסה שוב בעוד רגע.',
    };
  }

  const res = await helper.requestPushOptIn(externalId, buildRamiTags(uid));
  const permission = res.permission || Notification.permission;
  if (!res.ok) {
    return {
      ok: false,
      supported,
      ready: true,
      permission,
      optedIn: Boolean(res.optedIn),
      subscriptionId: String(res.subscriptionId || ''),
      externalId: String(res.externalId || ''),
      error: res.error || 'שיוך המכשיר ל-OneSignal נכשל.',
    };
  }

  return {
    ok: permission === 'granted' || Boolean(res.optedIn),
    supported,
    ready: true,
    permission,
    optedIn: Boolean(res.optedIn),
    subscriptionId: String(res.subscriptionId || ''),
    externalId: String(res.externalId || externalId),
    ...(permission === 'denied'
      ? {error: 'התראות הדפדפן חסומות במכשיר — יש לאשר התראות בהגדרות Chrome/אפליקציה.'}
      : {}),
  };
}

export async function triggerOneSignalPushViaServer(params: {
  title: string;
  message: string;
  category?: 'task' | 'whatsapp_business' | 'whatsapp_personal' | 'handoff' | 'test';
  dedupKey?: string;
  url?: string;
  data?: Record<string, unknown>;
  bridgeUrl?: string;
  bridgeReachable?: boolean;
  ignoreMute?: boolean;
}): Promise<OneSignalPushTriggerResult> {
  let vercelError = '';

  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
    const res = await fetch('/api/push/onesignal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(idToken ? {Authorization: `Bearer ${idToken}`} : {}),
      },
      body: JSON.stringify({
        title: params.title,
        message: params.message,
        category: params.category || 'task',
        dedupKey: params.dedupKey,
        url: params.url,
        data: params.data,
        ignoreMute: Boolean(params.ignoreMute),
      }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok && data.ok) {
        return {
          ok: true,
          deduplicated: Boolean(data.deduplicated),
          channel: 'vercel_api',
          notificationId: typeof data.notificationId === 'string' ? data.notificationId : undefined,
          recipients: typeof data.recipients === 'number' ? data.recipients : undefined,
        };
      }
      vercelError = String(data.error || `HTTP ${res.status}`);
      if (!params.bridgeReachable || !params.bridgeUrl) {
        return {
          ok: false,
          skipped: Boolean(data.skipped),
          channel: 'vercel_api',
          error: vercelError,
        };
      }
    } else if (!res.ok) {
      vercelError = `Vercel API החזיר שגיאה (${res.status})`;
    }
  } catch (err) {
    vercelError = err instanceof Error ? err.message : 'שגיאת חיבור ל-/api/push/onesignal';
  }

  const trimmedBridge = resolveLocalBridgeUrl(params.bridgeUrl);
  if (trimmedBridge && params.bridgeReachable) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      const res = await fetch(`${trimmedBridge}/api/push/test`, {
        method: 'POST',
        headers: buildBridgeHeaders(trimmedBridge, true),
        body: JSON.stringify({
          title: params.title,
          message: params.message,
          category: params.category || 'test',
          dedupKey: params.dedupKey,
          url: params.url,
          data: params.data,
          ignoreMute: Boolean(params.ignoreMute),
        }),
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timer);
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok && data.ok) {
        return {
          ok: true,
          deduplicated: Boolean(data.deduplicated),
          channel: 'local_bridge',
          notificationId: typeof data.notificationId === 'string' ? data.notificationId : undefined,
          recipients: typeof data.recipients === 'number' ? data.recipients : undefined,
        };
      }
      const bridgeErr =
        res.status === 404
          ? 'השרת המקומי עדיין בגרסה ישנה (חסר /api/push/test) — יש להוריד ולהריץ את noa_server_v2_3_2.mjs'
          : String(data.error || `HTTP ${res.status}`);
      return {
        ok: false,
        skipped: Boolean(data.skipped),
        channel: 'local_bridge',
        error: vercelError ? `${vercelError} · ${bridgeErr}` : bridgeErr,
      };
    } catch (err) {
      const netErr = err instanceof Error ? err.message : 'שגיאת חיבור לשרת המקומי לשליחת Push';
      return {
        ok: false,
        channel: 'local_bridge',
        error: vercelError ? `${vercelError} · ${netErr}` : netErr,
      };
    }
  }

  return {
    ok: false,
    skipped: true,
    channel: 'none',
    error:
      vercelError ||
      'שליחת Push זמינה כשמוגדר ONESIGNAL_REST_API_KEY בשרת Vercel או בשרת המקומי.',
  };
}

export async function sendOneSignalTestPush(params?: {
  bridgeUrl?: string;
  bridgeReachable?: boolean;
}): Promise<OneSignalPushTriggerResult> {
  const hm = new Date().toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'});
  return triggerOneSignalPushViaServer({
    title: 'בדיקת התראת Push — נועה AI',
    message: `חיבור OneSignal למכשיר של ראמי פעיל בהצלחה (${hm}).`,
    category: 'test',
    dedupKey: `test:${Date.now()}`,
    url: '/?screen=knowledge',
    ignoreMute: true,
    bridgeUrl: params?.bridgeUrl,
    bridgeReachable: params?.bridgeReachable,
  });
}
