import { afterAll, describe, expect, it } from 'vitest'
import { asUser, closePool, inTx, value } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// Search reads the orders it found through the order list (3 Dec 2026): the ids filter gives exactly those
// orders, web or approved, with everything the list shows (items with pictures, the parcel, who handled it).

type List = { total: number; items: Array<{ id: string; order_number: string; lines: Array<{ name: string; image_url: string | null }> | null; handled_by: string | null }> }
const phone = () => `0171${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`

describe('The order list for the orders a search found', () => {
  it('ids: exactly those orders, web and approved together; without it, unchanged', () =>
    inTx(async (db) => {
      const p = await createProduct(db, { price: 549, variants: [{ sku: `CLV-${phone()}`, title: 'Black', stock: 9 }] })
      const make = () => createOrder(db, { phone: phone(), items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      const [web, approved, other] = [await make(), await make(), await make()]
      await advanceOrder(db, approved.id, ['CONFIRMED'])
      const staff = await createStaff(db, 'OWNER')
      await asUser(db, staff)

      const list = await value<List>(db, `select public.admin_search_orders($1::jsonb, 'created_at', 'desc', 50, 0)`, [JSON.stringify({ ids: [web.id, approved.id] })])
      expect(list.total).toBe(2)
      expect(list.items.map((o) => o.id).sort()).toEqual([web.id, approved.id].sort())
      expect(list.items[0].lines?.[0]).toMatchObject({ name: expect.any(String) })

      const none = await value<List>(db, `select public.admin_search_orders($1::jsonb, 'created_at', 'desc', 50, 0)`, [JSON.stringify({ ids: [] })])
      expect(none.total).toBe(0)
      const all = await value<List>(db, `select public.admin_search_orders($1::jsonb, 'created_at', 'desc', 200, 0)`, [JSON.stringify({})])
      expect(all.items.map((o) => o.id)).toEqual(expect.arrayContaining([web.id, approved.id, other.id]))
    }))
})
