import {FileText, RefreshCw, Send} from 'lucide-react';
import React from 'react';
import {WhatsAppTemplate} from '../types/whatsapp';

interface TemplatesViewProps {
  templates: WhatsAppTemplate[];
  source: 'meta' | 'default';
  onRefresh: () => void;
  onUseTemplate: (template: WhatsAppTemplate) => void;
}

export const TemplatesView: React.FC<TemplatesViewProps> = ({
  templates,
  source,
  onRefresh,
  onUseTemplate,
}) => {
  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 p-4 sm:p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">תבניות Meta</h1>
            <p className="mt-1 text-sm text-slate-500">
              {source === 'meta'
                ? 'תבניות שסונכרנו ישירות מחשבון ה-WhatsApp Business שלך ב-Meta.'
                : 'תבניות ברירת מחדל (הגדר WHATSAPP_BUSINESS_ACCOUNT_ID לסנכרון חי מ-Meta).'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {templates.length} תבניות
            </span>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>רענן מ-Meta</span>
            </button>
          </div>
        </div>

        {templates.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
            <FileText className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">
              עדיין אין תבניות בחשבון Meta זה
            </h2>
            <p className="mx-auto max-w-md text-sm text-slate-500 leading-relaxed">
              החיבור ל-Meta תקין, אך בחשבון ה-WABA המקושר טרם נוצרו תבניות הודעה. צור ואשר תבנית חדשה ב-Meta WhatsApp Manager ולחץ על ״רענן מ-Meta״, או שלח הודעת טקסט חופשית לשיחה עם חלון 24 שעות פתוח.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {templates.map((tpl) => {
              const isApproved = !tpl.status || tpl.status === 'APPROVED';
              return (
                <article
                  key={`${tpl.name}-${tpl.language}`}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">{tpl.displayName}</h2>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span dir="ltr" className="font-mono">
                            {tpl.name}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{tpl.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>שפה: {tpl.language}</span>
                          {tpl.status && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className={isApproved ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                                {tpl.status}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      <FileText className="h-5 w-5 text-slate-400 shrink-0" aria-hidden="true" />
                    </div>

                    <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm leading-relaxed text-slate-700">
                      {tpl.body || 'תבנית ללא טקסט גוף מוצג'}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-100 pt-3.5">
                    <span className="text-xs text-slate-500 tabular-nums">
                      {tpl.variablesCount} משתנים דינמיים
                    </span>
                    <button
                      type="button"
                      disabled={!isApproved}
                      onClick={() => onUseTemplate(tpl)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>שלח בשיחה חדשה</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
};
