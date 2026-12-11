import {
  AlertCircle,
  ArrowRight,
  BellOff,
  Calendar,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  MapPin,
  Mic,
  PanelLeftOpen,
  Send,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CalendarEventDoc, UnifiedChatSummary} from '../types/noaWorkspace';
import {
  ConversationStatus,
  MessageDeliveryStatus,
  WhatsAppMessage,
  WhatsAppTemplate,
} from '../types/whatsapp';

export interface UnifiedTimelineMessage extends WhatsAppMessage {
  mediaSummary?: string;
  origin?: 'firestore' | 'memory';
}

interface MessageThreadProps {
  chat: UnifiedChatSummary | null;
  messages: UnifiedTimelineMessage[];
  templates: WhatsAppTemplate[];
  isSending: boolean;
  sendError: string | null;
  bridgeReachable: boolean;
  deliveryChannel: 'meta' | 'bridge';
  onDeliveryChannelChange: (channel: 'meta' | 'bridge') => void;
  highlightedEvent: CalendarEventDoc | null;
  linkedEvents: CalendarEventDoc[];
  onClearHighlightedEvent: () => void;
  onOpenCalendarTab: () => void;
  onClearError: () => void;
  onSendText: (text: string) => Promise<void>;
  onSendTemplate: (template: WhatsAppTemplate, params: string[]) => Promise<void>;
  onStatusChange: (status: ConversationStatus) => void;
  onToggleMute: () => void;
  onHandoffToRami: () => void;
  onBackToList: () => void;
  onOpenDetails: () => void;
}

const MAPS_URL_REGEX = /(https?:\/\/(?:www\.)?(?:maps\.google\.com|google\.com\/maps|maps\.app\.goo\.gl)[^\s)]*)/i;

function renderStatusIcon(status: MessageDeliveryStatus) {
  switch (status) {
    case 'read':
      return <CheckCheck className="h-3.5 w-3.5 text-emerald-600" aria-label="נקרא" />;
    case 'delivered':
      return <CheckCheck className="h-3.5 w-3.5 text-slate-400" aria-label="נמסר" />;
    case 'sent':
      return <Check className="h-3.5 w-3.5 text-slate-400" aria-label="נשלח" />;
    case 'queued':
      return <Clock className="h-3.5 w-3.5 text-amber-600" aria-label="בתור מקומי" />;
    case 'failed':
      return <AlertCircle className="h-3.5 w-3.5 text-red-600" aria-label="שגיאת שליחה" />;
  }
}

function formatTemplatePreview(template: WhatsAppTemplate, params: string[]): string {
  let result = template.body;
  for (let i = 0; i < template.variablesCount; i++) {
    const val = params[i]?.trim() || `{{${i + 1}}}`;
    result = result.replace(`{{${i + 1}}}`, val);
  }
  return result;
}

function detectMessageKind(msg: UnifiedTimelineMessage): {
  isVoice: boolean;
  isImage: boolean;
  mapsUrl: string | null;
  isSystemMenu: boolean;
} {
  const t = msg.text || '';
  const sum = msg.mediaSummary || '';
  const isVoice = /🎤|\[תמלול|הקלטה קולית|ptt/i.test(`${t} ${sum}`);
  const isImage = /🖼️|\[פענוח תמונה|תמונה שצורפה/i.test(`${t} ${sum}`);
  const mapMatch = t.match(MAPS_URL_REGEX);
  const isSystemMenu = /ח\. סבן חומרי בניין.*בחר מסלול|השב בספרה 1, 2 או 3/i.test(t);
  return {
    isVoice,
    isImage,
    mapsUrl: mapMatch ? mapMatch[1] : null,
    isSystemMenu,
  };
}

const EVENT_STATUS_LABELS: Record<CalendarEventDoc['status'], string> = {
  scheduled: 'מתוכנן',
  confirmed: 'מאושר',
  completed: 'בוצע',
  cancelled: 'בוטל',
};

export const MessageThread: React.FC<MessageThreadProps> = ({
  chat,
  messages,
  templates,
  isSending,
  sendError,
  bridgeReachable,
  deliveryChannel,
  onDeliveryChannelChange,
  highlightedEvent,
  linkedEvents,
  onClearHighlightedEvent,
  onOpenCalendarTab,
  onClearError,
  onSendText,
  onSendTemplate,
  onStatusChange,
  onToggleMute,
  onHandoffToRami,
  onBackToList,
  onOpenDetails,
}) => {
  const [composerMode, setComposerMode] = useState<'text' | 'template'>('text');
  const [draftText, setDraftText] = useState('');
  const [selectedTemplateName, setSelectedTemplateName] = useState(
    templates[0]?.name || '__custom__',
  );
  const [customTemplateName, setCustomTemplateName] = useState('hello_world');
  const [customLanguageCode, setCustomLanguageCode] = useState('en_US');
  const [templateParams, setTemplateParams] = useState<string[]>(
    templates[0]?.sampleParams || [],
  );
  const timelineEndRef = useRef<HTMLDivElement>(null);

  const isCustomTemplate = selectedTemplateName === '__custom__' || templates.length === 0;
  const selectedTemplate: WhatsAppTemplate = isCustomTemplate
    ? {
        name: customTemplateName.trim() || 'hello_world',
        displayName: customTemplateName.trim() || 'תבנית מותאמת אישית',
        category: 'UTILITY',
        language: customLanguageCode.trim() || 'en_US',
        body: `תבנית ${customTemplateName.trim() || 'hello_world'} (${customLanguageCode.trim() || 'en_US'})`,
        variablesCount: 0,
        sampleParams: [],
      }
    : templates.find((t) => t.name === selectedTemplateName) || templates[0];

  useEffect(() => {
    if (templates.length === 0) {
      setSelectedTemplateName('__custom__');
    } else if (
      selectedTemplateName !== '__custom__' &&
      !templates.some((t) => t.name === selectedTemplateName)
    ) {
      setSelectedTemplateName(templates[0].name);
      setTemplateParams([...templates[0].sampleParams]);
    }
  }, [templates, selectedTemplateName]);

  const canSendFreeText = Boolean(chat && (chat.windowOpen || deliveryChannel === 'bridge'));

  useEffect(() => {
    if (chat && !chat.windowOpen && deliveryChannel !== 'bridge') {
      setComposerMode('template');
    } else {
      setComposerMode('text');
    }
  }, [chat?.key, chat?.windowOpen, deliveryChannel]);

  useEffect(() => {
    timelineEndRef.current?.scrollIntoView({behavior: 'smooth'});
  }, [messages.length, chat?.key]);

  const bannerEvent = useMemo(() => {
    if (highlightedEvent) return highlightedEvent;
    return linkedEvents.find((e) => e.status === 'scheduled' || e.status === 'confirmed') || null;
  }, [highlightedEvent, linkedEvents]);

  const handleTemplateSelect = (name: string) => {
    setSelectedTemplateName(name);
    if (name === '__custom__') {
      setTemplateParams([]);
      return;
    }
    const tpl = templates.find((t) => t.name === name);
    setTemplateParams(tpl ? [...tpl.sampleParams] : []);
  };

  const handleSubmitText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftText.trim();
    if (!trimmed || isSending) return;
    setDraftText('');
    await onSendText(trimmed);
  };

  const handleSubmitTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTemplate || isSending) return;
    await onSendTemplate(selectedTemplate, templateParams);
  };

  if (!chat) {
    return (
      <section className="flex flex-1 flex-col items-center justify-center bg-slate-50 p-8 text-center">
        <p className="font-[family-name:var(--font-display)] text-base font-semibold text-slate-900">
          בחר שיחה בקנבס של נועה AI
        </p>
        <p className="mt-1.5 max-w-sm text-sm text-slate-500">
          כאן מוצגים תמלולי הקלטות קוליות, פענוחי תמונות, מיקומי שטח וזיכרון לקוח מבודד בין עסקי לאישי.
        </p>
      </section>
    );
  }

  const safetyLocked = chat.isHarel || chat.isGroupBlocked;

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-[#F4F6F4]">
      {/* Chat Header */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBackToList}
            aria-label="חזרה לרשימת השיחות"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 lg:hidden shrink-0"
          >
            <ArrowRight className="h-4 w-4" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate font-[family-name:var(--font-display)] text-sm font-semibold text-slate-900">
                {chat.contactName}
              </h2>
              <span className="text-xs text-slate-300" aria-hidden="true">
                ·
              </span>
              <span dir="ltr" className="font-mono text-xs text-slate-500 tabular-nums truncate">
                {chat.displayPhone}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              <span className={chat.scope === 'personal' ? 'font-medium text-amber-800' : 'text-slate-600'}>
                {chat.isMom ? 'מעגל משפחה מבודד' : chat.scope === 'personal' ? 'מעגל אישי מבודד' : 'לקוח ח. סבן (עסקי)'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={chat.isMuted ? 'font-medium text-slate-600' : chat.windowOpen ? 'text-emerald-700' : 'text-amber-700'}>
                {chat.isMuted ? 'נועה מושתקת לשיחה זו' : chat.windowExpiresLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-400">{chat.sourceLabel}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!safetyLocked && (
            <>
              <button
                type="button"
                onClick={onToggleMute}
                title={chat.isMuted ? 'בטל השתקה זמנית לשיחה' : 'השתקה זמנית לשיחה'}
                className={`hidden sm:inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  chat.isMuted
                    ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{chat.isMuted ? 'בטל השתקה' : 'השתק שיחה'}</span>
              </button>

              <button
                type="button"
                onClick={onHandoffToRami}
                className="hidden md:inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <UserCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                <span>העבר לראמי</span>
              </button>
            </>
          )}

          {chat.conversationId && (
            <>
              <label htmlFor="conv-status-select" className="sr-only">
                סטטוס שיחה
              </label>
              <select
                id="conv-status-select"
                value={chat.conversationStatus}
                onChange={(e) => onStatusChange(e.target.value as ConversationStatus)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
              >
                <option value="open">פתוח</option>
                <option value="pending">בטיפול / ממתין</option>
                <option value="closed">בוצע / סגור</option>
              </select>
            </>
          )}

          <button
            type="button"
            onClick={onOpenDetails}
            aria-label="זיכרון לקוח ופעולות מהירות"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 xl:hidden whitespace-nowrap shrink-0"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            <span>זיכרון</span>
          </button>
        </div>
      </div>

      {/* Highlighted Meeting Context Banner (from Rami's Calendar) */}
      {bannerEvent && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 text-xs ${
            highlightedEvent
              ? 'border-emerald-200 bg-emerald-50/90 text-emerald-950'
              : 'border-slate-200 bg-white text-slate-800'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Calendar className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-slate-900">
                  {highlightedEvent ? 'פגישה מיומן ראמי:' : 'פגישה קרובה ביומן:'} {bannerEvent.title}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-700">
                  {bannerEvent.date} · {bannerEvent.startTime}–{bannerEvent.endTime}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-emerald-800">
                  {EVENT_STATUS_LABELS[bannerEvent.status]}
                </span>
              </div>
              {(bannerEvent.location || bannerEvent.notes) && (
                <p className="mt-0.5 truncate text-[11px] text-slate-600">
                  {[bannerEvent.location, bannerEvent.notes].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenCalendarTab}
              className="text-xs font-medium text-emerald-800 underline-offset-2 hover:underline whitespace-nowrap"
            >
              פתח ביומן ראמי
            </button>
            {highlightedEvent && (
              <button
                type="button"
                onClick={onClearHighlightedEvent}
                aria-label="סגירת הדגשת פגישה"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-emerald-800 hover:bg-emerald-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Safety lock banner for Harel or blocked groups */}
      {safetyLocked && (
        <div
          role="alert"
          className="flex items-center gap-2.5 border-b border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-900"
        >
          <ShieldAlert className="h-4 w-4 text-red-600 shrink-0" aria-hidden="true" />
          <span>
            {chat.isGroupBlocked
              ? 'חסימת קבוצה הרמטית פעילה (@g.us) — שליחה ומענה אוטומטי חסומים לחלוטין.'
              : 'חסימת בטיחות פעילה עבור איש קשר זה (הראל) — נועה אינה עונה והשליחה מהקנבס נעולה.'}
          </span>
        </div>
      )}

      {/* Message Timeline */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          {messages.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-900">אין עדיין היסטוריית הודעות לשיחה זו</p>
              <p className="mt-1 text-xs text-slate-500">
                ניתן לשלוח הודעה דרך הערוץ הפעיל או תבנית Meta מאושרת, והתור יישמר מיד בזיכרון האישי/עסקי.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isOutbound = msg.direction === 'outbound';
              const meta = detectMessageKind(msg);
              const cleanedText = meta.mapsUrl
                ? msg.text.replace(meta.mapsUrl, '').trim()
                : msg.text;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isOutbound ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed sm:max-w-[78%] ${
                      meta.isSystemMenu
                        ? 'border border-slate-200 bg-slate-100/90 text-slate-800'
                        : isOutbound
                          ? 'border border-emerald-200/90 bg-[#E7F6EC] text-slate-900'
                          : 'border border-slate-200 bg-white text-slate-900'
                    }`}
                  >
                    {msg.type === 'template' && msg.templateName && (
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                        <FileText className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        <span>תבנית Meta: {msg.templateName}</span>
                      </div>
                    )}

                    {meta.isVoice && (
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800">
                        <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>תמלול הקלטה קולית (Gemini)</span>
                      </div>
                    )}

                    {meta.isImage && (
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                        <ImageIcon className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        <span>פענוח תמונה מהשטח (Gemini)</span>
                      </div>
                    )}

                    {cleanedText && (
                      <p className="whitespace-pre-wrap break-words">{cleanedText}</p>
                    )}

                    {meta.mapsUrl && (
                      <a
                        href={meta.mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-50"
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                          <span className="truncate">פתיחת מיקום ב-Google Maps</span>
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </a>
                    )}

                    <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-slate-500 tabular-nums">
                      <span className="text-[10px] text-slate-400">
                        {msg.origin === 'memory'
                          ? 'זיכרון נועה'
                          : isOutbound
                            ? 'נועה / צוות'
                            : chat.contactName}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span>{msg.timestamp}</span>
                        {isOutbound && renderStatusIcon(msg.status)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={timelineEndRef} />
        </div>
      </div>

      {/* Error banner */}
      {sendError && (
        <div
          role="alert"
          className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 sm:mx-6"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{sendError}</span>
          </div>
          <button
            type="button"
            onClick={onClearError}
            className="font-medium text-red-900 underline whitespace-nowrap shrink-0"
          >
            סגור
          </button>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-slate-200 bg-white p-4">
        <div className="mx-auto max-w-2xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setComposerMode('text')}
                disabled={!canSendFreeText || safetyLocked}
                className={`min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  composerMode === 'text'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 disabled:opacity-45'
                }`}
              >
                הודעה חופשית
              </button>
              <button
                type="button"
                onClick={() => setComposerMode('template')}
                disabled={safetyLocked}
                className={`min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  composerMode === 'template'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 disabled:opacity-45'
                }`}
              >
                תבנית Meta מאושרת
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">ערוץ שליחה:</span>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => onDeliveryChannelChange('meta')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    deliveryChannel === 'meta'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Cloud API
                </button>
                <button
                  type="button"
                  onClick={() => onDeliveryChannelChange('bridge')}
                  disabled={!bridgeReachable}
                  title={
                    bridgeReachable
                      ? 'שליחה ישירה דרך שרת noa_server_2.mjs המקומי'
                      : 'שרת מקומי לא מחובר כרגע'
                  }
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    deliveryChannel === 'bridge'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 disabled:opacity-40'
                  }`}
                >
                  שרת מקומי
                </button>
              </div>
            </div>
          </div>

          {composerMode === 'text' ? (
            <form onSubmit={handleSubmitText} className="flex items-end gap-2">
              <textarea
                rows={2}
                value={draftText}
                disabled={safetyLocked}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmitText(e);
                  }
                }}
                placeholder={
                  safetyLocked
                    ? 'השליחה חסומה מטעמי בטיחות'
                    : 'כתוב הודעת WhatsApp... (Enter לשליחה, Shift+Enter לשורה חדשה)'
                }
                aria-label="תוכן הודעה לשליחה"
                className="min-h-[44px] flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!draftText.trim() || isSending || safetyLocked}
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>{isSending ? 'שולח...' : 'שלח'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleSubmitTemplate} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="template-picker"
                    className="mb-1 block text-xs font-medium text-slate-600"
                  >
                    בחר תבנית
                  </label>
                  <select
                    id="template-picker"
                    value={selectedTemplateName}
                    onChange={(e) => handleTemplateSelect(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                  >
                    {templates.map((tpl) => (
                      <option key={`${tpl.name}-${tpl.language}`} value={tpl.name}>
                        {tpl.displayName} ({tpl.language})
                      </option>
                    ))}
                    <option value="__custom__">הזנת שם תבנית ושפה ידנית...</option>
                  </select>
                </div>

                {isCustomTemplate && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="custom-tpl-name" className="mb-1 block text-xs font-medium text-slate-600">
                        שם תבנית ב-Meta
                      </label>
                      <input
                        id="custom-tpl-name"
                        type="text"
                        dir="ltr"
                        value={customTemplateName}
                        onChange={(e) => setCustomTemplateName(e.target.value)}
                        placeholder="hello_world"
                        className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="custom-tpl-lang" className="mb-1 block text-xs font-medium text-slate-600">
                        קוד שפה
                      </label>
                      <input
                        id="custom-tpl-lang"
                        type="text"
                        dir="ltr"
                        value={customLanguageCode}
                        onChange={(e) => setCustomLanguageCode(e.target.value)}
                        placeholder="en_US / he"
                        className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {!isCustomTemplate && selectedTemplate && selectedTemplate.variablesCount > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    {Array.from({length: selectedTemplate.variablesCount}).map((_, idx) => (
                      <div key={idx}>
                        <label
                          htmlFor={`tpl-param-${idx}`}
                          className="mb-1 block text-xs font-medium text-slate-600"
                        >
                          משתנה {`{{${idx + 1}}}`}
                        </label>
                        <input
                          id={`tpl-param-${idx}`}
                          type="text"
                          value={templateParams[idx] || ''}
                          onChange={(e) => {
                            const next = [...templateParams];
                            next[idx] = e.target.value;
                            setTemplateParams(next);
                          }}
                          className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {selectedTemplate && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs leading-relaxed text-slate-700">
                    {formatTemplatePreview(selectedTemplate, templateParams)}
                  </p>
                  <button
                    type="submit"
                    disabled={isSending || safetyLocked}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isSending ? 'שולח תבנית...' : 'שלח תבנית'}</span>
                  </button>
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </section>
  );
};
