import { beforeEach, describe, expect, it, vi } from 'vitest'

const signOut = vi.fn()
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { signOut: (o: unknown) => signOut(o) } } }))
vi.mock('@/lib/functions', () => ({ invokeFunction: vi.fn() }))

const { endSupabaseSession } = await import('./clerk-auth')

// 12 Dec 2026, the owner: after Sign out the dashboard still showed for about 2 seconds. A global sign-out that fails only
// returns its error and keeps the session in this browser; Clerk then reloaded the sign-in page, which saw an open account
// and went to the dashboard until Clerk's sign-out was noticed 2 s later.
describe('closing the account in this browser', () => {
  beforeEach(() => signOut.mockReset())

  it('the global sign-out failed: the session is closed here anyway', async () => {
    signOut.mockResolvedValueOnce({ error: new Error('Failed to fetch') }).mockResolvedValueOnce({ error: null })
    await endSupabaseSession()
    expect(signOut.mock.calls.map((c) => c[0])).toEqual([{ scope: 'global' }, { scope: 'local' }])
  })

  it('the global sign-out threw: the session is closed here anyway', async () => {
    signOut.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ error: null })
    await endSupabaseSession()
    expect(signOut.mock.calls.map((c) => c[0])).toEqual([{ scope: 'global' }, { scope: 'local' }])
  })

  it('it worked: once', async () => {
    signOut.mockResolvedValueOnce({ error: null })
    await endSupabaseSession()
    expect(signOut).toHaveBeenCalledOnce()
  })
})
