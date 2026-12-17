import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, type Db, expectError, inTx, value } from '../support/db'
import { createOrder, createPlatformStaff, createProduct, createStaff } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 43 (17 Dec 2026, the owner's pick): Super Admin → Store health. Each real store with the signals that say it may
// leave or may upgrade, counted from its own rows; the team logs a call and the store rests for a while.

type Signal = { code: string; kind: string; [k: string]: unknown }
type Store = {
  id: string; name: string; level: string; upgrade: boolean; signals: Signal[]; snoozed: boolean
  orders_30d: number; orders_prev_30d: number; orders_month: number; order_limit: number | null; last_active_at: string | null
  contact: { outcome: string; by: string; snooze_until: string | null } | null
}

async function orders(db: Db, merchant: string, n: number, ago: string | null = null) {
  const p = await createProduct(db, { price: 500, stock: 1000, merchantId: merchant })
  for (let i = 0; i < n; i++) {
    const o = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], merchantId: merchant })
    if (ago) {
      await asSystem(db, merchant)
      await db.query(`update public.orders set created_at = now() - $2::interval where id = $1`, [o.id, ago])
    }
  }
}
const backdate = async (db: Db, merchant: string, days: number) => {
  await asSystem(db, null)
  await db.query(`update public.merchants set created_at = now() - make_interval(days => $2) where id = $1`, [merchant, days])
}
async function health(db: Db): Promise<Store[]> {
  return (await value<{ stores: Store[] }>(db, `select public.platform_store_health()`)).stores
}
const codes = (s: Store) => s.signals.map((x) => x.code).sort()

describe('store health', () => {
  it('a store that stopped is at risk; a busy one near its order limit is an upgrade chance; demo stores are left out', () =>
    inTx(async (db) => {
      // Quiet: 25 orders 45 days ago, none since, nobody signs in.
      const quiet = await createMerchant(db)
      await orders(db, quiet, 25, '45 days')
      await backdate(db, quiet, 90)

      // Busy: on a plan with 10 orders a month, 9 this month, the owner signed in an hour ago.
      const busy = await createMerchant(db)
      await orders(db, busy, 9)
      await backdate(db, busy, 90)
      const owner = await createStaff(db, 'OWNER', undefined, busy)
      await asSystem(db, null)
      const plan = await value<string>(db, `insert into public.plans (code, name, price, limits) values ('HEALTH_TEST', 'Health test', 1600,
        '{"orders_per_month":10,"products":300,"staff":3}'::jsonb) returning id`)
      await db.query(`insert into public.subscriptions (merchant_id, plan_id, status, price, billing_interval) values ($1, $2, 'ACTIVE', 1600, 'MONTH')`, [busy, plan])
      await asSystem(db, busy)
      await db.query(`insert into public.user_presence (user_id, area, merchant_id, last_seen_at) values ($1, 'admin', $2, now() - interval '1 hour')`, [owner, busy])

      const demo = await createMerchant(db)
      await asSystem(db, null)
      await db.query(`update public.merchants set is_demo = true where id = $1`, [demo])

      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'admin@example.com', null)
      const list = await health(db)
      expect(list.find((s) => s.id === demo)).toBeUndefined()

      const q = list.find((s) => s.id === quiet)!
      expect(q.level).toBe('AT_RISK')
      expect(codes(q)).toEqual(['NO_ORDERS', 'NO_SIGN_IN', 'ORDERS_DROP', 'SETUP'])
      expect(q.signals.find((x) => x.code === 'NO_ORDERS')).toMatchObject({ kind: 'RISK', days: 45, count: 25 })
      expect(q.signals.find((x) => x.code === 'ORDERS_DROP')).toMatchObject({ count: 0, before: 25, pct: 100 })
      expect(q).toMatchObject({ orders_30d: 0, orders_prev_30d: 25, upgrade: false, last_active_at: null })

      const b = list.find((s) => s.id === busy)!
      expect(b.upgrade).toBe(true)
      expect(b.level).toBe('WATCH') // no courier connected yet
      expect(codes(b)).toEqual(['ORDER_LIMIT', 'SETUP'])
      expect(b.signals.find((x) => x.code === 'ORDER_LIMIT')).toMatchObject({ kind: 'UPGRADE', used: 9, limit: 10 })
      expect(b).toMatchObject({ orders_month: 9, order_limit: 10 })
      expect(b.last_active_at).toBeTruthy()
    }))

  it('logging a call keeps the outcome, rests the store and leaves a merchant note', () =>
    inTx(async (db) => {
      const shop = await createMerchant(db)
      await backdate(db, shop, 30)
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'admin@example.com', null)
      await expectError(db, `select public.platform_store_health_contact($1, 'MAYBE', null, 7)`, [shop], /VALIDATION/)
      await db.query(`select public.platform_store_health_contact($1, 'reached', 'Busy with Eid stock', 7)`, [shop])

      const s = (await health(db)).find((x) => x.id === shop)!
      expect(s.snoozed).toBe(true)
      expect(s.contact).toMatchObject({ outcome: 'REACHED', by: 'Platform SUPER_ADMIN' })
      await asSystem(db, null)
      expect(await value(db, `select body from public.merchant_notes where merchant_id = $1 order by created_at desc limit 1`, [shop]))
        .toBe('Store health call: Reached. Busy with Eid stock. Look again in 7 days.')
      expect(await value(db, `select count(*)::int from public.platform_audit_logs where action = 'merchant.health_contact' and merchant_id = $1`, [shop])).toBe(1)

      // 0 days: logged, not rested.
      await asUser(db, admin, 'admin@example.com', null)
      await db.query(`select public.platform_store_health_contact($1, 'NO_ANSWER', null, 0)`, [shop])
      expect((await health(db)).find((x) => x.id === shop)).toMatchObject({ snoozed: false, contact: { outcome: 'NO_ANSWER', snooze_until: null } })
    }))

  it('an employee sees only the stores assigned to them; a store owner sees nothing', () =>
    inTx(async (db) => {
      const mine = await createMerchant(db)
      const other = await createMerchant(db)
      const agent = await createPlatformStaff(db, 'SUPPORT_AGENT', { scope: 'ASSIGNED', merchants: [mine] })
      await asUser(db, agent, 'agent@example.com', null)
      const ids = (await health(db)).map((s) => s.id)
      expect(ids).toContain(mine)
      expect(ids).not.toContain(other)
      // A support agent may look, not log calls (merchants.edit).
      await expectError(db, `select public.platform_store_health_contact($1, 'REACHED', null, 7)`, [mine], /PERMISSION_DENIED/)

      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.platform_store_health()`, [], /PERMISSION_DENIED|permission/i)
    }))
})
