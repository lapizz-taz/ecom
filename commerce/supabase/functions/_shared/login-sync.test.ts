import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { HttpError } from './http.ts'
import { type ClerkOps, clerkUserNow, syncLogin } from './login-sync.ts'

const FAR = '2126-01-01T00:00:00.000Z'

/** Supabase Auth's admin API for one login, remembering every change. */
function auth(login: { banned_until?: string | null; email?: string; clerk?: string; platformStaff?: boolean }) {
  const state = { banned_until: login.banned_until ?? null }
  const updates: Array<Record<string, unknown>> = []
  // platform_staff for this login: select('user_id').eq('user_id', id).is('removed_at', null).maybeSingle()
  const staffRow = { select: () => staffRow, eq: () => staffRow, is: () => staffRow, maybeSingle: async () => ({ data: login.platformStaff ? { user_id: 'u1' } : null, error: null }) }
  const admin = {
    from: vi.fn((table: string) => {
      if (table !== 'platform_staff') throw new Error(`unexpected table ${table}`)
      return staffRow
    }),
    auth: {
      admin: {
        getUserById: vi.fn(async (id: string) => ({
          data: { user: { id, email: login.email ?? 'nadia@example.com', banned_until: state.banned_until, app_metadata: { clerk_user_id: login.clerk }, user_metadata: { full_name: 'Nadia Hossain' } } },
          error: null,
        })),
        updateUserById: vi.fn(async (_id: string, attrs: Record<string, unknown>) => {
          updates.push(attrs)
          if ('ban_duration' in attrs) state.banned_until = attrs.ban_duration === 'none' ? null : FAR
          return { data: {}, error: null }
        }),
      },
    },
  } as unknown as SupabaseClient
  return { admin, state, updates }
}

/** A Clerk account (or none), remembering bans and accounts made. */
function clerk(account: { id: string; banned?: boolean } | null, opts: { enabled?: boolean; failBan?: boolean } = {}) {
  const made: string[] = []
  const bans: Array<[string, boolean]> = []
  let current = account ? { ...account } : null
  const ops: ClerkOps = {
    enabled: async () => opts.enabled ?? true,
    find: async () => current,
    ensure: async (_a, who) => { if (!current) { current = { id: 'user_new', banned: false }; made.push(who.email) } },
    setBanned: async (id, banned) => {
      if (opts.failBan) throw new HttpError(502, 'Sign-in service error', 'CLERK_ERROR')
      bans.push([id, banned])
      if (current) current.banned = banned
    },
  }
  return { ops, made, bans }
}

describe('a sign-in follows the person\'s place on the team', () => {
  it('giving access again lifts an old ban, at the auth layer and in Clerk (the "reactivate first" bug)', async () => {
    const a = auth({ banned_until: FAR, clerk: 'user_1' })
    const c = clerk({ id: 'user_1', banned: true })
    expect(await syncLogin(a.admin, 'u1', true, c.ops)).toEqual({ auth: 'unbanned', clerk: 'unbanned' })
    expect(a.state.banned_until).toBeNull()
    expect(c.bans).toEqual([['user_1', false]])
  })

  it('changes nothing for someone already active (a role change)', async () => {
    const a = auth({ clerk: 'user_1' })
    const c = clerk({ id: 'user_1', banned: false })
    expect(await syncLogin(a.admin, 'u1', true, c.ops)).toEqual({ auth: 'unchanged', clerk: 'unchanged' })
    expect(a.updates).toEqual([])
    expect(c.bans).toEqual([])
  })

  it('switching someone off bans the sign-in in both places', async () => {
    const a = auth({ clerk: 'user_1' })
    const c = clerk({ id: 'user_1', banned: false })
    expect(await syncLogin(a.admin, 'u1', false, c.ops)).toEqual({ auth: 'banned', clerk: 'banned' })
    expect(a.state.banned_until).toBe(FAR)
    expect(c.bans).toEqual([['user_1', true]])
  })

  it('a business switching off or deleting someone who is also Fullfilio staff leaves the sign-in on (the Super Admin lockout)', async () => {
    const a = auth({ clerk: 'user_1', platformStaff: true })
    const c = clerk({ id: 'user_1', banned: false })
    expect(await syncLogin(a.admin, 'u1', false, c.ops)).toEqual({ auth: 'unchanged', clerk: 'unchanged' })
    expect(a.updates).toEqual([])
    expect(c.bans).toEqual([])
    // A ban the old rule left behind is lifted, in both places.
    const b = auth({ banned_until: FAR, clerk: 'user_1', platformStaff: true })
    const d = clerk({ id: 'user_1', banned: true })
    expect(await syncLogin(b.admin, 'u1', false, d.ops)).toEqual({ auth: 'unbanned', clerk: 'unbanned' })
    expect(b.state.banned_until).toBeNull()
    // Someone who is not Fullfilio staff is switched off as before; a role change for anyone asks nothing more.
    const e = auth({ clerk: 'user_1', platformStaff: false })
    expect(await syncLogin(e.admin, 'u1', false, clerk({ id: 'user_1', banned: false }).ops)).toEqual({ auth: 'banned', clerk: 'banned' })
    const f = auth({ clerk: 'user_1' })
    await syncLogin(f.admin, 'u1', true, clerk({ id: 'user_1', banned: false }).ops)
    expect(f.admin.from).not.toHaveBeenCalled()
  })

  it('makes the Clerk account again when it was deleted meanwhile; works without Clerk too', async () => {
    const a = auth({ banned_until: FAR })
    const c = clerk(null)
    expect(await syncLogin(a.admin, 'u1', true, c.ops)).toEqual({ auth: 'unbanned', clerk: 'unchanged' })
    expect(c.made).toEqual(['nadia@example.com'])
    const off = auth({ banned_until: FAR })
    expect(await syncLogin(off.admin, 'u1', true, clerk(null, { enabled: false }).ops)).toEqual({ auth: 'unbanned', clerk: 'off' })
  })

  it('says so when Clerk cannot let the person in; switching off still holds without Clerk', async () => {
    const a = auth({ banned_until: FAR, clerk: 'user_1' })
    await expect(syncLogin(a.admin, 'u1', true, clerk({ id: 'user_1', banned: true }, { failBan: true }).ops)).rejects.toThrow('Sign-in service error')
    const b = auth({ clerk: 'user_1' })
    expect(await syncLogin(b.admin, 'u1', false, clerk({ id: 'user_1', banned: false }, { failBan: true }).ops)).toEqual({ auth: 'banned', clerk: 'unchanged' })
  })

  it('reads the Clerk account as it is now; a deleted one is null, other errors are kept', async () => {
    expect(await clerkUserNow('user_1', async () => ({ id: 'user_1', banned: false }) as never)).toMatchObject({ banned: false })
    const gone = new HttpError(422, 'not found', 'CLERK_ERROR', { code: 'resource_not_found' })
    expect(await clerkUserNow('user_1', async () => { throw gone })).toBeNull()
    await expect(clerkUserNow('user_1', async () => { throw new HttpError(502, 'down', 'CLERK_ERROR') })).rejects.toThrow('down')
  })
})
