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

  // SQL 38: packing follows the print order; a scanned label finds its order.
  it('lists printed orders in the serial their labels came out in, and finds an order by its scanned label', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 20 })
      const make = async () => {
        const o = await createOrder(db, { items: [{ variantId: ring.variantIds[0], quantity: 1 }] })
        await advanceOrder(db, o.id, ['CONFIRMED'])
        return o
      }
      const [a, b, c, d] = [await make(), await make(), await make(), await make()]
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      // Printed c, a, b (by SKU); d has no label yet.
      expect(await value(db, `select public.mark_labels_printed($1, '100x150', 'sku')`, [[c.id, a.id, b.id]])).toMatchObject({ printed: 3 })
      type Q = { orders: Array<{ id: string; order_number: string; serial: { pos: number; of: number; sort: string } | null }> }
      const q = await value<Q>(db, `select public.packing_queue()`)
      const mine = q.orders.filter((o) => [a.id, b.id, c.id, d.id].includes(o.id))
      expect(mine.map((o) => o.id)).toEqual([c.id, a.id, b.id, d.id])
      expect(mine[0].serial).toMatchObject({ pos: 1, of: 3, sort: 'SKU' })
      expect(mine[3].serial).toBeNull()
      // Calls with two arguments still work (listed order).
      await db.query(`select public.mark_labels_printed($1, '100x150')`, [[d.id]])
      expect((await value<Q>(db, `select public.packing_queue()`)).orders.find((o) => o.id === d.id)!.serial).toMatchObject({ pos: 1, of: 1, sort: 'LISTED' })
      // SQL 58: stickers by invoice number are recorded as such.
      await db.query(`select public.mark_labels_printed($1, '100x150', 'invoice')`, [[d.id]])
      expect((await value<Q>(db, `select public.packing_queue()`)).orders.find((o) => o.id === d.id)!.serial).toMatchObject({ pos: 1, of: 1, sort: 'INVOICE' })
      // A scanned label finds its order; a packed or unknown one says so.
      expect(await value(db, `select public.packing_find($1)`, [` ${mine[1].order_number.toLowerCase()} `])).toMatchObject({ result: 'PACK', order_id: a.id })
      await db.query(`select public.packing_done($1)`, [a.id])
      expect(await value(db, `select public.packing_find($1)`, [mine[1].order_number])).toMatchObject({ result: 'NOT_PACKABLE', status: 'READY_TO_SHIP' })
      expect(await value(db, `select public.packing_find('NOPE-404')`)).toMatchObject({ result: 'NOT_FOUND' })
      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.packing_find($1)`, [mine[0].order_number], /orders.pack|orders.fulfill|permission/i)
    }))

  // SQL 39: the order list's parcel stage, and the Parcel and Parcel age filters.
  it('gives each parcel its stage and filters orders by stage and by days since booking', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 20 })
      const make = async () => {
        const o = await createOrder(db, { items: [{ variantId: ring.variantIds[0], quantity: 1 }] })
        await advanceOrder(db, o.id, ['CONFIRMED'])
        return o
      }
      const [pending, picked, held, failed, fresh] = [await make(), await make(), await make(), await make(), await make()]
      await asSystem(db)
      const courier = await value<string>(db, `select id from public.couriers limit 1`)
      const ship = async (orderId: string, status: string, daysAgo: number) =>
        value<string>(db, `insert into public.shipments(order_id, courier_id, consignment_id, status, created_at)
          values ($1, $2, $3, $4::public.shipment_status, now() - make_interval(days => $5)) returning id`,
          [orderId, courier, `C-${orderId.slice(0, 8)}`, status, daysAgo])
      await ship(pending.id, 'BOOKED', 1)
      const pk = await ship(picked.id, 'PICKED_UP', 3)
      await ship(held.id, 'ON_HOLD', 5)
      await ship(fresh.id, 'BOOKED', 0)
      const fl = await ship(failed.id, 'BOOKED', 6)
      // Picked, then held: on hold (not a failed pickup). Pickup failed in the courier's words: pickup failed.
      await db.query(`insert into public.shipment_events(shipment_id, status, description) values ($1, 'PICKED_UP', 'Picked')`, [pk])
      await db.query(`update public.shipments set status = 'ON_HOLD' where id = $1`, [pk])
      await db.query(`insert into public.shipment_events(shipment_id, status, description) values ($1, 'BOOKED', 'Pickup Failed')`, [fl])
      await asUser(db, await createStaff(db, 'OWNER'))
      type L = { items: Array<{ id: string; shipment: { stage: string } | null }> }
      const list = (f: Record<string, unknown>) => value<L>(db, `select public.admin_search_orders($1::jsonb, 'created_at', 'desc', 50, 0)`, [JSON.stringify(f)])
      const ids = async (f: Record<string, unknown>) => (await list(f)).items.map((o) => o.id).sort()
      const all = await list({})
      const stage = (id: string) => all.items.find((o) => o.id === id)!.shipment!.stage
      expect([stage(pending.id), stage(picked.id), stage(held.id), stage(failed.id), stage(fresh.id)])
        .toEqual(['PENDING', 'ON_HOLD', 'PICKUP_FAILED', 'PICKUP_FAILED', 'PENDING'])
      expect(await ids({ parcel: ['PENDING'] })).toEqual([pending.id, fresh.id].sort())
      expect(await ids({ parcel: ['PICKUP_FAILED', 'ON_HOLD'] })).toEqual([picked.id, held.id, failed.id].sort())
      // Days since booking: 2 to 5 days old; 5 or more; today only.
      expect(await ids({ parcel_age_min: '2', parcel_age_max: '5' })).toEqual([picked.id, held.id].sort())
      expect(await ids({ parcel_age_min: '5' })).toEqual([held.id, failed.id].sort())
      expect(await ids({ parcel_age_max: '0' })).toEqual([fresh.id])
      expect(await ids({ parcel: ['PENDING'], parcel_age_min: '1' })).toEqual([pending.id])
      // A bad number is ignored, not an error.
      expect((await ids({ parcel_age_min: 'x' })).length).toBeGreaterThanOrEqual(5)
      // SQL 41: an order marked Lost is Lost, whatever its parcel last said.
      await asSystem(db)
      await db.query(`update public.orders set status = 'LOST' where id = $1`, [picked.id])
      await asUser(db, await createStaff(db, 'OWNER'))
      expect(await ids({ parcel: ['LOST'] })).toEqual([picked.id])
      expect((await list({})).items.find((o) => o.id === picked.id)!.shipment!.stage).toBe('LOST')
      // SQL 59: received back at the shop while the courier last said Pending: Returned; delivered likewise.
      await asSystem(db)
      await db.query(`update public.orders set status = 'RETURNED' where id = $1`, [pending.id])
      await db.query(`update public.orders set status = 'DELIVERED' where id = $1`, [held.id])
      await asUser(db, await createStaff(db, 'OWNER'))
      const after = await list({})
      expect(after.items.find((o) => o.id === pending.id)!.shipment!.stage).toBe('RETURNED')
      expect(after.items.find((o) => o.id === held.id)!.shipment!.stage).toBe('DELIVERED')
      expect(await ids({ parcel: ['RETURNED'] })).toEqual([pending.id])
      expect(await ids({ parcel: ['PENDING'] })).toEqual([fresh.id])
    }))

  // SQL 40: the courier's own status in short on the status button (Pathao's words), matched to the parcel's status.
  it("gives each parcel the courier's own latest status", () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 20 })
      const make = async () => {
        const o = await createOrder(db, { items: [{ variantId: ring.variantIds[0], quantity: 1 }] })
        await advanceOrder(db, o.id, ['CONFIRMED'])
        return o
      }
      const [booked, delivered, scanned, silent] = [await make(), await make(), await make(), await make()]
      await asSystem(db)
      const courier = await value<string>(db, `select id from public.couriers limit 1`)
      const ship = async (orderId: string, status: string) =>
        value<string>(db, `insert into public.shipments(order_id, courier_id, consignment_id, status)
          values ($1, $2, $3, $4::public.shipment_status) returning id`, [orderId, courier, `C-${orderId.slice(0, 8)}`, status])
      const hook = (shipment: string, said: string, status: string | null, minutesAgo: number) =>
        db.query(`insert into public.courier_webhook_events(courier_id, provider, event_key, event_type, provider_status, new_status, shipment_id, occurred_at, merchant_id)
          select courier_id, 'pathao', gen_random_uuid()::text, 'order.' || $2, $2, $3::public.shipment_status, id, now() - make_interval(mins => $4), merchant_id
          from public.shipments where id = $1`, [shipment, said, status, minutesAgo])
      const b = await ship(booked.id, 'BOOKED')
      await hook(b, 'pickup_requested', 'BOOKED', 30)
      await hook(b, 'assigned-for-pickup', 'BOOKED', 10)
      const d = await ship(delivered.id, 'DELIVERED')
      await hook(d, 'delivered', 'DELIVERED', 60)
      await hook(d, 'paid', null, 5) // the payout says nothing about where the parcel is
      const s = await ship(scanned.id, 'RETURNED')
      await hook(s, 'return', 'RETURNING', 60) // received back by a scan since: no courier word for it
      const q = await ship(silent.id, 'BOOKED')
      await db.query(`insert into public.shipment_events(shipment_id, status, description) values ($1, 'BOOKED', 'Courier status: Pickup Requested')`, [q])
      await asUser(db, await createStaff(db, 'OWNER'))
      type L = { items: Array<{ id: string; shipment: { courier_status: string | null } | null }> }
      const all = await value<L>(db, `select public.admin_search_orders('{}'::jsonb, 'created_at', 'desc', 50, 0)`)
      const said = (id: string) => all.items.find((o) => o.id === id)!.shipment!.courier_status
      expect([said(booked.id), said(delivered.id), said(scanned.id), said(silent.id)])
        .toEqual(['assigned-for-pickup', 'delivered', null, 'Pickup Requested'])
    }))

  it('needs the fulfil permission', () =>
    inTx(async (db) => {
      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.packing_queue()`, [], /orders.pack|orders.fulfill|permission/i)
    }))

  // SQL 42: the Packer role packs and sees the warehouse map, and nothing else.
  it('gives the Packer the packing list and the warehouse map only', () =>
    inTx(async (db) => {
      await asUser(db, await createStaff(db, 'PACKER'))
      await value(db, `select public.packing_queue()`)
      expect(await value(db, `select public.warehouse_view() is not null`)).toBe(true)
      await value(db, `select public.warehouse_search('ring', 10)`)
      // Never the order lists, nor changing the map.
      await expectError(db, `select public.admin_search_orders('{}'::jsonb, 'created_at', 'desc', 10, 0)`, [], /orders.view|permission/i)
      await expectError(db, `select public.warehouse_rack_save('{"name":"R"}'::jsonb)`, [], /inventory.adjust|permission/i)
      const perms = await value<string[]>(db, `select array_agg(p.code order by p.code) from public.role_permissions rp
        join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id where r.code = 'PACKER'`)
      expect(perms).toEqual(['orders.pack', 'warehouse.view'])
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

  // SQL 37: several products on one shelf, each dragged to its own spot (shelf seen from above).
  it('saves several products to one shelf at once and keeps each one at its own spot', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 4 })
      const chain = await createProduct(db, { name: 'Box Chain', price: 690, stock: 2 })
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const a = await value<{ id: string }>(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: '2', shelves: 4 })])
      const b = await value<{ id: string }>(db, `select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ name: '3', shelves: 4 })])
      const save = (items: unknown[]) => db.query(`select public.warehouse_locations_save($1::jsonb)`, [JSON.stringify(items)])
      await save([ring, chain].map((p) => ({ product_id: p.productId, rack_id: a.id, shelf: 2, side: 'LEFT' })))
      type Item = { id: string; name: string; side: string | null; pos_x: number | null; pos_y: number | null }
      const items = async (rack: string) => (await value<{ items: Item[] }>(db, `select public.warehouse_rack_detail($1)`, [rack])).items
      expect((await items(a.id)).map((i) => i.name).sort()).toEqual(['Box Chain', 'Moon Ring'])
      // Dragged to the right end, near the front: the side follows the spot.
      const ringId = (await items(a.id)).find((i) => i.name === 'Moon Ring')!.id
      expect(await value(db, `select public.warehouse_location_place($1, 0.9, 0.8)`, [ringId]))
        .toMatchObject({ side: 'RIGHT', pos_x: 0.9, pos_y: 0.8 })
      // Out of range is kept on the shelf.
      expect(await value(db, `select public.warehouse_location_place($1, -2, 5)`, [ringId])).toMatchObject({ side: 'LEFT', pos_x: 0, pos_y: 1 })
      await db.query(`select public.warehouse_location_place($1, 0.5, 0.25)`, [ringId])
      const found = await value<Array<{ location: { side: string; pos_x: number; pos_y: number } }>>(db, `select public.warehouse_search('moon')`)
      expect(found[0].location).toMatchObject({ side: 'MIDDLE', pos_x: 0.5, pos_y: 0.25 })
      // Saved again on the same shelf and side: the spot stays. Moved to another rack: it starts from its side again.
      await save([{ product_id: ring.productId, rack_id: a.id, shelf: 2, side: 'MIDDLE' }])
      expect((await items(a.id)).find((i) => i.name === 'Moon Ring')).toMatchObject({ pos_x: 0.5, pos_y: 0.25 })
      await save([{ product_id: ring.productId, rack_id: b.id, shelf: 2, side: 'MIDDLE' }])
      expect((await items(b.id))[0]).toMatchObject({ pos_x: null, pos_y: null, side: 'MIDDLE' })
      // A rack made shorter drops the spot with the shelf.
      const chainId = (await items(a.id))[0].id
      await db.query(`select public.warehouse_location_place($1, 0.1, 0.1)`, [chainId])
      await db.query(`select public.warehouse_rack_save($1::jsonb)`, [JSON.stringify({ id: a.id, shelves: 1 })])
      expect((await items(a.id))[0]).toMatchObject({ side: null, pos_x: null, pos_y: null })
      // Only stock rights move things; another store cannot.
      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.warehouse_location_place($1, 0.5, 0.5)`, [chainId], /inventory.adjust|permission/i)
      const other = await createMerchant(db)
      await asUser(db, await createStaff(db, 'OWNER', undefined, other))
      await expectError(db, `select public.warehouse_location_place($1, 0.5, 0.5)`, [chainId], /not found/i)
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


// SQL 61 (23 Dec 2026): the Parcel filter uses _parcel_stage_for, folded into the search; the same answers as
// _parcel_stage. And RTS orders can go back to Pending (Packing), which the database already allowed.
describe('fast parcel filter and back to Pending', () => {
  it('gives the same stage both ways, and moves RTS orders back to Pending without touching the parcel', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 20 })
      const make = async (path: string[]) => {
        const o = await createOrder(db, { items: [{ variantId: ring.variantIds[0], quantity: 1 }] })
        await advanceOrder(db, o.id, path)
        return o
      }
      const rts = await make(['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
      const other = await make(['CONFIRMED'])
      await asSystem(db)
      const courier = await value<string>(db, `select id from public.couriers limit 1`)
      const shipment = await value<string>(db, `insert into public.shipments(order_id, courier_id, consignment_id, status)
        values ($1, $2, 'C-RTS-1', 'BOOKED') returning id`, [rts.id, courier])
      await db.query(`insert into public.shipments(order_id, courier_id, consignment_id, status) values ($1, $2, 'C-OTH-1', 'IN_TRANSIT')`, [other.id, courier])
      // Every parcel in the store: the old and the new rules agree.
      const differ = await value<number>(db, `select count(*)::int from public.shipments s join public.orders o on o.id = s.order_id
        where public._parcel_stage(s.id) is distinct from public._parcel_stage_for(o.status, s.status, s.id, s.order_id)`)
      expect(differ).toBe(0)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const done = await value<{ updated: number; failed: unknown[] }>(db,
        `select public.bulk_transition_orders(array[$1]::uuid[], 'PACKING', 'Sent to RTS by mistake')`, [rts.id])
      expect(done).toMatchObject({ updated: 1, failed: [] })
      expect(await value(db, `select public.order_stage(status, confirmed_at) from public.orders where id = $1`, [rts.id])).toBe('PENDING')
      expect(await value(db, `select status::text from public.shipments where id = $1`, [shipment])).toBe('BOOKED')
      // And from Pending it can go to RTS again.
      const again = await value<{ updated: number }>(db, `select public.bulk_transition_orders(array[$1]::uuid[], 'READY_TO_SHIP', null)`, [rts.id])
      expect(again.updated).toBe(1)
    }))
})
