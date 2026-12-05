import { afterAll, describe, expect, it } from 'vitest'
import { asUser, closePool, expectError, inTx, value } from '../support/db'
import { createProduct, createStaff, orderPayload } from '../support/fixtures'

afterAll(closePool)

// Found 5 Dec 2026: New order let an order through with a district that is not one of the store's list names (filled in from
// a saved customer, a checkout or a paste); the District box looked empty. The database now refuses it for staff orders.
describe('staff orders need a district from the store list', () => {
  it('refuses a district that is not on the list, or none, and accepts the list’s name', () =>
    inTx(async (db) => {
      const p = await createProduct(db, { price: 500, stock: 10 })
      const staff = await createStaff(db, 'ORDER_MANAGER')
      await asUser(db, staff)
      const items = [{ variantId: p.variantIds[0], quantity: 1 }]
      for (const district of ['Ashulia zirabo bns cng station', 'dhaka', '']) {
        await expectError(db, `select public.admin_create_order($1, true)`,
          [JSON.stringify(orderPayload({ items, phone: '01711000771', district }))], /choose the district from the list|district is required/)
      }
      const ok = await value<{ shipping_district: string; status: string }>(db, `select to_jsonb(public.admin_create_order($1, true))`,
        [JSON.stringify(orderPayload({ items, phone: '01711000772', district: 'Dhaka' }))])
      expect(ok).toMatchObject({ shipping_district: 'Dhaka', status: 'CONFIRMED' })
    }))
})
