import {
  BellOff,
  Briefcase,
  CalendarPlus,
  CheckCircle2,
  Clock,
  ExternalLink,
  Heart,
  Info,
  MapPin,
  MessageSquarePlus,
  Save,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {RAMI_CALENDAR_EMAIL} from '../services/firestoreWorkspace';
import {
  CalendarEventDoc,
  UnifiedChatSummary,
  WhatsappContactMemory,
} from '../types/noaWorkspace';
import {CloudApiHealth, DeliveryLogEntry} from '../types/whatsapp';
import {ContactAvatar} from './ContactAvatar';

interface ContactDetailsPanelProps {
  chat: UnifiedChatSummary | null;
  logs: DeliveryLogEntry[];
  notes: string;
  health: CloudApiHealth;
  linkedEvents: CalendarEventDoc[];
  onUpdateNotes: (notes: string) => void;
  onSaveMemory: (patch: {
    businessPatch?: Partial<WhatsappContactMemory['business_context']>;
    personalPatch?: Partial<WhatsappContactMemory['personal_context']>;
  }) => Promise<void>;
  onToggleMute: () => Promise<void>;
  onHandoffToRami: () => Promise<void>;
  onMarkHandled: () => Promise<void>;
  onQuickScheduleMeeting: (payload: {
    title: string;
    date: string;
    startTime: string;
    endTime: string;
    location: string;
    notes: string;
  }) => Promise<void>;
  onSelectEvent: (ev: CalendarEventDoc) => void;
  onSimulateInbound?: (text: string) => Promise<void>;
  onOpenRamiRoom?: (phoneKey: string) => void;
  onEditingStateChange?: (isEditing: boolean) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function todayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const ContactDetailsPanel: React.FC<ContactDetailsPanelProps> = ({
  chat,
  logs,
  notes,
  health,
  linkedEvents,
  onUpdateNotes,
  onSaveMemory,
  onToggleMute,
  onHandoffToRami,
  onMarkHandled,
  onQuickScheduleMeeting,
  onSelectEvent,
  onSimulateInbound,
  onOpenRamiRoom,
  onEditingStateChange,
  mobileOpen,
  onCloseMobile,
}) => {
  const [draftNotes, setDraftNotes] = useState(notes || '');
  const [simText, setSimText] = useState('');
  const [simulating, setSimulating] = useState(false);

  // Strict isolated memory editor state
  const [companyName, setCompanyName] = useState('');
  const [customerNo, setCustomerNo] = useState('');
  const [preferredBranch, setPreferredBranch] = useState('');
  const [defaultUnloading, setDefaultUnloading] = useState('');
  const [openOrdersSummary, setOpenOrdersSummary] = useState('');
  const [relationshipNotes, setRelationshipNotes] = useState('');
  const [preferences, setPreferences] = useState('');
  const [toneRules, setToneRules] = useState('');
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [savingMemory, setSavingMemory] = useState(false);
  const [memorySavedNotice, setMemorySavedNotice] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  // Inline quick calendar meeting creator
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [meetingTitle, setMeetingTitle] = useState('');
  const [meetingDate, setMeetingDate] = useState(todayYmd());
  const [meetingStart, setMeetingStart] = useState('10:00');
  const [meetingEnd, setMeetingEnd] = useState('10:30');
  const [meetingLocation, setMeetingLocation] = useState('');
  const [meetingNotes, setMeetingNotes] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastChatKeyRef = useRef<string | undefined>(undefined);
  const memoryDirtyRef = useRef(false);
  memoryDirtyRef.current = memoryDirty;
  const scheduleOpenRef = useRef(false);
  scheduleOpenRef.current = scheduleOpen;

  useEffect(() => {
    onEditingStateChange?.(memoryDirty || scheduleOpen || savingMemory || scheduling);
    return () => {
      onEditingStateChange?.(false);
    };
  }, [memoryDirty, scheduleOpen, savingMemory, scheduling, onEditingStateChange]);

  useEffect(() => {
    setDraftNotes(notes || '');
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [chat?.key, notes]);

  useEffect(() => {
    const chatChanged = lastChatKeyRef.current !== chat?.key;
    // Never overwrite user's active typing or close meeting drawer on background polling ticks!
    if (!chatChanged && (memoryDirtyRef.current || scheduleOpenRef.current)) {
      return;
    }
    lastChatKeyRef.current = chat?.key;
    const mem = chat?.contactMemory;
    setCompanyName(mem?.business_context.companyName || '');
    setCustomerNo(mem?.business_context.customerNo || '');
    setPreferredBranch(mem?.business_context.preferredBranch || '');
    setDefaultUnloading(mem?.business_context.defaultUnloading || '');
    setOpenOrdersSummary(mem?.business_context.openOrdersSummary || '');
    setRelationshipNotes(mem?.personal_context.relationshipNotes || '');
    setPreferences(mem?.personal_context.preferences || '');
    setToneRules(mem?.personal_context.toneRules || '');
    setMemoryDirty(false);
    setMemorySavedNotice(false);
    setMemoryError(null);
    if (chatChanged) {
      setScheduleOpen(false);
      setScheduleError(null);
      setMeetingTitle(chat ? `פגישה עם ${chat.contactName}` : '');
      setMeetingLocation(mem?.business_context.preferredBranch || '');
      setMeetingNotes('');
    }
  }, [chat?.key, chat?.contactMemory, chat?.contactName]);

  if (!chat) {
    return null;
  }

  const isPersonal = chat.scope === 'personal';
  const safetyLocked = chat.isHarel || chat.isGroupBlocked;
  const sharedLoc = !isPersonal ? chat.contactMemory?.conversation_state.sharedLocation : null;
  const sites = !isPersonal ? chat.contactMemory?.business_context.sites || [] : [];

  const handleNotesChange = (value: string) => {
    setDraftNotes(value);
    if (!chat.conversationId) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      onUpdateNotes(value);
    }, 1000);
  };

  const handleNotesBlur = () => {
    if (!chat.conversationId) return;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (draftNotes !== notes) {
      onUpdateNotes(draftNotes);
    }
  };

  const handleSaveMemorySubmit = async (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (savingMemory) return;
    setSavingMemory(true);
    setMemorySavedNotice(false);
    setMemoryError(null);
    try {
      if (isPersonal) {
        await onSaveMemory({
          personalPatch: {
            relationshipNotes,
            preferences,
            toneRules,
          },
        });
      } else {
        await onSaveMemory({
          businessPatch: {
            companyName,
            customerNo,
            preferredBranch,
            defaultUnloading,
            openOrdersSummary,
          },
        });
      }
      setMemoryDirty(false);
      setMemorySavedNotice(true);
      setTimeout(() => setMemorySavedNotice(false), 2500);
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : 'שמירת הזיכרון נכשלה זמנית.');
    } finally {
      setSavingMemory(false);
    }
  };

  const handleQuickMeetingSubmit = async (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!meetingTitle.trim() || scheduling) return;
    setScheduling(true);
    setScheduleError(null);
    try {
      await onQuickScheduleMeeting({
        title: meetingTitle.trim(),
        date: meetingDate,
        startTime: meetingStart,
        endTime: meetingEnd,
        location: meetingLocation.trim(),
        notes: meetingNotes.trim(),
      });
      setScheduleOpen(false);
      setMeetingNotes('');
    } catch (err) {
      setScheduleError(err instanceof Error ? err.message : 'שמירת הפגישה ביומן נכשלה.');
    } finally {
      setScheduling(false);
    }
  };

  const handleSimulateSubmit = async (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!onSimulateInbound) return;
    const text = simText.trim();
    if (!text || simulating) return;
    setSimulating(true);
    try {
      await onSimulateInbound(text);
      setSimText('');
    } catch {
      // Errors are surfaced cleanly by the parent handler without crashing React
    } finally {
      setSimulating(false);
    }
  };

  const panelContent = (
    <div className="flex h-full flex-col divide-y divide-slate-200 overflow-y-auto bg-white">
      <div className="flex items-center justify-between gap-2 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <ContactAvatar
            name={chat.contactName}
            avatarUrl={chat.avatarUrl}
            sizeClass="h-10 w-10 text-xs"
          />
          <div className="min-w-0">
            <h2 className="truncate font-[family-name:var(--font-display)] text-sm font-semibold text-slate-900">
              {chat.contactName}
            </h2>
            <p className="text-[11px] text-slate-500">
              {isPersonal ? 'הקשר אישי/משפחתי מבודד' : 'הקשר עסקי — ח. סבן חומרי בניין'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="סגירת פאנל פרטים"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 xl:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Quick Operational Actions */}
      <div className="space-y-2.5 p-4">
        <h3 className="text-xs font-semibold text-slate-500">פעולות מהירות לשיחה</h3>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={safetyLocked}
            onClick={() => void onToggleMute()}
            className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:opacity-45 ${
              chat.isMuted
                ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <BellOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{chat.isMuted ? 'בטל השתקה' : 'השתקה זמנית'}</span>
          </button>

          <button
            type="button"
            disabled={safetyLocked}
            onClick={() => void onHandoffToRami()}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            <UserCheck className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            <span>העברה לראמי</span>
          </button>

          <button
            type="button"
            disabled={safetyLocked}
            onClick={() => void onMarkHandled()}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
            <span>סימון טופל</span>
          </button>

          <button
            type="button"
            disabled={safetyLocked}
            onClick={() => setScheduleOpen((v) => !v)}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100/70 disabled:opacity-45"
          >
            <CalendarPlus className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>פגישה ביומן</span>
          </button>
        </div>

        {/* Inline Quick Calendar Meeting Creator */}
        {scheduleOpen && (
          <div className="mt-2 space-y-2.5 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-emerald-950">קביעת פגישה ליומן ראמי</span>
              <span dir="ltr" className="font-mono text-[10px] text-emerald-800">
                {RAMI_CALENDAR_EMAIL}
              </span>
            </div>
            <input
              type="text"
              value={meetingTitle}
              onChange={(e) => setMeetingTitle(e.target.value)}
              placeholder="כותרת הפגישה..."
              className="h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="date"
                value={meetingDate}
                onChange={(e) => setMeetingDate(e.target.value)}
                className="h-9 rounded-md border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-900 tabular-nums"
              />
              <input
                type="time"
                value={meetingStart}
                onChange={(e) => setMeetingStart(e.target.value)}
                className="h-9 rounded-md border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-900 tabular-nums"
              />
              <input
                type="time"
                value={meetingEnd}
                onChange={(e) => setMeetingEnd(e.target.value)}
                className="h-9 rounded-md border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-900 tabular-nums"
              />
            </div>
            <input
              type="text"
              value={meetingLocation}
              onChange={(e) => setMeetingLocation(e.target.value)}
              placeholder="מיקום / סניף / שיחת וידאו"
              className="h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
            />
            {scheduleError && <p className="text-[11px] text-rose-600">{scheduleError}</p>}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setScheduleOpen(false);
                }}
                className="rounded-md px-2.5 py-1.5 text-xs text-slate-600 hover:bg-white"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={(e) => void handleQuickMeetingSubmit(e)}
                disabled={scheduling || !meetingTitle.trim()}
                className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {scheduling ? 'שומר...' : 'שמור והדגש בשיחה'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Strictly Isolated Contact Memory Card */}
      <div
        onInput={() => setMemoryDirty(true)}
        className="space-y-3 p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {isPersonal ? (
              <Heart className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
            ) : (
              <Briefcase className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            )}
            <h3 className="text-xs font-semibold text-slate-800">
              {isPersonal ? 'זיכרון אישי / משפחתי (מבודד)' : 'זיכרון לקוח עסקי (ח. סבן)'}
            </h3>
          </div>
          <span dir="ltr" className="font-mono text-[10px] text-slate-400 tabular-nums">
            {chat.phoneKey}
          </span>
        </div>

        {isPersonal ? (
          /* PERSONAL ONLY — ZERO BUSINESS FIELDS */
          <div className="space-y-2.5 text-xs">
            <div>
              <label htmlFor="mem-rel-notes" className="mb-1 block text-[11px] font-medium text-slate-500">
                הערות קשר אישי
              </label>
              <textarea
                id="mem-rel-notes"
                rows={2}
                value={relationshipNotes}
                onChange={(e) => setRelationshipNotes(e.target.value)}
                placeholder="פרטים אישיים לזכירה..."
                className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="mem-prefs" className="mb-1 block text-[11px] font-medium text-slate-500">
                העדפות ודגשים
              </label>
              <input
                id="mem-prefs"
                type="text"
                value={preferences}
                onChange={(e) => setPreferences(e.target.value)}
                placeholder="העדפות שיחה אישית..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="mem-tone" className="mb-1 block text-[11px] font-medium text-slate-500">
                כללי טון ושפה
              </label>
              <input
                id="mem-tone"
                type="text"
                value={toneRules}
                onChange={(e) => setToneRules(e.target.value)}
                placeholder="למשל: חם, מכבד, ללא שפה עסקית"
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        ) : (
          /* BUSINESS ONLY — ZERO PERSONAL FIELDS */
          <div className="space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="mem-company" className="mb-1 block text-[11px] font-medium text-slate-500">
                  חברה / קבלן
                </label>
                <input
                  id="mem-company"
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="שם חברה"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="mem-custno" className="mb-1 block text-[11px] font-medium text-slate-500">
                  מס׳ לקוח קומקס
                </label>
                <input
                  id="mem-custno"
                  type="text"
                  dir="ltr"
                  value={customerNo}
                  onChange={(e) => setCustomerNo(e.target.value)}
                  placeholder="—"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="mem-branch" className="mb-1 block text-[11px] font-medium text-slate-500">
                  סניף מועדף
                </label>
                <input
                  id="mem-branch"
                  type="text"
                  value={preferredBranch}
                  onChange={(e) => setPreferredBranch(e.target.value)}
                  placeholder="התלמיד / החרש"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="mem-unloading" className="mb-1 block text-[11px] font-medium text-slate-500">
                  פריקה קבועה
                </label>
                <input
                  id="mem-unloading"
                  type="text"
                  value={defaultUnloading}
                  onChange={(e) => setDefaultUnloading(e.target.value)}
                  placeholder="מנוף / ידנית"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="mem-orders" className="mb-1 block text-[11px] font-medium text-slate-500">
                סיכום הזמנות פתוחות
              </label>
              <textarea
                id="mem-orders"
                rows={2}
                value={openOrdersSummary}
                onChange={(e) => setOpenOrdersSummary(e.target.value)}
                placeholder="פריטים / הובלות פתוחות..."
                className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
            </div>

            {sites.length > 0 && (
              <div className="text-[11px] text-slate-600">
                <span className="font-medium text-slate-500">אתרים מוכרים: </span>
                <span>{sites.join(' · ')}</span>
              </div>
            )}

            {sharedLoc?.mapsUrl && (
              <a
                href={sharedLoc.mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-2.5 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-50"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <MapPin className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                  <span className="truncate">{sharedLoc.address || sharedLoc.summary || 'מיקום שטח אחרון'}</span>
                </span>
                <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className={`text-[11px] ${memoryError ? 'text-rose-600' : 'text-emerald-700'}`}>
            {memoryError || (memorySavedNotice ? 'נשמר ב-whatsapp_contacts ✅' : '')}
          </span>
          <button
            type="button"
            onClick={(e) => void handleSaveMemorySubmit(e)}
            disabled={savingMemory || safetyLocked}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            <span>{savingMemory ? 'שומר...' : 'שמור זיכרון'}</span>
          </button>
          {onOpenRamiRoom && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenRamiRoom(chat.phoneKey);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <span>פתח בחדר ראמי (ידע מורחב)</span>
            </button>
          )}
        </div>
      </div>

      {/* Linked Meetings in Rami's Calendar */}
      {linkedEvents.length > 0 && (
        <div className="space-y-2.5 p-4">
          <h3 className="text-xs font-semibold text-slate-500">פגישות מקושרות ביומן ראמי</h3>
          <div className="space-y-2">
            {linkedEvents.slice(0, 4).map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectEvent(ev);
                }}
                className="flex w-full items-start justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-right text-xs transition-colors hover:border-emerald-300 hover:bg-emerald-50/40"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">{ev.title}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                    {ev.date} · {ev.startTime}
                  </p>
                </div>
                <span className="text-[11px] font-medium text-emerald-700 shrink-0">הדגש</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Team Notes & Inbound test (when Firestore conversation exists) */}
      {chat.conversationId && (
        <>
          <div className="space-y-2 p-4">
            <label htmlFor="contact-notes" className="block text-xs font-semibold text-slate-500">
              הערות שיחה פנימיות
            </label>
            <textarea
              id="contact-notes"
              rows={2}
              value={draftNotes}
              onChange={(e) => handleNotesChange(e.target.value)}
              onBlur={handleNotesBlur}
              placeholder="הוסף הערה פנימית לשיחה..."
              className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
            />
          </div>

          {onSimulateInbound && !safetyLocked && (
            <div className="space-y-2 p-4">
              <h3 className="text-xs font-semibold text-slate-500">בדיקת קליטה נכנסת בזמן אמת</h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={simText}
                  onChange={(e) => setSimText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      void handleSimulateSubmit(e);
                    }
                  }}
                  placeholder="הקלד הודעת לקוח לבדיקה..."
                  className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={(e) => void handleSimulateSubmit(e)}
                  disabled={!simText.trim() || simulating}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span>{simulating ? 'שולח...' : 'קלוט'}</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Delivery & Sync Logs */}
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-500">יומן מסירה וסנכרון</h3>
          <span className="text-[11px] text-slate-400">
            {health.configured ? 'Cloud API פעיל' : 'Firestore חי'}
          </span>
        </div>
        <div className="space-y-2.5">
          {logs.slice(0, 6).map((log) => (
            <div key={log.id} className="flex items-start gap-2 text-xs">
              {log.status === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
              ) : log.status === 'error' ? (
                <XCircle className="mt-0.5 h-3.5 w-3.5 text-red-600 shrink-0" aria-hidden="true" />
              ) : (
                <Clock className="mt-0.5 h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span dir="ltr" className="truncate font-mono text-[11px] font-medium text-slate-800">
                    {log.event}
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    {log.timestamp}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{log.detail}</p>
              </div>
            </div>
          ))}
          {logs.length === 0 && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              <span>אין אירועי שליחה מתועדים לשיחה זו עדיין.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden h-full w-84 border-r border-slate-200 xl:block shrink-0">
        {panelContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40 xl:hidden">
          <div className="h-full w-full max-w-sm border-r border-slate-200 bg-white shadow-xl">
            {panelContent}
          </div>
        </div>
      )}
    </>
  );
};
