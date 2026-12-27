import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasOwnPlatformSkeleton } from '@/features/platform/page-skeletons'
import { hasOwnSkeleton } from './page-skeletons'

// Every page has a loading screen in its own layout (the owner, 27 Dec 2026: "a different skeleton for each and
// every page"). A new page added to the router without one fails here instead of getting the plain list.
const router = readFileSync(join(__dirname, '../../routes/router.tsx'), 'utf8')
const routes = (kind: string) => [...router.matchAll(new RegExp(`\\b${kind}\\(\\s*'([^']+)'`, 'g'))].map((m) => m[1])
const sample = (path: string) => path.replace(/:[a-z]+/gi, 'x1')

describe('page skeletons', () => {
  it('every admin and AI Messaging page has its own', () => {
    const missing = ['', ...routes('admin'), ...routes('ai')].filter((p) => !hasOwnSkeleton(`/admin${p ? `/${sample(p)}` : ''}`))
    expect(missing).toEqual([])
  })

  it('every Super Admin page has its own', () => {
    const missing = ['', ...routes('platform')].filter((p) => !hasOwnPlatformSkeleton(`/super-admin${p ? `/${sample(p)}` : ''}`))
    expect(missing).toEqual([])
  })

  it('a page id never reaches another page: an order shows the order, its invoice the invoice', () => {
    expect(hasOwnSkeleton('/admin/orders/1234')).toBe(true)
    expect(hasOwnSkeleton('/admin/orders/1234/invoice')).toBe(true)
    expect(hasOwnSkeleton('/admin/not-a-page')).toBe(false)
  })
})
