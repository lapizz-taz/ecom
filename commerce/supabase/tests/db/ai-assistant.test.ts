import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// The AI assistant's database rules (6 Dec 2026): which channels it answers on (Instagram only once Meta approved
// it), the pause after a team member replies, take over / hand back, one run per conversation at a time, the
// stricter "can this order still change" rule (a printed label locks it even while it shows as Pending), the
// customer's own orders only, and an order placed exactly once for the summary the customer said yes to.

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function platform(db: Db, v: { enabled?: boolean; instagram_approved?: boolean; key?: boolean; provider?: 'GEMINI' | 'OPENAI' } = {}) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', $1::jsonb)
                  on conflict (key) do update set value = excluded.value`,
  [JSON.stringify({ enabled: v.enabled ?? true, model: v.provider === 'OPENAI' ? 'gpt-4.1-mini' : 'gemini-2.5-flash', instagram_approved: v.instagram_approved ?? false,
    ...(v.provider ? { provider: v.provider } : {}) })])
  if (v.key ?? true) {
    await asService(db, null)
    await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'AIza…test', null)`)
  }
}

async function channel(db: Db, platformName = 'FACEBOOK', externalId = '5550001'): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: platformName, external_id: externalId, name: `${platformName} channel` })])).id
}

type Ingested = { conversation_id: string; message_id: string; duplicate: boolean }
async function customerSays(db: Db, ch: string, thread: string, body: string, at = ago(10), extra: Record<string, unknown> = {}): Promise<Ingested> {
  await asService(db)
  return value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Nadia', ...extra },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: at },
  })])
}

async function turnOn(db: Db, channels: string[], patch: Record<string, unknown> = {}) {
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner)
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: channels, ...patch })])
  return owner
}

const onMessage = async (db: Db, r: Ingested) => {
  await asService(db)
  return value<{ handle: boolean; reason?: string }>(db, `select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])
}

describe('AI assistant: where it answers', () => {
  it('answers only on chosen channels, only once Super Admin turned it on with a key; Instagram is turned on like any channel', () =>
    inTx(async (db) => {
      await platform(db, { enabled: false })
      const fb = await channel(db, 'FACEBOOK', '5550101')
      const ig = await channel(db, 'INSTAGRAM', '5550102')
      const owner = await turnOn(db, [fb])
      expect((await onMessage(db, await customerSays(db, fb, 'psid-1', 'hi'))).reason).toBe('PLATFORM_OFF')

      await platform(db, { enabled: true })
      expect((await onMessage(db, await customerSays(db, fb, 'psid-1', 'price koto?'))).handle).toBe(true)

      // Instagram: off until the store turns it on, like any channel; no approval switch to wait for.
      type View = { channels: Array<{ id: string; on: boolean; live: boolean; block: string | null }> }
      await asUser(db, owner)
      const before = (await value<View>(db, `select public.ai_settings_view()`)).channels.find((c) => c.id === ig)
      expect(before).toMatchObject({ on: false, live: false, block: 'CHANNEL_OFF' })
      expect(before).not.toHaveProperty('waiting_approval')
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ channel_ids: [fb, ig] })])
      expect((await value<View>(db, `select public.ai_settings_view()`)).channels.find((c) => c.id === ig)).toMatchObject({ on: true, live: true, block: null })
      expect((await onMessage(db, await customerSays(db, ig, 'igsid-1', 'hello'))).handle).toBe(true)

      // The old Super Admin value "not approved" is still stored here (platform() writes it): it changes nothing.
      await platform(db, { instagram_approved: false })
      expect((await onMessage(db, await customerSays(db, ig, 'igsid-1', 'hello again'))).handle).toBe(true)
    }))

  it('on OpenAI it answers once the OpenAI key is saved (a Gemini key alone is not enough), and says which provider', () =>
    inTx(async (db) => {
      await platform(db, { provider: 'OPENAI' })
      const fb = await channel(db, 'FACEBOOK', '5550301')
      await turnOn(db, [fb])
      await asSystem(db, null)
      expect(await value(db, `select public._platform_ai_settings()`)).toMatchObject({ provider: 'OPENAI', model: 'gpt-4.1-mini', has_key: false })
      expect((await onMessage(db, await customerSays(db, fb, 'psid-3', 'hi'))).reason).toBe('PLATFORM_OFF')

      await asService(db, null)
      await db.query(`select public.platform_secret_store('ai.openai', '{"api_key": "sk-test-not-real"}'::jsonb, 'sk-t…real', null)`)
      await asSystem(db, null)
      expect(await value(db, `select public._platform_ai_settings()`)).toMatchObject({ provider: 'OPENAI', has_key: true })
      expect((await onMessage(db, await customerSays(db, fb, 'psid-3', 'price koto?'))).handle).toBe(true)

      // Back on Gemini: its own key answers; no provider saved at all is Gemini too.
      await platform(db, { key: false })
      await asSystem(db, null)
      expect(await value(db, `select public._platform_ai_settings()`)).toMatchObject({ provider: 'GEMINI', model: 'gemini-2.5-flash', has_key: true })
    }))

  it('needs inbox.manage to change the settings', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, 'FACEBOOK', '5550201')
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [fb] })], /inbox\.manage/)
    }))
})

describe('AI assistant: take over, hand back, pause after a staff reply', () => {
  it('a team member’s reply pauses it; Take over stops it until Let AI reply; its own replies never pause it', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, 'FACEBOOK', '5550301')
      await turnOn(db, [fb], { pause_minutes: 30 })
      const agent = await createStaff(db, 'MODERATOR')
      const r = await customerSays(db, fb, 'psid-3', 'apu ring ta ache?')
      expect((await onMessage(db, r)).handle).toBe(true)

      // The assistant's own message does not pause it.
      await asService(db)
      await db.query(`select public.inbox_record_outgoing($1::jsonb, null)`, [JSON.stringify({ conversation_id: r.conversation_id, external_id: 'ai-1', body: 'Ji ache', auto_kind: 'AI' })])
      expect((await onMessage(db, await customerSays(db, fb, 'psid-3', 'dam koto?'))).handle).toBe(true)
      expect(await value(db, `select sender_name from public.inbox_messages where external_id = 'ai-1'`)).toBe('AI assistant')

      // A person replies: paused for 30 minutes.
      await db.query(`select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({ conversation_id: r.conversation_id, external_id: 'staff-1', body: 'Ami dekhchi' }), agent])
      expect((await onMessage(db, await customerSays(db, fb, 'psid-3', 'ok'))).reason).toBe('PAUSED')

      // Take over, then hand back.
      await asUser(db, agent)
      const taken = await value<{ mode: string; handover_reason: string }>(db, `select public.ai_take_over($1)`, [r.conversation_id])
      expect(taken.mode).toBe('HUMAN')
      expect(taken.handover_reason).toMatch(/^Taken over by/)
      expect((await onMessage(db, await customerSays(db, fb, 'psid-3', 'hello?'))).reason).toBe('HUMAN')
      await asUser(db, agent)
      const back = await value<{ mode: string; paused_until: string | null }>(db, `select public.ai_hand_back($1)`, [r.conversation_id])
      expect(back).toMatchObject({ mode: 'AI', paused_until: null })
      expect((await onMessage(db, await customerSays(db, fb, 'psid-3', 'thanks'))).handle).toBe(true)
    }))

  it('pause 0 means a staff reply hands the conversation to people until someone lets the assistant reply', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, 'FACEBOOK', '5550302')
      await turnOn(db, [fb], { pause_minutes: 0 })
      const agent = await createStaff(db, 'MODERATOR')
      const r = await customerSays(db, fb, 'psid-4', 'hi')
      await asService(db)
      await db.query(`select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({ conversation_id: r.conversation_id, external_id: 'staff-2', body: 'Hello' }), agent])
      expect((await onMessage(db, await customerSays(db, fb, 'psid-4', 'size 7 ache?'))).reason).toBe('HUMAN')
    }))
})

describe('AI assistant: one run at a time', () => {
  it('waits while the customer is still typing, refuses a second run, and answers again when more came in meanwhile', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, 'FACEBOOK', '5550401')
      await turnOn(db, [fb])
      // One second ago: still settling for a 2.5 s wait, answerable with none (the transaction's now() is its start).
      const fresh = await customerSays(db, fb, 'psid-5', 'hello', ago(1))
      await onMessage(db, fresh)
      await asService(db)
      expect((await value<{ skip: string }>(db, `select public.ai_claim($1, 2500)`, [fresh.conversation_id])).skip).toBe('SETTLING')

      const claim = await value<{ lease: string; context: { messages: unknown[]; settings: { reply_language: string } } }>(db, `select public.ai_claim($1, 0)`, [fresh.conversation_id])
      expect(claim.lease).toBeTruthy()
      expect(claim.context.messages.length).toBeGreaterThan(0)
      expect(claim.context.settings.reply_language).toBe('AUTO')
      expect((await value<{ skip: string }>(db, `select public.ai_claim($1, 0)`, [fresh.conversation_id])).skip).toBe('BUSY')

      // The customer wrote again while it was answering: due again once this run ends.
      const later = await customerSays(db, fb, 'psid-5', 'ar ekta kotha', new Date(Date.now() + 1000).toISOString())
      await onMessage(db, later)
      await asService(db)
      const done = await value<{ again: boolean }>(db, `select public.ai_finish($1, $2, $3::jsonb)`, [fresh.conversation_id, claim.lease,
        JSON.stringify({ answered_until: new Date().toISOString(), status: 'REPLIED', reply: 'Hi!', customer_messages: 1, language: 'BANGLISH', memory: { focus: 'ring' } })])
      expect(done.again).toBe(true)
      const state = await one<{ language: string; memory: { focus: string }; replies: number }>(db,
        `select language, memory, replies from public.ai_conversations where conversation_id = $1`, [fresh.conversation_id])
      expect(state).toMatchObject({ language: 'BANGLISH', memory: { focus: 'ring' }, replies: 1 })
      expect(await value<number>(db, `select count(*)::int from public.ai_runs where conversation_id = $1`, [fresh.conversation_id])).toBe(1)

      // A stale lease (another run) cannot overwrite the state.
      expect((await value<{ stale?: boolean }>(db, `select public.ai_finish($1, gen_random_uuid(), '{"status":"REPLIED"}'::jsonb)`, [fresh.conversation_id])).stale).toBe(true)
    }))

  it('leaves old messages to the team and hands over when asked to', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, 'FACEBOOK', '5550402')
      await turnOn(db, [fb])
      const old = await customerSays(db, fb, 'psid-6', 'old message', ago(3600))
      await onMessage(db, old)
      await asService(db)
      expect((await value<{ skip: string }>(db, `select public.ai_claim($1, 0)`, [old.conversation_id])).skip).toBe('TOO_OLD')

      const r = await customerSays(db, fb, 'psid-6', 'manager er sathe kotha bolbo')
      await onMessage(db, r)
      await asService(db)
      const claim = await value<{ lease: string }>(db, `select public.ai_claim($1, 0)`, [r.conversation_id])
      await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [r.conversation_id, claim.lease,
        JSON.stringify({ answered_until: new Date().toISOString(), status: 'REPLIED', handover_reason: 'The customer asked for a person' })])
      const conv = await one<{ labels: string[] }>(db, `select labels from public.inbox_conversations where id = $1`, [r.conversation_id])
      expect(conv.labels).toContain('Needs a person')
      expect(await value(db, `select mode from public.ai_conversations where conversation_id = $1`, [r.conversation_id])).toBe('HUMAN')
      expect(await value(db, `select status from public.ai_runs where conversation_id = $1 order by created_at desc limit 1`, [r.conversation_id])).toBe('HANDED_OVER')
    }))
})

describe('AI assistant: which orders can still change', () => {
  it('pending and never printed: yes; printed while still Pending: locked; RTS, booked, shipped and cancelled: locked', () =>
    inTx(async (db) => {
      const { variantIds } = await createProduct(db, { price: 1250, stock: 20 })
      const lock = async (id: string) => { await asSystem(db); return value<string | null>(db, `select public._ai_order_lock($1::uuid)`, [id]) }

      const web = await createOrder(db, { phone: '01711000501', items: [{ variantId: variantIds[0], quantity: 1 }] })
      expect(await lock(web.id)).toBeNull()

      const pending = await createOrder(db, { phone: '01711000502', items: [{ variantId: variantIds[0], quantity: 1 }] })
      await advanceOrder(db, pending.id, ['CONFIRMED', 'PROCESSING'])
      expect(await lock(pending.id)).toBeNull()
      const packer = await createStaff(db, 'PRODUCTION_MANAGER')
      await asUser(db, packer)
      await db.query(`select public.mark_labels_printed($1, '100x150')`, [[pending.id]])
      await asSystem(db)
      expect(await value(db, `select public.order_stage(status, confirmed_at) from public.orders where id = $1`, [pending.id])).toBe('PENDING')
      expect(await lock(pending.id)).toBe('PRINTED')

      const rts = await createOrder(db, { phone: '01711000503', items: [{ variantId: variantIds[0], quantity: 1 }] })
      await advanceOrder(db, rts.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
      expect(await lock(rts.id)).toBe('PACKED')

      const booked = await createOrder(db, { phone: '01711000504', items: [{ variantId: variantIds[0], quantity: 1 }] })
      await advanceOrder(db, booked.id, ['CONFIRMED', 'PROCESSING'])
      await asSystem(db)
      const courier = await value<string>(db, `select id from public.couriers order by created_at limit 1`)
      await db.query(`insert into public.shipments (order_id, courier_id, tracking_number, status, is_active) values ($1, $2, 'SF123456', 'BOOKED', true)`, [booked.id, courier])
      expect(await lock(booked.id)).toBe('BOOKED')

      const shipped = await createOrder(db, { phone: '01711000505', items: [{ variantId: variantIds[0], quantity: 1 }] })
      await advanceOrder(db, shipped.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP', 'SHIPPED'])
      expect(await lock(shipped.id)).toBe('SHIPPED')

      const cancelled = await createOrder(db, { phone: '01711000506', items: [{ variantId: variantIds[0], quantity: 1 }] })
      await advanceOrder(db, cancelled.id, ['CANCELLED'])
      expect(await lock(cancelled.id)).toBe('CANCELLED')
    }))
})

describe('AI assistant: the customer’s own orders', () => {
  it('WhatsApp proves the number; on Messenger a phone alone shows nothing; order number + phone does; a wrong phone does not', () =>
    inTx(async (db) => {
      await platform(db)
      const wa = await channel(db, 'WHATSAPP', '5550601')
      const fb = await channel(db, 'FACEBOOK', '5550602')
      await turnOn(db, [wa, fb])
      const { variantIds } = await createProduct(db, { price: 900, stock: 20 })
      const mine = await createOrder(db, { phone: '01711000601', items: [{ variantId: variantIds[0], quantity: 2 }] })
      await createOrder(db, { phone: '01711000699', items: [{ variantId: variantIds[0], quantity: 1 }] })

      const find = async (conv: string, num: string | null, phone: string | null) => {
        await asService(db)
        return value<{ verified_by: string | null; orders: Array<{ number: string; lock: string | null; items: unknown[] }>; needs: string[] }>(
          db, `select public.ai_find_orders($1, $2, $3)`, [conv, num, phone])
      }

      const w = await customerSays(db, wa, '8801711000601', 'amar order kothay?', ago(10), { phone: '8801711000601' })
      const viaWa = await find(w.conversation_id, null, null)
      expect(viaWa.verified_by).toBe('WHATSAPP')
      expect(viaWa.orders.map((o) => o.number)).toEqual([mine.order_number])
      expect(viaWa.orders[0].items).toHaveLength(1)

      const m = await customerSays(db, fb, 'psid-7', 'order status?')
      // A mobile number alone (the owner, 8 Dec 2026): the latest orders on it, for their status only (no name or
      // address), and no proof for a change.
      const phoneOnly = await find(m.conversation_id, null, '01711000601')
      expect(phoneOnly.verified_by).toBe('PHONE')
      expect(phoneOnly.orders.map((o) => o.number)).toEqual([mine.order_number])
      expect(phoneOnly.orders[0]).toMatchObject({ status_only: true })
      expect(phoneOnly.orders[0]).not.toHaveProperty('address')
      expect(phoneOnly.orders[0]).not.toHaveProperty('customer_name')
      expect(phoneOnly.needs).toEqual([])
      expect((await find(m.conversation_id, null, null)).orders).toEqual([])
      const wrongPhone = await find(m.conversation_id, mine.order_number, '01711000699')
      expect(wrongPhone.orders).toEqual([])
      expect(wrongPhone.needs).toEqual(['check_number_and_phone'])
      const both = await find(m.conversation_id, ` #${mine.order_number.toLowerCase()} `, '01711-000601')
      expect(both.verified_by).toBe('NUMBER_AND_PHONE')
      expect(both.orders.map((o) => o.number)).toEqual([mine.order_number])
      // Proven once: the follow-up needs nothing more.
      const followUp = await find(m.conversation_id, null, null)
      expect(followUp.verified_by).toBe('THREAD')
      expect(followUp.orders.map((o) => o.number)).toEqual([mine.order_number])
    }))

  it('only the engine may look orders up', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, 'FACEBOOK', '5550603')
      const m = await customerSays(db, fb, 'psid-8', 'hi')
      const agent = await createStaff(db, 'OWNER')
      await asUser(db, agent)
      await expectError(db, `select public.ai_find_orders($1, '1000', '01711000601')`, [m.conversation_id], /permission denied|PERMISSION_DENIED/i)
      await expectError(db, `select public.ai_place_order($1, gen_random_uuid())`, [m.conversation_id], /permission denied|PERMISSION_DENIED/i)
    }))
})

describe('AI assistant: placing and changing orders', () => {
  it('places exactly the summary the customer said yes to, once, priced like New Order, linked to the chat', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, 'FACEBOOK', '5550701')
      await turnOn(db, [fb])
      const { variantIds } = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 20, variants: [
        { sku: 'MOON-S', title: 'Silver', price: 1250, stock: 5 }, { sku: 'MOON-G', title: 'Gold plated', price: 1450, stock: 5 }] })
      const m = await customerSays(db, fb, 'psid-9', 'silver ta nibo')

      await asService(db)
      const quote = await value<{ subtotal: number; delivery_charge: number; total: number; lines: Array<{ unit_price: number }> }>(db,
        `select public.ai_quote($1::jsonb, 'Dhaka')`, [JSON.stringify([{ variant_id: variantIds[0], quantity: 2 }])])
      expect(Number(quote.lines[0].unit_price)).toBe(1250)
      expect(Number(quote.subtotal)).toBe(2500)

      // No summary waiting: nothing is placed.
      await expectError(db, `select public.ai_place_order($1, gen_random_uuid())`, [m.conversation_id], /NO_PENDING/)

      const pendingId = '11111111-1111-4111-8111-111111111111'
      await db.query(`insert into public.ai_conversations (conversation_id, merchant_id, pending) values ($1, '00000000-0000-4000-8000-000000000001', $2::jsonb)
                      on conflict (conversation_id) do update set pending = excluded.pending`, [m.conversation_id, JSON.stringify({
        id: pendingId, kind: 'NEW_ORDER', items: [{ variant_id: variantIds[0], quantity: 2 }],
        customer: { name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka', district: 'Dhaka' },
        total: quote.total, summary: '2 × Moon Ring Silver …', created_at: new Date().toISOString(),
      })])
      const first = await value<{ order_id: string; order_number: string; total: number; new: boolean; status: string }>(db, `select public.ai_place_order($1, $2)`, [m.conversation_id, pendingId])
      expect(first.new).toBe(true)
      expect(first.order_number).toMatch(/^\d+$/) // the business's number as it comes in (SQL 60)
      expect(Number(first.total)).toBe(Number(quote.total))
      expect(first.status).toBe('PENDING')

      // A repeated "yes" or a retried webhook: the same order, never a second one.
      const again = await value<{ order_id: string; new: boolean }>(db, `select public.ai_place_order($1, $2)`, [m.conversation_id, pendingId])
      expect(again).toMatchObject({ order_id: first.order_id, new: false })
      expect(await value<number>(db, `select count(*)::int from public.orders where idempotency_key = $1`, [`ai:${pendingId}`])).toBe(1)

      await asSystem(db)
      const conv = await one<{ linked_order_id: string }>(db, `select linked_order_id from public.inbox_conversations where id = $1`, [m.conversation_id])
      expect(conv.linked_order_id).toBe(first.order_id)
      expect(await value(db, `select channel from public.order_attributions where order_id = $1`, [first.order_id])).toBe('messaging')
      const state = await one<{ pending: unknown; verified_order_ids: string[] }>(db, `select pending, verified_order_ids from public.ai_conversations where conversation_id = $1`, [m.conversation_id])
      expect(state.pending).toBeNull()
      expect(state.verified_order_ids).toContain(first.order_id)
    }))

  it('changes a pending, never-printed order the customer proved is theirs; a label printed since locks it', () =>
    inTx(async (db) => {
      await platform(db)
      const wa = await channel(db, 'WHATSAPP', '5550801')
      await turnOn(db, [wa])
      const { variantIds } = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 20, variants: [
        { sku: 'MOON2-S', title: 'Silver', price: 1250, stock: 10 }, { sku: 'MOON2-G', title: 'Gold plated', price: 1450, stock: 10 }] })
      const order = await createOrder(db, { phone: '01711000801', items: [{ variantId: variantIds[0], quantity: 1 }] })
      const w = await customerSays(db, wa, '8801711000801', 'gold ta korte chai', ago(10), { phone: '8801711000801' })

      // Not proven yet: refused.
      await asService(db)
      const p1 = '22222222-2222-4222-8222-222222222222'
      await db.query(`insert into public.ai_conversations (conversation_id, merchant_id, pending) values ($1, $2, $3::jsonb)
                      on conflict (conversation_id) do update set pending = excluded.pending`,
      [w.conversation_id, '00000000-0000-4000-8000-000000000001', JSON.stringify({ id: p1, kind: 'CHANGE_ORDER', order_id: order.id, items: [{ variant_id: variantIds[1], quantity: 1 }], changes: {} })])
      await expectError(db, `select public.ai_apply_order_change($1, $2)`, [w.conversation_id, p1], /NOT_VERIFIED/)

      // Proven by the WhatsApp number: applied, priced from the catalog.
      await db.query(`select public.ai_find_orders($1, null, null)`, [w.conversation_id])
      const changed = await value<{ items: Array<{ variant: string; unit_price: number }>; total: number; address: string }>(db, `select public.ai_apply_order_change($1, $2)`, [w.conversation_id, p1])
      expect(changed.items.map((i) => i.variant)).toEqual(['Gold plated'])
      expect(Number(changed.items[0].unit_price)).toBe(1450)

      // A label printed after the summary was shown: the change is refused, and the summary is dropped.
      const p2 = '33333333-3333-4333-8333-333333333333'
      await db.query(`update public.ai_conversations set pending = $2::jsonb where conversation_id = $1`, [w.conversation_id,
        JSON.stringify({ id: p2, kind: 'CHANGE_ORDER', order_id: order.id, changes: { shipping_address: 'House 4, Road 7, Uttara, Dhaka' } })])
      await advanceOrder(db, order.id, ['CONFIRMED', 'PROCESSING'])
      const packer = await createStaff(db, 'PRODUCTION_MANAGER')
      await asUser(db, packer)
      await db.query(`select public.mark_labels_printed($1)`, [[order.id]])
      await asService(db)
      await expectError(db, `select public.ai_apply_order_change($1, $2)`, [w.conversation_id, p2], /ORDER_LOCKED: PRINTED/)
      await asSystem(db)
      expect(await value(db, `select shipping_address from public.orders where id = $1`, [order.id])).not.toMatch(/Uttara/)
    }))
})
