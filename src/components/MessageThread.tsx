import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCheck,
  Clock,
  FileText,
  PanelLeftOpen,
  Send,
} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {
  ConversationStatus,
  MessageDeliveryStatus,
  WhatsAppConversation,
  WhatsAppTemplate,
} from '../types/whatsapp';

interface MessageThreadProps {
  conversation: WhatsAppConversation | null;
  templates: WhatsAppTemplate[];
  isSending: boolean;
  sendError: string | null;
  onClearError: () => void;
  onSendText: (text: string) => Promise<void>;
  onSendTemplate: (template: WhatsAppTemplate, params: string[]) => Promise<void>;
  onStatusChange: (status: ConversationStatus) => void;
  onBackToList: () => void;
  onOpenDetails: () => void;
}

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

export const MessageThread: React.FC<MessageThreadProps> = ({
  conversation,
  templates,
  isSending,
  sendError,
  onClearError,
  onSendText,
  onSendTemplate,
  onStatusChange,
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

  useEffect(() => {
    if (conversation && !conversation.windowOpen) {
      setComposerMode('template');
    } else {
      setComposerMode('text');
    }
  }, [conversation?.id, conversation?.windowOpen]);

  useEffect(() => {
    timelineEndRef.current?.scrollIntoView({behavior: 'smooth'});
  }, [conversation?.messages.length]);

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

  if (!conversation) {
    return (
      <section className="flex flex-1 flex-col items-center justify-center bg-slate-50 p-8 text-center">
        <p className="text-base font-semibold text-slate-900">בחר שיחה לצפייה בזרימת ההודעות</p>
        <p className="mt-1.5 max-w-sm text-sm text-slate-500">
          כל שיחה מחוברת ל-Meta WhatsApp Cloud API ומציגה סטטוס מסירה וחלון 24 שעות בזמן אמת.
        </p>
      </section>
    );
  }

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-slate-50">
      {/* Header */}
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
              <h2 className="truncate text-sm font-semibold text-slate-900">
                {conversation.contactName}
              </h2>
              <span className="text-xs text-slate-400" aria-hidden="true">
                ·
              </span>
              <span dir="ltr" className="font-mono text-xs text-slate-500 tabular-nums truncate">
                {conversation.phone}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
              <Clock
                className={`h-3.5 w-3.5 shrink-0 ${
                  conversation.windowOpen ? 'text-emerald-600' : 'text-amber-600'
                }`}
                aria-hidden="true"
              />
              <span className={conversation.windowOpen ? 'text-emerald-700' : 'text-amber-700'}>
                {conversation.windowExpiresLabel}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="conv-status-select" className="sr-only">
            סטטוס שיחה
          </label>
          <select
            id="conv-status-select"
            value={conversation.status}
            onChange={(e) => onStatusChange(e.target.value as ConversationStatus)}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
          >
            <option value="open">סטטוס: פתוח</option>
            <option value="pending">סטטוס: ממתין</option>
            <option value="closed">סטטוס: סגור</option>
          </select>

          <button
            type="button"
            onClick={onOpenDetails}
            aria-label="פרטי שיחה וסטטוס שליחה"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 xl:hidden whitespace-nowrap shrink-0"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            <span>פרטים</span>
          </button>
        </div>
      </div>

      {/* Message Timeline */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          {conversation.messages.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-900">אין עדיין הודעות בשיחה זו</p>
              <p className="mt-1 text-xs text-slate-500">
                שלח הודעת תבנית מאושרת כדי לפתוח שיחה ראשונית מול הלקוח.
              </p>
            </div>
          ) : (
            conversation.messages.map((msg) => {
              const isOutbound = msg.direction === 'outbound';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isOutbound ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed sm:max-w-[75%] ${
                      isOutbound
                        ? 'border border-emerald-200/80 bg-emerald-50/70 text-slate-900'
                        : 'border border-slate-200 bg-white text-slate-900'
                    }`}
                  >
                    {msg.type === 'template' && msg.templateName && (
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                        <FileText className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        <span>תבנית Meta: {msg.templateName}</span>
                      </div>
                    )}

                    <p className="whitespace-pre-wrap break-words">{msg.text}</p>

                    <div className="mt-2 flex items-center justify-end gap-1.5 text-[11px] text-slate-500 tabular-nums">
                      <span>{msg.timestamp}</span>
                      {isOutbound && renderStatusIcon(msg.status)}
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
                disabled={!conversation.windowOpen}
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
                className={`min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  composerMode === 'template'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                תבנית Meta מאושרת
              </button>
            </div>

            {!conversation.windowOpen && (
              <span className="text-xs text-amber-700">
                חלון 24 השעות סגור — ניתן לשלוח תבנית מאושרת בלבד
              </span>
            )}
          </div>

          {composerMode === 'text' ? (
            <form onSubmit={handleSubmitText} className="flex items-end gap-2">
              <textarea
                rows={2}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmitText(e);
                  }
                }}
                placeholder="כתוב הודעת WhatsApp... (Enter לשליחה, Shift+Enter לשורה חדשה)"
                aria-label="תוכן הודעה לשליחה"
                className="min-h-[44px] flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!draftText.trim() || isSending}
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
                    disabled={isSending}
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
