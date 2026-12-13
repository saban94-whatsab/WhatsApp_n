import {Download, Share, X} from 'lucide-react';
import React, {useState} from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({compact = false}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void install();
        }}
        className={`inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors whitespace-nowrap shrink-0 ${
          compact
            ? 'min-h-10 border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] hover:bg-slate-50'
            : 'min-h-12 w-full bg-[#075E54] px-4 py-3 text-sm text-white hover:bg-[#064e46]'
        }`}
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>התקן כאפליקציה</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setShowIOSGuide(true);
          }}
          className={`inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors whitespace-nowrap shrink-0 ${
            compact
              ? 'min-h-10 border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] hover:bg-slate-50'
              : 'min-h-12 w-full border border-[#CBD5E1] bg-white px-4 py-3 text-sm text-[#0F172A] hover:bg-slate-50'
          }`}
        >
          <Share className="h-4 w-4 text-[#075E54] shrink-0" aria-hidden="true" />
          <span>הוסף למסך הבית</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
          >
            <div className="w-full max-w-sm rounded-2xl border border-[#CBD5E1] bg-white p-5 shadow-xl">
              <div className="flex items-center justify-between gap-4">
                <h3 id="ios-install-title" className="text-base font-bold text-[#0F172A]">
                  התקנת נועה ידע למסך הבית
                </h3>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowIOSGuide(false);
                  }}
                  aria-label="סגור"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[#475569] hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <ol className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#475569]">
                <li>1. הקש על כפתור השיתוף (Share) בסרגל הדפדפן.</li>
                <li>2. בחר ״הוסף למסך הבית״ (Add to Home Screen).</li>
                <li>3. אשר את השם ״נועה ידע״ ולחץ על הוספה.</li>
              </ol>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowIOSGuide(false);
                }}
                className="mt-5 min-h-12 w-full rounded-xl bg-[#075E54] px-4 py-3 text-sm font-semibold text-white"
              >
                סגור
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
