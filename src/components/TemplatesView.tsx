import {FileText, Send} from 'lucide-react';
import React from 'react';
import {WhatsAppTemplate} from '../types/whatsapp';

interface TemplatesViewProps {
  templates: WhatsAppTemplate[];
  onUseTemplate: (template: WhatsAppTemplate) => void;
}

export const TemplatesView: React.FC<TemplatesViewProps> = ({templates, onUseTemplate}) => {
  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 p-4 sm:p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">תבניות Meta מאושרות</h1>
            <p className="mt-1 text-sm text-slate-500">
              תבניות הודעה לשימוש מול Meta WhatsApp Cloud API כאשר חלון 24 השעות אינו פתוח.
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {templates.length} תבניות זמינות
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {templates.map((tpl) => (
            <article
              key={tpl.name}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">{tpl.displayName}</h2>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                      <span dir="ltr" className="font-mono">
                        {tpl.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{tpl.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>שפה: {tpl.language}</span>
                    </div>
                  </div>
                  <FileText className="h-5 w-5 text-slate-400 shrink-0" aria-hidden="true" />
                </div>

                <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm leading-relaxed text-slate-700">
                  {tpl.body}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-100 pt-3.5">
                <span className="text-xs text-slate-500 tabular-nums">
                  {tpl.variablesCount} משתנים דינמיים
                </span>
                <button
                  type="button"
                  onClick={() => onUseTemplate(tpl)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>שלח בשיחה חדשה</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </main>
  );
};
