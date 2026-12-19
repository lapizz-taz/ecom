import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asService, asSystem, asUser, closePool, expectError, inTx, one, value, type Db } from '../support/db'
import { createPlatformStaff, createProduct, createStaff, orderPayload, setSetting, type OrderInput } from '../support/fixtures'

afterAll(closePool)

// SQL 56 (security audit run 7, the steps it skipped).

const asStaff = (db: Db, id: string) => asUser(db, id, 'staff@platform.example', null)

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

async function checkout(db: Db, input: OrderInput) {
  await asService(db)
  const check = await one<{ id: string }>(db, `select id from public.record_fraud_check($1)`, [
    JSON.stringify({ phone: input.phone ?? '01711000001', provider: 'internal', provider_counts: {} })])
  const placed = await value<{ id: string }>(db, `select public.place_storefront_order($1, $2)`, [JSON.stringify(orderPayload(input)), check.id])
  await asSystem(db)
  return placed
}

describe('security: the steps run 7 skipped (SQL 56)', () => {
  it('keeps the settings with pages of their own to staff covering every store', () =>
    inTx(async (db) => {
      const code = await role(db, ['sms.edit', 'settings.edit', 'subscriptions.manage', 'support.manage'])
      const scoped = await createPlatformStaff(db, code, { scope: 'ASSIGNED', merchants: [MERCHANT_1] })
      const everywhere = await createPlatformStaff(db, code)

      await asStaff(db, scoped)
      const calls = [
        `select public.platform_usage_policy_save('sms', '{}'::jsonb, 'Change the rules')`,
        `select public.platform_signup_settings_save('{"enabled": false}'::jsonb, 'Close sign-up')`,
        `select public.platform_signup_offer_save('{"trial_days": "2"}'::jsonb, 'New offer')`,
        `select public.platform_support_settings_save('{}'::jsonb, 'Support rules')`,
        `select public.platform_cost_assumptions_save('{}'::jsonb, 'Costs')`,
      ]
      for (const sql of calls) await expectError(db, sql, [], /every store/)

      // Someone covering every store gets past the store check (the values may still be refused on their own merits).
      await asStaff(db, everywhere)
      for (const sql of calls) {
        await db.query('savepoint s')
        try { await db.query(sql) } catch (e) { expect(String((e as Error).message)).not.toMatch(/every store/) }
        await db.query('rollback to savepoint s')
      }
    }))

  it('hides item costs in the merge history from staff who may not see costs', () =>
    inTx(async (db) => {
      await setSetting(db, 'fraud', { enabled: false })
      const belt = (await createProduct(db, { name: 'Belt', price: 500, cost: 200, stock: 20 })).variantIds[0]
      const phone = '01712345699'
      const a = await checkout(db, { phone, items: [{ variantId: belt, quantity: 1 }] })
      await db.query(`update public.orders set created_at = now() - interval '60 minutes' where id = $1`, [a.id])
      await checkout(db, { phone, items: [{ variantId: belt, quantity: 2 }] })
      expect(Number(await value(db, `select count(*) from public.order_merges where order_id = $1`, [a.id]))).toBe(1)

      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const full = await value<any>(db, `select public.order_merge_info($1)`, [a.id])
      expect(full.merges[0].items[0]).toHaveProperty('unit_cost')

      const caller = await createStaff(db, 'CALL')
      await asUser(db, caller)
      const info = await value<any>(db, `select public.order_merge_info($1)`, [a.id])
      expect(info.merges[0].items.length).toBeGreaterThan(0)
      expect(info.merges[0].items[0]).not.toHaveProperty('unit_cost')
      expect(info.merges[0].items[0]).toHaveProperty('quantity')
      // The table itself is not read directly.
      await expectError(db, `select items from public.order_merges limit 1`, [], /permission denied/)
    }))

  it('rings only the business whose line the call came in on', () =>
    inTx(async (db) => {
      await asSystem(db)
      const id = await value<string>(db, `select id from public.pbx_businesses where is_primary`)
      await db.query(`update public.pbx_businesses set did = '09639123456', trunk_host = 'sip.iptsp.example' where id = $1`, [id])
      const code = await value<number>(db, `select code from public.pbx_businesses where id = $1`, [id])
      await asService(db)
      // A call delivered by another business's line, for this business's number: refused.
      const other = await value<any>(db, `select public.pbx_gw_inbound_start('09639123456', '01722000444', $1, $2)`, [`x-${randomUUID()}`, code + 1000])
      expect(other).toMatchObject({ allow: false, reason: 'UNKNOWN_NUMBER' })
      // Its own line: not refused for the number (it may still be refused for the line's own state).
      const own = await value<any>(db, `select public.pbx_gw_inbound_start('09639123456', '01722000444', $1, $2)`, [`y-${randomUUID()}`, code])
      expect(own.reason).not.toBe('UNKNOWN_NUMBER')
    }))
})
