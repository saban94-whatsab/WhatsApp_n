import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Hand,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  Truck,
  Type,
  UserCheck,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  BridgeLiveSnapshot,
  NoaInquiryDoc,
  OrderMonitorDoc,
  WhatsappContactMemory,
} from '../types/noaWorkspace';

export type NoaV3Section = 'pending' | 'today' | 'drivers' | 'learning';

interface NoaV3DashboardProps {
  bridgeSnapshot: BridgeLiveSnapshot;
  isRefreshingBridge: boolean;
  onRefreshBridge: () => void;
  inquiries: NoaInquiryDoc[];
  orderMonitors: OrderMonitorDoc[];
  contacts: WhatsappContactMemory[];
  onApproveMonitor: (monitor: OrderMonitorDoc) => Promise<void>;
  onMarkHandleMyself: (itemId: string, kind: 'monitor' | 'inquiry') => Promise<void>;
  onToggleMuteChat: (chatId: string, mute: boolean) => Promise<void>;
  onTeachIdentity: (phoneKey: string, role: 'customer' | 'family' | 'staff' | 'driver') => Promise<void>;
  onSaveDraftReply: (itemId: string, draftText: string) => Promise<void>;
  onOpenKnowledgeHub: () => void;
  onOpenLegacyStudio: () => void;
}

interface UnifiedCardItem {
  id: string;
  kind: 'monitor' | 'inquiry' | 'driver';
  phoneKey: string;
  chatId: string;
  who: string;
  what: string;
  missing: string;
  urgency: number; // higher = more urgent
  timestampMs: number;
  timeLabel: string;
  statusLabel: string;
  isDriver: boolean;
  isPendingRami: boolean;
  sourceMonitor?: OrderMonitorDoc;
  sourceInquiry?: NoaInquiryDoc;
  techDetails: Array<{ label: string; value: string }>;
}

const THEME_STORAGE_KEY = 'noa_v3_theme';
const LARGE_TEXT_STORAGE_KEY = 'noa_v3_large_text';

function formatShortHeTime(raw?: string): string {
  if (!raw) return '—';
  if (/^\d{1,2}:\d{2}$/.test(raw.trim())) return raw.trim();
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 16);
  try {
    return new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

function cleanSingleLine(val?: string, maxLen = 96): string {
  const s = String(val || '')
    .replace(/\b\S+@g\.us\b/gi, '')
    .replace(/\b\S+@lid\b/gi, '')
    .replace(/\blid_\d+\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1).trim()}…`;
}

export const NoaV3Dashboard: React.FC<NoaV3DashboardProps> = ({
  bridgeSnapshot,
  isRefreshingBridge,
  onRefreshBridge,
  inquiries,
  orderMonitors,
  contacts,
  onApproveMonitor,
  onMarkHandleMyself,
  onToggleMuteChat,
  onTeachIdentity,
  onSaveDraftReply,
  onOpenKnowledgeHub,
  onOpenLegacyStudio,
}) => {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light') return false;
      if (saved === 'dark') return true;
    } catch {
      // ignore storage errors
    }
    return true;
  });

  const [largeText, setLargeText] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LARGE_TEXT_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [activeSection, setActiveSection] = useState<NoaV3Section>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'urgency' | 'newest'>('urgency');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [draftReply, setDraftReply] = useState('');
  const [draftDirty, setDraftDirty] = useState(false);
  const [teachMenuItemId, setTeachMenuItemId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(LARGE_TEXT_STORAGE_KEY, largeText ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, [largeText]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const showToast = (msg: string) => setToast(msg);

  const cards = useMemo<UnifiedCardItem[]>(() => {
    const out: UnifiedCardItem[] = [];

    for (const m of orderMonitors) {
      const rawStatus = String(m.status || '');
      const intakeType = String(m.intakeType || 'order');
      const isDriver =
        intakeType === 'delivery_share' ||
        /עלי|חכמת|שאול/.test(String(m.contactName || m.senderName || ''));
      const isPending =
        !isDriver &&
        (rawStatus === 'pending_rami_approval' || m.intakeStatus === 'MANUAL_REVIEW');

      const itemsSummary =
        (m.verifiedItems || [])
          .map((it) => `${it.quantity ?? ''} ${it.productName || it.name || ''}`.trim())
          .filter(Boolean)
          .join(', ') ||
        (m.unrecognizedItems || [])
          .map((it) => `${it.requestedQty ?? ''} ${it.rawText || ''}`.trim())
          .filter(Boolean)
          .join(', ') ||
        m.rawRequestText ||
        'ללא פירוט פריטים';

      const missingParts: string[] = [];
      if (m.customerMatchStatus !== 'matched') missingParts.push('אין מספר לקוח מאומת');
      if (!m.targetSite) missingParts.push('חסרה כתובת');
      if ((m.unrecognizedItems || []).length > 0) {
        missingParts.push(`${m.unrecognizedItems.length} פריטים לא מזוהים`);
      }

      const tsMs = m.updatedAtMs || m.createdAtMs || 0;
      out.push({
        id: `mon:${m.id}`,
        kind: isDriver ? 'driver' : 'monitor',
        phoneKey: String(m.contactPhoneKey || ''),
        chatId: String(m.sourceGroupId || m.contactPhoneKey || ''),
        who: cleanSingleLine(m.contactName || m.senderName || 'שולח לא מזוהה', 48),
        what: cleanSingleLine(itemsSummary, 96),
        missing: isDriver
          ? 'אירוע נהג / תנועה בלבד — לא הזמנה'
          : missingParts.length > 0
            ? cleanSingleLine(missingParts.join(' · '), 84)
            : 'מוכן לאישור קליטה',
        urgency: isPending ? (missingParts.length > 0 ? 90 : 75) : isDriver ? 40 : 50,
        timestampMs: tsMs,
        timeLabel: m.localTimeIL ? cleanSingleLine(m.localTimeIL, 16) : tsMs ? formatShortHeTime(new Date(tsMs).toISOString()) : '—',
        statusLabel: isDriver ? 'אירוע נהג' : isPending ? 'ממתין לראמי' : 'רשום היום',
        isDriver,
        isPendingRami: isPending,
        sourceMonitor: m,
        techDetails: [
          { label: 'מזהה רשומה', value: String(m.id || '') },
          { label: 'סטטוס שרת', value: rawStatus || '—' },
          { label: 'מס׳ לקוח קומקס', value: m.customerNo || 'לא מאומת' },
          { label: 'ערוץ', value: m.sourceGroupName || (m.sourceGroupId ? 'קבוצת הזמנות' : 'שיחה פרטית') },
        ],
      });
    }

    for (const inq of inquiries) {
      if (inq.status === 'done' || inq.status === 'muted') continue;
      const isDriver = /עלי|חכמת|שאול/.test(String(inq.contactName || ''));
      const who = cleanSingleLine(inq.contactName || 'פונה חדש', 48);
      const what = cleanSingleLine(inq.summary || 'פנייה לבדיקת ראמי', 96);
      const missing = isDriver
        ? 'אירוע נהג בלבד'
        : inq.status === 'handed_off'
          ? 'הועבר להחלטת ראמי'
          : 'דורש בדיקה ואישור ראמי';
      const tsMs = inq.updatedAtMs || inq.createdAtMs || 0;

      out.push({
        id: `inq:${inq.id}`,
        kind: isDriver ? 'driver' : 'inquiry',
        phoneKey: String(inq.contactPhoneKey || ''),
        chatId: String(inq.contactPhoneKey || ''),
        who,
        what,
        missing,
        urgency: isDriver ? 35 : 95,
        timestampMs: tsMs,
        timeLabel: inq.dueTime ? cleanSingleLine(inq.dueTime, 16) : tsMs ? formatShortHeTime(new Date(tsMs).toISOString()) : '—',
        statusLabel: isDriver ? 'אירוע נהג' : 'ממתין לראמי',
        isDriver,
        isPendingRami: !isDriver,
        sourceInquiry: inq,
        techDetails: [
          { label: 'מזהה פנייה', value: String(inq.id || '') },
          { label: 'קטגוריה', value: String(inq.category || '—') },
          { label: 'היקף', value: String(inq.scope || '—') },
          { label: 'סטטוס', value: String(inq.status || 'open') },
        ],
      });
    }

    return out;
  }, [orderMonitors, inquiries]);

  const mutedEntries = useMemo(() => {
    const map = bridgeSnapshot.chatMutes || {};
    return Object.entries(map)
      .filter(([, muted]) => Boolean(muted))
      .map(([chatId]) => {
        const contact = contacts.find((c) => c.phoneKey === chatId);
        return {
          chatId,
          label: contact?.identity?.displayName || chatId,
        };
      });
  }, [bridgeSnapshot.chatMutes, contacts]);

  const learnedContacts = useMemo(() => {
    return contacts
      .filter((c) => {
        const id = c.identity as unknown as Record<string, unknown>;
        return Boolean(id?.ownerDictationStatus || id?.ownerDictationText);
      })
      .slice(0, 40);
  }, [contacts]);

  const counts = useMemo(() => {
    const pending = cards.filter((c) => c.isPendingRami).length;
    const today = cards.filter((c) => !c.isDriver).length;
    const drivers = cards.filter((c) => c.isDriver).length;
    const learning = mutedEntries.length + learnedContacts.length;
    return { pending, today, drivers, learning };
  }, [cards, mutedEntries.length, learnedContacts.length]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = cards.filter((c) => {
      if (activeSection === 'pending') return c.isPendingRami;
      if (activeSection === 'drivers') return c.isDriver;
      if (activeSection === 'today') return !c.isDriver;
      return false;
    });
    if (q) {
      list = list.filter(
        (c) =>
          c.who.toLowerCase().includes(q) ||
          c.what.toLowerCase().includes(q) ||
          c.missing.toLowerCase().includes(q),
      );
    }
    list.sort((a, b) =>
      sortBy === 'urgency'
        ? b.urgency - a.urgency || b.timestampMs - a.timestampMs
        : b.timestampMs - a.timestampMs,
    );
    return list;
  }, [cards, activeSection, searchQuery, sortBy]);

  const handleOpenEdit = (card: UnifiedCardItem) => {
    if (editingItemId === card.id) {
      if (draftDirty) {
        setConfirmAction({
          title: 'יש שינויים שלא נשמרו',
          description: 'לסגור את עריכת הנוסח בלי לשמור?',
          confirmLabel: 'סגור בלי לשמור',
          onConfirm: async () => {
            setEditingItemId(null);
            setDraftReply('');
            setDraftDirty(false);
          },
        });
        return;
      }
      setEditingItemId(null);
      return;
    }
    setEditingItemId(card.id);
    setDraftReply(`היי ${card.who.split(' ')[0] || ''}, קיבלתי את הפנייה שלך והיא בטיפול ראמי.`);
    setDraftDirty(false);
  };

  const handleSaveDraft = async (card: UnifiedCardItem) => {
    if (!draftReply.trim()) return;
    setBusyId(card.id);
    try {
      await onSaveDraftReply(card.id, draftReply.trim());
      setDraftDirty(false);
      setEditingItemId(null);
      showToast('הנוסח נשמר כטיוטה לאישור');
    } catch {
      showToast('שמירת הטיוטה נכשלה — נסה שוב');
    } finally {
      setBusyId(null);
    }
  };

  const lastCheckedLabel = bridgeSnapshot.checkedAt
    ? formatShortHeTime(bridgeSnapshot.checkedAt)
    : 'טרם נבדק';
  const waConnected = bridgeSnapshot.reachable && bridgeSnapshot.isNoaReady;

  const baseTextClass = largeText ? 'text-base sm:text-lg' : 'text-sm sm:text-[15px]';
  const titleClass = largeText ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl';

  return (
    <div
      dir="rtl"
      className="min-h-dvh w-full overflow-x-hidden bg-[#F4F6F9] text-[#0D1B30] transition-colors dark:bg-[#071120] dark:text-[#F1F5F9]"
    >
      {/* Top Status & Controls Bar (single-row desktop, clean wrap mobile, zero tokens) */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-[#1E3354] dark:bg-[#0B172A]/95">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <h1 className={`${titleClass} font-bold tracking-tight whitespace-nowrap text-[#0D1B30] dark:text-[#F5D77F]`}>
              נועה · מרכז בקרה
            </h1>
            <span className="hidden text-xs font-medium text-slate-500 sm:inline dark:text-slate-400">
              ח. סבן חומרי בניין
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setLargeText((v) => !v)}
              aria-label="הגדלת טקסט"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-[#28426B] dark:bg-[#11223D] dark:text-slate-100 dark:hover:bg-[#172E52]"
            >
              <Type className="h-4 w-4" aria-hidden="true" />
              <span className="whitespace-nowrap">{largeText ? 'טקסט רגיל' : 'טקסט גדול'}</span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              aria-label="מעבר מצב תצוגה בהיר או כהה"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 dark:border-[#28426B] dark:bg-[#11223D] dark:text-[#F5D77F] dark:hover:bg-[#172E52]"
            >
              {darkMode ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
              <span className="whitespace-nowrap">{darkMode ? 'בהיר' : 'כהה'}</span>
            </button>

            <button
              type="button"
              onClick={onRefreshBridge}
              disabled={isRefreshingBridge}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#0D1B30] px-3.5 text-sm font-semibold text-white transition-colors hover:bg-[#162C4E] disabled:opacity-60 dark:bg-[#D4AF37] dark:text-[#071120] dark:hover:bg-[#E2C258]"
            >
              <RefreshCw className={`h-4 w-4 ${isRefreshingBridge ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span className="whitespace-nowrap">רענון</span>
            </button>
          </div>
        </div>

        {/* Live Connection Strip — truthful health never claims "הכול טופל" */}
        <div className="border-t border-slate-100 bg-slate-50/90 dark:border-[#182B47] dark:bg-[#081324]">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs sm:text-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {waConnected ? (
                  <Wifi className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <WifiOff className="h-4 w-4 text-red-600 dark:text-red-400" aria-hidden="true" />
                )}
                <span>{waConnected ? 'WhatsApp מחובר' : 'WhatsApp מנותק'}</span>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck
                  className={`h-4 w-4 ${bridgeSnapshot.reachable ? 'text-[#9E7B1C] dark:text-[#D4AF37]' : 'text-amber-600 dark:text-amber-400'}`}
                  aria-hidden="true"
                />
                <span>{bridgeSnapshot.reachable ? 'גשר מקומי זמין' : 'גשר מקומי לא זמין'}</span>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
              <span className="inline-flex items-center gap-1 tabular-nums text-slate-600 dark:text-slate-300">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>בדיקה אחרונה: {lastCheckedLabel}</span>
              </span>
            </div>

            <div className="flex items-center gap-3 text-xs font-medium">
              <button
                type="button"
                onClick={onOpenKnowledgeHub}
                className="underline-offset-4 hover:underline text-[#0D1B30] dark:text-[#F5D77F]"
              >
                מרכז ידע מלא
              </button>
              <button
                type="button"
                onClick={onOpenLegacyStudio}
                className="underline-offset-4 hover:underline text-slate-600 dark:text-slate-300"
              >
                ממשק מתקדם קודם
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 pb-20">
        {/* Honest Pending Summary (health ok !== everything handled) */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-[#1E3354] dark:bg-[#0D1B30]">
          <p className={`${baseTextClass} font-medium`}>
            {counts.pending > 0 ? (
              <>
                <span className="tabular-nums font-bold text-[#9E7B1C] dark:text-[#F5D77F]">{counts.pending}</span>{' '}
                פריטים ממתינים לאישור ראמי
              </>
            ) : (
              'אין כרגע פריטים פתוחים לאישור בתצוגה זו'
            )}
          </p>
          {draftDirty && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              יש שינויים שלא נשמרו
            </span>
          )}
        </div>

        {/* 4 Unified Home Areas */}
        <nav
          aria-label="אזורי מרכז הבקרה"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {(
            [
              { id: 'pending', label: 'ממתין לאישור ראמי', count: counts.pending },
              { id: 'today', label: 'פניות והזמנות היום', count: counts.today },
              { id: 'drivers', label: 'נהגים ומנוף', count: counts.drivers },
              { id: 'learning', label: 'למידה והשתקות', count: counts.learning },
            ] as Array<{ id: NoaV3Section; label: string; count: number }>
          ).map((sec) => {
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSection(sec.id)}
                className={`flex min-h-14 flex-col items-start justify-center rounded-xl border px-3.5 py-2.5 text-right transition-colors ${
                  active
                    ? 'border-[#0D1B30] bg-[#0D1B30] text-white dark:border-[#D4AF37] dark:bg-[#14294A] dark:text-[#F5D77F]'
                    : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 dark:border-[#1E3354] dark:bg-[#0D1B30] dark:text-slate-200 dark:hover:bg-[#122542]'
                }`}
              >
                <span className="text-xs opacity-80 sm:text-sm">{sec.label}</span>
                <span className="tabular-nums text-xl font-bold leading-tight">{sec.count}</span>
              </button>
            );
          })}
        </nav>

        {/* Search + Sort Toolbar (for queue sections) */}
        {activeSection !== 'learning' && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="חיפוש לפי שם, פריט או מה חסר..."
                className="min-h-11 w-full rounded-xl border border-slate-300 bg-white pr-10 pl-10 text-base text-slate-900 placeholder:text-slate-400 focus:border-[#0D1B30] focus:outline-none dark:border-[#243D63] dark:bg-[#0D1B30] dark:text-white dark:focus:border-[#D4AF37]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="ניקוי חיפוש"
                  className="absolute left-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#173054]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSortBy((s) => (s === 'urgency' ? 'newest' : 'urgency'))}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 dark:border-[#243D63] dark:bg-[#0D1B30] dark:text-slate-100 dark:hover:bg-[#122542]"
            >
              <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
              <span className="whitespace-nowrap">מיון: {sortBy === 'urgency' ? 'דחיפות' : 'הכי חדש'}</span>
            </button>
          </div>
        )}

        {/* Section Content */}
        {activeSection === 'learning' ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3354] dark:bg-[#0D1B30]">
              <h2 className="mb-3 text-lg font-bold">השתקות פעילות ({mutedEntries.length})</h2>
              {mutedEntries.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">אין כרגע אנשי קשר או קבוצות מושתקים.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-[#1A2F4F]">
                  {mutedEntries.map((m) => (
                    <li key={m.chatId} className="flex items-center justify-between gap-3 py-3">
                      <span className={`${baseTextClass} truncate font-medium`}>{m.label}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmAction({
                            title: 'ביטול השתקה',
                            description: `לבטל את ההשתקה עבור ${m.label}?`,
                            confirmLabel: 'בטל השתקה',
                            onConfirm: async () => {
                              await onToggleMuteChat(m.chatId, false);
                              showToast(`בוטלה השתקה עבור ${m.label}`);
                            },
                          });
                        }}
                        className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-slate-300 px-3 text-sm font-medium hover:bg-slate-100 dark:border-[#2C4773] dark:hover:bg-[#173054]"
                      >
                        בטל השתקה
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E3354] dark:bg-[#0D1B30]">
              <h2 className="mb-3 text-lg font-bold">לוג זהויות והכתבות מראמי ({learnedContacts.length})</h2>
              {learnedContacts.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  שלח לנועה בוואטסאפ &quot;השתקי [שם]&quot;, &quot;זה לקוח [שם]&quot; או &quot;תעני ככה: ...&quot; והרישום יופיע כאן.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-[#1A2F4F]">
                  {learnedContacts.map((c) => {
                    const idRec = c.identity as unknown as Record<string, unknown>;
                    return (
                      <li key={c.phoneKey} className="space-y-1 py-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`${baseTextClass} font-semibold`}>
                            {c.identity?.displayName || c.phoneKey}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {String(idRec?.ownerDictationStatus || c.identity?.role || '—')}
                          </span>
                        </div>
                        {Boolean(idRec?.ownerDictationText) && (
                          <p className="text-xs text-slate-600 dark:text-slate-300">
                            {cleanSingleLine(String(idRec.ownerDictationText), 100)}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        ) : filteredCards.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-[#243D63] dark:bg-[#0D1B30]">
            <p className={`${baseTextClass} font-medium text-slate-600 dark:text-slate-300`}>
              {activeSection === 'drivers'
                ? 'אין אירועי נהגים או מנוף בתצוגה כרגע.'
                : 'אין כרגע פניות תואמות לסינון שנבחר.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredCards.map((card) => {
              const isExpanded = Boolean(expandedIds[card.id]);
              const isEditing = editingItemId === card.id;
              const isBusy = busyId === card.id;

              return (
                <article
                  key={card.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 transition-colors dark:border-[#1E3354] dark:bg-[#0D1B30]"
                >
                  {/* Strictly 3 concise lines: Who, What, What's Missing */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className={`${baseTextClass} truncate font-bold text-[#0D1B30] dark:text-white`}>
                        {card.isDriver && <Truck className="ml-1.5 inline h-4 w-4 text-[#9E7B1C] dark:text-[#D4AF37]" aria-hidden="true" />}
                        {card.who}
                      </p>
                      <span className="shrink-0 tabular-nums text-xs text-slate-500 dark:text-slate-400">
                        {card.statusLabel} · {card.timeLabel}
                      </span>
                    </div>

                    <p className={`${baseTextClass} truncate text-slate-700 dark:text-slate-200`}>
                      {card.what}
                    </p>

                    <p className="truncate text-xs font-medium text-amber-800 sm:text-sm dark:text-[#F5D77F]">
                      {card.missing}
                    </p>
                  </div>

                  {/* WhatsApp-style large accessible action buttons */}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {card.sourceMonitor && !card.isDriver && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(card.id);
                          try {
                            await onApproveMonitor(card.sourceMonitor!);
                            showToast(`אושרה קליטה עבור ${card.who}`);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                        <span>אשר</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleOpenEdit(card)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 text-sm font-medium text-slate-900 hover:bg-slate-100 dark:border-[#2C4773] dark:bg-[#132645] dark:text-slate-100 dark:hover:bg-[#193259]"
                    >
                      <Edit3 className="h-4 w-4" aria-hidden="true" />
                      <span>ערוך נוסח</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setConfirmAction({
                          title: 'אטפל בעצמי',
                          description: `לעצור טיוטות ותזכורות עבור ${card.who}?`,
                          confirmLabel: 'עצור טיפול אוטומטי',
                          onConfirm: async () => {
                            await onMarkHandleMyself(
                              card.sourceMonitor?.id || card.sourceInquiry?.id || card.id,
                              card.sourceMonitor ? 'monitor' : 'inquiry',
                            );
                            showToast(`עצרתי טיפול אוטומטי עבור ${card.who}`);
                          },
                        });
                      }}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 text-sm font-medium text-slate-900 hover:bg-slate-100 dark:border-[#2C4773] dark:bg-[#132645] dark:text-slate-100 dark:hover:bg-[#193259]"
                    >
                      <Hand className="h-4 w-4" aria-hidden="true" />
                      <span>אטפל בעצמי</span>
                    </button>

                    {card.chatId && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmAction({
                            title: 'השתקת מענה',
                            description: `להשתיק מענה אוטומטי עבור ${card.who}?`,
                            confirmLabel: 'השתק',
                            onConfirm: async () => {
                              await onToggleMuteChat(card.chatId, true);
                              showToast(`הושתק מענה עבור ${card.who}`);
                            },
                          });
                        }}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 text-sm font-medium text-slate-900 hover:bg-slate-100 dark:border-[#2C4773] dark:bg-[#132645] dark:text-slate-100 dark:hover:bg-[#193259]"
                      >
                        <VolumeX className="h-4 w-4" aria-hidden="true" />
                        <span>השתק</span>
                      </button>
                    )}

                    {card.phoneKey && (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setTeachMenuItemId((cur) => (cur === card.id ? null : card.id))}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[#9E7B1C]/40 bg-[#FBF7EB] px-3.5 text-sm font-medium text-[#6B5310] hover:bg-[#F3E9CB] dark:border-[#D4AF37]/40 dark:bg-[#1C2A3E] dark:text-[#F5D77F] dark:hover:bg-[#233652]"
                        >
                          <UserCheck className="h-4 w-4" aria-hidden="true" />
                          <span>למד זהות</span>
                        </button>
                        {teachMenuItemId === card.id && (
                          <div className="absolute right-0 top-12 z-10 flex min-w-44 flex-col rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-[#2C4773] dark:bg-[#0F2038]">
                            {(
                              [
                                { role: 'customer', label: 'זה לקוח' },
                                { role: 'staff', label: 'זה צוות' },
                                { role: 'driver', label: 'זה נהג' },
                                { role: 'family', label: 'זו משפחה' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.role}
                                type="button"
                                onClick={async () => {
                                  setTeachMenuItemId(null);
                                  await onTeachIdentity(card.phoneKey, opt.role);
                                  showToast(`נשמרה זהות "${opt.label}" עבור ${card.who}`);
                                }}
                                className="min-h-10 rounded-lg px-3 text-right text-sm font-medium hover:bg-slate-100 dark:hover:bg-[#193259]"
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedIds((prev) => ({ ...prev, [card.id]: !prev[card.id] }))}
                      className="mr-auto inline-flex min-h-11 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                    >
                      <span>פרטים נוספים</span>
                      {isExpanded ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </div>

                  {/* Draft Reply Editor */}
                  {isEditing && (
                    <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 dark:border-[#1B3152]">
                      <textarea
                        rows={3}
                        value={draftReply}
                        onChange={(e) => {
                          setDraftReply(e.target.value);
                          setDraftDirty(true);
                        }}
                        className="w-full rounded-xl border border-slate-300 bg-white p-3 text-base text-slate-900 focus:border-[#0D1B30] focus:outline-none dark:border-[#2C4773] dark:bg-[#081324] dark:text-white dark:focus:border-[#D4AF37]"
                        placeholder="נסח מענה קצר וברור..."
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSaveDraft(card)}
                          className="min-h-11 rounded-lg bg-[#0D1B30] px-4 text-sm font-semibold text-white hover:bg-[#183155] dark:bg-[#D4AF37] dark:text-[#071120]"
                        >
                          שמור טיוטה לאישור
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(card)}
                          className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-medium dark:border-[#2C4773]"
                        >
                          סגור
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Technical metadata hidden behind expandable section */}
                  {isExpanded && (
                    <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-slate-100 pt-3 text-xs sm:grid-cols-2 dark:border-[#1B3152]">
                      {card.techDetails.map((d) => (
                        <div key={d.label} className="flex items-center justify-between gap-2">
                          <dt className="text-slate-500 dark:text-slate-400">{d.label}:</dt>
                          <dd className="tabular-nums font-mono text-slate-700 dark:text-slate-200">{d.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Irreversible Action Confirmation Modal */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-[#243D63] dark:bg-[#0D1B30]">
            <h3 className="text-lg font-bold">{confirmAction.title}</h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">{confirmAction.description}</p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-medium dark:border-[#2C4773]"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={async () => {
                  const fn = confirmAction.onConfirm;
                  setConfirmAction(null);
                  await fn();
                }}
                className="min-h-11 rounded-lg bg-[#0D1B30] px-4 text-sm font-semibold text-white dark:bg-[#D4AF37] dark:text-[#071120]"
              >
                {confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle Toast Notification */}
      {toast && (
        <div className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-sm rounded-xl bg-[#0D1B30] px-4 py-3 text-center text-sm font-medium text-white shadow-lg dark:bg-[#D4AF37] dark:text-[#071120]">
          {toast}
        </div>
      )}
    </div>
  );
};
