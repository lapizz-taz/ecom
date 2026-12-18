import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asAnon, asService, asSystem, asUser, closePool, expectError, inTx, value, type Db } from '../support/db'
import { createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 51 (security audit run 7, group F): limits on public forms, chat and tracking.

/** A storefront visitor from one network address. */
async function visitor(db: Db, ip: string): Promise<void> {
  await asAnon(db)
  await db.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ 'x-merchant-id': MERCHANT_1, 'cf-connecting-ip': ip })])
}

describe('security: public limits (SQL 51)', () => {
  it('limits order tracking per visitor address, and still finds a real order', () =>
    inTx(async (db) => {
      const p = await createProduct(db, { price: 500, stock: 5 })
      const order = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01711000321' })
      await asSystem(db)
      const number = await value<string>(db, `select coalesce(order_number, web_number) from public.orders where id = $1`, [order.id])
      await visitor(db, '203.0.113.7')
      expect(await value(db, `select (public.track_order($1, '01711000321')) is not null`, [number])).toBe(true)
      for (let i = 0; i < 29; i++) await db.query(`select public.track_order($1, $2)`, [String(5000 + i), `0171100${String(1000 + i)}`])
      await expectError(db, `select public.track_order($1, '01711000321')`, [number], /RATE_LIMITED/)
      // Another visitor is not held back.
      await visitor(db, '198.51.100.9')
      expect(await value(db, `select (public.track_order($1, '01711000321')) is not null`, [number])).toBe(true)
    }))

  it('counts an IPv6 visitor by its /64 and caps report ranges', () =>
    inTx(async (db) => {
      const netOf = async (ip: string) => {
        await asSystem(db)
        await db.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ 'cf-connecting-ip': ip })])
        return value<string>(db, `select public._request_net()`)
      }
      expect(await netOf('2001:db8:1:2:bbbb::9')).toBe(await netOf('2001:db8:1:2:aaaa::1'))
      expect(await netOf('2001:db8:1:3::1')).not.toBe(await netOf('2001:db8:1:2::1'))
      expect(await netOf('203.0.113.5')).toBe('203.0.113.5')
      expect(await netOf('not an address')).toBeNull()
      await visitor(db, '203.0.113.5')
      await expectError(db, `select public._request_net()`, [], /permission denied/)

      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner, 'owner@example.com')
      await expectError(db, `select public.orders_dashboard(current_date - 400, current_date)`, [], /370 days/)
      await expectError(db, `select public.orders_dashboard(current_date, current_date - 1)`, [], /370 days/)
      expect(await value(db, `select public.orders_dashboard(current_date - 30, current_date) is not null`)).toBe(true)
    }))

  it('closes the old event function to visitors and caps new carts per address', () =>
    inTx(async (db) => {
      await asAnon(db)
      await expectError(db, `select public.track_storefront_event('session-123456', 'PURCHASE')`, [], /permission denied/)
      expect(await value(db, `select provolatile from pg_proc where oid = 'public.require_limit(text)'::regprocedure`)).toBe('v')

      const p = await createProduct(db, { price: 300, stock: 50 })
      await visitor(db, '192.0.2.44')
      const items = JSON.stringify([{ variant_id: p.variantIds[0], quantity: 1 }])
      for (let i = 0; i < 20; i++) {
        expect(await value(db, `select public.storefront_cart_sync($1, 'sess-${i}-abcdef', $2::jsonb) is not null`, [`visitor-${i}-abcdef`, items])).toBe(true)
      }
      expect(await value(db, `select public.storefront_cart_sync('visitor-x-abcdef', 'sess-x-abcdef', $1::jsonb)`, [items])).toBeNull()
      // A visitor with a cart already keeps updating it.
      expect(await value(db, `select public.storefront_cart_sync('visitor-0-abcdef', 'sess-0-abcdef', $1::jsonb) is not null`, [items])).toBe(true)
    }))

  it('limits the store contact form and the test chat allowance', () =>
    inTx(async (db) => {
      await visitor(db, '192.0.2.77')
      for (let i = 0; i < 5; i++) {
        await db.query(`select public.submit_contact_message('Rafi', $1, null, 'Hello', 'Is this in stock?')`, [`0171200${String(1000 + i)}`])
      }
      await expectError(db, `select public.submit_contact_message('Rafi', '01712009999', null, 'Hello', 'Is this in stock?')`, [], /RATE_LIMITED/)

      await asService(db)
      await db.query(`insert into public.rate_limits (key, window_start, hits) values ($1, now(), 300)`, [`ai-preview:${MERCHANT_1}`])
      await expectError(db, `select public.ai_preview_quota()`, [], /RATE_LIMITED/)
      await asAnon(db)
      await expectError(db, `select public.ai_preview_quota()`, [], /permission denied/)
      await expectError(db, `select public._rate_hit('x', 1, '1 hour')`, [], /permission denied/)
    }))

  it('keeps live claims per commenter and saves no twin training version', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner, 'owner@example.com')
      const first = await value<{ saved: string }>(db, `select public.ai_training_save('Mine', null)`)
      const again = await value<{ saved: string; unchanged?: boolean }>(db, `select public.ai_training_save('Mine again', null)`)
      expect(again.saved).toBe(first.saved)
      expect(again.unchanged).toBe(true)

      const p = await createProduct(db, { price: 900, stock: 100 })
      await asService(db)
      const ch = await value<string>(db, `select id from public.inbox_channel_save($1::jsonb, null)`,
        [JSON.stringify({ platform: 'FACEBOOK', external_id: '7770991', name: 'Soñar' })])
      await asUser(db, owner, 'owner@example.com')
      const session = await value<string>(db, `select public.live_session_save($1::jsonb)`,
        [JSON.stringify({ channel_id: ch, title: 'Friday live', dm_text: 'Hi {name}', codes: [{ code: 'R12', product_id: p.productId }] })])
      await asSystem(db)
      const code = await value<string>(db, `select id from public.live_codes where session_id = $1`, [session])
      await asService(db)
      const claim = (comment: string, qty: number) => value<Array<{ claim_id: string | null }>>(db, `select public.live_claim_save($1::jsonb)`, [JSON.stringify({
        session_id: session, comment_external_id: comment, customer_external_id: 'fb-123', customer_name: 'Rafi', comment_text: `R12 ${qty}`,
        items: [{ code_id: code, quantity: qty }],
      })])
      expect((await claim(randomUUID(), 8)).length).toBe(1)
      expect((await claim(randomUUID(), 2)).length).toBe(1)
      expect((await claim(randomUUID(), 1)).length).toBe(0)
    }))
})
