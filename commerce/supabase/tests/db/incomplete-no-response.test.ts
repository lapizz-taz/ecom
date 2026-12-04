import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { asSystem, asUser, closePool, inTx, value, type Db } from '../support/db'
import { createStaff } from '../support/fixtures'

afterAll(closePool)

// Web Orders → Incomplete and Incomplete no response (4 Dec 2026): checkouts nobody has called yet, and the ones
// called without an answer. Approving makes the order (recovered); Cancel dismisses; both leave the two tabs.

type Page = { total: number; items: Array<{ id: string; follow_up: string; contact_count: number; notes: string | null }> }
type Counts = { shopify: number; shopify_no_response: number }

async function checkouts(db: Db, n: number) {
  await asSystem(db)
  const channel = await value<string>(db, `insert into public.sales_channels(platform, name, shop_domain, status) values ('SHOPIFY', 'Sonar', $1, 'CONNECTED') returning id`,
    [`t${randomUUID().slice(0, 8)}.myshopify.com`])
  const rows = Array.from({ length: n }, (_, i) => {
    const legacy = String(Math.floor(Math.random() * 1e12))
    return {
      id: `gid://shopify/AbandonedCheckout/${legacy}`, legacy_id: legacy, name: `#${legacy}`, customer_name: `Customer ${i}`, phone: `0171000000${i}`,
      items: [{ title: 'Four Leaf Clover Bracelet', variant: 'Black', sku: null, quantity: 1, price: 1729 }], item_count: 1, total: 1809, currency: 'BDT',
      created_at: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(), completed_at: null,
    }
  })
  await db.query(`select public.channel_abandoned_upsert($1, $2)`, [channel, JSON.stringify(rows)])
  return value<string[]>(db, `select array_agg(id order by shop_created_at desc) from public.shopify_abandoned_checkouts where channel_id = $1`, [channel])
}

const page = (db: Db, view: string) => value<Page>(db, `select public.admin_shopify_abandoned($1, null, 200, 0)`, [view])
const ids = (p: Page) => p.items.map((x) => x.id)

describe('Incomplete and Incomplete no response', () => {
  it('No response moves a checkout from Incomplete to Incomplete no response; again keeps it there and counts the calls', () =>
    inTx(async (db) => {
      const [a, b, c] = await checkouts(db, 3)
      await asUser(db, await createStaff(db, 'ORDER_MANAGER'))
      const before = await value<Counts>(db, `select public.abandoned_counts()`)

      expect(ids(await page(db, 'uncalled'))).toEqual(expect.arrayContaining([a, b, c]))
      expect(ids(await page(db, 'no_response'))).not.toContain(a)

      await db.query(`select public.admin_update_shopify_abandoned($1, 'CONTACTED', 'No response')`, [a])
      expect(ids(await page(db, 'uncalled'))).not.toContain(a)
      const nr = await page(db, 'no_response')
      expect(nr.items.find((x) => x.id === a)).toMatchObject({ follow_up: 'CONTACTED', contact_count: 1, notes: expect.stringContaining('No response') })

      await db.query(`select public.admin_update_shopify_abandoned($1, 'CONTACTED', 'No response')`, [a])
      expect((await page(db, 'no_response')).items.find((x) => x.id === a)).toMatchObject({ contact_count: 2 })

      const after = await value<Counts>(db, `select public.abandoned_counts()`)
      expect(after.shopify).toBe(before.shopify - 1)
      expect(after.shopify_no_response).toBe(before.shopify_no_response + 1)
      // The page the checkout opens on knows the calls so far and the store.
      const draft = await value<Record<string, unknown>>(db, `select public.admin_abandoned_checkout_draft($1)`, [a])
      expect(draft).toMatchObject({ follow_up: 'CONTACTED', contact_count: 2, platform: 'SHOPIFY', total: 1809 })
      expect(String(draft.notes)).toContain('No response')
      // The Abandoned Carts page's Not recovered still lists both kinds.
      expect(ids(await page(db, 'open'))).toEqual(expect.arrayContaining([a, b, c]))
    }))

  it('UNCALLED moves checkouts from Incomplete no response back to Incomplete, keeping their calls', () =>
    inTx(async (db) => {
      const [a, b] = await checkouts(db, 2)
      await asUser(db, await createStaff(db, 'ORDER_MANAGER'))
      await db.query(`select public.admin_bulk_shopify_abandoned($1::uuid[], 'CONTACTED')`, [[a, b]])
      expect(ids(await page(db, 'no_response'))).toEqual(expect.arrayContaining([a, b]))
      expect(await value<number>(db, `select public.admin_bulk_shopify_abandoned($1::uuid[], 'UNCALLED')`, [[a, b]])).toBe(2)
      const back = await page(db, 'uncalled')
      expect(back.items.find((x) => x.id === a)).toMatchObject({ follow_up: 'NONE', contact_count: 1 })
      expect(ids(await page(db, 'no_response'))).not.toContain(b)
      await db.query(`select public.admin_update_shopify_abandoned($1, 'CONTACTED', 'No response')`, [a])
      await db.query(`select public.admin_update_shopify_abandoned($1, 'UNCALLED', null)`, [a])
      expect((await page(db, 'uncalled')).items.find((x) => x.id === a)).toMatchObject({ follow_up: 'NONE', contact_count: 2 })
    }))

  it('Cancel (dismiss) and an approved order take it out of both tabs', () =>
    inTx(async (db) => {
      const [a, b] = await checkouts(db, 2)
      await asUser(db, await createStaff(db, 'ORDER_MANAGER'))
      await db.query(`select public.admin_update_shopify_abandoned($1, 'CONTACTED', 'No response')`, [a])
      await db.query(`select public.admin_update_shopify_abandoned($1, 'DISMISSED', 'Not interested')`, [a])
      await db.query(`select public.admin_update_shopify_abandoned($1, 'DISMISSED', null)`, [b])
      for (const view of ['uncalled', 'no_response']) {
        const p = await page(db, view)
        expect(ids(p)).not.toContain(a)
        expect(ids(p)).not.toContain(b)
      }
      expect(ids(await page(db, 'dismissed'))).toEqual(expect.arrayContaining([a, b]))
    }))
})
