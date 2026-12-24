import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, expectError, inTx, num, value, type Db } from '../support/db'
import { createStaff, sellOn } from '../support/fixtures'

afterAll(closePool)

type Result = { status: string; order_id?: string; error?: string; import_id?: string }

async function channel(db: Db): Promise<string> {
  await sellOn(db, 'SHOPIFY')
  await asService(db)
  return value<string>(db, `select (public.channel_upsert($1, null)).id`, [JSON.stringify({ platform: 'SHOPIFY', shop_domain: 'dismiss.myshopify.com', auth_mode: 'TOKEN' })])
}

async function ingest(db: Db, channelId: string, order: Record<string, unknown>, via = 'WEBHOOK'): Promise<Result> {
  await asService(db)
  return value<Result>(db, `select public.channel_ingest_order($1, $2, $3)`, [channelId, JSON.stringify(order), via])
}

// The owner's case: Shopify #1062 with the phone "01711111111111".
const bad = {
  external_id: '9062', number: '#1062', cancelled: false,
  customer: { name: 'Samit Mirza', phone: '01711111111111', email: null },
  shipping: { address: 'House 3, Road 5, Dhanmondi', city: 'Dhaka', state: null, postal_code: null, district_hint: 'Dhaka' },
  lines: [{ external_variant_id: 'v-1', external_product_id: 'p-1', sku: null, title: 'Ring', variant_title: null, quantity: 1, unit_price: 679, image_url: null }],
  shipping_price: 0, discount_total: 0, total: 679, paid_amount: 0, currency: 'BDT', gateway: 'Cash on Delivery (COD)', note: null,
}

describe("sales channels: Don't import", () => {
  it('leaves a failed order out for good, keeps it out when the store sends it again, and undoes', () =>
    inTx(async (db) => {
      const c = await channel(db)
      const r = await ingest(db, c, bad)
      expect(r.status).toBe('FAILED')

      const staff = await createStaff(db, 'ORDER_MANAGER')
      await asUser(db, staff)
      const out = await value<{ status: string }>(db, `select public.channel_import_dismiss($1, false, 'Test order')`, [r.import_id])
      expect(out.status).toBe('SKIPPED')
      const list = await value<{ items: Array<Record<string, unknown>> }>(db, `select public.channel_imports_list('{"status":"SKIPPED"}')`)
      expect(list.items.find((i) => i.id === r.import_id)).toMatchObject({ status: 'SKIPPED', dismiss_note: 'Test order' })
      expect(list.items.find((i) => i.id === r.import_id)?.dismissed_at).toBeTruthy()
      // Need fixing no longer counts it (the owner's Sales channels page).
      await asUser(db, await createStaff(db, 'OWNER'))
      expect(num((await value<Array<{ failed: number }>>(db, `select public.sales_channels_list()`))[0].failed)).toBe(0)

      // Shopify sends it again (an edit, the 15-minute sync), even with a good number now: it stays out.
      const again = await ingest(db, c, { ...bad, customer: { ...bad.customer, phone: '01711111111' } }, 'SYNC')
      expect(again).toMatchObject({ status: 'SKIPPED', error: 'left out' })
      await asSystem(db)
      expect(num(await value(db, `select count(*) from public.orders where external_order_id = '9062'`))).toBe(0)
      expect(await value(db, `select status from public.channel_order_imports where id = $1`, [r.import_id])).toBe('SKIPPED')

      // "Import it after all" puts it back under Need fixing; the next send imports it.
      await asUser(db, staff)
      expect((await value<{ status: string }>(db, `select public.channel_import_dismiss($1, true)`, [r.import_id])).status).toBe('FAILED')
      const later = await ingest(db, c, { ...bad, customer: { ...bad.customer, phone: '01711111111' } }, 'SYNC')
      expect(later.status).toBe('IMPORTED')
    }))

  it('Fix & import still works on an order left out, and clears the mark', () =>
    inTx(async (db) => {
      const c = await channel(db)
      const r = await ingest(db, c, bad)
      await asUser(db, await createStaff(db, 'ORDER_MANAGER'))
      await db.query(`select public.channel_import_dismiss($1)`, [r.import_id])
      await asService(db)
      await db.query(`select public.channel_import_for_retry($1, '{"phone":"01711111111"}', null)`, [r.import_id])
      expect((await ingest(db, c, bad, 'RETRY')).status).toBe('IMPORTED')
      await asSystem(db)
      expect(await value(db, `select dismissed_at from public.channel_order_imports where id = $1`, [r.import_id])).toBeNull()
    }))

  it('only an order that needs fixing can be left out, and only by staff who can make orders', () =>
    inTx(async (db) => {
      const c = await channel(db)
      const r = await ingest(db, c, bad)
      await asUser(db, await createStaff(db, 'PACKER'))
      await expectError(db, `select public.channel_import_dismiss($1)`, [r.import_id], /orders\.create/)
      await asUser(db, await createStaff(db, 'ORDER_MANAGER'))
      await expectError(db, `select public.channel_import_dismiss($1, true)`, [r.import_id], /not left out/)
      const ok = await ingest(db, c, { ...bad, external_id: '9063', number: '#1063', customer: { ...bad.customer, phone: '01711111112' } })
      expect(ok.status).toBe('IMPORTED')
      await asUser(db, await createStaff(db, 'ORDER_MANAGER'))
      await expectError(db, `select public.channel_import_dismiss($1)`, [ok.import_id], /already imported/)
    }))
})
