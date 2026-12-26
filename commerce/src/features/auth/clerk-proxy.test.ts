import { describe, expect, it } from 'vitest'
import { clerkProxyUrl } from './clerk'

describe('where the browser reaches Clerk', () => {
  it('own DNS (empty setting): straight to Clerk, no /__clerk relay', () => {
    expect(clerkProxyUrl('pk_live_abc', '')).toBeUndefined()
  })
  it('a configured relay address is used as is', () => {
    expect(clerkProxyUrl('pk_live_abc', '/__clerk')).toBe('/__clerk')
  })
  it('without the setting: production keys through /__clerk, development keys direct', () => {
    expect(clerkProxyUrl('pk_live_abc', undefined)).toBe('/__clerk')
    expect(clerkProxyUrl('pk_test_abc', undefined)).toBeUndefined()
  })
})

describe('clerkSignedInHere (Clerk\'s cross-tab cookie)', () => {
  it('reads whether anyone is signed in to Clerk in this browser', async () => {
    const { clerkSignedInHere } = await import('@/features/auth/clerk')
    expect(clerkSignedInHere('a=1; __client_uat=1760284800; b=2')).toBe(true)
    expect(clerkSignedInHere('__client_uat_Xy12=1760284800')).toBe(true)
    expect(clerkSignedInHere('__client_uat=0; __client_uat_Xy12=0')).toBe(false)
    expect(clerkSignedInHere('__client_uat=0; __client_uat_Xy12=1760284800')).toBe(true)
    expect(clerkSignedInHere('a=1')).toBeNull()
    expect(clerkSignedInHere('')).toBeNull()
  })
})

describe('clerkInAppPath (26 Dec 2026: after a sign-in the admin and the Super Admin open in place)', () => {
  const here = { href: 'https://fullfilio.com/super-admin/login#/sso-callback', origin: 'https://fullfilio.com' }
  it('the admin and the Super Admin open in place, with their query and hash', async () => {
    const { clerkInAppPath } = await import('@/features/auth/clerk')
    expect(clerkInAppPath('/super-admin', here, '')).toBe('/super-admin')
    expect(clerkInAppPath('/admin/orders?tab=rts', here, '')).toBe('/admin/orders?tab=rts')
    expect(clerkInAppPath('https://fullfilio.com/admin', here, '')).toBe('/admin')
  })
  it('sign-in pages (where Sign out goes) load afresh, so nothing of the account stays in memory', async () => {
    const { clerkInAppPath } = await import('@/features/auth/clerk')
    expect(clerkInAppPath('/admin/login', here, '')).toBeNull()
    expect(clerkInAppPath('/super-admin/login?next=%2Fsuper-admin', here, '')).toBeNull()
    expect(clerkInAppPath('/admin/login#/factor-one', here, '')).toBeNull()
  })
  it('other pages, other sites and store addresses load as before', async () => {
    const { clerkInAppPath } = await import('@/features/auth/clerk')
    expect(clerkInAppPath('/start/finish', here, '')).toBeNull()
    expect(clerkInAppPath('/', here, '')).toBeNull()
    expect(clerkInAppPath('/administrator', here, '')).toBeNull()
    expect(clerkInAppPath('https://accounts.google.com/o/oauth2', here, '')).toBeNull()
    expect(clerkInAppPath('https://evil.example/admin', here, '')).toBeNull()
    expect(clerkInAppPath('/admin', here, '/s/my-shop')).toBeNull()
  })
})
