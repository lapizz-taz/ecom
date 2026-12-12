import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PRIVATE_PATH, PRIVATE_ROBOTS, privateHead } from './private-head'

describe('pages search engines never show', () => {
  it('gives every Super Admin page its own title and a normal description', () => {
    const router = readFileSync(new URL('../../routes/router.tsx', import.meta.url), 'utf8')
    const paths = ['/super-admin', '/super-admin/login',
      ...[...router.matchAll(/platform\('([^']+)'/g)].map((m) => `/super-admin/${m[1].replace(/:[^/]+/g, '6ef2d31d')}`)]
    expect(paths.length).toBeGreaterThan(25)
    const titles = new Set<string>()
    for (const path of paths) {
      const head = privateHead(path)
      expect(head?.area, path).toBe('super-admin')
      expect(head?.title, path).toMatch(/^[A-Z][^·]+ · Fullfilio Super Admin$/)
      expect(head?.description.length, path).toBeGreaterThanOrEqual(50)
      expect(head?.description.length, path).toBeLessThanOrEqual(160)
      expect(head?.robots).toBe(PRIVATE_ROBOTS)
      titles.add(head!.title)
    }
    // No two pages share a title.
    expect(titles.size).toBe(paths.length)
    expect(privateHead('/super-admin/merchants/new')?.title).toBe('New merchant · Fullfilio Super Admin')
    expect(privateHead('/super-admin/merchants/7f3c2a/')?.title).toBe('Merchant · Fullfilio Super Admin')
  })

  it('covers the admin, sign-up and the customer pages from an e-mail; never a website page', () => {
    expect(privateHead('/admin/login')).toMatchObject({ area: 'account', title: 'Sign in · Fullfilio', robots: 'noindex, nofollow' })
    expect(privateHead('/admin/orders/web')).toMatchObject({ area: 'admin', title: 'Fullfilio', robots: 'noindex, nofollow' })
    expect(privateHead('/start')).toMatchObject({ area: 'account', title: 'Create your business · Fullfilio' })
    expect(privateHead('/order-confirm/m1/abc')).toMatchObject({ area: 'customer', title: 'Confirm your order' })
    expect(privateHead('/unsubscribe/m1/abc')).toMatchObject({ area: 'customer', title: 'Unsubscribe' })
    expect(privateHead('/t/DLX7K3M9QAB')).toMatchObject({ area: 'customer', title: 'Track your parcel', robots: 'noindex, nofollow' })
    expect(privateHead('/rider/parcel/abc')).toMatchObject({ area: 'account', title: 'Rider · Fullfilio', robots: 'noindex, nofollow' })
    expect(privateHead('/super-admin/no-such-page')).toMatchObject({ area: 'super-admin', title: 'Fullfilio Super Admin', robots: 'noindex, nofollow' })
    for (const path of ['/', '/blog', '/contact', '/administrator', '/starting', '/s/atheron', '/track-order', '/riders']) {
      expect(privateHead(path), path).toBeNull()
      expect(PRIVATE_PATH.test(path), path).toBe(false)
    }
  })
})
