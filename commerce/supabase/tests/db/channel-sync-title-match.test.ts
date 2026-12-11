import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, closePool, inTx, value, type Db } from '../support/db'
import { createProduct, sellOn } from '../support/fixtures'

afterAll(closePool)

// SQL 21 (11 Dec 2026): a product that is already ours is never made again when the store sends it (store id, then
// SKU, then the same name), a sync run twice changes nothing, and stock that runs out or comes back in the store
// reaches what the AI assistant offers.

const LOC = 'gid://shopify/Location/1'

/** A connected Shopify store after its first sync (products from the store are linked or imported). */
async function store(db: Db, settings: Record<string, unknown> = {}) {
  await sellOn(db, 'SHOPIFY')
  await asService(db)
  const id = await value<string>(db, `select (public.channel_upsert($1, null)).id`, [JSON.stringify({ platform: 'SHOPIFY', shop_domain: `t${Math.floor(Math.random() * 1e6)}.myshopify.com`, auth_mode: 'TOKEN' })])
  await asSystem(db)
  await db.query(`update public.sales_channels set status = 'CONNECTED', first_sync_at = now(), settings = settings || $2::jsonb where id = $1`,
    [id, JSON.stringify({ location_id: LOC, inventory_sync: true, auto_import_products: true, ...settings })])
  return id
}

const item = (over: Record<string, unknown>) => ({ inventory_item_id: `gid://shopify/InventoryItem/${over.external_variant_id}`, barcode: null,
  variant_title: 'Default Title', product_status: 'ACTIVE', tracked: true, levels: [{ location_id: LOC, location: 'Shop', available: 5, on_hand: 5 }],
  price: '1250', options: {}, ...over })

async function importCatalog(db: Db, channel: string, items: unknown[]) {
  await asService(db)
  return value<{ items: number; imported: number }>(db, `select public.channel_catalog_import($1, $2, $3)`,
    [channel, JSON.stringify(items), JSON.stringify([{ id: LOC, name: 'Shop', active: true }])])
}

const count = (db: Db, sql: string, params: unknown[] = []) => asSystem(db).then(() => value<number>(db, sql, params))
type AiProduct = { variants: Array<{ in_stock: boolean; available: number | null }> }
const offered = (db: Db, productId: string) => asService(db).then(() => value<AiProduct>(db, `select public.ai_product($1)`, [productId]))

describe('Store products are never made twice', () => {
  it('a store product with no SKU and the name of one of ours is linked to it, and a second sync changes nothing', () =>
    inTx(async (db) => {
      const mine = await createProduct(db, { name: 'Moon Ring', price: 1250, variants: [{ sku: 'MOON-1', title: 'Default', stock: 2 }] })
      const c = await store(db)
      const items = [item({ external_variant_id: '501', external_product_id: '500', sku: null, product_title: '  moon   RING! ' }),
        item({ external_variant_id: '601', external_product_id: '600', sku: null, product_title: 'Sun Bracelet' })]

      const before = await count(db, `select count(*)::int from public.products`)
      const first = await importCatalog(db, c, items)
      expect(first.imported).toBe(1) // only Sun Bracelet is new
      expect(await count(db, `select count(*)::int from public.products`)).toBe(before + 1)
      // Our Moon Ring is still there under its own id (its name now follows the store, as linked products do).
      expect(await count(db, `select count(*)::int from public.products where id = $1`, [mine.productId])).toBe(1)
      // Linked to our product: its id and history stay, the store's ids are kept on it for exact matches later.
      await asSystem(db)
      expect(await value<Record<string, unknown>>(db, `select jsonb_build_object('variant', m.variant_id, 'product', m.external_product_id)
        from public.sales_channel_variants m where m.channel_id = $1 and m.external_variant_id = '501'`, [c]))
        .toEqual({ variant: mine.variantIds[0], product: '500' })

      const products = await count(db, `select count(*)::int from public.products`)
      const links = await count(db, `select count(*)::int from public.sales_channel_variants where channel_id = $1`, [c])
      const second = await importCatalog(db, c, items)
      expect(second.imported).toBe(0)
      expect(await count(db, `select count(*)::int from public.products`)).toBe(products)
      expect(await count(db, `select count(*)::int from public.sales_channel_variants where channel_id = $1`, [c])).toBe(links)
    }))

  it('the SKU links before the name, and a product already linked to another store item is not taken', () =>
    inTx(async (db) => {
      const bySku = await createProduct(db, { name: 'Old name', price: 900, variants: [{ sku: 'STAR-9', title: 'Default', stock: 1 }] })
      const taken = await createProduct(db, { name: 'Leaf Ring', price: 900, variants: [{ sku: 'LEAF-1', title: 'Default', stock: 1 }] })
      const c = await store(db)
      await importCatalog(db, c, [item({ external_variant_id: '701', external_product_id: '700', sku: 'STAR-9', product_title: 'Star Necklace' }),
        item({ external_variant_id: '801', external_product_id: '800', sku: 'LEAF-1', product_title: 'Leaf Ring' })])
      await asSystem(db)
      expect(await value<string>(db, `select variant_id::text from public.sales_channel_variants where channel_id = $1 and external_variant_id = '701'`, [c])).toBe(bySku.variantIds[0])
      expect(await value<string>(db, `select variant_id::text from public.sales_channel_variants where channel_id = $1 and external_variant_id = '801'`, [c])).toBe(taken.variantIds[0])
      // A second store item called Leaf Ring cannot take our Leaf Ring away from the first.
      await importCatalog(db, c, [item({ external_variant_id: '901', external_product_id: '900', sku: null, product_title: 'Leaf Ring' })])
      await asSystem(db)
      expect(await value<string>(db, `select variant_id::text from public.sales_channel_variants where channel_id = $1 and external_variant_id = '801'`, [c])).toBe(taken.variantIds[0])
      expect(await value<string>(db, `select variant_id::text from public.sales_channel_variants where channel_id = $1 and external_variant_id = '901'`, [c])).not.toBe(taken.variantIds[0])
    }))

  it('normalised names: case, spaces and punctuation only', async () =>
    inTx(async (db) => {
      await asSystem(db)
      expect(await value<string>(db, `select public._channel_norm_title('  Moon-Ring  (Silver)! ')`)).toBe('moon ring silver')
      expect(await value<string | null>(db, `select public._channel_norm_title('  !! ')`)).toBeNull()
    }))
})

describe('Stock that runs out or comes back reaches the AI assistant', () => {
  it('the store keeps the stock: its webhook count is what the assistant offers', () =>
    inTx(async (db) => {
      const p = await createProduct(db, { name: 'Clover Ring', price: 900, variants: [{ sku: 'CLOVER-1', title: 'Default', stock: 9 }] })
      const c = await store(db, { inventory_sync: false })
      await importCatalog(db, c, [item({ external_variant_id: '1001', external_product_id: '1000', sku: 'CLOVER-1', product_title: 'Clover Ring' })])
      expect((await offered(db, p.productId)).variants[0]).toMatchObject({ in_stock: true, available: 5 })

      await asService(db)
      await db.query(`select public.channel_inventory_seen($1, 'gid://shopify/InventoryItem/1001', $2, 0)`, [c, LOC])
      expect((await offered(db, p.productId)).variants[0]).toMatchObject({ in_stock: false, available: 0 })

      await asService(db)
      await db.query(`select public.channel_inventory_seen($1, 'gid://shopify/InventoryItem/1001', $2, 4)`, [c, LOC])
      expect((await offered(db, p.productId)).variants[0]).toMatchObject({ in_stock: true, available: 4 })
    }))

  it('two-way stock: the store’s change is applied to our stock (out, then back in)', () =>
    inTx(async (db) => {
      const p = await createProduct(db, { name: 'Daisy Studs', price: 900, variants: [{ sku: 'DAISY-1', title: 'Default', stock: 3 }] })
      const c = await store(db, { inventory_sync: true })
      await importCatalog(db, c, [item({ external_variant_id: '1101', external_product_id: '1100', sku: 'DAISY-1', product_title: 'Daisy Studs' })])
      await asSystem(db)
      await db.query(`update public.sales_channel_variants set last_pushed_qty = 3 where channel_id = $1`, [c])
      // What the INVENTORY job does when Shopify says the level changed (inventory_levels/update).
      await db.query(`select public.channel_inventory_adopt_change($1, $2, 0)`, [c, p.variantIds[0]])
      expect((await offered(db, p.productId)).variants[0]).toMatchObject({ in_stock: false, available: 0 })
      await asSystem(db)
      await db.query(`select public.channel_inventory_adopt_change($1, $2, 6)`, [c, p.variantIds[0]])
      expect((await offered(db, p.productId)).variants[0]).toMatchObject({ in_stock: true, available: 6 })
    }))
})
