import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createOrder, createPlatformStaff, createProduct, createStaff, finishAiSetup } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 18 (11 Dec 2026, from the owner's live chat and list): the assistant cancels an order at the customer's word
// (only the customer's own order, pending and never printed); "Banglish + English" as a reply language; a chat passed
// to the team and never answered goes back to the assistant after each store's own time; AI Messaging is a feature
// Super Admin switches per store; the AI answers that failed, across stores; and one store's assistant never reads
// another store's setup.

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function platform(db: Db) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', '{"enabled": true, "model": "gemini-3.5-flash-lite"}'::jsonb)
                  on conflict (key) do update set value = excluded.value`)
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'test…key', null)`)
}

async function channel(db: Db, externalId: string, merchant?: string): Promise<string> {
  await asService(db, merchant)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Page' })])).id
}

type Ingested = { conversation_id: string; message_id: string }
async function customerSays(db: Db, ch: string, thread: string, body: string, at = ago(10), merchant?: string): Promise<Ingested> {
  await asService(db, merchant)
  const r = await value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Mahabuba' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: at },
  })])
  await db.query(`select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])
  return r
}

async function turnOn(db: Db, channels: string[], merchant?: string) {
  const owner = await createStaff(db, 'OWNER', undefined, merchant)
  await finishAiSetup(db, owner, {}, merchant)
  await asUser(db, owner, 'owner@example.com', merchant)
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: channels })])
  return owner
}

async function claim(db: Db, conversation: string, merchant?: string): Promise<{ lease?: string; skip?: string; context?: Record<string, unknown> }> {
  await asService(db, merchant)
  return value(db, `select public.ai_claim($1, 0)`, [conversation])
}

/** The assistant passes the chat to the team (its own hand-over), `secondsAgo` ago. */
async function handOver(db: Db, conversation: string, secondsAgo: number) {
  const c = await claim(db, conversation)
  await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [conversation, c.lease, JSON.stringify({
    status: 'REPLIED', answered_until: new Date().toISOString(), handover_reason: 'The question is not in the shop\'s answers', queue: 'UNREPLIED', handoff: true })])
  await asSystem(db)
  await db.query(`update public.ai_conversations set handover_at = $2 where conversation_id = $1`, [conversation, ago(secondsAgo)])
}

const state = (db: Db, conversation: string) =>
  one<{ queue: string; mode: string; due_at: string | null; resumed_at: string | null; memory: Record<string, unknown>; answered_until: string | null }>(
    db, `select queue, mode, due_at, resumed_at, memory, answered_until from public.ai_conversations where conversation_id = $1`, [conversation])

describe('the assistant cancels an order at the customer\'s word', () => {
  it('the chat\'s own pending order: cancelled, the stock given back, the reason on the order', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559101')
      await turnOn(db, [fb])
      const p = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 5 })
      const order = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 2 }], phone: '01711000701' })
      const m = await customerSays(db, fb, 'psid-c1', 'Cancel koren')
      await asSystem(db)
      await db.query(`update public.ai_conversations set verified_order_ids = array[$2::uuid] where conversation_id = $1`, [m.conversation_id, order.id])
      await asService(db)
      const out = await value<{ number: string; lock: string; stage: string }>(db, `select public.ai_cancel_order($1, $2, $3)`, [m.conversation_id, order.id, 'Cancel koren'])
      expect(out.lock).toBe('CANCELLED')
      await asSystem(db)
      expect(await value<string>(db, `select status::text from public.orders where id = $1`, [order.id])).toBe('CANCELLED')
      const note = await value<string>(db, `select string_agg(coalesce(message, ''), ' | ') from public.order_status_history where order_id = $1`, [order.id])
      expect(note).toContain('Cancelled by the AI assistant at the customer\'s request in the chat: "Cancel koren"')
      // A second ask answers the same (nothing breaks, nothing is cancelled twice).
      await asService(db)
      expect((await value<{ lock: string }>(db, `select public.ai_cancel_order($1, $2, $3)`, [m.conversation_id, order.id, 'cancel'])).lock).toBe('CANCELLED')
    }))

  it('never an order the customer did not prove is theirs, a printed one, or where the store does not allow changes', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559102')
      const owner = await turnOn(db, [fb])
      const p = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 5 })
      const mine = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01711000702' })
      const stranger = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01811000999' })
      const m = await customerSays(db, fb, 'psid-c2', 'cancel')
      await asSystem(db)
      await db.query(`update public.ai_conversations set verified_order_ids = array[$2::uuid] where conversation_id = $1`, [m.conversation_id, mine.id])
      // Someone else's order.
      await asService(db)
      await expectError(db, `select public.ai_cancel_order($1, $2, 'cancel')`, [m.conversation_id, stranger.id], /NOT_VERIFIED/)
      // Only the server may call it: a signed-in staff member cannot.
      await asUser(db, owner)
      await expectError(db, `select public.ai_cancel_order($1, $2, 'cancel')`, [m.conversation_id, mine.id], /permission denied|PERMISSION_DENIED/i)
      // Its label was printed: locked, whatever its status says.
      await asSystem(db)
      await db.query(`update public.orders set label_printed_at = now(), label_print_count = 1 where id = $1`, [mine.id])
      await asService(db)
      await expectError(db, `select public.ai_cancel_order($1, $2, 'cancel')`, [m.conversation_id, mine.id], /ORDER_LOCKED: PRINTED/)
      await asSystem(db)
      expect(await value<string>(db, `select status::text from public.orders where id = $1`, [mine.id])).not.toBe('CANCELLED')
      // The store does not let the assistant change orders: nothing is cancelled.
      await db.query(`update public.orders set label_printed_at = null, label_print_count = 0 where id = $1`, [mine.id])
      await asUser(db, owner)
      await db.query(`select public.ai_settings_save('{"can_change_orders": false}'::jsonb)`)
      await db.query(`select public.ai_training_publish(null, 'No changes by the assistant', null)`)
      await asService(db)
      await expectError(db, `select public.ai_cancel_order($1, $2, 'cancel')`, [m.conversation_id, mine.id], /NOT_ALLOWED|ORDER_LOCKED/)
    }))
})

describe('"Banglish + English" as a reply language', () => {
  it('saved by the store, refused when it is not a language', () =>
    inTx(async (db) => {
      await platform(db)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const v = await value<{ settings: { reply_language: string } }>(db, `select public.ai_settings_save('{"reply_language": "BANGLISH_EN"}'::jsonb)`)
      expect(v.settings.reply_language).toBe('BANGLISH_EN')
      await expectError(db, `select public.ai_settings_save('{"reply_language": "KLINGON"}'::jsonb)`, [], /VALIDATION|language/i)
    }))
})

describe('the hand-over timer: the assistant answers again when the team has not', () => {
  it('off by default; with the store\'s time passed, the chat is the assistant\'s again and its waiting message is answered', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559103')
      const owner = await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-t1', 'apnader warranty policy ki?', ago(3 * 3600))
      await handOver(db, m.conversation_id, 3 * 3600 - 20)
      expect(await state(db, m.conversation_id)).toMatchObject({ queue: 'UNREPLIED', mode: 'HUMAN' })

      // No time chosen: nothing comes back, however long it waits.
      await asService(db)
      expect(await value<number>(db, `select public.ai_resume_due()`)).toBe(0)

      // The store chooses 2 hours (a manager; a moderator may not).
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_resume_save(120)`, [], /PERMISSION_DENIED|permission/i)
      await asUser(db, owner)
      await expectError(db, `select public.ai_resume_save(5)`, [], /VALIDATION/)
      const saved = await value<{ settings: { resume_after_minutes: number } }>(db, `select public.ai_resume_save(120)`)
      expect(saved.settings.resume_after_minutes).toBe(120)

      // The every-minute job (run for this store) gives it back: the assistant's again, due now, the waiting message unanswered again.
      await asService(db)
      const due = await value<string[]>(db, `select public.ai_due_list(20)`)
      expect(due).toContain(m.conversation_id)
      await asSystem(db)
      const back = await state(db, m.conversation_id)
      expect(back).toMatchObject({ mode: 'AI', queue: 'UNREPLIED' })
      expect(back.memory).toHaveProperty('resumed')
      expect(back.resumed_at).not.toBeNull()
      // It may answer a message this old (older than 30 minutes) because the timer brought it back.
      const c = await claim(db, m.conversation_id)
      expect(c.lease).toBeTruthy()
      // It answers: the chat leaves Unreplied and no longer says "Needs a person".
      await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [m.conversation_id, c.lease, JSON.stringify({ status: 'REPLIED', answered_until: new Date().toISOString(), reply: 'Warranty 6 mash.', memory: {} })])
      await asSystem(db)
      expect(await state(db, m.conversation_id)).toMatchObject({ mode: 'AI', queue: 'ACTIVE' })
      expect(await value<boolean>(db, `select 'Needs a person' = any(coalesce(labels, '{}'::text[])) from public.inbox_conversations where id = $1`, [m.conversation_id])).toBe(false)
      // Once per hand-over: the job does not bring the same hand-over back again.
      await asService(db)
      expect(await value<number>(db, `select public.ai_resume_due()`)).toBe(0)
    }))

  it('not when a person took the chat over, not when the team answered, not before the time, not after Meta\'s 24 hours', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559104')
      const owner = await turnOn(db, [fb])
      await asUser(db, owner)
      await db.query(`select public.ai_resume_save(60)`)

      // Before the time.
      const early = await customerSays(db, fb, 'psid-t2', 'warranty?', ago(1800))
      await handOver(db, early.conversation_id, 1700)
      // The team answered since.
      const answered = await customerSays(db, fb, 'psid-t3', 'warranty?', ago(3 * 3600))
      await handOver(db, answered.conversation_id, 3 * 3600 - 20)
      await asSystem(db)
      await db.query(`insert into public.inbox_messages (merchant_id, conversation_id, direction, body, sent_by, status, created_at)
                      select merchant_id, id, 'OUT', 'Warranty 6 mash', $2, 'SENT', now() from public.inbox_conversations where id = $1`, [answered.conversation_id, owner])
      await db.query(`update public.ai_conversations set queue = 'UNREPLIED', mode = 'HUMAN' where conversation_id = $1`, [answered.conversation_id])
      // A person took it over.
      const taken = await customerSays(db, fb, 'psid-t4', 'warranty?', ago(3 * 3600))
      await handOver(db, taken.conversation_id, 3 * 3600 - 20)
      await asSystem(db)
      await db.query(`update public.ai_conversations set handover_by = $2 where conversation_id = $1`, [taken.conversation_id, owner])
      // The customer's last message is over 24 hours old: Meta would refuse the reply.
      const old = await customerSays(db, fb, 'psid-t5', 'warranty?', ago(30 * 3600))
      await handOver(db, old.conversation_id, 30 * 3600 - 20)

      await asService(db)
      expect(await value<number>(db, `select public.ai_resume_due()`)).toBe(0)
      await asSystem(db)
      for (const c of [early, answered, taken, old]) expect((await state(db, c.conversation_id)).mode).toBe('HUMAN')
    }))

  it('each store\'s own time: one store\'s 1 hour never brings back another store\'s chat', () =>
    inTx(async (db) => {
      await platform(db)
      const other = await createMerchant(db)
      const fbA = await channel(db, '5559105')
      const fbB = await channel(db, '5559106', other)
      const ownerA = await turnOn(db, [fbA])
      await turnOn(db, [fbB], other)
      await asUser(db, ownerA)
      await db.query(`select public.ai_resume_save(60)`)
      const a = await customerSays(db, fbA, 'psid-a', 'warranty?', ago(2 * 3600))
      await handOver(db, a.conversation_id, 2 * 3600 - 20)
      const b = await customerSays(db, fbB, 'psid-b', 'warranty?', ago(2 * 3600), other)
      const cb = await claim(db, b.conversation_id, other)
      await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [b.conversation_id, cb.lease, JSON.stringify({ status: 'REPLIED', answered_until: new Date().toISOString(), handover_reason: 'unknown', queue: 'UNREPLIED', handoff: true })])
      await asSystem(db, other)
      await db.query(`update public.ai_conversations set handover_at = $2 where conversation_id = $1`, [b.conversation_id, ago(2 * 3600 - 20)])

      // The job runs once per store, as that store: store A's run brings back store A's chat only.
      await asService(db)
      expect(await value<number>(db, `select public.ai_resume_due()`)).toBe(1)
      await asSystem(db)
      expect((await state(db, a.conversation_id)).mode).toBe('AI')
      await asService(db, other)
      expect(await value<number>(db, `select public.ai_resume_due()`)).toBe(0)
      await asSystem(db, other)
      // The other store never chose a time: its chat stays with its team.
      expect((await state(db, b.conversation_id)).mode).toBe('HUMAN')
    }))
})

describe('a run that stopped holds the chat for 75 seconds', () => {
  it('the lease', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559107')
      await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-l1', 'Yes')
      await claim(db, m.conversation_id)
      await asSystem(db)
      const seconds = await value<number>(db, `select extract(epoch from (lease_until - now()))::int from public.ai_conversations where conversation_id = $1`, [m.conversation_id])
      expect(seconds).toBeGreaterThan(60)
      expect(seconds).toBeLessThanOrEqual(75)
    }))
})

describe('AI Messaging is a feature Super Admin switches per store', () => {
  it('every plan has it; switched off for one store, that store\'s assistant stops and other stores go on', () =>
    inTx(async (db) => {
      await platform(db)
      const other = await createMerchant(db)
      const fbA = await channel(db, '5559108')
      const fbB = await channel(db, '5559109', other)
      const ownerA = await turnOn(db, [fbA])
      await turnOn(db, [fbB], other)
      await asSystem(db, null)
      // Since SQL 69 public Order Management plans have it only as an add-on; AI plans and hidden plans include it.
      expect(await value<number>(db, `select count(*)::int from public.plans
        where not coalesce((features ->> 'ai_messaging')::boolean, false) and not (product = 'ORDERS' and is_public)`)).toBe(0)
      await asUser(db, ownerA)
      expect(await value<{ allowed: boolean }>(db, `select public.ai_access()`)).toEqual({ allowed: true })

      // Super Admin switches it off for store A.
      const admin = await createPlatformStaff(db, 'SUPER_ADMIN')
      await asUser(db, admin, 'admin@example.com', null)
      await db.query(`select public.platform_merchant_feature_set('00000000-0000-4000-8000-000000000001', 'ai_messaging', false, 'Not paid for')`)

      await asUser(db, ownerA)
      expect(await value<{ allowed: boolean }>(db, `select public.ai_access()`)).toEqual({ allowed: false })
      // A new customer message in store A is not handled by the assistant; store B's is.
      await asService(db)
      const a = await value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({ channel_id: fbA, kind: 'MESSAGE', thread_key: 'psid-f1',
        customer: { external_id: 'psid-f1', name: 'A' }, message: { external_id: 'mf1', body: 'price koto?', created_at: ago(5) } })])
      expect(await value<{ handle: boolean; reason: string }>(db, `select public.ai_on_message($1, $2)`, [a.conversation_id, a.message_id])).toMatchObject({ handle: false, reason: 'FEATURE_OFF' })
      await asService(db, other)
      const b = await value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({ channel_id: fbB, kind: 'MESSAGE', thread_key: 'psid-f2',
        customer: { external_id: 'psid-f2', name: 'B' }, message: { external_id: 'mf2', body: 'price koto?', created_at: ago(5) } })])
      expect(await value<{ handle: boolean }>(db, `select public.ai_on_message($1, $2)`, [b.conversation_id, b.message_id])).toMatchObject({ handle: true })

      // Super Admin sees which stores may use it, and the failed answers across stores (the error only, no customer text).
      await asService(db, other)
      const cb = await value<{ lease: string }>(db, `select public.ai_claim($1, 0)`, [b.conversation_id])
      await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [b.conversation_id, cb.lease, JSON.stringify({ status: 'FAILED', error: 'Gemini: the key was refused', reply: 'secret customer words' })])
      await asUser(db, admin, 'admin@example.com', null)
      const health = await value<{ features: Record<string, boolean>; kinds: Array<{ error: string; count: number; stores: number }>; recent: Array<Record<string, unknown>>; waiting: Array<{ unreplied: number }> }>(
        db, `select public.platform_ai_health(7)`)
      expect(health.features['00000000-0000-4000-8000-000000000001']).toBe(false)
      expect(health.features[other]).toBe(true)
      expect(health.kinds[0]).toMatchObject({ error: 'Gemini: the key was refused', count: 1, stores: 1 })
      expect(JSON.stringify(health)).not.toContain('secret customer words')
      expect(JSON.stringify(health)).not.toContain('price koto?')
      // A store's own staff cannot read it.
      await asUser(db, ownerA)
      await expectError(db, `select public.platform_ai_health(7)`, [], /PERMISSION_DENIED|permission|platform/i)
    }))
})

describe('each store gets its own assistant: one store\'s setup is never read for another store', () => {
  it('two stores, two delivery charges, two notes: each chat\'s context holds only its own store\'s', () =>
    inTx(async (db) => {
      await platform(db)
      const other = await createMerchant(db)
      const fbA = await channel(db, '5559110')
      const fbB = await channel(db, '5559111', other)
      const ownerA = await turnOn(db, [fbA])
      const ownerB = await turnOn(db, [fbB], other)
      // Store A delivers for ৳80; store B for ৳120. Each has its own notes and its own approved answer.
      await asSystem(db)
      await db.query(`update public.delivery_zones set is_active = false where merchant_id = public.current_merchant_id()`)
      await db.query(`insert into public.delivery_zones (name, districts, areas, charge, return_charge, estimated_days, is_default, is_active, sort_order)
                      values ('Store A zone', '{}', '{}', 80, 0, '1-2', true, true, 1)`)
      await asSystem(db, other)
      await db.query(`update public.delivery_zones set is_active = false where merchant_id = public.current_merchant_id()`)
      await db.query(`insert into public.delivery_zones (name, districts, areas, charge, return_charge, estimated_days, is_default, is_active, sort_order)
                      values ('Store B zone', '{}', '{}', 120, 0, '2-3', true, true, 1)`)
      await asUser(db, ownerA)
      await db.query(`select public.ai_settings_save('{"shop_notes": "ALPHA-NOTE: we sell jewellery only"}'::jsonb)`)
      await db.query(`select public.ai_training_publish(null, 'A', null)`)
      await asUser(db, ownerB, 'b@example.com', other)
      await db.query(`select public.ai_settings_save('{"shop_notes": "BRAVO-NOTE: we sell gadgets only"}'::jsonb)`)
      await db.query(`select public.ai_training_publish(null, 'B', null)`)

      const a = await customerSays(db, fbA, 'psid-i1', 'delivery charge koto?')
      const b = await customerSays(db, fbB, 'psid-i2', 'delivery charge koto?', ago(10), other)
      const ctxA = JSON.stringify((await claim(db, a.conversation_id)).context)
      const ctxB = JSON.stringify((await claim(db, b.conversation_id, other)).context)
      expect(ctxA).toContain('ALPHA-NOTE')
      expect(ctxA).toContain('Store A zone')
      expect(ctxA).not.toContain('BRAVO-NOTE')
      expect(ctxA).not.toContain('Store B zone')
      expect(ctxB).toContain('BRAVO-NOTE')
      expect(ctxB).toContain('Store B zone')
      expect(ctxB).not.toContain('ALPHA-NOTE')
      expect(ctxB).not.toContain('Store A zone')
      // The server acting for store B cannot open store A's chat at all.
      await asService(db, other)
      const stolen = await value<{ skip?: string; context?: unknown } | null>(db, `select public.ai_claim($1, 0)`, [a.conversation_id])
      expect(stolen?.context ?? null).toBeNull()
    }))
})
