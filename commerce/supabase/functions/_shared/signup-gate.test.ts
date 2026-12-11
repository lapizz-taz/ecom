import { describe, expect, it, vi } from 'vitest'
import { admitNewLogin, SIGNUP_CLOSED_MESSAGE, signupOpen } from './signup-gate.ts'

// 12 Dec 2026: with sign-up closed in Super Admin, "Continue with Google" with a new Google address still got a
// Fullfilio login. Now a sign-in with no login is refused while sign-up is closed, and its Clerk account removed.
describe('new logins and the sign-up switch', () => {
  it('reads the switch as the database does: open unless it says enabled: false', () => {
    expect(signupOpen(null)).toBe(true)
    expect(signupOpen({})).toBe(true)
    expect(signupOpen({ enabled: true, whatsapp: { enabled: true } })).toBe(true)
    expect(signupOpen({ enabled: false, whatsapp: { enabled: true } })).toBe(false)
    expect(signupOpen({ enabled: 'false' })).toBe(false)
  })

  it('sign-up closed: refused with the WhatsApp words, and the Clerk account the sign-in made is removed', async () => {
    const remove = vi.fn(async () => undefined)
    await expect(admitNewLogin(async () => ({ enabled: false, whatsapp: { enabled: true } }), remove)).rejects.toMatchObject({ status: 403, code: 'SIGNUP_CLOSED', message: SIGNUP_CLOSED_MESSAGE })
    expect(remove).toHaveBeenCalledOnce()
  })

  it('sign-up open: the new login goes ahead, nothing removed', async () => {
    const remove = vi.fn(async () => undefined)
    await expect(admitNewLogin(async () => ({ enabled: true }), remove)).resolves.toBeUndefined()
    expect(remove).not.toHaveBeenCalled()
  })

  it('the switch cannot be read: no new login (try again), nothing removed', async () => {
    const remove = vi.fn(async () => undefined)
    await expect(admitNewLogin(async () => { throw new Error('timeout') }, remove)).rejects.toMatchObject({ status: 503, code: 'SIGNUP_UNKNOWN' })
    expect(remove).not.toHaveBeenCalled()
  })

  it('removing the Clerk account fails: still refused', async () => {
    await expect(admitNewLogin(async () => ({ enabled: false }), async () => { throw new Error('clerk down') })).rejects.toMatchObject({ code: 'SIGNUP_CLOSED' })
  })
})
