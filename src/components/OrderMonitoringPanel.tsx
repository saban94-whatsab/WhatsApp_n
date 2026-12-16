import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  FileCheck2,
  Hash,
  History,
  MessageSquare,
  PackageCheck,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Tag,
  AlertTriangle,
} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {formatDisplayPhone, normalizePhoneKey} from '../services/firestoreWorkspace';
import {
  LOGISTICS_SLANG_DICTIONARY,
  extractOrderMetadataFromText,
  formatIsraelClock,
  formatNormalizedOrderForDisplay,
  getOrderMonitorStatusLabel,
  isNormalizedOutputSelfLoop,
} from '../services/orderMonitoringService';
import {OrderMonitorDoc, WhatsappContactMemory} from '../types/noaWorkspace';

export interface OrderMonitorIngestInput {
  rawPhone: string;
  customerName?: string;
  rawRequestText: string;
  targetSite?: string;
  unloadingType?: string;
  requestedTime?: string;
  sourceGroupId?: string;
  sourceGroupName?: string;
}

interface OrderMonitoringPanelProps {
  orderMonitors: OrderMonitorDoc[];
  contacts?: WhatsappContactMemory[];
  initialPhoneKey?: string;
  compact?: boolean;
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
  onOpenChatByPhoneKey?: (phoneKey: string) => void;
}

type MonitorFilterTab = 'pending' | 'approved' | 'history' | 'all';

export const OrderMonitoringPanel: React.FC<OrderMonitoringPanelProps> = ({
  orderMonitors,
  contacts = [],
  initialPhoneKey = '',
  compact = false,
  onIngestOrderMonitor,
  onApproveOrderMonitor,
  onMatchUnrecognizedItem,
  onRecordComaxOrder,
  onOpenOrderInquiry,
  onOpenChatByPhoneKey,
}) => {
  const [filterTab, setFilterTab] = useState<MonitorFilterTab>('pending');
  const [searchTerm, setSearchTerm] = useState('');
  const [composerOpen, setComposerOpen] = useState(() => orderMonitors.length === 0);

  const [rawPhone, setRawPhone] = useState(initialPhoneKey || '');
  const [customerName, setCustomerName] = useState('');
  const [targetSite, setTargetSite] = useState('');
  const [rawRequestText, setRawRequestText] = useState('');
  const [submittingIngest, setSubmittingIngest] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ok: boolean; text: string} | null>(null);

  // Per-monitor Comax order number input state
  const [comaxInputs, setComaxInputs] = useState<Record<string, string>>({});
  // Per-unrecognized-item SKU mapping inline panel state
  const [matchingItemId, setMatchingItemId] = useState<string | null>(null);
  const [skuInput, setSkuInput] = useState('');
  const [skuNameInput, setSkuNameInput] = useState('');

  const extractedMeta = useMemo(
    () => extractOrderMetadataFromText(rawRequestText),
    [rawRequestText],
  );
  const isSelfLoopPreview = useMemo(
    () => isNormalizedOutputSelfLoop(rawRequestText, {allowComaxRawIngest: true}),
    [rawRequestText],
  );
  const normalizedPhonePreview = useMemo(
    () => normalizePhoneKey(rawPhone) || extractedMeta.normalizedPhone,
    [rawPhone, extractedMeta.normalizedPhone],
  );

  const matchedContact = useMemo(() => {
    if (!normalizedPhonePreview) return null;
    return contacts.find((c) => c.phoneKey === normalizedPhonePreview) || null;
  }, [contacts, normalizedPhonePreview]);

  const metrics = useMemo(() => {
    const pending = orderMonitors.filter((m) => m.status === 'pending_rami_approval').length;
    const approved = orderMonitors.filter((m) => m.status === 'approved_for_comax').length;
    const history = orderMonitors.filter(
      (m) => m.inHistory || m.status === 'comax_recorded',
    ).length;
    const unrecognizedTotal = orderMonitors.reduce(
      (sum, m) => sum + m.unrecognizedItems.filter((u) => u.status !== 'matched').length,
      0,
    );
    return {pending, approved, history, unrecognizedTotal};
  }, [orderMonitors]);

  const filteredMonitors = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orderMonitors.filter((m) => {
      if (filterTab === 'pending' && m.status !== 'pending_rami_approval') return false;
      if (filterTab === 'approved' && m.status !== 'approved_for_comax') return false;
      if (filterTab === 'history' && !m.inHistory && m.status !== 'comax_recorded') return false;
      if (q) {
        const hay = [
          m.contactName,
          m.contactPhoneKey,
          m.rawPhone,
          m.comaxOrderNumber,
          m.rawRequestText,
          m.targetSite,
          m.notes,
          ...m.verifiedItems.map((v) => `${v.sku} ${v.name}`),
          ...m.unrecognizedItems.map((u) => u.rawText),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orderMonitors, filterTab, searchTerm]);

  const applyPreset = (preset: 'eitan_dict' | 'eitan_comax9' | 'dudi_swap' | 'mixed_deposits') => {
    setComposerOpen(true);
    if (preset === 'eitan_comax9') {
      setRawPhone('');
      setCustomerName('פראנה הולדינג/כללי');
      setTargetSite('רמת גן-גבעתיים (הובלת מנוף)');
      setRawRequestText(
        [
          'לקוח / חשבון: פראנה הולדינג/כללי (שולח: איתן | נייד מנורמל: 972526596565)',
          'מס׳ לקוח קומקס: 6217037 | מס׳ הזמנה קומקס: 6217037 | חותמת זמן: Asia/Jerusalem',
          'כמות: 1 | רוקבונד 28 ק"ג | מק"ט: 15090 (שורה 1)',
          'כמות: 25 | חול שק | מק"ט: 11500 (שורה 2)',
          'כמות: 1 | קלסימו 5 ק"ג | מק"ט: 55122 (שורה 3)',
          'כמות: 10 | מלט אפור 25 ק"ג | מק"ט: 10002 (שורה 4)',
          'כמות: 20 | ריצופית אפור 181 25 ק"ג כרמית | מק"ט: 15181 (שורה 5)',
          'כמות: 2 | אלסטוסיל לבן 25 ק"ג SE980 | מק"ט: 14980 (שורה 6)',
          'כמות: 100 | אבן משתלבת אפור 20/20/6 יח\' | מק"ט: 49110 (שורה 7)',
          'כמות: 1 | הובלת מנוף רמת גן-גבעתיים | מק"ט: 18075 (שורה 8)',
          'כמות: 2 | משטח סבן פקדון | מק"ט: 60060 (שורה 9)',
        ].join('\n'),
      );
      return;
    }
    if (preset === 'eitan_dict') {
      setRawPhone('');
      setCustomerName('ח.סבן חומרי בנין 1994 בעמ');
      setTargetSite('התלמיד 6 / החרש 10 הוד השרון');
      setRawRequestText(
        '👤 איתן\n📱 +972526596565\n[56030]אקווה פריימר 16 ליטר - 7 דלי\n[56030]אקווה פריימר 16 ליטר - 15 דלי\n[14008]פריימר 008 15 ק"ג תרמוקיר - 7 דלי\n[15761]SikaLatex Super 18L - 7 ג\'ריקן',
      );
      return;
    }
    if (preset === 'dudi_swap') {
      setRawPhone('052-440-4222');
      setCustomerName('דודי שטיכמוס / דודי אוזנה');
      setTargetSite('אתר בנייה — בדיקת החלפת מכולה');
      setRawRequestText(
        'בקשה דחופה להחלפת מכולת פסולת באתר\n20 שקים מלט\nחומר איטום מיוחד גמיש X-900 4 פחים',
      );
      return;
    }
    setRawPhone('052-440-4222');
    setCustomerName('קבלן רשום — בדיקת פיקדונות');
    setTargetSite('החרש 10 הוד השרון');
    setRawRequestText(
      '15 שקים AD700\n2 בלות סומסום\nפרופיל גלד מיוחד לא מזוהה 6 יחידות',
    );
  };

  const handleIngestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!normalizedPhonePreview || !rawRequestText.trim() || submittingIngest || isSelfLoopPreview) {
      if (isSelfLoopPreview) {
        setFeedback({ok: false, text: 'זוהתה הודעת פלט מנורמלת (מניעת לולאת ניתוח עצמי).'});
      }
      return;
    }
    setSubmittingIngest(true);
    setFeedback(null);
    try {
      const created = await onIngestOrderMonitor({
        rawPhone: rawPhone.trim() || extractedMeta.normalizedPhone,
        customerName:
          customerName.trim() ||
          extractedMeta.companyName ||
          matchedContact?.identity.displayName ||
          extractedMeta.senderName ||
          undefined,
        rawRequestText: rawRequestText.trim(),
        targetSite: targetSite.trim() || extractedMeta.targetSite || undefined,
      });
      if (created) {
        setRawRequestText('');
        setFilterTab(
          created.status === 'approved_for_comax' ? 'approved' : 'pending',
        );
        setFeedback({
          ok: true,
          text: `הזמנה נוטרה בשעון ${created.localTimeIL || formatIsraelClock()} · ${created.verifiedItems.length} מאומתים · ${created.unrecognizedItems.length} לבדיקה`,
        });
      } else {
        setFeedback({ok: false, text: 'הרשומה לא נקלטה — בדוק מספר טלפון או הרשאות.'});
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'שגיאה בקליטת ניטור ההזמנה',
      });
    } finally {
      setSubmittingIngest(false);
    }
  };

  const handleApproveClick = async (m: OrderMonitorDoc) => {
    setBusyId(m.id);
    setFeedback(null);
    try {
      await onApproveOrderMonitor(m);
      setFeedback({
        ok: true,
        text: `אושר להזנה בקומקס עבור ${m.contactName} (${formatIsraelClock()})`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleMatchSubmit = async (m: OrderMonitorDoc, itemId: string) => {
    if (!skuInput.trim()) return;
    setBusyId(m.id);
    setFeedback(null);
    try {
      await onMatchUnrecognizedItem(
        m,
        itemId,
        skuInput.trim().toUpperCase(),
        skuNameInput.trim(),
      );
      setMatchingItemId(null);
      setSkuInput('');
      setSkuNameInput('');
      setFeedback({
        ok: true,
        text: `מק״ט ${skuInput.trim().toUpperCase()} שויך בהצלחה לרשומת הלקוח.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleComaxSubmit = async (m: OrderMonitorDoc) => {
    const num = (comaxInputs[m.id] || '').trim();
    if (!num) return;
    setBusyId(m.id);
    setFeedback(null);
    try {
      await onRecordComaxOrder(m, num);
      setComaxInputs((prev) => ({...prev, [m.id]: ''}));
      setFilterTab('history');
      setFeedback({
        ok: true,
        text: `הזמנת קומקס #${num} תועדה והועברה להיסטוריה, לדוח היומי ולזיכרון שיחות עבר.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleInquiryClick = async (m: OrderMonitorDoc) => {
    setBusyId(m.id);
    setFeedback(null);
    try {
      await onOpenOrderInquiry(m);
      setFeedback({
        ok: true,
        text: `נפתחה פנייה דחופה לראמי ונשלחה התראה עבור ${m.contactName}.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      dir="rtl"
      className={`flex flex-col gap-3 ${compact ? '' : 'rounded-2xl border border-[#CBD5E1] bg-white p-4'}`}
    >
      {/* Panel Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[#0F172A]">
            פרוטוקול ניטור הזמנות וקומקס
          </h2>
          <p className="text-xs text-[#475569]">
            זיהוי נייד מנורמל, הפרדת פריטים לא מזוהים, יתרות פיקדון ותיעוד קומקס בשעון ישראל
          </p>
        </div>
        <button
          type="button"
          onClick={() => setComposerOpen((v) => !v)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#075E54] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#064e46] whitespace-nowrap"
        >
          <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{composerOpen ? 'סגור קליטת הזמנה' : 'ניטור הזמנה חדשה'}</span>
        </button>
      </div>

      {/* 4 Clean KPI Tiles */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
          <p className="text-[11px] font-medium text-[#475569]">ממתין לאישור רמי</p>
          <p className="mt-0.5 text-xl font-bold text-[#B45309] tabular-nums">
            {metrics.pending}
          </p>
        </div>
        <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
          <p className="text-[11px] font-medium text-[#475569]">לא מזוהה / לבדיקה</p>
          <p className="mt-0.5 text-xl font-bold text-[#B91C1C] tabular-nums">
            {metrics.unrecognizedTotal}
          </p>
        </div>
        <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
          <p className="text-[11px] font-medium text-[#475569]">אושר לקומקס</p>
          <p className="mt-0.5 text-xl font-bold text-[#075E54] tabular-nums">
            {metrics.approved}
          </p>
        </div>
        <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5">
          <p className="text-[11px] font-medium text-[#475569]">תועדו בקומקס</p>
          <p className="mt-0.5 text-xl font-bold text-[#15803D] tabular-nums">
            {metrics.history}
          </p>
        </div>
      </div>

      {/* Feedback Strip */}
      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
            feedback.ok
              ? 'border-emerald-200 bg-emerald-50 text-[#0F172A]'
              : 'border-red-200 bg-red-50 text-[#991B1B]'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold underline shrink-0"
          >
            סגור
          </button>
        </div>
      )}

      {/* Quick Order Ingest & Cross-Reference Workbench */}
      {composerOpen && (
        <form
          onSubmit={handleIngestSubmit}
          className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-[#F4F6F8] p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0F172A]">
              קליטה, הצלבת מק״טים וזיהוי חריגים
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => applyPreset('eitan_comax9')}
                className="min-h-9 rounded-lg border border-[#075E54] bg-emerald-50 px-2.5 text-[11px] font-bold text-[#075E54] hover:bg-emerald-100 whitespace-nowrap"
              >
                הזמנת איתן קומקס (6217037 · 9 שורות)
              </button>
              <button
                type="button"
                onClick={() => applyPreset('eitan_dict')}
                className="min-h-9 rounded-lg border border-[#075E54] bg-white px-2.5 text-[11px] font-bold text-[#075E54] hover:bg-emerald-50 whitespace-nowrap"
              >
                הזמנת איתן ([מק״ט] + מילון לוגיסטי)
              </button>
              <button
                type="button"
                onClick={() => applyPreset('dudi_swap')}
                className="min-h-9 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-[11px] font-semibold text-[#0F172A] hover:border-[#075E54] whitespace-nowrap"
              >
                דודי שטיכמוס — החלפת מכולה (052-440-4222)
              </button>
              <button
                type="button"
                onClick={() => applyPreset('mixed_deposits')}
                className="min-h-9 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-[11px] font-semibold text-[#0F172A] hover:border-[#075E54] whitespace-nowrap"
              >
                רשימה מעורבת + פיקדון בלות + לא מזוהה
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                טלפון נייד (או אוטומטי מהטקסט)
              </label>
              <input
                type="text"
                dir="ltr"
                value={rawPhone}
                onChange={(e) => setRawPhone(e.target.value)}
                placeholder={extractedMeta.displayPhone || '052-659-6565'}
                className="min-h-11 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#075E54] focus:outline-none"
              />
              {normalizedPhonePreview && (
                <p className="mt-1 font-mono text-[11px] text-[#075E54] tabular-nums" dir="ltr">
                  {normalizedPhonePreview} ({formatDisplayPhone(normalizedPhonePreview)})
                  {matchedContact?.identity.displayName || extractedMeta.senderName
                    ? ` · ${matchedContact?.identity.displayName || extractedMeta.senderName}`
                    : ''}
                </p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                שם לקוח / פונה
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder={
                  extractedMeta.companyName ||
                  matchedContact?.identity.displayName ||
                  extractedMeta.senderName ||
                  'יימשך אוטומטית מהמאגר'
                }
                className="min-h-11 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#075E54] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                אתר אספקה / הערת יעד
              </label>
              <input
                type="text"
                value={targetSite}
                onChange={(e) => setTargetSite(e.target.value)}
                placeholder="למשל: הוד השרון / מנוף"
                className="min-h-11 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] focus:border-[#075E54] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
              פירוט הזמנה / רשימת חומרים (שורה לכל פריט — שורות 👤/📱/@lid מסוננות אוטומטית)
            </label>
            <textarea
              rows={4}
              required
              value={rawRequestText}
              onChange={(e) => setRawRequestText(e.target.value)}
              placeholder={'דוגמה:\n👤 איתן\n📱 +972526596565\n[56030]אקווה פריימר 16 ליטר - 7 דלי'}
              className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-sm text-[#0F172A] focus:border-[#075E54] focus:outline-none"
            />
            {isSelfLoopPreview && (
              <p className="mt-1 text-[11px] font-bold text-[#B91C1C]">
                זוהתה הודעת פלט מנורמלת (מניעת לולאת ניתוח עצמי) — לא תנותח כהזמנה חוזרת.
              </p>
            )}
            {!isSelfLoopPreview && (extractedMeta.senderName || extractedMeta.filteredMetaLines.length > 0) && (
              <p className="mt-1 text-[11px] font-medium text-[#075E54]">
                זוהו וסוננו למטא-דאטה: {extractedMeta.senderName || 'שולח'}{' '}
                {extractedMeta.normalizedPhone
                  ? `| ${extractedMeta.normalizedPhone} (${extractedMeta.displayPhone})`
                  : ''}{' '}
                · {extractedMeta.productLines.length} שורות פריטים לעיבוד
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={submittingIngest || !normalizedPhonePreview || !rawRequestText.trim() || isSelfLoopPreview}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#075E54] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#064e46] disabled:opacity-50"
          >
            <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {submittingIngest
                ? 'מצליב מק״טים ושולח התראה לראמי...'
                : 'נטר הזמנה, הפרד לא מזוהים ושלח לראמי'}
            </span>
          </button>
        </form>
      )}

      {/* Filter Tabs + Search */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="no-scrollbar flex items-center gap-1 overflow-x-auto rounded-xl bg-[#F4F6F8] p-1">
          {(
            [
              {id: 'pending', label: `ממתין לרמי (${metrics.pending})`},
              {id: 'approved', label: `לקומקס (${metrics.approved})`},
              {id: 'history', label: `היסטוריה (${metrics.history})`},
              {id: 'all', label: `הכול (${orderMonitors.length})`},
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilterTab(t.id)}
              className={`min-h-9 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                filterTab === t.id
                  ? 'bg-white text-[#0F172A] border border-[#CBD5E1]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-0 sm:w-56">
          <Search
            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="טלפון / לקוח / מס׳ קומקס..."
            className="min-h-10 w-full rounded-xl border border-[#CBD5E1] bg-white pr-9 pl-3 text-xs text-[#0F172A] focus:border-[#075E54] focus:outline-none"
          />
        </div>
      </div>

      {/* Monitors List */}
      {filteredMonitors.length === 0 ? (
        <div className="rounded-2xl border border-[#CBD5E1] bg-[#F4F6F8] p-6 text-center">
          <PackageCheck className="mx-auto h-7 w-7 text-[#475569]" aria-hidden="true" />
          <p className="mt-2 text-sm font-bold text-[#0F172A]">אין הזמנות תואמות בסינון זה</p>
          <p className="mt-1 text-xs text-[#475569]">
            כל הזמנה או פנייה חריגה מווטסאפ או מקליטה ידנית תופיע כאן מיד עם הפרדת מק״טים.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filteredMonitors.map((m) => {
            const isBusy = busyId === m.id;
            const pendingUnrecognized = m.unrecognizedItems.filter(
              (u) => u.status !== 'matched',
            );
            const matchedUnrecognized = m.unrecognizedItems.filter(
              (u) => u.status === 'matched',
            );
            const statusTextColor =
              m.status === 'comax_recorded'
                ? 'text-[#15803D]'
                : m.status === 'approved_for_comax'
                  ? 'text-[#075E54]'
                  : 'text-[#B45309]';

            return (
              <article
                key={m.id}
                className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-3.5"
              >
                {/* Top Metadata Row */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-[#0F172A]">
                      <span>{m.contactName}</span>
                      {m.customerNo && (
                        <span className="font-mono text-xs font-medium text-[#475569] tabular-nums">
                          #{m.customerNo}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#475569] tabular-nums">
                      <span dir="ltr" className="font-mono font-semibold text-[#0F172A]">
                        {m.contactPhoneKey} ({formatDisplayPhone(m.contactPhoneKey)})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        <span>{m.localTimeIL || formatIsraelClock(m.createdAtMs)} (Asia/Jerusalem)</span>
                      </span>
                      {m.targetSite && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{m.targetSite}</span>
                        </>
                      )}
                    </div>
                    {m.notes && (
                      <p className="mt-0.5 text-[11px] font-medium text-[#075E54]">{m.notes}</p>
                    )}
                  </div>

                  <div className="flex flex-col items-end gap-0.5 shrink-0">
                    <span className={`text-xs font-bold ${statusTextColor}`}>
                      {getOrderMonitorStatusLabel(m.status)}
                    </span>
                    {m.comaxOrderNumber && (
                      <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#15803D] tabular-nums">
                        <History className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>קומקס #{m.comaxOrderNumber}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Logistics Exception Banner */}
                {m.exceptionReason && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
                    <span>{m.exceptionReason}</span>
                  </div>
                )}

                {/* Open Deposits Check Row */}
                {m.openDepositsSummary && (
                  <div className="flex items-start gap-2 rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] px-3 py-2 text-xs text-[#0F172A]">
                    <ClipboardCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#075E54]" aria-hidden="true" />
                    <div>
                      <span className="font-bold">פיקדונות / יתרות קומקס לבדיקה: </span>
                      <span>{m.openDepositsSummary}</span>
                    </div>
                  </div>
                )}

                {/* Verified Items Block */}
                {m.verifiedItems.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-[11px] font-bold text-[#15803D]">
                      פריטים מאומתים ({m.verifiedItems.length})
                    </p>
                    <div className="divide-y divide-slate-100 rounded-xl border border-emerald-200 bg-emerald-50/40">
                      {m.verifiedItems.map((v, vIdx) => {
                        const rowDisplayUnit =
                          v.unitOrDeposit ||
                          (v.depositNote && !/^ללא/i.test(v.depositNote)
                            ? `${v.unit} (${v.depositNote})`
                            : v.unit);
                        return (
                          <div
                            key={v.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="ml-1.5 text-[11px] font-mono text-[#475569] tabular-nums">
                                #{v.lineNumber || vIdx + 1}
                              </span>
                              <span className="ml-1.5 font-mono font-bold text-[#075E54] tabular-nums" dir="ltr">
                                [מק״ט {v.sku}]
                              </span>
                              <span className="font-semibold text-[#0F172A]">
                                {v.productName || v.name}
                              </span>
                              <span className="mr-1.5 text-[11px] text-[#475569]">
                                | יחידה/פיקדון: {rowDisplayUnit}
                              </span>
                            </div>
                            <span className="font-mono font-bold text-[#0F172A] tabular-nums shrink-0">
                              כמות: {v.quantity}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {pendingUnrecognized.length === 0 && matchedUnrecognized.length === 0 && (
                  <p className="text-[11px] text-[#475569]">
                    פריטים לא מזוהים / לבדיקה: <strong>אין</strong> (שורות שולח/נייד סוננו למטא-דאטה).
                  </p>
                )}

                {/* Strictly Separated Unrecognized Items Block */}
                {(pendingUnrecognized.length > 0 || matchedUnrecognized.length > 0) && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-[11px] font-bold text-[#B45309]">
                      פריטים לא מזוהים / לבדיקה — שורות מופרדות ({pendingUnrecognized.length} ממתינים)
                    </p>
                    <div className="flex flex-col gap-2">
                      {m.unrecognizedItems.map((u) => {
                        const isMatched = u.status === 'matched';
                        const isEditingMatch = matchingItemId === u.id;
                        return (
                          <div
                            key={u.id}
                            className={`flex flex-col gap-2 rounded-xl border p-2.5 text-xs ${
                              isMatched
                                ? 'border-emerald-200 bg-emerald-50/30'
                                : 'border-amber-200 bg-amber-50/70'
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <p className="font-bold text-[#0F172A]">
                                  {u.rawText}
                                </p>
                                <p className="mt-0.5 text-[11px] text-[#475569] tabular-nums">
                                  סטטוס:{' '}
                                  <strong className={isMatched ? 'text-[#15803D]' : 'text-[#B91C1C]'}>
                                    {u.statusLabel}
                                  </strong>{' '}
                                  · כמות מבוקשת:{' '}
                                  <strong className="font-mono text-[#0F172A]">
                                    {u.requestedQty} {u.requestedUnit}
                                  </strong>
                                </p>
                              </div>

                              {!isMatched && m.status !== 'comax_recorded' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditingMatch) {
                                      setMatchingItemId(null);
                                    } else {
                                      setMatchingItemId(u.id);
                                      setSkuInput('');
                                      setSkuNameInput(u.rawText);
                                    }
                                  }}
                                  className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-[11px] font-bold text-[#075E54] hover:border-[#075E54] whitespace-nowrap shrink-0"
                                >
                                  <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{isEditingMatch ? 'בטל' : 'שיוך מק״ט'}</span>
                                </button>
                              )}
                            </div>

                            {isEditingMatch && (
                              <div className="flex flex-col gap-2 border-t border-amber-200/80 pt-2">
                                <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
                                  {LOGISTICS_SLANG_DICTIONARY.slice(0, 6).map((dict) => (
                                    <button
                                      key={dict.sku}
                                      type="button"
                                      onClick={() => {
                                        setSkuInput(dict.sku);
                                        setSkuNameInput(dict.name);
                                      }}
                                      className="min-h-8 rounded-lg border border-[#CBD5E1] bg-white px-2 text-[11px] font-medium text-[#0F172A] hover:border-[#075E54] whitespace-nowrap shrink-0"
                                    >
                                      {dict.sku} · {dict.name.slice(0, 20)}
                                    </button>
                                  ))}
                                </div>
                                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                                  <input
                                    type="text"
                                    dir="ltr"
                                    value={skuInput}
                                    onChange={(e) => setSkuInput(e.target.value)}
                                    placeholder="מק״ט (למשל AD700)"
                                    className="min-h-10 rounded-lg border border-[#CBD5E1] bg-white px-2.5 font-mono text-xs text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                                  />
                                  <input
                                    type="text"
                                    value={skuNameInput}
                                    onChange={(e) => setSkuNameInput(e.target.value)}
                                    placeholder="תיאור מאומת בקומקס"
                                    className="min-h-10 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    disabled={!skuInput.trim() || isBusy}
                                    onClick={() => void handleMatchSubmit(m, u.id)}
                                    className="min-h-10 rounded-lg bg-[#075E54] px-3 text-xs font-bold text-white hover:bg-[#064e46] disabled:opacity-50 whitespace-nowrap"
                                  >
                                    אשר שיוך מק״ט
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Comax Entry + Quick Actions Bar */}
                <div className="flex flex-col gap-2 border-t border-slate-100 pt-2.5">
                  {m.status !== 'comax_recorded' && (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="relative flex-1">
                        <Hash
                          className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#475569]"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          dir="ltr"
                          value={comaxInputs[m.id] || ''}
                          onChange={(e) =>
                            setComaxInputs((prev) => ({...prev, [m.id]: e.target.value}))
                          }
                          placeholder="הזן מס׳ הזמנה בקומקס (למשל 621041)"
                          className="min-h-11 w-full rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] pr-8 pl-3 font-mono text-xs text-[#0F172A] tabular-nums focus:border-[#075E54] focus:bg-white focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={!String(comaxInputs[m.id] || '').trim() || isBusy}
                        onClick={() => void handleComaxSubmit(m)}
                        className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#075E54] px-3.5 text-xs font-bold text-white hover:bg-[#064e46] disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>תיעוד מס׳ הזמנה קומקס</span>
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {m.status === 'pending_rami_approval' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleApproveClick(m)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#075E54] bg-white px-3 text-xs font-bold text-[#075E54] hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>אישור משימה</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleInquiryClick(m)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#B45309] hover:bg-amber-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>פתיחת פנייה לרמי</span>
                    </button>

                    {onOpenChatByPhoneKey && m.contactPhoneKey && (
                      <button
                        type="button"
                        onClick={() => onOpenChatByPhoneKey(m.contactPhoneKey)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 whitespace-nowrap"
                      >
                        <MessageSquare className="h-4 w-4 shrink-0 text-[#075E54]" aria-hidden="true" />
                        <span>לשיחה</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const formatted = formatNormalizedOrderForDisplay({
                          accountName: m.accountName || m.contactName,
                          customerId: m.comaxCustomerId || m.customerNo,
                          orderNumber: m.comaxOrderNumber,
                          senderName: m.senderName,
                          phone: m.contactPhoneKey,
                          timestampIL: m.localTimeIL || formatIsraelClock(m.createdAtMs),
                          items: m.verifiedItems.map((v, idx) => ({
                            lineNumber: v.lineNumber || idx + 1,
                            sku: v.sku,
                            productName: v.productName || v.name,
                            quantity: v.quantity,
                            unit: v.unit,
                            unitOrDeposit:
                              v.unitOrDeposit ||
                              (v.depositNote && !/^ללא/i.test(v.depositNote) ? v.depositNote : v.unit),
                          })),
                        });
                        void navigator.clipboard?.writeText(formatted).then(() => {
                          setFeedback({ok: true, text: 'ההזמנה המנורמלת הועתקה ללוח בתצורת קומקס.'});
                        });
                      }}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Copy className="h-4 w-4 shrink-0 text-[#475569]" aria-hidden="true" />
                      <span>העתק תצוגת קומקס</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
