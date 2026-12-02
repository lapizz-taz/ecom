import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, expectError, inTx, num, value, type Db } from '../support/db'
import { createStaff, sellOn } from '../support/fixtures'

afterAll(closePool)

// Prices changed here go to Shopify and WooCommerce (2 Dec 2026): a PRICE job per linked variant when the price
// differs from the store's; a price that came from the store is not sent back; while ours is on its way the
// store's old price does not overwrite it; once sent, the store telling us the same price changes nothing.

const LOC = 'gid://shopify/Location/1'
const WOO_LOC = 'woocommerce'

async function store(db: Db, platform: 'SHOPIFY' | 'WOOCOMMERCE') {
  await asService(db)
  const domain = platform === 'SHOPIFY' ? `p${Math.floor(Math.random() * 1e6)}.myshopify.com` : `https://w${Math.floor(Math.random() * 1e6)}.example.com`
  const id = await value<string>(db, `select (public.channel_upsert($1, null)).id`, [JSON.stringify({ platform, shop_domain: domain, auth_mode: platform === 'SHOPIFY' ? 'TOKEN' : 'KEYS' })])
  await asSystem(db)
  await db.query(`update public.sales_channels set status = 'CONNECTED' where id = $1`, [id])
  await sellOn(db, platform)
  return id
}

const item = (variant: string, product: string, sku: string, price: string, compare: string | null, loc = LOC) => ({
  external_variant_id: variant, external_product_id: product, inventory_item_id: `gid://shopify/InventoryItem/${variant}`,
  sku, barcode: null, product_title: `Kurti ${product}`, variant_title: 'M', product_status: 'ACTIVE', tracked: true,
  levels: [{ location_id: loc, location: 'Shop location', available: 5, on_hand: 5 }],
  price, compare_at_price: compare, unit_cost: '700', options: { Size: 'M' }, images: [], image_url: null,
  vendor: null, product_type: null, tags: [], weight_grams: null, product_description: null,
})

/** Connects a store, reads its catalog and imports it (as the first sync does). */
async function linked(db: Db, platform: 'SHOPIFY' | 'WOOCOMMERCE' = 'SHOPIFY', price = '1650', compare: string | null = '1900') {
  const n = String(Math.floor(Math.random() * 1e6))
  const c = await store(db, platform)
  const loc = platform === 'SHOPIFY' ? LOC : WOO_LOC
  const it = item(`7${n}`, `70${n}`, `KRT-${n}`, price, compare, loc)
  await asService(db)
  await db.query(`select public.channel_catalog_import($1, $2, $3)`, [c, JSON.stringify([it]), JSON.stringify([{ id: loc, name: 'Shop location', active: true }])])
  await asUser(db, await createStaff(db, 'OWNER'))
  await db.query(`select public.channel_first_sync($1, $2, true, true)`, [c, loc])
  await asSystem(db)
  const variant = await value<string>(db, `select variant_id from public.sales_channel_variants where channel_id = $1 and external_variant_id = $2`, [c, it.external_variant_id])
  return { c, variant, item: it }
}

const jobs = (db: Db, c: string) => asSystem(db).then(() =>
  value<number>(db, `select count(*)::int from public.channel_sync_jobs where channel_id = $1 and kind = 'PRICE' and status = 'PENDING'`, [c]))
const link = (db: Db, c: string, variant: string) => asSystem(db).then(() =>
  value<Record<string, any>>(db, `select to_jsonb(m) from public.sales_channel_variants m where channel_id = $1 and variant_id = $2`, [c, variant]))
const variantRow = (db: Db, id: string) => asSystem(db).then(() =>
  value<Record<string, any>>(db, `select to_jsonb(v) from public.product_variants v where id = $1`, [id]))
const setPrice = async (db: Db, variant: string, price: number | null, compare: number | null) => {
  await asSystem(db)
  await db.query(`update public.product_variants set price = $2, compare_at_price = $3 where id = $1`, [variant, price, compare])
}
/** The store tells us about its product (webhook), with this price. */
const storeSays = async (db: Db, c: string, it: ReturnType<typeof item>, price: string, compare: string | null) => {
  await asService(db)
  await db.query(`select public.channel_catalog_product_upsert($1, $2, $3)`, [c, it.external_product_id, JSON.stringify([{ ...it, price, compare_at_price: compare }])])
}
const finishJobs = async (db: Db, c: string) => {
  await asSystem(db)
  await db.query(`update public.channel_sync_jobs set status = 'DONE', done_at = now() where channel_id = $1 and kind = 'PRICE' and status = 'PENDING'`, [c])
}

describe('Prices changed here go to the store', () => {
  it('Shopify: a price change makes a price job with the new price; the store\'s old price does not overwrite it; once sent, its echo changes nothing', () =>
    inTx(async (db) => {
      const { c, variant, item: it } = await linked(db)
      expect(num((await variantRow(db, variant)).price)).toBe(1650)
      // Imported from the store: nothing to send.
      expect(await jobs(db, c)).toBe(0)

      await setPrice(db, variant, 1550, 1900)
      expect(await jobs(db, c)).toBe(1)
      expect((await link(db, c, variant)).price_status).toBe('PENDING')
      await asSystem(db)
      const ctx = await value<Record<string, any>>(db, `select public.channel_price_context($1, $2)`, [c, variant])
      expect(ctx).toMatchObject({ platform: 'SHOPIFY', sync_on: true, external_variant_id: it.external_variant_id, external_product_id: it.external_product_id })
      expect([num(ctx.price), num(ctx.compare_at), num(ctx.store_price)]).toEqual([1550, 1900, 1650])

      // A store webhook before our price went out still carries 1,650: ours is kept.
      await storeSays(db, c, it, '1650', '1900')
      expect(num((await variantRow(db, variant)).price)).toBe(1550)

      // Sent (as the channels function records it); the store then tells us 1,550: nothing changes, nothing is sent again.
      await asSystem(db)
      await db.query(`select public.channel_price_update($1, $2, $3)`, [c, variant, JSON.stringify({ status: 'OK', price: '1550.00', compare_at: '1900.00' })])
      await finishJobs(db, c)
      expect((await link(db, c, variant)).price_status).toBe('OK')
      expect(num(await value(db, `select price from public.channel_catalog_items where channel_id = $1 and external_variant_id = $2`, [c, it.external_variant_id]))).toBe(1550)
      await storeSays(db, c, it, '1550.00', '1900.00')
      expect(num((await variantRow(db, variant)).price)).toBe(1550)
      expect(await jobs(db, c)).toBe(0)
    }))

  it('a price changed in the store comes here and is not sent back; setting the store\'s own price sends nothing', () =>
    inTx(async (db) => {
      const { c, variant, item: it } = await linked(db)
      await storeSays(db, c, it, '1700', '1900')
      expect(num((await variantRow(db, variant)).price)).toBe(1700)
      expect(await jobs(db, c)).toBe(0)
      await setPrice(db, variant, 1700, 1900)
      expect(await jobs(db, c)).toBe(0)
      // A compare-at price not above the price is no compare-at price: the sale ends, which is sent.
      await setPrice(db, variant, 1700, 1700)
      expect(await jobs(db, c)).toBe(1)
      await asSystem(db)
      expect((await value<Record<string, any>>(db, `select public.channel_price_context($1, $2)`, [c, variant])).compare_at).toBeNull()
    }))

  it('a variant that takes the product\'s price: changing the product price sends it; a lower compare-at price is sent as none', () =>
    inTx(async (db) => {
      const { c, variant } = await linked(db)
      const product = (await variantRow(db, variant)).product_id
      await setPrice(db, variant, null, null)
      await finishJobs(db, c)
      await asSystem(db)
      await db.query(`update public.products set price = 1450, compare_at_price = 1400 where id = $1`, [product])
      expect(await jobs(db, c)).toBe(1)
      await asSystem(db)
      const ctx = await value<Record<string, any>>(db, `select public.channel_price_context($1, $2)`, [c, variant])
      expect(num(ctx.price)).toBe(1450)
      expect(ctx.compare_at).toBeNull()
    }))

  it('WooCommerce works the same; switched off, or a store not connected: nothing is sent', () =>
    inTx(async (db) => {
      const w = await linked(db, 'WOOCOMMERCE', '1200', null)
      await setPrice(db, w.variant, 1100, 1200)
      expect(await jobs(db, w.c)).toBe(1)
      await asSystem(db)
      expect(await value<Record<string, any>>(db, `select public.channel_price_context($1, $2)`, [w.c, w.variant])).toMatchObject({ platform: 'WOOCOMMERCE', sync_on: true })

      const off = await linked(db)
      await asUser(db, await createStaff(db, 'OWNER'))
      await db.query(`select public.channel_sync_settings_save($1, '{"price_sync": false}')`, [off.c])
      await setPrice(db, off.variant, 1500, 1900)
      expect(await jobs(db, off.c)).toBe(0)
      await asUser(db, await createStaff(db, 'OWNER'))
      const ov = await value<Record<string, any>>(db, `select public.channel_inventory_overview($1)`, [off.c])
      expect(ov.channel.settings.price_sync).toBe(false)

      const gone = await linked(db)
      await asSystem(db)
      await db.query(`update public.sales_channels set status = 'DISCONNECTED' where id = $1`, [gone.c])
      await setPrice(db, gone.variant, 1500, 1900)
      expect(await jobs(db, gone.c)).toBe(0)
    }))

  it('a price that could not be sent stays here (the store\'s old one does not replace it) and is shown with the reason', () =>
    inTx(async (db) => {
      const { c, variant, item: it } = await linked(db)
      await setPrice(db, variant, 1590, 1900)
      await asSystem(db)
      await db.query(`select public.channel_price_update($1, $2, $3)`, [c, variant, JSON.stringify({ status: 'FAILED', error: 'Shopify refused: the app needs write_products to change prices.' })])
      expect(await link(db, c, variant)).toMatchObject({ price_status: 'FAILED', price_error: 'Shopify refused: the app needs write_products to change prices.' })
      await storeSays(db, c, it, '1650', '1900')
      expect(num((await variantRow(db, variant)).price)).toBe(1590)
    }))

  it('only the channels function reads and records price jobs', () =>
    inTx(async (db) => {
      const { c, variant } = await linked(db)
      await asUser(db, await createStaff(db, 'OWNER'))
      await expectError(db, `select public.channel_price_context($1, $2)`, [c, variant], /permission denied|PERMISSION_DENIED|system/i)
      await expectError(db, `select public.channel_price_update($1, $2, '{}')`, [c, variant], /permission denied|PERMISSION_DENIED|system/i)
    }))
})
