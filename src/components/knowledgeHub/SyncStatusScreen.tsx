import {
  CheckCircle2,
  CloudOff,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react';
import React from 'react';
import {usePWAInstall} from '../../hooks/usePWAInstall';
import {SyncStatusSnapshot} from '../../types/knowledgeHub';
import {PWAInstallButton} from '../PWAInstallButton';

interface SyncStatusScreenProps {
  syncStatus: SyncStatusSnapshot;
  onSyncAllNow: () => Promise<void>;
  onRetryItem: (mutationId: string) => Promise<void>;
}

function formatSyncTime(ms: number | null): string {
  if (!ms) return 'טרם בוצע סנכרון בסשן זה';
  return new Date(ms).toLocaleTimeString('he-IL', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const SyncStatusScreen: React.FC<SyncStatusScreenProps> = ({
  syncStatus,
  onSyncAllNow,
  onRetryItem,
}) => {
  const {isInstalled} = usePWAInstall();

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-3 pb-24 pt-3">
      <div>
        <h1 className="text-lg font-bold text-[#0F172A]">סנכרון ו-PWA במכשיר</h1>
        <p className="text-xs text-[#475569]">
          ניהול תור העלאה אוטומטי לענן והתקנת אפליקציה באנדרואיד
        </p>
      </div>

      {/* Network & Sync Banner */}
      <div
        className={`flex flex-col gap-3 rounded-2xl border p-4 ${
          syncStatus.isOnline
            ? 'border-emerald-200 bg-white'
            : 'border-amber-300 bg-amber-50'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            {syncStatus.isOnline ? (
              <Wifi className="h-5 w-5 text-[#15803D]" aria-hidden="true" />
            ) : (
              <WifiOff className="h-5 w-5 text-[#B45309]" aria-hidden="true" />
            )}
            <div>
              <p className="text-sm font-bold text-[#0F172A]">
                {syncStatus.isOnline ? 'מחובר לרשת — סנכרון מיידי פעיל' : 'אין רשת כרגע — עבודה מקומית'}
              </p>
              <p className="text-xs text-[#475569] tabular-nums">
                סנכרון אחרון: {formatSyncTime(syncStatus.lastSuccessfulSyncAtMs)}
              </p>
            </div>
          </div>

          <span
            className={`shrink-0 text-xs font-bold tabular-nums ${
              syncStatus.pendingCount === 0 ? 'text-[#15803D]' : 'text-[#B45309]'
            }`}
          >
            {syncStatus.pendingCount === 0 ? 'תור נקי' : `${syncStatus.pendingCount} ממתינים`}
          </span>
        </div>

        <button
          type="button"
          disabled={syncStatus.isFlushing || !syncStatus.isOnline}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void onSyncAllNow();
          }}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#075E54] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#064e46] disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${syncStatus.isFlushing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{syncStatus.isFlushing ? 'מסנכרן תור לענן...' : 'סנכרן הכול עכשיו'}</span>
        </button>

        {syncStatus.lastError && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-[#B45309]">
            הערת רשת אחרונה: {syncStatus.lastError}
          </p>
        )}
      </div>

      {/* Sync Outbox Queue */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-4">
        <h2 className="text-sm font-bold text-[#0F172A]">
          תור סנכרון ממתין ({syncStatus.outbox.length})
        </h2>

        {syncStatus.outbox.length === 0 ? (
          <div className="flex items-center gap-2.5 rounded-xl bg-[#F4F6F8] p-3.5 text-xs text-[#15803D]">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>כל השינויים, כרטיסי הידע והשאלות שמורים גם במכשיר וגם בענן.</span>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {syncStatus.outbox.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[#0F172A]">{item.label}</p>
                  <p className="text-[11px] text-[#475569] tabular-nums">
                    ניסיונות: {item.attempts} ·{' '}
                    {item.status === 'syncing'
                      ? 'מעלה כעת...'
                      : item.status === 'failed'
                        ? 'שגיאת אימות'
                        : 'ממתין לרשת'}
                  </p>
                  {item.lastError && (
                    <p className="truncate text-[11px] text-[#B91C1C]">{item.lastError}</p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={syncStatus.isFlushing || !syncStatus.isOnline}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void onRetryItem(item.id);
                  }}
                  className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#075E54] disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>נסה שוב</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Android PWA Install Card */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#CBD5E1] bg-white p-4">
        <div className="flex items-center gap-2.5">
          <Smartphone className="h-5 w-5 text-[#075E54]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-bold text-[#0F172A]">אפליקציית אנדרואיד (PWA)</h2>
            <p className="text-xs text-[#475569]">
              {isInstalled
                ? 'פועל במצב אפליקציה מותקנת במסך הבית (Standalone)'
                : 'התקן למסך הבית לגישה מיידית ועבודה חלקה במצב לא מקוון'}
            </p>
          </div>
        </div>

        <PWAInstallButton />

        <div className="flex items-center gap-2 rounded-xl bg-[#F4F6F8] px-3 py-2.5 text-xs text-[#475569]">
          <CloudOff className="h-4 w-4 shrink-0 text-[#075E54]" aria-hidden="true" />
          <span>עדכוני גרסה ממתינים בצד ולא מתבצע רענון בזמן עריכה פעילה.</span>
        </div>
      </div>
    </div>
  );
};
