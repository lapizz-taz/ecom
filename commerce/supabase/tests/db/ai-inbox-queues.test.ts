import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createProduct, createStaff, finishAiSetup, transition } from '../support/fixtures'

afterAll(closePool)

// AI Management (6 Dec 2026): where each conversation with the assistant shows (Active, Order Requests, Unreplied,
// Tickets, Resolved), the store's handoff message that does not count as an answer, customer tickets, answers the
// team teaches from past chats, and the connected store's own stock and options. The engine's side is simulated
// with the same calls it makes (claim, the messages it sends, finish).

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const soon = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString()
const HANDOFF = 'Someone from our team will get back to you as soon as possible.'

async function platform(db: Db) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', $1::jsonb)
                  on conflict (key) do update set value = excluded.value`,
  [JSON.stringify({ enabled: true, model: 'gemini-2.5-flash', instagram_approved: false })])
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'AIza…test', null)`)
}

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

async function setup(db: Db, externalId: string, patch: Record<string, unknown> = {}) {
  await platform(db)
  const fb = await channel(db, 'FACEBOOK', externalId)
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner)
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [fb], ...patch })])
  return { fb, owner }
}

const onMessage = async (db: Db, r: Ingested) => {
  await asService(db)
  return value<{ handle: boolean; reason?: string }>(db, `select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])
}

type Claim = { lease?: string; skip?: string; context: { state: { queue: string | null }; settings: { handoff_message: string }; examples: Array<{ id: string; customer: string; reply: string }> } }
const claim = async (db: Db, conv: string) => {
  await asService(db)
  return value<Claim>(db, `select public.ai_claim($1, 0)`, [conv])
}

const finish = async (db: Db, conv: string, lease: string, p: Record<string, unknown> = {}) => {
  await asService(db)
  return value<{ again: boolean; queue: string }>(db, `select public.ai_finish($1, $2, $3::jsonb)`, [conv, lease,
    JSON.stringify({ answered_until: new Date().toISOString(), status: 'REPLIED', customer_messages: 1, ...p })])
}

// What the engine sends: an answer (AI) or the store's handoff message (AI_HANDOFF).
const assistantSends = async (db: Db, conv: string, body: string, kind: 'AI' | 'AI_HANDOFF' = 'AI') => {
  await asService(db)
  await db.query(`select public.inbox_record_outgoing($1::jsonb, null)`, [JSON.stringify({
    conversation_id: conv, external_id: `ai-${Math.random().toString(36).slice(2)}`, body, auto_kind: kind })])
}

const teamReplies = async (db: Db, conv: string, by: string, body: string) => {
  await asService(db)
  const { message_id } = await value<{ message_id: string }>(db, `select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({
    conversation_id: conv, external_id: `staff-${Math.random().toString(36).slice(2)}`, body }), by])
  await asSystem(db)
  return one<{ id: string; conversation_id: string }>(db, `select id, conversation_id from public.inbox_messages where id = $1`, [message_id])
}

type State = { queue: string | null; mode: string; intent: string | null; handoff_sent_at: string | null; replies: number
  order_request_id: string | null; ticket_id: string | null; unreplied_reason: string | null; resolved_by: string | null }
const state = async (db: Db, conv: string) => {
  await asSystem(db)
  return one<State>(db, `select queue, mode, intent, handoff_sent_at, replies, order_request_id, ticket_id, unreplied_reason, resolved_by
                         from public.ai_conversations where conversation_id = $1`, [conv])
}
const conversation = async (db: Db, conv: string) => {
  await asSystem(db)
  return one<{ awaiting_since: string | null; labels: string[] }>(db, `select awaiting_since, labels from public.inbox_conversations where id = $1`, [conv])
}

type Counts = Record<'ACTIVE' | 'ORDER_REQUEST' | 'UNREPLIED' | 'PREORDER' | 'TICKET' | 'RESOLVED', number> & { enabled: boolean }
const counts = async (db: Db, user: string) => {
  await asUser(db, user)
  return value<Counts>(db, `select public.ai_inbox_counts()`)
}
type Row = { id: string; ai: { queue: string; mode: string; intent: string | null; handoff_sent_at: string | null; reason: string | null; preorder?: string | null
  order: { id: string; number: string; approved: boolean } | null; ticket: { id: string; number: number; status: string } | null } }
const list = async (db: Db, user: string, queue: string) => {
  await asUser(db, user)
  return value<{ total: number; items: Row[] }>(db, `select public.ai_inbox_list($1::jsonb)`, [JSON.stringify({ queue })])
}

describe('AI Management: the product question stays in Active', () => {
  it('"Is this ring available in size 7?" is Active while the assistant answers it from the store, and done after a quiet day', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552101')
      const r = await customerSays(db, fb, 'psid-size', 'Is this ring available in size 7?')
      expect((await onMessage(db, r)).handle).toBe(true)
      expect((await state(db, r.conversation_id)).queue).toBe('ACTIVE')

      const c = await claim(db, r.conversation_id)
      expect(c.context.state.queue).toBe('ACTIVE')
      expect(c.context.settings.handoff_message).toBe(HANDOFF)
      await assistantSends(db, r.conversation_id, 'Yes, the Clover Ring in size 7 is in stock: Tk 1,250.')
      expect((await finish(db, r.conversation_id, c.lease!, { intent: 'PRODUCT' })).queue).toBe('ACTIVE')

      expect(await state(db, r.conversation_id)).toMatchObject({ queue: 'ACTIVE', intent: 'PRODUCT', replies: 1, handoff_sent_at: null, mode: 'AI' })
      expect((await conversation(db, r.conversation_id)).awaiting_since).toBeNull()
      expect(await counts(db, owner)).toMatchObject({ enabled: true, ACTIVE: 1, ORDER_REQUEST: 0, UNREPLIED: 0, TICKET: 0, RESOLVED: 0 })
      const active = await list(db, owner, 'ACTIVE')
      expect(active.total).toBe(1)
      expect(active.items[0]).toMatchObject({ id: r.conversation_id, ai: { queue: 'ACTIVE', intent: 'PRODUCT', mode: 'AI' } })

      // Nobody wrote for a day: it counts as Resolved without anyone touching it.
      await asSystem(db)
      await db.query(`update public.inbox_conversations set last_customer_message_at = now() - interval '25 hours' where id = $1`, [r.conversation_id])
      expect(await counts(db, owner)).toMatchObject({ ACTIVE: 0, RESOLVED: 1 })
      expect((await list(db, owner, 'RESOLVED')).items.map((i) => i.id)).toEqual([r.conversation_id])
    }))
})

describe('AI Management: an unanswered question goes to Unreplied', () => {
  it('sends the handoff message once, does not count it as an answer, stays quiet, and a team member takes over in the same thread', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552201')
      const agent = await createStaff(db, 'MODERATOR')
      const r = await customerSays(db, fb, 'psid-japan', 'Do you ship to Japan?')
      const conv = r.conversation_id
      await onMessage(db, r)
      const c = await claim(db, conv)

      // Not in the store's data or the approved answers: the store's handoff message, then Unreplied.
      await assistantSends(db, conv, HANDOFF, 'AI_HANDOFF')
      expect((await finish(db, conv, c.lease!, { queue: 'UNREPLIED', handoff: true, intent: 'OTHER',
        handover_reason: 'Not in the store data or the approved answers' })).queue).toBe('UNREPLIED')

      expect(await state(db, conv)).toMatchObject({ queue: 'UNREPLIED', mode: 'HUMAN', replies: 0, unreplied_reason: 'Needs staff answer: Not in the store data or the approved answers' })
      expect((await state(db, conv)).handoff_sent_at).not.toBeNull()
      const waiting = await conversation(db, conv)
      expect(waiting.awaiting_since).not.toBeNull() // the handoff message did not answer the customer
      expect(waiting.labels).toContain('Needs a person')
      expect(await one(db, `select sender_name, auto_kind from public.inbox_messages where conversation_id = $1 and direction = 'OUT'`, [conv]))
        .toEqual({ sender_name: 'AI assistant', auto_kind: 'AI_HANDOFF' })
      expect(await value(db, `select status from public.ai_runs where conversation_id = $1`, [conv])).toBe('HANDED_OVER')
      expect(await counts(db, owner)).toMatchObject({ UNREPLIED: 1, ACTIVE: 0, RESOLVED: 0 })
      const unreplied = await list(db, owner, 'UNREPLIED')
      expect(unreplied.items[0]).toMatchObject({ id: conv, ai: { queue: 'UNREPLIED', mode: 'HUMAN', reason: 'Needs staff answer: Not in the store data or the approved answers' } })
      expect(unreplied.items[0].ai.handoff_sent_at).not.toBeNull()

      // The customer writes again: the same conversation, the assistant stays quiet (no second handoff), still Unreplied.
      const again = await customerSays(db, fb, 'psid-japan', 'hello?', soon(1))
      expect(again.conversation_id).toBe(conv)
      expect((await onMessage(db, again)).reason).toBe('HUMAN')
      expect((await claim(db, conv)).skip).toBe('HUMAN')
      expect((await state(db, conv)).queue).toBe('UNREPLIED')
      await asSystem(db)
      expect(await value<number>(db, `select count(*)::int from public.inbox_messages where conversation_id = $1 and auto_kind = 'AI_HANDOFF'`, [conv])).toBe(1)

      // It is the place to teach from.
      await asUser(db, owner)
      const [question] = await value<Array<{ conversation_id: string; question: { text: string }; reply: unknown; taught: boolean }>>(db, `select public.ai_unanswered_list(14)`)
      expect(question).toMatchObject({ conversation_id: conv, question: { text: 'Do you ship to Japan?' }, reply: null, taught: false })

      // A team member takes over and replies in the same thread: it leaves Unreplied and the customer is answered.
      await asUser(db, agent)
      const taken = await value<{ mode: string; queue: string }>(db, `select public.ai_take_over($1)`, [conv])
      expect(taken).toMatchObject({ mode: 'HUMAN', queue: 'UNREPLIED' })
      const reply = await teamReplies(db, conv, agent, 'Yes, we ship to Japan by DHL in 7 to 10 days.')
      expect(reply.conversation_id).toBe(conv)
      expect(await state(db, conv)).toMatchObject({ queue: 'RESOLVED', resolved_by: agent, mode: 'HUMAN' })
      const answered = await conversation(db, conv)
      expect(answered.awaiting_since).toBeNull()
      expect(answered.labels).not.toContain('Needs a person')
      expect(await value<number>(db, `select count(*)::int from public.inbox_conversations where thread_key = 'psid-japan'`)).toBe(1)
      expect(await counts(db, owner)).toMatchObject({ UNREPLIED: 0, RESOLVED: 1 })
      await asUser(db, owner)
      const [taught] = await value<Array<{ reply: { text: string } }>>(db, `select public.ai_unanswered_list(14)`)
      expect(taught.reply.text).toBe('Yes, we ship to Japan by DHL in 7 to 10 days.')

      // Still with the person: the next message waits in Unreplied until someone replies or lets the assistant reply.
      await onMessage(db, await customerSays(db, fb, 'psid-japan', 'how much is shipping?', soon(2)))
      expect((await state(db, conv)).queue).toBe('UNREPLIED')
      await asUser(db, agent)
      const back = await value<{ mode: string; queue: string }>(db, `select public.ai_hand_back($1)`, [conv])
      expect(back).toMatchObject({ mode: 'AI', queue: 'ACTIVE' })
    }))

  it('a pre-order the assistant passed on waits in Pre-orders, written down, until a team member replies (7 Dec 2026)', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552901')
      const agent = await createStaff(db, 'MODERATOR')
      const r = await customerSays(db, fb, 'psid-preorder', 'Moon ring stock e nai? pre-order korte chai')
      const conv = r.conversation_id
      await onMessage(db, r)
      const c = await claim(db, conv)
      await assistantSends(db, conv, 'Apnar pre-order ta amader team er kache pathano hoyeche; tara order ar advance confirm korbe.')
      const note = 'Pre-order: Moon Ring (Gold) × 1. Nadia Rahman, 01711000701. House 12, Road 5, Mirpur, Dhaka.'
      expect((await finish(db, conv, c.lease!, { queue: 'PREORDER', intent: 'ORDER', handover_reason: 'Pre-order: Moon Ring (Gold) × 1', preorder_note: note })).queue).toBe('PREORDER')
      expect(await state(db, conv)).toMatchObject({ queue: 'PREORDER', mode: 'HUMAN' })
      expect((await conversation(db, conv)).labels).toContain('Pre-order')
      expect((await conversation(db, conv)).labels).not.toContain('Needs a person')
      expect(await counts(db, owner)).toMatchObject({ PREORDER: 1, UNREPLIED: 0, ACTIVE: 0 })
      const rows = await list(db, owner, 'PREORDER')
      expect(rows.items[0]).toMatchObject({ id: conv, ai: { queue: 'PREORDER', mode: 'HUMAN', preorder: note } })
      await asUser(db, owner)
      expect(await value(db, `select public.ai_conversation_view($1)`, [conv])).toMatchObject({ queue: 'PREORDER', preorder_note: note })
      expect((await value<{ activity: { with_person: number } }>(db, `select public.ai_settings_view()`)).activity.with_person).toBe(1)

      // The customer writes again: the assistant stays quiet; the chat stays in Pre-orders.
      const again = await customerSays(db, fb, 'psid-preorder', 'koto din lagbe?', soon(1))
      expect((await onMessage(db, again)).reason).toBe('HUMAN')
      expect((await state(db, conv)).queue).toBe('PREORDER')

      // A team member replies (the advance, the date): it leaves Pre-orders and the label goes.
      await teamReplies(db, conv, agent, 'Advance 500 taka bKash e pathan, 15 diner moddhe pabe.')
      expect(await state(db, conv)).toMatchObject({ queue: 'RESOLVED', resolved_by: agent })
      expect((await conversation(db, conv)).labels).not.toContain('Pre-order')
      expect(await counts(db, owner)).toMatchObject({ PREORDER: 0, RESOLVED: 1 })
    }))

  it('three failed tries or a reply that could not be sent also hand over to Unreplied', () =>
    inTx(async (db) => {
      const { fb } = await setup(db, '5552202')
      const r = await customerSays(db, fb, 'psid-fail', 'hi')
      await onMessage(db, r)
      await asService(db)
      await db.query(`select public.ai_handover($1, 'Meta refused the reply')`, [r.conversation_id])
      expect(await state(db, r.conversation_id)).toMatchObject({ queue: 'UNREPLIED', mode: 'HUMAN', unreplied_reason: 'Needs staff answer: Meta refused the reply' })
    }))
})

describe('AI Management: a reported problem goes straight to Tickets', () => {
  it('"My ring arrived damaged" opens one ticket linked to the chat, without a trained answer; resolving it resolves the chat', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552301')
      const agent = await createStaff(db, 'MODERATOR')
      const r = await customerSays(db, fb, 'psid-damaged', 'My ring arrived damaged')
      const conv = r.conversation_id
      await onMessage(db, r)
      const c = await claim(db, conv)
      expect(c.context.examples).toEqual([]) // nothing taught about damaged rings

      await asService(db)
      const ticket = await value<{ id: string; number: number; kind: string; status: string; source: string; new: boolean; customer_name: string; order_id: string | null }>(db,
        `select public.ai_create_ticket($1, 'DAMAGED', 'The ring arrived damaged', '1046')`, [conv])
      expect(ticket).toMatchObject({ number: 1001, kind: 'DAMAGED', status: 'OPEN', source: 'AI', new: true, customer_name: 'Nadia', order_id: null })
      await assistantSends(db, conv, `Sorry about that. Your ticket is 1001. ${HANDOFF}`, 'AI_HANDOFF')
      expect((await finish(db, conv, c.lease!, { queue: 'TICKET', intent: 'PROBLEM', handover_reason: 'Ticket 1001: the ring arrived damaged' })).queue).toBe('TICKET')

      expect(await state(db, conv)).toMatchObject({ queue: 'TICKET', intent: 'PROBLEM', ticket_id: ticket.id, mode: 'HUMAN' })
      const flagged = await conversation(db, conv)
      expect(flagged.labels).toContain('Ticket')
      expect(flagged.labels).not.toContain('Needs a person')
      expect(flagged.awaiting_since).not.toBeNull()

      // More about the same problem: the same ticket, its summary grows.
      await asService(db)
      const more = await value<{ id: string; number: number; new: boolean; summary: string }>(db, `select public.ai_create_ticket($1, 'DAMAGED', 'The stone fell out too', null)`, [conv])
      expect(more).toMatchObject({ id: ticket.id, number: 1001, new: false })
      expect(more.summary).toBe('The ring arrived damaged\nThe stone fell out too')

      // Another customer's problem is the next number.
      const other = await customerSays(db, fb, 'psid-late', 'my parcel never came')
      await asService(db)
      expect((await value<{ number: number }>(db, `select public.ai_create_ticket($1, 'DELIVERY', 'The parcel did not arrive', null)`, [other.conversation_id])).number).toBe(1002)

      // The customer writes again and a team member replies: it stays in Tickets until the ticket is resolved.
      expect((await onMessage(db, await customerSays(db, fb, 'psid-damaged', 'can you replace it?', soon(1)))).reason).toBe('HUMAN')
      await teamReplies(db, conv, agent, 'Yes, we will send a new one tomorrow.')
      expect((await state(db, conv)).queue).toBe('TICKET')
      expect(await counts(db, owner)).toMatchObject({ TICKET: 2 })
      const tickets = await list(db, owner, 'TICKET')
      expect(tickets.items.find((i) => i.id === conv)?.ai.ticket).toMatchObject({ id: ticket.id, number: 1001, status: 'OPEN' })

      await asUser(db, agent)
      await db.query(`select public.inbox_ticket_update($1, '{"status": "IN_PROGRESS", "note": "Replacement goes out tomorrow"}'::jsonb)`, [ticket.id])
      expect((await state(db, conv)).queue).toBe('TICKET')
      await asUser(db, agent)
      const done = await value<{ status: string; resolved_at: string | null; note: string }>(db, `select public.inbox_ticket_update($1, '{"status": "RESOLVED"}'::jsonb)`, [ticket.id])
      expect(done).toMatchObject({ status: 'RESOLVED', note: 'Replacement goes out tomorrow' })
      expect(done.resolved_at).not.toBeNull()
      expect(await state(db, conv)).toMatchObject({ queue: 'RESOLVED', resolved_by: agent })
      expect((await conversation(db, conv)).labels).not.toContain('Ticket')

      // Reopened: back in Tickets.
      await asUser(db, agent)
      await db.query(`select public.inbox_ticket_update($1, '{"status": "OPEN"}'::jsonb)`, [ticket.id])
      expect((await state(db, conv)).queue).toBe('TICKET')
      expect((await conversation(db, conv)).labels).toContain('Ticket')
      await asUser(db, agent)
      await expectError(db, `select public.inbox_ticket_update($1, '{"status": "CLOSED"}'::jsonb)`, [ticket.id], /unknown ticket status/)
    }))

  it('a team member can open a ticket from a chat (the assistant then stays quiet there); viewers and other stores cannot', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552302')
      const agent = await createStaff(db, 'MODERATOR')
      const viewer = await createStaff(db, 'VIEWER')
      const r = await customerSays(db, fb, 'psid-wrong', 'I got the wrong colour')
      await onMessage(db, r)

      await asUser(db, agent)
      await expectError(db, `select public.inbox_ticket_create($1::jsonb)`, [JSON.stringify({ conversation_id: r.conversation_id, summary: '  ' })], /say what the problem is/)
      const t = await value<{ number: number; kind: string; source: string; created_by_name: string | null }>(db, `select public.inbox_ticket_create($1::jsonb)`,
        [JSON.stringify({ conversation_id: r.conversation_id, kind: 'WRONG_ITEM', summary: 'Gold sent instead of silver' })])
      expect(t).toMatchObject({ number: 1001, kind: 'WRONG_ITEM', source: 'STAFF' })
      expect(await state(db, r.conversation_id)).toMatchObject({ queue: 'TICKET', mode: 'HUMAN' })
      expect((await onMessage(db, await customerSays(db, fb, 'psid-wrong', 'hello?', soon(1)))).reason).toBe('HUMAN')

      await asUser(db, viewer)
      await expectError(db, `select public.inbox_ticket_create($1::jsonb)`, [JSON.stringify({ conversation_id: r.conversation_id, summary: 'x' })], /inbox\.reply/)
      await expectError(db, `select public.ai_resolve($1)`, [r.conversation_id], /inbox\.reply/)
      await expectError(db, `select count(*) from public.inbox_tickets`, [], /permission denied/)

      // Another business sees none of it.
      await asSystem(db, null)
      const other = await value<string>(db, `insert into public.merchants (name) values ('Other shop') returning id`)
      await asSystem(db, other)
      await db.query(`select public._merchant_seed_defaults($1)`, [other])
      const outsider = await createStaff(db, 'OWNER', undefined, other)
      await asUser(db, outsider, 'owner2@example.com', other)
      expect(await value<Counts>(db, `select public.ai_inbox_counts()`)).toMatchObject({ TICKET: 0, ACTIVE: 0 })
      expect((await value<{ total: number }>(db, `select public.ai_inbox_list('{"queue": "TICKET"}'::jsonb)`)).total).toBe(0)
      expect(await counts(db, owner)).toMatchObject({ TICKET: 1 })
    }))
})

describe('AI Management: a confirmed order goes to Order Requests', () => {
  it('one order request linked to the chat; a question nobody could answer waits in Unreplied, then back; approving it resolves the chat', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552401')
      const agent = await createStaff(db, 'MODERATOR')
      const { variantIds } = await createProduct(db, { name: 'Clover Ring', price: 1250, stock: 20, variants: [
        { sku: 'CLOVER-6', title: '6', price: 1250, stock: 5 }, { sku: 'CLOVER-7', title: '7', price: 1250, stock: 5 }] })
      const r = await customerSays(db, fb, 'psid-order', 'ji confirm')
      const conv = r.conversation_id
      await onMessage(db, r)
      const c = await claim(db, conv)

      const pendingId = '22222222-2222-4222-8222-222222222222'
      await asSystem(db)
      await db.query(`update public.ai_conversations set pending = $2::jsonb where conversation_id = $1`, [conv, JSON.stringify({
        id: pendingId, kind: 'NEW_ORDER', items: [{ variant_id: variantIds[1], quantity: 1 }],
        customer: { name: 'Nadia Hossain', phone: '01711000901', address: 'House 9, Road 2, Mirpur 10, Dhaka', district: 'Dhaka' },
        summary: '1 × Clover Ring size 7 …', created_at: new Date().toISOString(),
      })])
      await asService(db)
      const placed = await value<{ order_id: string; order_number: string; new: boolean }>(db, `select public.ai_place_order($1, $2)`, [conv, pendingId])
      expect(placed.new).toBe(true)
      await assistantSends(db, conv, `Your order ${placed.order_number} is placed.`)
      expect((await finish(db, conv, c.lease!, { order_id: placed.order_id, intent: 'ORDER' })).queue).toBe('ORDER_REQUEST')
      expect(await state(db, conv)).toMatchObject({ queue: 'ORDER_REQUEST', order_request_id: placed.order_id, intent: 'ORDER' })

      // A retried "yes": still one order, still one request.
      await asService(db)
      expect((await value<{ order_id: string; new: boolean }>(db, `select public.ai_place_order($1, $2)`, [conv, pendingId]))).toMatchObject({ order_id: placed.order_id, new: false })
      expect(await value<number>(db, `select count(*)::int from public.orders where idempotency_key = $1`, [`ai:${pendingId}`])).toBe(1)

      const requests = await list(db, owner, 'ORDER_REQUEST')
      expect(requests.total).toBe(1)
      expect(requests.items[0].ai.order).toMatchObject({ id: placed.order_id, number: placed.order_number, approved: false })

      // "Thanks!" keeps it in Order Requests.
      expect((await onMessage(db, await customerSays(db, fb, 'psid-order', 'thanks', soon(1)))).handle).toBe(true)
      expect((await state(db, conv)).queue).toBe('ORDER_REQUEST')

      // A question the assistant cannot answer: Unreplied first; once the team replied, back to Order Requests.
      const c2 = await claim(db, conv)
      await assistantSends(db, conv, HANDOFF, 'AI_HANDOFF')
      await finish(db, conv, c2.lease!, { queue: 'UNREPLIED', handoff: true, handover_reason: 'Asked for gift wrapping' })
      expect((await state(db, conv)).queue).toBe('UNREPLIED')
      await teamReplies(db, conv, agent, 'Yes, we gift wrap for free.')
      expect((await state(db, conv)).queue).toBe('ORDER_REQUEST')

      // The team approves the order: the request is done.
      await transition(db, placed.order_id, 'CONFIRMED')
      expect((await state(db, conv)).queue).toBe('RESOLVED')
      expect(await counts(db, owner)).toMatchObject({ ORDER_REQUEST: 0, RESOLVED: 1 })
      const resolved = await list(db, owner, 'RESOLVED')
      expect(resolved.items[0].ai.order).toMatchObject({ id: placed.order_id, approved: true })
    }))

  it('an order the store approves at once needs no review: Resolved, still linked', () =>
    inTx(async (db) => {
      const { fb } = await setup(db, '5552402', { order_after: 'CONFIRM' })
      const { variantIds } = await createProduct(db, { name: 'Moon Ring', price: 1450, stock: 20 })
      const r = await customerSays(db, fb, 'psid-auto', 'ji')
      await onMessage(db, r)
      const pendingId = '33333333-3333-4333-8333-333333333333'
      await asSystem(db)
      await db.query(`update public.ai_conversations set pending = $2::jsonb where conversation_id = $1`, [r.conversation_id, JSON.stringify({
        id: pendingId, kind: 'NEW_ORDER', items: [{ variant_id: variantIds[0], quantity: 1 }],
        customer: { name: 'Rumana Akter', phone: '01711000902', address: 'Flat 3B, Road 11, Uttara Sector 7, Dhaka', district: 'Dhaka' },
        summary: '1 × Moon Ring …', created_at: new Date().toISOString(),
      })])
      await asService(db)
      const placed = await value<{ order_id: string }>(db, `select public.ai_place_order($1, $2)`, [r.conversation_id, pendingId])
      expect(await state(db, r.conversation_id)).toMatchObject({ queue: 'RESOLVED', order_request_id: placed.order_id })
    }))
})

describe('AI Management: Resolve', () => {
  it('a team member resolves a chat: its open ticket is resolved, the labels go and the assistant answers the next question', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552501')
      const agent = await createStaff(db, 'MODERATOR')
      const r = await customerSays(db, fb, 'psid-res', 'the box was open')
      await onMessage(db, r)
      await asService(db)
      const t = await value<{ id: string }>(db, `select public.ai_create_ticket($1, 'MISSING_ITEM', 'The box arrived open, one earring missing', null)`, [r.conversation_id])
      await asService(db)
      await db.query(`select public.ai_handover($1, 'Ticket opened')`, [r.conversation_id])

      await asUser(db, agent)
      const v = await value<{ queue: string; mode: string; ticket: { status: string } }>(db, `select public.ai_resolve($1)`, [r.conversation_id])
      expect(v).toMatchObject({ queue: 'RESOLVED', mode: 'AI', ticket: { status: 'RESOLVED' } })
      await asSystem(db)
      expect(await value(db, `select resolved_by from public.inbox_tickets where id = $1`, [t.id])).toBe(agent)
      const after = await conversation(db, r.conversation_id)
      expect(after.labels).not.toContain('Ticket')
      expect(after.labels).not.toContain('Needs a person')
      expect((await onMessage(db, await customerSays(db, fb, 'psid-res', 'size 8 ache?', soon(1)))).handle).toBe(true)
      expect((await state(db, r.conversation_id)).queue).toBe('ACTIVE')
      expect(await counts(db, owner)).toMatchObject({ ACTIVE: 1, RESOLVED: 0, TICKET: 0 })
    }))
})

describe('Training: the handoff message', () => {
  it('is English by default, editable by managers, never empty, and is what the assistant sends', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552601')
      const agent = await createStaff(db, 'MODERATOR')
      await asUser(db, owner)
      expect((await value<{ settings: { handoff_message: string } }>(db, `select public.ai_settings_view()`)).settings.handoff_message).toBe(HANDOFF)

      await expectError(db, `select public.ai_settings_save('{"handoff_message": "   "}'::jsonb)`, [], /handoff message/i)
      await expectError(db, `select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ handoff_message: 'x'.repeat(501) })], /handoff message/i)
      const saved = await value<{ settings: { handoff_message: string } }>(db, `select public.ai_settings_save('{"handoff_message": "  Amader team apnake shighroi janabe.  "}'::jsonb)`)
      expect(saved.settings.handoff_message).toBe('Amader team apnake shighroi janabe.')
      // Customers get what is published (SQL 12): the manager publishes the change.
      await db.query(`select public.ai_training_publish()`)
      await asUser(db, agent)
      await expectError(db, `select public.ai_settings_save('{"handoff_message": "Hi"}'::jsonb)`, [], /inbox\.manage/)

      const r = await customerSays(db, fb, 'psid-msg', 'hello')
      await onMessage(db, r)
      expect((await claim(db, r.conversation_id)).context.settings.handoff_message).toBe('Amader team apnake shighroi janabe.')
    }))
})

describe('Training: approved answers from past conversations', () => {
  it('anyone who replies can suggest one from a chat; a manager approves (edited); only approved answers reach the assistant', () =>
    inTx(async (db) => {
      const { fb, owner } = await setup(db, '5552701')
      const agent = await createStaff(db, 'MODERATOR')
      const r = await customerSays(db, fb, 'psid-teach', 'Do you ship to Japan?')
      const other = await customerSays(db, fb, 'psid-else', 'hi')
      const answer = await teamReplies(db, r.conversation_id, agent, 'Yes, by DHL in 7 to 10 days.')
      const otherAnswer = await teamReplies(db, other.conversation_id, agent, 'Hello!')

      // A moderator suggests: waiting for a manager, not used yet.
      await asUser(db, agent)
      await expectError(db, `select public.ai_example_save($1::jsonb)`, [JSON.stringify({ customer_text: 'x', reply_text: 'y' })], /inbox\.manage/)
      await expectError(db, `select public.ai_example_save($1::jsonb)`, [JSON.stringify({ source: 'CHAT', conversation_id: r.conversation_id,
        question_message_id: r.message_id, answer_message_id: otherAnswer.id, customer_text: 'Do you ship to Japan?', reply_text: 'Hello!' })], /from this conversation/)
      await expectError(db, `select public.ai_example_save($1::jsonb)`, [JSON.stringify({ source: 'CHAT', conversation_id: r.conversation_id,
        question_message_id: answer.id, answer_message_id: answer.id, customer_text: 'Do you ship to Japan?', reply_text: 'Yes' })], /from this conversation/)
      const suggestion = await value<{ id: string; status: string; enabled: boolean; approved_by: string | null }>(db, `select public.ai_example_save($1::jsonb)`, [JSON.stringify({
        source: 'CHAT', conversation_id: r.conversation_id, question_message_id: r.message_id, answer_message_id: answer.id,
        customer_text: 'Do you ship to Japan?', reply_text: 'Yes, by DHL in 7 to 10 days.' })])
      expect(suggestion).toMatchObject({ status: 'SUGGESTED', enabled: false, approved_by: null })
      await expectError(db, `select public.ai_example_approve($1)`, [suggestion.id], /inbox\.manage/)
      await asUser(db, owner)
      expect(await value<{ suggested: number; examples: number }>(db, `select public.ai_settings_view()`)).toMatchObject({ suggested: 1, examples: 0 })

      const r2 = await customerSays(db, fb, 'psid-asks', 'Japan e pathan?', ago(30))
      await onMessage(db, r2)
      const c2 = await claim(db, r2.conversation_id)
      expect(c2.context.examples).toEqual([])
      await finish(db, r2.conversation_id, c2.lease!, { intent: 'OTHER' })

      // The manager edits and approves it: now the assistant has it.
      await asUser(db, owner)
      const approved = await value<{ status: string; enabled: boolean; approved_by: string; reply_text: string }>(db, `select public.ai_example_approve($1, $2::jsonb)`,
        [suggestion.id, JSON.stringify({ reply_text: 'Yes, we ship to Japan by DHL in 7 to 10 days. Shipping is Tk 2,500.' })])
      expect(approved).toMatchObject({ status: 'APPROVED', enabled: true, approved_by: owner, reply_text: 'Yes, we ship to Japan by DHL in 7 to 10 days. Shipping is Tk 2,500.' })
      // Customers get what is published (SQL 12): the manager publishes the change.
      await db.query(`select public.ai_training_publish()`)
      const r3 = await customerSays(db, fb, 'psid-asks2', 'Do you deliver to Canada?', ago(20))
      await onMessage(db, r3)
      const c3 = await claim(db, r3.conversation_id)
      expect(c3.context.examples).toEqual([
        expect.objectContaining({ id: suggestion.id, customer: 'Do you ship to Japan?', reply: 'Yes, we ship to Japan by DHL in 7 to 10 days. Shipping is Tk 2,500.' })])

      // A manager's own answer from a chat is approved at once; the list shows suggestions first.
      await asUser(db, owner)
      const direct = await value<{ status: string; enabled: boolean }>(db, `select public.ai_example_save($1::jsonb)`, [JSON.stringify({
        source: 'CHAT', conversation_id: other.conversation_id, question_message_id: other.message_id, answer_message_id: otherAnswer.id,
        customer_text: 'hi', reply_text: 'Hello! How can I help?' })])
      expect(direct).toMatchObject({ status: 'APPROVED', enabled: true })
      await asUser(db, agent)
      await db.query(`select public.ai_example_save($1::jsonb)`, [JSON.stringify({ source: 'CHAT', conversation_id: other.conversation_id,
        customer_text: 'Is cash on delivery available?', reply_text: 'Yes, everywhere in Bangladesh.' })])
      await asUser(db, owner)
      const all = await value<Array<{ status: string; created_by_name: string | null }>>(db, `select public.ai_examples_list()`)
      expect(all.map((e) => e.status)).toEqual(['SUGGESTED', 'APPROVED', 'APPROVED'])

      // Canada is not covered: the handoff message. Once the team taught an answer from that chat, the list says so.
      await assistantSends(db, r3.conversation_id, HANDOFF, 'AI_HANDOFF')
      await finish(db, r3.conversation_id, c3.lease!, { queue: 'UNREPLIED', handoff: true, handover_reason: 'Not in the store data' })
      const canada = await teamReplies(db, r3.conversation_id, agent, 'Not yet, only Bangladesh and Japan for now.')
      await asUser(db, owner)
      const before = await value<Array<{ conversation_id: string; taught: boolean; reply: { id: string } }>>(db, `select public.ai_unanswered_list(14)`)
      expect(before.find((u) => u.conversation_id === r3.conversation_id)).toMatchObject({ taught: false, reply: { id: canada.id } })
      await db.query(`select public.ai_example_save($1::jsonb)`, [JSON.stringify({ source: 'CHAT', conversation_id: r3.conversation_id,
        question_message_id: r3.message_id, answer_message_id: canada.id, customer_text: 'Do you deliver to Canada?', reply_text: 'Not yet, only Bangladesh and Japan for now.' })])
      const after = await value<Array<{ conversation_id: string; taught: boolean }>>(db, `select public.ai_unanswered_list(14)`)
      expect(after.find((u) => u.conversation_id === r3.conversation_id)?.taught).toBe(true)
    }))
})

describe('Training: the connected store is the source for products', () => {
  it('uses the store’s own stock and option names when the store keeps the stock, Fullfilio’s when Fullfilio does', () =>
    inTx(async (db) => {
      const { owner } = await setup(db, '5552801')
      const { productId, variantIds } = await createProduct(db, { name: 'Clover Ring', price: 1250, variants: [
        { sku: 'CLOVER-6', title: '6', stock: 3 }, { sku: 'CLOVER-7', title: '7', stock: 0 }] })
      await asSystem(db)
      const store = await value<string>(db, `insert into public.sales_channels (platform, name, shop_domain, status, settings)
        values ('SHOPIFY', 'Sonar', 'sonar-test.myshopify.com', 'CONNECTED', '{"inventory_sync": false}'::jsonb) returning id`)
      await db.query(`insert into public.sales_channel_variants (channel_id, external_variant_id, external_product_id, variant_id, shopify_available)
                      values ($1, '7001', '700', $2, 2), ($1, '7002', '700', $3, 4)`, [store, variantIds[0], variantIds[1]])
      await db.query(`insert into public.channel_catalog_items (channel_id, external_variant_id, external_product_id, product_title, variant_title, options, tracked)
                      values ($1, '7001', '700', 'Clover Ring', '6', '{"Size": "6"}', true), ($1, '7002', '700', 'Clover Ring', '7', '{"Size": "7"}', true),
                             ($1, '7101', '701', 'Daisy Earrings', 'Default', '{}', true)`, [store])

      type Product = { source: string; variants: Array<{ title: string; options: Record<string, string>; in_stock: boolean; available: number | null }> }
      await asService(db)
      const fromStore = await value<Product>(db, `select public.ai_product($1)`, [productId])
      expect(fromStore.source).toBe('shopify')
      expect(fromStore.variants.find((v) => v.title === '7')).toMatchObject({ options: { Size: '7' }, in_stock: true, available: 4 })
      expect(fromStore.variants.find((v) => v.title === '6')).toMatchObject({ options: { Size: '6' }, available: 2 })
      expect((await value<Array<{ product_id: string; in_stock: boolean }>>(db, `select public.ai_catalog_search('clover ring')`))[0])
        .toMatchObject({ product_id: productId, in_stock: true })

      await asUser(db, owner)
      const view = await value<{ knowledge: { store: { platform: string; stock_from_store: boolean; store_products: number; linked_products: number; not_linked: number } } }>(db, `select public.ai_settings_view()`)
      expect(view.knowledge.store).toMatchObject({ platform: 'SHOPIFY', stock_from_store: true, store_products: 2, linked_products: 1, not_linked: 1 })

      // Fullfilio keeps the stock and sends it to the store: Fullfilio's count is the truth.
      await asSystem(db)
      await db.query(`update public.sales_channels set settings = settings || '{"inventory_sync": true}'::jsonb where id = $1`, [store])
      await asService(db)
      const fromFullfilio = await value<Product>(db, `select public.ai_product($1)`, [productId])
      expect(fromFullfilio.variants.find((v) => v.title === '7')).toMatchObject({ in_stock: false, available: 0 })
      expect(fromFullfilio.variants.find((v) => v.title === '6')).toMatchObject({ in_stock: true, available: 3 })
    }))
})
