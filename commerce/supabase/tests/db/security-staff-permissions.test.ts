import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'
import { createOrder, createProduct, createStaff, orderPayload } from '../support/fixtures'

afterAll(closePool)

// SQL 50 (security audit run 7, group E): each action checks its own permission.

/** A store role of our own with exactly these rights. */
async function role(db: Db, perms: string[]): Promise<string> {
  await asSystem(db, MERCHANT_1)
  const code = `T_${randomUUID().slice(0, 8).toUpperCase()}`
  const id = await value<string>(db, `insert into public.roles (merchant_id, code, name, rank) values ($1, $2, $2, 10) returning id`, [MERCHANT_1, code])
  await db.query(`insert into public.role_permissions (merchant_id, role_id, permission_id)
                  select $1, $2, p.id from public.permissions p where p.code = any ($3)`, [MERCHANT_1, id, perms])
  return code
}

describe('security: store staff permissions (SQL 50)', () => {
  it('keeps discounts and typed delivery charges to price override', () =>
    inTx(async (db) => {
      const moderator = await createStaff(db, 'MODERATOR')
      const p = await createProduct(db, { price: 800, stock: 5 })
      await asUser(db, moderator, 'moderator@example.com')
      const payload = { ...orderPayload({ items: [{ variantId: p.variantIds[0], quantity: 1 }] }), manual_discount: 800 }
      await expectError(db, `select public.admin_create_order($1::jsonb, false)`, [JSON.stringify(payload)], /price override/)
      const charge = { ...orderPayload({ items: [{ variantId: p.variantIds[0], quantity: 1 }] }), delivery_charge: 0 }
      await expectError(db, `select public.admin_create_order($1::jsonb, false)`, [JSON.stringify(charge)], /price override/)
      const plain = orderPayload({ items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      expect(await value(db, `select (public.admin_create_order($1::jsonb, false)).id is not null`, [JSON.stringify(plain)])).toBe(true)
    }))

  it('needs fraud review to move an order out of Advance needed, in any number of steps', () =>
    inTx(async (db) => {
      const caller = await createStaff(db, 'CALL')
      const p = await createProduct(db, { price: 800, stock: 5 })
      const order = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      await asSystem(db)
      await db.query(`update public.orders set status = 'ADVANCE_REQUIRED' where id = $1`, [order.id])
      await asUser(db, caller, 'call@example.com')
      await expectError(db, `select public.transition_order_status($1, 'PENDING', 'Called')`, [order.id], /fraud.review/)
      await expectError(db, `select public.transition_order_status($1, 'CONFIRMED', 'Called')`, [order.id], /fraud.review/)
    }))

  it('gives the Packer packing, not the scanner or the order lists', () =>
    inTx(async (db) => {
      const packer = await createStaff(db, 'PACKER')
      await asUser(db, packer, 'packer@example.com')
      expect(await value(db, `select public.has_permission('orders.pack')`)).toBe(true)
      expect(await value(db, `select public.has_permission('orders.fulfill')`)).toBe(false)
      expect(await value(db, `select public.packing_queue()`)).toBeTruthy()
      await expectError(db, `select public.scan_parcel('1000', 'SHIPPED')`, [], /PERMISSION_DENIED|orders.fulfill/)
    }))

  it('keeps opening stock, API key scopes and own HR records to the right people', () =>
    inTx(async (db) => {
      const productsOnly = await createStaff(db, await role(db, ['products.view', 'products.manage']))
      await asUser(db, productsOnly, 'catalog@example.com')
      await expectError(db, `select public.admin_save_product($1::jsonb)`, [JSON.stringify({
        name: 'Silver Ring', slug: `ring-${randomUUID().slice(0, 6)}`, price: 500,
        variants: [{ sku: `R-${randomUUID().slice(0, 6)}`, title: 'Default', price: 500, initial_stock: 50 }],
      })], /inventory.adjust/)

      const keyMaker = await createStaff(db, await role(db, ['settings.view', 'settings.manage', 'orders.view']))
      await asSystem(db, null)
      await db.query(`update public.features set globally_enabled = true where code = 'external_api'`)
      await db.query(`insert into public.merchant_features (merchant_id, feature_code, enabled) values ($1, 'external_api', true)
                      on conflict (merchant_id, feature_code) do update set enabled = true`, [MERCHANT_1])
      await asUser(db, keyMaker, 'keys@example.com')
      await expectError(db, `select public.admin_api_key_create('ERP', '{customers:read}')`, [], /only do what you may do/)
      expect(await value(db, `select (public.admin_api_key_create('ERP', '{orders:read}')) ? 'key'`)).toBe(true)

      const hr = await createStaff(db, await role(db, ['hr.view', 'hr.manage']))
      await asUser(db, hr, 'hr@example.com')
      await expectError(db, `select public.hr_employee_save($1, '{"designation": "Head of HR"}'::jsonb)`, [hr], /your own HR record/)
    }))

  it('stops a signed-in customer reading staff fields on their own record', () =>
    inTx(async (db) => {
      await asSystem(db, null)
      expect(await value(db, `select count(*)::int from pg_policies where tablename = 'customers' and policyname = 'customers_self_read'`)).toBe(0)
    }))
})
