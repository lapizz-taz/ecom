import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
const { codeError, groupKey, onlyCode } = await import('./authenticator')

describe('Super Admin authenticator step', () => {
  it('shows the key in groups of four, easy to type into an app', () => {
    expect(groupKey('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP')
    expect(groupKey('JBSW Y3DP EHPK 3PX')).toBe('JBSW Y3DP EHPK 3PX')
    expect(groupKey('ABC')).toBe('ABC')
  })

  it('keeps only six digits, so a pasted "123 456" works', () => {
    expect(onlyCode('123 456')).toBe('123456')
    expect(onlyCode('12-34-56-78')).toBe('123456')
    expect(onlyCode('abc')).toBe('')
  })

  it('says what went wrong in plain words', () => {
    expect(codeError({ code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' })).toMatch(/did not match.*newest one/)
    expect(codeError({ message: 'Invalid TOTP code entered' })).toMatch(/did not match/)
    expect(codeError({ code: 'over_request_rate_limit' })).toMatch(/Too many tries/)
    expect(codeError({ code: 'mfa_totp_enroll_not_enabled' })).toMatch(/switched off for this project in Supabase/)
    expect(codeError({ code: 'mfa_totp_verify_not_enabled' })).toMatch(/switched off/)
    expect(codeError({ code: 'session_not_found' })).toMatch(/sign in again/)
    expect(codeError({ message: 'Network down' })).toBe('Network down')
    expect(codeError(null)).toMatch(/Something went wrong/)
  })
})
