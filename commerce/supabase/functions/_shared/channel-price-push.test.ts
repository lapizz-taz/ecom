import { describe, expect, it, vi } from 'vitest'
import { ChannelError } from './channels/common.ts'
import { ShopifyClient } from './channels/shopify.ts'
import { type Job, type PricePort, priceJob } from './channels/sync.ts'
import { WooClient } from './channels/woocommerce.ts'

// A price changed in Fullfilio, set on Shopify (variant price and compare-at) and WooCommerce (regular and sale).

const res = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const job: Job = { id: 'j1', channel_id: 'c0000000-0000-0000-0000-000000000000', kind: 'PRICE', ref_id: 'v1', attempts: 1, payload: {} }

describe('Shopify: set a variant price', () => {
  it('sends the variant price and compare-at price for its product (ids as Shopify gids)', async () => {
    const fetchFn = vi.fn(async () => res({ data: { productVariantsBulkUpdate: {
      productVariants: [{ id: 'gid://shopify/ProductVariant/44', price: '1550.00', compareAtPrice: '1900.00' }], userErrors: [] } } }))
    const kept = await new ShopifyClient('t.myshopify.com', 'shpat_x', fetchFn as never).setPrice({ productId: '7001', variantId: '44' }, '1550.00', '1900.00')
    expect(kept).toEqual({ price: '1550.00', compareAt: '1900.00' })
    const body = JSON.parse(String((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.query).toMatch(/productVariantsBulkUpdate/)
    expect(body.variables).toEqual({ productId: 'gid://shopify/Product/7001', variants: [{ id: 'gid://shopify/ProductVariant/44', price: '1550.00', compareAtPrice: '1900.00' }] })
  })

  it('no compare-at price clears it; a refusal says why; no permission asks for write_products', async () => {
    const clear = vi.fn(async () => res({ data: { productVariantsBulkUpdate: { productVariants: [{ id: 'gid://shopify/ProductVariant/44', price: '1700.00', compareAtPrice: null }], userErrors: [] } } }))
    await new ShopifyClient('t.myshopify.com', 'shpat_x', clear as never).setPrice({ productId: '7001', variantId: '44' }, '1700.00', null)
    expect(JSON.parse(String((clear.mock.calls[0] as unknown as [string, RequestInit])[1].body)).variables.variants[0].compareAtPrice).toBeNull()

    const refused = vi.fn(async () => res({ data: { productVariantsBulkUpdate: { productVariants: null, userErrors: [{ field: ['variants', '0', 'id'], message: 'Product variant does not exist' }] } } }))
    await expect(new ShopifyClient('t.myshopify.com', 'shpat_x', refused as never).setPrice({ productId: '7001', variantId: '44' }, '1.00', null))
      .rejects.toMatchObject({ code: 'NOT_FOUND', message: expect.stringMatching(/does not exist/) })

    const denied = vi.fn(async () => res({ data: { productVariantsBulkUpdate: null }, errors: [{ message: 'Access denied', extensions: { code: 'ACCESS_DENIED' } }] }))
    await expect(new ShopifyClient('t.myshopify.com', 'shpat_x', denied as never).setPrice({ productId: '7001', variantId: '44' }, '1.00', null))
      .rejects.toMatchObject({ code: 'ACCESS_DENIED', message: expect.stringMatching(/write_products/) })
  })
})

describe('WooCommerce: set a price', () => {
  const woo = (answer: (url: string, body: Record<string, string>) => unknown) => {
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => res(answer(url, JSON.parse(String(init?.body ?? '{}')))))
    return { fetchFn, client: new WooClient('https://shop.test', 'ck_x', 'cs_x', fetchFn as never) }
  }
  const sent = (f: ReturnType<typeof vi.fn>) => {
    const [url, init] = f.mock.calls.at(-1) as unknown as [string, RequestInit]
    return { url: new URL(url).pathname, method: init.method, body: JSON.parse(String(init.body)) }
  }

  it('on sale when the compare-at price is higher: regular = compare-at, sale = the price (a variation)', async () => {
    const { fetchFn, client } = woo((_u, b) => ({ price: b.sale_price, regular_price: b.regular_price, sale_price: b.sale_price }))
    expect(await client.setPrice({ productId: '10', variantId: '11' }, '1550.00', '1900.00')).toEqual({ price: '1550.00', compareAt: '1900.00' })
    expect(sent(fetchFn)).toEqual({ url: '/wp-json/wc/v3/products/10/variations/11', method: 'PUT', body: { regular_price: '1900.00', sale_price: '1550.00' } })
  })

  it('no compare-at price: the regular price and no sale (a simple product)', async () => {
    const { fetchFn, client } = woo((_u, b) => ({ price: b.regular_price, regular_price: b.regular_price, sale_price: '' }))
    expect(await client.setPrice({ productId: '10', variantId: '10' }, '1700.00', null)).toEqual({ price: '1700.00', compareAt: null })
    expect(sent(fetchFn)).toEqual({ url: '/wp-json/wc/v3/products/10', method: 'PUT', body: { regular_price: '1700.00', sale_price: '' } })
  })

  it('WooCommerce keeping another price is reported; a deleted product says so', async () => {
    const kept = woo(() => ({ price: '1800', regular_price: '1800', sale_price: '' }))
    await expect(kept.client.setPrice({ productId: '10', variantId: '10' }, '1700.00', null)).rejects.toMatchObject({ code: 'USER_ERROR', message: expect.stringMatching(/kept 1800/) })
    const fetchFn = vi.fn(async () => res({ code: 'woocommerce_rest_product_invalid_id', message: 'Invalid ID.' }, 404))
    await expect(new WooClient('https://shop.test', 'ck_x', 'cs_x', fetchFn as never).setPrice({ productId: '10', variantId: '10' }, '1.00', null))
      .rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('The price job', () => {
  const harness = (ctx: Record<string, unknown> | null, port: Partial<PricePort>) => {
    const saved: Array<Record<string, unknown>> = []
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'channel_price_context') return ctx
      if (fn === 'channel_price_update') saved.push(args.p as Record<string, unknown>)
      return null
    }) as never
    const setPrice = port.setPrice ?? vi.fn(async (_t: unknown, price: string, compareAt: string | null) => ({ price, compareAt }))
    return { rpc, saved, setPrice, store: () => ({ setPrice }) as PricePort }
  }
  const ctx = { variant_id: 'v1', external_variant_id: '44', external_product_id: '7001', platform: 'SHOPIFY', sync_on: true,
    price: 1550, compare_at: 1900, store_price: '1650', store_compare_at: '1900', sku: 'KRT-M' }

  it('sets our price on the store and records it as the store\'s', async () => {
    const h = harness(ctx, {})
    expect(await priceJob(job, h.rpc, h.store)).toEqual({ outcome: 'DONE', result: { price: '1550.00', compare_at: '1900.00', was: '1650.00', was_compare_at: '1900.00' } })
    expect(h.setPrice).toHaveBeenCalledWith({ productId: '7001', variantId: '44' }, '1550.00', '1900.00')
    expect(h.saved).toEqual([{ status: 'OK', price: '1550.00', compare_at: '1900.00' }])
  })

  it('switched off: nothing is sent; no compare-at price: sent as none', async () => {
    const off = harness({ ...ctx, sync_on: false }, {})
    expect((await priceJob(job, off.rpc, off.store)).result).toEqual({ skipped: 'price sync is off' })
    expect(off.setPrice).not.toHaveBeenCalled()
    const plain = harness({ ...ctx, compare_at: null }, {})
    await priceJob(job, plain.rpc, plain.store, 'WooCommerce')
    expect(plain.setPrice).toHaveBeenCalledWith({ productId: '7001', variantId: '44' }, '1550.00', null)
  })

  it('a passing problem is tried again; a refusal fails with its reason (shown on the store page)', async () => {
    const busy = harness(ctx, { setPrice: vi.fn(async () => { throw new ChannelError('Shopify is rate limiting; try again in a minute', 429, 'RATE_LIMITED') }) })
    expect(await priceJob(job, busy.rpc, busy.store)).toMatchObject({ outcome: 'RETRY' })
    expect(busy.saved[0]).toMatchObject({ status: 'PENDING' })
    const denied = harness(ctx, { setPrice: vi.fn(async () => { throw new ChannelError('Shopify refused: the app needs write_products to change prices.', 403, 'ACCESS_DENIED') }) })
    expect(await priceJob(job, denied.rpc, denied.store)).toMatchObject({ outcome: 'FAILED', error: expect.stringMatching(/write_products/) })
    expect(denied.saved[0]).toEqual({ status: 'FAILED', error: 'Shopify refused: the app needs write_products to change prices.' })
  })
})
