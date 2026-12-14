// The service worker (offline play) and the install button.

import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { useApp } from '../store/app';

export function registerOffline() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  registerSW({
    immediate: true,
    onOfflineReady: () => useApp.getState().setNotice('settings.offlineReady'),
    // An installed app can stay open for days, and the browser only looks for a new version when
    // the page is opened fresh. Look again whenever the app comes back on screen, and every few
    // minutes; a new version then installs and reloads (the game is kept in localStorage).
    onRegisteredSW: (_url, registration) => {
      if (!registration) return;
      const check = () => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          registration.update().catch(() => undefined);
        }
      };
      document.addEventListener('visibilitychange', check);
      setInterval(check, 5 * 60 * 1000);
    },
  });
}

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    listeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    listeners.forEach((l) => l());
  });
}

/** The browser's install prompt, when it offers one (Chrome and Edge on Android and desktop). */
export function useInstall(): (() => Promise<void>) | null {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  if (!deferred) return null;
  return async () => {
    const p = deferred;
    if (!p) return;
    await p.prompt();
    await p.userChoice;
    deferred = null;
    listeners.forEach((l) => l());
  };
}
