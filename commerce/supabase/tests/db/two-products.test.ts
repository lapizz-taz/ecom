import { afterAll, describe, expect, it } from 'vitest'
import { asAnon, asService, asSystem, asUser, closePool, expectError, inTx, MERCHANT_1, value, type Db } from '../support/db'
import { createPlatformStaff, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 69: Order Management and AI Messaging are two products. AI Messaging is its own plan, or an add-on to an
// Order Management plan; stores that already set up the AI keep it.

type Products = {
  product: 'ORDERS' | 'AI'
  ai: { allowed: boolean; source: string; addon: { code: string; price: number } | null; replies: number | null }
  offers: { addons: Array<{ code: string; price: number; replies: number }>; plans: Array<{ code: string; price: number }> }
  pending: { invoice_id: string; total: number; code: string } | null
}

/** MERCHANT_1 on a plan, ten days into a thirty-day period. */
async function onPlan(db: Db, code: string) {
  await asSystem(db, null)
  await db.query(`update public.subscriptions set ended_at = now() where merchant_id = $1 and ended_at is null`, [MERCHANT_1])
  await db.query(`insert into public.subscriptions (merchant_id, plan_id, status, price, currency, billing_interval, started_at, current_period_start, current_period_end)
    select $1, p.id, 'ACTIVE', p.price, 'BDT', 'MONTH', now() - interval '10 days', now() - interval '10 days', now() + interval '20 days'
    from public.plans p where p.code = $2`, [MERCHANT_1, code])
  await db.query(`delete from public.merchant_features where merchant_id = $1 and feature_code = 'ai_messaging'`, [MERCHANT_1])
  await db.query(`update public.subscription_addons set ended_at = now() where merchant_id = $1 and ended_at is null`, [MERCHANT_1])
}

/** bKash on for paying the add-on's invoice (the add-ons themselves are on sale from SQL 69: ৳4,000 and ৳5,600). */
async function addonsOnSale(db: Db) {
  await asSystem(db, null)
  await db.query(`update public.platform_settings set value = jsonb_set(value, '{bkash,enabled}', 'true') where key = 'billing_gateways'`)
}

/** Take both add-ons off sale, as Super Admin's "On sale" switch does. */
async function addonsHidden(db: Db) {
  await asSystem(db, null)
  await db.query(`update public.plan_addons set is_public = false where code in ('AI_STARTER_ADDON', 'AI_PRO_ADDON')`)
}

async function asOwner(db: Db) {
  const owner = await createStaff(db, 'OWNER')
  await asUser(db, owner)
  return owner
}

const products = (db: Db) => value<Products>(db, `select public.my_products()`)
const aiOn = async (db: Db) => {
  await asSystem(db, null)
  return value<boolean>(db, `select public._platform_ai_feature($1)`, [MERCHANT_1])
}

describe('two products', () => {
  it('AI Messaging has its own plans; public Order Management plans no longer include it; hidden ones keep what they have', () =>
    inTx(async (db) => {
      await asSystem(db, null)
      const plans = await value<Array<{ code: string; product: string; ai: boolean | null; is_public: boolean }>>(db,
        `select jsonb_agg(jsonb_build_object('code', code, 'product', product, 'ai', (features ->> 'ai_messaging')::boolean, 'is_public', is_public))
         from public.plans where status = 'ACTIVE'`)
      expect(plans.find((p) => p.code === 'AI_STARTER')).toMatchObject({ product: 'AI', ai: true })
      expect(plans.find((p) => p.code === 'AI_PRO')).toMatchObject({ product: 'AI', ai: true })
      for (const p of plans.filter((x) => x.product === 'ORDERS' && x.is_public)) expect(p.ai).toBe(false)
      expect(Number(await value(db, `select price from public.plans where code = 'AI_STARTER'`))).toBe(5000)
      expect(Number(await value(db, `select price from public.plans where code = 'AI_PRO'`))).toBe(7000)
      expect(await value(db, `select (limits ->> 'ai_replies')::int from public.plans where code = 'AI_STARTER'`)).toBe(6600)
      // As add-ons: 20% less than on their own, same replies, on sale.
      const addons = await value<Array<{ code: string; price: number; is_public: boolean; replies: number }>>(db,
        `select jsonb_agg(jsonb_build_object('code', code, 'price', price, 'is_public', is_public, 'replies', (grants ->> 'ai_replies')::int) order by sort_order)
         from public.plan_addons where code in ('AI_STARTER_ADDON', 'AI_PRO_ADDON')`)
      expect(addons.map((a) => [a.code, Number(a.price), a.is_public, a.replies])).toEqual([
        ['AI_STARTER_ADDON', 4000, true, 6600], ['AI_PRO_ADDON', 5600, true, 10000]])
    }))

  it('an Order Management store without the add-on has no AI; with a paid add-on it does, and renewals bill it', () =>
    inTx(async (db) => {
      await addonsOnSale(db)
      await onPlan(db, 'GROWTH')
      expect(await aiOn(db)).toBe(false)
      await asOwner(db)
      const before = await products(db)
      expect(before).toMatchObject({ product: 'ORDERS', ai: { allowed: false, source: 'NONE', addon: null } })
      expect(before.offers.addons.map((a) => a.code)).toEqual(['AI_STARTER_ADDON', 'AI_PRO_ADDON'])

      // The invoice covers the twenty days left of the thirty: two thirds of ৳4,000, in whole taka.
      const inv = await value<{ id: string; total: number }>(db, `select public.billing_addon_buy('ai_starter_addon')`)
      expect(Number(inv.total)).toBeGreaterThanOrEqual(2666)
      expect(Number(inv.total)).toBeLessThanOrEqual(2668)
      expect((await products(db)).pending).toMatchObject({ code: 'AI_STARTER_ADDON' })
      // Nothing changes until it is paid.
      expect(await aiOn(db)).toBe(false)

      await asService(db, MERCHANT_1)
      const pay = await value<{ reference: string }>(db, `select public.billing_gateway_payment_create($1, 'bkash')`, [inv.id])
      await db.query(`select public.billing_gateway_confirm($1, 'bkash', 'TRX-AI-ADDON-1', $2, true, '{"source":"IPN","currency":"BDT"}')`, [pay.reference, inv.total])
      expect(await aiOn(db)).toBe(true)
      expect(await value(db, `select (public.merchant_entitlements($1) -> 'ai_messaging' ->> 'enabled')::boolean`, [MERCHANT_1])).toBe(true)

      await asOwner(db)
      const after = await products(db)
      expect(after.ai).toMatchObject({ allowed: true, source: 'ADDON', addon: { code: 'AI_STARTER_ADDON' }, replies: 6600 })
      expect(after.pending).toBeNull()
      // A second AI add-on is not sold on top of the first.
      await expectError(db, `select public.billing_addon_buy('AI_PRO_ADDON')`, [], /already on your plan/)

      // The next renewal bills the plan and the add-on as two lines.
      await asSystem(db, null)
      const lines = await value<Array<{ kind: string; amount: number }>>(db, `select i.lines from public.subscriptions s,
        lateral public._billing_invoice_for(s, s.current_period_end, s.current_period_end + interval '1 month') i
        where s.merchant_id = $1 and s.ended_at is null`, [MERCHANT_1])
      expect(lines.map((l) => l.kind)).toEqual(expect.arrayContaining(['plan', 'addon']))
      expect(Number(lines.find((l) => l.kind === 'addon')?.amount)).toBe(4000)
    }))

  it('a store the platform team switched off stays off even with the add-on; a kept store has AI without one', () =>
    inTx(async (db) => {
      await onPlan(db, 'GROWTH')
      await asSystem(db, null)
      await db.query(`insert into public.merchant_features (merchant_id, feature_code, enabled, reason) values ($1, 'ai_messaging', true, 'Kept: test')`, [MERCHANT_1])
      expect(await aiOn(db)).toBe(true)
      await asOwner(db)
      expect((await products(db)).ai).toMatchObject({ allowed: true, source: 'KEPT' })

      await asSystem(db, null)
      await db.query(`update public.merchant_features set enabled = false, reason = 'Off: test' where merchant_id = $1 and feature_code = 'ai_messaging'`, [MERCHANT_1])
      await db.query(`insert into public.subscription_addons (merchant_id, subscription_id, addon_id, price)
        select $1, s.id, a.id, 4000 from public.subscriptions s, public.plan_addons a
        where s.merchant_id = $1 and s.ended_at is null and a.code = 'AI_STARTER_ADDON'`, [MERCHANT_1])
      expect(await aiOn(db)).toBe(false)
      await asOwner(db)
      expect((await products(db)).ai).toMatchObject({ allowed: false, source: 'OFF' })
    }))

  it('an AI Messaging store: AI on, no add-ons to buy, plan changes only between AI plans', () =>
    inTx(async (db) => {
      await addonsOnSale(db)
      await onPlan(db, 'AI_STARTER')
      expect(await aiOn(db)).toBe(true)
      await asOwner(db)
      const p = await products(db)
      expect(p).toMatchObject({ product: 'AI', ai: { allowed: true, source: 'PLAN', replies: 6600 }, offers: { addons: [] } })
      await expectError(db, `select public.billing_addon_buy('AI_STARTER_ADDON')`, [], /already your plan/)
      const options = await value<{ plans: Array<{ code: string }> }>(db, `select public.billing_plan_options()`)
      expect(options.plans.map((x) => x.code).sort()).toEqual(['AI_PRO', 'AI_STARTER'])
      await expectError(db, `select public.billing_choose_plan('GROWTH')`, [], /contact Fullfilio/)
      // Moving up within AI Messaging raises the usual plan-change invoice.
      const change = await value<{ applied: boolean; total: number }>(db, `select public.billing_choose_plan('AI_PRO')`)
      expect(change).toMatchObject({ applied: false })
      expect(Number(change.total)).toBe(7000)
    }))

  it('only the owner or settings managers buy it; hidden or unpriced add-ons are not sold', () =>
    inTx(async (db) => {
      await onPlan(db, 'GROWTH')
      await addonsHidden(db)
      await asOwner(db)
      await expectError(db, `select public.billing_addon_buy('AI_STARTER_ADDON')`, [], /not available/)
      await asSystem(db, null)
      await db.query(`update public.plan_addons set is_public = true, price = 0 where code = 'AI_STARTER_ADDON'`)
      await asOwner(db)
      await expectError(db, `select public.billing_addon_buy('AI_STARTER_ADDON')`, [], /not available/)
      await addonsOnSale(db)
      await asUser(db, await createStaff(db, 'CALL'))
      await expectError(db, `select public.billing_addon_buy('AI_STARTER_ADDON')`, [], /PERMISSION_DENIED|only the owner/)
      await asAnon(db)
      await expectError(db, `select public.billing_addon_buy('AI_STARTER_ADDON')`, [], /permission denied/)
      await expectError(db, `select public.my_products()`, [], /permission denied/)
    }))

  it('the website lists both products, the offer on Order Management only, and add-ons while on sale', () =>
    inTx(async (db) => {
      await asAnon(db)
      type Options = { plans: Array<{ code: string; product: string; offer: unknown }>; addons: Array<{ code: string; plan_code: string; replies: number; price: number }> }
      let o = await value<Options>(db, `select public.public_signup_options()`)
      expect(o.plans.find((p) => p.code === 'AI_STARTER')).toMatchObject({ product: 'AI', offer: null })
      expect(o.plans.find((p) => p.code === 'GROWTH')).toMatchObject({ product: 'ORDERS' })
      expect(o.addons).toEqual([
        expect.objectContaining({ code: 'AI_STARTER_ADDON', plan_code: 'AI_STARTER', replies: 6600 }),
        expect.objectContaining({ code: 'AI_PRO_ADDON', plan_code: 'AI_PRO', replies: 10000 }),
      ])
      expect(o.addons.map((a) => Number(a.price))).toEqual([4000, 5600])
      await addonsHidden(db)
      await asAnon(db)
      o = await value<Options>(db, `select public.public_signup_options()`)
      expect(o.addons).toEqual([])
    }))

  it('a WhatsApp sign-up request names the AI add-on with an Order Management plan, and ignores it with an AI plan', () =>
    inTx(async (db) => {
      const staff = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, staff, 'staff@platform.example', null)
      await value(db, `select public.platform_onboarding_save($1)`, [JSON.stringify({ method: 'online_payment', whatsapp_number: '+880 1811-000000', reminder_days: [3] })])
      await value(db, `select public.platform_setting_save('signup', $1, 'open WhatsApp sign-up')`, [JSON.stringify({ enabled: true, whatsapp: { enabled: true } })])
      await addonsOnSale(db)
      await asAnon(db)
      const base = { business_name: 'Nadia Crafts', full_name: 'Nadia Rahman', phone: '01712345678', email: 'nadia@shop.example', business_type: 'Fashion', sells_on: ['Facebook'], orders_per_month: '100-500' }
      const r = await value<{ id: string; message: string }>(db, `select public.public_signup_request($1)`,
        [JSON.stringify({ ...base, plan_code: 'GROWTH', ai_addon: 'AI_STARTER_ADDON' })])
      expect(r.message).toContain('AI Messaging Starter')
      await asSystem(db, null)
      expect(await value(db, `select ai_addon from public.signup_requests where id = $1`, [r.id])).toBe('AI_STARTER_ADDON')

      await asAnon(db)
      const ai = await value<{ id: string; message: string }>(db, `select public.public_signup_request($1)`,
        [JSON.stringify({ ...base, phone: '01812345678', email: 'rumi@shop.example', plan_code: 'AI_PRO', ai_addon: 'AI_STARTER_ADDON' })])
      expect(ai.message).toContain('AI Messaging Pro')
      await asSystem(db, null)
      expect(await value(db, `select ai_addon from public.signup_requests where id = $1`, [ai.id])).toBeNull()
    }))
})
