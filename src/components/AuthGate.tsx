import {LogIn} from 'lucide-react';
import {signInWithPopup} from 'firebase/auth';
import React, {useState} from 'react';
import {auth, googleProvider} from '../firebase';

export const AuthGate: React.FC = () => {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'הכניסה עם Google נכשלה. נסה שוב.',
      );
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#F4F6F8] p-4">
      <div className="w-full max-w-sm rounded-2xl border border-[#CBD5E1] bg-white p-6 space-y-5 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#075E54]">
          <img src="/icon.svg" alt="נועה AI" className="h-10 w-10 rounded-lg" />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-[#0F172A]">נועה AI – מרכז הידע של ראמי</h1>
          <p className="text-sm leading-relaxed text-[#475569]">
            התחבר עם חשבון Google כדי לסנכרן אנשי קשר, זיכרון שיחה וסימולטור ישירות מהנייד לענן.
          </p>
        </div>

        {error && (
          <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-[#B91C1C]">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void handleGoogleSignIn();
          }}
          disabled={signingIn}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#075E54] px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-[#064e46] disabled:opacity-50"
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span>{signingIn ? 'מתחבר...' : 'כניסה עם חשבון Google'}</span>
        </button>
      </div>
    </div>
  );
};
