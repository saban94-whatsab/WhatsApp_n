import {Check, CheckCircle2, Copy, Inbox, RefreshCw, Send, XCircle} from 'lucide-react';
import React, {useState} from 'react';
import {WebhookTestResult, triggerWebhookInboundTest} from '../services/whatsappApi';
import {CloudApiHealth} from '../types/whatsapp';

interface CloudApiSettingsViewProps {
  health: CloudApiHealth;
  isChecking: boolean;
  onRefreshHealth: () => void;
}

export const CloudApiSettingsView: React.FC<CloudApiSettingsViewProps> = ({
  health,
  isChecking,
  onRefreshHealth,
}) => {
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [testPhone, setTestPhone] = useState('+972546128831');
  const [testName, setTestName] = useState('בדיקת Webhook נכנס');
  const [testText, setTestText] = useState('שלום, זו הודעה נכנסת לבדיקת סנכרון בזמן אמת');
  const [testingInbound, setTestingInbound] = useState(false);
  const [inboundResult, setInboundResult] = useState<WebhookTestResult | null>(null);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/whatsapp/webhook`
      : '/api/whatsapp/webhook';

  const handleCopyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  const handleRunInboundTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testPhone.trim() || !testText.trim() || testingInbound) return;
    setTestingInbound(true);
    try {
      const result = await triggerWebhookInboundTest({
        phone: testPhone,
        contactName: testName,
        text: testText,
      });
      setInboundResult(result);
    } finally {
      setTestingInbound(false);
    }
  };

  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 p-4 sm:p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">חיבור Vercel ו-Cloud API</h1>
            <p className="mt-1 text-sm text-slate-500">
              בדיקת תקינות Serverless Functions ב-Vercel, כלי עזר לקליטת הודעות Webhook והגדרות PWA.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshHealth}
            disabled={isChecking}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${isChecking ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isChecking ? 'בודק חיבור...' : 'בדוק חיבור עכשיו'}</span>
          </button>
        </div>

        {/* Live Status Card */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">סטטוס שרת וחיבור Meta</h2>
            <span
              className={`text-xs font-medium ${
                health.configured
                  ? 'text-emerald-700'
                  : health.reachable
                    ? 'text-amber-700'
                    : 'text-slate-600'
              }`}
            >
              {health.configured
                ? 'מחובר ל-Meta Cloud API'
                : health.reachable
                  ? 'שרת Vercel פעיל — חסרים מפתחות סביבה'
                  : 'תצוגה מקומית (השרת יפעל בפריסה ל-Vercel)'}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {[
              {label: 'WHATSAPP_ACCESS_TOKEN', ok: health.checks.accessToken},
              {label: 'WHATSAPP_PHONE_NUMBER_ID', ok: health.checks.phoneNumberId},
              {label: 'WHATSAPP_VERIFY_TOKEN', ok: health.checks.verifyToken},
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5"
              >
                <code dir="ltr" className="truncate font-mono text-[11px] text-slate-700">
                  {item.label}
                </code>
                {item.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-label="מוגדר" />
                ) : (
                  <XCircle className="h-4 w-4 text-slate-400 shrink-0" aria-label="לא מוגדר" />
                )}
              </div>
            ))}
          </div>

          {health.firestore && (
            <div className="border-t border-slate-100 pt-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-800">חיבור שרת ל-Firestore (Vercel OIDC / ADC)</h3>
                <span
                  className={`text-xs font-medium ${
                    health.firestore.ready ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {health.firestore.ready ? 'הרשאות שרת מוגדרות' : 'נדרשת הגדרת WIF ב-Vercel'}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  {label: 'VERCEL_OIDC_TOKEN', ok: health.firestore.oidcTokenPresent},
                  {label: 'GCP_WIF_VARS (Pool/SA)', ok: health.firestore.wifConfigured},
                  {label: 'Firestore Server Ready', ok: health.firestore.ready},
                ].map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5"
                  >
                    <code dir="ltr" className="truncate font-mono text-[11px] text-slate-700">
                      {item.label}
                    </code>
                    {item.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-label="מוגדר" />
                    ) : (
                      <XCircle className="h-4 w-4 text-slate-400 shrink-0" aria-label="לא מוגדר" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Webhook URL */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">כתובת Webhook ל-Meta Developers</h2>
          <p className="text-xs leading-relaxed text-slate-500">
            הדבק כתובת זו בהגדרות WhatsApp Configuration בלוח הבקרה של Meta, יחד עם ערך{' '}
            <code dir="ltr" className="font-mono text-slate-700">
              WHATSAPP_VERIFY_TOKEN
            </code>
            .
          </p>
          <div className="flex items-center gap-2">
            <code
              dir="ltr"
              className="flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-xs text-slate-800"
            >
              {webhookUrl}
            </code>
            <button
              type="button"
              onClick={handleCopyWebhook}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {copiedWebhook ? (
                <>
                  <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  <span>הועתק</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>העתק כתובת</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* Inbound Message Helper Tool */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Inbox className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              כלי עזר לקליטת הודעות Webhook (בדיקת שרת ל-Firestore)
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-500">
            שולח בקשת POST במבנה Meta הרשמי אל{' '}
            <code dir="ltr" className="font-mono text-slate-700">
              /api/whatsapp/webhook
            </code>{' '}
            כדי לבדוק שהשרת קולט הודעות נכנסות ושומר אותן בזמן אמת ב-Firestore.
          </p>

          <form onSubmit={(e) => void handleRunInboundTest(e)} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="wb-phone" className="mb-1 block text-xs font-medium text-slate-600">
                  מספר שולח
                </label>
                <input
                  id="wb-phone"
                  type="tel"
                  dir="ltr"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 tabular-nums focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="wb-name" className="mb-1 block text-xs font-medium text-slate-600">
                  שם פרופיל איש קשר
                </label>
                <input
                  id="wb-name"
                  type="text"
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={testText}
                onChange={(e) => setTestText(e.target.value)}
                aria-label="תוכן הודעה לבדיקת קליטה"
                className="h-10 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={testingInbound || !testPhone.trim() || !testText.trim()}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{testingInbound ? 'שולח בדיקה...' : 'בדוק קליטת הודעה'}</span>
              </button>
            </div>
          </form>

          {inboundResult && (
            <div
              className={`rounded-lg border p-3 text-xs ${
                inboundResult.persisted
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              {inboundResult.persisted ? (
                <p>
                  הקליטה הצליחה ונשמרה ל-Firestore ({inboundResult.processedMessages} הודעות עובדו) — ההודעה תופיע מיד בלשונית ״שיחות״.
                </p>
              ) : (
                <p>
                  {inboundResult.reachable
                    ? `ה-Webhook ענה (200 OK), אך השמירה ל-Firestore לא בוצעה: ${inboundResult.reason || 'בדוק הרשאות ADC/OIDC ב-Vercel'}`
                    : inboundResult.reason}
                </p>
              )}
            </div>
          )}
        </section>

        {/* PWA Verification Summary */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">התאמת Vercel ו-PWA</h2>
          <div className="grid gap-3 text-xs text-slate-600 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1">
              <p className="font-semibold text-slate-900">קבצי פריסה ל-Vercel</p>
              <p>
                קובץ <code dir="ltr" className="font-mono">vercel.json</code> מוגדר עם ניתוב SPA נקי, החרגת{' '}
                <code dir="ltr" className="font-mono">/api/*</code> לפונקציות Serverless, וכותרות מטמון תקינות ל-Service Worker.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1">
              <p className="font-semibold text-slate-900">אפליקציית PWA ואייקונים</p>
              <p>
                כולל מניפסט מלא (<code dir="ltr" className="font-mono">standalone</code>), אייקוני PNG ברזולוציות{' '}
                <span className="tabular-nums">192x192</span>,{' '}
                <span className="tabular-nums">512x512</span>, אייקון{' '}
                <code dir="ltr" className="font-mono">maskable</code>, ו-<code dir="ltr" className="font-mono">apple-touch-icon</code> ל-iOS.
              </p>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
};
