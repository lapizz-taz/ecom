import { describe, expect, it, vi } from 'vitest'
import { accessRecheckMs, isAccessRefusal, refusalRecheck, sessionIdOf } from './access-refresh'

const token = (claims: Record<string, unknown>) => `x.${btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.y`

describe('checking access again while pages are open', () => {
  it('checks often while someone waits for access, and every minute once they have it', () => {
    expect(accessRecheckMs(false)).toBe(10_000)
    expect(accessRecheckMs(true)).toBe(60_000)
  })

  it('reads the sign-in from the access token, and nothing from anything else', () => {
    expect(sessionIdOf(token({ sub: 'u1', session_id: 's-123' }))).toBe('s-123')
    expect(sessionIdOf(token({ sub: 'u1' }))).toBeNull()
    for (const bad of [undefined, null, '', 'not-a-token', 'a.%%%.b']) expect(sessionIdOf(bad), String(bad)).toBeNull()
  })

  it('knows a refusal because of who is asking from any other failure', () => {
    expect(isAccessRefusal({ message: 'PERMISSION_DENIED: users.manage required' })).toBe(true)
    expect(isAccessRefusal({ code: 'PERMISSION_DENIED', message: 'Not allowed' })).toBe(true)
    expect(isAccessRefusal({ message: 'permission denied for table orders' })).toBe(true)
    expect(isAccessRefusal({ message: 'PERMISSION_DENIED: staff only' })).toBe(true)
    expect(isAccessRefusal({ message: 'TypeError: Failed to fetch' })).toBe(false)
    expect(isAccessRefusal({ code: 'CHECK_IN_REQUIRED', message: 'Check in to start work' })).toBe(false)
    expect(isAccessRefusal(null)).toBe(false)
  })

  it('checks access again after a refusal, at most every 5 s, and never because of the access check itself', () => {
    const invalidate = vi.fn()
    const recheck = refusalRecheck(invalidate)
    const denied = { message: 'PERMISSION_DENIED: orders.view required' }
    expect(recheck(denied, ['orders', 'list'], 1_000)).toBe(true)
    expect(recheck(denied, ['orders', 'list'], 3_000)).toBe(false)
    expect(recheck(denied, ['my-access', 'u1'], 9_000)).toBe(false)
    expect(recheck({ message: 'Failed to fetch' }, ['orders'], 9_000)).toBe(false)
    expect(recheck(denied, undefined, 9_000)).toBe(true)
    expect(invalidate).toHaveBeenCalledTimes(2)
  })
})
