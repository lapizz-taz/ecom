import { ClerkProvider, useAuth as useClerkAuth, useClerk } from '@clerk/clerk-react'
import { isClerkAPIResponseError, isClerkRuntimeError } from '@clerk/clerk-react/errors'
import { dark } from '@clerk/themes'
import type { Session } from '@supabase/supabase-js'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { env } from '@/lib/env'
import { AppError } from '@/lib/errors'
import { setSessionRenewer } from '@/lib/functions'
import { currentSite, storeBasename } from '@/lib/merchant'
import { reportError } from '@/lib/monitoring'
import { supabase } from '@/lib/supabase'
import { currentClerkLink, endSupabaseSession, exchangeClerkSession } from '@/services/clerk-auth'
import { disablePush, dropLocalPush } from '@/services/push'
import { clearSignOutMark, isSignInPath, markArriving, markSignedOut, mayOpenAccount, signOutMark } from './sign-out-mark'

// Clerk handles sign-up, e-mail codes, sign-in (password, e-mail code, Google)
// and password resets on the Fullfilio site and the staff pages, with Clerk's
// own sign-in and sign-up boxes and account menu. Shoppers on a merchant's own
// store keep the store's own customer sign-in: those pages run on many domains.

/** Clerk is used on this page: a key is set and this is the Fullfilio site or a staff page. */
export const clerkEnabled = (): boolean =>
  Boolean(env.clerkPublishableKey) && (currentSite().kind === 'platform' || location.pathname.startsWith('/admin'))

/** Follows the page's dark class (the admin theme can change while the page is open). */
function useDarkPage(): boolean {
  const [isDark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  useEffect(() => {
    const root = document.documentElement
    const watch = new MutationObserver(() => setDark(root.classList.contains('dark')))
    watch.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => watch.disconnect()
  }, [])
  return isDark
}

/**
 * Where the browser reaches Clerk. On fullfilio.com Clerk has its own DNS
 * (clerk.fullfilio.com), set with an empty VITE_CLERK_PROXY_URL. Without the
 * setting, a production instance is reached through this site's own /__clerk
 * address (the Worker, or vercel.json, sends it to the clerk-proxy function),
 * for addresses where we have no DNS records (vercel.app). Development keys
 * talk to Clerk directly.
 */
export const clerkProxyUrl = (key: string | null | undefined, configured: string | undefined = env.clerkProxyUrl): string | undefined => {
  if (configured !== undefined) return configured || undefined
  return key?.startsWith('pk_live_') ? '/__clerk' : undefined
}

/** Opens a page of this app in place (the router's own navigation). */
export type InAppNavigate = (path: string, replace: boolean) => Promise<unknown>

/**
 * Where Clerk sends the browser after a sign-in (26 Dec 2026, the owner: after Google, "Loading your workspace", then
 * "Loading the Super Admin", then the authenticator). Clerk loaded the whole site again at the address it was given,
 * while the sign-in page had already moved there itself, so the page loaded twice with a new loading screen each time.
 * A page of the admin or the Super Admin now opens in place and the one "Signing in…" screen carries on. Sign-in pages
 * (where Sign out goes) still load afresh, so nothing of the account just signed out stays in memory (a phone line, a
 * queued message); any other page, another site or a store's own address loads as before. Null: load it as before.
 */
export function clerkInAppPath(to: string, here: Pick<Location, 'href' | 'origin'>, basename = storeBasename()): string | null {
  let url: URL
  try { url = new URL(to, here.href) } catch { return null }
  if (basename || url.origin !== here.origin || isSignInPath(url.pathname)) return null
  if (!/^\/(admin|super-admin)(\/|$)/.test(url.pathname)) return null
  return url.pathname + url.search + url.hash
}

function clerkRouter(navigate: InAppNavigate | undefined, replace: boolean) {
  return (to: string, metadata?: { windowNavigate: (to: URL | string) => void }) => {
    const path = navigate ? clerkInAppPath(to, window.location) : null
    // Clerk is between "signed in" and telling the page so: the sign-in page keeps its "Signing in…" screen meanwhile.
    if (path) { markArriving(); return navigate!(path, replace) }
    if (metadata?.windowNavigate) return metadata.windowNavigate(to)
    window.location.assign(to)
  }
}

function ClerkProviderWithTheme({ children, navigate }: { children: ReactNode; navigate?: InAppNavigate }) {
  const isDark = useDarkPage()
  const [routerPush] = useState(() => clerkRouter(navigate, false))
  const [routerReplace] = useState(() => clerkRouter(navigate, true))
  return (
    <ClerkProvider
      publishableKey={env.clerkPublishableKey!}
      proxyUrl={clerkProxyUrl(env.clerkPublishableKey)}
      routerPush={routerPush}
      routerReplace={routerReplace}
      signInUrl="/admin/login"
      signUpUrl="/start"
      signInFallbackRedirectUrl="/admin"
      signUpFallbackRedirectUrl="/start/finish"
      afterSignOutUrl="/admin/login"
      // Our name as we write it (Clerk's dashboard spells the application "FullFilio").
      localization={{ signIn: { start: { title: 'Sign in to Fullfilio', subtitle: 'Welcome back. Sign in to continue.' } } }}
      appearance={{
        baseTheme: isDark ? dark : undefined,
        // The sign-in pages show the Fullfilio logo above the box, so the box does not repeat it.
        layout: { logoImageUrl: '/favicon.svg', logoPlacement: 'none', socialButtonsPlacement: 'top', socialButtonsVariant: 'blockButton' },
        variables: { colorPrimary: '#2563eb', borderRadius: '0.75rem', fontFamily: 'inherit' },
        // Clerk's Continue button is the app's blue glow button too (index.css, .btn-glow).
        elements: { formButtonPrimary: 'btn-glow' },
      }}
    >
      {children}
    </ClerkProvider>
  )
}

/**
 * Clerk's sign-in box without its own card or heading, so it sits straight on the sign-in page
 * (AuthShell) under the Fullfilio logo. Only for <SignIn> on those pages; Clerk's other boxes
 * keep their card.
 */
export const pageSignInAppearance = {
  elements: {
    // Clerk's box shrinks to its content by default; here it takes the form's full width.
    rootBox: 'w-full!',
    // Clerk's card clips what reaches past its edges (overflow: hidden); with no side padding that
    // cut the left edge off the fields' borders and focus rings, which are drawn just outside them.
    cardBox: 'w-full! max-w-none! overflow-visible! rounded-none! border-0! bg-transparent! shadow-none!',
    card: 'w-full! max-w-none! overflow-visible! border-0! bg-transparent! px-0.5! pt-0! shadow-none!',
    // The page shows the Fullfilio logo above the box instead of a heading.
    header: 'hidden!',
    // Phones (12 Dec 2026, the owner: "exact like this one", their reference picture): small white controls 36 px
    // tall with 8 px corners, the e-mail field without a label (its placeholder says it; the label stays for screen
    // readers), a flat blue Continue without the glow. Field text stays 16 px so the iPhone does not zoom in.
    formFieldLabel: 'text-[12.5px]! font-normal! max-lg:sr-only!',
    formFieldInput: 'max-lg:h-9! max-lg:rounded-[8px]! max-lg:px-3! max-lg:text-[16px]! max-lg:bg-(--s-card)! max-lg:shadow-[0_1px_2px_rgb(0_0_0/0.04)]!',
    socialButtonsBlockButton: 'max-lg:h-9! max-lg:rounded-[8px]! max-lg:border-(--s-line)! max-lg:bg-(--s-card)! max-lg:shadow-[0_1px_2px_rgb(0_0_0/0.05)]!',
    socialButtonsBlockButtonText: 'max-lg:text-[13px]! max-lg:font-medium!',
    // Phones: "Last used" as a quiet label, not an outlined pill.
    lastAuthenticationStrategyBadge: 'max-lg:border-0! max-lg:bg-(--s-raised)! max-lg:text-(--s-muted)! max-lg:shadow-none! max-lg:text-[11px]! max-lg:font-normal!',
    dividerLine: 'max-lg:bg-(--s-line)!',
    dividerText: 'max-lg:text-[11px]! max-lg:text-(--s-muted)!',
    // Phones: the page has its own line for new businesses (NewBusiness in login.tsx).
    footerAction: 'max-lg:hidden!',
    formButtonPrimary: 'btn-glow text-[13px]! font-medium! max-lg:h-9! max-lg:rounded-[8px]! max-lg:border-0! max-lg:bg-none! max-lg:bg-(--brand)! max-lg:text-[13px]! max-lg:text-white! max-lg:shadow-none!',
    footer: 'border-0! bg-transparent! bg-none!',
    // Clerk keeps a password field on its first screen but hides it (it only shows when the
    // browser fills a saved password). On a computer it is shown always: e-mail and password together,
    // one step. On a phone (the owner's reference) the first screen is the e-mail alone and Clerk asks
    // for the password next, as Clerk does by itself; a saved password the browser fills still shows.
    formFieldRow__password: 'lg:static! lg:h-auto! lg:mt-0! lg:opacity-100! lg:pointer-events-auto!',
  },
}

/**
 * Clerk's sign-in box on the sign-in pages in the website's warm colours (AuthShell, .site-auth): the
 * same text, field and border tones as the page around it, in the light or the dark version.
 */
export function authPageAppearance(dark: boolean) {
  const ink = dark ? '#efe9de' : '#1f1b16'
  return {
    ...pageSignInAppearance,
    variables: {
      colorPrimary: dark ? '#8ea0ff' : '#2142e7',
      colorText: ink,
      colorTextSecondary: dark ? '#8f887d' : '#6f675b',
      colorNeutral: ink,
      colorBackground: dark ? '#12110f' : '#f7f4ee',
      colorInputBackground: dark ? '#1d1b19' : '#fdfbf7',
      colorInputText: ink,
      borderRadius: '0.625rem',
      fontFamily: 'inherit',
    },
  }
}

export function ClerkRoot({ children, navigate }: { children: ReactNode; navigate?: InAppNavigate }) {
  if (!clerkEnabled()) return <>{children}</>
  return <ClerkProviderWithTheme navigate={navigate}>{children}</ClerkProviderWithTheme>
}

/** Opening the account by itself at most this many times per window; then the page asks. */
const AUTO_LIMIT = 3
const AUTO_WINDOW_MS = 60_000
/** How long Clerk must stay signed out before the account here is closed too. */
const SIGN_OUT_GRACE_MS = 2_000

/**
 * Signing out: the account here closes first, then Clerk (12 Dec 2026, the owner: after Sign out the dashboard showed
 * for a second before the sign-in page). Clerk's sign-out sends the browser to the sign-in page at once; with the
 * account here still open, that page sent it straight back to the dashboard until the account closed a moment later.
 * The account here closes even when that fails (no network): Clerk is still signed out.
 */
export async function signOutInOrder(endHere: () => Promise<void>, endClerk: () => Promise<void>): Promise<void> {
  try {
    await endHere()
  } finally {
    await endClerk()
  }
}

/** A sign-in refused because sign-up is closed is the platform's choice, not a fault: not sent to the Error Tracker. */
const reportLinkError = (e: Error) => {
  if (!(e instanceof AppError && e.code === 'SIGNUP_CLOSED')) reportError(e, { where: 'clerk-session-sync' })
}

/**
 * Whether someone is signed in to Clerk in this browser, from Clerk's own "__client_uat"
 * cookie (shared by every tab, "0" once signed out); null when the cookie is not there.
 */
export function clerkSignedInHere(cookies: string): boolean | null {
  const values = cookies.split(';').map((c) => c.trim()).filter((c) => /^__client_uat(_[^=]*)?=/.test(c)).map((c) => c.slice(c.indexOf('=') + 1))
  if (!values.length) return null
  return values.some((v) => v !== '' && v !== '0')
}

/** Runs `fn` while no other tab of this site runs it (Web Locks; directly where unsupported). */
async function oneTabAtATime(fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined
  if (locks) await locks.request('fullfilio-clerk-session', fn)
  else await fn()
}

/**
 * Whether pages may act on the session yet. Not while Clerk is signed in but the account here is not opened for it, and
 * (12 Dec 2026) not while Clerk is signed out but the account here is still open just after a Sign out: the sign-in page
 * used to treat that as signed in and showed the dashboard until the account closed.
 */
export function linkReady(s: { isLoaded: boolean; isSignedIn: boolean; userId: string | null; linkedTo: string | null; error: boolean; gaveUp: boolean; justSignedOut: boolean; clerkCookieSignedOut?: boolean }): boolean {
  if (!s.isLoaded) return s.gaveUp
  if (s.error) return true
  if (s.isSignedIn) return s.linkedTo === s.userId
  // Clerk signed out (our Sign out, or Clerk's own cookie says so: another tab, Clerk's own screens) with the account
  // here still open: wait for it to close instead of showing the dashboard.
  return !((s.justSignedOut || s.clerkCookieSignedOut) && s.linkedTo)
}

export interface ClerkLink {
  /** Clerk has loaded and the database session matches it (or nobody is signed in). */
  ready: boolean
  /** Clerk has a signed-in person in this browser (whether or not the Fullfilio session is open yet). */
  signedIn: boolean
  /** The Clerk sign-in could not be turned into a Fullfilio session. */
  error: Error | null
  /** Waits until the signed-in Clerk user has a Fullfilio session in this browser. */
  sync: () => Promise<void>
  /** Tries again after an error (once, when the person asks). */
  retry: () => void
  /** Signs out here, then of Clerk, which loads `to` (a sign-in page; Clerk's own default when none is given). */
  signOut: (to?: string) => Promise<void>
}

/**
 * Keeps the database session in step with Clerk: a Clerk sign-in opens the
 * matching account, a Clerk sign-out closes it. A session that did not come
 * from Clerk (e.g. a shopper's store account) is left alone.
 */
export function ClerkSessionSync({ session, onChange }: { session: Session | null; onChange: (link: ClerkLink) => void }) {
  // A Clerk session waiting on a Clerk-side step (e.g. "choose an organization") still
  // belongs to a signed-in person; Fullfilio has its own businesses, so it counts as signed in.
  const { isLoaded, isSignedIn, userId, getToken } = useClerkAuth({ treatPendingAsSignedOut: false })
  const clerk = useClerk()
  const [error, setError] = useState<Error | null>(null)
  // If Clerk cannot load (network, blocker), stop waiting: pages open and say so.
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    if (isLoaded) return
    const t = window.setTimeout(() => setGaveUp(true), 10_000)
    return () => window.clearTimeout(t)
  }, [isLoaded])
  const inflight = useRef<Promise<void> | null>(null)
  // Signing out: Clerk is still signed in for a moment after the account here closed; nothing opens it again meanwhile.
  const leaving = useRef(false)
  useEffect(() => {
    if (isLoaded && !isSignedIn) leaving.current = false
  }, [isLoaded, isSignedIn])
  // When this tab opened the account by itself lately (see AUTO_LIMIT).
  const autoSyncs = useRef<number[]>([])
  const linkedTo = (session?.user.app_metadata?.clerk_user_id as string | undefined) ?? null

  const sync = useCallback(() => {
    if (!inflight.current) {
      inflight.current = (async () => {
        // One tab at a time: the others find the account already open (tabs share it) and skip.
        await oneTabAtATime(async () => {
          if (userId && (await currentClerkLink()) === userId) return
          const token = await getToken()
          if (!token) throw new Error('Sign in again')
          await exchangeClerkSession(token)
        })
        setError(null)
      })().finally(() => { inflight.current = null })
    }
    return inflight.current
  }, [getToken, userId])

  // Just signed out (this tab or another): see sign-out-mark.ts.
  const mark = signOutMark()

  useEffect(() => {
    if (!isLoaded || leaving.current) return
    const justSignedOut = signOutMark()
    if (isSignedIn && userId && linkedTo !== userId) {
      // Never open the account again for the Clerk session being signed out (another tab closed it a moment ago).
      if (!mayOpenAccount(clerk.session?.id, justSignedOut)) return
      // Something keeps closing the account right after it opens (e.g. an old Fullfilio tab):
      // stop instead of opening it again and again, and say so.
      const now = Date.now()
      autoSyncs.current = autoSyncs.current.filter((t) => now - t < AUTO_WINDOW_MS)
      if (autoSyncs.current.length >= AUTO_LIMIT) {
        setError((e) => e ?? new Error('Your account was signed out again right after it opened, most likely by another Fullfilio tab or window. Close or reload your other Fullfilio tabs, then press Try again.'))
        return
      }
      autoSyncs.current.push(now)
      sync().then(() => clearSignOutMark()).catch((e: Error) => { setError(e); reportLinkError(e) })
    } else if (!isSignedIn && linkedTo && !inflight.current && !clerk.user && (justSignedOut || clerkSignedInHere(document.cookie) === false)) {
      // Just signed out, or Clerk's own cookie says this browser is signed out (another tab, Clerk's own screens):
      // close the account here at once, not after the grace below (another tab may have opened it again).
      void disablePush().catch(() => dropLocalPush()).finally(() => void endSupabaseSession('local'))
    } else if (!isSignedIn && linkedTo && !inflight.current && !clerk.user) {
      // Signed out of Clerk: close the account in this browser too (only here: other devices
      // keep theirs). Clerk can show "signed out" for a moment (right after the account opens
      // it did, and the account was closed again and again), and a tab in the background keeps
      // Clerk's state from before a sign-in made in another tab. So only a sign-out that lasts,
      // and that Clerk's own cookie (shared by every tab) agrees with, closes the account.
      const t = window.setTimeout(() => {
        if (clerk.user || clerk.session) return
        const here = clerkSignedInHere(document.cookie)
        if (here || (here === null && document.visibilityState !== 'visible')) return
        // Its new-order notifications stop on this device too (still signed in here to say so).
        void disablePush().catch(() => dropLocalPush()).finally(() => void endSupabaseSession('local'))
      }, SIGN_OUT_GRACE_MS)
      return () => window.clearTimeout(t)
    }
  }, [isLoaded, isSignedIn, userId, linkedTo, sync, clerk])

  // A function said "please sign in" while Clerk is signed in: the database session ended under
  // this page (closed elsewhere). Refresh it, or open a new one from the Clerk sign-in.
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return
    setSessionRenewer(async () => {
      if (leaving.current || !mayOpenAccount(clerk.session?.id, signOutMark())) return false
      const refreshed = await supabase.auth.refreshSession().catch(() => null)
      if (refreshed?.data.session && !refreshed.error) {
        const { error } = await supabase.auth.getUser()
        if (!error) return true
      }
      const token = await getToken()
      if (!token) return false
      await exchangeClerkSession(token)
      return true
    })
    return () => setSessionRenewer(null)
  }, [isLoaded, isSignedIn, getToken, clerk])

  // Opened (here or by another tab): an error from an earlier try no longer applies.
  useEffect(() => {
    if (userId && linkedTo === userId) setError((e) => (e ? null : e))
  }, [userId, linkedTo])

  const ready = linkReady({ isLoaded, isSignedIn: Boolean(isSignedIn), userId: userId ?? null, linkedTo, error: error !== null, gaveUp, justSignedOut: Boolean(mark), clerkCookieSignedOut: clerkSignedInHere(document.cookie) === false })
  const signedIn = Boolean(isLoaded && isSignedIn)
  const shownError = error ?? (!isLoaded && gaveUp ? new Error('Could not reach the sign-in service. Check your connection and reload the page.') : null)
  // A failed link is not retried by itself: pages show the error with "Try again" instead.
  const retry = useCallback(() => {
    autoSyncs.current = []
    setError(null)
    sync().catch((e: Error) => { setError(e); reportLinkError(e) })
  }, [sync])
  const signOut = useCallback(async (to?: string) => {
    leaving.current = true
    // Every tab of the site: do not open the account again for this Clerk session (sign-out-mark.ts).
    markSignedOut(clerk.session?.id ?? null)
    await signOutInOrder(
      () => endSupabaseSession().catch((e) => { reportError(e, { where: 'sign-out' }); return endSupabaseSession('local') }),
      // The Super Admin's sign-out ends on the Super Admin's own sign-in page, not the businesses' (26 Dec 2026).
      () => clerk.signOut(to ? { redirectUrl: to } : undefined).catch((e) => reportError(e, { where: 'clerk-sign-out' })),
    )
    setError(null)
  }, [clerk])
  useEffect(() => { onChange({ ready, signedIn, error: shownError, sync, retry, signOut }) }, [ready, signedIn, shownError?.message, sync, retry, signOut, onChange])
  return null
}

/** Clerk's error in words a person can act on. */
/**
 * A request that never reached the sign-in service (offline, a dropped connection, an ad
 * blocker or VPN in the way). ClerkJS words these "ClerkJS: Network error at … Failed to fetch".
 */
export function clerkNetworkError(error: unknown): boolean {
  if (isClerkRuntimeError(error) && error.code === 'network_error') return true
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /network error|failed to fetch|networkerror|load failed|network connection was lost|err_internet_disconnected/i.test(message)
}

export const CLERK_NETWORK_MESSAGE = 'We could not reach the sign-in service. Check your internet connection, turn off any ad blocker or VPN for this site, and try again.'

export function clerkErrorMessage(error: unknown): string {
  if (isClerkAPIResponseError(error)) {
    const first = error.errors[0]
    switch (first?.code) {
      case 'form_password_incorrect':
      case 'form_identifier_not_found': return 'Email or password is incorrect'
      case 'form_code_incorrect': return 'That code is not right. Check the latest e-mail and try again.'
      case 'verification_expired': return 'That code has expired. Send a new one.'
      case 'verification_failed': return 'Too many wrong codes. Send a new one.'
      case 'form_identifier_exists': return 'This e-mail already has an account. Sign in instead.'
      case 'form_password_pwned': return 'This password has appeared in a data leak elsewhere. Choose a different one.'
      case 'form_password_length_too_short': return 'The password is too short.'
      case 'form_password_not_strong_enough':
      case 'form_password_validation_failed': return 'Choose a stronger password: longer, with letters and numbers.'
      case 'form_param_format_invalid': return first.meta?.paramName === 'email_address' ? 'Enter a valid e-mail address.' : (first.longMessage ?? first.message)
      case 'captcha_invalid':
      case 'captcha_missing_token':
      case 'captcha_not_enabled': return 'The security check did not finish. Reload the page and try again.'
      case 'session_exists': return 'You are already signed in. Reload the page.'
      case 'too_many_requests': return 'Too many tries. Wait a minute, then try again.'
      default: return first?.longMessage ?? first?.message ?? 'Something went wrong. Please try again.'
    }
  }
  if (clerkNetworkError(error)) return CLERK_NETWORK_MESSAGE
  const message = error instanceof Error ? error.message : ''
  // ClerkJS's own wording is for developers, not for the person signing up.
  return !message || /^clerk/i.test(message) ? 'Something went wrong. Please try again.' : message
}

/** The Clerk error code, when there is one. */
export const clerkErrorCode = (error: unknown): string | null =>
  isClerkAPIResponseError(error) ? (error.errors[0]?.code ?? null) : null
