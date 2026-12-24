import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, inTx, value } from '../support/db'
import { createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 63 (24 Dec 2026): Select all reads only each order's id and stage, up to 5,000 in one call.

describe('select all reads only the ids', () => {
  it('gives id and stage for every matching order, past the 200 a normal page holds', () =>
    inTx(async (db) => {
      const p = await createProduct(db, { name: 'Moon Ring', price: 1250, cost: 400, variants: [{ sku: `MR-${Date.now()}`, title: '7', stock: 999 }] })
      const first = await createOrder(db, { phone: '01711000001', items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      // 240 more orders like it, written straight into the table (the list only reads them).
      await asSystem(db)
      await db.query(`insert into public.orders
        select (jsonb_populate_record(null::public.orders, to_jsonb(o) || jsonb_build_object('id', gen_random_uuid(),
                'order_number', o.order_number || '-' || g, 'idempotency_key', null, 'external_order_id', null))).*
        from public.orders o, generate_series(1, 240) g where o.id = $1`, [first.id])
      await asUser(db, await createStaff(db, 'OWNER'))
      const total = await value<number>(db, `select (public.admin_search_orders('{}'::jsonb, 'created_at', 'desc', 25, 0) ->> 'total')::int`)
      expect(total).toBeGreaterThan(200)

      const light = await value<Record<string, any>>(db, `select public.admin_search_orders('{"ids_only": true}'::jsonb, 'created_at', 'desc', 5000, 0)`)
      expect(light.items).toHaveLength(total)
      expect(Object.keys(light.items[0]).sort()).toEqual(['id', 'stage'])

      const full = await value<Record<string, any>>(db, `select public.admin_search_orders('{}'::jsonb, 'created_at', 'desc', 5000, 0)`)
      expect(full.items).toHaveLength(200)
      expect(full.items[0]).toHaveProperty('order_number')
      expect(full.total).toBe(total)
    }))
})
