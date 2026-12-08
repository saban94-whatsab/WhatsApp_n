import {Send, X} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {WhatsAppTemplate} from '../types/whatsapp';

interface NewConversationModalProps {
  open: boolean;
  templates: WhatsAppTemplate[];
  initialTemplate?: WhatsAppTemplate | null;
  onClose: () => void;
  onCreate: (payload: {
    contactName: string;
    phone: string;
    template: WhatsAppTemplate;
    params: string[];
  }) => Promise<void>;
}

export const NewConversationModal: React.FC<NewConversationModalProps> = ({
  open,
  templates,
  initialTemplate,
  onClose,
  onCreate,
}) => {
  const defaultTemplate = initialTemplate || templates[0];
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('+972');
  const [templateName, setTemplateName] = useState(defaultTemplate?.name || '__custom__');
  const [customName, setCustomName] = useState('hello_world');
  const [customLang, setCustomLang] = useState('en_US');
  const [params, setParams] = useState<string[]>(defaultTemplate?.sampleParams || []);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      const target = initialTemplate || templates[0];
      if (target) {
        setTemplateName(target.name);
        setParams([...target.sampleParams]);
      } else {
        setTemplateName('__custom__');
        setParams([]);
      }
      setError(null);
    }
  }, [open, initialTemplate, templates]);

  if (!open) return null;

  const isCustom = templateName === '__custom__' || templates.length === 0;
  const activeTemplate: WhatsAppTemplate = isCustom
    ? {
        name: customName.trim() || 'hello_world',
        displayName: customName.trim() || 'hello_world',
        category: 'UTILITY',
        language: customLang.trim() || 'en_US',
        body: `תבנית ${customName.trim() || 'hello_world'} (${customLang.trim() || 'en_US'})`,
        variablesCount: 0,
        sampleParams: [],
      }
    : templates.find((t) => t.name === templateName) || templates[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = phone.replace(/[^\d]/g, '');
    if (!contactName.trim()) {
      setError('יש להזין שם איש קשר.');
      return;
    }
    if (digits.length < 9) {
      setError('יש להזין מספר טלפון תקין בפורמט בינלאומי.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await onCreate({
        contactName: contactName.trim(),
        phone: phone.trim(),
        template: activeTemplate,
        params,
      });
      setContactName('');
      setPhone('+972');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-conv-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between gap-4">
          <h2 id="new-conv-title" className="text-base font-semibold text-slate-900">
            פתיחת שיחת WhatsApp חדשה
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="סגירת חלון"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label htmlFor="new-contact-name" className="mb-1 block text-xs font-medium text-slate-700">
              שם איש הקשר
            </label>
            <input
              id="new-contact-name"
              type="text"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="לדוגמה: תמר שפירא"
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="new-contact-phone" className="mb-1 block text-xs font-medium text-slate-700">
              מספר טלפון (E.164)
            </label>
            <input
              id="new-contact-phone"
              type="tel"
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+972501234567"
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-sm text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="new-conv-template" className="mb-1 block text-xs font-medium text-slate-700">
              תבנית פתיחה מאושרת
            </label>
            <select
              id="new-conv-template"
              value={templateName}
              onChange={(e) => {
                const nextName = e.target.value;
                setTemplateName(nextName);
                const tpl = templates.find((t) => t.name === nextName);
                setParams(tpl ? [...tpl.sampleParams] : []);
              }}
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

          {isCustom && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  שם תבנית ב-Meta
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="hello_world"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  קוד שפה
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={customLang}
                  onChange={(e) => setCustomLang(e.target.value)}
                  placeholder="en_US"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
            </div>
          )}

          {!isCustom && activeTemplate.variablesCount > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {Array.from({length: activeTemplate.variablesCount}).map((_, idx) => (
                <div key={idx}>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    משתנה {`{{${idx + 1}}}`}
                  </label>
                  <input
                    type="text"
                    value={params[idx] || ''}
                    onChange={(e) => {
                      const next = [...params];
                      next[idx] = e.target.value;
                      setParams(next);
                    }}
                    className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                  />
                </div>
              ))}
            </div>
          )}

          {error && <p className="text-xs text-red-600">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-slate-200 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              ביטול
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submitting ? 'שולח...' : 'צור ושלח תבנית'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
