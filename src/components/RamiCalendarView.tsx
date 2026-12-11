import {
  AlertCircle,
  Briefcase,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Clock,
  ExternalLink,
  Heart,
  MapPin,
  MessageSquare,
  Search,
  XCircle,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {
  RAMI_CALENDAR_EMAIL,
  buildGoogleCalendarTemplateUrl,
  formatDisplayPhone,
  normalizePhoneKey,
} from '../services/firestoreWorkspace';
import {
  CalendarEventDoc,
  CalendarEventStatus,
  ContextScope,
  UnifiedChatSummary,
} from '../types/noaWorkspace';

interface RamiCalendarViewProps {
  events: CalendarEventDoc[];
  chats: UnifiedChatSummary[];
  isLoading: boolean;
  syncWarning: string | null;
  onCreateEvent: (payload: {
    title: string;
    date: string;
    startTime: string;
    endTime: string;
    contactName: string;
    contactPhoneKey: string;
    conversationId?: string;
    location: string;
    notes: string;
    scope: ContextScope;
  }) => Promise<CalendarEventDoc | null>;
  onUpdateStatus: (eventId: string, status: CalendarEventStatus) => Promise<void>;
  onJumpToChat: (event: CalendarEventDoc) => void;
}

const STATUS_META: Record<CalendarEventStatus, {label: string; className: string}> = {
  scheduled: {label: 'מתוכנן', className: 'text-amber-700 font-medium'},
  confirmed: {label: 'מאושר', className: 'text-emerald-700 font-semibold'},
  completed: {label: 'בוצע', className: 'text-slate-500 font-medium'},
  cancelled: {label: 'בוטל', className: 'text-red-700 font-medium'},
};

function todayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatHebrewDateHeading(ymd: string): string {
  if (!ymd) return 'ללא תאריך';
  const parsed = new Date(`${ymd}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return ymd;
  const today = todayYmd();
  const prefix = ymd === today ? 'היום · ' : '';
  return (
    prefix +
    parsed.toLocaleDateString('he-IL', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
  );
}

export const RamiCalendarView: React.FC<RamiCalendarViewProps> = ({
  events,
  chats,
  isLoading,
  syncWarning,
  onCreateEvent,
  onUpdateStatus,
  onJumpToChat,
}) => {
  const [filterView, setFilterView] = useState<'upcoming' | 'all' | 'completed'>('upcoming');
  const [scopeFilter, setScopeFilter] = useState<'all' | ContextScope>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);

  const [selectedChatKey, setSelectedChatKey] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayYmd());
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('10:30');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [scope, setScope] = useState<ContextScope>('business');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const selectableChats = useMemo(
    () => chats.filter((c) => !c.isHarel && !c.isGroupBlocked),
    [chats],
  );

  const handleSelectExistingContact = (key: string) => {
    setSelectedChatKey(key);
    const found = selectableChats.find((c) => c.key === key);
    if (!found) return;
    setContactName(found.contactName);
    setContactPhone(found.phoneKey);
    setScope(found.scope);
    if (!title.trim()) {
      setTitle(`פגישה עם ${found.contactName}`);
    }
    if (!location.trim() && found.scope === 'business') {
      const branch = found.contactMemory?.business_context.preferredBranch || '';
      if (branch) setLocation(branch);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanPhoneKey = normalizePhoneKey(contactPhone);
    if (!title.trim()) {
      setFormError('יש להזין כותרת לפגישה.');
      return;
    }
    if (!cleanPhoneKey) {
      setFormError('יש לבחור איש קשר או להזין מספר טלפון תקין לקישור לשיחה.');
      return;
    }

    const linkedChat = selectableChats.find(
      (c) => c.key === selectedChatKey || c.phoneKey === cleanPhoneKey,
    );

    setSubmitting(true);
    try {
      const created = await onCreateEvent({
        title: title.trim(),
        date,
        startTime,
        endTime,
        contactName: contactName.trim() || linkedChat?.contactName || formatDisplayPhone(cleanPhoneKey),
        contactPhoneKey: cleanPhoneKey,
        conversationId: linkedChat?.conversationId || '',
        location: location.trim(),
        notes: notes.trim(),
        scope,
      });

      if (created) {
        setTitle('');
        setContactName('');
        setContactPhone('');
        setSelectedChatKey('');
        setLocation('');
        setNotes('');
        setComposerOpen(false);
        // Immediate direct jump to linked conversation in WhatsApp Web canvas
        onJumpToChat(created);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'שמירת הפגישה נכשלה');
    } finally {
      setSubmitting(false);
    }
  };

  const today = todayYmd();
  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (filterView === 'upcoming') {
        if (ev.status === 'cancelled' || ev.status === 'completed') return false;
        if (ev.date && ev.date < today) return false;
      } else if (filterView === 'completed') {
        if (ev.status !== 'completed') return false;
      }
      if (scopeFilter !== 'all' && ev.scope !== scopeFilter) return false;
      if (!q) return true;
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.contactName.toLowerCase().includes(q) ||
        ev.contactPhoneKey.toLowerCase().includes(q) ||
        ev.location.toLowerCase().includes(q)
      );
    });
  }, [events, filterView, scopeFilter, searchQuery, today]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, CalendarEventDoc[]>();
    for (const ev of filteredEvents) {
      const key = ev.date || 'ללא תאריך';
      const arr = map.get(key) || [];
      arr.push(ev);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [filteredEvents]);

  const upcomingCount = events.filter(
    (e) => (e.status === 'scheduled' || e.status === 'confirmed') && e.date >= today,
  ).length;
  const todayCount = events.filter(
    (e) => e.date === today && e.status !== 'cancelled',
  ).length;

  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Header Row */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h1 className="font-[family-name:var(--font-display)] text-xl font-bold tracking-tight text-slate-900">
              יומן ראמי — <span dir="ltr" className="font-mono text-lg font-semibold text-emerald-700">{RAMI_CALENDAR_EMAIL}</span>
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              פגישות ואירועים שנקבעו און-ליין. לחיצה על אירוע או קביעת פגישה פותחת מיד את שיחת הווטסאפ המקושרת בקנבס.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-slate-500 tabular-nums">
              <span>
                היום: <strong className="font-semibold text-slate-900">{todayCount}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                קרובות: <strong className="font-semibold text-emerald-700">{upcomingCount}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                סה״כ מתועדות: <strong className="font-semibold text-slate-900">{events.length}</strong>
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setComposerOpen((v) => !v)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
          >
            <CalendarPlus className="h-4 w-4" aria-hidden="true" />
            <span>{composerOpen ? 'סגור טופס פגישה' : 'קבע פגישה חדשה'}</span>
          </button>
        </div>

        {/* Non-crashing sync warning */}
        {syncWarning && (
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
          >
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
            <span>{syncWarning}</span>
          </div>
        )}

        {/* Inline New Meeting Form */}
        {composerOpen && (
          <form
            onSubmit={handleCreateSubmit}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold text-slate-900">
                קביעת פגישה חדשה וקפיצה ישירה לשיחה
              </h2>
              <span className="text-xs text-slate-500">
                יישמר בזמן אמת ביומן וידגיש את ההקשר בחלון השיחה
              </span>
            </div>

            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {formError}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="sm:col-span-2 lg:col-span-1">
                <label htmlFor="cal-existing-contact" className="mb-1 block text-xs font-medium text-slate-600">
                  בחר איש קשר קיים (או הזן ידנית)
                </label>
                <select
                  id="cal-existing-contact"
                  value={selectedChatKey}
                  onChange={(e) => handleSelectExistingContact(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                >
                  <option value="">— בחר מרשימת השיחות —</option>
                  {selectableChats.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.contactName} ({c.displayPhone}) · {c.scope === 'personal' ? 'אישי' : 'עסקי'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cal-contact-name" className="mb-1 block text-xs font-medium text-slate-600">
                  שם משתתף / לקוח
                </label>
                <input
                  id="cal-contact-name"
                  type="text"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="למשל: אבי כהן — פרויקט הרצליה"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="cal-contact-phone" className="mb-1 block text-xs font-medium text-slate-600">
                  טלפון ווטסאפ לקישור
                </label>
                <input
                  id="cal-contact-phone"
                  type="text"
                  dir="ltr"
                  required
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="050-1234567"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="cal-title" className="mb-1 block text-xs font-medium text-slate-600">
                  כותרת הפגישה
                </label>
                <input
                  id="cal-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="תאום אספקת בטון ומנוף / פגישת הצעת מחיר"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="cal-scope" className="mb-1 block text-xs font-medium text-slate-600">
                  סיווג הקשר (מבודד)
                </label>
                <select
                  id="cal-scope"
                  value={scope}
                  onChange={(e) => setScope(e.target.value as ContextScope)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                >
                  <option value="business">עסקי (ח. סבן)</option>
                  <option value="personal">אישי / משפחתי</option>
                </select>
              </div>

              <div>
                <label htmlFor="cal-date" className="mb-1 block text-xs font-medium text-slate-600">
                  תאריך
                </label>
                <input
                  id="cal-date"
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="cal-start" className="mb-1 block text-xs font-medium text-slate-600">
                    התחלה
                  </label>
                  <input
                    id="cal-start"
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="cal-end" className="mb-1 block text-xs font-medium text-slate-600">
                    סיום
                  </label>
                  <input
                    id="cal-end"
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="cal-location" className="mb-1 block text-xs font-medium text-slate-600">
                  מיקום / סניף / אונליין
                </label>
                <input
                  id="cal-location"
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="סניף התלמיד / אתר / Zoom"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="cal-notes" className="mb-1 block text-xs font-medium text-slate-600">
                הערות והקשר לפגישה
              </label>
              <textarea
                id="cal-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="סיכום קצר שיוצג מודגש בחלון השיחה..."
                className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="h-10 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                ביטול
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? 'שומר...' : 'שמור ופתח שיחה בקנבס'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-200/70 p-1">
              {(
                [
                  {id: 'upcoming', label: 'פגישות קרובות'},
                  {id: 'all', label: 'כל היומן'},
                  {id: 'completed', label: 'בוצעו'},
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterView(tab.id)}
                  className={`min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    filterView === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-lg bg-slate-200/70 p-1">
              {(
                [
                  {id: 'all', label: 'הכול'},
                  {id: 'business', label: 'עסקי'},
                  {id: 'personal', label: 'אישי'},
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setScopeFilter(s.id)}
                  className={`min-h-8 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    scopeFilter === s.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="חיפוש ביומן..."
              aria-label="חיפוש פגישות ביומן"
              className="h-9 w-full rounded-lg border border-slate-200 bg-white pr-9 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Agenda List */}
        {isLoading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3" aria-busy="true">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-14 rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : groupedByDate.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
            <Calendar className="mx-auto h-9 w-9 text-slate-300" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-slate-900">אין פגישות תואמות ביומן</p>
            <p className="mt-1 text-xs text-slate-500">
              לחץ על "קבע פגישה חדשה" כדי לתזמן פגישה און-ליין ולקפוץ מיד לשיחה של הלקוח בקנבס.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedByDate.map(([dateKey, dayEvents]) => (
              <section key={dateKey} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-5 py-2.5">
                  <h2 className="text-xs font-semibold text-slate-700">
                    {formatHebrewDateHeading(dateKey)}
                  </h2>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {dateKey} · {dayEvents.length} אירועים
                  </span>
                </div>

                <div className="divide-y divide-slate-100">
                  {dayEvents.map((ev) => {
                    const st = STATUS_META[ev.status];
                    const isPersonal = ev.scope === 'personal';

                    return (
                      <div
                        key={ev.id}
                        className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-slate-50/80 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <button
                          type="button"
                          onClick={() => onJumpToChat(ev)}
                          className="flex min-w-0 flex-1 items-start gap-4 text-right"
                        >
                          <div className="w-20 shrink-0 pt-0.5 font-mono text-xs tabular-nums">
                            <div className="font-semibold text-slate-900">{ev.startTime}</div>
                            <div className="text-slate-400">{ev.endTime}</div>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900">
                                {ev.title}
                              </span>
                              <span className="text-xs text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className={`text-xs ${st.className}`}>{st.label}</span>
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                              <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                                {isPersonal ? (
                                  <Heart className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                                ) : (
                                  <Briefcase className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                                )}
                                <span>{ev.contactName}</span>
                              </span>
                              <span dir="ltr" className="font-mono text-[11px] text-slate-500 tabular-nums">
                                {formatDisplayPhone(ev.contactPhoneKey)}
                              </span>
                              {ev.location && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1 text-slate-500">
                                    <MapPin className="h-3 w-3" aria-hidden="true" />
                                    <span>{ev.location}</span>
                                  </span>
                                </>
                              )}
                            </div>

                            {ev.notes && (
                              <p className="mt-1 text-xs text-slate-500 line-clamp-1">{ev.notes}</p>
                            )}
                          </div>
                        </button>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onJumpToChat(ev)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>פתח שיחה</span>
                          </button>

                          {ev.status === 'scheduled' && (
                            <button
                              type="button"
                              onClick={() => void onUpdateStatus(ev.id, 'confirmed')}
                              title="אשר פגישה"
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Clock className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                              <span>אשר</span>
                            </button>
                          )}

                          {ev.status !== 'completed' && ev.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() => void onUpdateStatus(ev.id, 'completed')}
                              title="סמן כבוצע"
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                              <span>בוצע</span>
                            </button>
                          )}

                          {ev.status !== 'cancelled' && ev.status !== 'completed' && (
                            <button
                              type="button"
                              onClick={() => void onUpdateStatus(ev.id, 'cancelled')}
                              title="בטל פגישה"
                              aria-label="בטל פגישה"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700"
                            >
                              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}

                          <a
                            href={buildGoogleCalendarTemplateUrl(ev)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="הוסף ל-Google Calendar של rami.msarwa1@gmail.com"
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Google</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </main>
  );
};
