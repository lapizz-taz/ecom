import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, expectError, inTx, value } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 34 (16 Dec 2026, the owner): packing mode on the phone and the warehouse map with product places (set by hand).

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
  it('racks, places (one per product or size), Where is it, and a smaller rack frees shelves', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Leaf Bracelet', price: 690, variants: [{ sku: 'LB-G', title: 'Gold', stock: 3 }, { sku: 'LB-S', title: 'Silver', stock: 3 }] })
      const owner = await createStaff(db, 'OWNER')
      const raw = async <T,>(sql: string, params: unknown[]) => { await asSystem(db); const v = await value<T>(db, sql, params); await asUser(db, owner); return v }
      await asUser(db, owner)
      const a = await value<{ id: string }>(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: 'A', x: 2, y: 1, shelves: 4 })])
      const save = (items: unknown[]) => db.query(`select public.warehouse_locations_save($1::jsonb)`, [JSON.stringify(items)])
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 4 }])
      // Saving again moves it (one place per product); a size can have its own.
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 2 }])
      const silver = ring.variantIds[1]
      await save([{ product_id: ring.productId, variant_id: silver, rack_id: a.id, shelf: 1 }])
      expect(await raw(`select count(*)::int from public.product_locations where product_id = $1`, [ring.productId])).toBe(2)

      const found = await value<Array<{ name: string; location: { rack: string; shelf: number }; variants: Array<{ title: string; location: { shelf: number } | null }> }>>(
        db, `select public.warehouse_search('leaf')`)
      expect(found[0].location).toMatchObject({ rack: 'A', shelf: 2 })
      expect(found[0].variants.find((v) => v.title === 'Silver')!.location).toMatchObject({ shelf: 1 })

      const detail = await value<{ items: unknown[] }>(db, `select public.warehouse_rack_detail($1)`, [a.id])
      expect(detail.items).toHaveLength(2)
      // A shelf the rack does not have is not kept.
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 9 }])
      expect(await raw(`select shelf from public.product_locations where product_id = $1 and variant_id is null`, [ring.productId])).toBeNull()
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 2 }])

      await db.query(`select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ id: a.id, shelves: 1 })])
      expect(await raw(`select shelf from public.product_locations where product_id = $1 and variant_id is null`, [ring.productId])).toBeNull()
      const view = await value<{ racks: Array<{ name: string; products: number }> }>(db, `select public.warehouse_view()`)
      expect(view.racks[0]).toMatchObject({ name: 'A', products: 2 })
    }))

  // SQL 35: left, middle or right on the shelf.
  it('keeps the side on the shelf, shows it wherever the place is shown, and drops it with the shelf', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 4 })
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const a = await value<{ id: string }>(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: '2', shelves: 4 })])
      const save = (items: unknown[]) => db.query(`select public.warehouse_locations_save($1::jsonb)`, [JSON.stringify(items)])
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 3, side: 'left' }])
      const found = await value<Array<{ location: { shelf: number; side: string | null } }>>(db, `select public.warehouse_search('moon')`)
      expect(found[0].location).toMatchObject({ shelf: 3, side: 'LEFT' })
      const detail = await value<{ items: Array<{ side: string | null }> }>(db, `select public.warehouse_rack_detail($1)`, [a.id])
      expect(detail.items[0].side).toBe('LEFT')
      // Moved to the middle; an unknown side, or no shelf, keeps none.
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 3, side: 'MIDDLE' }])
      expect((await value<Array<{ location: { side: string } }>>(db, `select public.warehouse_search('moon')`))[0].location.side).toBe('MIDDLE')
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 3, side: 'TOP' }])
      expect((await value<Array<{ location: { side: string | null } }>>(db, `select public.warehouse_search('moon')`))[0].location.side).toBeNull()
      await save([{ product_id: ring.productId, rack_id: a.id, side: 'RIGHT' }])
      expect((await value<Array<{ location: { side: string | null } }>>(db, `select public.warehouse_search('moon')`))[0].location.side).toBeNull()
      // A rack made shorter drops the shelf and its side.
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 4, side: 'RIGHT' }])
      await db.query(`select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ id: a.id, shelves: 2 })])
      expect((await value<Array<{ location: { shelf: number | null; side: string | null } }>>(db, `select public.warehouse_search('moon')`))[0].location)
        .toMatchObject({ shelf: null, side: null })
    }))

  // SQL 36: Settings → Packing turns Packing mode and the Warehouse map on or off.
  it('saves the Packing switches for this store only, keeps what was not sent, and needs settings rights', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      expect(await value(db, `select public.packing_settings_save($1::jsonb)`, [JSON.stringify({ packing_mode: false })]))
        .toEqual({ packing_mode: false, warehouse_map: true })
      // Only the switch sent changes; the other keeps its value.
      expect(await value(db, `select public.packing_settings_save($1::jsonb)`, [JSON.stringify({ warehouse_map: false })]))
        .toEqual({ packing_mode: false, warehouse_map: false })
      expect(await value(db, `select value from public.settings where key = 'packing'`)).toEqual({ packing_mode: false, warehouse_map: false })
      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.packing_settings_save($1::jsonb)`, [JSON.stringify({ packing_mode: true })], /settings.manage|permission/i)
      // Another store has no row: both stay on there.
      const other = await createMerchant(db)
      await asUser(db, await createStaff(db, 'OWNER', undefined, other))
      expect(await value(db, `select count(*)::int from public.settings where key = 'packing'`)).toBe(0)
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

