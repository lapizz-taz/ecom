/**
 * "Just signed out", shared by every tab of the site (12 Dec 2026, the owner: after Sign out the dashboard still showed
 * for 1–2 s). Signing out closes the account here first, then Clerk. In between, another Fullfilio tab (or the installed
 * app) still had Clerk signed in, saw the account close and opened it again by itself; the sign-in page that Clerk then
 * loaded found the account open and went to the dashboard until Clerk's sign-out was noticed 2 s later.
 *
 * While the mark is fresh, no tab opens the account again for the Clerk session that is being signed out, and a page
 * that loads closes any account it finds open before showing anything. A new sign-in (another Clerk session) is never
 * held back and clears the mark.
 */
const KEY = 'fullfilio-signed-out'
/** Long enough for Clerk's sign-out and the sign-in page to load on a slow phone. */
export const SIGN_OUT_MARK_MS = 60_000

export interface SignOutMark { at: number; sid: string | null }

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const store = (): Store | null => { try { return window.localStorage } catch { return null } }

export function markSignedOut(sid: string | null, now = Date.now(), s: Store | null = store()): void {
  try { s?.setItem(KEY, JSON.stringify({ at: now, sid } satisfies SignOutMark)) } catch { /* private mode: the page still signs out */ }
}

export function clearSignOutMark(s: Store | null = store()): void {
  try { s?.removeItem(KEY) } catch { /* nothing kept */ }
}

/** The mark when it is fresh, else null. */
export function signOutMark(now = Date.now(), s: Store | null = store()): SignOutMark | null {
  try {
    const raw = s?.getItem(KEY)
    if (!raw) return null
    const m = JSON.parse(raw) as SignOutMark
    return typeof m?.at === 'number' && now - m.at >= 0 && now - m.at < SIGN_OUT_MARK_MS ? m : null
  } catch { return null }
}

/** Whether a tab may open the account by itself for this Clerk session: never for the one just signed out. */
export function mayOpenAccount(clerkSessionId: string | null | undefined, mark: SignOutMark | null): boolean {
  if (!mark) return true
  return !(clerkSessionId && mark.sid && clerkSessionId === mark.sid)
}

/**
 * "Signing out" in this tab (12 Dec 2026, the owner: two loading screens after Sign out, "Signing out…" then "Loading your
 * workspace…" and the sign-in page's spinner). Kept in sessionStorage so it outlives Clerk's reload to the sign-in page:
 * every page shows the one "Signing out…" screen until the sign-in form is ready, which clears it. It lapses by itself.
 */
const LEAVING = 'fullfilio-signing-out'
export const LEAVING_MS = 20_000
const tabStore = (): Store | null => { try { return window.sessionStorage } catch { return null } }

export function markLeaving(now = Date.now(), s: Store | null = tabStore()): void {
  try { s?.setItem(LEAVING, String(now)) } catch { /* the page still signs out */ }
}

export function isLeaving(now = Date.now(), s: Store | null = tabStore()): boolean {
  try {
    const at = Number(s?.getItem(LEAVING))
    return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at < LEAVING_MS
  } catch { return false }
}

export function clearLeaving(s: Store | null = tabStore()): void {
  try { s?.removeItem(LEAVING) } catch { /* nothing kept */ }
}

/** How long the "Signing out" mark of this tab has left (0 when there is none). */
export function leavingLeft(now = Date.now(), s: Store | null = tabStore()): number {
  try {
    const at = Number(s?.getItem(LEAVING))
    if (!Number.isFinite(at) || at <= 0 || now - at < 0) return 0
    return Math.max(0, LEAVING_MS - (now - at))
  } catch { return 0 }
}

/** The sign-in pages, where a "Signing out" mark is shown (any other page that loads ignores it). */
export function isSignInPath(path: string): boolean {
  return /^\/(admin|super-admin)\/login\/?$/.test(path)
}

/**
 * "Signing in" in this tab (12 Dec 2026, the owner: one screen when signing in, never "Signing out…" and no blank page).
 * Set when the sign-in page is left with Clerk signed in (Clerk reloads the page on the dashboard), or when Google sends
 * the browser back; the dashboard's loading screen (and the page's first screen, index.html) then says "Signing in…".
 * Cleared once the dashboard shows; it lapses by itself.
 */
const ARRIVING = 'fullfilio-signing-in'
export const ARRIVING_MS = 30_000

export function markArriving(now = Date.now(), s: Store | null = tabStore()): void {
  try { s?.setItem(ARRIVING, String(now)); s?.removeItem(LEAVING) } catch { /* the sign-in still works */ }
}

export function isArriving(now = Date.now(), s: Store | null = tabStore()): boolean {
  try {
    const at = Number(s?.getItem(ARRIVING))
    return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at < ARRIVING_MS
  } catch { return false }
}

export function clearArriving(s: Store | null = tabStore()): void {
  try { s?.removeItem(ARRIVING) } catch { /* nothing kept */ }
}

/** Google (or another provider) sent the browser back to Clerk's sign-in box: the sign-in is finishing. */
export function isSsoReturn(hash: string): boolean {
  return /^#\/?sso-callback/.test(hash)
}
