import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

declare global {
  interface Window {
    __NOA_UNSAVED_GUARD__?: boolean;
    __NOA_PENDING_SW_UPDATE__?: ((reloadPage?: boolean) => Promise<void>) | null;
  }
}

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    window.__NOA_PENDING_SW_UPDATE__ = updateSW;
    // Never interrupt Rami mid-edit or while outbox has queued items
    if (!window.__NOA_UNSAVED_GUARD__) {
      void updateSW(true);
    }
  },
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
