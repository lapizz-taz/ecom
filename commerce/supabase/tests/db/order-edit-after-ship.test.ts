import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, expectError, inTx, num, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// An order can be corrected after it ships (3 Dec 2026): the customer's details and the note by anyone who may edit
// orders; the delivery charge and the discount (so the COD) only by owners and admins, with a reason kept in its
// history and the audit log; the products, delivery method and payment method stay.

const phone = () => `0171${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`

/** A COD order of 2 × 549, shipped with a courier and delivered. */
async function delivered(db: Db) {
  const p = await createProduct(db, { price: 549, variants: [{ sku: `CLV-${phone()}`, title: 'Black', stock: 9 }] })
  const o = await createOrder(db, { phone: phone(), items: [{ variantId: p.variantIds[0], quantity: 2 }] })
  await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  await asSystem(db)
  const courier = await value<string>(db, `select id from public.couriers limit 1`)
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, 70)`, [o.id, courier, `DA${Math.floor(Math.random() * 1e9)}`])
  await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
  await db.query(`select public.apply_shipment_status($1, 'DELIVERED', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-d`])
  return { id: o.id, variant: p.variantIds[0] }
}
const order = (db: Db, id: string) => asSystem(db).then(() =>
  value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [id]))

describe('Correcting an order after it ships', () => {
  it('anyone who may edit orders: the customer\'s details and the note, not the money', () =>
    inTx(async (db) => {
      const o = await delivered(db)
      expect((await order(db, o.id)).status).toBe('DELIVERED')
      await asUser(db, await createStaff(db, 'MANAGER'))
      await db.query(`select public.admin_update_order($1, $2)`, [o.id, JSON.stringify({ customer_name: 'Mahi Rahman', shipping_address: 'House 92, Nazimuddin Road', customer_note: 'Gate 2' })])
      expect(await order(db, o.id)).toMatchObject({ customer_name: 'Mahi Rahman', shipping_address: 'House 92, Nazimuddin Road', customer_note: 'Gate 2' })
      await asUser(db, await createStaff(db, 'MANAGER'))
      await expectError(db, `select public.admin_update_order($1, $2)`, [o.id, JSON.stringify({ manual_discount: 50, reason: 'Customer paid less' })], /owners and admins|PERMISSION_DENIED|price/i)
      await asUser(db, await createStaff(db, 'MANAGER'))
      await expectError(db, `select public.admin_update_order($1, $2)`, [o.id, JSON.stringify({ payment_method: 'FULL_PAYMENT' })], /only the customer's details/)
    }))

  it('owners and admins: the delivery charge and the discount with a reason; the total and COD follow; the reason is kept', () =>
    inTx(async (db) => {
      const o = await delivered(db)
      const before = await order(db, o.id)
      const admin = await createStaff(db, 'ADMIN')
      await asUser(db, admin)
      await expectError(db, `select public.admin_update_order($1, $2)`, [o.id, JSON.stringify({ manual_discount: 98 })], /say why/)
      await asUser(db, admin)
      await db.query(`select public.admin_update_order($1, $2)`, [o.id, JSON.stringify({ manual_discount: 98, reason: 'Customer paid ৳1,000 at the door' })])
      const after = await order(db, o.id)
      expect(num(after.manual_discount)).toBe(98)
      expect(num(after.total_amount)).toBe(num(before.total_amount) - 98)
      expect(num(after.cod_amount)).toBe(num(before.cod_amount) - 98)
      await asSystem(db)
      expect(await value<string>(db, `select message from public.order_status_history where order_id = $1 and event = 'EDITED' order by created_at desc limit 1`, [o.id]))
        .toBe('Order details updated: Customer paid ৳1,000 at the door')
      const audit = await value<Record<string, any>>(db, `select new_values from public.audit_logs where action = 'order.edited' and entity_id = $1 order by created_at desc limit 1`, [o.id])
      expect(audit).toMatchObject({ reason: 'Customer paid ৳1,000 at the door', manual_discount: 98 })
    }))

  it('the products stay once it has shipped; before it ships, editing is as it was', () =>
    inTx(async (db) => {
      const o = await delivered(db)
      await asUser(db, await createStaff(db, 'ADMIN'))
      await expectError(db, `select public.admin_set_order_items($1, $2)`, [o.id, JSON.stringify([{ variant_id: o.variant, quantity: 1 }])], /after (they|the order) ships?/)

      const p = await createProduct(db, { price: 799, variants: [{ sku: `CUF-${phone()}`, title: 'Silver', stock: 5 }] })
      const fresh = await createOrder(db, { phone: phone(), items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      await advanceOrder(db, fresh.id, ['CONFIRMED'])
      await asUser(db, await createStaff(db, 'MANAGER'))
      await db.query(`select public.admin_update_order($1, $2)`, [fresh.id, JSON.stringify({ customer_note: 'Call first', payment_method: 'FULL_PAYMENT' })])
      expect(await order(db, fresh.id)).toMatchObject({ customer_note: 'Call first', payment_method: 'FULL_PAYMENT' })
    }))
})
