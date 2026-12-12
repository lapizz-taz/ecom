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
