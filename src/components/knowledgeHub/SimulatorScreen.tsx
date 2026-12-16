import {
  BookmarkPlus,
  Bot,
  CheckCircle2,
  CloudOff,
  Lock,
  PlusCircle,
  RefreshCw,
  Send,
} from 'lucide-react';
import React, {useMemo, useRef, useState} from 'react';
import {
  ContactKnowledgeItemDoc,
  NoaSimulatorRunDoc,
  SyncStepStatus,
} from '../../types/knowledgeHub';
import {WhatsappContactMemory} from '../../types/noaWorkspace';
import {formatDisplayPhone} from '../../services/firestoreWorkspace';
import {normalizeHebrewAndText} from '../../services/semanticConversationMemory';

interface SimulatorScreenProps {
  contacts: WhatsappContactMemory[];
  selectedPhoneKey: string;
  runs: NoaSimulatorRunDoc[];
  isSimulating: boolean;
  syncStep: SyncStepStatus;
  saveStatusMessage: string | null;
  lastSavedRunId: string | null;
  onSelectContactKey: (phoneKey: string) => void;
  onRunSimulation: (input: {
    phoneKey: string;
    tempName?: string;
    tempPhone?: string;
    question: string;
  }) => Promise<NoaSimulatorRunDoc | null>;
  onSaveRunAsKnowledge: (run: NoaSimulatorRunDoc) => Promise<boolean>;
  onUnlockNextQuestion: () => void;
  onSaveStateChange: (hasPendingQuestionSave: boolean) => void;
}

const PRESET_QUESTIONS = [
  'תיאום פגישה בסניף התלמיד 6 בנושא מפרט ריצוף, יום שלישי 11:00',
  'רוצה לקבוע פגישה בסניף התלמיד 6',
  'איפה הילדים?',
  'מתי האיסוף ביום שני?',
  'אהלן, מה נשמע? צריך 10 שקים מלט',
  'צריך עזרה בהלוואה קטנה',
  'דודי שטיכמוס — החלפת מכולה באתר',
  'מה הסטטוס של הזמנת קומקס 621041?',
  '20 שקים מלט + חומר מיוחד לא מזוהה 4 פחים',
  'מה המפרט של פלסטומר AD700?',
  'דוח יומי',
  'זיקית קבלן',
];

function formatRunTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'});
}

export const SimulatorScreen: React.FC<SimulatorScreenProps> = ({
  contacts,
  selectedPhoneKey,
  runs,
  isSimulating,
  syncStep,
  saveStatusMessage,
  lastSavedRunId,
  onSelectContactKey,
  onRunSimulation,
  onSaveRunAsKnowledge,
  onUnlockNextQuestion,
  onSaveStateChange,
}) => {
  const [question, setQuestion] = useState('');
  const [tempName, setTempName] = useState('לקוח חדש לבדיקה');
  const [activeRun, setActiveRun] = useState<NoaSimulatorRunDoc | null>(() => runs[0] || null);
  const [isSavingKnowledge, setIsSavingKnowledge] = useState(false);
  const runInFlightRef = useRef(false);

  const dedupedRuns = useMemo(() => {
    const map = new Map<string, NoaSimulatorRunDoc>();
    for (const r of runs) {
      const qKey = normalizeHebrewAndText(r.question) || r.question.trim().toLowerCase();
      const key = `${r.contactPhoneKey || r.contactName}::${qKey}`;
      const existing = map.get(key);
      if (!existing || (!existing.savedAsRule && r.savedAsRule)) {
        map.set(key, r);
      }
    }
    return Array.from(map.values());
  }, [runs]);

  const isTemp = !selectedPhoneKey || selectedPhoneKey === '__temp__';
  const isOwnerPreset =
    selectedPhoneKey === '__owner_phone__' || selectedPhoneKey === '__owner_lid__';
  const isSpecialPersonalPreset =
    selectedPhoneKey === '__julie_family__' || selectedPhoneKey === '__mursi_friend__';
  const hasJulieInContacts = contacts.some((c) => c.phoneKey.endsWith('508898001'));
  const hasMursiInContacts = contacts.some((c) =>
    /מורסי|מרוסי|אבו\s*ודיע/.test((c.identity.displayName || '').toLowerCase()),
  );
  const isBusySaving = syncStep === 'saving_local' || syncStep === 'uploading_cloud' || isSimulating;
  const isCurrentRunConfirmed = Boolean(
    activeRun &&
      (activeRun.id === lastSavedRunId || runs.some((r) => r.id === activeRun.id)) &&
      (syncStep === 'synced' || syncStep === 'queued_offline' || syncStep === 'idle'),
  );

  const canStartNextQuestion = !isBusySaving && (!activeRun || isCurrentRunConfirmed);

  const handleAsk = async () => {
    const trimmed = question.trim();
    if (!trimmed || isBusySaving || runInFlightRef.current) return;

    runInFlightRef.current = true;
    onSaveStateChange(true);
    try {
      const result = await onRunSimulation({
        phoneKey: isTemp ? '__temp__' : selectedPhoneKey,
        tempName:
          selectedPhoneKey === '__owner_phone__'
            ? 'ראמי בעלים (+972508861080)'
            : selectedPhoneKey === '__owner_lid__'
              ? 'ראמי בעלים (@lid 140901368230048)'
              : selectedPhoneKey === '__julie_family__'
                ? 'ג׳ולי'
                : selectedPhoneKey === '__mursi_friend__'
                  ? 'מורסי מסארווה (אבו ודיע)'
                  : isTemp
                    ? tempName.trim() || 'לקוח חדש לבדיקה'
                    : undefined,
        tempPhone:
          selectedPhoneKey === '__owner_phone__'
            ? '972508861080'
            : selectedPhoneKey === '__owner_lid__'
              ? '140901368230048'
              : selectedPhoneKey === '__julie_family__'
                ? '972508898001'
                : undefined,
        question: trimmed,
      });
      if (result) {
        setActiveRun(result);
      }
    } finally {
      runInFlightRef.current = false;
      onSaveStateChange(false);
    }
  };

  const handleNewQuestion = () => {
    if (!canStartNextQuestion) return;
    setQuestion('');
    onUnlockNextQuestion();
  };

  const handleSaveAsRule = async (run: NoaSimulatorRunDoc) => {
    setIsSavingKnowledge(true);
    const ok = await onSaveRunAsKnowledge(run);
    setIsSavingKnowledge(false);
    if (ok) {
      setActiveRun((prev) => (prev && prev.id === run.id ? {...prev, savedAsRule: true} : prev));
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-3 pb-24 pt-3">
      <div>
        <h1 className="text-lg font-bold text-[#0F172A]">סימולטור נועה AI</h1>
        <p className="text-xs text-[#475569]">
          כל שאלה ותשובה נשמרות במאגר לפני המעבר לשאלה הבאה
        </p>
      </div>

      {/* Target Contact Picker */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-3.5">
        <label className="block text-xs font-semibold text-[#475569]">איש קשר לבדיקה</label>
        <select
          value={isTemp ? '__temp__' : selectedPhoneKey}
          onChange={(e) => onSelectContactKey(e.target.value)}
          className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
        >
          <option value="__owner_phone__">ראמי בעלים (+972508861080 · כלים ודוח)</option>
          <option value="__owner_lid__">ראמי בעלים @lid (+140901368230048)</option>
          {!hasJulieInContacts && (
            <option value="__julie_family__">ג׳ולי (+972508898001 · משפחה - ניל ואדל)</option>
          )}
          {!hasMursiInContacts && (
            <option value="__mursi_friend__">מורסי מסארווה - אבו ודיע (חבר אישי)</option>
          )}
          <option value="__temp__">לקוח זמני בסימולטור</option>
          {contacts.map((c) => (
            <option key={c.phoneKey} value={c.phoneKey}>
              {c.identity.displayName || formatDisplayPhone(c.phoneKey)} (
              {c.identity.role === 'family'
                ? 'משפחה'
                : c.identity.role === 'friend'
                  ? 'חבר'
                  : c.identity.role === 'blocked'
                    ? 'חסום'
                    : c.identity.role === 'owner'
                      ? 'בעלים'
                      : 'עסקי'}
              )
            </option>
          ))}
        </select>

        {isTemp && !isOwnerPreset && !isSpecialPersonalPreset && (
          <input
            type="text"
            value={tempName}
            onChange={(e) => setTempName(e.target.value)}
            placeholder="שם הלקוח הזמני..."
            className="min-h-11 w-full rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
          />
        )}
      </div>

      {/* Question Composer */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-3.5">
        <label className="block text-xs font-semibold text-[#475569]">שאלה או הודעה לסימולציה</label>
        <textarea
          rows={3}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="כתוב הודעה בדיוק כמו שהלקוח שולח בווטסאפ..."
          className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
        />

        {/* Quick Preset Chips */}
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {PRESET_QUESTIONS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setQuestion(preset);
              }}
              className="min-h-9 rounded-lg border border-[#CBD5E1] bg-[#F4F6F8] px-2.5 text-xs font-medium text-[#0F172A] hover:border-[#075E54] whitespace-nowrap shrink-0"
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            disabled={!question.trim() || isBusySaving}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleAsk();
            }}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#075E54] px-3 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#064e46] disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>{isBusySaving ? 'מריץ ושומר...' : 'שאל את נועה'}</span>
          </button>

          <button
            type="button"
            disabled={!canStartNextQuestion}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleNewQuestion();
            }}
            className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-slate-50 disabled:opacity-50"
          >
            {canStartNextQuestion ? (
              <PlusCircle className="h-4 w-4 text-[#075E54]" aria-hidden="true" />
            ) : (
              <Lock className="h-4 w-4 text-[#B45309]" aria-hidden="true" />
            )}
            <span>שאלה חדשה</span>
          </button>
        </div>

        {/* Persistence Verification Strip */}
        {(saveStatusMessage || isBusySaving) && (
          <div className="flex items-center gap-2 rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] px-3 py-2 text-xs font-medium text-[#0F172A]">
            {syncStep === 'synced' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
            ) : syncStep === 'queued_offline' ? (
              <CloudOff className="h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-[#075E54]" aria-hidden="true" />
            )}
            <span>{saveStatusMessage || 'שומר את השאלה והתשובה במאגר...'}</span>
          </div>
        )}
      </div>

      {/* Active Result Card + 6 Metrics */}
      {activeRun && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#CBD5E1] bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-[#075E54]" aria-hidden="true" />
              <span className="text-sm font-bold text-[#0F172A]">תשובת נועה</span>
            </div>
            <span className="text-xs font-medium text-[#475569] tabular-nums">
              {activeRun.contactName} · {formatRunTime(activeRun.createdAtMs)}
            </span>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-[#E7F8EE] p-3.5 text-sm leading-relaxed text-[#0F172A] whitespace-pre-line">
            {activeRun.answer}
          </div>

          {/* 6 Telemetry Metrics */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
              <p className="text-[11px] font-medium text-[#475569]">כלי שהופעל</p>
              <p className="mt-0.5 truncate font-mono text-xs font-bold text-[#0F172A]" dir="ltr">
                {activeRun.toolUsed}
              </p>
            </div>
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
              <p className="text-[11px] font-medium text-[#475569]">ביטחון %</p>
              <p className="mt-0.5 text-sm font-bold text-[#15803D] tabular-nums">
                {activeRun.confidence}%
              </p>
            </div>
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
              <p className="text-[11px] font-medium text-[#475569]">סיווג</p>
              <p className="mt-0.5 text-xs font-bold text-[#0F172A]">
                {activeRun.scope === 'personal' ? 'אישי / משפחה' : 'עסקי (ח. סבן)'}
              </p>
            </div>
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
              <p className="text-[11px] font-medium text-[#475569]">שלב שיחה צפוי</p>
              <p className="mt-0.5 truncate font-mono text-xs font-bold text-[#0F172A]" dir="ltr">
                {activeRun.expectedStage}
              </p>
            </div>
            <div className="col-span-2 rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
              <p className="text-[11px] font-medium text-[#475569]">זיכרון שנשלף</p>
              <p className="mt-0.5 text-xs font-medium text-[#0F172A]">{activeRun.memoryUsed}</p>
            </div>
            <div className="col-span-2 rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
              <p className="text-[11px] font-medium text-[#475569]">Handoff נדרש</p>
              <p
                className={`mt-0.5 text-xs font-bold ${
                  activeRun.handoffRequired ? 'text-[#B45309]' : 'text-[#15803D]'
                }`}
              >
                {activeRun.handoffRequired
                  ? `כן — ${activeRun.handoffReason || 'מועבר לראמי'}`
                  : 'לא — נועה סגרה אוטונומית'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSavingKnowledge || activeRun.savedAsRule || activeRun.contactPhoneKey.startsWith('temp_')}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleSaveAsRule(activeRun);
            }}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#075E54] bg-white px-4 py-2.5 text-sm font-bold text-[#075E54] hover:bg-emerald-50 disabled:opacity-50"
          >
            <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
            <span>
              {activeRun.savedAsRule
                ? 'נשמר כידע קבוע בכרטיס'
                : activeRun.contactPhoneKey.startsWith('temp_')
                  ? 'בחר איש קשר שמור כדי להוסיף לידע הקבוע'
                  : isSavingKnowledge
                    ? 'שומר ידע קבוע...'
                    : 'שמור כידע קבוע'}
            </span>
          </button>
        </div>
      )}

      {/* Recent Persisted Runs */}
      {dedupedRuns.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-xs font-bold text-[#475569]">
            היסטוריית סימולציות שמורות ({dedupedRuns.length})
          </h2>
          {dedupedRuns.slice(0, 8).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setActiveRun(r);
                setQuestion(r.question);
              }}
              className="flex flex-col gap-1 rounded-2xl border border-[#CBD5E1] bg-white p-3 text-right hover:border-[#075E54]"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#0F172A]">{r.contactName}</span>
                <span className="font-medium text-[#475569] tabular-nums">
                  {r.confidence}% · {formatRunTime(r.createdAtMs)}
                </span>
              </div>
              <p className="line-clamp-2 text-xs text-[#475569]">{r.question}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export type {ContactKnowledgeItemDoc};
