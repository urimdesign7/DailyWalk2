import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { PWAControls } from './components/PWAControls';
import { initFirebaseDiaryApi } from './firebase-api';

initFirebaseDiaryApi();

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    registerSW({ immediate: true });
  } catch {
    // ignore SW registration failures in restricted environments
  }
}

const pwaRoot = document.getElementById('pwa-root');
if (pwaRoot) {
  createRoot(pwaRoot).render(<PWAControls />);
}

