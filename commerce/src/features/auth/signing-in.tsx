import { useClerk } from '@clerk/clerk-react'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { BrandLoader } from '@/components/brand/logo'
import { useAdminTheme } from '@/hooks/use-admin-theme'
import { isArriving, isSsoReturn, markArriving } from './sign-out-mark'

/** The words of the loading screens around signing in and out (one at a time, never a second, different one). */
export const LOADER_LABELS = ['Signing in…', 'Signing out…', 'Loading your workspace…', 'Loading the Super Admin…'] as const
export type LoaderLabel = (typeof LOADER_LABELS)[number]

/** A page that hands its loading screen on to the next page (router state), so the words do not change on the way. */
export const loaderHandoff = (label: LoaderLabel) => ({ loader: label })

/**
 * The words for a loading screen (26 Dec 2026, the owner: after Google, "Loading your workspace", then "Loading the
 * Super Admin", then the authenticator). The screen handed on by the page before (the admin sending platform staff to
 * the Super Admin), else "Signing in…" when this tab is signing in, else the page's own words. Read once per screen, so
 * the words never change while it shows.
 */
export function useLoaderLabel(own: LoaderLabel): LoaderLabel {
  const state = useLocation().state as unknown
  const [arriving] = useState(isArriving)
  return pickLoaderLabel(own, state, arriving)
}

/** useLoaderLabel's choice: only words from LOADER_LABELS are taken from the router state. */
export function pickLoaderLabel(own: LoaderLabel, state: unknown, arriving: boolean): LoaderLabel {
  const handed = state && typeof state === 'object' ? (state as { loader?: unknown }).loader : undefined
  if (typeof handed === 'string' && (LOADER_LABELS as readonly string[]).includes(handed)) return handed as LoaderLabel
  return arriving ? 'Signing in…' : own
}

/**
 * The loading screen in the admin's light or dark colours, for pages that are not themselves in them (the Super Admin's
 * sign-in page is always dark): signing out of a dark panel no longer flashes a light screen before the sign-in page.
 */
export function ThemedLoader({ label }: { label: string }) {
  useAdminTheme()
  return <BrandLoader label={label} />
}

/**
 * The sign-in page is left with Clerk signed in for a page that loads afresh (the admin and the Super Admin open in
 * place, see clerkInAppPath): that page (and its first screen, index.html) says "Signing in…" like this one. Read on
 * pagehide, as Clerk navigates before React hears of it.
 */
export function MarkSignInOnLeave() {
  const clerk = useClerk()
  useEffect(() => {
    const onLeave = () => { if (clerk.session) markArriving() }
    window.addEventListener('pagehide', onLeave)
    return () => window.removeEventListener('pagehide', onLeave)
  }, [clerk])
  return null
}

/** Google (or another provider) sent the browser back and Clerk is finishing the sign-in: at most 15 s. */
export function useSsoReturn(enabled: boolean): boolean {
  const [hash, setHash] = useState(() => (typeof window === 'undefined' ? '' : window.location.hash))
  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    const onHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHash)
    window.addEventListener('popstate', onHash)
    const t = window.setTimeout(() => setTimedOut(true), 15_000)
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('popstate', onHash); window.clearTimeout(t) }
  }, [])
  return enabled && !timedOut && isSsoReturn(hash)
}
