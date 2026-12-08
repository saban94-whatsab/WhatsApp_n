import {CheckCircle2, Clock, Info, MessageSquarePlus, X, XCircle} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {CloudApiHealth, WhatsAppConversation} from '../types/whatsapp';

interface ContactDetailsPanelProps {
  conversation: WhatsAppConversation | null;
  health: CloudApiHealth;
  onUpdateNotes: (notes: string) => void;
  onSimulateInbound: (text: string) => Promise<void>;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const ContactDetailsPanel: React.FC<ContactDetailsPanelProps> = ({
  conversation,
  health,
  onUpdateNotes,
  onSimulateInbound,
  mobileOpen,
  onCloseMobile,
}) => {
  const [draftNotes, setDraftNotes] = useState(conversation?.notes || '');
  const [simText, setSimText] = useState('');
  const [simulating, setSimulating] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraftNotes(conversation?.notes || '');
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [conversation?.id, conversation?.notes]);

  if (!conversation) {
    return null;
  }

  const outboundMessages = conversation.messages.filter((m) => m.direction === 'outbound');
  const lastOutbound = outboundMessages[outboundMessages.length - 1];

  const handleNotesChange = (value: string) => {
    setDraftNotes(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      onUpdateNotes(value);
    }, 1200);
  };

  const handleNotesBlur = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (draftNotes !== conversation.notes) {
      onUpdateNotes(draftNotes);
    }
  };

  const handleSimulateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = simText.trim();
    if (!text || simulating) return;
    setSimulating(true);
    try {
      await onSimulateInbound(text);
      setSimText('');
    } finally {
      setSimulating(false);
    }
  };

  const panelContent = (
    <div className="flex h-full flex-col divide-y divide-slate-200 overflow-y-auto bg-white">
      <div className="flex items-center justify-between px-4 py-3.5">
        <h2 className="text-sm font-semibold text-slate-900">פרטים וסטטוס שליחה</h2>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="סגירת פאנל פרטים"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 xl:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Contact summary */}
      <div className="space-y-2.5 p-4">
        <h3 className="text-xs font-semibold text-slate-500">פרטי איש קשר</h3>
        <dl className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500">שם מלא</dt>
            <dd className="font-medium text-slate-900">{conversation.contactName}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500">טלפון</dt>
            <dd dir="ltr" className="font-mono text-slate-900 tabular-nums">
              {conversation.phone}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500">ערוץ</dt>
            <dd className="text-slate-900">{conversation.channelLabel}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-slate-500">חלון 24 שעות</dt>
            <dd className={conversation.windowOpen ? 'font-medium text-emerald-700' : 'font-medium text-amber-700'}>
              {conversation.windowOpen ? 'פעיל' : 'פג תוקף'}
            </dd>
          </div>
        </dl>
      </div>

      {/* Meta Cloud API delivery status */}
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-500">Meta Cloud API · Firestore</h3>
          <span className="text-[11px] font-medium text-slate-500">
            {health.configured ? 'חיבור פעיל' : 'סנכרון Firestore חי'}
          </span>
        </div>

        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">סטטוס הודעה אחרונה</span>
            <span className="font-medium text-slate-900">
              {lastOutbound
                ? lastOutbound.status === 'read'
                  ? 'נקרא'
                  : lastOutbound.status === 'delivered'
                    ? 'נמסר'
                    : lastOutbound.status === 'sent'
                      ? 'נשלח'
                      : lastOutbound.status === 'failed'
                        ? 'נכשל'
                        : 'בתור מקומי'
                : 'טרם נשלחה הודעה'}
            </span>
          </div>

          {lastOutbound?.wamid && (
            <div className="space-y-1 pt-1">
              <span className="block text-[11px] text-slate-500">מזהה Meta (wamid)</span>
              <code
                dir="ltr"
                className="block truncate rounded bg-white px-2 py-1 font-mono text-[11px] text-slate-700 border border-slate-200 tabular-nums"
              >
                {lastOutbound.wamid}
              </code>
            </div>
          )}
        </div>
      </div>

      {/* Real-time Inbound Test */}
      <div className="space-y-2 p-4">
        <h3 className="text-xs font-semibold text-slate-500">בדיקת סנכרון נכנס בזמן אמת</h3>
        <form onSubmit={handleSimulateSubmit} className="flex gap-2">
          <input
            type="text"
            value={simText}
            onChange={(e) => setSimText(e.target.value)}
            placeholder="הקלד הודעת לקוח לבדיקה..."
            className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            disabled={!simText.trim() || simulating}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            <span>קלוט</span>
          </button>
        </form>
      </div>

      {/* Notes */}
      <div className="space-y-2 p-4">
        <label htmlFor="contact-notes" className="block text-xs font-semibold text-slate-500">
          הערות צוות (נשמר ל-Firestore)
        </label>
        <textarea
          id="contact-notes"
          rows={3}
          value={draftNotes}
          onChange={(e) => handleNotesChange(e.target.value)}
          onBlur={handleNotesBlur}
          placeholder="הוסף הערה פנימית לשיחה..."
          className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
        />
      </div>

      {/* Webhook & Delivery log */}
      <div className="space-y-3 p-4">
        <h3 className="text-xs font-semibold text-slate-500">יומן Webhook ושליחה</h3>
        <div className="space-y-2.5">
          {conversation.logs.map((log) => (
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
          {conversation.logs.length === 0 && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              <span>אין אירועי Webhook מתועדים עדיין.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden h-full w-80 border-r border-slate-200 xl:block shrink-0">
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
