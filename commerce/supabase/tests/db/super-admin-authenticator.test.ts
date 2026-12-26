import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'
import { createPlatformStaff, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 68 (26 Dec 2026, the owner: "an extra step to log in to the Super Admin: set up an authenticator … it must be
// required to log in. Just for the Super Admin."): Supabase's own TOTP second factor, aal2 in the sign-in's token.

type Me = { mfa_required?: boolean; mfa_enrolled?: boolean; session_expired?: boolean; permissions?: string[]; role?: { is_super: boolean } }

/** Signed in as Supabase does it: a session row, its id in the token, and aal1 until the authenticator code is entered. */
async function signIn(db: Db, user: string, aal: 'aal1' | 'aal2', sessionId?: string): Promise<string> {
  let sid = sessionId
  if (!sid) {
    await asSystem(db, null)
    sid = await value<string>(db, `insert into auth.sessions (user_id, aal, created_at) values ($1, $2, clock_timestamp()) returning id`, [user, aal])
  }
  await asUser(db, user, 'staff@platform.example', null)
  await db.query(`select set_config('request.jwt.claims', $1, true)`,
    [JSON.stringify({ sub: user, role: 'authenticated', email: 'staff@platform.example', session_id: sid, aal })])
  return sid
}

async function addFactor(db: Db, user: string, status: 'verified' | 'unverified' = 'verified') {
  await asSystem(db, null)
  await db.query(`insert into auth.mfa_factors (user_id, friendly_name, factor_type, status) values ($1, $2, 'totp', $3)`,
    [user, `Fullfilio ${randomUUID().slice(0, 4)}`, status])
}

describe('Super Admin authenticator', () => {
  it('asks for the code after a sign-in, and opens the panel only once it was entered', () =>
    inTx(async (db) => {
      const boss = await createPlatformStaff(db, 'SUPER_ADMIN')

      // Signed in, no app set up yet: the panel shows the set-up and nothing of its data.
      await signIn(db, boss, 'aal1')
      let me = await value<Me>(db, `select public.platform_me()`)
      expect(me).toMatchObject({ mfa_required: true, mfa_enrolled: false })
      expect(me.permissions).toBeUndefined()
      expect(await value(db, `select public.platform_can('merchants', 'view')`)).toBe(false)
      expect(await value(db, `select public.is_platform_staff()`)).toBe(false)
      await expectError(db, `select public.platform_merchants_list()`, [], /MFA_REQUIRED/)

      // An app set up (a verified factor) but this sign-in has not entered its code yet: the code box.
      await addFactor(db, boss, 'unverified')
      await signIn(db, boss, 'aal1')
      expect(await value<Me>(db, `select public.platform_me()`)).toMatchObject({ mfa_required: true, mfa_enrolled: false })
      await addFactor(db, boss)
      const sid = await signIn(db, boss, 'aal1')
      expect(await value<Me>(db, `select public.platform_me()`)).toMatchObject({ mfa_required: true, mfa_enrolled: true })

      // The code entered on the same sign-in: Supabase gives it a token with aal2, and the panel opens.
      await signIn(db, boss, 'aal2', sid)
      me = await value<Me>(db, `select public.platform_me()`)
      expect(me.mfa_required).toBeUndefined()
      expect(me.role?.is_super).toBe(true)
      expect(me.permissions?.length).toBeGreaterThan(0)
      expect(await value(db, `select public.platform_can('merchants', 'view')`)).toBe(true)
      expect(await value(db, `select public.is_platform_staff()`)).toBe(true)
      await db.query(`select public.platform_merchants_list()`)
    }))

  it('keeps the other session rules: an ended or signed-out session is still refused with the code', () =>
    inTx(async (db) => {
      const boss = await createPlatformStaff(db, 'SUPER_ADMIN')
      await addFactor(db, boss)
      const sid = await signIn(db, boss, 'aal2')
      await asSystem(db, null)
      await db.query(`delete from auth.sessions where id = $1`, [sid])
      await signIn(db, boss, 'aal2', sid)
      expect(await value<Me>(db, `select public.platform_me()`)).toMatchObject({ session_expired: true })
      expect(await value(db, `select public.platform_can('merchants', 'view')`)).toBe(false)
    }))

  it('leaves store admins alone: a business owner works without any code', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await db.query(`select set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify({ sub: owner, role: 'authenticated', email: 'owner@shop.example', aal: 'aal1' })])
      const access = await value<{ role?: string } | null>(db, `select public.get_my_access()`)
      expect(access?.role).toBe('OWNER')
      expect(await value(db, `select count(*)::int from public.orders`)).toBeGreaterThanOrEqual(0)
      // Not platform staff at all: platform_me says nothing, as before.
      expect(await value(db, `select public.platform_me()`)).toBeNull()
    }))

  it('lets a security manager reset a lost authenticator; only a Super Admin resets a Super Admin', () =>
    inTx(async (db) => {
      const boss = await createPlatformStaff(db, 'SUPER_ADMIN')
      const other = await createPlatformStaff(db, 'SUPER_ADMIN')
      const agent = await createPlatformStaff(db, 'SUPPORT_AGENT')
      await addFactor(db, boss)
      await addFactor(db, other)
      await addFactor(db, agent)
      const otherSid = await signIn(db, other, 'aal2')
      const agentSid = await signIn(db, agent, 'aal2')

      // A security manager who is not a Super Admin.
      await asSystem(db, null)
      const role = await value<string>(db, `insert into public.platform_roles (code, name, is_super) values ($1, 'Security desk', false) returning id`,
        [`SEC_${randomUUID().slice(0, 6).toUpperCase()}`])
      await db.query(`insert into public.platform_role_permissions (role_id, module, action) values ($1, 'security', 'view'), ($1, 'security', 'manage')`, [role])
      const desk = randomUUID()
      await db.query(`insert into auth.users (id, email) values ($1, 'desk@platform.example')`, [desk])
      await db.query(`insert into public.platform_staff (user_id, email, full_name, role_id, merchant_scope) values ($1, 'desk@platform.example', 'Desk', $2, 'ALL')`, [desk, role])
      await addFactor(db, desk)

      // Without the code even a Super Admin cannot reset anyone.
      await signIn(db, boss, 'aal1')
      await expectError(db, `select public.platform_staff_mfa_reset($1, 'Lost phone on the bus')`, [agent], /MFA_REQUIRED/)

      await signIn(db, desk, 'aal2')
      await expectError(db, `select public.platform_staff_mfa_reset($1, 'Lost phone on the bus')`, [other], /only a Super Admin/)
      await expectError(db, `select public.platform_staff_mfa_reset($1, 'no')`, [agent], /say why/)
      const r = await value<{ factors_removed: number; sessions_ended: number }>(db,
        `select public.platform_staff_mfa_reset($1, 'Lost phone on the bus')`, [agent])
      expect(r).toEqual({ factors_removed: 1, sessions_ended: 1 })

      await signIn(db, boss, 'aal2')
      await db.query(`select public.platform_staff_mfa_reset($1, 'New phone for the trip')`, [other])

      await asSystem(db, null)
      expect(await value(db, `select count(*)::int from auth.mfa_factors where user_id = any($1)`, [[agent, other]])).toBe(0)
      expect(await value(db, `select count(*)::int from auth.sessions where id = any($1)`, [[agentSid, otherSid]])).toBe(0)
      expect(await value(db, `select count(*)::int from public.platform_audit_logs where action = 'security.staff_mfa_reset'`)).toBe(2)
      // The others keep theirs.
      expect(await value(db, `select count(*)::int from auth.mfa_factors where user_id = any($1)`, [[boss, desk]])).toBe(2)

      // Signing in again: the set-up, not the code box.
      await signIn(db, agent, 'aal1')
      expect(await value<Me>(db, `select public.platform_me()`)).toMatchObject({ mfa_required: true, mfa_enrolled: false })
    }))

  it('closes support sessions to a sign-in without the code', () =>
    inTx(async (db) => {
      const agent = await createPlatformStaff(db, 'SUPPORT_AGENT')
      await addFactor(db, agent)
      const sid = await signIn(db, agent, 'aal2')
      await asSystem(db, null)
      const merchant = await value<string>(db, `select id from public.merchants order by created_at limit 1`)
      await db.query(`insert into public.support_sessions (staff_user_id, merchant_id, reason, expires_at)
        values ($1, $2, 'Checking a courier booking for the shop', now() + interval '1 hour')`, [agent, merchant])
      await signIn(db, agent, 'aal2', sid)
      expect(await value(db, `select public._support_session_id() is not null`)).toBe(true)
      await signIn(db, agent, 'aal1')
      expect(await value(db, `select public._support_session_id() is not null`)).toBe(false)
    }))
})
