import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, inTx, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff, inventory, sellOn } from '../support/fixtures'

afterAll(closePool)

// Shopify, partly delivered (26 Nov 2026, Atheron #1066): Delivered on Shopify, the items sent back recorded
// there once received here, and stock never counted twice. The Shopify calls are in the channels function
// (tested with mocked Shopify); here: when the job is queued, what it is told, what it saves, and the guard.

const phone = () => `0171${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`

async function shopify(db: Db, settings: Record<string, unknown> = {}) {
  await asService(db)
  const id = await value<string>(db, `select (public.channel_upsert($1, null)).id`, [JSON.stringify({ platform: 'SHOPIFY', shop_domain: `pr${Math.floor(Math.random() * 1e6)}.myshopify.com`, auth_mode: 'TOKEN' })])
  await asSystem(db)
  await db.query(`update public.sales_channels set status = 'CONNECTED', settings = settings || $2::jsonb,
    locations = '[{"id":"gid://shopify/Location/1","name":"Shop location","active":true}]' where id = $1`, [id, JSON.stringify(settings)])
  return id
}

/** Sunset I in M and L, a Shopify order for one of each, shipped and partly delivered by the courier. */
async function partlyDelivered(db: Db, settings: Record<string, unknown> = { location_id: 'gid://shopify/Location/1', inventory_sync: true }) {
  const n = phone()
  const p = await createProduct(db, { name: 'Sunset I', price: 1860, variants: [{ sku: `SUN-M-${n}`, title: 'M', stock: 5 }, { sku: `SUN-L-${n}`, title: 'L', stock: 5 }] })
  const [m, l] = p.variantIds
  const c = await shopify(db, settings)
  await asSystem(db)
  await db.query(`insert into public.sales_channel_variants(channel_id, external_variant_id, external_product_id, variant_id, sku, last_pushed_qty)
    values ($1, 'ext-M', 'p1', $2, $4, 5), ($1, 'ext-L', 'p1', $3, $5, 5)`, [c, m, l, `SUN-M-${n}`, `SUN-L-${n}`])
  const o = await createOrder(db, { phone: phone(), items: [{ variantId: m, quantity: 1 }, { variantId: l, quantity: 1 }] })
  const ext = String(Math.floor(Math.random() * 1e9))
  await asSystem(db)
  await db.query(`update public.orders set sales_channel_id = $2, external_order_id = $3 where id = $1`, [o.id, c, ext])
  await sellOn(db, 'SHOPIFY')
  await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  await asSystem(db)
  const courier = await value<string>(db, `select id from public.couriers limit 1`)
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, 70)`, [o.id, courier, `DA${Math.floor(Math.random() * 1e9)}`])
  await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
  await db.query(`select public.apply_shipment_status($1, 'PARTIALLY_DELIVERED', 'Customer kept part', null, null, 'WEBHOOK', $2, $3)`,
    [ship, JSON.stringify({ event: 'order.partial-delivery', collected_amount: 1980 }), `k-${ship}-pd`])
  const items = await db.query<{ id: string; variant_title: string }>(`select id, variant_title from public.order_items where order_id = $1`, [o.id])
  const item = (size: string) => items.rows.find((r) => r.variant_title === size)!.id
  return { id: o.id, c, ext, m, l, itemM: item('M'), itemL: item('L') }
}

const jobs = async (db: Db, orderId: string) => {
  await asSystem(db)
  return value<number>(db, `select count(*)::int from public.channel_sync_jobs where kind = 'FULFILL' and ref_id = $1 and status = 'PENDING'`, [orderId])
}
const finishJobs = async (db: Db, orderId: string) => {
  await asSystem(db)
  await db.query(`select public.channel_job_finish(id, 'DONE') from public.channel_sync_jobs where ref_id = $1 and status = 'PENDING'`, [orderId])
}
const context = async (db: Db, orderId: string) => {
  await asService(db)
  return value<Record<string, any>>(db, `select public.channel_fulfillment_context($1)`, [orderId])
}
const receive = async (db: Db, orderId: string, items: Array<{ order_item_id: string; quantity: number; condition: string }>) => {
  await asUser(db, await createStaff(db, 'OWNER'))
  await db.query(`select public.process_order_return($1, $2, 'Received at the scanner')`, [orderId, JSON.stringify(items)])
}

describe('Shopify: a partly delivered order', () => {
  it('is marked Delivered on Shopify, like a delivered one', () =>
    inTx(async (db) => {
      const o = await partlyDelivered(db)
      await asSystem(db)
      expect(await value<string>(db, `select status::text from public.orders where id = $1`, [o.id])).toBe('PARTIALLY_DELIVERED')
      expect(await value<string>(db, `select delivered_status from public.channel_fulfillments where order_id = $1 and source = 'APP'`, [o.id])).toBe('PENDING')
      expect(await jobs(db, o.id)).toBe(1)
    }))

  it('items received back queue the store sync, which is told each item (good / damaged), whether it counts stock here, and the location', () =>
    inTx(async (db) => {
      const o = await partlyDelivered(db)
      await finishJobs(db, o.id)
      expect((await context(db, o.id)).return_lines).toEqual([])

      await receive(db, o.id, [{ order_item_id: o.itemL, quantity: 1, condition: 'RESTOCK' }])
      expect(await jobs(db, o.id)).toBe(1)
      const ctx = await context(db, o.id)
      expect(ctx.order.status).toBe('PARTIALLY_DELIVERED')
      expect(ctx.settings).toMatchObject({ partial_returns: true, location_id: 'gid://shopify/Location/1', inventory_sync: true })
      expect(ctx.return_lines).toEqual([{ external_variant_id: 'ext-L', name: 'Sunset I · L', returned: 1, damaged: 0, tracked: true }])
      // Back in stock here, once (Shopify's count is then set from here).
      expect((await inventory(db, o.l)).on_hand).toBe(5)

      // A damaged one is told too (and queues the sync again).
      await finishJobs(db, o.id)
      await receive(db, o.id, [{ order_item_id: o.itemM, quantity: 1, condition: 'DAMAGED' }])
      expect(await jobs(db, o.id)).toBe(1)
      const lines = (await context(db, o.id)).return_lines as Array<Record<string, unknown>>
      expect(lines).toHaveLength(2)
      expect(lines).toEqual(expect.arrayContaining([
        expect.objectContaining({ external_variant_id: 'ext-M', returned: 0, damaged: 1 }),
        expect.objectContaining({ external_variant_id: 'ext-L', returned: 1, damaged: 0 }),
      ]))
    }))

  it('saves what was recorded on Shopify, writes it in the order log, and logs a failure once (not while retrying)', () =>
    inTx(async (db) => {
      const o = await partlyDelivered(db)
      await receive(db, o.id, [{ order_item_id: o.itemL, quantity: 1, condition: 'RESTOCK' }])
      await asService(db)
      await db.query(`select public.channel_order_sync_update($1, $2)`, [o.id, JSON.stringify({ return_error: 'Shopify did not answer in time — will try again' })])
      await db.query(`select public.channel_order_sync_update($1, $2)`, [o.id, JSON.stringify({ return_error: 'Shopify refused: the app needs write_orders.' })])
      await db.query(`select public.channel_order_sync_update($1, $2)`, [o.id, JSON.stringify({
        store_returned: { 'ext-L': [1, 0] }, return_error: '', return_note: "Shopify: 1 × Sunset I · L recorded as sent back (return #1066-R1). Shopify's stock is set from here, so nothing is added twice." })])
      await asSystem(db)
      const row = await value<Record<string, any>>(db, `select to_jsonb(s) from public.channel_order_sync s where order_id = $1`, [o.id])
      expect(row).toMatchObject({ store_returned: { 'ext-L': [1, 0] }, return_error: null })
      expect(row.returned_at).toBeTruthy()
      const logs = await db.query<{ message: string }>(`select message from public.order_status_history where order_id = $1 and event = 'CHANNEL_SYNC'`, [o.id])
      expect(logs.rows.map((r) => r.message).sort()).toEqual([
        'Returned items not recorded on Shopify: Shopify refused: the app needs write_orders.',
        "Shopify: 1 × Sunset I · L recorded as sent back (return #1066-R1). Shopify's stock is set from here, so nothing is added twice.",
      ])
    }))

  it('the switch is shown and saved, and the job reads it; "send again" clears the error', () =>
    inTx(async (db) => {
      const o = await partlyDelivered(db)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      expect((await value<Record<string, any>>(db, `select public.channel_inventory_overview($1)`, [o.c])).channel.settings.partial_returns).toBe(true)
      await db.query(`select public.channel_sync_settings_save($1, '{"partial_returns": false}')`, [o.c])
      expect((await value<Record<string, any>>(db, `select public.channel_inventory_overview($1)`, [o.c])).channel.settings.partial_returns).toBe(false)
      expect((await context(db, o.id)).settings.partial_returns).toBe(false)

      await asService(db)
      await db.query(`select public.channel_order_sync_update($1, '{"return_error": "Shopify would not open the return: x"}')`, [o.id])
      await asUser(db, owner)
      await db.query(`select public.channel_order_sync_retry($1)`, [o.id])
      await asSystem(db)
      expect(await value(db, `select return_error from public.channel_order_sync where order_id = $1`, [o.id])).toBeNull()
    }))
})

describe("Shopify's own restock of a partly delivered order", () => {
  const line = (id: string, variant: string) => ({ line_id: id, refund_id: `r${id}`, created_at: new Date(Date.now() + 1000).toISOString(), external_variant_id: variant, quantity: 1, location_id: '1' })
  const marker = (db: Db, c: string, variant: string) => value<number>(db, `select last_pushed_qty from public.sales_channel_variants where channel_id = $1 and external_variant_id = $2`, [c, variant])

  it('a line that counts stock here: expected, not counted twice; a line that never counted stock here: a real change, left to the stock sync', () =>
    inTx(async (db) => {
      const o = await partlyDelivered(db)
      await asSystem(db)
      await db.query(`update public.sales_channels set settings = settings || '{"restock_guard_since": "2020-01-01T00:00:00Z"}' where id = $1`, [o.c])
      // The M was sold before stock was counted here (like #1066): returning it puts nothing back here.
      await db.query(`update public.order_items set track_inventory = false where id = $1`, [o.itemM])

      await asService(db)
      expect(await value(db, `select public.channel_store_restock_seen($1, $2, $3)`, [o.c, o.ext, JSON.stringify([line('701', 'ext-L')])])).toEqual({ status: 'OK', ignored: 1 })
      expect(await value(db, `select public.channel_store_restock_seen($1, $2, $3)`, [o.c, o.ext, JSON.stringify([line('702', 'ext-M')])])).toEqual({ status: 'OK', ignored: 0 })
      await asSystem(db)
      expect(await marker(db, o.c, 'ext-L')).toBe(6) // Shopify's +1 is expected, so its count is set back to ours
      expect(await marker(db, o.c, 'ext-M')).toBe(5) // Shopify's +1 is a real change: two-way stock takes it here
    }))
})
