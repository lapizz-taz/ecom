import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, closePool, inTx, value, type Db } from '../support/db'
import { sellOn } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 20 (11 Dec 2026): the assistant knows the shop's website, from the shop's own connection only. Live, a store
// selling on Shopify was told "Amader kono website nei" because only a product's own link ever reached the assistant.

const STORE_1 = '00000000-0000-4000-8000-000000000001'

async function shopify(db: Db, domain: string, merchant = STORE_1) {
  await asService(db, merchant)
  const id = await value<string>(db, `select (public.channel_upsert($1, null)).id`, [JSON.stringify({ platform: 'SHOPIFY', shop_domain: domain, auth_mode: 'TOKEN' })])
  await asSystem(db, merchant)
  await db.query(`update public.sales_channels set status = 'CONNECTED' where id = $1`, [id])
  return id
}
const site = (db: Db, merchant = STORE_1) => asSystem(db, merchant).then(() => value<{ url: string; platform: string } | null>(db, `select public._ai_store_website()`))

describe('The shop website for the assistant', () => {
  it('Shopify: the public domain of the products’ own pages, else the store domain; the typed address wins', () =>
    inTx(async (db) => {
      await sellOn(db, 'SHOPIFY')
      const c = await shopify(db, 'jwcb0p-e0.myshopify.com')
      expect(await site(db)).toEqual({ url: 'https://jwcb0p-e0.myshopify.com', platform: 'SHOPIFY' })

      // The catalog import saved the products' pages (Shopify's onlineStoreUrl, on the shop's own domain).
      await asService(db)
      await db.query(`select public.channel_catalog_import($1, $2, '[]'::jsonb)`, [c, JSON.stringify([{ external_variant_id: '901', external_product_id: '900',
        inventory_item_id: 'gid://shopify/InventoryItem/1', sku: 'RING-1', product_title: 'Moon Ring', variant_title: 'Default Title', product_status: 'ACTIVE',
        tracked: true, levels: [], price: '690', options: {} }])])
      await asSystem(db)
      await db.query(`select public.channel_catalog_set_urls($1, $2)`, [c, JSON.stringify({ '900': 'https://getfromsonar.com/products/moon-ring' })])
      expect(await site(db)).toEqual({ url: 'https://getfromsonar.com', platform: 'SHOPIFY' })

      // The address typed under "Where do customers buy?" wins.
      await db.query(`reset role`)
      await db.query(`update public.settings set value = value || '{"redirect_url": "https://sonar.example/"}'::jsonb where merchant_id = $1 and key = 'storefront'`, [STORE_1])
      expect(await site(db)).toEqual({ url: 'https://sonar.example', platform: 'SHOPIFY' })
    }))

  it('No website, or a disconnected store: none (the assistant then offers the chat)', () =>
    inTx(async (db) => {
      await sellOn(db, 'OFF')
      await shopify(db, 'shop-off.myshopify.com')
      expect(await site(db)).toBeNull()
      await sellOn(db, 'SHOPIFY')
      await db.query(`reset role`)
      await db.query(`update public.sales_channels set status = 'DISCONNECTED' where merchant_id = $1`, [STORE_1])
      expect(await site(db)).toBeNull()
    }))

  it('Own store: its primary domain only', () =>
    inTx(async (db) => {
      await sellOn(db, 'OWN')
      expect(await site(db)).toBeNull()
      await db.query(`reset role`)
      await db.query(`insert into public.store_domains (merchant_id, domain, is_primary, status) values ($1, 'myshop.example', true, 'ACTIVE')`, [STORE_1])
      expect(await site(db)).toEqual({ url: 'https://myshop.example', platform: 'OWN' })
    }))

  it('Each store sees only its own website', () =>
    inTx(async (db) => {
      const other = await createMerchant(db)
      await sellOn(db, 'SHOPIFY')
      await shopify(db, 'store-one.myshopify.com')
      await sellOn(db, 'SHOPIFY', other)
      // The second store's plan has no Shopify feature in the test data: its connection is written as the system.
      await db.query(`reset role`)
      await db.query(`insert into public.sales_channels (merchant_id, platform, name, shop_domain, status) values ($1, 'SHOPIFY', 'Two', 'store-two.myshopify.com', 'CONNECTED')`, [other])
      expect((await site(db))?.url).toBe('https://store-one.myshopify.com')
      expect((await site(db, other))?.url).toBe('https://store-two.myshopify.com')
    }))
})
