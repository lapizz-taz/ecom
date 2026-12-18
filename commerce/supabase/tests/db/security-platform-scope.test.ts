import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'
import { createPlatformStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 49 (security audit run 7, group D): Super Admin permissions and store scope.

const asStaff = (db: Db, id: string) => asUser(db, id, 'staff@platform.example', null)

/** A role of our own with exactly these rights (the standard roles do not have these mixes). */
async function role(db: Db, perms: string[]): Promise<string> {
  await asSystem(db, null)
  const code = `T_${randomUUID().slice(0, 8).toUpperCase()}`
  const id = await value<string>(db, `insert into public.platform_roles (code, name) values ($1, $1) returning id`, [code])
  for (const p of perms) {
    const [module, action] = p.split('.')
    await db.query(`insert into public.platform_role_permissions (role_id, module, action) values ($1, $2, $3)`, [id, module, action])
  }
  return code
}

describe('security: Super Admin permissions (SQL 49)', () => {
  it('lets only staff covering every store change platform-wide settings', () =>
    inTx(async (db) => {
      const code = await role(db, ['settings.edit', 'settings.manage', 'pbx.manage', 'subscriptions.manage'])
      const scoped = await createPlatformStaff(db, code, { scope: 'ASSIGNED', merchants: [MERCHANT_1] })
      const everywhere = await createPlatformStaff(db, code)

      await asStaff(db, scoped)
      await expectError(db, `select public.platform_pbx_settings_save('{"call_rate": 1}'::jsonb, 'Change the rate')`, [], /every store/)
      await expectError(db, `select public.platform_setting_save('billing', '{"grace_days": 7, "invoice_due_days": 3, "expire_after_days": 30}', 'x')`, [], /every store/)
      await expectError(db, `select public.platform_billing_gateway_toggle('bkash', false)`, [], /every store/)

      await asStaff(db, everywhere)
      await db.query(`select public.platform_setting_save('billing', '{"grace_days": 7, "invoice_due_days": 3, "expire_after_days": 30}', 'Billing rules')`)
      // Settings with a page of their own are not saved through the general save.
      await expectError(db, `select public.platform_setting_save('ai_billing', '{"enforce": false}', 'x')`, [], /its own page/)
    }))

  it('keeps who sees which stores to Super Admins, never for themselves', () =>
    inTx(async (db) => {
      const code = await role(db, ['employees.view', 'employees.edit', 'employees.manage'])
      const manager = await createPlatformStaff(db, code, { scope: 'ASSIGNED', merchants: [MERCHANT_1] })
      const superA = await createPlatformStaff(db, 'SUPER_ADMIN')
      const superB = await createPlatformStaff(db, 'SUPER_ADMIN')
      const other = await createPlatformStaff(db, 'VIEWER', { scope: 'ASSIGNED', merchants: [MERCHANT_1] })

      await asStaff(db, manager)
      await expectError(db, `select public.platform_staff_save($1)`, [JSON.stringify({ user_id: manager, merchant_scope: 'ALL' })], /only a Super Admin/)
      await expectError(db, `select public.platform_staff_save($1)`, [JSON.stringify({ user_id: other, merchant_scope: 'ALL' })], /only a Super Admin/)
      await expectError(db, `select public.platform_staff_save($1)`, [JSON.stringify({ user_id: superB, title: 'Changed' })], /only a Super Admin changes a Super Admin/)
      await expectError(db, `select public.platform_staff_assign($1, '{}'::uuid[])`, [other], /only a Super Admin/)

      await asStaff(db, superA)
      await db.query(`select public.platform_staff_save($1)`, [JSON.stringify({ user_id: other, merchant_scope: 'ALL' })])
      await expectError(db, `select public.platform_staff_save($1)`, [JSON.stringify({ user_id: superA, merchant_scope: 'ASSIGNED' })], /cannot change which stores you see/)
    }))

  it('refuses negative prices', () =>
    inTx(async (db) => {
      const superA = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asStaff(db, superA)
      await expectError(db, `select public.platform_subscription_action($1, 'change_plan', '{"price": -100, "reason": "Discount for the shop"}')`, [MERCHANT_1], /below 0/)
      await expectError(db, `select public.platform_plan_save('{"code": "neg", "name": "Neg", "price": 100, "overage": {"order_price": -5}}')`, [], /below 0/)
    }))

  it('adds up one person\'s credit grants to a store over a day for the second-approver rule', () =>
    inTx(async (db) => {
      const billing = await createPlatformStaff(db, 'BILLING_MANAGER')
      await asSystem(db, null)
      await db.query(`insert into public.platform_settings (key, value) values ('credits', '{"approval_threshold": 100}')
                      on conflict (key) do update set value = public.platform_settings.value || '{"approval_threshold": 100}'`)
      await asStaff(db, billing)
      const first = await value<Record<string, unknown>>(db, `select public.platform_credit_adjust($1, 'SMS', 60, 'PROMO', 'Welcome credits', null, $2)`, [MERCHANT_1, randomUUID()])
      expect(first).not.toHaveProperty('pending_approval')
      const second = await value<Record<string, unknown>>(db, `select public.platform_credit_adjust($1, 'SMS', 60, 'PROMO', 'More welcome credits', null, $2)`, [MERCHANT_1, randomUUID()])
      expect(second).toHaveProperty('pending_approval')
    }))

  it('lets only a Super Admin approve a new Super Admin', () =>
    inTx(async (db) => {
      const code = await role(db, ['employees.view', 'employees.approve'])
      const approver = await createPlatformStaff(db, code)
      const superA = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asSystem(db, null)
      const target = randomUUID()
      await db.query(`insert into auth.users (id, email) values ($1, $2)`, [target, `new-${target.slice(0, 6)}@platform.example`])
      const approval = await value<string>(db, `insert into public.platform_approvals (action, module, summary, payload, requested_by, reason)
        values ('grant_super_admin', 'employees', 'Make a colleague Super Admin', jsonb_build_object('user_id', $1::text,
          'role_id', (select id from public.platform_roles where code = 'SUPER_ADMIN')), $2, 'Adding a colleague') returning id`, [target, superA])
      await asStaff(db, approver)
      await db.query(`select public.platform_approval_decide($1, true, 'Looks fine')`, [approval]).catch(() => undefined)
      await asSystem(db, null)
      expect(await value(db, `select exists (select 1 from public.platform_staff s join public.platform_roles r on r.id = s.role_id
        where s.user_id = $1 and r.is_super)`, [target])).toBe(false)
    }))

  it('shows employees limited to some stores only those stores', () =>
    inTx(async (db) => {
      const superA = await createPlatformStaff(db, 'SUPER_ADMIN')
      const code = await role(db, ['merchants.view', 'merchants.manage', 'notifications.view'])
      const scoped = await createPlatformStaff(db, code, { scope: 'ASSIGNED', merchants: [MERCHANT_1] })
      const other = randomUUID()
      await asSystem(db, null)
      await db.query(`insert into public.merchants (id, name, slug) values ($1, 'Other Shop', $2)`, [other, `other-${other.slice(0, 6)}`])
      await db.query(`insert into public.platform_announcements (kind, severity, title, body, audience, status, created_by)
        values ('GENERAL', 'INFO', 'For the other shop', 'Only the other shop gets this notice', jsonb_build_object('type', 'MERCHANTS', 'merchants', jsonb_build_array($1::text)), 'SENT', $2)`,
        [other, superA])
      await asStaff(db, scoped)
      const list = await value<{ rows: Array<{ title: string }> }>(db, `select public.platform_announcements_list(100)`)
      expect(list.rows.map((r) => r.title)).not.toContain('For the other shop')
      const preview = await value<{ items: Array<{ id: string }> }>(db, `select public.platform_merchant_status_preview($1, 'ACTIVE')`, [[other, MERCHANT_1]])
      expect(preview.items.map((i) => i.id)).not.toContain(other)
      await asStaff(db, superA)
      const all = await value<{ rows: Array<{ title: string }> }>(db, `select public.platform_announcements_list(100)`)
      expect(all.rows.map((r) => r.title)).toContain('For the other shop')
    }))
})
