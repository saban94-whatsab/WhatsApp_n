import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileCheck2,
  Hash,
  Layers,
  MessageSquare,
  PackageCheck,
  Radio,
  Search,
  Send,
  Sparkles,
  Tag,
} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {
  WATCHED_ORDER_GROUPS,
  WatchedOrderGroup,
  findWatchedOrderGroup,
} from '../data/watchedOrderGroups';
import {
  fetchGroupIntakeStatus,
  formatDisplayPhone,
  triggerGroupIntakeCheckNow,
} from '../services/firestoreWorkspace';
import {getLiveSabanCatalog, CatalogProductEntry} from '../services/noaSimulatorEngine';
import {
  classifyOrderOrInquiry,
  detectOrderLogisticsException,
  formatIsraelClock,
  getOrderMonitorStatusLabel,
  parseAndCrossReferenceOrderLines,
} from '../services/orderMonitoringService';
import {
  GroupIntakeRuntimeSnapshot,
  GroupRuntimeStatusDoc,
  OrderMonitorDoc,
  WhatsappContactMemory,
} from '../types/noaWorkspace';
import {OrderMonitorIngestInput} from './OrderMonitoringPanel';

interface GroupOrdersIntakeViewProps {
  orderMonitors: OrderMonitorDoc[];
  contacts?: WhatsappContactMemory[];
  bridgeReachable?: boolean;
  bridgeUrl?: string;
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
  onNotifyRamiMonitor?: (monitor: OrderMonitorDoc) => Promise<void>;
  onOpenChatByPhoneKey?: (phoneKey: string) => void;
  compact?: boolean;
}

type GroupFilterId = 'all' | string;
type RecordSubFilter = 'all' | 'order' | 'inquiry' | 'pending' | 'history';

function resolveMonitorGroup(m: OrderMonitorDoc): WatchedOrderGroup | null {
  return findWatchedOrderGroup(m.sourceGroupId, m.sourceGroupName);
}

function resolveMonitorIntakeType(m: OrderMonitorDoc): 'order' | 'inquiry' {
  if (m.intakeType === 'order' || m.intakeType === 'inquiry') {
    return m.intakeType;
  }
  const nonContainerCount = m.verifiedItems.filter(
    (v) => v.sku !== 'CONT-SWAP' && !/החלפת\s*מכולה/i.test(v.name || ''),
  ).length;
  return nonContainerCount > 0 ? 'order' : 'inquiry';
}

export const GroupOrdersIntakeView: React.FC<GroupOrdersIntakeViewProps> = ({
  orderMonitors,
  contacts = [],
  bridgeReachable = false,
  bridgeUrl,
  onIngestOrderMonitor,
  onApproveOrderMonitor,
  onMatchUnrecognizedItem,
  onRecordComaxOrder,
  onOpenOrderInquiry,
  onNotifyRamiMonitor,
  onOpenChatByPhoneKey,
  compact = false,
}) => {
  const [selectedGroupTab, setSelectedGroupTab] = useState<GroupFilterId>('all');
  const [composerGroupId, setComposerGroupId] = useState<string>(WATCHED_ORDER_GROUPS[4].id);
  const [subFilter, setSubFilter] = useState<RecordSubFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [showTests, setShowTests] = useState(false);

  const [rawPhone, setRawPhone] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [targetSite, setTargetSite] = useState('');
  const [rawRequestText, setRawRequestText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [catalogItems, setCatalogItems] = useState<CatalogProductEntry[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyMonitorId, setBusyMonitorId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ok: boolean; text: string} | null>(null);
  const [runtimeSnapshot, setRuntimeSnapshot] = useState<GroupIntakeRuntimeSnapshot | null>(null);
  const [checkingNow, setCheckingNow] = useState(false);

  const [comaxInputs, setComaxInputs] = useState<Record<string, string>>({});
  const [matchingItemId, setMatchingItemId] = useState<string | null>(null);
  const [skuInput, setSkuInput] = useState('');
  const [skuNameInput, setSkuNameInput] = useState('');

  useEffect(() => {
    let active = true;
    void getLiveSabanCatalog(false)
      .then((res) => {
        if (active && Array.isArray(res?.items)) {
          setCatalogItems(res.items);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!bridgeReachable || !bridgeUrl) {
      setRuntimeSnapshot(null);
      return;
    }
    let active = true;
    const loadStatus = () => {
      void fetchGroupIntakeStatus(bridgeUrl).then((snap) => {
        if (active && snap) setRuntimeSnapshot(snap);
      });
    };
    loadStatus();
    const timer = setInterval(loadStatus, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [bridgeReachable, bridgeUrl]);

  const handleCheckGroupsNow = async () => {
    if (checkingNow) return;
    setCheckingNow(true);
    setFeedback(null);
    try {
      const res = await triggerGroupIntakeCheckNow(bridgeUrl, 50);
      if (res?.ok) {
        if (res.snapshot) setRuntimeSnapshot(res.snapshot);
        setFeedback({
          ok: true,
          text: res.alreadyRunning
            ? 'בדיקת השלמה כבר רצה ברקע בשרת.'
            : `בדיקת קבוצות הושלמה · הודעות חדשות שנקלטו להשלמה: ${res.queuedCount ?? res.enqueued ?? 0}`,
        });
      } else {
        setFeedback({
          ok: false,
          text: res?.error || 'לא ניתן לבצע בדיקת קבוצות מול השרת המקומי.',
        });
      }
    } finally {
      setCheckingNow(false);
    }
  };

  const runtimeByGroupId = useMemo(() => {
    const map = new Map<string, GroupRuntimeStatusDoc>();
    for (const g of runtimeSnapshot?.groups || []) {
      map.set(g.id, g);
    }
    return map;
  }, [runtimeSnapshot]);

  // Keep composer target group synced when selecting a specific group tab
  useEffect(() => {
    if (selectedGroupTab !== 'all') {
      setComposerGroupId(selectedGroupIdOrDefault(selectedGroupTab));
    }
  }, [selectedGroupTab]);

  function selectedGroupIdOrDefault(id: string): string {
    const found = WATCHED_ORDER_GROUPS.find((g) => g.id === id);
    return found ? found.id : WATCHED_ORDER_GROUPS[0].id;
  }

  const activeGroupObj = useMemo(
    () => WATCHED_ORDER_GROUPS.find((g) => g.id === selectedGroupTab) || null,
    [selectedGroupTab],
  );

  const composerGroupObj = useMemo(
    () => WATCHED_ORDER_GROUPS.find((g) => g.id === composerGroupId) || WATCHED_ORDER_GROUPS[0],
    [composerGroupId],
  );

  // Scope monitors: all items belonging to any watched group (excluding tests from real business counts!)
  const groupMonitors = useMemo(() => {
    return orderMonitors.filter((m) => Boolean(resolveMonitorGroup(m)) || Boolean(m.sourceGroupId));
  }, [orderMonitors]);

  const realGroupMonitorsCount = useMemo(() => {
    return groupMonitors.filter((m) => !m.isTest && m.sourceChannel !== 'simulator').length;
  }, [groupMonitors]);

  const testGroupMonitorsCount = useMemo(() => {
    return groupMonitors.filter((m) => Boolean(m.isTest) || m.sourceChannel === 'simulator').length;
  }, [groupMonitors]);

  const countsByGroupId = useMemo(() => {
    const map = new Map<
      string,
      {total: number; orders: number; inquiries: number; pending: number; tests: number; exceptions: number}
    >();
    for (const g of WATCHED_ORDER_GROUPS) {
      map.set(g.id, {total: 0, orders: 0, inquiries: 0, pending: 0, tests: 0, exceptions: 0});
    }
    for (const m of orderMonitors) {
      const grp = resolveMonitorGroup(m);
      if (!grp) continue;
      const bucket = map.get(grp.id);
      if (!bucket) continue;
      if (m.isTest || m.sourceChannel === 'simulator') {
        bucket.tests += 1;
        continue;
      }
      bucket.total += 1;
      const t = resolveMonitorIntakeType(m);
      if (t === 'order') bucket.orders += 1;
      else bucket.inquiries += 1;
      if (m.status === 'pending_rami_approval') bucket.pending += 1;
      if (m.unrecognizedItems.length > 0) bucket.exceptions += 1;
    }
    return map;
  }, [orderMonitors]);

  // Real-time client-side preview of normalization & intake classification as Rami/team types
  const livePreview = useMemo(() => {
    if (!rawRequestText.trim()) return null;
    const parsed = parseAndCrossReferenceOrderLines(rawRequestText, catalogItems);
    const meta = parsed.metadata;
    const exc = detectOrderLogisticsException(
      meta.productLines.join('\n'),
      customerName || meta.accountName || meta.senderName || '',
    );
    const classification = classifyOrderOrInquiry({
      rawText: rawRequestText,
      verifiedItems: parsed.verifiedItems,
      unrecognizedItems: parsed.unrecognizedItems,
      exceptionType: exc.exceptionType,
      sourceGroupId: composerGroupObj.id,
    });
    return {
      parsed,
      meta,
      exc,
      classification,
    };
  }, [rawRequestText, catalogItems, customerName, composerGroupObj.id]);

  const displayedMonitors = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const base =
      selectedGroupTab === 'all'
        ? groupMonitors.length > 0
          ? groupMonitors
          : orderMonitors
        : orderMonitors.filter((m) => resolveMonitorGroup(m)?.id === selectedGroupTab);

    return base.filter((m) => {
      const isTestRec = Boolean(m.isTest) || m.sourceChannel === 'simulator';
      if (!showTests && isTestRec) return false;
      const iType = resolveMonitorIntakeType(m);
      if (subFilter === 'order' && iType !== 'order') return false;
      if (subFilter === 'inquiry' && iType !== 'inquiry') return false;
      if (subFilter === 'pending' && m.status !== 'pending_rami_approval') return false;
      if (subFilter === 'history' && !m.inHistory && m.status !== 'comax_recorded') return false;
      if (q) {
        const hay = [
          m.contactName,
          m.senderName,
          m.accountName,
          m.contactPhoneKey,
          m.rawPhone,
          m.sourceGroupName,
          m.sourceGroupId,
          m.intakeTypeReason,
          m.rawRequestText,
          m.targetSite,
          m.comaxOrderNumber,
          ...m.verifiedItems.map((v) => `${v.sku} ${v.name}`),
          ...m.unrecognizedItems.map((u) => u.rawText),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orderMonitors, groupMonitors, selectedGroupTab, subFilter, searchTerm, showTests]);

  const activeScopeStats = useMemo(() => {
    const pool =
      selectedGroupTab === 'all'
        ? groupMonitors
        : orderMonitors.filter((m) => resolveMonitorGroup(m)?.id === selectedGroupTab);
    let orders = 0;
    let inquiries = 0;
    let pending = 0;
    let recorded = 0;
    for (const m of pool) {
      if (resolveMonitorIntakeType(m) === 'order') orders += 1;
      else inquiries += 1;
      if (m.status === 'pending_rami_approval') pending += 1;
      if (m.inHistory || m.status === 'comax_recorded') recorded += 1;
    }
    return {total: pool.length, orders, inquiries, pending, recorded};
  }, [orderMonitors, groupMonitors, selectedGroupTab]);

  const handleCopyGroupId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleLoadGroupSample = (grp: WatchedOrderGroup) => {
    setComposerGroupId(grp.id);
    setRawPhone('');
    setCustomerName('');
    setTargetSite('');
    setRawRequestText(grp.sampleText);
    setFeedback(null);
  };

  const handleIngestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawRequestText.trim() || submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await onIngestOrderMonitor({
        rawPhone: rawPhone.trim(),
        customerName: customerName.trim() || undefined,
        rawRequestText: rawRequestText.trim(),
        targetSite: targetSite.trim() || undefined,
        sourceGroupId: composerGroupObj.id,
        sourceGroupName: composerGroupObj.name,
      });

      if (created) {
        const iType = resolveMonitorIntakeType(created);
        setRawRequestText('');
        setRawPhone('');
        setCustomerName('');
        setTargetSite('');
        setSelectedGroupTab(composerGroupObj.id);
        setSubFilter('all');
        setFeedback({
          ok: true,
          text: `נקלט מ-"${composerGroupObj.name}" · סיווג: ${iType === 'order' ? 'הזמנה' : 'פניה'} · ${created.verifiedItems.length} מאומתים · עדכון נשלח לראמי`,
        });
      } else {
        setFeedback({
          ok: false,
          text: 'הקליטה נחסמה או לא הושלמה (בדוק שאין מזהה שולח חסום).',
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'שגיאה בקליטת והפצת הודעת הקבוצה',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleMatchSubmit = async (monitor: OrderMonitorDoc, itemId: string) => {
    if (!skuInput.trim()) return;
    setBusyMonitorId(monitor.id);
    setFeedback(null);
    try {
      await onMatchUnrecognizedItem(monitor, itemId, skuInput.trim(), skuNameInput.trim());
      setMatchingItemId(null);
      setSkuInput('');
      setSkuNameInput('');
      setFeedback({
        ok: true,
        text: `מק״ט ${skuInput.trim()} שויך ואושר לרשומת ${monitor.contactName}`,
      });
    } finally {
      setBusyMonitorId(null);
    }
  };

  const handleRecordComax = async (monitor: OrderMonitorDoc) => {
    const val = (comaxInputs[monitor.id] || '').trim();
    if (!val) return;
    setBusyMonitorId(monitor.id);
    setFeedback(null);
    try {
      await onRecordComaxOrder(monitor, val);
      setComaxInputs((prev) => ({...prev, [monitor.id]: ''}));
      setFeedback({
        ok: true,
        text: `הזמנת קומקס #${val} תועדה והועברה להיסטוריה`,
      });
    } finally {
      setBusyMonitorId(null);
    }
  };

  const handleNotifyRamiClick = async (monitor: OrderMonitorDoc) => {
    setBusyMonitorId(monitor.id);
    setFeedback(null);
    try {
      if (onNotifyRamiMonitor) {
        await onNotifyRamiMonitor(monitor);
      } else {
        await onOpenOrderInquiry(monitor);
      }
      setFeedback({
        ok: true,
        text: `עדכון מנותח נשלח לראמי עבור ${monitor.contactName}`,
      });
    } finally {
      setBusyMonitorId(null);
    }
  };

  return (
    <div
      dir="rtl"
      className={`${
        compact ? 'px-3 py-3 pb-24' : 'h-full overflow-y-auto px-4 py-5 sm:px-6'
      } bg-slate-50 text-slate-900`}
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Page Header */}
        <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />
              <h1 className="text-lg font-bold tracking-tight text-slate-900">
                קליטת הזמנות ופניות מקבוצות וואטסאפ
              </h1>
            </div>
            <p className="text-xs text-slate-600">
              8 קבוצות מאושרות · האזנה פסיבית בלבד (ללא מענה בקבוצות) · נרמול מול מילון לוגיסטי · ניתוח הזמנה/פניה ועדכון מיידי לראמי
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              disabled={!bridgeReachable || checkingNow}
              onClick={() => void handleCheckGroupsNow()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{checkingNow ? 'בודק קבוצות...' : 'בדוק קבוצות עכשיו'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowTests((prev) => !prev)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium whitespace-nowrap shrink-0 ${
                showTests
                  ? 'border-slate-800 bg-slate-800 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{showTests ? 'מציג גם בדיקות' : `הצג בדיקות (${testGroupMonitorsCount})`}</span>
            </button>
          </div>
        </div>

        {/* 8 Styled WhatsApp Group Tabs */}
        <section
          aria-label="לשוניות קבוצות וואטסאפ"
          className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4"
        >
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-slate-700">
              בחר לשונית קבוצה ({WATCHED_ORDER_GROUPS.length} קבוצות מאושרות · {runtimeSnapshot ? (runtimeSnapshot.whatsappConnected ? 'WhatsApp מחובר' : 'WhatsApp מנותק') : 'ללא נתוני שרת חיים'})
            </h2>
            <span className="text-[11px] text-slate-500 tabular-nums">
              קליטות עסקיות אמיתיות: {realGroupMonitorsCount} · בדיקות מופרדות: {testGroupMonitorsCount}
            </span>
          </div>

          <div
            role="tablist"
            aria-label="קבוצות וואטסאפ להזמנות ופניות"
            className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
          >
            {/* All Groups Summary Tab */}
            <button
              type="button"
              role="tab"
              aria-selected={selectedGroupTab === 'all'}
              onClick={() => setSelectedGroupTab('all')}
              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-right transition-colors ${
                selectedGroupTab === 'all'
                  ? 'border-emerald-600 bg-emerald-50/70 text-slate-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <div className="min-w-0">
                <div className="truncate text-xs font-bold">כל הקבוצות (תצוגה מרוכזת)</div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  8 קבוצות וואטסאפ מנוטרות
                </div>
              </div>
              <div className="shrink-0 text-left tabular-nums">
                <span className="inline-block rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800">
                  {groupMonitors.length}
                </span>
              </div>
            </button>

            {WATCHED_ORDER_GROUPS.map((grp) => {
              const active = selectedGroupTab === grp.id;
              const srv = runtimeByGroupId.get(grp.id);
              const stats = countsByGroupId.get(grp.id) || {
                total: 0,
                orders: 0,
                inquiries: 0,
                pending: 0,
                tests: 0,
                exceptions: 0,
              };
              const realOrders = srv ? srv.ordersCount : stats.orders;
              const realInquiries = srv ? srv.inquiriesCount : stats.inquiries;
              const realExceptions = srv ? srv.exceptionsCount : stats.exceptions;
              const membership = srv?.membership || 'unknown';
              const backfillStatus = srv?.lastBackfillStatus || 'unknown';
              return (
                <button
                  key={grp.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedGroupTab(grp.id)}
                  className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 text-right transition-colors ${
                    active
                      ? 'border-emerald-600 bg-emerald-50/70 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-bold text-slate-900">{grp.name}</span>
                    </div>
                    <div className="truncate font-mono text-[10px] text-slate-500" dir="ltr">
                      {grp.id}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1.5 text-[10px]">
                      <span
                        className={
                          membership === 'member'
                            ? 'text-emerald-700 font-semibold'
                            : membership === 'not_member'
                              ? 'text-rose-700 font-semibold'
                              : 'text-slate-500'
                        }
                      >
                        {membership}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span
                        className={
                          backfillStatus === 'ok'
                            ? 'text-emerald-700'
                            : backfillStatus === 'backfill_failed' || backfillStatus === 'not_member'
                              ? 'text-rose-700 font-semibold'
                              : 'text-slate-500'
                        }
                      >
                        השלמה: {backfillStatus}
                      </span>
                    </div>
                    {srv?.lastError && (
                      <div className="truncate text-[10px] text-rose-700" title={srv.lastError}>
                        {srv.lastError}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${
                        active
                          ? 'bg-emerald-700 text-white'
                          : realExceptions > 0
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {realOrders + realInquiries}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {realOrders} הזמ׳ · {realInquiries} פנ׳ · {realExceptions} חר׳
                    </span>
                    {(srv?.testRecordsCount || stats.tests) > 0 && (
                      <span className="text-[10px] text-slate-400">
                        בדיקות: {srv ? srv.testRecordsCount : stats.tests}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Active Group Details Bar (when specific group selected) */}
        {activeGroupObj && (
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-900">{activeGroupObj.name}</span>
                <span className="text-xs text-slate-500">· {activeGroupObj.roleHint}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                  {activeGroupObj.id}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyGroupId(activeGroupObj.id)}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  {copiedId === activeGroupObj.id ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                      <span>הועתק</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>העתק מזהה</span>
                    </>
                  )}
                </button>
                {(() => {
                  const activeSrv = runtimeByGroupId.get(activeGroupObj.id);
                  if (!activeSrv) return null;
                  return (
                    <>
                      {activeSrv.lastMessageSeenAt && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="tabular-nums">
                            הודעה אחרונה: {formatIsraelClock(Date.parse(activeSrv.lastMessageSeenAt) || Date.now())}
                          </span>
                        </>
                      )}
                      {activeSrv.lastSuccessfulIntakeAt && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="tabular-nums text-emerald-700">
                            קליטה אחרונה: {formatIsraelClock(Date.parse(activeSrv.lastSuccessfulIntakeAt) || Date.now())}
                          </span>
                        </>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleLoadGroupSample(activeGroupObj)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>טען דוגמת קלט לקבוצה זו</span>
            </button>
          </div>
        )}

        {/* 4-Column Summary Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">
              {activeGroupObj ? 'סה״כ בקבוצה' : 'סה״כ מקבוצות'}
            </div>
            <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
              {activeScopeStats.total}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">סווגו כהזמנה</div>
            <div className="mt-1 text-xl font-bold text-emerald-700 tabular-nums">
              {activeScopeStats.orders}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">סווגו כפניה</div>
            <div className="mt-1 text-xl font-bold text-sky-700 tabular-nums">
              {activeScopeStats.inquiries}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">ממתין לראמי / תועד</div>
            <div className="mt-1 text-xl font-bold text-amber-700 tabular-nums">
              {activeScopeStats.pending}{' '}
              <span className="text-xs font-medium text-slate-400">
                / {activeScopeStats.recorded}
              </span>
            </div>
          </div>
        </div>

        {/* Live Normalization + Classification Composer */}
        <form
          onSubmit={(e) => void handleIngestSubmit(e)}
          className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                קליטה, נרמול וניתוח סוג פנייה בזמן אמת
              </h2>
              <p className="text-xs text-slate-500">
                כל הודעה מקבוצה מנותחת אוטומטית להזמנה או פניה, מנורמלת למק״טים ושולחת עדכון לראמי
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleLoadGroupSample(composerGroupObj)}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>דוגמה ל-{composerGroupObj.shortLabel}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">קבוצת מקור</span>
              <select
                value={composerGroupId}
                onChange={(e) => setComposerGroupId(e.target.value)}
                className="w-full min-h-10 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              >
                {WATCHED_ORDER_GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">טלפון שולח / לקוח (אופציונלי)</span>
              <input
                type="text"
                dir="ltr"
                value={rawPhone}
                onChange={(e) => setRawPhone(e.target.value)}
                placeholder="052-6596565 (יופק אוטומטית מהטקסט)"
                className="w-full min-h-10 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">שם לקוח / איש קשר</span>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="יושלם אוטומטית מהטקסט אם ריק"
                className="w-full min-h-10 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-slate-700">אתר / כתובת יעד</span>
              <input
                type="text"
                value={targetSite}
                onChange={(e) => setTargetSite(e.target.value)}
                placeholder="רעננה / הוד השרון..."
                className="w-full min-h-10 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="font-medium text-slate-700">תוכן הודעת הקבוצה לנרמול</span>
            <textarea
              rows={4}
              value={rawRequestText}
              onChange={(e) => setRawRequestText(e.target.value)}
              placeholder="הדבק כאן הודעה שהתקבלה בקבוצת הוואטסאפ (פריטים, כמויות, שאלות סידור, או תיעוד נסיעה/תעודה)..."
              className="w-full rounded-lg border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </label>

          {/* Instant Live Analysis Preview */}
          {livePreview && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-bold ${
                      livePreview.classification.intakeType === 'order'
                        ? 'bg-emerald-100 text-emerald-900'
                        : 'bg-sky-100 text-sky-900'
                    }`}
                  >
                    {livePreview.classification.intakeType === 'order' ? (
                      <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>סיווג מנותח: {livePreview.classification.label}</span>
                  </span>
                  <span className="text-slate-700">{livePreview.classification.reason}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600 tabular-nums">
                  <span>מאומתים: {livePreview.parsed.verifiedItems.length}</span>
                  <span>לבדיקה: {livePreview.parsed.unrecognizedItems.length}</span>
                  {livePreview.meta.normalizedPhone && (
                    <span dir="ltr" className="font-mono text-slate-700">
                      {livePreview.meta.normalizedPhone}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                feedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              נועה אינה מגיבה בקבוצה · נשלח עדכון לראמי בוואטסאפ + Push + משימה
            </span>
            <button
              type="submit"
              disabled={!rawRequestText.trim() || submitting}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submitting ? 'מנרמל ושולח לראמי...' : 'נרמל, נתח ועדכן את ראמי'}</span>
            </button>
          </div>
        </form>

        {/* Records Filter & Search Toolbar */}
        <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                {id: 'all', label: 'הכול'},
                {id: 'order', label: 'הזמנות'},
                {id: 'inquiry', label: 'פניות'},
                {id: 'pending', label: 'ממתין לראמי'},
                {id: 'history', label: 'הוזן בקומקס'},
              ] as const
            ).map((tab) => {
              const active = subFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubFilter(tab.id)}
                  className={`min-h-8 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="relative flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="חפש לקוח, מק״ט, אתר או קבוצה..."
              className="w-full min-h-9 rounded-lg border border-slate-200 bg-white pr-8 pl-3 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Normalized Group Records List */}
        {displayedMonitors.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              {activeGroupObj
                ? `עדיין לא נקלטו רשומות עבור "${activeGroupObj.name}" בסינון זה.`
                : 'אין עדיין רשומות קבוצה בסינון זה.'}
            </p>
            <p className="text-xs text-slate-500">
              ניתן להמתין להודעות נכנסות מהוואטסאפ או לטעון דוגמה בטופס למעלה לבדיקת הנרמול והעדכון לראמי.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {displayedMonitors.map((monitor) => {
              const grp = resolveMonitorGroup(monitor);
              const iType = resolveMonitorIntakeType(monitor);
              const isBusy = busyMonitorId === monitor.id;
              const matchedContact = contacts.find((c) => c.phoneKey === monitor.contactPhoneKey);
              const canOpenChat =
                Boolean(onOpenChatByPhoneKey) &&
                Boolean(monitor.contactPhoneKey) &&
                !monitor.contactPhoneKey.startsWith('grp_') &&
                !monitor.contactPhoneKey.startsWith('manual_');

              return (
                <article
                  key={monitor.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                >
                  {/* Top Row */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold ${
                            iType === 'order'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-sky-100 text-sky-900'
                          }`}
                        >
                          {iType === 'order' ? (
                            <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{iType === 'order' ? 'הזמנה' : 'פניה'}</span>
                        </span>

                        <h3 className="text-sm font-bold text-slate-900">
                          {monitor.accountName || monitor.contactName}
                        </h3>

                        {monitor.comaxCustomerId && (
                          <span className="font-mono text-xs text-slate-500 tabular-nums">
                            #{monitor.comaxCustomerId}
                          </span>
                        )}
                        {(monitor.isTest || monitor.sourceChannel === 'simulator') && (
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                            TEST
                          </span>
                        )}
                        {monitor.isInternalRecord && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-900">
                            רשומה פנימית
                          </span>
                        )}
                        {monitor.isDepositOnly && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                            פיקדון בלבד
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            monitor.customerMatchStatus === 'matched'
                              ? 'bg-emerald-100 text-emerald-900'
                              : monitor.customerMatchStatus === 'ambiguous'
                                ? 'bg-orange-100 text-orange-900'
                                : 'bg-rose-100 text-rose-900'
                          }`}
                        >
                          לקוח: {monitor.customerMatchStatus || 'unmatched'}
                          {monitor.matchSource && monitor.matchSource !== 'none' ? ` (${monitor.matchSource})` : ''}
                        </span>
                      </div>

                      {/* Unboxed metadata line */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                        <span className="font-semibold text-emerald-800">
                          קבוצה: {grp?.name || monitor.sourceGroupName || 'ללא שיוך קבוצה'}
                        </span>
                        {(grp?.id || monitor.sourceGroupId) && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                              {grp?.id || monitor.sourceGroupId}
                            </span>
                          </>
                        )}
                        <span className="text-slate-300">·</span>
                        <span>{formatDisplayPhone(monitor.contactPhoneKey)}</span>
                        {monitor.senderName && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span>שולח: {monitor.senderName}</span>
                          </>
                        )}
                        {monitor.targetSite && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span>אתר: {monitor.targetSite}</span>
                          </>
                        )}
                        <span className="text-slate-300">·</span>
                        <span className="tabular-nums">
                          {monitor.localTimeIL || formatIsraelClock(monitor.createdAtMs)} (Asia/Jerusalem)
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold ${
                          monitor.status === 'comax_recorded'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : monitor.status === 'approved_for_comax'
                              ? 'border-sky-200 bg-sky-50 text-sky-800'
                              : 'border-amber-200 bg-amber-50 text-amber-900'
                        }`}
                      >
                        {monitor.status === 'comax_recorded' ? (
                          <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : monitor.status === 'approved_for_comax' ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{getOrderMonitorStatusLabel(monitor.status)}</span>
                      </span>
                    </div>
                  </div>

                  {/* Intake Reason */}
                  {monitor.intakeTypeReason && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <span className="font-semibold text-slate-900">ניתוח סוג פנייה: </span>
                      <span>{monitor.intakeTypeReason}</span>
                    </div>
                  )}

                  {/* Raw Group Message */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {monitor.rawRequestText}
                  </div>

                  {/* Gate Blockers / Missing Fields / Duplicate / Split / Operational Notes */}
                  {((monitor.missingFields && monitor.missingFields.length > 0) ||
                    monitor.possibleDuplicateOf ||
                    monitor.possibleUpdateOf ||
                    monitor.splitSuspect ||
                    (monitor.operationalNotes && monitor.operationalNotes.length > 0)) && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-950 space-y-1">
                      {monitor.possibleDuplicateOf && (
                        <div className="font-semibold">
                          חשד כפילות / עדכון מול רשומה: <span className="font-mono">{monitor.possibleUpdateOf || monitor.possibleDuplicateOf}</span>
                        </div>
                      )}
                      {monitor.splitSuspect && (
                        <div className="font-semibold">
                          חשד לפיצול הודעה (אותו מק״ט בכמויות עולות){monitor.splitSuspectOf ? ` מול ${monitor.splitSuspectOf}` : ''}
                        </div>
                      )}
                      {monitor.missingFields && monitor.missingFields.length > 0 && (
                        <div>
                          <span className="font-bold">חוסרים לחסימת קומקס: </span>
                          <span>{monitor.missingFields.join(' · ')}</span>
                        </div>
                      )}
                      {monitor.operationalNotes && monitor.operationalNotes.length > 0 && (
                        <div className="text-slate-700">
                          <span className="font-bold">הערות תפעוליות (לא שורות מוצר): </span>
                          <span>{monitor.operationalNotes.join(' · ')}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Exception / Deposits Alert */}
                  {(monitor.exceptionReason || monitor.openDepositsSummary) && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950 space-y-0.5">
                      {monitor.exceptionReason && (
                        <div>
                          <span className="font-bold">הנחיה / חריג: </span>
                          <span>{monitor.exceptionReason}</span>
                        </div>
                      )}
                      {monitor.openDepositsSummary && (
                        <div>
                          <span className="font-bold">פיקדונות / משטחים: </span>
                          <span>{monitor.openDepositsSummary}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Verified SKUs Table */}
                  {monitor.verifiedItems.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-right text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                          <tr>
                            <th className="px-2.5 py-2">#</th>
                            <th className="px-2.5 py-2">מק״ט</th>
                            <th className="px-2.5 py-2">תיאור מוצר מנורמל</th>
                            <th className="px-2.5 py-2">כמות</th>
                            <th className="px-2.5 py-2">יחידה / פיקדון</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {monitor.verifiedItems.map((item, idx) => (
                            <tr key={item.id} className="bg-white">
                              <td className="px-2.5 py-2 text-slate-400 tabular-nums">
                                {item.lineNumber || idx + 1}
                              </td>
                              <td className="px-2.5 py-2 font-mono font-semibold text-slate-800 tabular-nums">
                                [מק״ט {item.sku || '—'}]
                              </td>
                              <td className="px-2.5 py-2 font-medium text-slate-900">
                                {item.productName || item.name}
                              </td>
                              <td className="px-2.5 py-2 font-bold text-slate-900 tabular-nums">
                                {item.quantity} {item.unit}
                              </td>
                              <td className="px-2.5 py-2 text-slate-600">
                                {item.unitOrDeposit ||
                                  (item.depositNote && item.depositNote !== 'ללא'
                                    ? `${item.unit} (${item.depositNote})`
                                    : item.unit)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Unrecognized Items + Inline Match */}
                  {monitor.unrecognizedItems.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/40 p-2.5">
                      <div className="text-[11px] font-bold text-amber-900">
                        שורות לבדיקת מק״ט ({monitor.unrecognizedItems.length})
                      </div>
                      {monitor.unrecognizedItems.map((u) => {
                        const isMatchingThis = matchingItemId === `${monitor.id}_${u.id}`;
                        return (
                          <div
                            key={u.id}
                            className="flex flex-col gap-2 rounded-md border border-amber-200/80 bg-white px-2.5 py-2 text-xs sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0">
                              <span className="font-medium text-slate-900">{u.rawText}</span>
                              <span className="mr-2 text-slate-500 tabular-nums">
                                · {u.requestedQty} {u.requestedUnit} · {u.statusLabel}
                              </span>
                              {u.assignedSku && (
                                <span className="mr-2 font-mono font-semibold text-emerald-700">
                                  [{u.assignedSku}]
                                </span>
                              )}
                            </div>
                            {u.status !== 'matched' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMatchingItemId(
                                    isMatchingThis ? null : `${monitor.id}_${u.id}`,
                                  );
                                  setSkuInput(u.assignedSku || '');
                                  setSkuNameInput(u.rawText);
                                }}
                                className="inline-flex min-h-8 items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                              >
                                <Tag className="h-3 w-3" aria-hidden="true" />
                                <span>{isMatchingThis ? 'סגור' : 'שייך מק״ט'}</span>
                              </button>
                            )}
                            {isMatchingThis && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-1 sm:pt-0">
                                <input
                                  type="text"
                                  value={skuInput}
                                  onChange={(e) => setSkuInput(e.target.value)}
                                  placeholder="מק״ט"
                                  className="w-24 rounded border border-slate-200 px-2 py-1 text-xs font-mono"
                                />
                                <input
                                  type="text"
                                  value={skuNameInput}
                                  onChange={(e) => setSkuNameInput(e.target.value)}
                                  placeholder="תיאור בקומקס"
                                  className="w-40 rounded border border-slate-200 px-2 py-1 text-xs"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy || !skuInput.trim()}
                                  onClick={() => void handleMatchSubmit(monitor, u.id)}
                                  className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                                >
                                  שמור שיוך
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Actions Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {monitor.status === 'pending_rami_approval' && (() => {
                        const gateMissing: string[] = [];
                        if (monitor.customerMatchStatus !== 'matched' || !String(monitor.customerNo || '').trim()) {
                          gateMissing.push('חסר שיוך לקוח ודאי ומספר לקוח');
                        }
                        if (monitor.verifiedItems.filter((v) => v.sku).length === 0) {
                          gateMissing.push('אין שורת מוצר מאומתת');
                        }
                        if (monitor.unrecognizedItems.length > 0) {
                          gateMissing.push('קיימים פריטים לא מזוהים');
                        }
                        if (!String(monitor.targetSite || '').trim()) {
                          gateMissing.push('כתובת אתר חסרה');
                        }
                        if (monitor.possibleDuplicateOf || monitor.possibleUpdateOf || monitor.splitSuspect) {
                          gateMissing.push('קיים חשד כפילות / פיצול פתוח');
                        }
                        if (monitor.duplicateSkuLines || monitor.suspiciousUnitLines) {
                          gateMissing.push('שורות מק״ט כפולות או יחידה חשודה');
                        }
                        if (monitor.intakeType === 'inquiry' || monitor.intakeType === 'internal_note' || monitor.isInternalRecord || monitor.isDepositOnly) {
                          gateMissing.push('פנייה / רשומה פנימית / פיקדון בלבד');
                        }
                        const blockedByGate = gateMissing.length > 0;
                        return (
                          <button
                            type="button"
                            disabled={isBusy || blockedByGate}
                            title={blockedByGate ? `חסום לקומקס: ${gateMissing.join(' · ')}` : 'עומד בשער קומקס'}
                            onClick={() => void onApproveOrderMonitor(monitor)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{blockedByGate ? `חסום לקומקס (${gateMissing[0]})` : 'אשר להזנה בקומקס'}</span>
                          </button>
                        );
                      })()}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleNotifyRamiClick(monitor)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Bell className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                        <span>שלח עדכון לראמי</span>
                      </button>

                      {canOpenChat && onOpenChatByPhoneKey && (
                        <button
                          type="button"
                          onClick={() => onOpenChatByPhoneKey(monitor.contactPhoneKey)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {matchedContact?.identity.displayName
                              ? `צ׳אט: ${matchedContact.identity.displayName}`
                              : 'פתח צ׳אט'}
                          </span>
                        </button>
                      )}
                    </div>

                    {monitor.status !== 'comax_recorded' ? (
                      <div className="flex items-center gap-1.5">
                        <div className="relative">
                          <Hash
                            className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400"
                            aria-hidden="true"
                          />
                          <input
                            type="text"
                            dir="ltr"
                            value={comaxInputs[monitor.id] || ''}
                            onChange={(e) =>
                              setComaxInputs((prev) => ({...prev, [monitor.id]: e.target.value}))
                            }
                            placeholder="מס׳ קומקס..."
                            className="w-28 min-h-9 rounded-lg border border-slate-200 bg-white pr-6 pl-2 text-xs font-mono tabular-nums focus:border-emerald-600 focus:outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={isBusy || !(comaxInputs[monitor.id] || '').trim()}
                          onClick={() => void handleRecordComax(monitor)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                        >
                          <span>תעד בקומקס</span>
                        </button>
                      </div>
                    ) : (
                      <div className="text-xs font-semibold text-emerald-700 tabular-nums">
                        תועד בקומקס #{monitor.comaxOrderNumber}
                        {monitor.comaxRecordedAtIL ? ` · ${monitor.comaxRecordedAtIL}` : ''}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
