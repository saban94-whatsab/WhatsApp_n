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
    <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 space-y-6 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900">
          <img src="/icon.svg" alt="Kapso WA" className="h-9 w-9 rounded-lg" />
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-semibold text-slate-900">Kapso WA — סנכרון בזמן אמת</h1>
          <p className="text-sm leading-relaxed text-slate-500">
            התחבר עם חשבון Google כדי לסנכרן שיחות והודעות מול Firebase Firestore בזמן אמת בכל המכשירים.
          </p>
        </div>

        {error && (
          <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={() => void handleGoogleSignIn()}
          disabled={signingIn}
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span>{signingIn ? 'מתחבר...' : 'כניסה עם חשבון Google'}</span>
        </button>
      </div>
    </div>
  );
};
