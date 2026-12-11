import { describe, expect, it, vi } from 'vitest'

vi.mock('@clerk/clerk-react', () => ({ ClerkProvider: () => null, useAuth: () => ({}), useClerk: () => ({}) }))
vi.mock('@clerk/themes', () => ({ dark: {} }))
vi.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }))

const { signOutInOrder } = await import('./clerk')

// 12 Dec 2026, the owner: after Sign out the dashboard showed for a second, then the sign-in page. Clerk's sign-out
// moves the browser to the sign-in page, which sent a still-open account straight back to the dashboard.
describe('signing out', () => {
  it('closes the account here before Clerk, so the sign-in page never sees an open account', async () => {
    const order: string[] = []
    await signOutInOrder(async () => { order.push('here') }, async () => { order.push('clerk') })
    expect(order).toEqual(['here', 'clerk'])
  })

  it('signs out of Clerk even when closing the account here fails', async () => {
    const clerk = vi.fn(async () => undefined)
    await expect(signOutInOrder(async () => { throw new Error('offline') }, clerk)).rejects.toThrow('offline')
    expect(clerk).toHaveBeenCalledOnce()
  })
})
