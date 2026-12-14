import {
  AlertCircle,
  Bell,
  BellOff,
  Briefcase,
  Calendar,
  CheckCircle2,
  FlaskConical,
  Heart,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Server,
  UserCheck,
  XCircle,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {formatDisplayPhone, normalizePhoneKey} from '../services/firestoreWorkspace';
import {
  RAMI_ONESIGNAL_EXTERNAL_ID,
  getOneSignalClientStatus,
  requestRamiPushOptIn,
  sendOneSignalTestPush,
} from '../services/oneSignalClient';
import {TaskChannelMode, TaskWhatsAppDispatchResult} from '../services/taskSyncService';
import {NoaTaskItem} from '../types/noaServer';
import {
  BridgeLiveSnapshot,
  ContextScope,
  InquiryCategory,
  InquiryStatus,
  NoaInquiryDoc,
  OrderMonitorDoc,
  UnifiedChatSummary,
  WhatsappContactMemory,
} from '../types/noaWorkspace';
import {OrderMonitorIngestInput, OrderMonitoringPanel} from './OrderMonitoringPanel';

export interface SyncedTaskFeedback {
  ok: boolean;
  title: string;
  detail: string;
}

interface LiveInquiriesTasksViewProps {
  inquiries: NoaInquiryDoc[];
  tasks: NoaTaskItem[];
  chats: UnifiedChatSummary[];
  orderMonitors: OrderMonitorDoc[];
  contacts?: WhatsappContactMemory[];
  bridgeSnapshot: BridgeLiveSnapshot;
  bridgeUrl: string;
  isRefreshingBridge: boolean;
  syncWarning: string | null;
  taskChannelMode: TaskChannelMode;
  onTaskChannelModeChange: (mode: TaskChannelMode) => void;
  onRefreshBridge: () => Promise<void>;
  onIngestOrderMonitor: (input: OrderMonitorIngestInput) => Promise<OrderMonitorDoc | null>;
  onApproveOrderMonitor: (monitor: OrderMonitorDoc) => Promise<void>;
  onMatchUnrecognizedItem: (
    monitor: OrderMonitorDoc,
    itemId: string,
    sku: string,
    assignedName: string,
  ) => Promise<void>;
  onRecordComaxOrder: (monitor: OrderMonitorDoc, comaxOrderNumber: string) => Promise<void>;
  onOpenOrderInquiry: (monitor: OrderMonitorDoc) => Promise<void>;
  onCreateInquiry: (payload: {
    contactPhoneKey: string;
    conversationId?: string;
    contactName: string;
    scope: ContextScope;
    category: InquiryCategory;
    summary: string;
    status: InquiryStatus;
  }) => Promise<void>;
  onUpdateInquiryStatus: (inquiryId: string, status: InquiryStatus) => Promise<void>;
  onToggleTaskDone: (taskId: string) => Promise<void>;
  onCreateSyncedTask: (task: {
    title: string;
    kind: 'work' | 'private';
    dueDate?: string;
    dueTime?: string;
    place?: string;
  }) => Promise<{task: NoaTaskItem; dispatch: TaskWhatsAppDispatchResult; savedToCalendar: boolean}>;
  onCheckTask: (task: NoaTaskItem) => Promise<TaskWhatsAppDispatchResult>;
  onRunTaskWhatsAppTest: () => Promise<{
    task: NoaTaskItem;
    dispatch: TaskWhatsAppDispatchResult;
    savedToCalendar: boolean;
  }>;
  onOpenCalendarTab: () => void;
  onOpenChatByPhoneKey: (phoneKey: string, conversationId?: string) => void;
}

const INQUIRY_STATUS_META: Record<InquiryStatus, {label: string; className: string}> = {
  open: {label: 'פתוח', className: 'text-slate-700 font-medium'},
  handed_off: {label: 'הועבר לראמי', className: 'text-amber-700 font-semibold'},
  done: {label: 'בוצע', className: 'text-emerald-700 font-medium'},
  muted: {label: 'מושתק', className: 'text-slate-400 font-medium'},
};

const CATEGORY_LABELS: Record<InquiryCategory, string> = {
  handoff: 'העברה לראמי',
  order: 'הזמנת חומרים',
  task: 'משימת שטח',
  callback: 'חזרה ללקוח',
};

const CHANNEL_LABELS: Record<TaskChannelMode, string> = {
  auto: 'אוטומטי',
  local: 'שרת מקומי',
  cloud: 'Cloud API',
};

function todayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function summarizeDispatchFeedback(
  prefix: string,
  dispatch: TaskWhatsAppDispatchResult,
  savedToCalendar?: boolean,
): SyncedTaskFeedback {
  const channelText =
    dispatch.channelUsed === 'local'
      ? 'שרת מקומי (sendAsNoa)'
      : dispatch.channelUsed === 'cloud'
        ? 'Meta Cloud API'
        : dispatch.channelUsed === 'preview'
          ? 'מצב תצוגה (Cloud API לא מוגדר)'
          : 'ללא ערוץ פעיל';

  const syncParts = ['Firestore'];
  if (savedToCalendar) syncParts.push('יומן ראמי');
  if (dispatch.savedToBridge) syncParts.push('tasks.json');
  if (dispatch.pushResult?.ok) syncParts.push('התראת Push (OneSignal)');

  if (dispatch.ok) {
    return {
      ok: true,
      title: `${prefix} · נשלח לוואטסאפ של ראמי`,
      detail: `ערוץ שליחה: ${channelText} · סונכרן אל: ${syncParts.join(' + ')}`,
    };
  }
  return {
    ok: dispatch.pushResult?.ok ? true : false,
    title: dispatch.pushResult?.ok
      ? `${prefix} · התראת Push נשלחה (וואטסאפ ממתין לחיבור)`
      : `${prefix} · נשמר בממשק אך שליחת הווטסאפ נכשלה`,
    detail: `${dispatch.error || 'ערוץ הווטסאפ אינו זמין כרגע'} · סונכרן אל: ${syncParts.join(' + ')}`,
  };
}

export const LiveInquiriesTasksView: React.FC<LiveInquiriesTasksViewProps> = ({
  inquiries,
  tasks,
  chats,
  orderMonitors,
  contacts = [],
  bridgeSnapshot,
  bridgeUrl,
  isRefreshingBridge,
  syncWarning,
  taskChannelMode,
  onTaskChannelModeChange,
  onRefreshBridge,
  onIngestOrderMonitor,
  onApproveOrderMonitor,
  onMatchUnrecognizedItem,
  onRecordComaxOrder,
  onOpenOrderInquiry,
  onCreateInquiry,
  onUpdateInquiryStatus,
  onToggleTaskDone,
  onCreateSyncedTask,
  onCheckTask,
  onRunTaskWhatsAppTest,
  onOpenCalendarTab,
  onOpenChatByPhoneKey,
}) => {
  const [scopeFilter, setScopeFilter] = useState<'all' | ContextScope>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | InquiryStatus>('all');

  const [newInqOpen, setNewInqOpen] = useState(false);
  const [inqChatKey, setInqChatKey] = useState('');
  const [inqContactName, setInqContactName] = useState('');
  const [inqPhone, setInqPhone] = useState('');
  const [inqScope, setInqScope] = useState<ContextScope>('business');
  const [inqCategory, setInqCategory] = useState<InquiryCategory>('handoff');
  const [inqSummary, setInqSummary] = useState('');
  const [savingInq, setSavingInq] = useState(false);

  const [taskTitle, setTaskTitle] = useState('');
  const [taskKind, setTaskKind] = useState<'work' | 'private'>('work');
  const [taskDate, setTaskDate] = useState(todayYmd());
  const [taskTime, setTaskTime] = useState('');
  const [taskPlace, setTaskPlace] = useState('');
  const [savingTask, setSavingTask] = useState(false);
  const [runningTest, setRunningTest] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [checkingTaskId, setCheckingTaskId] = useState<string | null>(null);
  const [taskFeedback, setTaskFeedback] = useState<SyncedTaskFeedback | null>(null);

  const selectableChats = useMemo(
    () => chats.filter((c) => !c.isHarel && !c.isGroupBlocked),
    [chats],
  );

  const filteredInquiries = useMemo(() => {
    return inquiries.filter((item) => {
      if (scopeFilter !== 'all' && item.scope !== scopeFilter) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      return true;
    });
  }, [inquiries, scopeFilter, statusFilter]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (scopeFilter === 'business') return t.kind === 'work';
      if (scopeFilter === 'personal') return t.kind === 'private';
      return true;
    });
  }, [tasks, scopeFilter]);

  const handleSelectChatForInquiry = (key: string) => {
    setInqChatKey(key);
    const found = selectableChats.find((c) => c.key === key);
    if (!found) return;
    setInqContactName(found.contactName);
    setInqPhone(found.phoneKey);
    setInqScope(found.scope);
  };

  const handleCreateInquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = normalizePhoneKey(inqPhone);
    if (!cleanPhone || !inqSummary.trim() || savingInq) return;
    const found = selectableChats.find((c) => c.key === inqChatKey || c.phoneKey === cleanPhone);
    setSavingInq(true);
    try {
      await onCreateInquiry({
        contactPhoneKey: cleanPhone,
        conversationId: found?.conversationId || '',
        contactName: inqContactName.trim() || found?.contactName || formatDisplayPhone(cleanPhone),
        scope: inqScope,
        category: inqCategory,
        summary: inqSummary.trim(),
        status: 'handed_off',
      });
      setInqSummary('');
      setInqContactName('');
      setInqPhone('');
      setInqChatKey('');
      setNewInqOpen(false);
    } finally {
      setSavingInq(false);
    }
  };

  const handleAddTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || savingTask) return;
    setSavingTask(true);
    setTaskFeedback(null);
    try {
      const res = await onCreateSyncedTask({
        title: taskTitle.trim(),
        kind: taskKind,
        dueDate: taskDate || undefined,
        dueTime: taskTime.trim() || undefined,
        place: taskPlace.trim() || undefined,
      });
      setTaskTitle('');
      setTaskTime('');
      setTaskPlace('');
      setTaskFeedback(
        summarizeDispatchFeedback(`משימה "${res.task.title}" נוצרה`, res.dispatch, res.savedToCalendar),
      );
    } catch (err) {
      setTaskFeedback({
        ok: false,
        title: 'יצירת המשימה נכשלה',
        detail: err instanceof Error ? err.message : 'שגיאה לא צפויה בשמירת המשימה',
      });
    } finally {
      setSavingTask(false);
    }
  };

  const handleRunQuickTest = async () => {
    if (runningTest) return;
    setRunningTest(true);
    setTaskFeedback(null);
    try {
      const res = await onRunTaskWhatsAppTest();
      setTaskFeedback(
        summarizeDispatchFeedback(`בדיקת משימה (${res.task.id})`, res.dispatch, res.savedToCalendar),
      );
    } catch (err) {
      setTaskFeedback({
        ok: false,
        title: 'הרצת בדיקת המשימה נכשלה',
        detail: err instanceof Error ? err.message : 'שגיאה לא צפויה',
      });
    } finally {
      setRunningTest(false);
    }
  };

  const handleCheckSingleTask = async (task: NoaTaskItem) => {
    if (checkingTaskId) return;
    setCheckingTaskId(task.id);
    setTaskFeedback(null);
    try {
      const dispatch = await onCheckTask(task);
      setTaskFeedback(summarizeDispatchFeedback(`בדיקת משימה "${task.title}"`, dispatch));
    } catch (err) {
      setTaskFeedback({
        ok: false,
        title: `בדיקת משימה "${task.title}" נכשלה`,
        detail: err instanceof Error ? err.message : 'שגיאה בשליחת הודעת הבדיקה',
      });
    } finally {
      setCheckingTaskId(null);
    }
  };

  const handleEnableOrTestPush = async () => {
    if (testingPush) return;
    setTestingPush(true);
    setTaskFeedback(null);
    try {
      const current = await getOneSignalClientStatus();
      if (current.permission !== 'granted' || !current.optedIn) {
        const optRes = await requestRamiPushOptIn(RAMI_ONESIGNAL_EXTERNAL_ID);
        if (!optRes.ok) {
          setTaskFeedback({
            ok: false,
            title: 'הפעלת התראות Push במכשיר נדרשת',
            detail: optRes.error || 'אשר התראות בדפדפן כדי לקבל פוש על משימות ופניות.',
          });
          return;
        }
      }
      const pushRes = await sendOneSignalTestPush({
        bridgeUrl,
        bridgeReachable: bridgeSnapshot.reachable,
      });
      setTaskFeedback({
        ok: pushRes.ok,
        title: pushRes.ok ? 'התראת Push (OneSignal) נשלחה למכשיר' : 'שליחת התראת Push נכשלה',
        detail: pushRes.ok
          ? `ערוץ שליחה: ${pushRes.channel === 'local_bridge' ? 'שרת מקומי' : 'Vercel API'} · מזהה חיצוני: ${RAMI_ONESIGNAL_EXTERNAL_ID}`
          : pushRes.error || 'ודא שהוגדר ONESIGNAL_REST_API_KEY במשתני הסביבה.',
      });
    } finally {
      setTestingPush(false);
    }
  };

  const handedOffCount = inquiries.filter((i) => i.status === 'handed_off' || i.status === 'open').length;
  const activeTasksCount = tasks.filter((t) => t.status === 'active').length;

  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header & Unified Sync Summary */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h1 className="font-[family-name:var(--font-display)] text-xl font-bold tracking-tight text-slate-900">
              פניות פתוחות, משימות וזיכרון חי
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              כל משימה חדשה נשמרת מיד ל-Firestore, ליומן ול-tasks.json ושולחת כרטיס מעוצב לוואטסאפ של ראמי.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-slate-500 tabular-nums">
              <span>
                פניות לטיפול: <strong className="font-semibold text-amber-700">{handedOffCount}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                משימות פתוחות: <strong className="font-semibold text-slate-900">{activeTasksCount}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <Server className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span>
                  שרת מקומי:{' '}
                  <strong className={bridgeSnapshot.reachable ? 'text-emerald-700' : 'text-slate-600'}>
                    {bridgeSnapshot.reachable
                      ? `מחובר (${bridgeSnapshot.contacts.length} אנשי קשר)`
                      : bridgeUrl
                        ? 'לא זמין כעת (פועל על Firestore)'
                        : 'פועל על Firestore'}
                  </strong>
                </span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleEnableOrTestPush()}
              disabled={testingPush}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Bell className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>{testingPush ? 'בודק Push...' : 'התראת Push בדיקה'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRunQuickTest()}
              disabled={runningTest}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
            >
              <FlaskConical className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              <span>{runningTest ? 'מריץ בדיקה ושולח...' : 'הרץ בדיקת משימה וווטסאפ'}</span>
            </button>

            <button
              type="button"
              onClick={() => void onRefreshBridge()}
              disabled={isRefreshingBridge}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshingBridge ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>רענן סנכרון</span>
            </button>

            <button
              type="button"
              onClick={() => setNewInqOpen((v) => !v)}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>פנייה חדשה לראמי</span>
            </button>
          </div>
        </div>

        {/* Live Task Sync & WhatsApp Verification Result Banner */}
        {taskFeedback && (
          <div
            role="status"
            className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              taskFeedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {taskFeedback.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 text-red-600 shrink-0" aria-hidden="true" />
              )}
              <div>
                <p className="font-semibold">{taskFeedback.title}</p>
                <p className="mt-0.5 opacity-90">{taskFeedback.detail}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTaskFeedback(null)}
              className="font-medium underline whitespace-nowrap shrink-0"
            >
              סגור
            </button>
          </div>
        )}

        {syncWarning && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
          >
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
            <span>{syncWarning}</span>
          </div>
        )}

        {/* New Inquiry Form */}
        {newInqOpen && (
          <form
            onSubmit={handleCreateInquirySubmit}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold text-slate-900">
              תיעוד פנייה חדשה / העברה לראמי
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label htmlFor="inq-pick-chat" className="mb-1 block text-xs font-medium text-slate-600">
                  קישור לשיחה קיימת
                </label>
                <select
                  id="inq-pick-chat"
                  value={inqChatKey}
                  onChange={(e) => handleSelectChatForInquiry(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900"
                >
                  <option value="">— בחר איש קשר —</option>
                  {selectableChats.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.contactName} ({c.displayPhone})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="inq-name" className="mb-1 block text-xs font-medium text-slate-600">
                  שם הפונה
                </label>
                <input
                  id="inq-name"
                  type="text"
                  required
                  value={inqContactName}
                  onChange={(e) => setInqContactName(e.target.value)}
                  placeholder="שם הלקוח / הפונה"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="inq-phone" className="mb-1 block text-xs font-medium text-slate-600">
                  טלפון
                </label>
                <input
                  id="inq-phone"
                  type="text"
                  dir="ltr"
                  required
                  value={inqPhone}
                  onChange={(e) => setInqPhone(e.target.value)}
                  placeholder="050-0000000"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 tabular-nums"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="inq-scope" className="mb-1 block text-xs font-medium text-slate-600">
                    הקשר
                  </label>
                  <select
                    id="inq-scope"
                    value={inqScope}
                    onChange={(e) => setInqScope(e.target.value as ContextScope)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900"
                  >
                    <option value="business">עסקי</option>
                    <option value="personal">אישי</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="inq-cat" className="mb-1 block text-xs font-medium text-slate-600">
                    סוג
                  </label>
                  <select
                    id="inq-cat"
                    value={inqCategory}
                    onChange={(e) => setInqCategory(e.target.value as InquiryCategory)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900"
                  >
                    <option value="handoff">העברה לראמי</option>
                    <option value="order">הזמנה</option>
                    <option value="callback">חזרה</option>
                    <option value="task">משימה</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                required
                value={inqSummary}
                onChange={(e) => setInqSummary(e.target.value)}
                placeholder="תיאור קצר של הפנייה או הדרישה מהשטח..."
                className="h-10 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingInq}
                className="h-10 rounded-lg bg-emerald-600 px-5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
              >
                {savingInq ? 'שומר...' : 'שמור פנייה'}
              </button>
            </div>
          </form>
        )}

        {/* Order Monitoring & Comax Protocol Panel */}
        <OrderMonitoringPanel
          orderMonitors={orderMonitors}
          contacts={contacts}
          onIngestOrderMonitor={onIngestOrderMonitor}
          onApproveOrderMonitor={onApproveOrderMonitor}
          onMatchUnrecognizedItem={onMatchUnrecognizedItem}
          onRecordComaxOrder={onRecordComaxOrder}
          onOpenOrderInquiry={onOpenOrderInquiry}
          onOpenChatByPhoneKey={(pk) => onOpenChatByPhoneKey(pk)}
        />

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg bg-slate-200/70 p-1">
            {(
              [
                {id: 'all', label: 'הכול'},
                {id: 'business', label: 'עסקי (ח. סבן)'},
                {id: 'personal', label: 'אישי / משפחתי'},
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScopeFilter(opt.id)}
                className={`min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  scopeFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg bg-slate-200/70 p-1">
            {(
              [
                {id: 'all', label: 'כל הסטטוסים'},
                {id: 'open', label: 'פתוח'},
                {id: 'handed_off', label: 'הועבר לראמי'},
                {id: 'done', label: 'בוצע'},
                {id: 'muted', label: 'מושתק'},
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`min-h-8 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === st.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        {/* Two-Column Operational Split: Inquiries + Synced Tasks Engine */}
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Live Inquiries & Handoffs */}
          <section className="lg:col-span-7 overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold text-slate-900">
                פניות והעברות לראמי
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {filteredInquiries.length} רשומות
              </span>
            </div>

            {filteredInquiries.length === 0 ? (
              <div className="p-8 text-center">
                <UserCheck className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-slate-900">אין פניות תואמות לסינון</p>
                <p className="mt-1 text-xs text-slate-500">
                  פניות שתעביר לראמי מתוך הקנבס או מהשרת המקומי יופיעו כאן מיד.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredInquiries.map((item) => {
                  const st = INQUIRY_STATUS_META[item.status];
                  const isPersonal = item.scope === 'personal';

                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                            {isPersonal ? (
                              <Heart className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                            ) : (
                              <Briefcase className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                            )}
                            <span>{item.contactName}</span>
                          </span>
                          <span dir="ltr" className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {formatDisplayPhone(item.contactPhoneKey)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className={st.className}>{st.label}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500">{CATEGORY_LABELS[item.category]}</span>
                        </div>
                        <p className="mt-1.5 text-sm text-slate-800">{item.summary}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {item.contactPhoneKey && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenChatByPhoneKey(item.contactPhoneKey, item.conversationId || undefined)
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>לשיחה</span>
                          </button>
                        )}

                        {item.source !== 'bridge' && item.status !== 'done' && (
                          <button
                            type="button"
                            onClick={() => void onUpdateInquiryStatus(item.id, 'done')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                            <span>בוצע</span>
                          </button>
                        )}

                        {item.source !== 'bridge' && item.status !== 'muted' && item.status !== 'done' && (
                          <button
                            type="button"
                            onClick={() => void onUpdateInquiryStatus(item.id, 'muted')}
                            aria-label="סמן כמושתק"
                            title="סמן כמושתק"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                          >
                            <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Synced Operational & Personal Tasks with Immediate WhatsApp Dispatch */}
          <section className="lg:col-span-5 overflow-hidden rounded-xl border border-slate-200 bg-white flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold text-slate-900">
                  משימות מנוע נועה · התראה לראמי
                </h2>
                <p className="text-[11px] text-slate-500">
                  שליחה מיידית לווטסאפ + שמירה ליומן ול-tasks.json
                </p>
              </div>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                {(['auto', 'local', 'cloud'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onTaskChannelModeChange(mode)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      taskChannelMode === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {CHANNEL_LABELS[mode]}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleAddTaskSubmit} className="border-b border-slate-100 p-4 space-y-2.5">
              <input
                type="text"
                required
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="כותרת משימה חדשה לראמי..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={taskKind}
                  onChange={(e) => setTaskKind(e.target.value as 'work' | 'private')}
                  aria-label="סוג משימה"
                  className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-800"
                >
                  <option value="work">עבודה</option>
                  <option value="private">פרטי</option>
                </select>
                <input
                  type="date"
                  value={taskDate}
                  onChange={(e) => setTaskDate(e.target.value)}
                  aria-label="תאריך יעד"
                  className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-[11px] text-slate-800 tabular-nums"
                />
                <input
                  type="time"
                  value={taskTime}
                  onChange={(e) => setTaskTime(e.target.value)}
                  aria-label="שעת יעד"
                  className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-[11px] text-slate-800 tabular-nums"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={taskPlace}
                  onChange={(e) => setTaskPlace(e.target.value)}
                  placeholder="מיקום / סניף (אופציונלי)"
                  className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!taskTitle.trim() || savingTask}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{savingTask ? 'שולח...' : 'משימה חדשה'}</span>
                </button>
              </div>
            </form>

            <div className="divide-y divide-slate-100 flex-1 overflow-y-auto max-h-[520px]">
              {filteredTasks.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  אין משימות פתוחות תחת הסינון הנבחר.
                </div>
              ) : (
                filteredTasks.map((t) => {
                  const isDone = t.status === 'done';
                  const isChecking = checkingTaskId === t.id;
                  return (
                    <div
                      key={t.id}
                      className="flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-slate-50/70"
                    >
                      <div className="flex items-start gap-2.5">
                        <button
                          type="button"
                          onClick={() => void onToggleTaskDone(t.id)}
                          aria-label={isDone ? 'סמן משימה כפעילה' : 'סמן משימה כבוצעה'}
                          className="mt-0.5 shrink-0"
                        >
                          <CheckCircle2
                            className={`h-4 w-4 ${
                              isDone ? 'text-emerald-600' : 'text-slate-300 hover:text-emerald-500'
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-xs font-semibold ${
                              isDone ? 'text-slate-400 line-through' : 'text-slate-900'
                            }`}
                          >
                            {t.title}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                            <span>{t.kind === 'private' ? 'פרטי' : 'עבודה'}</span>
                            {t.dueDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">{t.dueDate}</span>
                              </>
                            )}
                            {t.dueTime && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono">{t.dueTime}</span>
                              </>
                            )}
                            {t.place && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-0.5">
                                  <MapPin className="h-3 w-3" aria-hidden="true" />
                                  <span>{t.place}</span>
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className={isDone ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                              {isDone ? 'בוצע' : 'פעיל'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={onOpenCalendarTab}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                        >
                          <Calendar className="h-3 w-3" aria-hidden="true" />
                          <span>ביומן</span>
                        </button>
                        <button
                          type="button"
                          disabled={isChecking}
                          onClick={() => void handleCheckSingleTask(t)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100/70 disabled:opacity-50"
                        >
                          <Send className="h-3 w-3 text-emerald-700" aria-hidden="true" />
                          <span>{isChecking ? 'שולח...' : 'בדיקת משימה'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
};
