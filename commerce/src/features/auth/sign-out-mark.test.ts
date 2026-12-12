import { describe, expect, it } from 'vitest'
import { clearSignOutMark, markSignedOut, mayOpenAccount, SIGN_OUT_MARK_MS, signOutMark } from './sign-out-mark'

function memory() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

describe('sign-out mark (dashboard flash after Sign out)', () => {
  it('another tab may not reopen the account for the Clerk session being signed out', () => {
    const s = memory()
    markSignedOut('sess_old', 1000, s)
    const mark = signOutMark(1500, s)
    expect(mayOpenAccount('sess_old', mark)).toBe(false)
  })

  it('a new sign-in (another Clerk session) is never held back', () => {
    const s = memory()
    markSignedOut('sess_old', 1000, s)
    expect(mayOpenAccount('sess_new', signOutMark(1500, s))).toBe(true)
  })

  it('the mark lapses, and can be cleared', () => {
    const s = memory()
    markSignedOut('sess_old', 1000, s)
    expect(signOutMark(1000 + SIGN_OUT_MARK_MS, s)).toBeNull()
    markSignedOut('sess_old', 1000, s)
    clearSignOutMark(s)
    expect(signOutMark(1500, s)).toBeNull()
    expect(mayOpenAccount('sess_old', null)).toBe(true)
  })

  it('a broken or missing store never blocks anything', () => {
    expect(signOutMark(0, null)).toBeNull()
    const bad = { getItem: () => '{not json', setItem: () => { throw new Error('quota') }, removeItem: () => undefined }
    expect(() => markSignedOut('x', 0, bad)).not.toThrow()
    expect(signOutMark(0, bad)).toBeNull()
  })
})

describe('linkReady after Sign out', async () => {
  const { linkReady } = await import('./clerk')
  const base = { isLoaded: true, isSignedIn: false, userId: null, linkedTo: 'user_1', error: false, gaveUp: false }

  it('Clerk signed out but the account still open just after Sign out: not ready, so no page goes to the dashboard', () => {
    expect(linkReady({ ...base, justSignedOut: true })).toBe(false)
  })

  it('once the account here is closed too, ready (the sign-in page shows)', () => {
    expect(linkReady({ ...base, linkedTo: null, justSignedOut: true })).toBe(true)
  })

  it('signed in and linked: ready; signed in but not linked yet: not ready', () => {
    expect(linkReady({ ...base, isSignedIn: true, userId: 'user_1', justSignedOut: false })).toBe(true)
    expect(linkReady({ ...base, isSignedIn: true, userId: 'user_2', justSignedOut: false })).toBe(false)
  })
})

describe('linkReady when Clerk signs out by itself', async () => {
  const { linkReady } = await import('./clerk')
  const base = { isLoaded: true, isSignedIn: false, userId: null, linkedTo: 'user_1', error: false, gaveUp: false, justSignedOut: false }

  it("Clerk's cookie says signed out, the account here still open: not ready (no dashboard)", () => {
    expect(linkReady({ ...base, clerkCookieSignedOut: true })).toBe(false)
  })

  it('a moment where Clerk shows signed out but its cookie does not (right after signing in): unchanged', () => {
    expect(linkReady({ ...base, clerkCookieSignedOut: false })).toBe(true)
  })
})

describe('one "Signing out…" screen across the reload', async () => {
  const { markLeaving, isLeaving, clearLeaving, LEAVING_MS } = await import('./sign-out-mark')
  function memory() {
    const m = new Map<string, string>()
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
  }

  it('stays set after the reload until the sign-in form is ready, then clears', () => {
    const s = memory()
    markLeaving(1000, s)
    expect(isLeaving(3000, s)).toBe(true)
    clearLeaving(s)
    expect(isLeaving(3000, s)).toBe(false)
  })

  it('lapses by itself, so no page is ever stuck on it', () => {
    const s = memory()
    markLeaving(1000, s)
    expect(isLeaving(1000 + LEAVING_MS, s)).toBe(false)
    expect(isLeaving(0, null)).toBe(false)
  })
})
