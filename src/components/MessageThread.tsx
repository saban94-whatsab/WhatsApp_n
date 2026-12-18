import {
  AlertCircle,
  ArrowRight,
  BellOff,
  Calendar,
  Check,
  CheckCheck,
  Clock,
  Cloud,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  MapPin,
  Mic,
  Package,
  PanelLeftOpen,
  RefreshCw,
  Send,
  Server,
  ShieldAlert,
  UserCheck,
  X,
  ZoomIn,
} from 'lucide-react';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {toDirectMediaUrl} from '../data/noaServerDefaults';
import {CalendarEventDoc, DeliveryChannelMode, UnifiedChatSummary} from '../types/noaWorkspace';
import {ContactAvatar} from './ContactAvatar';
import {
  ConversationStatus,
  MessageDeliveryStatus,
  ProductCardPayload,
  WhatsAppMessage,
  WhatsAppTemplate,
} from '../types/whatsapp';

export interface UnifiedTimelineMessage extends WhatsAppMessage {
  mediaSummary?: string;
  origin?: 'firestore' | 'memory' | 'optimistic' | 'local_bridge';
  timestampMs?: number;
}

interface MessageThreadProps {
  chat: UnifiedChatSummary | null;
  messages: UnifiedTimelineMessage[];
  templates: WhatsAppTemplate[];
  isSending: boolean;
  sendError: string | null;
  isLoadingHistory?: boolean;
  bridgeStreamConnected?: boolean;
  bridgeReachable: boolean;
  bridgeIsNoaReady: boolean;
  bridgeUrlResolved: string;
  bridgeStatusError?: string;
  isRefreshingBridge: boolean;
  onRefreshBridge: () => void;
  onUpdateBridgeUrl: (url: string) => Promise<void>;
  deliveryChannel: DeliveryChannelMode;
  onDeliveryChannelChange: (channel: DeliveryChannelMode) => void;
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

function normalizeSafeImageSrc(raw?: string, mimeType?: string): string | null {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(value)) {
    return value;
  }
  if (/^blob:/i.test(value) || value.startsWith('/')) {
    return value;
  }
  if (/^https?:\/\//i.test(value)) {
    return toDirectMediaUrl(value);
  }
  // Support raw base64 payload without data URI prefix
  const compact = value.replace(/\s+/g, '');
  if (compact.length >= 64 && /^[A-Za-z0-9+/=]+$/.test(compact)) {
    const safeMime =
      mimeType && /^image\/[a-z0-9.+-]+$/i.test(mimeType.trim())
        ? mimeType.trim()
        : 'image/jpeg';
    return `data:${safeMime};base64,${compact}`;
  }
  return null;
}

function resolveBubbleMedia(msg: UnifiedTimelineMessage): {
  imageSrc: string | null;
  altText: string;
  caption: string;
  productCard: ProductCardPayload | null;
} {
  const card = msg.productCard || null;
  const att = msg.attachment || null;
  const mime = msg.mimeType || card?.mimeType || att?.mimeType;

  const rawCandidate =
    msg.imageUrl ||
    msg.mediaUrl ||
    card?.imageUrl ||
    card?.mediaUrl ||
    card?.base64 ||
    att?.imageUrl ||
    att?.mediaUrl ||
    att?.url ||
    att?.base64 ||
    msg.base64;

  const imageSrc = normalizeSafeImageSrc(rawCandidate, mime);
  const altText =
    card?.title ||
    card?.name ||
    att?.filename ||
    msg.caption?.slice(0, 80) ||
    'תמונה מצורפת בשיחה';
  const caption = String(msg.caption || card?.caption || att?.caption || '').trim();

  return {
    imageSrc,
    altText,
    caption,
    productCard: card,
  };
}

function renderStatusIcon(status: MessageDeliveryStatus) {
  switch (status) {
    case 'read':
      return <CheckCheck className="h-3.5 w-3.5 text-emerald-600" aria-label="נקרא" />;
    case 'delivered':
      return <CheckCheck className="h-3.5 w-3.5 text-slate-400" aria-label="נמסר" />;
    case 'sent':
      return <Check className="h-3.5 w-3.5 text-emerald-700" aria-label="נשלח" />;
    case 'queued':
      return <Clock className="h-3.5 w-3.5 text-amber-600" aria-label="שולח" />;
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
  isImageDecode: boolean;
  mapsUrl: string | null;
  isSystemMenu: boolean;
} {
  const t = msg.text || '';
  const sum = msg.mediaSummary || '';
  const isVoice = /🎤|\[תמלול|הקלטה קולית|ptt/i.test(`${t} ${sum}`);
  const isImageDecode = /\[פענוח תמונה|תמונה שצורפה/i.test(`${t} ${sum}`);
  const mapMatch = t.match(MAPS_URL_REGEX);
  const isSystemMenu = /ח\. סבן חומרי בניין.*בחר מסלול|השב בספרה 1, 2(?:, 3 או 4| או 3)|מוקדי קשר וחיוג — ח\. סבן/i.test(t);
  return {
    isVoice,
    isImageDecode,
    mapsUrl: mapMatch ? mapMatch[1] : null,
    isSystemMenu,
  };
}

interface LightboxPayload {
  src: string;
  alt: string;
  caption?: string;
  productTitle?: string;
}

interface BubbleImagePreviewProps {
  src: string;
  alt: string;
  caption?: string;
  productTitle?: string;
  onZoom: (payload: LightboxPayload) => void;
}

const BubbleImagePreview: React.FC<BubbleImagePreviewProps> = ({
  src,
  alt,
  caption,
  productTitle,
  onZoom,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  // Zero broken-image icon: silently collapse when image fails to load
  if (!src || failed) return null;

  return (
    <div className="group relative mb-2 overflow-hidden rounded-lg border border-black/8 bg-slate-100">
      <button
        type="button"
        onClick={() => onZoom({src, alt, caption, productTitle})}
        aria-label={`הגדל תמונה: ${alt}`}
        className="block w-full cursor-zoom-in text-right focus-visible:outline-2 focus-visible:outline-emerald-600"
      >
        <img
          src={src}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="max-h-72 w-full object-cover transition-transform duration-200 group-hover:scale-[1.015]"
        />
        <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md bg-slate-900/75 px-2 py-1 text-[11px] font-medium text-white opacity-90 transition-opacity group-hover:opacity-100">
          <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          <span>הגדל</span>
        </span>
      </button>
    </div>
  );
};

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
  isLoadingHistory = false,
  bridgeStreamConnected = false,
  bridgeReachable,
  bridgeIsNoaReady,
  bridgeUrlResolved,
  bridgeStatusError,
  isRefreshingBridge,
  onRefreshBridge,
  onUpdateBridgeUrl,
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
  const [lightboxImage, setLightboxImage] = useState<LightboxPayload | null>(null);
  const [isEditingBridgeUrl, setIsEditingBridgeUrl] = useState(false);
  const [bridgeUrlDraft, setBridgeUrlDraft] = useState(bridgeUrlResolved);
  const [isSavingBridgeUrl, setIsSavingBridgeUrl] = useState(false);
  const [copiedTunnelCmd, setCopiedTunnelCmd] = useState(false);
  const timelineEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isEditingBridgeUrl) {
      setBridgeUrlDraft(bridgeUrlResolved);
    }
  }, [bridgeUrlResolved, isEditingBridgeUrl]);

  const handleSaveBridgeUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingBridgeUrl(true);
    try {
      await onUpdateBridgeUrl(bridgeUrlDraft);
      setIsEditingBridgeUrl(false);
    } finally {
      setIsSavingBridgeUrl(false);
    }
  };

  const handleCopyTunnelCommand = () => {
    const cmd = 'npx cloudflared tunnel --url http://localhost:3001';
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(cmd).then(() => {
        setCopiedTunnelCmd(true);
        setTimeout(() => setCopiedTunnelCmd(false), 2000);
      });
    }
  };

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

  useEffect(() => {
    if (!lightboxImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxImage]);

  const effectiveRoute: 'local' | 'cloud' =
    deliveryChannel === 'local'
      ? 'local'
      : deliveryChannel === 'auto' && bridgeReachable
        ? 'local'
        : 'cloud';

  const canSendFreeText = Boolean(chat && (chat.windowOpen || effectiveRoute === 'local'));

  useEffect(() => {
    if (chat && !chat.windowOpen && effectiveRoute !== 'local') {
      setComposerMode('template');
    } else {
      setComposerMode('text');
    }
  }, [chat?.key, chat?.windowOpen, effectiveRoute]);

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
          כאן מוצגים תמונות מוצרים, תמלולי הקלטות קוליות, מיקומי שטח וזיכרון לקוח מבודד בין עסקי לאישי.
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

          <ContactAvatar
            name={chat.contactName}
            avatarUrl={chat.avatarUrl}
            sizeClass="h-10 w-10 text-xs"
          />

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
              {bridgeStreamConnected && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-emerald-700">שידור חי בזמן אמת</span>
                </>
              )}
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
              : 'חסימת בטיחות נעולה (חוק ברזל) פעילה עבור מספר זה — נועה אינה עונה והשליחה מהקנבס נעולה.'}
          </span>
        </div>
      )}

      {/* Message Timeline */}
      <div dir="rtl" className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          {messages.length === 0 && isLoadingHistory ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-900">טוען היסטוריית הודעות מהשרת המקומי...</p>
              <p className="mt-1 text-xs text-slate-500">
                מאחזר הודעות קודמות ומסנכרן זרם חי עבור שיחה זו.
              </p>
            </div>
          ) : messages.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-900">אין עדיין היסטוריית הודעות לשיחה זו</p>
              <p className="mt-1 text-xs text-slate-500">
                ניתן לשלוח הודעה דרך השרת המקומי או Cloud API, וההיסטוריה תתעדכן מיד בבועת השיחה.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isOutbound = msg.direction === 'outbound';
              const meta = detectMessageKind(msg);
              const media = resolveBubbleMedia(msg);
              const rawDisplayText = media.caption || msg.text || '';
              const cleanedText = meta.mapsUrl
                ? rawDisplayText.replace(meta.mapsUrl, '').trim()
                : rawDisplayText;
              const secondaryText =
                media.caption && msg.text && msg.text.trim() !== media.caption.trim()
                  ? (meta.mapsUrl ? msg.text.replace(meta.mapsUrl, '').trim() : msg.text.trim())
                  : '';
              const cardTitle = media.productCard?.title || media.productCard?.name || '';
              const cardMetaParts = media.productCard
                ? [
                    media.productCard.sku ? `מק"ט ${media.productCard.sku}` : '',
                    media.productCard.pkg || media.productCard.unit || '',
                    media.productCard.weight || '',
                    media.productCard.price || '',
                  ].filter(Boolean)
                : [];

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isOutbound ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed sm:max-w-[78%] ${
                      msg.status === 'failed'
                        ? 'border border-red-200 bg-red-50/70 text-slate-900'
                        : meta.isSystemMenu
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

                    {meta.isImageDecode && !media.imageSrc && (
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                        <ImageIcon className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        <span>פענוח תמונה מהשטח (Gemini)</span>
                      </div>
                    )}

                    {/* Bubble image (attachment / imageUrl / mediaUrl / base64 / productCard) with silent onError fallback */}
                    {media.imageSrc && (
                      <BubbleImagePreview
                        src={media.imageSrc}
                        alt={media.altText}
                        caption={cleanedText || undefined}
                        productTitle={cardTitle || undefined}
                        onZoom={setLightboxImage}
                      />
                    )}

                    {/* Product card structured header when productCard exists */}
                    {media.productCard && (cardTitle || cardMetaParts.length > 0) && (
                      <div className="mb-1.5 border-b border-black/8 pb-1.5">
                        {cardTitle && (
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                            <Package className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                            <span>{cardTitle}</span>
                          </div>
                        )}
                        {cardMetaParts.length > 0 && (
                          <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
                            {cardMetaParts.join(' · ')}
                          </p>
                        )}
                      </div>
                    )}

                    {cleanedText && (
                      <p dir="auto" className="whitespace-pre-wrap break-words text-start">{cleanedText}</p>
                    )}

                    {secondaryText && (
                      <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-start text-xs text-slate-700">
                        {secondaryText}
                      </p>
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

                    {msg.status === 'failed' && msg.errorMessage && (
                      <div className="mt-2 flex items-start gap-1.5 rounded-md border border-red-200 bg-white/90 px-2.5 py-1.5 text-[11px] text-red-700">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
                        <span className="break-words">{msg.errorMessage}</span>
                      </div>
                    )}

                    <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-slate-500 tabular-nums">
                      <span className="text-[10px] text-slate-500">
                        {msg.origin === 'local_bridge'
                          ? isOutbound
                            ? 'נועה · שרת מקומי'
                            : chat.contactName
                          : msg.origin === 'memory'
                            ? isOutbound
                              ? 'זיכרון נועה'
                              : chat.contactName
                            : isOutbound
                              ? msg.deliveryChannelUsed === 'local'
                                ? 'נועה · שרת מקומי'
                                : msg.deliveryChannelUsed === 'cloud'
                                  ? 'נועה · Cloud API'
                                  : 'נועה / צוות'
                              : chat.contactName}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {isOutbound && msg.status === 'queued' && (
                          <span className="text-[10px] text-amber-700">שולח...</span>
                        )}
                        {isOutbound && msg.status === 'failed' && (
                          <span className="text-[10px] font-medium text-red-700">נכשל</span>
                        )}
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
          className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 sm:mx-6"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span className="break-words leading-relaxed">{sendError}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {effectiveRoute === 'local' && (
              <>
                <button
                  type="button"
                  onClick={() => setIsEditingBridgeUrl(true)}
                  className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-900 hover:bg-red-100 whitespace-nowrap"
                >
                  הגדר כתובת HTTPS
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDeliveryChannelChange('cloud');
                    onClearError();
                  }}
                  className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  עבור ל-Cloud API
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClearError}
              className="font-medium text-red-900 underline whitespace-nowrap"
            >
              סגור
            </button>
          </div>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-slate-200 bg-white p-4">
        <div className="mx-auto max-w-2xl space-y-2.5">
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
              <span className="text-slate-500 whitespace-nowrap">ערוץ שליחה:</span>
              <div
                role="radiogroup"
                aria-label="בחירת ערוץ שליחה"
                className="inline-flex rounded-lg bg-slate-100 p-0.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={deliveryChannel === 'auto'}
                  onClick={() => onDeliveryChannelChange('auto')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    deliveryChannel === 'auto'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  אוטומטי
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={deliveryChannel === 'local'}
                  onClick={() => onDeliveryChannelChange('local')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    deliveryChannel === 'local'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Server className="h-3 w-3" aria-hidden="true" />
                  <span>שרת מקומי</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={deliveryChannel === 'cloud'}
                  onClick={() => onDeliveryChannelChange('cloud')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    deliveryChannel === 'cloud'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Cloud className="h-3 w-3" aria-hidden="true" />
                  <span>Cloud API</span>
                </button>
              </div>
            </div>
          </div>

          {/* Live Routing Status Strip (clean unboxed text metadata with explicit status label) */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 py-1.5 text-[11px] text-slate-600">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {effectiveRoute === 'local' ? (
                <>
                  <Server
                    className={`h-3.5 w-3.5 shrink-0 ${
                      bridgeReachable ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="font-medium text-slate-800">
                    {deliveryChannel === 'auto' ? 'אוטומטי ← שרת מקומי' : 'מנותב לשרת מקומי'}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span dir="ltr" className="font-mono text-[11px] text-slate-500 truncate max-w-[230px]">
                    {bridgeUrlResolved}/api/send
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span
                    className={
                      bridgeReachable
                        ? bridgeIsNoaReady
                          ? 'font-medium text-emerald-700'
                          : 'font-medium text-amber-700'
                        : 'font-medium text-red-700'
                    }
                  >
                    {bridgeReachable
                      ? bridgeIsNoaReady
                        ? 'מחובר (WhatsApp מוכן)'
                        : 'מחובר (ממתין לסריקת QR)'
                      : 'השרת לא מגיב כרגע'}
                  </span>
                </>
              ) : (
                <>
                  <Cloud className="h-3.5 w-3.5 shrink-0 text-slate-600" aria-hidden="true" />
                  <span className="font-medium text-slate-800">
                    {deliveryChannel === 'auto' ? 'אוטומטי ← Cloud API' : 'מנותב ל-Cloud API'}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="text-slate-500">
                    {bridgeReachable
                      ? 'שרת מקומי זמין למעבר מיידי'
                      : bridgeStatusError
                        ? `שרת מקומי לא זמין (${bridgeUrlResolved}) · ${bridgeStatusError}`
                        : `שרת מקומי לא זמין (${bridgeUrlResolved})`}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setIsEditingBridgeUrl((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-emerald-700 whitespace-nowrap shrink-0"
              >
                <Link2 className="h-3 w-3" aria-hidden="true" />
                <span>{isEditingBridgeUrl ? 'סגור עריכה' : 'הגדר כתובת'}</span>
              </button>

              <button
                type="button"
                onClick={onRefreshBridge}
                disabled={isRefreshingBridge}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isRefreshingBridge ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isRefreshingBridge ? 'בודק...' : 'בדוק שרת מקומי'}</span>
              </button>
            </div>
          </div>

          {/* Inline Bridge URL Quick Configurator */}
          {isEditingBridgeUrl && (
            <form
              onSubmit={handleSaveBridgeUrl}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="inline-bridge-url"
                  className="font-medium text-slate-800"
                >
                  כתובת השרת המקומי (NOA_PUBLIC_URL / Tunnel HTTPS)
                </label>
                <button
                  type="button"
                  onClick={handleCopyTunnelCommand}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
                >
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {copiedTunnelCmd
                      ? 'הועתק!'
                      : 'העתק פקודת מנהרת HTTPS (cloudflared)'}
                  </span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="inline-bridge-url"
                  type="text"
                  dir="ltr"
                  value={bridgeUrlDraft}
                  onChange={(e) => setBridgeUrlDraft(e.target.value)}
                  placeholder="https://xxxx.trycloudflare.com או http://localhost:3001"
                  className="h-9 min-w-[220px] flex-1 rounded-md border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isSavingBridgeUrl}
                  className="h-9 rounded-md bg-emerald-700 px-3.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isSavingBridgeUrl ? 'שומר ובודק...' : 'שמור ובדוק חיבור'}
                </button>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                מעמוד HTTPS הדפדפן חוסם לרוב גישה ל-<span dir="ltr" className="font-mono">http://localhost:3001</span>. הרץ במחשב שלך{' '}
                <span dir="ltr" className="font-mono text-slate-700">
                  npx cloudflared tunnel --url http://localhost:3001
                </span>{' '}
                והדבק כאן את כתובת ה-<span dir="ltr" className="font-mono">https://</span> שמתקבלת (או הורד מחדש את <span dir="ltr" className="font-mono">noa_server_2.mjs</span> המעודכן עם תמיכת PNA).
              </p>
            </form>
          )}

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
                    : effectiveRoute === 'local'
                      ? 'כתוב הודעה לשליחה דרך השרת המקומי... (Enter לשליחה)'
                      : 'כתוב הודעת WhatsApp דרך Cloud API... (Enter לשליחה)'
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

      {/* Lightbox Modal for Bubble Images */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.productTitle || lightboxImage.alt}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-white/10 bg-slate-900 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
              <p className="truncate text-sm font-medium text-white">
                {lightboxImage.productTitle || lightboxImage.alt}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                {/^https?:\/\//i.test(lightboxImage.src) && (
                  <a
                    href={lightboxImage.src}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 px-2.5 text-xs font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>פתח מקור</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  aria-label="סגירת תצוגת תמונה"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 text-slate-200 hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-1 items-center justify-center overflow-auto bg-black/40 p-4">
              <img
                src={lightboxImage.src}
                alt={lightboxImage.alt}
                referrerPolicy="no-referrer"
                className="max-h-[70vh] max-w-full rounded-lg object-contain"
              />
            </div>

            {lightboxImage.caption && (
              <div className="border-t border-white/10 px-4 py-3 text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">
                {lightboxImage.caption}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
