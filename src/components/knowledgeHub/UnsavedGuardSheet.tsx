import {AlertTriangle, Check, Lock, X} from 'lucide-react';
import React from 'react';

interface UnsavedGuardSheetProps {
  open: boolean;
  reason: string;
  canDiscard: boolean;
  isSaving: boolean;
  onSaveAndContinue?: () => void;
  onStay: () => void;
  onDiscard?: () => void;
}

export const UnsavedGuardSheet: React.FC<UnsavedGuardSheetProps> = ({
  open,
  reason,
  canDiscard,
  isSaving,
  onSaveAndContinue,
  onStay,
  onDiscard,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-guard-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#CBD5E1] bg-white p-5 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-[#B45309]">
              {canDiscard ? (
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Lock className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h3 id="unsaved-guard-title" className="text-base font-bold text-[#0F172A]">
                {canDiscard ? 'שינויים טרם נשמרו' : 'נדרשת השלמת שמירה'}
              </h3>
              <p className="mt-0.5 text-sm leading-snug text-[#475569]">{reason}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onStay();
            }}
            aria-label="סגור"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#475569] hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          {onSaveAndContinue && (
            <button
              type="button"
              disabled={isSaving}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onSaveAndContinue();
              }}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#075E54] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#064e46] disabled:opacity-60"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>{isSaving ? 'שומר במכשיר ובענן...' : 'שמור ועבור'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onStay();
            }}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-[#CBD5E1] bg-white px-4 py-3 text-sm font-semibold text-[#0F172A] hover:bg-slate-50"
          >
            הישאר כאן
          </button>

          {canDiscard && onDiscard && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDiscard();
              }}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl px-4 py-2 text-xs font-medium text-[#B91C1C] hover:bg-red-50"
            >
              בטל שינויים ועבור
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
