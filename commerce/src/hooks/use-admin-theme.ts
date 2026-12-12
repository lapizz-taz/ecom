import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import { ADMIN_BARS, setBarBase } from '@/lib/bar-color'

/**
 * Admin colour mode: light, dark or follow the system. Light is the default
 * (white panels on a grey shell); dark keeps the same layout in near-black. The choice is remembered per browser. Classes go on
 * <html> so dialogs, menus and toasts (portalled to <body>) match; the
 * storefront stays light because the classes are removed when the admin
 * unmounts.
 */
export type AdminTheme = 'light' | 'dark' | 'system'

const KEY = 'admin-theme'
const listeners = new Set<() => void>()

function read(): AdminTheme {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'light'
  } catch {
    return 'light'
  }
}

export function setAdminTheme(theme: AdminTheme) {
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  current = theme
  listeners.forEach((l) => l())
}

let current: AdminTheme = typeof window === 'undefined' ? 'light' : read()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAdminThemePreference(): AdminTheme {
  return useSyncExternalStore(subscribe, () => current, () => 'light')
}

function systemDark() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

/** Applies the chosen mode while the admin is mounted. */
export function useAdminTheme() {
  const theme = useAdminThemePreference()

  useLayoutEffect(() => {
    const root = document.documentElement
    root.classList.add('admin')
    const dark = theme === 'dark' || (theme === 'system' && systemDark())
    root.classList.toggle('dark', dark)
    // The phone's bars: the top bar's colour for the theme (not the logo's blue).
    setBarBase(dark ? ADMIN_BARS.dark : ADMIN_BARS.light)
    return () => { root.classList.remove('admin', 'dark'); setBarBase(null) }
  }, [theme])

  useEffect(() => {
    if (theme !== 'system' || !window.matchMedia) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => { document.documentElement.classList.toggle('dark', media.matches); setBarBase(media.matches ? ADMIN_BARS.dark : ADMIN_BARS.light) }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [theme])
}

/** Whether the admin shows dark now, from the saved choice (read before its classes are on the page). */
export function adminDark(): boolean {
  const theme = typeof window === 'undefined' ? 'light' : read()
  return theme === 'dark' || (theme === 'system' && Boolean(systemDark()))
}
