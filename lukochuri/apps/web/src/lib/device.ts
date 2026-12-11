// Device helpers: keep the screen on during a game, follow the chosen theme.

import { useEffect } from 'react';
import { useApp, type Theme } from '../store/app';

/** Keeps the screen awake while `active`, where the browser supports it. Re-taken when the page
 *  comes back (browsers drop the lock when a tab is hidden). */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const take = async () => {
      try {
        if (document.visibilityState === 'visible')
          lock = await navigator.wakeLock.request('screen');
        if (cancelled) await lock?.release();
      } catch {
        // Not allowed (battery saver, iframe): the game works without it.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && (!lock || lock.released)) void take();
    };
    void take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}

export function resolvedTheme(theme: Theme): 'dark' | 'light' {
  if (theme !== 'system') return theme;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** Puts the theme on <html> and the browser's toolbar colour, following the phone for "system". */
export function useTheme() {
  const theme = useApp((s) => s.prefs.theme);
  useEffect(() => {
    const apply = () => {
      const t = resolvedTheme(theme);
      document.documentElement.dataset.theme = t;
      document
        .querySelector('meta[name=theme-color]')
        ?.setAttribute('content', t === 'light' ? '#f7f2e8' : '#100f18');
      document.querySelector('meta[name=color-scheme]')?.setAttribute('content', t);
    };
    apply();
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}
