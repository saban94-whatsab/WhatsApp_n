import {
  Bot,
  CalendarClock,
  Check,
  Copy,
  Download,
  FileCode2,
  Image as ImageIcon,
  Package,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Sliders,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  DEFAULT_NOA_SERVER_CONFIG,
  LOCKED_HAREL_BLOCKED_PHONES,
  NOA_STUDIO_ORDER_NORMALIZATION_COMMAND,
  buildDynamicBridgeSnippet,
  createProductCardSubButton,
  toDirectMediaUrl,
} from '../data/noaServerDefaults';
import {generateFullNoaServerMjs} from '../data/noaServerGenerator';
import {
  buildBridgeHeaders,
  clearStoredBridgeUrls,
  normalizeBridgeUrlInput,
  resolveLocalBridgeUrl,
  setStoredBridgeUrl,
  syncRoutesToLocalBridge,
} from '../services/firestoreWorkspace';
import {TaskChannelMode, TaskWhatsAppDispatchResult} from '../services/taskSyncService';
import {
  NoaMediaItem,
  NoaMenuRoute,
  NoaServerConfig,
  NoaSubRouteButton,
  NoaTaskItem,
} from '../types/noaServer';
import {RouteInteractiveSimulator} from './RouteInteractiveSimulator';
import {SubRoutesEditor} from './SubRoutesEditor';

type StudioSection = 'brain' | 'menu' | 'routing' | 'media' | 'tasks';

interface NoaServerStudioViewProps {
  serverConfig: NoaServerConfig;
  existsInDb: boolean;
  docId: string;
  isSaving: boolean;
  onSaveConfig: (next: NoaServerConfig) => Promise<{ok: boolean; error?: string} | void>;
  onUpdateBridgeUrl?: (rawUrl: string) => Promise<void>;
  onEditingStateChange?: (isEditing: boolean) => void;
  bridgeReachable?: boolean;
  bridgeStatusOnly?: boolean;
  bridgeServiceName?: string;
  bridgeUrlResolved?: string;
  taskChannelMode?: TaskChannelMode;
  onTaskChannelModeChange?: (mode: TaskChannelMode) => void;
  onCreateSyncedTask?: (task: {
    title: string;
    kind: 'work' | 'private';
    dueDate?: string;
    dow?: number | null;
    dueTime?: string;
    place?: string;
  }) => Promise<{task: NoaTaskItem; dispatch: TaskWhatsAppDispatchResult; savedToCalendar: boolean}>;
  onCheckTask?: (task: NoaTaskItem) => Promise<TaskWhatsAppDispatchResult>;
  onRunTaskWhatsAppTest?: () => Promise<{
    task: NoaTaskItem;
    dispatch: TaskWhatsAppDispatchResult;
    savedToCalendar: boolean;
  }>;
}

const WEEK_DAYS = [
  {value: 0, label: 'יום ראשון'},
  {value: 1, label: 'יום שני'},
  {value: 2, label: 'יום שלישי'},
  {value: 3, label: 'יום רביעי'},
  {value: 4, label: 'יום חמישי'},
  {value: 5, label: 'יום שישי'},
  {value: 6, label: 'שבת'},
];

export const NoaServerStudioView: React.FC<NoaServerStudioViewProps> = ({
  serverConfig,
  existsInDb,
  docId,
  isSaving,
  onSaveConfig,
  onUpdateBridgeUrl,
  onEditingStateChange,
  bridgeReachable = false,
  bridgeStatusOnly = false,
  bridgeServiceName,
  bridgeUrlResolved,
  taskChannelMode = 'auto',
  onTaskChannelModeChange,
  onCreateSyncedTask,
  onCheckTask,
  onRunTaskWhatsAppTest,
}) => {
  const [draft, setDraft] = useState<NoaServerConfig>(serverConfig);
  const [activeSection, setActiveSection] = useState<StudioSection>('menu');
  const [saveNotice, setSaveNotice] = useState<{ok: boolean; text: string} | null>(null);
  const [isSavingLocal, setIsSavingLocal] = useState(false);
  const [pendingRemoteConfig, setPendingRemoteConfig] = useState<NoaServerConfig | null>(null);
  const [taskActionNotice, setTaskActionNotice] = useState<{ok: boolean; text: string} | null>(null);
  const [runningStudioTaskTest, setRunningStudioTaskTest] = useState(false);
  const [checkingStudioTaskId, setCheckingStudioTaskId] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const hasUnsavedChangesRef = useRef(false);
  hasUnsavedChangesRef.current = hasUnsavedChanges;
  const isSavingLocalRef = useRef(false);
  isSavingLocalRef.current = isSavingLocal;
  const lastHydratedSigRef = useRef<string>(
    `${docId}:${serverConfig.version}:${serverConfig.updatedAtMs || 0}:${serverConfig.bridgeUrl || ''}`,
  );

  // Simulator & live local server route sync state
  const [simTriggerRoute, setSimTriggerRoute] = useState<{key: string; nonce: number} | null>(null);
  const [simTriggerProductCard, setSimTriggerProductCard] = useState<{
    button: NoaSubRouteButton;
    nonce: number;
  } | null>(null);
  const [routesSyncState, setRoutesSyncState] = useState<{
    status: 'idle' | 'syncing' | 'synced' | 'offline';
    detail?: string;
    updatedAt?: string;
  }>({status: 'idle'});

  // Routing / Phone helper inputs
  const [newRamiPhone, setNewRamiPhone] = useState('');
  const [newHarelPhone, setNewHarelPhone] = useState('');
  const [newMomPhone, setNewMomPhone] = useState('');
  const [newFriendName, setNewFriendName] = useState('');
  const [newFriendPhone, setNewFriendPhone] = useState('');
  const [newFriendNotes, setNewFriendNotes] = useState('');
  const [newChameleonKeyword, setNewChameleonKeyword] = useState('');
  const [newChameleonTier, setNewChameleonTier] = useState('');

  // Media Pool add form
  const [newMediaCode, setNewMediaCode] = useState('');
  const [newMediaEvent, setNewMediaEvent] = useState('');
  const [newMediaUrl, setNewMediaUrl] = useState('');
  const [newMediaTriggers, setNewMediaTriggers] = useState('');

  // Task add form
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskKind, setNewTaskKind] = useState<'work' | 'private'>('work');
  const [newTaskDow, setNewTaskDow] = useState<string>('0');
  const [newTaskTime, setNewTaskTime] = useState('08:00');
  const [newTaskPlace, setNewTaskPlace] = useState('');

  // Live bridge probe
  const [bridgeStatus, setBridgeStatus] = useState<{
    checked: boolean;
    ok: boolean;
    detail: string;
    qrDataUrl?: string;
  } | null>(null);
  const [probingBridge, setProbingBridge] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [copiedFullServer, setCopiedFullServer] = useState(false);

  // Isolate editing draft from background polling & Firestore snapshots:
  // NEVER overwrite draft while user has unsaved edits or is actively saving.
  useEffect(() => {
    const nextSig = `${docId}:${serverConfig.version}:${serverConfig.updatedAtMs || 0}:${serverConfig.bridgeUrl || ''}`;
    if (nextSig === lastHydratedSigRef.current) return;

    if (hasUnsavedChangesRef.current || isSavingLocalRef.current) {
      setPendingRemoteConfig(serverConfig);
      return;
    }

    lastHydratedSigRef.current = nextSig;
    setDraft(serverConfig);
    setPendingRemoteConfig(null);
  }, [docId, serverConfig]);

  // Pause parent background live-snapshot polling while editing/saving in Studio
  useEffect(() => {
    onEditingStateChange?.(hasUnsavedChanges || isSavingLocal || probingBridge);
    return () => {
      onEditingStateChange?.(false);
    };
  }, [hasUnsavedChanges, isSavingLocal, probingBridge, onEditingStateChange]);

  const effectiveBridgeUrl = useMemo(
    () => resolveLocalBridgeUrl(draft.bridgeUrl || bridgeUrlResolved),
    [draft.bridgeUrl, bridgeUrlResolved],
  );

  const pushRoutesToLocalServer = async (configToSync: NoaServerConfig) => {
    setRoutesSyncState({status: 'syncing'});
    try {
      const res = await syncRoutesToLocalBridge(effectiveBridgeUrl, {
        menuConfig: configToSync.menuConfig,
        mediaPool: configToSync.mediaPool,
        version: configToSync.version,
      });
      if (res.ok) {
        setRoutesSyncState({
          status: 'synced',
          detail: `${res.routesCount ?? configToSync.menuConfig.routes.length} מסלולים עודכנו בזיכרון השרת (${res.endpoint})`,
          updatedAt:
            res.updatedAt ||
            new Date().toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'}),
        });
        return res;
      }
      setRoutesSyncState({
        status: 'offline',
        detail:
          res.error ||
          'השרת המקומי אינו זמין כרגע — ההגדרות נשמרו ב-Firestore ויסונכרנו בהפעלה הבאה.',
      });
      return res;
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'שגיאת תקשורת מול השרת המקומי';
      setRoutesSyncState({status: 'offline', detail});
      return {ok: false, endpoint: effectiveBridgeUrl, error: detail};
    }
  };

  const updateDraft = (updater: (prev: NoaServerConfig) => NoaServerConfig) => {
    setDraft((prev) => updater(prev));
    setHasUnsavedChanges(true);
    setSaveNotice(null);
  };

  const handleSave = async (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (isSaving || isSavingLocal) return;

    setIsSavingLocal(true);
    setSaveNotice(null);
    try {
      const cloudRes = await onSaveConfig(draft);
      if (cloudRes && cloudRes.ok === false) {
        setSaveNotice({
          ok: false,
          text: `שמירה לענן נכשלה: ${cloudRes.error || 'בדוק חיבור אינטרנט ונסה שוב.'}`,
        });
        return;
      }

      setHasUnsavedChanges(false);
      setPendingRemoteConfig(null);
      const syncRes = await pushRoutesToLocalServer(draft);
      setSaveNotice({
        ok: true,
        text: syncRes.ok
          ? 'ההגדרות נשמרו ב-Firestore וסונכרנו מיידית עם השרת המקומי ✅'
          : 'ההגדרות נשמרו ב-Firestore בהצלחה ✅ (השרת המקומי במצב לא מקוון — יסתנכרן אוטומטית בהפעלה הבאה).',
      });
      setTimeout(() => setSaveNotice(null), 5000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'שגיאה לא צפויה בשמירה';
      setSaveNotice({ok: false, text: `שגיאה בשמירת ההגדרות: ${msg}`});
    } finally {
      setIsSavingLocal(false);
    }
  };

  const handleApplyRemoteUpdate = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!pendingRemoteConfig) return;
    lastHydratedSigRef.current = `${docId}:${pendingRemoteConfig.version}:${pendingRemoteConfig.updatedAtMs || 0}:${pendingRemoteConfig.bridgeUrl || ''}`;
    setDraft(pendingRemoteConfig);
    setPendingRemoteConfig(null);
    setHasUnsavedChanges(false);
    setSaveNotice({ok: true, text: 'נטענה הגרסה העדכנית ביותר מהענן.'});
    setTimeout(() => setSaveNotice(null), 3500);
  };

  const handleResetDefaults = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setDraft({
      ...DEFAULT_NOA_SERVER_CONFIG,
      version: draft.version,
      updatedBy: draft.updatedBy,
    });
    setHasUnsavedChanges(true);
    setSaveNotice({
      ok: true,
      text: 'נטענה תבנית ברירת המחדל מהשרת — לחצו ״שמירה וסנכרון לשרת״ לאישור.',
    });
  };

  const configEndpointUrl = useMemo(() => {
    const rawOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const isNonApiPreviewHost =
      !rawOrigin ||
      /localhost|127\.0\.0\.1|\.run\.app$/i.test(
        new URL(rawOrigin, 'https://wts-app-noa.vercel.app').hostname,
      );
    const origin = isNonApiPreviewHost ? 'https://wts-app-noa.vercel.app' : rawOrigin;
    return `${origin}/api/noa/config?configId=${encodeURIComponent(docId)}`;
  }, [docId]);

  const handleDownloadJson = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const blob = new Blob([JSON.stringify(draft, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'noa-runtime-config.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadNamedServerMjs = (
    filename: 'noa_server_2.mjs' | 'noa_server_v2_3_2.mjs',
    e?: React.SyntheticEvent,
  ) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const code = generateFullNoaServerMjs(draft, configEndpointUrl);
    const blob = new Blob([code], {type: 'text/javascript;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setSaveNotice({
      ok: true,
      text: `קובץ השרת המלא ${filename} הורד למחשב עם התראות OneSignal Push, הזיכרון הסמנטי, קטלוג ח. סבן והסנכרון הדינאמי.`,
    });
    setTimeout(() => setSaveNotice(null), 4000);
  };

  const handleDownloadFullServerMjs = (e?: React.SyntheticEvent) => {
    handleDownloadNamedServerMjs('noa_server_2.mjs', e);
  };

  const handleCopyFullServerMjs = async () => {
    try {
      const code = generateFullNoaServerMjs(draft, configEndpointUrl);
      await navigator.clipboard.writeText(code);
      setCopiedFullServer(true);
      setTimeout(() => setCopiedFullServer(false), 2500);
    } catch {
      // Clipboard blocked
    }
  };

  const bridgeSnippet = useMemo(
    () => buildDynamicBridgeSnippet(configEndpointUrl),
    [configEndpointUrl],
  );

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(bridgeSnippet);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 2500);
    } catch {
      // Clipboard blocked
    }
  };

  const handleProbeBridge = async () => {
    const base = normalizeBridgeUrlInput(draft.bridgeUrl);
    if (!base) {
      setBridgeStatus({
        checked: true,
        ok: false,
        detail: 'הזן כתובת HTTPS פעילה של שרת נועה (למשל מנהרת Cloudflare / Ngrok) או http://localhost:3001.',
      });
      return;
    }

    setProbingBridge(true);
    try {
      // שמור מיד ב-localStorage ובהגדרות השרת ועדכן את כל ה-polling לכתובת החדשה
      setStoredBridgeUrl(base);
      setDraft((prev) => ({...prev, bridgeUrl: base}));
      if (onUpdateBridgeUrl) {
        await onUpdateBridgeUrl(base);
      }

      const headers = buildBridgeHeaders(base, false);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      let res: Response | null = null;
      let usedStatusEndpoint = false;
      try {
        res = await fetch(`${base}/api/health`, {headers, signal: controller.signal, cache: 'no-store'}).catch(() => null);
        if (!res || res.status === 404) {
          const legacyRes = await fetch(`${base}/health`, {headers, signal: controller.signal, cache: 'no-store'}).catch(() => null);
          if (legacyRes && legacyRes.status !== 404) {
            res = legacyRes;
          } else {
            const statusRes = await fetch(`${base}/status`, {headers, signal: controller.signal, cache: 'no-store'}).catch(() => null);
            if (statusRes) {
              res = statusRes;
              usedStatusEndpoint = statusRes.ok;
            } else if (legacyRes) {
              res = legacyRes;
            }
          }
        }
      } finally {
        clearTimeout(timeout);
      }
      if (!res) {
        setBridgeStatus({
          checked: true,
          ok: false,
          detail: `הכתובת נשמרה (${base}), אך אין תגובה מהשרת/מנהרה — ודא ש-cloudflared או השרת המקומי פעילים.`,
        });
        return;
      }
      if (res.status === 401 || res.status === 403) {
        setBridgeStatus({
          checked: true,
          ok: false,
          detail: `השרת (${base}) דחה את החיבור (HTTP ${res.status}) — נדרש טוקן אימות תואם.`,
        });
        return;
      }
      if (!res.ok) {
        const isDeadTunnel = /\.trycloudflare\.com/i.test(base) && [404, 502, 503, 504, 520, 521, 522, 523, 524, 530].includes(res.status);
        setBridgeStatus({
          checked: true,
          ok: false,
          detail: isDeadTunnel
            ? `מנהרת trycloudflare (${base}) פגת תוקף או לא מפנה לשרת API תקין (HTTP ${res.status}) — יש לפתוח מנהרה חדשה ולהדביק כאן.`
            : `שרת הגשר (${base}) החזיר שגיאה HTTP ${res.status}`,
        });
        return;
      }
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setBridgeStatus({
          checked: true,
          ok: false,
          detail: `שרת הגשר (${base}) החזיר תשובה שאינה JSON — בדוק שהמנהרה מפנה לפורט הנכון של שרת נועה.`,
        });
        return;
      }
      const data = (await res.json()) as {
        service?: string;
        version?: string;
        isNoaReady?: boolean;
        whatsappConnected?: boolean;
        whatsapp?: {state?: string; ready?: boolean; pupAvailable?: boolean};
        learnedRules?: {aliases?: number; customSkus?: number};
        toolsCount?: number;
        mediaPoolCount?: number;
      };

      const isStandaloneStatus = usedStatusEndpoint || data.service === 'noa_server_2';
      const isReady = Boolean(
        data.isNoaReady ??
          data.whatsappConnected ??
          data.whatsapp?.ready ??
          (typeof data.whatsapp?.state === 'string' && data.whatsapp.state.toUpperCase() === 'READY'),
      );

      let qrDataUrl: string | undefined;
      if (!isReady && !isStandaloneStatus) {
        try {
          const qrRes = await fetch(`${base}/api/qr`, {headers, cache: 'no-store'});
          if (qrRes.ok) {
            const qrJson = (await qrRes.json()) as {qrDataUrl?: string};
            qrDataUrl = qrJson.qrDataUrl;
          }
        } catch {
          // Ignore QR fetch failure
        }
      }

      const waStateLabel = data.whatsapp?.state || (isReady ? 'READY' : 'WAITING');
      const rulesSummary = data.learnedRules
        ? ` · ${data.learnedRules.aliases || 0} כינויים · ${data.learnedRules.customSkus || 0} מק״טים מותאמים`
        : '';

      setBridgeStatus({
        checked: true,
        ok: true,
        detail: isStandaloneStatus
          ? `נשמר ומחובר (${base}) — שרת ${data.service || 'noa_server_2'} פעיל${data.version ? ` (v${data.version})` : ''} · WhatsApp: ${waStateLabel}${rulesSummary} · שרת נרמול/הזמנות (ללא /api/live-snapshot ו-/api/messages)`
          : isReady
            ? `נשמר ומחובר (${base}) — שרת נועה מחובר לוואטסאפ (${data.toolsCount || 0} כלים · ${data.mediaPoolCount || 0} פריטי מדיה)`
            : `נשמר ומחובר (${base}) — השרת פעיל וממתין לסריקת QR לוואטסאפ`,
        qrDataUrl,
      });
    } catch {
      setBridgeStatus({
        checked: true,
        ok: false,
        detail: `הכתובת נשמרה (${base}), אך לא ניתן להגיע אליה כרגע — ודא שכתובת ה-HTTPS פעילה ושהשרת רץ.`,
      });
    } finally {
      setProbingBridge(false);
    }
  };

  const addRoute = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const nextKey = String(draft.menuConfig.routes.length + 1);
    const nextRoute: NoaMenuRoute = {
      key: nextKey,
      emoji: `${nextKey}️⃣`,
      label: `מסלול ${nextKey}: מסלול חדש`,
      stage: `STAGE_${nextKey}`,
      autoReply: `מעולה — איך אוכל לעזור במסלול ${nextKey}?`,
    };
    updateDraft((prev) => ({
      ...prev,
      menuConfig: {
        ...prev.menuConfig,
        routes: [...prev.menuConfig.routes, nextRoute],
      },
    }));
  };

  const handleQuickAddProductCardButton = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const prodBtn = createProductCardSubButton({
      id: `btn_product_ad700_${Date.now().toString(36)}`,
      subRouteId: 'SUB_ROUTE_PRODUCT_AD700',
    });
    updateDraft((prev) => {
      const routes = [...prev.menuConfig.routes];
      const targetIdx = Math.max(
        0,
        routes.findIndex((r) => r.key === '1' || r.stage === 'NEW_ORDER'),
      );
      if (routes.length === 0) return prev;
      const targetRoute = routes[targetIdx];
      const existingSubQs = Array.isArray(targetRoute.subQuestions)
        ? targetRoute.subQuestions
        : [];
      let nextSubQs = existingSubQs;
      if (existingSubQs.length === 0) {
        nextSubQs = [
          {
            id: `q_stage1_product_${Date.now().toString(36)}`,
            promptText: '🧱 רוצה לצפות במפרט טכני וכרטיס מוצר לפני ההזמנה?',
            buttons: [prodBtn],
          },
        ];
      } else {
        const firstQ = existingSubQs[0];
        const hasAd700 = firstQ.buttons.some(
          (b) => b.subRouteId === 'SUB_ROUTE_PRODUCT_AD700' || b.productCard?.sku === 'AD700',
        );
        if (!hasAd700 && firstQ.buttons.length < 4) {
          nextSubQs = [
            {...firstQ, buttons: [prodBtn, ...firstQ.buttons]},
            ...existingSubQs.slice(1),
          ];
        } else if (firstQ.buttons.length < 4) {
          nextSubQs = [
            {...firstQ, buttons: [...firstQ.buttons, prodBtn]},
            ...existingSubQs.slice(1),
          ];
        }
      }
      routes[targetIdx] = {...targetRoute, subQuestions: nextSubQs};
      return {...prev, menuConfig: {...prev.menuConfig, routes}};
    });
    setSimTriggerProductCard({button: prodBtn, nonce: Date.now()});
  };

  const addMediaItem = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!newMediaCode.trim() || !newMediaUrl.trim()) return;
    const item: NoaMediaItem = {
      code: newMediaCode.trim().toUpperCase(),
      eventType: newMediaEvent.trim() || 'מוצר',
      url: newMediaUrl.trim(),
      active: true,
      triggers: newMediaTriggers.trim(),
    };
    updateDraft((prev) => ({
      ...prev,
      mediaPool: [item, ...prev.mediaPool],
    }));
    setNewMediaCode('');
    setNewMediaEvent('');
    setNewMediaUrl('');
    setNewMediaTriggers('');
  };

  const addTask = async (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!newTaskTitle.trim()) return;
    setTaskActionNotice(null);
    const titleVal = newTaskTitle.trim();
    const dowVal = newTaskDow === 'none' ? null : Number(newTaskDow);
    const timeVal = newTaskTime || '08:00';
    const placeVal = newTaskPlace.trim();

    if (onCreateSyncedTask) {
      try {
        const res = await onCreateSyncedTask({
          kind: newTaskKind,
          title: titleVal,
          dow: dowVal,
          dueTime: timeVal,
          place: placeVal,
        });
        setNewTaskTitle('');
        setNewTaskPlace('');
        setTaskActionNotice({
          ok: res.dispatch.ok,
          text: res.dispatch.ok
            ? `משימה "${res.task.title}" נשמרה ב-Firestore + יומן ונשלחה לוואטסאפ של ראמי (${res.dispatch.channelUsed}).`
            : `המשימה נשמרה ב-Firestore + יומן, אך שליחת הווטסאפ נכשלה: ${res.dispatch.error || 'ערוץ לא זמין'}.`,
        });
      } catch (err) {
        setTaskActionNotice({
          ok: false,
          text: `שגיאה ביצירת המשימה: ${err instanceof Error ? err.message : 'תקלת רשת זמנית'}`,
        });
      }
      return;
    }

    const task: NoaTaskItem = {
      id: `task_${Date.now().toString(36)}`,
      kind: newTaskKind,
      title: titleVal,
      dow: dowVal,
      dueTime: timeVal,
      place: placeVal,
      leadMin: 15,
      status: 'active',
    };
    updateDraft((prev) => ({
      ...prev,
      tasks: [task, ...prev.tasks],
    }));
    setNewTaskTitle('');
    setNewTaskPlace('');
  };

  const handleStudioRunTaskTest = async (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!onRunTaskWhatsAppTest || runningStudioTaskTest) return;
    setRunningStudioTaskTest(true);
    setTaskActionNotice(null);
    try {
      const res = await onRunTaskWhatsAppTest();
      setTaskActionNotice({
        ok: res.dispatch.ok,
        text: res.dispatch.ok
          ? `בדיקת משימה (${res.task.id}) נוספה לממשק וליומן ונשלחה לווטסאפ של ראמי (${res.dispatch.channelUsed}).`
          : `משימת הבדיקה נוספה לממשק, אך שליחת הווטסאפ נכשלה: ${res.dispatch.error || 'ערוץ לא זמין'}.`,
      });
    } catch (err) {
      setTaskActionNotice({
        ok: false,
        text: `שגיאה בהרצת בדיקת המשימה: ${err instanceof Error ? err.message : 'תקלת רשת'}`,
      });
    } finally {
      setRunningStudioTaskTest(false);
    }
  };

  const handleStudioCheckTask = async (task: NoaTaskItem, e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!onCheckTask || checkingStudioTaskId) return;
    setCheckingStudioTaskId(task.id);
    setTaskActionNotice(null);
    try {
      const res = await onCheckTask(task);
      setTaskActionNotice({
        ok: res.ok,
        text: res.ok
          ? `הודעת "בדיקת משימה" עבור "${task.title}" נשלחה לווטסאפ של ראמי (${res.channelUsed}).`
          : `בדיקת המשימה נכשלה בשליחה לווטסאפ: ${res.error || 'ערוץ לא זמין'}.`,
      });
    } catch (err) {
      setTaskActionNotice({
        ok: false,
        text: `שגיאה בבדיקת המשימה: ${err instanceof Error ? err.message : 'תקלת רשת'}`,
      });
    } finally {
      setCheckingStudioTaskId(null);
    }
  };

  return (
    <main className="flex-1 overflow-y-auto bg-slate-50">
      {/* Top Studio Header Bar */}
      <div className="border-b border-slate-200 bg-white px-4 py-4 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Bot className="h-5 w-5 text-emerald-600 shrink-0" aria-hidden="true" />
              <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
                סטודיו עיצוב וניהול שרת נועה AI
              </h1>
              <span className="border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600 tabular-nums">
                v{draft.version}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              עריכה דינאמית בזמן אמת של התפריט, הפרומפט, חוקי הניתוב, מאגר המדיה והכלים מתוך{' '}
              <code dir="ltr" className="font-mono text-slate-700">
                noa_server_2.mjs
              </code>
              {!existsInDb && ' · מציג ברירת מחדל — שמירה ראשונה תסנכרן ל-Firestore'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>טען ברירת מחדל</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>ייצוא JSON</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadFullServerMjs}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>הורד noa_server_2.mjs מלא</span>
            </button>
            <button
              type="button"
              onClick={(e) => void handleSave(e)}
              disabled={isSaving || isSavingLocal}
              className={`inline-flex h-10 items-center gap-2 rounded-lg px-4 text-xs font-medium text-white transition-colors whitespace-nowrap ${
                hasUnsavedChanges
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-slate-800 hover:bg-slate-900'
              } disabled:opacity-50`}
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>
                {isSaving || isSavingLocal
                  ? 'שומר...'
                  : hasUnsavedChanges
                    ? 'שמירה וסנכרון לשרת'
                    : 'נשמר בענן'}
              </span>
            </button>
          </div>
        </div>

        {/* Sub-navigation */}
        <div className="mx-auto mt-4 flex max-w-6xl gap-2 overflow-x-auto border-t border-slate-100 pt-3">
          {(
            [
              {id: 'menu', label: 'עיצוב תפריט והודעות', icon: Sliders},
              {id: 'brain', label: 'פרומפט, מודל והרצה', icon: Bot},
              {id: 'routing', label: 'טלפונים, חברים וזיקית', icon: Users},
              {id: 'media', label: 'מאגר מדיה וכלים', icon: ImageIcon},
              {id: 'tasks', label: 'משימות וחיבור שרת', icon: CalendarClock},
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setActiveSection(tab.id);
                }}
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
        {hasUnsavedChanges && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-950">
            <span>
              מצב עריכה מבודד פעיל — סנכרון הרקע מושהה זמנית כדי שהקלדתך לא תאופס. לחצו ״שמירה וסנכרון לשרת״ בסיום.
            </span>
            {pendingRemoteConfig && (
              <button
                type="button"
                onClick={handleApplyRemoteUpdate}
                className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                טען גרסה חדשה מהענן
              </button>
            )}
          </div>
        )}

        {saveNotice && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              saveNotice.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            {saveNotice.text}
          </div>
        )}

        {/* SECTION 1: MENU & WHATSAPP REPLY DESIGNER */}
        {activeSection === 'menu' && (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Editor side */}
            <div className="space-y-5 lg:col-span-7">
              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900">
                  עיצוב תפריט פתיחה (buildDesignedMenuText)
                </h2>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      כותרת ראשית
                    </label>
                    <input
                      type="text"
                      value={draft.menuConfig.title}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {...p.menuConfig, title: e.target.value},
                        }))
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      ברכת לקוח מזוהה ({'{{name}}'})
                    </label>
                    <input
                      type="text"
                      value={draft.menuConfig.greetingKnown}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {...p.menuConfig, greetingKnown: e.target.value},
                        }))
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      ברכת פונה חדש
                    </label>
                    <input
                      type="text"
                      value={draft.menuConfig.greetingGuest}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {...p.menuConfig, greetingGuest: e.target.value},
                        }))
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      משפט פתיחה
                    </label>
                    <input
                      type="text"
                      value={draft.menuConfig.subtitle}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {...p.menuConfig, subtitle: e.target.value},
                        }))
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      תמונת כרטיס תפריט (תומך בקישורי Google Drive ו-GitHub Raw)
                    </label>
                    <input
                      type="url"
                      dir="ltr"
                      value={draft.menuConfig.menuImageUrl}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {...p.menuConfig, menuImageUrl: e.target.value},
                        }))
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-800 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      קו הפרדה
                    </label>
                    <input
                      type="text"
                      value={draft.menuConfig.separator}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {...p.menuConfig, separator: e.target.value},
                        }))
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      שורת סיום (Footer)
                    </label>
                    <input
                      type="text"
                      value={draft.menuConfig.footer}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {...p.menuConfig, footer: e.target.value},
                        }))
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 pb-3">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-semibold text-slate-900">
                      מסלולי התפריט, תת-מסלולים ושאלות אינטראקטיביות
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {routesSyncState.status === 'syncing' ? (
                        <span className="font-medium text-sky-700">מסנכרן מסלולים לשרת המקומי...</span>
                      ) : routesSyncState.status === 'synced' ? (
                        <span className="font-semibold text-emerald-700">
                          סונכרן עם השרת המקומי ✅
                          {routesSyncState.updatedAt ? ` (${routesSyncState.updatedAt})` : ''}
                        </span>
                      ) : routesSyncState.status === 'offline' ? (
                        <span className="font-semibold text-rose-700">מצב לא מקוון ⚠️</span>
                      ) : bridgeReachable ? (
                        <span className="font-semibold text-emerald-700">
                          סונכרן עם השרת המקומי ✅ (שרת מקומי מחובר)
                        </span>
                      ) : (
                        <span className="font-semibold text-rose-700">מצב לא מקוון ⚠️</span>
                      )}
                      {routesSyncState.detail && (
                        <span className="text-slate-500">· {routesSyncState.detail}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={routesSyncState.status === 'syncing' || isSaving || isSavingLocal}
                      onClick={(e) => void handleSave(e)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${routesSyncState.status === 'syncing' || isSavingLocal ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>{isSaving || isSavingLocal ? 'שומר...' : 'שמור וסנכרן לשרת'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleQuickAddProductCardButton}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
                    >
                      <Package className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>+ כפתור כרטיס מוצר</span>
                    </button>
                    <button
                      type="button"
                      onClick={addRoute}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>הוסף מסלול</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {draft.menuConfig.routes.map((route, idx) => (
                    <div
                      key={`${route.key}_${idx}`}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={route.key}
                          onChange={(e) =>
                            updateDraft((p) => {
                              const routes = [...p.menuConfig.routes];
                              routes[idx] = {...routes[idx], key: e.target.value};
                              return {...p, menuConfig: {...p.menuConfig, routes}};
                            })
                          }
                          aria-label="מקש בחירה"
                          className="h-9 w-14 rounded-md border border-slate-200 bg-white px-2 text-center font-mono text-xs"
                        />
                        <input
                          type="text"
                          value={route.emoji}
                          onChange={(e) =>
                            updateDraft((p) => {
                              const routes = [...p.menuConfig.routes];
                              routes[idx] = {...routes[idx], emoji: e.target.value};
                              return {...p, menuConfig: {...p.menuConfig, routes}};
                            })
                          }
                          aria-label="אימוג׳י"
                          className="h-9 w-14 rounded-md border border-slate-200 bg-white px-2 text-center text-xs"
                        />
                        <input
                          type="text"
                          value={route.label}
                          onChange={(e) =>
                            updateDraft((p) => {
                              const routes = [...p.menuConfig.routes];
                              routes[idx] = {...routes[idx], label: e.target.value};
                              return {...p, menuConfig: {...p.menuConfig, routes}};
                            })
                          }
                          aria-label="שם המסלול"
                          className="h-9 min-w-44 flex-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs"
                        />
                        <input
                          type="text"
                          dir="ltr"
                          value={route.stage}
                          onChange={(e) =>
                            updateDraft((p) => {
                              const routes = [...p.menuConfig.routes];
                              routes[idx] = {...routes[idx], stage: e.target.value};
                              return {...p, menuConfig: {...p.menuConfig, routes}};
                            })
                          }
                          aria-label="קוד מצב Stage"
                          className="h-9 w-36 rounded-md border border-slate-200 bg-white px-2.5 font-mono text-[11px] text-slate-700"
                        />
                        {draft.menuConfig.routes.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              updateDraft((p) => ({
                                ...p,
                                menuConfig: {
                                  ...p.menuConfig,
                                  routes: p.menuConfig.routes.filter((_, i) => i !== idx),
                                },
                              }));
                            }}
                            aria-label="הסר מסלול"
                            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={route.autoReply.includes('\n') ? 5 : 2}
                        value={route.autoReply}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const routes = [...p.menuConfig.routes];
                            routes[idx] = {...routes[idx], autoReply: e.target.value};
                            return {...p, menuConfig: {...p.menuConfig, routes}};
                          })
                        }
                        placeholder="הודעת מענה אוטומטית בבחירת מסלול זה..."
                        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs leading-relaxed text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="url"
                          dir="ltr"
                          value={route.imageUrl || ''}
                          onChange={(e) =>
                            updateDraft((p) => {
                              const routes = [...p.menuConfig.routes];
                              routes[idx] = {...routes[idx], imageUrl: e.target.value.trim() || undefined};
                              return {...p, menuConfig: {...p.menuConfig, routes}};
                            })
                          }
                          placeholder="כתובת תמונה מצורפת למסלול (אופציונלי — נשלח כתמונה + כיתוב)"
                          className="h-9 min-w-[200px] flex-1 rounded-md border border-slate-200 bg-white px-2.5 font-mono text-[11px] text-slate-700"
                        />
                        {route.imageUrl && (
                          <img
                            src={toDirectMediaUrl(route.imageUrl)}
                            alt={route.label || `תמונת מסלול ${route.key}`}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                            className="h-9 w-12 rounded-md border border-slate-200 object-cover bg-white shrink-0"
                          />
                        )}
                      </div>
                      <SubRoutesEditor
                        route={route}
                        mediaPool={draft.mediaPool}
                        defaultExpanded={
                          route.key === '1' ||
                          route.stage === 'NEW_ORDER' ||
                          route.key === '4' ||
                          route.stage === 'STAGE_4'
                        }
                        onChangeSubQuestions={(nextSubQuestions) =>
                          updateDraft((p) => {
                            const routes = [...p.menuConfig.routes];
                            routes[idx] = {...routes[idx], subQuestions: nextSubQuestions};
                            return {...p, menuConfig: {...p.menuConfig, routes}};
                          })
                        }
                        onTestRouteInSimulator={(routeKey) =>
                          setSimTriggerRoute({key: routeKey, nonce: Date.now()})
                        }
                        onTestProductCardInSimulator={(btn) =>
                          setSimTriggerProductCard({button: btn, nonce: Date.now()})
                        }
                      />
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  סגנון כרטיס תשובה (formatNoaWhatsAppReply)
                </h2>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">אימוג׳י כותרת</label>
                    <input
                      type="text"
                      value={draft.menuConfig.replyCardStyle.defaultEmoji}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {
                            ...p.menuConfig,
                            replyCardStyle: {
                              ...p.menuConfig.replyCardStyle,
                              defaultEmoji: e.target.value,
                            },
                          },
                        }))
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">סמן סעיף</label>
                    <input
                      type="text"
                      value={draft.menuConfig.replyCardStyle.bulletIcon}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {
                            ...p.menuConfig,
                            replyCardStyle: {
                              ...p.menuConfig.replyCardStyle,
                              bulletIcon: e.target.value,
                            },
                          },
                        }))
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">קידומת שאלה</label>
                    <input
                      type="text"
                      value={draft.menuConfig.replyCardStyle.questionPrefix}
                      onChange={(e) =>
                        updateDraft((p) => ({
                          ...p,
                          menuConfig: {
                            ...p.menuConfig,
                            replyCardStyle: {
                              ...p.menuConfig.replyCardStyle,
                              questionPrefix: e.target.value,
                            },
                          },
                        }))
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs"
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* Live Interactive WhatsApp Simulator side */}
            <div className="lg:col-span-5">
              <RouteInteractiveSimulator
                menuConfig={draft.menuConfig}
                mediaPool={draft.mediaPool}
                triggerRouteKey={simTriggerRoute}
                triggerProductCard={simTriggerProductCard}
              />
            </div>
          </div>
        )}

        {/* SECTION 2: AI BRAIN, MODEL & PROMPT */}
        {activeSection === 'brain' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">הגדרות מודל AI ושעות פעילות</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">ספק AI מרכזי</label>
                  <select
                    value={draft.brainProvider}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        brainProvider: e.target.value === 'claude' ? 'claude' : 'gemini',
                        brainModel:
                          e.target.value === 'claude' ? 'claude-sonnet-5-5' : 'gemini-2.5-flash',
                      }))
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900"
                  >
                    <option value="gemini">Google Gemini</option>
                    <option value="claude">Anthropic Claude</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">מזהה מודל</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.brainModel}
                    onChange={(e) => updateDraft((p) => ({...p, brainModel: e.target.value}))}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    טמפרטורה ({(draft.temperaturePercent / 100).toFixed(2)})
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={draft.temperaturePercent}
                    onChange={(e) =>
                      updateDraft((p) => ({...p, temperaturePercent: Number(e.target.value)}))
                    }
                    className="mt-2.5 w-full accent-emerald-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">שעות משמרת בוט</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.agentHours}
                    onChange={(e) => updateDraft((p) => ({...p, agentHours: e.target.value}))}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">מצב פיקוד</label>
                  <select
                    value={draft.commandMode}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        commandMode: e.target.value as NoaServerConfig['commandMode'],
                      }))
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900"
                  >
                    <option value="scheduled">מתוזמן (scheduled)</option>
                    <option value="manual_on">פעיל ידנית (manual_on)</option>
                    <option value="manual_off">השתקה ידנית (manual_off)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">זיכרון שיחה (הודעות)</label>
                  <input
                    type="number"
                    min={2}
                    max={60}
                    value={draft.maxHistory}
                    onChange={(e) =>
                      updateDraft((p) => ({...p, maxHistory: Number(e.target.value) || 16}))
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">טלפון בעלים ראשי</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.ownerPhone}
                    onChange={(e) => updateDraft((p) => ({...p, ownerPhone: e.target.value}))}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">מזהה קבוצת סידור</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.dispatchGroupId}
                    onChange={(e) => updateDraft((p) => ({...p, dispatchGroupId: e.target.value}))}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    שם קבוצת הזמנות להאזנה פסיבית (ללא מענה בקבוצה)
                  </label>
                  <input
                    type="text"
                    value={draft.routingConfig.customerOrdersGroupName ?? 'הזמנות לקוחות בלבד ח.סבן'}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        routingConfig: {
                          ...p.routingConfig,
                          customerOrdersGroupName: e.target.value,
                        },
                      }))
                    }
                    placeholder="הזמנות לקוחות בלבד ח.סבן"
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    מזהה קבוצת הזמנות (@g.us)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={draft.routingConfig.customerOrdersGroupId ?? '120363390702096083@g.us'}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        routingConfig: {
                          ...p.routingConfig,
                          customerOrdersGroupId: e.target.value,
                        },
                      }))
                    }
                    placeholder="120363390702096083@g.us"
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-6 border-t border-slate-100 pt-4 text-xs text-slate-700">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.allMuted}
                    onChange={(e) => updateDraft((p) => ({...p, allMuted: e.target.checked}))}
                    className="h-4 w-4 rounded accent-emerald-600"
                  />
                  <span>השתקה מלאה (סדרנית צל שקטה)</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.draftMode}
                    onChange={(e) => updateDraft((p) => ({...p, draftMode: e.target.checked}))}
                    className="h-4 w-4 rounded accent-emerald-600"
                  />
                  <span>מצב טיוטה (DRAFT_MODE)</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.routingConfig.autoNormalizeCustomerInquiries !== false}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        routingConfig: {
                          ...p.routingConfig,
                          autoNormalizeCustomerInquiries: e.target.checked,
                        },
                      }))
                    }
                    className="h-4 w-4 rounded accent-emerald-600"
                  />
                  <span>נרמול הזמנה אוטומטי עם כל פנייה מלקוח והאזנה לקבוצת הזמנות</span>
                </label>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  הנחיית מערכת ראשית (prompt_v71)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  טקסט זה מועבר כ-systemInstruction למודל בכל שיחת לקוח.
                </p>
              </div>
              <textarea
                rows={7}
                value={draft.systemPrompt}
                onChange={(e) => updateDraft((p) => ({...p, systemPrompt: e.target.value}))}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-800">
                    חוקי ריצה מחייבים (brainRuntimeBlock)
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      updateDraft((p) => {
                        if (p.runtimeRules.includes('[פקודת סטודיו — נרמול הזמנות ושליפת מק"טים מדויקת]')) {
                          return p;
                        }
                        return {
                          ...p,
                          runtimeRules: [p.runtimeRules.trim(), NOA_STUDIO_ORDER_NORMALIZATION_COMMAND]
                            .filter(Boolean)
                            .join('\n\n'),
                        };
                      })
                    }
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {draft.runtimeRules.includes('[פקודת סטודיו — נרמול הזמנות ושליפת מק"טים מדויקת]')
                        ? 'פקודת נרמול הזמנות ומק״טים פעילה'
                        : 'הוסף פקודת נרמול הזמנות ומק״טים (איתן)'}
                    </span>
                  </button>
                </div>
                <textarea
                  rows={8}
                  value={draft.runtimeRules}
                  onChange={(e) => updateDraft((p) => ({...p, runtimeRules: e.target.value}))}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
            </section>
          </div>
        )}

        {/* SECTION 3: PHONES, FRIENDS & CHAMELEON */}
        {activeSection === 'routing' && (
          <div className="space-y-6">
            <div className="grid gap-5 md:grid-cols-3">
              {/* Rami Phones */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">מספרי ראמי (פקודות ניהול)</h2>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    dir="ltr"
                    placeholder="97250..."
                    value={newRamiPhone}
                    onChange={(e) => setNewRamiPhone(e.target.value)}
                    className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newRamiPhone.replace(/\D/g, '');
                      if (!clean) return;
                      updateDraft((p) => ({
                        ...p,
                        routingConfig: {
                          ...p.routingConfig,
                          ramiPhones: Array.from(new Set([...p.routingConfig.ramiPhones, clean])),
                        },
                      }));
                      setNewRamiPhone('');
                    }}
                    className="inline-flex h-9 items-center rounded-lg bg-slate-800 px-3 text-xs font-medium text-white hover:bg-slate-900"
                  >
                    הוסף
                  </button>
                </div>
                <ul className="space-y-1.5">
                  {draft.routingConfig.ramiPhones.map((ph) => (
                    <li
                      key={ph}
                      className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs"
                    >
                      <span dir="ltr">{ph}</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            routingConfig: {
                              ...p.routingConfig,
                              ramiPhones: p.routingConfig.ramiPhones.filter((x) => x !== ph),
                            },
                          }))
                        }
                        className="text-slate-400 hover:text-rose-600"
                        aria-label="הסר מספר"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>

              {/* Harel & Locked Blocked Phones */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4 text-rose-600" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-slate-900">חסימת מענה אוטומטי (חוק ברזל)</h2>
                  </div>
                  <p className="text-[11px] leading-snug text-rose-700">
                    חוק ברזל נעול: הראל (972505227724 / 0505227724), +261572232536250 וקבוצות (@g.us) חסומים תמיד.
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    dir="ltr"
                    placeholder="97250..."
                    value={newHarelPhone}
                    onChange={(e) => setNewHarelPhone(e.target.value)}
                    className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const clean = newHarelPhone.replace(/\D/g, '');
                      if (!clean) return;
                      updateDraft((p) => ({
                        ...p,
                        routingConfig: {
                          ...p.routingConfig,
                          harelPhones: Array.from(new Set([...p.routingConfig.harelPhones, clean])),
                        },
                      }));
                      setNewHarelPhone('');
                    }}
                    className="inline-flex h-9 items-center rounded-lg bg-slate-800 px-3 text-xs font-medium text-white hover:bg-slate-900"
                  >
                    הוסף
                  </button>
                </div>
                <ul className="space-y-1.5">
                  {Array.from(
                    new Set([...LOCKED_HAREL_BLOCKED_PHONES, ...draft.routingConfig.harelPhones]),
                  ).map((ph) => {
                    const isLocked = (LOCKED_HAREL_BLOCKED_PHONES as readonly string[]).includes(ph);
                    return (
                      <li
                        key={ph}
                        className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs"
                      >
                        <span dir="ltr">{ph === '261572232536250' ? `+${ph}` : ph}</span>
                        {isLocked ? (
                          <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-rose-700">
                            נעול
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              updateDraft((p) => ({
                                ...p,
                                routingConfig: {
                                  ...p.routingConfig,
                                  harelPhones: p.routingConfig.harelPhones.filter((x) => x !== ph),
                                },
                              }));
                            }}
                            className="text-slate-400 hover:text-rose-600"
                            aria-label="הסר מספר"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>

              {/* Mom Priority Alert Phones */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">התראה מיידית לראמי (אמא)</h2>
                <div className="flex gap-2">
                  <input
                    type="tel"
                    dir="ltr"
                    placeholder="97252..."
                    value={newMomPhone}
                    onChange={(e) => setNewMomPhone(e.target.value)}
                    className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newMomPhone.replace(/\D/g, '');
                      if (!clean) return;
                      updateDraft((p) => ({
                        ...p,
                        routingConfig: {
                          ...p.routingConfig,
                          momPhones: Array.from(new Set([...p.routingConfig.momPhones, clean])),
                        },
                      }));
                      setNewMomPhone('');
                    }}
                    className="inline-flex h-9 items-center rounded-lg bg-slate-800 px-3 text-xs font-medium text-white hover:bg-slate-900"
                  >
                    הוסף
                  </button>
                </div>
                <ul className="space-y-1.5">
                  {draft.routingConfig.momPhones.map((ph) => (
                    <li
                      key={ph}
                      className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs"
                    >
                      <span dir="ltr">{ph}</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            routingConfig: {
                              ...p.routingConfig,
                              momPhones: p.routingConfig.momPhones.filter((x) => x !== ph),
                            },
                          }))
                        }
                        className="text-slate-400 hover:text-rose-600"
                        aria-label="הסר מספר"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </div>

            {/* Personal Friends List */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  מעגל חברים פרטי (PERSONAL_FRIENDS)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  אנשים ברשימה זו מקבלים שיחה אישית חמה וישירה בהפרדה מלאה מהמערכת העסקית.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-4">
                <input
                  type="text"
                  placeholder="שם החבר"
                  value={newFriendName}
                  onChange={(e) => setNewFriendName(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs"
                />
                <input
                  type="tel"
                  dir="ltr"
                  placeholder="9725..."
                  value={newFriendPhone}
                  onChange={(e) => setNewFriendPhone(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs"
                />
                <input
                  type="text"
                  placeholder="הקשר קצר (אופציונלי)"
                  value={newFriendNotes}
                  onChange={(e) => setNewFriendNotes(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = newFriendPhone.replace(/\D/g, '');
                    if (!newFriendName.trim() || !clean) return;
                    updateDraft((p) => ({
                      ...p,
                      routingConfig: {
                        ...p.routingConfig,
                        friendsList: [
                          ...p.routingConfig.friendsList,
                          {
                            id: `fr_${Date.now().toString(36)}`,
                            name: newFriendName.trim(),
                            phone: clean,
                            notes: newFriendNotes.trim(),
                          },
                        ],
                      },
                    }));
                    setNewFriendName('');
                    setNewFriendPhone('');
                    setNewFriendNotes('');
                  }}
                  className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>הוסף חבר</span>
                </button>
              </div>

              {draft.routingConfig.friendsList.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  עדיין לא הוגדרו חברים ברשימת המעגל הפרטי.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {draft.routingConfig.friendsList.map((f) => (
                    <div key={f.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900">{f.name}</span>
                        <span dir="ltr" className="mx-2 font-mono text-slate-600">
                          {f.phone}
                        </span>
                        {f.notes && <span className="text-slate-500">· {f.notes}</span>}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            routingConfig: {
                              ...p.routingConfig,
                              friendsList: p.routingConfig.friendsList.filter((x) => x.id !== f.id),
                            },
                          }))
                        }
                        className="text-slate-400 hover:text-rose-600"
                        aria-label="הסר חבר"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Chameleon Roles */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">תפקידי סימולטור זיקית (CHAMELEON_ROLES)</h2>
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="מילת פקודה (לדוגמה: VIP)"
                  value={newChameleonKeyword}
                  onChange={(e) => setNewChameleonKeyword(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs"
                />
                <input
                  type="text"
                  dir="ltr"
                  placeholder="Tier (לדוגמה: VIP_CONTRACTOR)"
                  value={newChameleonTier}
                  onChange={(e) => setNewChameleonTier(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newChameleonKeyword.trim() || !newChameleonTier.trim()) return;
                    updateDraft((p) => ({
                      ...p,
                      routingConfig: {
                        ...p.routingConfig,
                        chameleonRoles: [
                          ...p.routingConfig.chameleonRoles,
                          {
                            keyword: newChameleonKeyword.trim(),
                            tier: newChameleonTier.trim().toUpperCase(),
                          },
                        ],
                      },
                    }));
                    setNewChameleonKeyword('');
                    setNewChameleonTier('');
                  }}
                  className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  הוסף תפקיד זיקית
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
                {draft.routingConfig.chameleonRoles.map((r, i) => (
                  <div
                    key={`${r.keyword}_${i}`}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{r.keyword}</span>
                      <span className="mx-1.5 text-slate-400">←</span>
                      <code dir="ltr" className="font-mono text-[11px] text-emerald-700">
                        {r.tier}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft((p) => ({
                          ...p,
                          routingConfig: {
                            ...p.routingConfig,
                            chameleonRoles: p.routingConfig.chameleonRoles.filter((_, idx) => idx !== i),
                          },
                        }))
                      }
                      className="text-slate-400 hover:text-rose-600"
                      aria-label="הסר תפקיד"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* SECTION 4: MEDIA POOL & AI TOOLS */}
        {activeSection === 'media' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">מאגר מדיה דינאמי (MEDIA_POOL)</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  כרטיסים ותמונות שנועה שולחת ללקוחות לפי קוד אירוע או מק״ט מוצר. קישורי Google Drive מומרים אוטומטית להורדה ישירה.
                </p>
              </div>

              <div className="grid gap-2 sm:grid-cols-5">
                <input
                  type="text"
                  dir="ltr"
                  placeholder="קוד מדיה (SKU_...)"
                  value={newMediaCode}
                  onChange={(e) => setNewMediaCode(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs"
                />
                <input
                  type="text"
                  placeholder="סוג אירוע (מוצר/מיקום)"
                  value={newMediaEvent}
                  onChange={(e) => setNewMediaEvent(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs"
                />
                <input
                  type="url"
                  dir="ltr"
                  placeholder="https://..."
                  value={newMediaUrl}
                  onChange={(e) => setNewMediaUrl(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs"
                />
                <input
                  type="text"
                  placeholder="מילות טריגר"
                  value={newMediaTriggers}
                  onChange={(e) => setNewMediaTriggers(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs"
                />
                <button
                  type="button"
                  onClick={addMediaItem}
                  className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>הוסף מדיה</span>
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {draft.mediaPool.map((item, idx) => (
                  <div
                    key={`${item.code}_${idx}`}
                    className={`flex gap-3 rounded-xl border p-3 ${
                      item.active ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-65'
                    }`}
                  >
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                      <img
                        src={toDirectMediaUrl(item.url)}
                        alt={item.code}
                        onError={(ev) => {
                          (ev.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <code dir="ltr" className="truncate font-mono text-xs font-semibold text-slate-900">
                          {item.code}
                        </code>
                        <div className="flex items-center gap-2 shrink-0">
                          <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-600">
                            <input
                              type="checkbox"
                              checked={item.active}
                              onChange={(e) =>
                                updateDraft((p) => {
                                  const pool = [...p.mediaPool];
                                  pool[idx] = {...pool[idx], active: e.target.checked};
                                  return {...p, mediaPool: pool};
                                })
                              }
                              className="h-3.5 w-3.5 accent-emerald-600"
                            />
                            <span>פעיל</span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft((p) => ({
                                ...p,
                                mediaPool: p.mediaPool.filter((_, i) => i !== idx),
                              }))
                            }
                            className="text-slate-400 hover:text-rose-600"
                            aria-label="מחק מדיה"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <span>אירוע: {item.eventType}</span>
                        {item.triggers && <span>· טריגר: {item.triggers}</span>}
                      </div>
                      <input
                        type="url"
                        dir="ltr"
                        value={item.url}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const pool = [...p.mediaPool];
                            pool[idx] = {...pool[idx], url: e.target.value};
                            return {...p, mediaPool: pool};
                          })
                        }
                        className="h-8 w-full rounded border border-slate-200 bg-slate-50 px-2 font-mono text-[11px] text-slate-700"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* AI Tools Matrix */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Wrench className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  מטריצת כלים והרשאות AI (BRAIN_TOOLS)
                </h2>
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {draft.toolsConfig.map((tool, idx) => (
                  <div
                    key={tool.name}
                    className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <code dir="ltr" className="font-mono text-xs font-semibold text-slate-900">
                        {tool.name}
                      </code>
                      <input
                        type="text"
                        value={tool.description}
                        onChange={(e) =>
                          updateDraft((p) => {
                            const next = [...p.toolsConfig];
                            next[idx] = {...next[idx], description: e.target.value};
                            return {...p, toolsConfig: next};
                          })
                        }
                        className="h-8 w-full rounded border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-700"
                      />
                    </div>
                    <div className="flex items-center gap-4 text-xs text-slate-700 shrink-0">
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={tool.customerEnabled}
                          onChange={(e) =>
                            updateDraft((p) => {
                              const next = [...p.toolsConfig];
                              next[idx] = {...next[idx], customerEnabled: e.target.checked};
                              return {...p, toolsConfig: next};
                            })
                          }
                          className="h-4 w-4 accent-emerald-600"
                        />
                        <span>לקוח</span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={tool.ownerEnabled}
                          onChange={(e) =>
                            updateDraft((p) => {
                              const next = [...p.toolsConfig];
                              next[idx] = {...next[idx], ownerEnabled: e.target.checked};
                              return {...p, toolsConfig: next};
                            })
                          }
                          className="h-4 w-4 accent-emerald-600"
                        />
                        <span>מנהל</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* SECTION 5: TASKS & LIVE SERVER SYNC */}
        {activeSection === 'tasks' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    מנוע משימות ותזכורות לראמי (noaTasks)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    כל משימה חדשה נשמרת ל-Firestore + tasks.json + יומן ושולחת כרטיס מיידי לוואטסאפ של ראמי.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onTaskChannelModeChange && (
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                      {(
                        [
                          {id: 'auto', label: 'אוטומטי'},
                          {id: 'local', label: 'מקומי'},
                          {id: 'cloud', label: 'Cloud'},
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => onTaskChannelModeChange(m.id)}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                            taskChannelMode === m.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {onRunTaskWhatsAppTest && (
                    <button
                      type="button"
                      disabled={runningStudioTaskTest}
                      onClick={() => void handleStudioRunTaskTest()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Radio className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      <span>
                        {runningStudioTaskTest ? 'מריץ בדיקה...' : 'הרץ בדיקת משימה וווטסאפ'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {taskActionNotice && (
                <div
                  role="status"
                  className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                    taskActionNotice.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                      : 'border-rose-200 bg-rose-50 text-rose-900'
                  }`}
                >
                  {taskActionNotice.text}
                </div>
              )}

              <div className="grid gap-2 sm:grid-cols-7">
                <input
                  type="text"
                  placeholder="כותרת משימה..."
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs sm:col-span-2"
                />
                <select
                  value={newTaskKind}
                  onChange={(e) =>
                    setNewTaskKind(e.target.value === 'private' ? 'private' : 'work')
                  }
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs"
                >
                  <option value="work">עבודה 💼</option>
                  <option value="private">פרטי 🔒</option>
                </select>
                <select
                  value={newTaskDow}
                  onChange={(e) => setNewTaskDow(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs"
                >
                  <option value="none">חד פעמי</option>
                  {WEEK_DAYS.map((d) => (
                    <option key={d.value} value={d.value}>
                      כל {d.label}
                    </option>
                  ))}
                </select>
                <input
                  type="time"
                  value={newTaskTime}
                  onChange={(e) => setNewTaskTime(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs tabular-nums"
                />
                <input
                  type="text"
                  placeholder="מיקום (אופציונלי)"
                  value={newTaskPlace}
                  onChange={(e) => setNewTaskPlace(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs"
                />
                <button
                  type="button"
                  onClick={(e) => void addTask(e)}
                  className="inline-flex h-9 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>משימה חדשה</span>
                </button>
              </div>

              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {draft.tasks.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={t.status === 'done'}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            tasks: p.tasks.map((x) =>
                              x.id === t.id
                                ? {...x, status: e.target.checked ? 'done' : 'active'}
                                : x,
                            ),
                          }))
                        }
                        className="h-4 w-4 accent-emerald-600"
                      />
                      <div className="min-w-0">
                        <p
                          className={`font-medium ${
                            t.status === 'done' ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {t.kind === 'private' ? '🔒' : '💼'} {t.title}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {t.dow != null
                            ? WEEK_DAYS.find((d) => d.value === t.dow)?.label || ''
                            : t.dueDate || 'ללא תאריך'}{' '}
                          {t.dueTime ? `· ${t.dueTime}` : ''}{' '}
                          {t.place ? `· ${t.place}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {onCheckTask && (
                        <button
                          type="button"
                          disabled={checkingStudioTaskId === t.id}
                          onClick={() => void handleStudioCheckTask(t)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100/70 disabled:opacity-50"
                        >
                          <span>
                            {checkingStudioTaskId === t.id ? 'שולח...' : 'בדיקת משימה'}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            tasks: p.tasks.filter((x) => x.id !== t.id),
                          }))
                        }
                        className="text-slate-400 hover:text-rose-600"
                        aria-label="מחק משימה"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Live Bridge Connection & Config Endpoint */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  חיבור שרת Express מקומי / מרוחק (noa_server_2.mjs)
                </h2>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="url"
                  dir="ltr"
                  placeholder="https://noa-bridge.your-domain.com"
                  value={draft.bridgeUrl}
                  onChange={(e) => updateDraft((p) => ({...p, bridgeUrl: e.target.value}))}
                  className="h-10 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleProbeBridge()}
                  disabled={probingBridge}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${probingBridge ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{probingBridge ? 'שומר ובודק...' : 'שמור ובדוק חיבור'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearStoredBridgeUrls();
                    updateDraft((p) => ({...p, bridgeUrl: ''}));
                    setBridgeStatus({
                      checked: true,
                      ok: true,
                      detail: 'נוקה קאש כתובות המנהרה הישנות מ-localStorage ו-sessionStorage. הדבק כעת את הכתובת הפעילה ולחץ ״שמור ובדוק חיבור״.',
                    });
                  }}
                  disabled={probingBridge}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>נקה קאש כתובות</span>
                </button>
              </div>

              {bridgeStatusOnly && (
                <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950">
                  מחובר לשרת נרמול והזמנות (<code dir="ltr" className="font-mono">{bridgeServiceName || 'noa_server_2'}</code>) דרך <code dir="ltr" className="font-mono">/status</code> בלבד. ה-UI השבית אוטומטית קריאות ל-<code dir="ltr" className="font-mono">/api/live-snapshot</code> ו-<code dir="ltr" className="font-mono">/api/messages</code> כדי למנוע שגיאות 404; לשיחות וואטסאפ חיות יש להפנות לשרת הגשר שמחזיק בהיסטוריית ההודעות.
                </div>
              )}

              {bridgeStatus && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-2 ${
                    bridgeStatus.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  <p>{bridgeStatus.detail}</p>
                  {bridgeStatus.qrDataUrl && (
                    <img
                      src={bridgeStatus.qrDataUrl}
                      alt="קוד QR לחיבור WhatsApp"
                      className="h-40 w-40 rounded-lg border border-slate-200 bg-white p-1"
                    />
                  )}
                </div>
              )}

              <div className="border-t border-slate-100 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5">
                  <div>
                    <p className="text-xs font-semibold text-emerald-950">
                      הורדת קובץ השרת המלא להרצה (
                      <code dir="ltr" className="font-mono">
                        noa_server_v2_3_2.mjs
                      </code>{' '}
                      /{' '}
                      <code dir="ltr" className="font-mono">
                        noa_server_2.mjs
                      </code>
                      )
                    </p>
                    <p className="mt-0.5 text-[11px] text-emerald-800">
                      כולל התראות OneSignal Push למשימות ופניות, חיבור לזיכרון הסמנטי (
                      <code dir="ltr" className="font-mono">
                        semantic_conversation_memory.mjs
                      </code>
                      ), שליפה ישירה מקטלוג ח. סבן עם <code dir="ltr" className="font-mono">session.lastProduct</code>, ומשיכה חיה מ-
                      <code dir="ltr" className="font-mono">
                        /api/noa/config
                      </code>{' '}
                      כל 60 שניות.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void handleCopyFullServerMjs();
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                    >
                      {copiedFullServer ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                          <span>קוד השרת הועתק</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>העתק קובץ מלא</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleDownloadNamedServerMjs('noa_server_v2_3_2.mjs', e)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>הורד noa_server_v2_3_2.mjs</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadFullServerMjs}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-600 bg-white px-3 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                    >
                      <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>הורד noa_server_2.mjs</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-800">
                    או העתק רק את קטע הסנכרון לחיבור שרת קיים (עם{' '}
                    <code dir="ltr" className="font-mono">
                      NOA_SERVER_SECRET
                    </code>
                    ):
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopySnippet()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {copiedSnippet ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        <span>הועתק</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>העתק קטע סנכרון</span>
                      </>
                    )}
                  </button>
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100"
                >
                  {bridgeSnippet}
                </pre>
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
};
