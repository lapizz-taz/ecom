import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 54 (security audit run 7, group N): orders and stock logic.

const phone = () => `0171${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`

async function partlyDelivered(db: Db) {
  const p = await createProduct(db, { price: 900, variants: [{ sku: `N-M-${phone()}`, title: 'M', stock: 5 }, { sku: `N-L-${phone()}`, title: 'L', stock: 5 }] })
  const o = await createOrder(db, { phone: phone(), items: [{ variantId: p.variantIds[0], quantity: 1 }, { variantId: p.variantIds[1], quantity: 1 }] })
  await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  await asSystem(db)
  const courier = await value<string>(db, `select id from public.couriers limit 1`)
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, 70)`, [o.id, courier, `N${Math.floor(Math.random() * 1e9)}`])
  await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
  await db.query(`select public.apply_shipment_status($1, 'PARTIALLY_DELIVERED', 'Partial', null, null, 'WEBHOOK', '{}', $2)`, [ship, `k-${ship}-pd`])
  const itemL = await value<string>(db, `select id from public.order_items where order_id = $1 and variant_title = 'L'`, [o.id])
  return { id: o.id, itemL }
}

describe('security: orders and stock (SQL 54)', () => {
  it("a website checkout fills a saved customer's missing address but never replaces it", () =>
    inTx(async (db) => {
      const p = await createProduct(db, { price: 500, stock: 10 })
      const number = phone()
      const first = await createOrder(db, { phone: number, items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      await asSystem(db)
      await db.query(`update public.customers set address = 'Saved: House 9, Mirpur', district = 'Dhaka' where id = $1`, [first.customer_id])
      await createOrder(db, { phone: number, district: 'Chattogram', items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      await asSystem(db)
      expect(await value(db, `select address || ' / ' || district from public.customers where id = $1`, [first.customer_id])).toBe('Saved: House 9, Mirpur / Dhaka')
    }))

  it('never receives more of an item than went out on a partly delivered order, in one go or in parts', () =>
    inTx(async (db) => {
      const o = await partlyDelivered(db)
      await asUser(db, await createStaff(db, 'OWNER'))
      await expectError(db, `select public.process_order_return($1, $2, 'Too many')`,
        [o.id, JSON.stringify([{ order_item_id: o.itemL, quantity: 2, condition: 'RESTOCK' }])], /more came back than was sent out/)
      await expectError(db, `select public.process_order_return($1, $2, 'Split')`,
        [o.id, JSON.stringify([{ order_item_id: o.itemL, quantity: 1, condition: 'RESTOCK' }, { order_item_id: o.itemL, quantity: 1, condition: 'DAMAGED' }])], /more came back than was sent out/)
      await db.query(`select public.process_order_return($1, $2, 'Received')`, [o.id, JSON.stringify([{ order_item_id: o.itemL, quantity: 1, condition: 'RESTOCK' }])])
      await expectError(db, `select public.process_order_return($1, $2, 'Again')`,
        [o.id, JSON.stringify([{ order_item_id: o.itemL, quantity: 1, condition: 'RESTOCK' }])], /more came back than was sent out/)
    }))
})
