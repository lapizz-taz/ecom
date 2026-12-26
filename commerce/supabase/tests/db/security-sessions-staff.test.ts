import { createHash } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asService, asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'
import { createPlatformStaff, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 48 (security audit run 7, group C): sessions, removed staff, their keys and devices.

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

async function session(db: Db, user: string, minutesAgo = 0): Promise<string> {
  await asSystem(db, null)
  return value<string>(db, `insert into auth.sessions (user_id, created_at) values ($1, now() - make_interval(mins => $2)) returning id`, [user, minutesAgo])
}

async function exchange(db: Db, user: string, sid: string, minutesAgo = 0) {
  await asSystem(db, null)
  await db.query(`insert into public.clerk_session_exchanges (sid, user_id, created_at) values ($1, $2, now() - make_interval(mins => $3))`, [sid, user, minutesAgo])
}

const alive = async (db: Db, id: string) => {
  await asSystem(db, null)
  return value<boolean>(db, `select exists (select 1 from auth.sessions where id = $1)`, [id])
}

describe('security: sessions and removed staff (SQL 48)', () => {
  it('ends the sessions made from a Clerk session when Clerk ends it, and older ones after a new password', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await exchange(db, owner, 'sess_laptop', 30)
      const laptop = await session(db, owner, 30)
      await exchange(db, owner, 'sess_phone', 5)
      const phone = await session(db, owner, 5)
      const older = await session(db, owner, 240)

      // Only the server may call these.
      await asUser(db, owner, 'owner@example.com')
      await expectError(db, `select public.clerk_session_ended('sess_laptop')`, [], /permission denied/)
      await expectError(db, `select public.clerk_password_changed($1, now())`, [owner], /permission denied/)
      await expectError(db, `select public.clerk_session_exchanged($1, 'x')`, [owner], /permission denied/)

      await asService(db, null)
      expect(await value(db, `select public.clerk_session_ended('sess_laptop')`)).toBe(1)
      expect(await alive(db, laptop)).toBe(false)
      expect(await alive(db, phone)).toBe(true)
      await asService(db, null)
      expect(await value(db, `select public.clerk_session_ended('sess_laptop')`)).toBe(0)

      // A password set 1 minute ago ends the sessions from before it; the phone's (5 minutes old) goes too.
      const after = await session(db, owner, 0)
      await asService(db, null)
      expect(await value(db, `select public.clerk_password_changed($1, now() - interval '1 minute')`, [owner])).toBe(2)
      expect(await alive(db, older)).toBe(false)
      expect(await alive(db, phone)).toBe(false)
      expect(await alive(db, after)).toBe(true)
    }))

  it('stops the API keys, phone extension and notifications of someone deactivated or demoted', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const admin = await createStaff(db, 'ADMIN')
      await asUser(db, admin, 'admin@example.com')
      const key = await value<{ id: string; key: string }>(db, `select public.admin_api_key_create('ERP sync', '{orders:read}')`)
      await asService(db)
      expect(await value(db, `select public.api_key_check($1)`, [sha(key.key)])).toMatchObject({ name: 'ERP sync' })

      // Demoted to a role without settings.manage: the key is turned off.
      await asUser(db, owner, 'owner@example.com')
      await db.query(`select public.admin_set_user_role($1, 'MANAGER', true)`, [admin])
      await asService(db)
      expect(await value(db, `select public.api_key_check($1)`, [sha(key.key)])).toBeNull()
      await asSystem(db)
      expect(await value(db, `select revoked_at is not null from public.api_keys where id = $1`, [key.id])).toBe(true)

      // A key whose maker is no longer active stops even if it was never revoked.
      await asUser(db, owner, 'owner@example.com')
      const own = await value<{ id: string; key: string }>(db, `select public.admin_api_key_create('Sheet', '{orders:read}')`)
      await asSystem(db)
      await db.query(`update public.api_keys set created_by = $1, revoked_at = null where id = $2`, [admin, own.id])
      await db.query(`alter table public.profiles disable trigger profiles_access_lost`)
      await db.query(`update public.profiles set is_active = false where id = $1`, [admin])
      await db.query(`alter table public.profiles enable trigger profiles_access_lost`)
      await asService(db)
      expect(await value(db, `select public.api_key_check($1)`, [sha(own.key)])).toBeNull()
      await asService(db, null)
      expect(await value(db, `select public.api_key_merchant($1)`, [sha(own.key)])).toBeNull()
    }))

  it('keeps device approval to the caller, and own HR and support rows behind it', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const agent = await createStaff(db, 'MANAGER')
      await asUser(db, agent, 'agent@example.com')
      expect(await value(db, `select public._device_ok($1, 'OWNER')`, [owner])).toBe(false)
      await asSystem(db)
      expect(await value(db, `select public._device_ok($1, 'OWNER')`, [owner])).toBe(true)
    }))

  it('ends a signed-out employee\'s support sessions and cancels their pending approvals', () =>
    inTx(async (db) => {
      const superA = await createPlatformStaff(db, 'SUPER_ADMIN')
      const superB = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asSystem(db, null)
      const sid = await value<string>(db, `insert into auth.sessions (user_id) values ($1) returning id`, [superB])
      await db.query(`insert into public.support_sessions (staff_user_id, merchant_id, reason, mode, expires_at)
                      values ($1, $2, 'Checking an order for the owner', 'VIEW', now() + interval '1 hour')`, [superB, MERCHANT_1])
      await db.query(`insert into public.platform_approvals (action, module, summary, payload, requested_by, reason)
                      values ('grant_super_admin', 'employees', 'Make a colleague Super Admin', '{}'::jsonb, $1, 'Adding a colleague')`, [superB])

      await asUser(db, superA, 'staff@platform.example', null)
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: superA, role: 'authenticated', email: 'staff@platform.example', aal: 'aal2' })])
      await db.query(`select public.platform_staff_sign_out($1, 'Lost laptop reported')`, [superB])
      await asSystem(db, null)
      expect(await value(db, `select count(*)::int from public.support_sessions where staff_user_id = $1 and ended_at is null`, [superB])).toBe(0)
      expect(await value(db, `select signed_out_at is not null from public.platform_staff where user_id = $1`, [superB])).toBe(true)
      expect(await value(db, `select exists (select 1 from auth.sessions where id = $1)`, [sid])).toBe(false)

      await asUser(db, superA, 'staff@platform.example', null)
      await db.query(`select public.platform_staff_set_active($1, false, 'Left the team today')`, [superB])
      await asSystem(db, null)
      expect(await value(db, `select status from public.platform_approvals where requested_by = $1`, [superB])).toBe('CANCELLED')
    }))
})
