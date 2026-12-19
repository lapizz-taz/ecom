import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, inTx, value, type Db } from '../support/db'
import { createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 57 (19 Dec 2026, the owner): Web Orders → Incomplete and Incomplete no response list only checkouts with a phone
// number; Abandoned Carts still lists every one.

type Page = { total: number; items: Array<{ id: string }> }
type Counts = { shopify: number; shopify_no_response: number }

async function checkouts(db: Db, phones: Array<string | null>) {
  await asSystem(db)
  const channel = await value<string>(db, `insert into public.sales_channels(platform, name, shop_domain, status) values ('SHOPIFY', 'Shop', $1, 'CONNECTED') returning id`,
    [`t${randomUUID().slice(0, 8)}.myshopify.com`])
  const rows = phones.map((phone, i) => {
    const legacy = String(Math.floor(Math.random() * 1e12))
    return {
      id: `gid://shopify/AbandonedCheckout/${legacy}`, legacy_id: legacy, name: `#${legacy}`, customer_name: `Customer ${i}`, phone, email: phone ? null : `c${i}@example.com`,
      items: [{ title: 'Bracelet', variant: null, sku: null, quantity: 1, price: 500 }], item_count: 1, total: 560, currency: 'BDT',
      created_at: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(), completed_at: null,
    }
  })
  await db.query(`select public.channel_abandoned_upsert($1, $2)`, [channel, JSON.stringify(rows)])
  return value<string[]>(db, `select array_agg(id order by shop_created_at desc) from public.shopify_abandoned_checkouts where channel_id = $1`, [channel])
}

const page = (db: Db, view: string) => value<Page>(db, `select public.admin_shopify_abandoned($1, null, 200, 0)`, [view])
const ids = (p: Page) => p.items.map((x) => x.id)

describe('Incomplete lists only checkouts with a phone number', () => {
  it('a checkout without a phone stays out of Incomplete, Incomplete no response and their counts, not out of Abandoned Carts', () =>
    inTx(async (db) => {
      await asUser(db, await createStaff(db, 'ORDER_MANAGER'))
      const before = await value<Counts>(db, `select public.abandoned_counts()`)
      const [withPhone, noPhone, blank] = await checkouts(db, ['01710000001', null, '  '])
      await asUser(db, await createStaff(db, 'ORDER_MANAGER'))

      const uncalled = ids(await page(db, 'uncalled'))
      expect(uncalled).toContain(withPhone)
      expect(uncalled).not.toContain(noPhone)
      expect(uncalled).not.toContain(blank)
      expect(ids(await page(db, 'open'))).toEqual(expect.arrayContaining([withPhone, noPhone, blank]))
      expect((await value<Counts>(db, `select public.abandoned_counts()`)).shopify).toBe(before.shopify + 1)

      await db.query(`select public.admin_bulk_shopify_abandoned($1::uuid[], 'CONTACTED')`, [[withPhone, noPhone]])
      const nr = ids(await page(db, 'no_response'))
      expect(nr).toContain(withPhone)
      expect(nr).not.toContain(noPhone)
      expect((await value<Counts>(db, `select public.abandoned_counts()`)).shopify_no_response).toBe(before.shopify_no_response + 1)
    }))
})
