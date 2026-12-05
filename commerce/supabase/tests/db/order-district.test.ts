import { afterAll, describe, expect, it } from 'vitest'
import { asUser, closePool, expectError, inTx, value } from '../support/db'
import { createProduct, createStaff, orderPayload } from '../support/fixtures'

afterAll(closePool)

// 5 Dec 2026: staff may create an order without a district (optional), but a district that is given must be one of the
// store's list names (text filled in from elsewhere that is not on the list never makes an order).
describe('the district on an order made by staff', () => {
  it('may be left empty; the default delivery zone prices it', () =>
    inTx(async (db) => {
      const p = await createProduct(db, { price: 500, stock: 10 })
      const staff = await createStaff(db, 'ORDER_MANAGER')
      await asUser(db, staff)
      const items = [{ variantId: p.variantIds[0], quantity: 1 }]
      const quote = await value<{ delivery_charge: number | string }>(db, `select public.admin_quote_order($1::jsonb, '')`,
        [JSON.stringify(orderPayload({ items }).items)])
      expect(Number(quote.delivery_charge)).toBeGreaterThanOrEqual(0)
      const o = await value<{ shipping_district: string; status: string }>(db, `select to_jsonb(public.admin_create_order($1, true))`,
        [JSON.stringify(orderPayload({ items, phone: '01711000781', district: '' }))])
      expect(o).toMatchObject({ shipping_district: '', status: 'CONFIRMED' })
    }))

  it('when given, must be one of the list names', () =>
    inTx(async (db) => {
      const p = await createProduct(db, { price: 500, stock: 10 })
      const staff = await createStaff(db, 'ORDER_MANAGER')
      await asUser(db, staff)
      const items = [{ variantId: p.variantIds[0], quantity: 1 }]
      for (const district of ['Ashulia zirabo bns cng station', 'dhaka']) {
        await expectError(db, `select public.admin_create_order($1, true)`,
          [JSON.stringify(orderPayload({ items, phone: '01711000771', district }))], /choose the district from the list/)
      }
      const ok = await value<{ shipping_district: string }>(db, `select to_jsonb(public.admin_create_order($1, false))`,
        [JSON.stringify(orderPayload({ items, phone: '01711000772', district: 'Dhaka' }))])
      expect(ok.shipping_district).toBe('Dhaka')
    }))
})
