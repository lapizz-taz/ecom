import { describe, expect, it } from 'vitest'
import { acceptAuthCallback, hasStoredSession } from './auth-url'

// X-728427ea3d: only our own e-mailed links sign a browser in from the address.

function store(items: Record<string, string>) {
  const keys = Object.keys(items)
  return { length: keys.length, key: (i: number) => keys[i] ?? null, getItem: (k: string) => items[k] ?? null }
}

const empty = store({})
const signedIn = store({ 'sb-abc-auth-token': JSON.stringify({ access_token: 'mine', refresh_token: 'r' }) })
const token = { access_token: 'theirs', refresh_token: 'r', expires_in: '3600', token_type: 'bearer' }
const at = (path: string) => new URL(`https://shop.example${path}`)

describe('acceptAuthCallback', () => {
  it('takes a confirm, reset or invite link on its own page', () => {
    expect(acceptAuthCallback(at('/account'), { ...token, type: 'signup' }, empty)).toBe(true)
    expect(acceptAuthCallback(at('/reset-password'), { ...token, type: 'recovery' }, empty)).toBe(true)
    expect(acceptAuthCallback(at('/admin/reset-password'), { ...token, type: 'recovery' }, empty)).toBe(true)
    expect(acceptAuthCallback(at('/start/finish'), { ...token, type: 'signup' }, empty)).toBe(true)
    expect(acceptAuthCallback(at('/s/myshop/account'), { ...token, type: 'signup' }, empty)).toBe(true)
  })

  it('refuses a session planted on any other page', () => {
    expect(acceptAuthCallback(at('/'), { ...token, type: 'signup' }, empty)).toBe(false)
    expect(acceptAuthCallback(at('/checkout'), { ...token, type: 'recovery' }, empty)).toBe(false)
    expect(acceptAuthCallback(at('/products/ring'), { ...token, type: 'signup' }, empty)).toBe(false)
    expect(acceptAuthCallback(at('/account/orders'), { ...token, type: 'signup' }, empty)).toBe(false)
  })

  it('refuses a session without an e-mailed link type', () => {
    expect(acceptAuthCallback(at('/account'), token, empty)).toBe(false)
    expect(acceptAuthCallback(at('/account'), { ...token, type: 'other' }, empty)).toBe(false)
  })

  it('never replaces the sign-in this browser already has', () => {
    expect(acceptAuthCallback(at('/account'), { ...token, type: 'signup' }, signedIn)).toBe(false)
  })

  it('still reads an expired-link error so the page can explain it', () => {
    expect(acceptAuthCallback(at('/reset-password'), { error: 'access_denied', error_code: 'otp_expired' }, signedIn)).toBe(true)
    expect(acceptAuthCallback(at('/'), {}, empty)).toBe(false)
  })
})

describe('hasStoredSession', () => {
  it('sees a Supabase session and ignores other keys', () => {
    expect(hasStoredSession(signedIn)).toBe(true)
    expect(hasStoredSession(store({ theme: 'dark', 'sb-abc-auth-token-code-verifier': 'x' }))).toBe(false)
    expect(hasStoredSession(null)).toBe(false)
  })
})
