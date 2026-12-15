import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, num, one, value } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 33 (15 Dec 2026, the owner): Facebook Live selling (codes in comments become claims, a private message asks for
// the address, a live counter, claims made into one order per customer) and ads that lose money after returns.

async function page(db: Db, externalId: string): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Soñar' })])).id
}
async function livePost(db: Db, channel: string, post: string, live = true) {
  await asService(db)
  await db.query(`select public.inbox_post_save($1::jsonb)`, [JSON.stringify({ channel_id: channel, external_id: post, is_live: live })])
}
type Claim = { claim_id: string | null; duplicate: boolean; status: string; code: string; variant_title: string | null; quantity: number }
async function comment(db: Db, session: string, id: string, items: Array<{ code_id: string; variant_id?: string; option_text?: string; quantity?: number }>, who = 'psid-1', name = 'Rima Akter') {
  await asService(db)
  return value<Claim[]>(db, `select public.live_claim_save($1::jsonb)`, [JSON.stringify({
    session_id: session, comment_external_id: id, customer_external_id: who, customer_name: name, comment_text: 'R12 M', items,
  })])
}
type Code = { id: string; code: string; taken: number; claims: number; variants: Array<{ id: string; title: string }> }

describe('live sessions', () => {
  it('starts with codes, one live per Page, and only managers start or end one', () =>
    inTx(async (db) => {
      const ch = await page(db, '7770001')
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, variants: [{ sku: 'MR-6', title: '6', stock: 5 }, { sku: 'MR-7', title: '7', stock: 5 }] })
      const manager = await createStaff(db, 'OWNER')
      await asUser(db, manager)
      const save = (codes: unknown[], extra: Record<string, unknown> = {}) => value<string>(db, `select public.live_session_save($1::jsonb)`,
        [JSON.stringify({ channel_id: ch, title: 'Friday live', dm_text: 'Hi {name}, you claimed {items}. Send your name, mobile and address.', codes, ...extra })])
      await expectError(db, `select public.live_session_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, title: 'x', dm_text: 'y', codes: [
        { code: 'R12', product_id: ring.productId }, { code: 'r-12', product_id: ring.productId }] })], /used twice/)
      const id = await save([{ code: 'r-12', product_id: ring.productId, max_qty: 3 }])
      const view = await value<{ codes: Code[]; session: { status: string; post_external_id: string | null } }>(db, `select public.live_session_view($1)`, [id])
      expect(view.codes.map((c) => c.code)).toEqual(['R12'])
      expect(view.session).toMatchObject({ status: 'ACTIVE', post_external_id: null })
      await expectError(db, `select public.live_session_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, title: 'Second', dm_text: 'Hi', codes: [{ code: 'A1', product_id: ring.productId }] })], /already running/)

      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.live_session_end($1)`, [id], /inbox.manage|permission/i)
      // The server's own functions are not for staff.
      await expectError(db, `select public.live_claim_save('{}'::jsonb)`, [], /permission denied|FORBIDDEN/i)

      await asUser(db, manager)
      await db.query(`select public.live_session_end($1)`, [id])
      expect((await value<{ session: { status: string } }>(db, `select public.live_session_view($1)`, [id])).session.status).toBe('ENDED')
      // Ended: a new live can start on the same Page.
      await save([{ code: 'R12', product_id: ring.productId }])
    }))

  it('a session for the next live takes the first live video a comment arrives on, and no other post', () =>
    inTx(async (db) => {
      const ch = await page(db, '7770002')
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250 })
      await asUser(db, await createStaff(db, 'OWNER'))
      const id = await value<string>(db, `select public.live_session_save($1::jsonb)`,
        [JSON.stringify({ channel_id: ch, title: 'Live', dm_text: 'Hi {name}', codes: [{ code: 'R12', product_id: ring.productId }] })])
      await livePost(db, ch, 'post-normal', false)
      await livePost(db, ch, 'post-live')
      await livePost(db, ch, 'post-live-2')
      await asService(db)
      expect(await value(db, `select public.live_target($1, 'post-normal')`, [ch])).toBeNull()
      const t = await value<{ session_id: string; codes: Code[] }>(db, `select public.live_target($1, 'post-live')`, [ch])
      expect(t.session_id).toBe(id)
      expect(t.codes[0].code).toBe('R12')
      expect(await value(db, `select post_external_id from public.live_sessions where id = $1`, [id])).toBe('post-live')
      expect(await value(db, `select public.live_target($1, 'post-live-2')`, [ch])).toBeNull()
    }))
})

describe('claims from comments', () => {
  it('a size written is matched, a missing size waits, Sell up to and the stock stop claims, and a repeat is not saved twice', () =>
    inTx(async (db) => {
      const ch = await page(db, '7770003')
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, variants: [{ sku: 'MR6-' + ch.slice(0, 4), title: '6', stock: 5 }, { sku: 'MR7-' + ch.slice(0, 4), title: '7', stock: 1 }] })
      const chain = await createProduct(db, { name: 'Leaf Chain', price: 690, stock: 10 })
      await asUser(db, await createStaff(db, 'OWNER'))
      const id = await value<string>(db, `select public.live_session_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, title: 'Live', dm_text: 'Hi {name}',
        codes: [{ code: 'R12', product_id: ring.productId, max_qty: 4 }, { code: 'N5', product_id: chain.productId }] })])
      const codes = (await value<{ codes: Code[] }>(db, `select public.live_session_view($1)`, [id])).codes
      const r12 = codes.find((c) => c.code === 'R12')!
      const n5 = codes.find((c) => c.code === 'N5')!
      const six = r12.variants.find((v) => v.title === '6')!.id
      const seven = r12.variants.find((v) => v.title === '7')!.id

      // "R12 6" and "N5" in one comment: two claims; the chain has one size, so it needs none.
      const a = await comment(db, id, 'c1', [{ code_id: r12.id, variant_id: six, option_text: '6' }, { code_id: n5.id }])
      expect(a.map((x) => [x.code, x.status, x.variant_title])).toEqual([['R12', 'NEW', '6'], ['N5', 'NEW', 'Default']])
      // Meta sends the same comment again: nothing new.
      expect((await comment(db, id, 'c1', [{ code_id: r12.id, variant_id: six }]))[0].duplicate).toBe(true)
      // No size written for a ring with two sizes.
      expect((await comment(db, id, 'c2', [{ code_id: r12.id }], 'psid-2', 'Nadia'))[0].status).toBe('NEEDS_SIZE')
      // Size 7 has one in stock: the first gets it, the second is sold out.
      expect((await comment(db, id, 'c3', [{ code_id: r12.id, variant_id: seven }], 'psid-3'))[0].status).toBe('NEW')
      expect((await comment(db, id, 'c4', [{ code_id: r12.id, variant_id: seven }], 'psid-4'))[0].status).toBe('SOLD_OUT')
      // Sell up to 4: three taken (c1, c2, c3); two more is past it.
      expect((await comment(db, id, 'c5', [{ code_id: r12.id, variant_id: six, quantity: 2 }], 'psid-5'))[0].status).toBe('SOLD_OUT')
      expect((await comment(db, id, 'c6', [{ code_id: r12.id, variant_id: six, quantity: 1 }], 'psid-6'))[0].status).toBe('NEW')

      await asSystem(db)
      const view = await value<{ codes: Code[]; totals: Record<string, number> }>(db, `select public.live_session_view($1)`, [id])
      expect(view.codes.find((c) => c.code === 'R12')!.taken).toBe(4)
      expect(view.totals).toMatchObject({ claims: 5, customers: 4, waiting: 5, sold_out: 2 })
      expect(num(view.totals.value)).toBe(1250 * 4 + 690)
    }))

  it('the team picks a size, makes one order for a customer\'s claims, and the order says Facebook Live', () =>
    inTx(async (db) => {
      const ch = await page(db, '7770004')
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, variants: [{ sku: 'MRa-' + ch.slice(0, 4), title: '6', stock: 5 }, { sku: 'MRb-' + ch.slice(0, 4), title: '7', stock: 5 }] })
      const chain = await createProduct(db, { name: 'Leaf Chain', price: 690, stock: 10 })
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const id = await value<string>(db, `select public.live_session_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, title: 'Eid live', dm_text: 'Hi {name}',
        codes: [{ code: 'R12', product_id: ring.productId }, { code: 'N5', product_id: chain.productId }] })])
      const codes = (await value<{ codes: Code[] }>(db, `select public.live_session_view($1)`, [id])).codes
      const r12 = codes.find((c) => c.code === 'R12')!
      const n5 = codes.find((c) => c.code === 'N5')!
      const [ringClaim] = await comment(db, id, 'd1', [{ code_id: r12.id }])
      await comment(db, id, 'd2', [{ code_id: n5.id, quantity: 2 }])
      await comment(db, id, 'd3', [{ code_id: n5.id }], 'psid-other', 'Someone else')
      await asService(db)
      await db.query(`select public.live_claim_dm($1::uuid[], 'SENT', null, 'thread-psid-1')`, [[ringClaim.claim_id]])

      await asUser(db, owner)
      // The ring has two sizes: the draft says so until one is chosen.
      let draft = await value<{ claim_ids: string[]; items: Array<{ variant_id: string; quantity: number }>; missing_size: string[] }>(db, `select public.live_claim_draft($1)`, [ringClaim.claim_id])
      expect(draft.missing_size).toEqual(['R12'])
      expect(draft.claim_ids).toHaveLength(2)
      await db.query(`select public.live_claim_update($1, $2::jsonb)`, [ringClaim.claim_id, JSON.stringify({ variant_id: ring.variantIds[1] })])
      draft = await value(db, `select public.live_claim_draft($1)`, [ringClaim.claim_id])
      expect(draft.missing_size).toEqual([])
      expect(draft.items.map((i) => i.quantity).sort()).toEqual([1, 2])

      const order = await createOrder(db, { items: draft.items.map((i) => ({ variantId: i.variant_id, quantity: i.quantity })) })
      await asUser(db, owner)
      await db.query(`select public.live_claims_link($1::uuid[], $2)`, [draft.claim_ids, order.id])
      const view = await value<{ claims: Array<{ customer_external_id: string; status: string; order_number: string | null }>; totals: Record<string, number> }>(db,
        `select public.live_session_view($1)`, [id])
      expect(view.claims.filter((c) => c.customer_external_id === 'psid-1').every((c) => c.status === 'ORDERED' && c.order_number === order.order_number)).toBe(true)
      expect(view.claims.find((c) => c.customer_external_id === 'psid-other')!.status).toBe('NEW')
      expect(view.totals).toMatchObject({ ordered: 1, waiting: 1 })
      await asSystem(db)
      expect(await value(db, `select source from public.order_attributions where order_id = $1`, [order.id])).toBe('Facebook Live')
      // A claim already ordered cannot be changed.
      await asUser(db, owner)
      await expectError(db, `select public.live_claim_update($1, '{"status":"CANCELLED"}'::jsonb)`, [ringClaim.claim_id], /already an order/)
    }))
})

describe('ads that lose money', () => {
  it('flags an ad whose finished orders lost money after returns and courier charges, and leaves a good one alone', () =>
    inTx(async (db) => {
      await asSystem(db)
      const d = await value<string>(db, `select ((now() at time zone public.store_timezone())::date)::text`)
      await asService(db)
      await db.query(`select public.meta_ads_apply_sync($1)`, [JSON.stringify({
        account_id: 'act_loss', since: d, until: d, complete: true,
        campaigns: [{ id: '8001', name: 'Eid rings', status: 'ACTIVE', effective_status: 'ACTIVE' }],
        adsets: [{ id: '8101', campaign_id: '8001', name: 'Broad', status: 'ACTIVE' }],
        ads: [{ id: '8201', adset_id: '8101', campaign_id: '8001', name: 'Ring reel', status: 'ACTIVE' },
              { id: '8202', adset_id: '8101', campaign_id: '8001', name: 'Chain photo', status: 'ACTIVE' }],
        insights: [
          { ad_id: '8201', adset_id: '8101', campaign_id: '8001', date: d, platform: 'facebook', spend: '20', impressions: '900', clicks: '30', link_clicks: '20' },
          { ad_id: '8202', adset_id: '8101', campaign_id: '8001', date: d, platform: 'facebook', spend: '1', impressions: '300', clicks: '9', link_clicks: '6' },
        ],
      })])
      const product = await createProduct(db, { price: 1000, cost: 400, stock: 30 })
      const order = async (phone: string, ad: string, path: string[]) => {
        const o = await createOrder(db, { phone, items: [{ variantId: product.variantIds[0], quantity: 1 }] })
        await asService(db)
        const t = { at: new Date().toISOString(), landing: '/', referrer: null,
          params: { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'Eid rings', campaign_id: '8001', adset_id: '8101', ad_id: ad, fbclid: 'x' } }
        await db.query(`select public.record_order_attribution($1, $2)`, [o.id, JSON.stringify({ visitor_id: `v-${phone}`, first_touch: t, last_touch: t })])
        if (path.length) await advanceOrder(db, o.id, path)
        return o
      }
      const shipped = ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP', 'SHIPPED']
      // Ring reel: 1 delivered, 3 returned, 1 still on its way.
      await order('01711008001', '8201', [...shipped, 'DELIVERED'])
      for (const p of ['01711008002', '01711008003', '01711008004']) await order(p, '8201', [...shipped, 'FAILED_DELIVERY', 'RETURNED'])
      await order('01711008005', '8201', [])
      // Chain photo: 3 delivered.
      for (const p of ['01711008011', '01711008012', '01711008013']) await order(p, '8202', [...shipped, 'DELIVERED'])

      await asUser(db, await createStaff(db, 'MANAGER'))
      type Ad = { key: string; level: string; name: string; kind: string; settled: number; returned: number; in_progress: number; profit: number; return_rate: number; spend: number; spend_settled: number }
      const ads = await value<Ad[]>(db, `select public.report_ads_losing($1, $1)`, [d])
      const reel = ads.find((a) => a.key === '8201')!
      expect(reel).toMatchObject({ level: 'AD', name: 'Ring reel', settled: 4, returned: 3, in_progress: 1 })
      expect(num(reel.return_rate)).toBe(75)
      // The spend for finished orders only (4 of 5).
      expect(num(reel.spend_settled)).toBeCloseTo(num(reel.spend) * 4 / 5, 1)
      expect(reel.kind).toBe(num(reel.profit) < 0 ? 'LOSS' : 'HIGH_RETURNS')
      expect(ads.find((a) => a.key === '8202')).toBeUndefined()

      await asUser(db, await createStaff(db, 'INVENTORY_MANAGER'))
      await expectError(db, `select public.report_ads_losing($1, $1)`, [d], /marketing.view|permission/i)
    }))
})
