import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, MERCHANT_1, one, value } from '../support/db'
import { createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 14 (AI Messaging pages): leads, the dashboard's figures, ads with the chats, leads and orders they started,
// Meta conversations and the orders made in chats. Every figure is counted from the store's own records.

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const FROM = new Date(Date.now() - 7 * 86400_000).toISOString()
const TO = new Date(Date.now() + 60_000).toISOString()

async function channel(db: Db, externalId: string, platform = 'FACEBOOK'): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`, [JSON.stringify({ platform, external_id: externalId, name: `${platform} page` })])).id
}
async function says(db: Db, ch: string, thread: string, body: string, minutesAgo = 10, referral?: Record<string, unknown>): Promise<string> {
  await asService(db)
  const r = await value<{ conversation_id: string; message_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: `Customer ${thread}` },
    message: { external_id: `m-${thread}-${Math.random().toString(36).slice(2)}`, body, created_at: ago(minutesAgo) },
  })])
  // Meta's referral, as the webhook saves it: the ad the chat was opened from.
  if (referral) await db.query(`select public.inbox_referral_save($1::jsonb)`, [JSON.stringify({ channel_id: ch, thread_key: thread, message_id: r.message_id, referral })])
  return r.conversation_id
}
async function replies(db: Db, conv: string, body: string, by: { ai?: boolean; staff?: string }, minutesAgo = 5) {
  await asService(db)
  await db.query(`select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({ conversation_id: conv, body, external_id: `o-${Math.random().toString(36).slice(2)}`, ...(by.ai ? { auto_kind: 'AI' } : {}) }), by.staff ?? null])
  await asSystem(db)
  await db.query(`update public.inbox_messages set created_at = $2 where conversation_id = $1 and direction = 'OUT' and body = $3`, [conv, ago(minutesAgo), body])
}

describe('AI Messaging: leads, dashboard, ads, conversations, orders', () => {
  it('a chat becomes a lead with a mobile number, Won with an order; the team sets status, note and follow-up', () =>
    inTx(async (db) => {
      const fb = await channel(db, '900100')
      const owner = await createStaff(db, 'OWNER')
      const a = await says(db, fb, 'lead-a', 'Price koto?')
      const b = await says(db, fb, 'lead-b', 'Hello')
      await asSystem(db)
      expect(await one(db, `select lead_status, lead_at from public.inbox_conversations where id = $1`, [a])).toEqual({ lead_status: null, lead_at: null })
      await db.query(`update public.inbox_conversations set customer_phone = '01711000001' where id = $1`, [a])
      expect((await one<{ lead_status: string; lead_at: string | null }>(db, `select lead_status, lead_at from public.inbox_conversations where id = $1`, [a])).lead_status).toBe('NEW')
      // An order linked to the other chat: a lead at once, Won.
      const product = await createProduct(db, { name: 'Moon Ring', price: 1250, variants: [{ sku: 'MR-1', title: 'Silver', price: 1250, stock: 5 }] })
      await asUser(db, owner)
      const order = await createOrder(db, { items: [{ variantId: product.variantIds[0], quantity: 1 }] })
      await asSystem(db)
      await db.query(`update public.inbox_conversations set linked_order_id = $2 where id = $1`, [b, order.id])
      expect((await one<{ lead_status: string }>(db, `select lead_status from public.inbox_conversations where id = $1`, [b])).lead_status).toBe('WON')

      await asUser(db, owner)
      const list = await value<{ total: number; counts: Record<string, number>; rows: Array<{ conversation_id: string; status: string; phone: string | null; order: { id: string } | null }> }>(db, `select public.ai_leads('{}'::jsonb)`)
      expect(list.total).toBe(2)
      expect(list.counts).toEqual({ NEW: 1, WON: 1 })
      expect(list.rows.find((r) => r.conversation_id === b)?.order?.id).toBe(order.id)
      const follow = new Date(Date.now() - 60_000).toISOString()
      const upd = await value<{ status: string; note: string; follow_up_at: string }>(db, `select public.ai_lead_update($1, $2::jsonb)`,
        [a, JSON.stringify({ status: 'contacted', note: 'Wants size 7', follow_up_at: follow, follow_up_note: 'Call after 5pm' })])
      expect(upd).toMatchObject({ status: 'CONTACTED', note: 'Wants size 7' })
      const due = await value<{ follow_ups_due: number; rows: unknown[] }>(db, `select public.ai_leads($1::jsonb)`, [JSON.stringify({ follow_up_due: true })])
      expect(due.follow_ups_due).toBe(1)
      expect(due.rows.length).toBe(1)
      await expectError(db, `select public.ai_lead_update($1, $2::jsonb)`, [a, JSON.stringify({ status: 'MAYBE' })], /unknown lead status/)
    }))

  it('the dashboard counts messages, AI and team replies, leads, chat orders and what waits now', () =>
    inTx(async (db) => {
      const fb = await channel(db, '900200')
      const ig = await channel(db, '900201', 'INSTAGRAM')
      const owner = await createStaff(db, 'OWNER')
      const a = await says(db, fb, 'd-a', 'Delivery charge koto?', 30)
      await replies(db, a, 'Dhakar vitore ৳60.', { ai: true }, 29)
      const b = await says(db, ig, 'd-b', 'Ring ache?', 20)
      await replies(db, b, 'Ji apu, ache.', { staff: owner }, 18)
      await says(db, fb, 'd-c', 'Hello', 10)
      await asSystem(db)
      await db.query(`update public.inbox_conversations set customer_phone = '01711000002' where id = $1`, [b])

      await asUser(db, owner)
      const d = await value<{
        messages: { total: number; incoming: number; ai_replies: number; human_replies: number; ai_handled: number; human_handled: number; chats: number; busiest_day: { incoming: number } }
        leads: { total: number; by_platform: Record<string, number>; best_source: string }
        orders: { total: number; new_chats: number; converted: number }
        today: { unanswered: number; pending_leads: number }
        credits: { charging: boolean; unlimited: boolean }
        by_day: Array<{ incoming: number }>
        report: unknown
      }>(db, `select public.ai_dashboard($1, $2)`, [FROM, TO])
      expect(d.messages).toMatchObject({ total: 5, incoming: 3, ai_replies: 1, human_replies: 1, ai_handled: 1, human_handled: 1, chats: 3 })
      expect(d.messages.busiest_day.incoming).toBe(3)
      expect(d.leads).toMatchObject({ total: 1, by_platform: { INSTAGRAM: 1 }, best_source: 'INSTAGRAM' })
      expect(d.orders).toMatchObject({ total: 0, new_chats: 3, converted: 0 })
      expect(d.today.unanswered).toBe(1)
      expect(d.today.pending_leads).toBe(1)
      expect(d.credits).toMatchObject({ charging: false, unlimited: false })
      expect(d.by_day.reduce((n, x) => n + x.incoming, 0)).toBe(3)
      expect(d.report).toBeTruthy()
      await expectError(db, `select public.ai_dashboard($1, $2)`, [TO, FROM], /choose a period/)
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_dashboard($1, $2)`, [FROM, TO], /PERMISSION/)
    }))

  it('ads: the chats, leads and orders each ad started, its spend from Meta, and the chats with no ad kept apart', () =>
    inTx(async (db) => {
      const fb = await channel(db, '900300')
      const owner = await createStaff(db, 'OWNER')
      await asSystem(db)
      await db.query(`insert into public.meta_campaigns (id, name) values ('120200000000001', 'Eid rings')`)
      await db.query(`insert into public.meta_adsets (id, campaign_id, name) values ('120210000000001', '120200000000001', 'Dhaka women')`)
      await db.query(`insert into public.meta_ads (id, adset_id, campaign_id, name) values ('120220000000001', '120210000000001', '120200000000001', 'Ring video'), ('120220000000002', '120210000000001', '120200000000001', 'Bracelet photo')`)
      await db.query(`insert into public.meta_ad_insights (ad_id, date, platform, campaign_id, adset_id, spend, impressions, clicks)
        values ('120220000000001', (now() at time zone 'Asia/Dhaka')::date, 'facebook', '120200000000001', '120210000000001', 500, 9000, 120), ('120220000000002', (now() at time zone 'Asia/Dhaka')::date, 'facebook', '120200000000001', '120210000000001', 300, 4000, 40)`)
      const ref = (ad: string) => ({ source: 'AD', ad_id: ad, title: ad === '120220000000001' ? 'Ancient Ring' : 'Leaf Bracelet' })
      const a1 = await says(db, fb, 'ad-a1', 'Price koto?', 30, ref('120220000000001'))
      const a2 = await says(db, fb, 'ad-a2', 'Eta nibo', 25, ref('120220000000001'))
      await says(db, fb, 'ad-b1', 'Hi', 20, ref('120220000000002'))
      await says(db, fb, 'ad-none', 'Hello', 15)
      const product = await createProduct(db, { name: 'Ancient Ring', price: 1250, variants: [{ sku: 'AR-1', title: 'Silver', price: 1250, stock: 5 }] })
      await asUser(db, owner)
      const order = await createOrder(db, { items: [{ variantId: product.variantIds[0], quantity: 1 }] })
      await asSystem(db)
      await db.query(`update public.inbox_conversations set customer_phone = '01711000003' where id = $1`, [a1])
      await db.query(`update public.inbox_conversations set linked_order_id = $2 where id = $1`, [a2, order.id])
      const fromAd = await one<{ n: number }>(db, `select count(*)::int as n from public.inbox_conversations where merchant_id = $1 and ad_referral ->> 'source' = 'AD'`, [MERCHANT_1])
      expect(fromAd.n).toBe(3)

      await asUser(db, owner)
      const r = await value<{
        spend_synced: boolean
        totals: { chats: number; from_ads: number; unattributed: number; leads: number; orders: number; spend: number }
        ads: Array<{ ad_id: string; ad_name: string; campaign_name: string; chats: number; leads: number; orders: number; spend: number }>
        campaigns: Array<{ id: string; name: string }>
      }>(db, `select public.ai_meta_ads($1, $2)`, [FROM, TO])
      expect(r.spend_synced).toBe(true)
      expect(r.totals).toMatchObject({ chats: 4, from_ads: 3, unattributed: 1, leads: 2, orders: 1 })
      expect(Number(r.totals.spend)).toBe(800)
      expect(r.ads.map((x) => [x.ad_id, x.ad_name, x.chats, x.leads, x.orders, Number(x.spend)])).toEqual([['120220000000001', 'Ring video', 2, 2, 1, 500], ['120220000000002', 'Bracelet photo', 1, 0, 0, 300]])
      expect(r.ads[0].campaign_name).toBe('Eid rings')
      expect(r.campaigns).toEqual([{ id: '120200000000001', name: 'Eid rings' }])

      // Meta conversations: where each came from and who answered.
      await replies(db, a1, 'Ancient Ring ৳1,250.', { ai: true }, 28)
      await asUser(db, owner)
      const conv = await value<{ totals: { chats: number; from_ads: number; ai_only: number; unanswered: number; leads: number; orders: number }; count: number; rows: Array<{ conversation_id: string; source: string; handled: string; ad: { ad_id: string; campaign: string } | null }> }>(
        db, `select public.ai_meta_conversations($1::jsonb)`, [JSON.stringify({ from: FROM, to: TO })])
      expect(conv.totals).toMatchObject({ chats: 4, from_ads: 3, ai_only: 1, unanswered: 3, leads: 2, orders: 1 })
      expect(conv.rows.find((x) => x.conversation_id === a1)).toMatchObject({ source: 'AD', handled: 'AI', ad: { ad_id: '120220000000001', campaign: 'Eid rings' } })
      const onlyAds = await value<{ count: number }>(db, `select public.ai_meta_conversations($1::jsonb)`, [JSON.stringify({ from: FROM, to: TO, source: 'DIRECT' })])
      expect(onlyAds.count).toBe(1)

      // Orders made in chats.
      const orders = await value<{ totals: { orders: number; by_ai: number; by_team: number }; rows: Array<{ id: string; made_by: string; products: string; platform: string }> }>(db, `select public.ai_orders($1::jsonb)`, [JSON.stringify({ from: FROM, to: TO })])
      expect(orders.totals).toMatchObject({ orders: 1, by_ai: 0, by_team: 1 })
      expect(orders.rows[0]).toMatchObject({ id: order.id, made_by: 'TEAM', platform: 'FACEBOOK' })
      expect(orders.rows[0].products).toContain('Ancient Ring')
    }))
})
