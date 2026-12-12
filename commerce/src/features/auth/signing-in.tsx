import { useClerk } from '@clerk/clerk-react'
import { useEffect, useState } from 'react'
import { isSsoReturn, markArriving } from './sign-out-mark'

/**
 * The sign-in page is left with Clerk signed in: Clerk reloads the page on the dashboard, so that page (and its first
 * screen, index.html) says "Signing in…" like this one. Read on pagehide, as Clerk navigates before React hears of it.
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
