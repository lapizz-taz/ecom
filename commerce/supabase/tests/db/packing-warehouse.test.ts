import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, expectError, inTx, value } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 34 (16 Dec 2026, the owner): packing mode on the phone, the warehouse map with product places, and AI rack
// photos that a manager turns on (Super Admin's feature can switch them off).

const PHOTO = `data:image/jpeg;base64,${'A'.repeat(400)}`
type Queue = { orders: Array<{ id: string; order_number: string; items: Array<{ name: string; quantity: number; location: { rack: string; shelf: number } | null }>; packing: { name: string; mine: boolean } | null }>; waiting: number }

describe('packing mode', () => {
  it('lists approved orders not packed yet with their items and places, lets one packer take an order, and Done makes it Ready to ship', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 10 })
      const order = await createOrder(db, { items: [{ variantId: ring.variantIds[0], quantity: 2 }] })
      const notYet = await createOrder(db, { items: [{ variantId: ring.variantIds[0], quantity: 1 }] })
      await advanceOrder(db, order.id, ['CONFIRMED'])

      const packer = await createStaff(db, 'OWNER')
      await asUser(db, packer)
      const rack = await value<{ id: string }>(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: 'B', shelves: 5 })])
      await db.query(`select public.warehouse_locations_save($1::jsonb)`, [JSON.stringify([{ product_id: ring.productId, rack_id: rack.id, shelf: 3 }])])

      const q = await value<Queue>(db, `select public.packing_queue()`)
      const mine = q.orders.find((o) => o.id === order.id)!
      expect(mine.items[0]).toMatchObject({ name: 'Moon Ring', quantity: 2, location: { rack: 'B', shelf: 3 } })
      expect(q.orders.some((o) => o.id === notYet.id)).toBe(false)

      expect(await value(db, `select public.packing_claim($1)`, [order.id])).toMatchObject({ ok: true })
      const other = await createStaff(db, 'OWNER')
      await asUser(db, other)
      expect(await value(db, `select public.packing_claim($1)`, [order.id])).toMatchObject({ ok: false })
      expect((await value<Queue>(db, `select public.packing_queue()`)).orders.find((o) => o.id === order.id)!.packing).toMatchObject({ mine: false })

      await asUser(db, packer)
      expect(await value(db, `select public.packing_done($1)`, [order.id])).toMatchObject({ result: 'OK', status: 'READY_TO_SHIP' })
      expect(await value(db, `select public.packing_done($1)`, [order.id])).toMatchObject({ result: 'ALREADY' })
      expect((await value<Queue>(db, `select public.packing_queue()`)).orders.some((o) => o.id === order.id)).toBe(false)
      await asSystem(db)
      expect(await value(db, `select count(*)::int from public.order_status_history where order_id = $1 and event = 'PACKED'`, [order.id])).toBe(1)
      await asUser(db, packer)
      // An order not approved yet cannot be packed.
      await expectError(db, `select public.packing_done($1)`, [notYet.id], /not approved yet/)
    }))

  it('needs the fulfil permission', () =>
    inTx(async (db) => {
      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.packing_queue()`, [], /orders.fulfill|permission/i)
    }))
})

describe('warehouse map', () => {
  it('racks, places (one per product or size), photos with a mark, Where is it, and a smaller rack frees shelves', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Leaf Bracelet', price: 690, variants: [{ sku: 'LB-G', title: 'Gold', stock: 3 }, { sku: 'LB-S', title: 'Silver', stock: 3 }] })
      const owner = await createStaff(db, 'OWNER')
      const raw = async <T,>(sql: string, params: unknown[]) => { await asSystem(db); const v = await value<T>(db, sql, params); await asUser(db, owner); return v }
      await asUser(db, owner)
      const a = await value<{ id: string }>(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: 'A', x: 2, y: 1, shelves: 4 })])
      const photo = await value<{ id: string }>(db, `select public.warehouse_photo_add($1, $2, 1200, 900)`, [a.id, PHOTO])
      const save = (items: unknown[]) => db.query(`select public.warehouse_locations_save($1::jsonb)`, [JSON.stringify(items)])
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 4, photo_id: photo.id, box: { x: 0.1, y: 0.2, w: 0.3, h: 0.2 }, source: 'AI', confidence: 0.9 }])
      // Saving again moves it (one place per product); a size can have its own.
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 2 }])
      const silver = ring.variantIds[1]
      await save([{ product_id: ring.productId, variant_id: silver, rack_id: a.id, shelf: 1 }])
      expect(await raw(`select count(*)::int from public.product_locations where product_id = $1`, [ring.productId])).toBe(2)

      const found = await value<Array<{ name: string; location: { rack: string; shelf: number }; variants: Array<{ title: string; location: { shelf: number } | null }> }>>(
        db, `select public.warehouse_search('leaf')`)
      expect(found[0].location).toMatchObject({ rack: 'A', shelf: 2 })
      expect(found[0].variants.find((v) => v.title === 'Silver')!.location).toMatchObject({ shelf: 1 })

      const detail = await value<{ photo: { id: string }; items: unknown[] }>(db, `select public.warehouse_rack_detail($1)`, [a.id])
      expect(detail.photo.id).toBe(photo.id)
      expect(detail.items).toHaveLength(2)

      // A box outside the photo is not kept.
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 2, photo_id: photo.id, box: { x: 2, y: 0, w: 0.1, h: 0.1 } }])
      expect(await raw(`select box from public.product_locations where product_id = $1 and variant_id is null`, [ring.productId])).toBeNull()

      await db.query(`select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ id: a.id, shelves: 1 })])
      expect(await raw(`select shelf from public.product_locations where product_id = $1 and variant_id is null`, [ring.productId])).toBeNull()
      const view = await value<{ racks: Array<{ name: string; products: number }>; ai: { on: boolean } }>(db, `select public.warehouse_view()`)
      expect(view.racks[0]).toMatchObject({ name: 'A', products: 2 })
      expect(view.ai.on).toBe(false)
    }))

  it('only staff with stock rights change racks; another store sees none of it', () =>
    inTx(async (db) => {
      await asUser(db, await createStaff(db, 'OWNER'))
      const rack = await value<{ id: string }>(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: 'C' })])
      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: 'D' })], /inventory.adjust|permission/i)
      const other = await createMerchant(db)
      await asUser(db, await createStaff(db, 'OWNER', undefined, other))
      await expectError(db, `select public.warehouse_rack_detail($1)`, [rack.id], /not found/i)
    }))
})

describe('AI rack photos', () => {
  it('are off until a manager turns them on, count this month, stop at 200, and Super Admin can switch the feature off', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const rack = await value<{ id: string }>(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: 'E' })])
      await expectError(db, `select public.warehouse_ai_begin($1)`, [rack.id], /are off/)
      await db.query(`select public.warehouse_ai_save(true)`)
      const scan = await value<string>(db, `select public.warehouse_ai_begin($1)`, [rack.id])
      await db.query(`select public.warehouse_ai_finish($1, 4)`, [scan])
      expect((await value<{ ai: { on: boolean; used: number } }>(db, `select public.warehouse_view()`)).ai).toMatchObject({ on: true, used: 1 })

      await asSystem(db)
      await db.query(`insert into public.warehouse_ai_scans (rack_id, found) select $1, 1 from generate_series(1, 199)`, [rack.id])
      await asUser(db, owner)
      await expectError(db, `select public.warehouse_ai_begin($1)`, [rack.id], /200 AI scans/)

      await asSystem(db)
      await db.query(`delete from public.warehouse_ai_scans`)
      await db.query(`update public.features set globally_enabled = false where code = 'warehouse_ai'`)
      await asUser(db, owner)
      await expectError(db, `select public.warehouse_ai_begin($1)`, [rack.id], /not in your plan/)
      await expectError(db, `select public.warehouse_ai_save(true)`, [], /warehouse_ai|feature|plan/i)
    }))
})
