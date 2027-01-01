// AI Management on the Cloudflare database, as in Postgres (supabase/tests/db/ai-inbox-queues.test.ts): the product
// search and a product with the connected store's stock and size names, the handoff message that leaves the customer
// waiting (Unreplied until a team member replies), tickets (opened, numbered, resolved, reopened), Resolve, the counts
// and lists, teaching (a suggestion a manager approves) and the questions it could not answer.
import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { callRpc } from './rpc/index.ts'
import type { Sql } from './sql.ts'
import { asService, asUser, createStaff, freshDatabase, MERCHANT_1, rolledBack } from './testing.ts'

let sql: Sql
beforeAll(() => { sql = freshDatabase() })

const HANDOFF = 'Someone from our team will get back to you as soon as possible.'
const svc = () => asService(sql)
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString()

function setup() {
  callRpc(sql, asService(sql, null), 'platform_secret_store', { p_key: 'ai.gemini', p_value: { api_key: 'test-key-not-real' }, p_hint: 'AIza…test', p_actor: null })
  sql.run(`INSERT INTO platform_settings (key, value) VALUES ('ai_assistant', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    [JSON.stringify({ enabled: true, model: 'gemini-2.5-flash', instagram_approved: false })])
  const channel = (callRpc(sql, svc(), 'inbox_channel_save', { p: { platform: 'FACEBOOK', external_id: `55${Math.floor(Math.random() * 1e8)}`, name: 'Sonar' }, p_actor: null }) as Array<{ id: string }> | { id: string })
  const fb = Array.isArray(channel) ? channel[0].id : channel.id
  const owner = createStaff(sql, 'OWNER')
  finishSetup(owner)
  callRpc(sql, asUser(sql, owner), 'ai_settings_save', { p: { enabled: true, channel_ids: [fb] } })
  return { fb, owner, agent: createStaff(sql, 'MODERATOR') }
}

/** The setup (7 Dec 2026), finished with the least it needs, so the assistant can be turned on. */
function finishSetup(owner: string) {
  if (!(sql.all('SELECT count(*) AS n FROM delivery_zones WHERE merchant_id = ? AND is_active', [MERCHANT_1])[0] as { n: number }).n) {
    sql.run(`INSERT INTO delivery_zones (id, merchant_id, name, districts, areas, charge, return_charge, estimated_days, is_default, is_active, sort_order)
             VALUES (?, ?, 'Everywhere', '[]', '[]', 120, 60, '2-4', 1, 1, 10)`, [randomUUID(), MERCHANT_1])
  }
  return callRpc(sql, asUser(sql, owner), 'ai_setup_save', { p: {
    knowledge: { sells: "Women's jewellery", payment_methods: ['COD', 'BKASH'], return_days: 3 }, finish: true } }) as Record<string, unknown>
}

type Ingested = { conversation_id: string; message_id: string }
const says = (fb: string, thread: string, body: string, at = ago(60)) => callRpc(sql, svc(), 'inbox_ingest', { p: {
  channel_id: fb, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Nadia' },
  message: { external_id: `m-${randomUUID().slice(0, 8)}`, body, created_at: at },
} }) as Ingested
const handle = (r: Ingested) => callRpc(sql, svc(), 'ai_on_message', { p_conversation: r.conversation_id, p_message: r.message_id }) as { handle: boolean; reason?: string }
const claim = (conv: string) => callRpc(sql, svc(), 'ai_claim', { p_conversation: conv, p_settle_ms: 0 }) as { lease?: string; skip?: string; context: { settings: { handoff_message: string } } }
const finish = (conv: string, lease: string, p: Record<string, unknown>) => callRpc(sql, svc(), 'ai_finish', { p_conversation: conv, p_lease: lease,
  p: { answered_until: new Date().toISOString(), status: 'REPLIED', customer_messages: 1, ...p } }) as { queue: string }
const sends = (conv: string, body: string, kind: 'AI' | 'AI_HANDOFF') => callRpc(sql, svc(), 'inbox_record_outgoing', { p: { conversation_id: conv, external_id: `ai-${randomUUID().slice(0, 8)}`, body, auto_kind: kind }, p_actor: null })
const teamSays = (conv: string, by: string, body: string) => callRpc(sql, svc(), 'inbox_record_outgoing', { p: { conversation_id: conv, external_id: `st-${randomUUID().slice(0, 8)}`, body }, p_actor: by }) as { message_id: string }
const state = (conv: string) => sql.all('SELECT queue, mode, ticket_id, handoff_sent_at, replies, resolved_by FROM ai_conversations WHERE conversation_id = ?', [conv])[0] as
  { queue: string; mode: string; ticket_id: string | null; handoff_sent_at: string | null; replies: number; resolved_by: string | null }
const awaiting = (conv: string) => sql.all('SELECT awaiting_since FROM inbox_conversations WHERE id = ?', [conv])[0].awaiting_since

describe('AI Management on the Cloudflare database', () => {
  it('searches products and reads the connected store\'s stock and size names', () => rolledBack(sql, () => {
    const { owner } = setup()
    const suffix = randomUUID().slice(0, 6)
    const product = callRpc(sql, svc(), 'admin_save_product', { p_payload: { name: 'Ancient Ring', slug: `ancient-ring-${suffix}`, status: 'ACTIVE', price: 1250, track_inventory: true,
      variants: [{ sku: `S7-${suffix}`, title: 'Silver / 7', size: '7', color: 'Silver', initial_stock: 6 }, { sku: `G7-${suffix}`, title: 'Gold / 7', size: '7', color: 'Gold', price: 1450, initial_stock: 3 }] } }) as { id: string }
    const hits = callRpc(sql, svc(), 'ai_catalog_search', { p_query: 'Ancient  ring,', p_limit: 8 }) as Array<{ product_id: string; in_stock: boolean; price_min: number; price_max: number }>
    expect(hits).toEqual([expect.objectContaining({ product_id: product.id, in_stock: true, price_min: 1250, price_max: 1450 })])
    expect(callRpc(sql, svc(), 'ai_catalog_search', { p_query: 'bracelet', p_limit: 8 })).toEqual([])

    const [s7, g7] = sql.all('SELECT id FROM product_variants WHERE product_id = ? ORDER BY position', [product.id]).map((r) => String(r.id))
    const store = randomUUID()
    sql.run(`INSERT INTO sales_channels (id, merchant_id, platform, name, shop_domain, status, settings) VALUES (?, ?, 'SHOPIFY', 'Sonar', 'sonar-w.myshopify.com', 'CONNECTED', '{"inventory_sync": false}')`, [store, MERCHANT_1])
    for (const [ev, variant, qty, size] of [['ev7s', s7, 2, '7'], ['ev7g', g7, 0, '7']] as const) {
      sql.run(`INSERT INTO sales_channel_variants (channel_id, merchant_id, external_variant_id, external_product_id, variant_id, shopify_available) VALUES (?, ?, ?, 'ep', ?, ?)`, [store, MERCHANT_1, ev, variant, qty])
      sql.run(`INSERT INTO channel_catalog_items (channel_id, merchant_id, external_variant_id, external_product_id, options, tracked) VALUES (?, ?, ?, 'ep', ?, 1)`, [store, MERCHANT_1, ev, JSON.stringify({ Size: size })])
    }
    const p = callRpc(sql, svc(), 'ai_product', { p_product_id: product.id }) as { source: string; variants: Array<{ title: string; options: Record<string, string>; in_stock: boolean; available: number }> }
    expect(p.source).toBe('shopify')
    expect(p.variants.find((v) => v.title === 'Silver / 7')).toMatchObject({ options: { Size: '7' }, in_stock: true, available: 2 })
    expect(p.variants.find((v) => v.title === 'Gold / 7')).toMatchObject({ in_stock: false, available: 0 })
    const view = callRpc(sql, asUser(sql, owner), 'ai_settings_view', {}) as { knowledge: { store: { platform: string; stock_from_store: boolean; linked_products: number } }; settings: { handoff_message: string } }
    expect(view.knowledge.store).toMatchObject({ platform: 'SHOPIFY', stock_from_store: true, linked_products: 1 })
    expect(view.settings.handoff_message).toBe(HANDOFF)
  }))

  it('handoff → Unreplied and still waiting; a team reply resolves it; tickets; Resolve; counts and lists', () => rolledBack(sql, () => {
    const { fb, owner, agent } = setup()
    const q = says(fb, 'psid-jp', 'Do you ship to Japan?')
    expect(handle(q).handle).toBe(true)
    const c = claim(q.conversation_id)
    expect(c.context.settings.handoff_message).toBe(HANDOFF)
    sends(q.conversation_id, HANDOFF, 'AI_HANDOFF')
    expect(finish(q.conversation_id, c.lease!, { queue: 'UNREPLIED', handoff: true, handover_reason: 'Not in the store data' }).queue).toBe('UNREPLIED')
    expect(state(q.conversation_id)).toMatchObject({ queue: 'UNREPLIED', mode: 'HUMAN', replies: 0 })
    expect(awaiting(q.conversation_id)).toBeTruthy()
    expect(handle(says(fb, 'psid-jp', 'hello?', new Date(Date.now() + 1000).toISOString())).reason).toBe('HUMAN')
    const taken = callRpc(sql, asUser(sql, agent), 'ai_take_over', { p_conversation: q.conversation_id }) as { queue: string; mode: string }
    expect(taken).toMatchObject({ queue: 'UNREPLIED', mode: 'HUMAN' })
    const reply = teamSays(q.conversation_id, agent, 'Yes, by DHL in 7 to 10 days.')
    expect(state(q.conversation_id)).toMatchObject({ queue: 'RESOLVED', resolved_by: agent })
    expect(awaiting(q.conversation_id)).toBeNull()
    const unanswered = callRpc(sql, asUser(sql, owner), 'ai_unanswered_list', { p_days: 14 }) as Array<{ conversation_id: string; question: { id: string; text: string }; reply: { id: string } | null }>
    expect(unanswered[0]).toMatchObject({ conversation_id: q.conversation_id, question: { text: 'Do you ship to Japan?' }, reply: { id: reply.message_id } })

    // Teaching: the moderator suggests, the owner approves it edited.
    const suggested = callRpc(sql, asUser(sql, agent), 'ai_example_save', { p: { source: 'CHAT', conversation_id: q.conversation_id, question_message_id: unanswered[0].question.id,
      answer_message_id: reply.message_id, customer_text: 'Do you ship to Japan?', reply_text: 'Yes, by DHL.' } }) as { id: string; status: string; enabled: boolean | number }
    expect(suggested.status).toBe('SUGGESTED')
    const approved = callRpc(sql, asUser(sql, owner), 'ai_example_approve', { p_id: suggested.id, p: { reply_text: 'Yes, by DHL in 7 to 10 days.' } }) as { status: string; reply_text: string }
    expect(approved).toMatchObject({ status: 'APPROVED', reply_text: 'Yes, by DHL in 7 to 10 days.' })

    // A reported problem: a ticket, numbered; more details join it; resolve, reopen.
    const d = says(fb, 'psid-dmg', 'My ring arrived damaged')
    handle(d)
    const t = callRpc(sql, svc(), 'ai_create_ticket', { p_conversation: d.conversation_id, p_kind: 'DAMAGED', p_summary: 'The ring arrived damaged', p_order_number: null }) as { id: string; number: number; new: boolean | number }
    expect(t.number).toBe(1001)
    const again = callRpc(sql, svc(), 'ai_create_ticket', { p_conversation: d.conversation_id, p_kind: 'DAMAGED', p_summary: 'The stone fell out', p_order_number: null }) as { id: string; number: number; summary: string }
    expect(again).toMatchObject({ id: t.id, number: 1001 })
    expect(again.summary).toContain('The stone fell out')
    expect(state(d.conversation_id)).toMatchObject({ queue: 'TICKET', ticket_id: t.id })
    const staffTicket = callRpc(sql, asUser(sql, agent), 'inbox_ticket_create', { p: { conversation_id: q.conversation_id, kind: 'DELIVERY', summary: 'Asked about a late parcel' } }) as { number: number; source: string }
    expect(staffTicket).toMatchObject({ number: 1002, source: 'STAFF' })
    const counts = callRpc(sql, asUser(sql, owner), 'ai_inbox_counts', {}) as Record<string, number | boolean>
    expect(counts).toMatchObject({ enabled: true, TICKET: 2, UNREPLIED: 0 })
    const list = callRpc(sql, asUser(sql, owner), 'ai_inbox_list', { p: { queue: 'TICKET' } }) as { total: number; items: Array<{ id: string; ai: { ticket: { number: number } } }> }
    expect(list.total).toBe(2)
    expect(list.items.find((i) => i.id === d.conversation_id)?.ai.ticket.number).toBe(1001)
    callRpc(sql, asUser(sql, agent), 'inbox_ticket_update', { p_id: t.id, p: { status: 'RESOLVED' } })
    expect(state(d.conversation_id).queue).toBe('RESOLVED')
    callRpc(sql, asUser(sql, agent), 'inbox_ticket_update', { p_id: t.id, p: { status: 'OPEN' } })
    // Tickets (SQL 70): on hold needs a reason; the list, the view with its history, and the AI's rules.
    expect(() => callRpc(sql, asUser(sql, agent), 'inbox_ticket_update', { p_id: t.id, p: { status: 'ON_HOLD' } })).toThrow(/say why/)
    callRpc(sql, asUser(sql, agent), 'inbox_ticket_update', { p_id: t.id, p: { status: 'ON_HOLD', hold_reason: 'Waiting for the courier' } })
    const tl = callRpc(sql, asUser(sql, owner), 'inbox_tickets_list', { p: { status: 'ON_HOLD' } }) as { total: number; rows: Array<{ id: string; hold_reason: string }>; counts: Record<string, number> }
    expect(tl.total).toBe(1)
    expect(tl.rows[0]).toMatchObject({ id: t.id, hold_reason: 'Waiting for the courier' })
    const tv = callRpc(sql, asUser(sql, owner), 'inbox_ticket_view', { p_id: t.id }) as { ticket: { status: string }; events: Array<{ kind: string }> }
    expect(tv.ticket.status).toBe('ON_HOLD')
    expect(tv.events.some((e) => e.kind === 'STATUS')).toBe(true)
    callRpc(sql, asUser(sql, agent), 'inbox_ticket_update', { p_id: t.id, p: { status: 'OPEN' } })
    expect(callRpc(sql, svc(), 'ai_ticket_rules', {})).toMatchObject({ collect: { photos: true, order_number: true, phone: true, wants: true } })
    expect(state(d.conversation_id).queue).toBe('TICKET')
    const resolved = callRpc(sql, asUser(sql, agent), 'ai_resolve', { p_conversation: d.conversation_id, p_ticket: true }) as { queue: string; mode: string; ticket: { status: string } }
    expect(resolved).toMatchObject({ queue: 'RESOLVED', mode: 'AI', ticket: { status: 'RESOLVED' } })
    // Let AI reply hands a waiting customer back to the assistant (Active).
    handle(says(fb, 'psid-dmg', 'thanks', new Date(Date.now() + 2000).toISOString()))
    expect(state(d.conversation_id).queue).toBe('ACTIVE')
  }))
})

describe('the AI setup on the Cloudflare database', () => {
  it('keeps the known answers, needs the setup before turning on, and gives the engine the answers and delivery areas', () => rolledBack(sql, () => {
    callRpc(sql, asService(sql, null), 'platform_secret_store', { p_key: 'ai.gemini', p_value: { api_key: 'test-key-not-real' }, p_hint: 'AIza…test', p_actor: null })
    sql.run(`INSERT INTO platform_settings (key, value) VALUES ('ai_assistant', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [JSON.stringify({ enabled: true, model: 'gemini-2.5-flash', instagram_approved: false })])
    const channel = callRpc(sql, svc(), 'inbox_channel_save', { p: { platform: 'FACEBOOK', external_id: `56${Math.floor(Math.random() * 1e8)}`, name: 'Sonar' }, p_actor: null }) as Array<{ id: string }> | { id: string }
    const fb = Array.isArray(channel) ? channel[0].id : channel.id
    const owner = createStaff(sql, 'OWNER')
    expect(() => callRpc(sql, asUser(sql, owner), 'ai_settings_save', { p: { enabled: true, channel_ids: [fb] } })).toThrow(/SETUP_NEEDED/)
    // Questions the setup no longer asks (ordering by a link, "price koto?") are not kept; orders stay in the chat.
    const saved = callRpc(sql, asUser(sql, owner), 'ai_setup_save', { p: { knowledge: { sells: '  Rings  ', junk: 'x', payment_methods: ['COD', ''], return_days: 400, order_mode: 'LINK', website_url: 'https://sonar.com', price_ask: ['NAME'], open_parcel: 'RIDER' }, step: 5 } }) as {
      knowledge: Record<string, unknown>; settings: { can_take_orders: boolean }; step: number; missing: string[] }
    expect(saved.knowledge).toEqual({ sells: 'Rings', payment_methods: ['COD'], return_days: 365, open_parcel: 'RIDER' })
    expect(saved.settings.can_take_orders).toBe(true)
    expect(saved.step).toBe(5)
    const done = finishSetup(owner) as { done_at: string | null; missing: string[] }
    expect(done.done_at).toBeTruthy()
    expect(done.missing).toEqual([])
    callRpc(sql, asUser(sql, owner), 'ai_settings_save', { p: { enabled: true, channel_ids: [fb] } })
    const r = says(fb, 'psid-setup', 'delivery charge koto?')
    expect(handle(r).handle).toBe(true)
    const c = callRpc(sql, svc(), 'ai_claim', { p_conversation: r.conversation_id, p_settle_ms: 0 }) as { context: { settings: { setup: Record<string, unknown> }; delivery: { zones: Array<{ name: string }> } } }
    expect(c.context.settings.setup).toMatchObject({ sells: "Women's jewellery", open_parcel: 'RIDER' })
    expect(c.context.settings.setup).not.toHaveProperty('order_mode')
    expect(c.context.delivery.zones.length).toBeGreaterThan(0)
  }))
})
