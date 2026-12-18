// Fullfilio as an app on the phone: the installed app opens the dashboard, and Android's own
// "Install app" prompt is kept for the install guide (features/shell/install-app.tsx).

/** The page runs as the installed app (home-screen icon), not in a browser tab. */
export function isStandalone(): boolean {
  try {
    return window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: fullscreen)').matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true
  } catch {
    return false
  }
}

export type Platform = 'ios' | 'android' | 'other'

/** iPhone and iPad (iPadOS says "Macintosh" but has a touch screen), Android, or anything else. */
export function phonePlatform(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints ?? 0): Platform {
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1)) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  return 'other'
}

function setMeta(name: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (!el) {
    el = document.createElement('meta')
    el.name = name
    document.head.appendChild(el)
  }
  el.content = content
}

/**
 * Whether someone looks signed in on this device, before any code that checks it for real has loaded: Clerk's own
 * "__client_uat" cookie (not "0"), or a Supabase session kept by the built-in sign-in. Only a hint for where the app opens.
 */
export function signedInHint(cookies: string, keys: string[]): boolean {
  const clerk = cookies.split(';').map((c) => c.trim()).filter((c) => /^__client_uat(_[^=]*)?=/.test(c)).map((c) => c.slice(c.indexOf('=') + 1))
  if (clerk.some((v) => v !== '' && v !== '0')) return true
  return keys.some((k) => /^sb-.+-auth-token$/.test(k))
}

function storageKeys(): string[] {
  try { return Object.keys(window.localStorage) } catch { return [] }
}

/**
 * Where the installed app opens on fullfilio.com (18 Dec 2026, the owner's word): signed out, the website's home page
 * (with Log in on it); signed in, the business's dashboard. The manifest starts at "/"; an app installed before, which
 * starts at /admin, goes to the home page while nobody is signed in instead of the sign-in page. Returns true when the
 * page is leaving.
 */
export function openPlatformAsApp(): boolean {
  if (isStandalone()) {
    const signedIn = signedInHint(document.cookie, storageKeys())
    if (location.pathname === '/' && signedIn) {
      location.replace(`/admin${location.search}`)
      return true
    }
    if (location.pathname === '/admin' && !signedIn) {
      location.replace('/')
      return true
    }
  }
  const link = document.head.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  if (link) link.href = '/admin.webmanifest'
  setMeta('mobile-web-app-capable', 'yes')
  setMeta('apple-mobile-web-app-capable', 'yes')
  setMeta('apple-mobile-web-app-title', 'Fullfilio')
  setMeta('apple-mobile-web-app-status-bar-style', 'black-translucent')
  return false
}

// ---------------------------------------------------------------- Android's install prompt

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: InstallPromptEvent | null = null
const listeners = new Set<() => void>()
const notify = () => { for (const l of listeners) l() }

/** Keeps Chrome's install prompt (it fires once, early) so a button can show it later. */
export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as InstallPromptEvent
    notify()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    notify()
  })
}

/** Chrome or Edge on Android (or a computer) can install the app with one tap. */
export function canPromptInstall(): boolean {
  return deferred !== null
}

export function onInstallPromptChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Shows the browser's own install dialog. True when the person installed the app. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred
  if (!event) return false
  deferred = null
  notify()
  await event.prompt()
  return (await event.userChoice).outcome === 'accepted'
}
