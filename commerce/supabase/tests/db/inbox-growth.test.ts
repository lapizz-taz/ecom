import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createOrder, createProduct, createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// Inbox growth (7 Dec 2026). Ad context: the ad, post or link a chat came from (Meta's referral) is kept on the
// message and the conversation, an ad chat gets the "From ad" label, a referral that arrives before the first
// message waits for it, an order made from the chat is credited to the ad, and the assistant sees the ad.

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function channel(db: Db, platformName: string, externalId: string): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: platformName, external_id: externalId, name: `${platformName} channel` })])).id
}

type Ingested = { conversation_id: string; message_id: string }
async function customerSays(db: Db, ch: string, thread: string, body: string, at = ago(60)): Promise<Ingested> {
  await asService(db)
  return value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Nadia' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: at },
  })])
}

const saveReferral = async (db: Db, p: Record<string, unknown>) => {
  await asService(db)
  return value<{ saved: boolean; pending?: boolean; conversation_id?: string }>(db, `select public.inbox_referral_save($1::jsonb)`, [JSON.stringify(p)])
}

const conversation = async (db: Db, id: string) => {
  await asSystem(db)
  return one<{ ad_referral: Record<string, string> | null; ad_referral_at: string | null; labels: string[] }>(db,
    `select ad_referral, ad_referral_at, labels from public.inbox_conversations where id = $1`, [id])
}

const AD = { source: 'AD', ad_id: '6123', title: 'Moon collection', photo_url: 'https://scontent.xx.fbcdn.net/ad.jpg', post_id: 'PAGE_777' }

describe('ad context: where a chat came from', () => {
  it('a message from an ad: kept on the message and the chat, cleaned, with the "From ad" label', async () => {
    await inTx(async (db) => {
      const fb = await channel(db, 'FACEBOOK', '7712001')
      const r = await customerSays(db, fb, 'psid-ad-1', 'Can I get more info on this?')
      const saved = await saveReferral(db, { channel_id: fb, thread_key: 'psid-ad-1', message_id: r.message_id,
        referral: { ...AD, video_url: 'javascript:alert(1)', secret: 'x', title: '  Moon collection  ' } })
      expect(saved).toMatchObject({ saved: true, conversation_id: r.conversation_id })
      const c = await conversation(db, r.conversation_id)
      expect(c.ad_referral).toEqual(AD)
      expect(c.labels).toContain('From ad')
      await asSystem(db)
      expect(await value(db, `select referral from public.inbox_messages where id = $1`, [r.message_id])).toEqual(AD)
      // Nothing useful (no id, title or link): nothing saved.
      expect((await saveReferral(db, { channel_id: fb, thread_key: 'psid-ad-1', referral: { source: 'AD', photo_url: 'ftp://x' } })).saved).toBe(false)
      // A second referral for the same ad does not add the label twice.
      await saveReferral(db, { channel_id: fb, thread_key: 'psid-ad-1', referral: AD })
      expect((await conversation(db, r.conversation_id)).labels.filter((l) => l === 'From ad')).toHaveLength(1)
    })
  })

  it('opened from an ad before writing: the first message picks it up; a week-old one is dropped', async () => {
    await inTx(async (db) => {
      const ig = await channel(db, 'INSTAGRAM', '7712002')
      expect(await saveReferral(db, { channel_id: ig, thread_key: 'igsid-new', referral: { source: 'AD', ad_id: '99', title: 'Silver ring' } }))
        .toEqual({ saved: true, pending: true })
      const r = await customerSays(db, ig, 'igsid-new', 'hi')
      expect((await conversation(db, r.conversation_id)).ad_referral).toEqual({ source: 'AD', ad_id: '99', title: 'Silver ring' })
      await asSystem(db)
      expect(await value(db, `select count(*)::int from public.inbox_referral_pending where channel_id = $1`, [ig])).toBe(0)

      // A link (not an ad): kept, no label. One from 8 days ago is not used.
      await saveReferral(db, { channel_id: ig, thread_key: 'igsid-old', referral: { source: 'LINK', ref: 'eid' }, at: ago(8 * 86400) })
      const old = await customerSays(db, ig, 'igsid-old', 'hello')
      expect((await conversation(db, old.conversation_id)).ad_referral).toBeNull()
      await saveReferral(db, { channel_id: ig, thread_key: 'igsid-link', referral: { source: 'LINK', ref: 'eid' } })
      const link = await customerSays(db, ig, 'igsid-link', 'hello')
      const c = await conversation(db, link.conversation_id)
      expect(c.ad_referral).toEqual({ source: 'LINK', ref: 'eid' })
      expect(c.labels).not.toContain('From ad')
    })
  })

  it('WhatsApp\'s bare link does not replace the full ad from the same day; a newer full one does', async () => {
    await inTx(async (db) => {
      const wa = await channel(db, 'WHATSAPP', '7712003')
      const r = await customerSays(db, wa, '8801711000001', 'Price?')
      await saveReferral(db, { channel_id: wa, thread_key: '8801711000001', referral: { source: 'AD', ad_id: '120208', title: 'Eid collection', click_id: 'ARAk' }, at: ago(3600) })
      await saveReferral(db, { channel_id: wa, thread_key: '8801711000001', referral: { source: 'OTHER', source_url: 'https://fb.me/3abc' }, at: ago(60) })
      expect((await conversation(db, r.conversation_id)).ad_referral).toMatchObject({ ad_id: '120208', click_id: 'ARAk' })
      await saveReferral(db, { channel_id: wa, thread_key: '8801711000001', referral: { source: 'AD', ad_id: '120300', title: 'Winter sale' }, at: ago(30) })
      expect((await conversation(db, r.conversation_id)).ad_referral).toMatchObject({ ad_id: '120300' })
      // An older referral never replaces a newer one.
      await saveReferral(db, { channel_id: wa, thread_key: '8801711000001', referral: { source: 'AD', ad_id: '1', title: 'Old' }, at: ago(7200) })
      expect((await conversation(db, r.conversation_id)).ad_referral).toMatchObject({ ad_id: '120300' })
    })
  })

  it('only the inbox function saves referrals', async () => {
    await inTx(async (db) => {
      const fb = await channel(db, 'FACEBOOK', '7712004')
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.inbox_referral_save($1::jsonb)`, [JSON.stringify({ channel_id: fb, thread_key: 'x', referral: AD })], /permission denied|PERMISSION/i)
    })
  })
})

describe('ad context: an order from the chat is credited to the ad', () => {
  it('Messenger Ads with the ad, ad set and campaign; an older order or a tracked storefront source keeps its own', async () => {
    await inTx(async (db) => {
      const fb = await channel(db, 'FACEBOOK', '7712005')
      const owner = await createStaff(db, 'OWNER')
      const product = await createProduct(db, { price: 1250, stock: 20 })
      // The store's Meta ads, as the Ads sync keeps them.
      await asSystem(db)
      await db.query(`insert into public.meta_campaigns (id, name) values ('7001', 'Eid sales')`)
      await db.query(`insert into public.meta_adsets (id, campaign_id, name) values ('8001', '7001', 'Dhaka women 20-35')`)
      await db.query(`insert into public.meta_ads (id, adset_id, campaign_id, name, title, body) values ('6123', '8001', '7001', 'Moon ring video', 'Moon collection', 'Sterling silver')`)

      const old = await createOrder(db, { items: [{ variantId: product.variantIds[0], quantity: 1 }] })
      await asSystem(db)
      await db.query(`update public.orders set created_at = now() - interval '3 days' where id = $1`, [old.id])
      const r = await customerSays(db, fb, 'psid-order', 'price koto?')
      await saveReferral(db, { channel_id: fb, thread_key: 'psid-order', message_id: r.message_id, referral: AD })

      // An old order linked for reference keeps its own source.
      await asUser(db, owner)
      await db.query(`select public.inbox_update($1, $2::jsonb)`, [r.conversation_id, JSON.stringify({ linked_order_id: old.id })])
      await asSystem(db)
      expect(await value(db, `select count(*)::int from public.order_attributions where order_id = $1 and ad_id is not null`, [old.id])).toBe(0)

      // The order made from this chat is credited to the ad.
      const order = await createOrder(db, { phone: '01711000702', items: [{ variantId: product.variantIds[0], quantity: 1 }] })
      await asSystem(db)
      await db.query(`delete from public.order_attributions where order_id = $1`, [order.id])
      await asUser(db, owner)
      await db.query(`select public.inbox_update($1, $2::jsonb)`, [r.conversation_id, JSON.stringify({ linked_order_id: order.id })])
      await asSystem(db)
      const a = await one<Record<string, unknown>>(db, `select channel, source, is_paid, platform::text as platform, ad_id, ad, adset, campaign, campaign_id, adset_id, recorded_by
        from public.order_attributions where order_id = $1`, [order.id])
      expect(a).toEqual({ channel: 'paid_social', source: 'Messenger Ads', is_paid: true, platform: 'META', ad_id: '6123', ad: 'Moon ring video',
        adset: 'Dhaka women 20-35', campaign: 'Eid sales', campaign_id: '7001', adset_id: '8001', recorded_by: 'SYSTEM' })
      expect(await value(db, `select count(*)::int from public.order_status_history where order_id = $1 and event = 'SOURCE_SET'`, [order.id])).toBeGreaterThan(0)

      // A source the storefront tracked to a campaign stays.
      const tracked = await createOrder(db, { phone: '01711000703', items: [{ variantId: product.variantIds[0], quantity: 1 }] })
      await asSystem(db)
      await db.query(`insert into public.order_attributions (order_id, channel, source, recorded_by) values ($1, 'paid_search', 'Google Ads', 'STOREFRONT')
                      on conflict (order_id) do update set channel = 'paid_search', source = 'Google Ads', recorded_by = 'STOREFRONT'`, [tracked.id])
      await asUser(db, owner)
      await db.query(`select public.inbox_update($1, $2::jsonb)`, [r.conversation_id, JSON.stringify({ linked_order_id: tracked.id })])
      await asSystem(db)
      expect(await value(db, `select source from public.order_attributions where order_id = $1`, [tracked.id])).toBe('Google Ads')
    })
  })

  it('the assistant sees the ad with its words and the post\'s caption', async () => {
    await inTx(async (db) => {
      const fb = await channel(db, 'FACEBOOK', '7712006')
      const r = await customerSays(db, fb, 'psid-ctx', 'eta ache?')
      await saveReferral(db, { channel_id: fb, thread_key: 'psid-ctx', referral: AD })
      await asService(db)
      await db.query(`select public.inbox_post_save($1::jsonb)`, [JSON.stringify({ channel_id: fb, external_id: 'PAGE_777', caption: 'Moon ring, 925 silver. Free delivery!', image_url: 'https://scontent.xx.fbcdn.net/post.jpg' })])
      await asSystem(db)
      await db.query(`insert into public.meta_ads (id, name, title, body) values ('6123', 'Moon ring video', 'Moon collection', 'Sterling silver')`)
      const ctx = await value<{ ad: Record<string, string> }>(db, `select public._ai_context($1)`, [r.conversation_id])
      expect(ctx.ad).toMatchObject({ source: 'AD', ad_id: '6123', title: 'Moon collection', ad_name: 'Moon ring video', ad_text: 'Moon collection · Sterling silver',
        post_caption: 'Moon ring, 925 silver. Free delivery!', post_image_url: 'https://scontent.xx.fbcdn.net/post.jpg' })
      // A chat without a referral has none.
      const plain = await customerSays(db, fb, 'psid-plain', 'hi')
      await asSystem(db)
      expect((await value<{ ad: unknown }>(db, `select public._ai_context($1)`, [plain.conversation_id])).ad).toBeNull()
    })
  })
})

async function aiOn(db: Db, channels: string[]) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', $1::jsonb)
                  on conflict (key) do update set value = excluded.value`, [JSON.stringify({ enabled: true, model: 'gemini-2.5-flash' })])
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'AIza…test', null)`)
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner)
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: channels })])
  return owner
}

describe('coupons in the chat', () => {
  it('the price check uses the checkout\'s coupon rules; the order carries the code and counts it once', async () => {
    await inTx(async (db) => {
      const fb = await channel(db, 'FACEBOOK', '7712101')
      await aiOn(db, [fb])
      const { variantIds } = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 20 })
      await asSystem(db)
      await db.query(`insert into public.coupons (code, discount_type, discount_value, usage_limit) values ('EID10', 'PERCENTAGE', 10, 5)`)
      await db.query(`insert into public.coupons (code, discount_type, discount_value, ends_at, starts_at) values ('OLD50', 'FIXED', 50, now() - interval '1 day', now() - interval '9 days')`)
      await db.query(`insert into public.coupons (code, discount_type, discount_value, min_order_value) values ('BIG200', 'FIXED', 200, 5000)`)
      const items = JSON.stringify([{ variant_id: variantIds[0], quantity: 2 }])

      await asService(db)
      type Q = { subtotal: number; discount: number; total: number; coupon: { code: string; valid: boolean; message: string; reason: string; discount: number } | null }
      const plain = await value<Q>(db, `select public.ai_quote($1::jsonb, 'Dhaka')`, [items])
      expect(plain.coupon).toBeNull()
      const eid = await value<Q>(db, `select public.ai_quote($1::jsonb, 'Dhaka', null, '01711000701', ' eid10 ')`, [items])
      expect(eid.coupon).toMatchObject({ code: 'EID10', valid: true, discount: 250 })
      expect(Number(eid.discount)).toBe(250)
      expect(Number(eid.total)).toBe(Number(plain.total) - 250)
      const old = await value<Q>(db, `select public.ai_quote($1::jsonb, 'Dhaka', null, null, 'OLD50')`, [items])
      expect(old.coupon).toMatchObject({ valid: false, reason: 'EXPIRED', message: 'This coupon has expired' })
      expect(Number(old.total)).toBe(Number(plain.total))
      expect((await value<Q>(db, `select public.ai_quote($1::jsonb, 'Dhaka', null, null, 'BIG200')`, [items])).coupon).toMatchObject({ valid: false, reason: 'MIN_ORDER' })
      expect((await value<Q>(db, `select public.ai_quote($1::jsonb, 'Dhaka', null, null, 'NOPE')`, [items])).coupon).toMatchObject({ valid: false, reason: 'NOT_FOUND' })

      // The customer said yes to a summary with EID10: the order has it and the coupon is used once.
      const m = await customerSays(db, fb, 'psid-coupon', 'ji')
      const pendingId = '22222222-2222-4222-8222-222222222222'
      await asService(db)
      await db.query(`insert into public.ai_conversations (conversation_id, merchant_id, pending) values ($1, '00000000-0000-4000-8000-000000000001', $2::jsonb)
                      on conflict (conversation_id) do update set pending = excluded.pending`, [m.conversation_id, JSON.stringify({
        id: pendingId, kind: 'NEW_ORDER', items: [{ variant_id: variantIds[0], quantity: 2 }], coupon: 'EID10',
        customer: { name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka', district: 'Dhaka' },
        total: eid.total, summary: '…', created_at: new Date().toISOString() })])
      const placed = await value<{ order_id: string; total: number }>(db, `select public.ai_place_order($1, $2)`, [m.conversation_id, pendingId])
      expect(Number(placed.total)).toBe(Number(eid.total))
      await asSystem(db)
      expect(await one(db, `select coupon_code, discount_total::numeric as discount from public.orders where id = $1`, [placed.order_id])).toEqual({ coupon_code: 'EID10', discount: '250.00' })
      expect(await value(db, `select usage_count from public.coupons where code = 'EID10'`)).toBe(1)
      // A repeated yes does not use it again.
      await asService(db)
      await db.query(`select public.ai_place_order($1, $2)`, [m.conversation_id, pendingId])
      await asSystem(db)
      expect(await value(db, `select usage_count from public.coupons where code = 'EID10'`)).toBe(1)
    })
  })
})

describe('chat reports', () => {
  /** A message sent by the team (by), the assistant (AI) or an auto reply, at a given time. */
  async function sends(db: Db, conv: string, at: string, by: string | null, kind: 'AI' | 'AUTO_REPLY' | null = null) {
    await asService(db)
    const { message_id } = await value<{ message_id: string }>(db, `select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({
      conversation_id: conv, external_id: `out-${Math.random().toString(36).slice(2)}`, body: 'reply', ...(kind ? { auto_kind: kind } : {}) }), by])
    await asSystem(db)
    await db.query(`update public.inbox_messages set created_at = $2 where id = $1`, [message_id, at])
  }

  it('first replies, the assistant\'s share, orders and sales from chats, chats from ads; per channel and team member', async () => {
    await inTx(async (db) => {
      const fb = await channel(db, 'FACEBOOK', '7712201')
      const wa = await channel(db, 'WHATSAPP', '7712202')
      const owner = await createStaff(db, 'OWNER')
      const product = await createProduct(db, { price: 1000, stock: 50 })
      const from = new Date(Date.now() - 6 * 3600_000).toISOString()
      const to = new Date(Date.now() + 60_000).toISOString()

      // Chat 1 (Messenger, from an ad): the team answers in 10 minutes; an order is made from it.
      const c1 = await customerSays(db, fb, 'psid-r1', 'price?', ago(5 * 3600))
      await saveReferral(db, { channel_id: fb, thread_key: 'psid-r1', referral: { source: 'AD', ad_id: '9001', title: 'Moon ad' }, at: ago(5 * 3600) })
      await sends(db, c1.conversation_id, ago(5 * 3600 - 600), owner)
      const order = await createOrder(db, { phone: '01711000801', items: [{ variantId: product.variantIds[0], quantity: 2 }] })
      await asUser(db, owner)
      await db.query(`select public.inbox_update($1, $2::jsonb)`, [c1.conversation_id, JSON.stringify({ linked_order_id: order.id, status: 'DONE' })])
      // Chat 2 (WhatsApp): the assistant answers in 1 minute (an auto reply before it does not count).
      const c2 = await customerSays(db, wa, '8801711000802', 'ache?', ago(3 * 3600))
      await sends(db, c2.conversation_id, ago(3 * 3600 - 5), null, 'AUTO_REPLY')
      await sends(db, c2.conversation_id, ago(3 * 3600 - 60), null, 'AI')
      // Chat 3 (Messenger): nobody has answered yet.
      await customerSays(db, fb, 'psid-r3', 'hello?', ago(1800))
      // Before the period (in the one before it, for the change): not counted now.
      await customerSays(db, fb, 'psid-old', 'old', ago(8 * 3600))

      await asUser(db, owner)
      type Totals = Record<string, number | null>
      const r = await value<{ totals: Totals; previous: Totals; waiting_now: number; channels: Array<Record<string, unknown>>; team: Array<Record<string, unknown>>;
        ads: Array<Record<string, unknown>>; days: Array<{ chats: number; orders: number }> }>(db, `select public.inbox_report($1, $2)`, [from, to])
      expect(r.totals).toMatchObject({ chats: 3, replied: 2, within_15m: 2, within_1h: 2, closed: 1, ai_answered: 1, ai_first: 1, orders: 1, from_ads: 1, ad_orders: 1 })
      expect(Number(r.totals.sales)).toBe(Number((await value<string>(db, `select total_amount from public.orders where id = $1`, [order.id]))))
      expect(r.totals.first_reply_median_s).toBe(330) // 60 s and 600 s
      expect(r.previous.chats).toBe(1)
      expect(r.waiting_now).toBeGreaterThanOrEqual(1)
      const byPlatform = Object.fromEntries(r.channels.map((c) => [c.platform, c]))
      expect(byPlatform.FACEBOOK).toMatchObject({ chats: 2, replied: 1, orders: 1 })
      expect(byPlatform.WHATSAPP).toMatchObject({ chats: 1, replied: 1, ai_first: 1, orders: 0 })
      expect(r.team).toEqual([expect.objectContaining({ user_id: owner, replies: 1, chats: 1, first_replies: 1, first_reply_median_s: 600 })])
      expect(r.ads).toEqual([expect.objectContaining({ ad_id: '9001', title: 'Moon ad', chats: 1, orders: 1 })])
      expect(r.days.reduce((n, d) => n + Number(d.chats), 0)).toBeGreaterThanOrEqual(3)

      // One channel only.
      const waOnly = await value<{ totals: Totals; channels: unknown[] }>(db, `select public.inbox_report($1, $2, $3)`, [from, to, wa])
      expect(waOnly.totals).toMatchObject({ chats: 1, orders: 0 })
      expect(waOnly.channels).toHaveLength(1)

      // Only managers (inbox.manage) see it; a period is required.
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.inbox_report($1, $2)`, [from, to], /permission|PERMISSION/)
      await asUser(db, owner)
      await expectError(db, `select public.inbox_report($1, $2)`, [to, from], /choose a period/)
    })
  })
})

describe('knowledge files', () => {
  it('managers add, edit, switch off and remove documents; staff can read them; limits hold; the assistant sees the ones on', async () => {
    await inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const moderator = await createStaff(db, 'MODERATOR')
      type List = { docs: Array<{ id: string; title: string; enabled: boolean; chars: number; preview: string }>; chars: number; can_manage: boolean; saved_id?: string }
      await asUser(db, owner)
      const policy = 'Returns\nWithin 3 days of delivery, unused.\u0007\n\nRefunds\nTo bKash in 2 working days.'
      const saved = await value<List>(db, `select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ title: '  Return   policy ', body: policy, file_name: 'policy.docx', mime: 'application/msword' })])
      expect(saved.docs).toHaveLength(1)
      expect(saved.docs[0]).toMatchObject({ title: 'Return policy', enabled: true })
      const id = saved.saved_id!
      const doc = await value<{ body: string; file_name: string }>(db, `select public.ai_knowledge_get($1)`, [id])
      expect(doc.body).not.toContain('\u0007')
      expect(doc.file_name).toBe('policy.docx')

      // Edit and switch off; a second document.
      await db.query(`select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ id, title: 'Return policy', body: `${policy}\n\nExchange\nOne free exchange.`, enabled: false })])
      await db.query(`select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ title: 'Care guide', body: 'Keep silver away from perfume and water.' })])
      // Too short, too long, and over the store's total.
      await expectError(db, `select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ title: 'x', body: 'short' })], /at least 20 characters/)
      await expectError(db, `select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ title: 'x', body: 'a'.repeat(100_001) })], /at most 100,000/)
      await expectError(db, `select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ title: '', body: 'a'.repeat(50) })], /give the document a name/)
      await db.query(`select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ title: 'Big 1', body: 'a'.repeat(100_000) })])
      await expectError(db, `select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ title: 'Big 2', body: 'b'.repeat(100_000) })], /200,000 characters/)

      // Staff with the inbox read the list; only managers change it.
      await asUser(db, moderator)
      const seen = await value<List>(db, `select public.ai_knowledge_list()`)
      expect(seen.docs.map((d) => d.title).sort()).toEqual(['Big 1', 'Care guide', 'Return policy'])
      expect(seen.can_manage).toBe(false)
      await expectError(db, `select public.ai_knowledge_save($1::jsonb)`, [JSON.stringify({ title: 'Mine', body: 'a'.repeat(40) })], /permission|PERMISSION/)
      await expectError(db, `select public.ai_knowledge_delete($1)`, [id], /permission|PERMISSION/)

      // The assistant reads only the documents that are on.
      const fb = await channel(db, 'FACEBOOK', '7712301')
      const c = await customerSays(db, fb, 'psid-kb', 'return policy?')
      await asSystem(db)
      const ctx = await value<{ documents: Array<{ title: string }> }>(db, `select public._ai_context($1)`, [c.conversation_id])
      expect(ctx.documents.map((d) => d.title).sort()).toEqual(['Big 1', 'Care guide'])
      await asService(db)
      expect((await value<Array<{ title: string }>>(db, `select public.ai_knowledge_docs()`)).map((d) => d.title).sort()).toEqual(['Big 1', 'Care guide'])

      await asUser(db, owner)
      const after = await value<List>(db, `select public.ai_knowledge_delete($1)`, [id])
      expect(after.docs.map((d) => d.title)).not.toContain('Return policy')
    })
  })
})

describe('website chat', () => {
  const T1 = `w_${'a'.repeat(40)}`
  const T2 = `w_${'b'.repeat(40)}`
  const visitorSays = async (db: Db, thread: string, text: string, extra: Record<string, unknown> = {}) => {
    await asService(db)
    return value<{ conversation_id: string; message_id: string }>(db, `select public.webchat_ingest($1::jsonb)`, [JSON.stringify({ thread_key: thread, text, ...extra })])
  }
  const thread = async (db: Db, key: string, after: string | null = null) => {
    await asService(db)
    return value<{ chat: { title: string; greeting: string } | null; messages: Array<{ id: string; from: string; text: string }> }>(db,
      `select public.webchat_thread($1, $2)`, [key, after])
  }

  it('on: a Website channel, the bubble in the store settings, visitors\' chats in the inbox, each visitor sees only their own', async () => {
    await inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      // Off by default: nothing on the storefront, messages refused.
      await asSystem(db)
      expect((await value<{ webchat: unknown }>(db, `select public.storefront_config()`)).webchat).toBeNull()
      await asService(db)
      await expectError(db, `select public.webchat_ingest($1::jsonb)`, [JSON.stringify({ thread_key: T1, text: 'hi' })], /WEBCHAT_OFF/)

      await asUser(db, owner)
      const on = await value<{ enabled: boolean; channel_id: string; greeting: string }>(db, `select public.webchat_settings_save($1::jsonb)`,
        [JSON.stringify({ enabled: true, title: 'Moon Jewellery', greeting: 'Hi! Ask us anything.' })])
      expect(on).toMatchObject({ enabled: true, greeting: 'Hi! Ask us anything.' })
      await asSystem(db)
      expect(await one(db, `select platform, status, receive_comments from public.inbox_channels where id = $1`, [on.channel_id])).toEqual({ platform: 'WEB', status: 'OK', receive_comments: false })
      expect((await value<{ webchat: unknown }>(db, `select public.storefront_config()`)).webchat).toEqual({ title: 'Moon Jewellery', greeting: 'Hi! Ask us anything.' })

      // A visitor writes: a conversation in the inbox, named "Website visitor" until they give a name.
      const r = await visitorSays(db, T1, 'Moon ring ache?')
      await asSystem(db)
      expect(await one(db, `select customer_name, kind, unread_count from public.inbox_conversations where id = $1`, [r.conversation_id]))
        .toEqual({ customer_name: 'Website visitor', kind: 'MESSAGE', unread_count: 1 })
      // The team answers from the inbox; the assistant answers too.
      await asService(db)
      await db.query(`select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({ conversation_id: r.conversation_id, external_id: 'web-out-1', body: 'Ji ache, ৳1,250' }), owner])
      await db.query(`select public.inbox_record_outgoing($1::jsonb, null)`, [JSON.stringify({ conversation_id: r.conversation_id, external_id: 'web-out-2', body: 'Order korte chan?', auto_kind: 'AI' })])
      const t1 = await thread(db, T1)
      expect(t1.chat).toEqual({ title: 'Moon Jewellery', greeting: 'Hi! Ask us anything.' })
      expect(t1.messages.map((m) => [m.from, m.text])).toEqual([['visitor', 'Moon ring ache?'], ['team', 'Ji ache, ৳1,250'], ['assistant', 'Order korte chan?']])
      // Only newer messages after a time; another visitor sees nothing of it.
      // From a time on (the same moment included; the bubble drops what it has by id).
      const later = (await thread(db, T1, (t1.messages[2] as unknown as { at: string }).at)).messages.map((m) => m.text)
      expect(later).toContain('Order korte chan?')
      expect((await thread(db, T1, new Date(Date.now() + 3600_000).toISOString())).messages).toEqual([])
      expect((await thread(db, T2)).messages).toEqual([])

      // A phone number given in the chat fills the customer's number.
      await visitorSays(db, T2, 'amar number 01711000999', { name: 'Rafi', phone: '01711000999' })
      await asSystem(db)
      expect(await one(db, `select customer_name, customer_phone from public.inbox_conversations where thread_key = $1`, [T2])).toEqual({ customer_name: 'Rafi', customer_phone: '01711000999' })

      // The assistant takes an order in the website chat: its source is the website chat (not Messenger).
      await aiOn(db, [on.channel_id])
      const { variantIds } = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 5 })
      await asSystem(db)
      const webConv = await value<string>(db, `select id from public.inbox_conversations where thread_key = $1`, [T2])
      const webPending = '33333333-3333-4333-8333-333333333333'
      await asService(db)
      await db.query(`insert into public.ai_conversations (conversation_id, merchant_id, pending) values ($1, '00000000-0000-4000-8000-000000000001', $2::jsonb)
                      on conflict (conversation_id) do update set pending = excluded.pending`, [webConv, JSON.stringify({
        id: webPending, kind: 'NEW_ORDER', items: [{ variant_id: variantIds[0], quantity: 1 }],
        customer: { name: 'Rafi', phone: '01711000999', address: 'House 3, Road 4, Dhanmondi, Dhaka', district: 'Dhaka' }, total: 1330, summary: '…',
        created_at: new Date().toISOString() })])
      const webOrder = await value<{ order_id: string }>(db, `select public.ai_place_order($1, $2)`, [webConv, webPending])
      await asSystem(db)
      expect(await one(db, `select channel, source, recorded_by from public.order_attributions where order_id = $1`, [webOrder.order_id]))
        .toEqual({ channel: 'messaging', source: 'Website chat', recorded_by: 'SYSTEM' })

      // Too many messages in 10 minutes; a bad thread key; an empty message.
      for (let i = 0; i < 19; i++) await visitorSays(db, T1, `msg ${i}`) // 20 in 10 minutes with the first
      await asService(db)
      await expectError(db, `select public.webchat_ingest($1::jsonb)`, [JSON.stringify({ thread_key: T1, text: 'one more' })], /RATE_LIMITED/)
      await expectError(db, `select public.webchat_ingest($1::jsonb)`, [JSON.stringify({ thread_key: 'abc', text: 'hi' })], /start the chat again/)
      await expectError(db, `select public.webchat_ingest($1::jsonb)`, [JSON.stringify({ thread_key: T2, text: '   ' })], /write a message/)

      // Only the inbox function reads and writes visitors' chats; only managers change the settings.
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.webchat_thread($1)`, [T1], /permission denied|PERMISSION/i)
      await expectError(db, `select public.webchat_settings_save($1::jsonb)`, [JSON.stringify({ enabled: false })], /permission|PERMISSION/)
      expect((await value<{ enabled: boolean }>(db, `select public.webchat_settings_view()`)).enabled).toBe(true)

      // Off again: the channel is disconnected and new messages are refused; the chats stay.
      await asUser(db, owner)
      await db.query(`select public.webchat_settings_save($1::jsonb)`, [JSON.stringify({ enabled: false })])
      await asSystem(db)
      expect(await value(db, `select status from public.inbox_channels where id = $1`, [on.channel_id])).toBe('DISCONNECTED')
      expect((await value<{ webchat: unknown }>(db, `select public.storefront_config()`)).webchat).toBeNull()
      await asService(db)
      await expectError(db, `select public.webchat_ingest($1::jsonb)`, [JSON.stringify({ thread_key: T1, text: 'hi' })], /WEBCHAT_OFF/)
      expect(await value(db, `select count(*)::int from public.inbox_conversations where channel_id = $1`, [on.channel_id])).toBe(2)
    })
  })

  it('the assistant can answer website chats like any channel', async () => {
    await inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const on = await value<{ channel_id: string }>(db, `select public.webchat_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true })])
      await aiOn(db, [on.channel_id])
      const r = await visitorSays(db, T1, 'price koto?')
      await asService(db)
      expect(await value<{ handle: boolean }>(db, `select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])).toMatchObject({ handle: true })
    })
  })
})

describe('automations', () => {
  type Sends = { sends: Array<{ run_id: string; conversation_id: string; text: string; flow_name: string }> }
  type View = { flows: Array<{ id: string; name: string; trigger: Record<string, unknown>; steps: unknown[]; runs_7d: number }>; runs: Array<{ status: string; flow_name: string; log: Array<{ note: string }> }>; saved_id?: string }
  const onMessage = async (db: Db, r: { conversation_id: string; message_id: string }) => {
    await asService(db)
    return value<Sends>(db, `select public.inbox_flows_on_message($1, $2)`, [r.conversation_id, r.message_id])
  }
  const tick = async (db: Db) => {
    await asService(db)
    return value<Sends & { started: number }>(db, `select public.inbox_flows_tick()`)
  }
  const save = async (db: Db, owner: string, p: Record<string, unknown>) => {
    await asUser(db, owner)
    return value<View>(db, `select public.inbox_flow_save($1::jsonb)`, [JSON.stringify(p)])
  }
  const conv = async (db: Db, id: string) => {
    await asSystem(db)
    return one<{ labels: string[]; status: string; assigned_to: string | null }>(db, `select labels, status, assigned_to from public.inbox_conversations where id = $1`, [id])
  }

  it('checks what is saved; only managers change automations', async () => {
    await inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, owner)
      const bad = async (p: Record<string, unknown>, pattern: RegExp) => expectError(db, `select public.inbox_flow_save($1::jsonb)`, [JSON.stringify({ name: 'x', ...p })], pattern)
      await bad({ trigger: { type: 'SOMETHING' }, steps: [{ type: 'SEND', text: 'hi' }] }, /choose when/)
      await bad({ trigger: { type: 'KEYWORD', keywords: [] }, steps: [{ type: 'SEND', text: 'hi' }] }, /1 to 20 words/)
      await bad({ trigger: { type: 'NO_REPLY', minutes: 2 }, steps: [{ type: 'SEND', text: 'hi' }] }, /5 minutes to 7 days/)
      await bad({ trigger: { type: 'NEW_CHAT' }, steps: [] }, /1 to 20 steps/)
      await bad({ trigger: { type: 'NEW_CHAT' }, steps: [{ type: 'SEND', text: '' }] }, /needs a message/)
      await bad({ trigger: { type: 'NEW_CHAT' }, steps: [{ type: 'ASSIGN', users: ['00000000-0000-4000-8000-00000000dead'] }] }, /choose who/)
      await bad({ trigger: { type: 'NEW_CHAT' }, conditions: { hours: { from: '25:00', to: '09:00' } }, steps: [{ type: 'SEND', text: 'hi' }] }, /HH:MM/)
      await bad({ trigger: { type: 'NEW_CHAT' }, steps: [{ type: 'EXPLODE' }] }, /unknown step/)
      const v = await save(db, owner, { name: '  Welcome  ', trigger: { type: 'KEYWORD', keywords: [' Price ', 'price', 'DAM KOTO'] }, conditions: { platforms: ['facebook', 'nope'] },
        steps: [{ type: 'SEND', text: ' Hi {name} ' }, { type: 'WAIT', minutes: 30 }] })
      expect(v.flows[0]).toMatchObject({ name: 'Welcome', trigger: { type: 'KEYWORD', keywords: ['dam koto', 'price'] } })
      expect(v.flows[0].steps).toEqual([{ type: 'SEND', text: 'Hi {name}' }, { type: 'WAIT', minutes: 30, stop_on_reply: true }])
      await asUser(db, moderator)
      expect((await value<View>(db, `select public.inbox_flows_list()`)).flows).toHaveLength(1)
      await expectError(db, `select public.inbox_flow_save($1::jsonb)`, [JSON.stringify({ name: 'm', trigger: { type: 'NEW_CHAT' }, steps: [{ type: 'SEND', text: 'x' }] })], /permission|PERMISSION/)
      await expectError(db, `select public.inbox_flow_delete($1)`, [v.saved_id], /permission|PERMISSION/)
    })
  })

  it('a new chat gets the welcome once; words hand the chat to the team with a label; an ad chat gets labelled and assigned', async () => {
    await inTx(async (db) => {
      const fb = await channel(db, 'FACEBOOK', '7712401')
      const owner = await createStaff(db, 'OWNER')
      const agent = await createStaff(db, 'MODERATOR')
      await save(db, owner, { name: 'Welcome', trigger: { type: 'NEW_CHAT' }, steps: [{ type: 'SEND', text: 'Hi {name}! How can we help?' }] })
      await save(db, owner, { name: 'Wants a person', trigger: { type: 'KEYWORD', keywords: ['manager'] },
        steps: [{ type: 'HAND_OVER' }, { type: 'LABEL', label: 'Wants a person' }, { type: 'STATUS', status: 'FOLLOW_UP' }] })
      await save(db, owner, { name: 'Ad leads', trigger: { type: 'FROM_AD' }, steps: [{ type: 'LABEL', label: 'Ad lead' }, { type: 'ASSIGN', users: [agent] }] })

      const first = await customerSays(db, fb, 'psid-f1', 'hello')
      const s1 = await onMessage(db, first)
      expect(s1.sends.map((x) => [x.flow_name, x.text])).toEqual([['Welcome', 'Hi Nadia! How can we help?']])
      // The second message is not a new chat.
      expect((await onMessage(db, await customerSays(db, fb, 'psid-f1', 'price?', ago(30)))).sends).toEqual([])

      const ask = await customerSays(db, fb, 'psid-f1', 'I want to talk to the MANAGER now', ago(20))
      expect((await onMessage(db, ask)).sends).toEqual([])
      expect(await conv(db, first.conversation_id)).toMatchObject({ labels: ['Wants a person'], status: 'FOLLOW_UP' })
      await asSystem(db)
      expect(await value(db, `select mode from public.ai_conversations where conversation_id = $1`, [first.conversation_id])).toBe('HUMAN')
      // The same words again within 10 minutes do not start it twice.
      await onMessage(db, await customerSays(db, fb, 'psid-f1', 'manager please', ago(10)))
      await asSystem(db)
      expect(await value(db, `select count(*)::int from public.inbox_flow_runs r join public.inbox_flows f on f.id = r.flow_id where f.name = 'Wants a person'`)).toBe(1)

      // A chat from an ad.
      const ad = await customerSays(db, fb, 'psid-ad', 'details?')
      await saveReferral(db, { channel_id: fb, thread_key: 'psid-ad', message_id: ad.message_id, referral: { source: 'AD', ad_id: '555', title: 'Eid' } })
      const s3 = await onMessage(db, ad)
      expect(s3.sends.map((x) => x.flow_name)).toEqual(['Welcome'])
      expect(await conv(db, ad.conversation_id)).toMatchObject({ labels: expect.arrayContaining(['From ad', 'Ad lead']), assigned_to: agent })
    })
  })

  it('waits, then sends unless the customer wrote; no reply for a while starts once per wait; the minute job knows', async () => {
    await inTx(async (db) => {
      const wa = await channel(db, 'WHATSAPP', '7712402')
      const owner = await createStaff(db, 'OWNER')
      await save(db, owner, { name: 'Nudge', trigger: { type: 'KEYWORD', keywords: ['price'] },
        steps: [{ type: 'SEND', text: 'Price list coming' }, { type: 'WAIT', minutes: 60 }, { type: 'SEND', text: 'Still interested?' }, { type: 'LABEL', label: 'Nudged' }] })
      const a = await customerSays(db, wa, '8801711000501', 'price?', ago(5))
      expect((await onMessage(db, a)).sends.map((x) => x.text)).toEqual(['Price list coming'])
      // Not yet: still waiting.
      expect((await tick(db)).sends).toEqual([])
      // An hour later (moved back in time here): the next steps run.
      await asSystem(db)
      const overdue = `update public.inbox_flow_runs r set resume_at = now() - interval '1 minute',
        wait_from = (select max(m.created_at) from public.inbox_messages m where m.conversation_id = r.conversation_id)`
      await db.query(overdue)
      await asSystem(db, null)
      expect(await value(db, `select public.inbox_automation_due()`)).toBe(true)
      expect((await tick(db)).sends.map((x) => x.text)).toEqual(['Still interested?'])
      expect(await conv(db, a.conversation_id)).toMatchObject({ labels: ['Nudged'] })

      // Another chat: the customer writes during the wait, so the run stops.
      const b = await customerSays(db, wa, '8801711000502', 'price koto', ago(4))
      await onMessage(db, b)
      await asSystem(db)
      await db.query(`${overdue} where r.conversation_id = $1`, [b.conversation_id])
      await customerSays(db, wa, '8801711000502', 'hello?', new Date(Date.now() + 2000).toISOString())
      expect((await tick(db)).sends).toEqual([])
      await asSystem(db)
      expect(await value(db, `select status from public.inbox_flow_runs where conversation_id = $1`, [b.conversation_id])).toBe('STOPPED')

      // No reply for 30 minutes: once per wait.
      await save(db, owner, { name: 'Sorry for the wait', trigger: { type: 'NO_REPLY', minutes: 30 }, steps: [{ type: 'SEND', text: 'Sorry for the wait!' }, { type: 'STATUS', status: 'FOLLOW_UP' }] })
      const c = await customerSays(db, wa, '8801711000503', 'anyone there?', ago(45 * 60))
      await asSystem(db, null)
      expect(await value(db, `select public.inbox_automation_due()`)).toBe(true)
      const t = await tick(db)
      expect(t.sends.filter((x) => x.conversation_id === c.conversation_id).map((x) => x.text)).toEqual(['Sorry for the wait!'])
      expect((await tick(db)).sends.filter((x) => x.conversation_id === c.conversation_id)).toEqual([])
      expect(await conv(db, c.conversation_id)).toMatchObject({ status: 'FOLLOW_UP' })
    })
  })

  it('conditions: the channel and the hours; while the assistant answers, a flow labels but sends nothing', async () => {
    await inTx(async (db) => {
      const fb = await channel(db, 'FACEBOOK', '7712403')
      const ig = await channel(db, 'INSTAGRAM', '7712404')
      const owner = await createStaff(db, 'OWNER')
      const nowDhaka = new Date(Date.now() + 6 * 3600_000)
      const hh = (d: Date) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
      const from = hh(new Date(nowDhaka.getTime() - 3600_000))
      const to = hh(new Date(nowDhaka.getTime() + 3600_000))
      const later = hh(new Date(nowDhaka.getTime() + 2 * 3600_000))
      const later2 = hh(new Date(nowDhaka.getTime() + 3 * 3600_000))
      await save(db, owner, { name: 'Now, Instagram only', trigger: { type: 'NEW_CHAT' }, conditions: { platforms: ['INSTAGRAM'], hours: { from, to } }, steps: [{ type: 'LABEL', label: 'Now' }] })
      await save(db, owner, { name: 'Later only', trigger: { type: 'NEW_CHAT' }, conditions: { hours: { from: later, to: later2 } }, steps: [{ type: 'LABEL', label: 'Later' }] })
      const onFb = await customerSays(db, fb, 'psid-c1', 'hi')
      await onMessage(db, onFb)
      expect((await conv(db, onFb.conversation_id)).labels).toEqual([])
      const onIg = await customerSays(db, ig, 'igsid-c1', 'hi')
      await onMessage(db, onIg)
      expect((await conv(db, onIg.conversation_id)).labels).toEqual(['Now'])

      // The assistant is on for Messenger: the welcome's message stands aside, its label still goes on.
      await aiOn(db, [fb])
      await save(db, owner, { name: 'Welcome', trigger: { type: 'NEW_CHAT' }, steps: [{ type: 'SEND', text: 'Hi!' }, { type: 'LABEL', label: 'Welcomed' }] })
      const withAi = await customerSays(db, fb, 'psid-c2', 'hi')
      expect((await onMessage(db, withAi)).sends).toEqual([])
      expect((await conv(db, withAi.conversation_id)).labels).toContain('Welcomed')
      await asUser(db, owner)
      const runs = (await value<View>(db, `select public.inbox_flows_list()`)).runs
      expect(runs.find((r) => r.flow_name === 'Welcome')?.log.map((l) => l.note).join(' ')).toContain('the AI assistant answers this chat')
    })
  })
})
