import { describe, expect, it } from 'vitest'
import { safeNext } from './safe-next'

describe('safeNext', () => {
  it('keeps pages of this site', () => {
    expect(safeNext('/admin/orders?tab=web', '/admin')).toBe('/admin/orders?tab=web')
    expect(safeNext('/account', '/account')).toBe('/account')
  })

  it('sends anything that could leave the site to the fallback', () => {
    for (const bad of [
      '//evil.example', '/\\evil.example', '/%5Cevil.example', '/\tevil.example', '/%09/evil.example', '/%2F/evil.example',
      'https://evil.example', 'javascript:alert(1)', 'evil.example', '/\n/evil.example', '/%0A/evil.example', '%2F%2Fevil.example',
    ]) {
      expect(safeNext(bad, '/admin')).toBe('/admin')
    }
    expect(safeNext(null, '/admin')).toBe('/admin')
    expect(safeNext('/%E0%A4%A', '/admin')).toBe('/admin')
  })

  it('keeps to a prefix when given one', () => {
    expect(safeNext('/account', '/super-admin', '/super-admin')).toBe('/super-admin')
    expect(safeNext('/super-admin/merchants', '/super-admin', '/super-admin')).toBe('/super-admin/merchants')
  })
})
