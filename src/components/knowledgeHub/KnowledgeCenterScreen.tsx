import {Bell, BellRing, CheckCircle2, Database, MessageSquare, RefreshCw, Send, ShieldCheck, Smartphone, Wrench} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {
  ContactKnowledgeItemDoc,
  NoaSimulatorRunDoc,
  SyncStatusSnapshot,
} from '../../types/knowledgeHub';
import {NoaServerConfig} from '../../types/noaServer';
import {
  NoaInquiryDoc,
  OrderMonitorDoc,
  WhatsappContactMemory,
} from '../../types/noaWorkspace';
import {
  buildClientDailyReportText,
  getLiveSabanCatalog,
} from '../../services/noaSimulatorEngine';
import {
  ONESIGNAL_APP_ID,
  OneSignalClientStatus,
  RAMI_ONESIGNAL_EXTERNAL_ID,
  getOneSignalClientStatus,
  requestRamiPushOptIn,
  sendOneSignalTestPush,
} from '../../services/oneSignalClient';
import {OrderMonitorIngestInput, OrderMonitoringPanel} from '../OrderMonitoringPanel';

interface KnowledgeCenterScreenProps {
  uid?: string;
  contacts: WhatsappContactMemory[];
  allKnowledgeItemsCount: number;
  simulatorRuns: NoaSimulatorRunDoc[];
  inquiries: NoaInquiryDoc[];
  orderMonitors: OrderMonitorDoc[];
  noaConfig: NoaServerConfig;
  syncStatus: SyncStatusSnapshot;
  bridgeUrl?: string;
  bridgeReachable: boolean;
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
  onActivateOwnerChannel?: () => Promise<boolean>;
  onSendDailyReportNow?: (reportText: string) => Promise<{ok: boolean; message: string}>;
  onOpenLegacyStudio?: () => void;
  onOpenRamiRoom?: () => void;
}

export const KnowledgeCenterScreen: React.FC<KnowledgeCenterScreenProps> = ({
  uid,
  contacts,
  allKnowledgeItemsCount,
  simulatorRuns,
  inquiries,
  orderMonitors,
  noaConfig,
  syncStatus,
  bridgeUrl,
  bridgeReachable,
  onIngestOrderMonitor,
  onApproveOrderMonitor,
  onMatchUnrecognizedItem,
  onRecordComaxOrder,
  onOpenOrderInquiry,
  onActivateOwnerChannel,
  onSendDailyReportNow,
  onOpenLegacyStudio,
  onOpenRamiRoom,
}) => {
  const [subView, setSubView] = useState<'orders' | 'reports'>('orders');
  const [catalogTesting, setCatalogTesting] = useState(false);
  const [catalogStatus, setCatalogStatus] = useState<string>('מוכן · רענון כל 5 דקות');
  const [activatingOwner, setActivatingOwner] = useState(false);
  const [sendingReport, setSendingReport] = useState(false);
  const [ownerChannelMsg, setOwnerChannelMsg] = useState<string | null>(null);
  const [reportPreview, setReportPreview] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<OneSignalClientStatus>({
    supported: typeof window !== 'undefined' && 'Notification' in window,
    ready: false,
    permission:
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported',
    optedIn: false,
    subscriptionId: '',
    externalId: '',
  });
  const [enablingPush, setEnablingPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<{ok: boolean; text: string} | null>(null);

  useEffect(() => {
    let active = true;
    const loadPushState = async () => {
      const status = await getOneSignalClientStatus();
      if (active) setPushStatus(status);
    };
    void loadPushState();
    const timer = setTimeout(() => void loadPushState(), 1800);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const conversationsToday = contacts.filter((c) =>
    (c.conversation_state.lastSeenAt || '').startsWith(todayPrefix),
  ).length;

  const totalSavedKnowledge =
    allKnowledgeItemsCount +
    simulatorRuns.filter((r) => r.savedAsRule).length;

  const syncSuccessPct =
    syncStatus.pendingCount === 0
      ? 100
      : Math.max(
          50,
          Math.round(
            (Math.max(1, contacts.length) / (Math.max(1, contacts.length) + syncStatus.pendingCount)) *
              100,
          ),
        );

  const handoffCount =
    inquiries.filter((i) => i.status === 'handed_off' || i.status === 'open').length +
    simulatorRuns.filter((r) => r.handoffRequired).length;

  const avgConfidence =
    simulatorRuns.length > 0
      ? Math.round(
          simulatorRuns.reduce((sum, r) => sum + (r.confidence || 0), 0) /
            simulatorRuns.length,
        )
      : 94;

  const ownerToolsEnabledCount = noaConfig.toolsConfig.filter((t) => t.ownerEnabled).length;
  const bothRamiNumbersLinked =
    noaConfig.routingConfig.ramiPhones.includes('972508861080') &&
    noaConfig.routingConfig.ramiPhones.includes('140901368230048') &&
    noaConfig.routingConfig.chameleonSimPhones.includes('140901368230048');
  const ownerChannelFullyReady =
    bothRamiNumbersLinked &&
    ownerToolsEnabledCount === noaConfig.toolsConfig.length &&
    noaConfig.toolsConfig.some((t) => t.name === 'send_daily_report' && t.ownerEnabled);

  const handleTestCatalog = async () => {
    setCatalogTesting(true);
    const res = await getLiveSabanCatalog(true);
    setCatalogTesting(false);
    setCatalogStatus(
      res.source === 'gas_live'
        ? `מחובר · ${res.items.length} מוצרים מהפיד החי`
        : `גיבוי מקומי פעיל (${res.items.length} מוצרים)`,
    );
  };

  const handleEnableOwnerChannel = async () => {
    if (!onActivateOwnerChannel) return;
    setActivatingOwner(true);
    setOwnerChannelMsg(null);
    const ok = await onActivateOwnerChannel();
    setActivatingOwner(false);
    setOwnerChannelMsg(
      ok
        ? 'ערוץ הבעלים (+972508861080 ו-140901368230048@lid) הופעל ונשמר בענן עם כל הכלים, הסימולציה והדוח היומי.'
        : 'שמירת הגדרות הבעלים נכשלה — נסה שוב כשיש חיבור לרשת.',
    );
  };

  const handleDispatchDailyReport = async () => {
    const text = buildClientDailyReportText({
      contacts,
      knowledgeCount: totalSavedKnowledge,
      simulatorRunsCount: simulatorRuns.length,
      inquiries,
      orderMonitors,
      noaConfig,
    });
    setReportPreview(text);
    if (!onSendDailyReportNow) return;
    setSendingReport(true);
    const res = await onSendDailyReportNow(text);
    setSendingReport(false);
    setOwnerChannelMsg(res.message);
  };

  const handleEnableDevicePush = async () => {
    setEnablingPush(true);
    setPushFeedback(null);
    const res = await requestRamiPushOptIn(RAMI_ONESIGNAL_EXTERNAL_ID, uid);
    setEnablingPush(false);
    setPushStatus(res);
    setPushFeedback({
      ok: res.ok,
      text: res.ok
        ? `התראות Push הופעלו במכשיר של ראמי (External ID: ${res.externalId || RAMI_ONESIGNAL_EXTERNAL_ID}).`
        : res.error || 'הפעלת התראות Push נכשלה.',
    });
  };

  const handleSendTestPush = async () => {
    setTestingPush(true);
    setPushFeedback(null);
    const res = await sendOneSignalTestPush({bridgeUrl, bridgeReachable});
    setTestingPush(false);
    setPushFeedback({
      ok: res.ok,
      text: res.ok
        ? `התראת בדיקה נשלחה דרך ${res.channel === 'local_bridge' ? 'השרת המקומי' : 'שרת הענן Vercel'} אל מכשירי ראמי.`
        : res.error || 'שליחת התראת הבדיקה נכשלה.',
    });
  };

  const pushConnected = pushStatus.permission === 'granted' && pushStatus.optedIn;
  const pendingOrdersCount = orderMonitors.filter(
    (m) => m.status === 'pending_rami_approval',
  ).length;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-3 pb-24 pt-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">מרכז ידע ובקרה · ידע מורחב</h1>
          <p className="text-xs text-[#475569]">
            ניטור הזמנות וקומקס, מדדי ביצועים בזמן אמת ומאגרי הנתונים של נועה
          </p>
        </div>
        {onOpenRamiRoom && (
          <button
            type="button"
            onClick={onOpenRamiRoom}
            className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[#075E54] px-3 py-2 text-xs font-bold text-white hover:bg-[#064e46] whitespace-nowrap"
          >
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            <span>חדר ראמי</span>
          </button>
        )}
      </div>

      {/* Segmented Switcher: Order Monitoring & Comax vs Reports/Metrics */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#CBD5E1] bg-white p-1">
        <button
          type="button"
          onClick={() => setSubView('orders')}
          className={`min-h-10 rounded-lg px-2.5 text-xs font-bold transition-colors tabular-nums ${
            subView === 'orders'
              ? 'bg-[#075E54] text-white'
              : 'text-[#475569] hover:text-[#0F172A]'
          }`}
        >
          ניטור הזמנות וקומקס ({pendingOrdersCount})
        </button>
        <button
          type="button"
          onClick={() => setSubView('reports')}
          className={`min-h-10 rounded-lg px-2.5 text-xs font-bold transition-colors ${
            subView === 'reports'
              ? 'bg-[#075E54] text-white'
              : 'text-[#475569] hover:text-[#0F172A]'
          }`}
        >
          דוחות ומדדי מערכת
        </button>
      </div>

      {subView === 'orders' ? (
        <OrderMonitoringPanel
          orderMonitors={orderMonitors}
          contacts={contacts}
          onIngestOrderMonitor={onIngestOrderMonitor}
          onApproveOrderMonitor={onApproveOrderMonitor}
          onMatchUnrecognizedItem={onMatchUnrecognizedItem}
          onRecordComaxOrder={onRecordComaxOrder}
          onOpenOrderInquiry={onOpenOrderInquiry}
        />
      ) : (
        <>
          {/* 5 Live KPIs */}
          <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-3.5">
          <p className="text-xs font-medium text-[#475569]">שיחות פעילות היום</p>
          <p className="mt-1 text-2xl font-bold text-[#0F172A] tabular-nums">
            {conversationsToday}
          </p>
        </div>

        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-3.5">
          <p className="text-xs font-medium text-[#475569]">פריטי ידע שנשמרו</p>
          <p className="mt-1 text-2xl font-bold text-[#075E54] tabular-nums">
            {totalSavedKnowledge}
          </p>
        </div>

        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-3.5">
          <p className="text-xs font-medium text-[#475569]">% סנכרון מוצלח</p>
          <p className="mt-1 text-2xl font-bold text-[#15803D] tabular-nums">
            {syncSuccessPct}%
          </p>
        </div>

        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-3.5">
          <p className="text-xs font-medium text-[#475569]">דיוק / ביטחון ממוצע</p>
          <p className="mt-1 text-2xl font-bold text-[#0F172A] tabular-nums">
            {avgConfidence}%
          </p>
        </div>

        <div className="col-span-2 flex items-center justify-between rounded-2xl border border-[#CBD5E1] bg-white p-3.5">
          <div>
            <p className="text-xs font-medium text-[#475569]">כמות Handoff לראמי</p>
            <p className="mt-0.5 text-xs text-[#475569]">פניות והפניות פתוחות לטיפול אישי</p>
          </div>
          <p className="text-2xl font-bold text-[#B45309] tabular-nums">{handoffCount}</p>
        </div>
      </div>

      {/* Continuous Rami Owner Channel Card */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-[#075E54]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-bold text-[#0F172A]">
                ערוץ הבעלים הרציף (ראמי ↔ נועה)
              </h2>
              <p className="text-xs text-[#475569]" dir="ltr">
                +972508861080 · 140901368230048@lid
              </p>
            </div>
          </div>
          <span
            className={`shrink-0 text-xs font-bold ${
              ownerChannelFullyReady ? 'text-[#15803D]' : 'text-[#B45309]'
            }`}
          >
            {ownerToolsEnabledCount}/{noaConfig.toolsConfig.length} כלים
          </span>
        </div>

        <p className="text-xs leading-relaxed text-[#475569]">
          שני המזהים מחוברים כבעלים עם גישה ישירה לכל הכלים, פקודות סימולציה בווטסאפ
          (&quot;זיקית קבלן&quot; / &quot;איפוס זיקית&quot;), התראות מיידיות ודוח יומי אוטומטי ב-19:00
          או בפקודה &quot;דוח יומי&quot;.
        </p>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {onActivateOwnerChannel && (
            <button
              type="button"
              disabled={activatingOwner}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void handleEnableOwnerChannel();
              }}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#075E54] bg-white px-3 py-2 text-xs font-bold text-[#075E54] hover:bg-emerald-50 disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {activatingOwner
                  ? 'מעדכן הגדרות...'
                  : ownerChannelFullyReady
                    ? 'רענן והחל הגדרות בעלים'
                    : 'הפעל כלים, סימולציה ודוח'}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={sendingReport}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleDispatchDailyReport();
            }}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#075E54] px-3 py-2 text-xs font-bold text-white hover:bg-[#064e46] disabled:opacity-50"
          >
            <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{sendingReport ? 'שולח דוח...' : 'שלח דוח יומי לראמי עכשיו'}</span>
          </button>
        </div>

        {ownerChannelMsg && (
          <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] px-3 py-2 text-xs font-medium text-[#0F172A]">
            {ownerChannelMsg}
          </div>
        )}

        {reportPreview && (
          <pre className="whitespace-pre-wrap rounded-xl border border-emerald-200 bg-[#E7F8EE] p-3 font-sans text-xs leading-relaxed text-[#0F172A]">
            {reportPreview}
          </pre>
        )}
      </div>

      {/* OneSignal Mobile Push Notification Card */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-[#075E54]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-bold text-[#0F172A]">
                התראות Push למכשיר של ראמי (OneSignal)
              </h2>
              <p className="text-[11px] text-[#475569]" dir="ltr">
                App ID: {ONESIGNAL_APP_ID} · ID: {pushStatus.externalId || RAMI_ONESIGNAL_EXTERNAL_ID}
              </p>
            </div>
          </div>
          <span
            className={`shrink-0 text-xs font-bold ${
              pushConnected
                ? 'text-[#15803D]'
                : pushStatus.permission === 'denied'
                  ? 'text-[#B91C1C]'
                  : 'text-[#B45309]'
            }`}
          >
            {pushConnected
              ? 'מחובר למכשיר'
              : pushStatus.permission === 'denied'
                ? 'חסום בדפדפן'
                : 'ממתין לאישור'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-[#475569]">
          קבל התראת פוש מיידית לאנדרואיד בכל משימה חדשה, תזכורת לוח זמנים, פניית ווטסאפ נכנסת או העברה לטיפול ראמי.
        </p>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={enablingPush || !pushStatus.supported}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleEnableDevicePush();
            }}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#075E54] bg-white px-3 py-2 text-xs font-bold text-[#075E54] hover:bg-emerald-50 disabled:opacity-50"
          >
            <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {enablingPush
                ? 'מפעיל הרשאות...'
                : pushConnected
                  ? 'רענן רישום מכשיר'
                  : 'הפעל התראות Push במכשיר'}
            </span>
          </button>

          <button
            type="button"
            disabled={testingPush}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleSendTestPush();
            }}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#075E54] px-3 py-2 text-xs font-bold text-white hover:bg-[#064e46] disabled:opacity-50"
          >
            <BellRing className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{testingPush ? 'שולח פוש...' : 'שלח התראת בדיקה למכשיר'}</span>
          </button>
        </div>

        {pushFeedback && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-medium ${
              pushFeedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-[#0F172A]'
                : 'border-amber-200 bg-amber-50 text-[#0F172A]'
            }`}
          >
            {pushFeedback.text}
          </div>
        )}
      </div>

      {/* Tools Status */}
      <div className="flex flex-col gap-2 rounded-2xl border border-[#CBD5E1] bg-white p-4">
        <div className="flex items-center gap-2">
          <Wrench className="h-4 w-4 text-[#075E54]" aria-hidden="true" />
          <h2 className="text-sm font-bold text-[#0F172A]">כלים של נועה AI</h2>
        </div>
        <div className="flex flex-col divide-y divide-slate-100">
          {noaConfig.toolsConfig.map((tool) => (
            <div key={tool.name} className="flex items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs font-bold text-[#0F172A]" dir="ltr">
                  {tool.name}
                </p>
                <p className="truncate text-xs text-[#475569]">{tool.description}</p>
              </div>
              <span
                className={`shrink-0 text-xs font-semibold ${
                  tool.ownerEnabled || tool.customerEnabled ? 'text-[#15803D]' : 'text-[#475569]'
                }`}
              >
                {tool.ownerEnabled && tool.customerEnabled
                  ? 'ראמי + לקוח'
                  : tool.ownerEnabled
                    ? 'ראמי (בעלים)'
                    : tool.customerEnabled
                      ? 'לקוח בלבד'
                      : 'כבוי'}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Connected Stores */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-[#075E54]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#0F172A]">מאגרי מידע מחוברים</h2>
          </div>
          <button
            type="button"
            disabled={catalogTesting}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleTestCatalog();
            }}
            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#CBD5E1] px-2.5 text-xs font-semibold text-[#075E54] hover:bg-slate-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${catalogTesting ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>בדוק קטלוג</span>
          </button>
        </div>

        <div className="flex flex-col gap-2 text-xs">
          <div className="flex items-center justify-between rounded-xl bg-[#F4F6F8] px-3 py-2.5">
            <span className="font-semibold text-[#0F172A]">IndexedDB (שמירה במכשיר)</span>
            <span className="inline-flex items-center gap-1 font-semibold text-[#15803D]">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              פעיל · {contacts.length} כרטיסים
            </span>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-[#F4F6F8] px-3 py-2.5">
            <span className="font-semibold text-[#0F172A]">Firebase Firestore (ענן)</span>
            <span
              className={`font-semibold ${
                syncStatus.isOnline ? 'text-[#15803D]' : 'text-[#B45309]'
              }`}
            >
              {syncStatus.isOnline ? 'מחובר בזמן אמת' : 'לא מקוון — ממתין'}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-[#F4F6F8] px-3 py-2.5">
            <span className="font-semibold text-[#0F172A]">קטלוג ח. סבן / GAS</span>
            <span className="font-semibold text-[#0F172A]">{catalogStatus}</span>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-[#F4F6F8] px-3 py-2.5">
            <span className="font-semibold text-[#0F172A]">שרת נועה מקומי (Bridge)</span>
            <span
              className={`font-semibold ${
                bridgeReachable ? 'text-[#15803D]' : 'text-[#475569]'
              }`}
            >
              {bridgeReachable ? 'מחובר' : 'ממתין לכתובת פעילה'}
            </span>
          </div>
        </div>

        {onOpenLegacyStudio && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenLegacyStudio();
            }}
            className="mt-1 min-h-11 w-full rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#475569] hover:text-[#0F172A]"
          >
            פתח עורך הגדרות וואטסאפ מתקדם
          </button>
        )}
      </div>
        </>
      )}
    </div>
  );
};

export type {ContactKnowledgeItemDoc};
