import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, inTx, one, value } from '../support/db'
import { createProduct, createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// SQL 11 (9 Dec 2026, from the owner's live screenshots): AI replies can be turned on again after a Page is connected
// again; Unreplied says why a chat waits and is cleared only by an answer; a "still checking" reply leaves it there; a
// reply Meta did not confirm is not sent twice; a queued photo is not sent after a take-over or a new customer message;
// each colour's own photo.

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function platform(db: Db) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', '{"enabled": true, "model": "gemini-3.5-flash-lite"}'::jsonb)
                  on conflict (key) do update set value = excluded.value`)
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'test…key', null)`)
}

async function channel(db: Db, externalId: string, platformName = 'FACEBOOK'): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: platformName, external_id: externalId, name: 'Sonar Page' })])).id
}

type Ingested = { conversation_id: string; message_id: string }
async function customerSays(db: Db, ch: string, thread: string, body: string, at = ago(10)): Promise<Ingested> {
  await asService(db)
  const r = await value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Mahabuba' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: at },
  })])
  await db.query(`select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])
  return r
}

async function turnOn(db: Db, channels: string[]) {
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner)
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: channels })])
  return owner
}

type State = { queue: string; mode: string; unreplied_reason: string | null; due_at: string | null; attempts: number; answered_until: string | null }
const state = async (db: Db, conversation: string) => {
  await asSystem(db)
  return one<State>(db, `select queue, mode, unreplied_reason, due_at, attempts, answered_until from public.ai_conversations where conversation_id = $1`, [conversation])
}
async function claim(db: Db, conversation: string): Promise<{ lease?: string; skip?: string; last_customer_at?: string }> {
  await asService(db)
  return value(db, `select public.ai_claim($1, 0)`, [conversation])
}
const finish = async (db: Db, conversation: string, lease: string | undefined, p: Record<string, unknown>) => {
  await asService(db)
  return value<{ again?: boolean; queue?: string }>(db, `select public.ai_finish($1, $2, $3::jsonb)`, [conversation, lease, JSON.stringify(p)])
}
/** A reply the team sent from the inbox. */
async function teamReplies(db: Db, conversation: string, actor: string, body: string, extra: Record<string, unknown> = {}) {
  await asService(db)
  await db.query(`select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({ conversation_id: conversation, body, external_id: `out-${Math.random().toString(36).slice(2)}`, ...extra }), actor])
}

describe('AI replies after a Page is connected again', () => {
  it('the live case: the Page was removed and connected again; the settings save again and the new connection can be turned on', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559101')
      const ig = await channel(db, '5559102', 'INSTAGRAM')
      const owner = await turnOn(db, [fb, ig])
      // Removed from the store, then connected again: a new connection (a new id) for the same Page.
      await asService(db)
      const removed = await value<{ removed: boolean }>(db, `select public.inbox_channel_remove($1, null)`, [fb])
      expect(removed.removed).toBe(true)
      await asSystem(db)
      // Removing it took it out of the assistant's settings.
      expect((await one<{ channel_ids: string[] }>(db, `select channel_ids from public.ai_settings`)).channel_ids).toEqual([ig])
      const again = await channel(db, '5559101')
      expect(again).not.toBe(fb)
      // The screen still holds the old id beside the new one (the owner's toast: "a chosen channel is not connected to
      // this store"): the old one is left out, the save goes through, and it stays saved.
      await asUser(db, owner)
      const view = await value<{ settings: { channel_ids: string[] }; channels: Array<{ id: string; on: boolean }> }>(db, `select public.ai_settings_save($1::jsonb)`,
        [JSON.stringify({ channel_ids: [fb, ig, again] })])
      expect([...view.settings.channel_ids].sort()).toEqual([ig, again].sort())
      expect(view.channels.find((c) => c.id === again)?.on).toBe(true)
      const reread = await value<{ settings: { channel_ids: string[] } }>(db, `select public.ai_settings_view()`)
      expect([...reread.settings.channel_ids].sort()).toEqual([ig, again].sort())
      // And a customer on the new connection is answered.
      const m = await customerSays(db, again, 'psid-r1', 'hello')
      expect((await claim(db, m.conversation_id)).lease).toBeTruthy()
    }))

  it('a settings row that already points at a removed connection is cleaned when SQL 11 runs', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559111')
      await turnOn(db, [fb])
      await asSystem(db)
      // As the live store was left by the older remove (the id stayed in the settings).
      await db.query(`update public.ai_settings set channel_ids = channel_ids || $1::uuid`, ['00000000-0000-4000-8000-000000000001'])
      await db.query(`update public.ai_settings s set channel_ids = coalesce(array(select x from unnest(s.channel_ids) x
          where exists (select 1 from public.inbox_channels c where c.id = x and c.merchant_id = s.merchant_id)), '{}'::uuid[])
        where exists (select 1 from unnest(s.channel_ids) x where not exists (select 1 from public.inbox_channels c where c.id = x and c.merchant_id = s.merchant_id))`)
      expect((await one<{ channel_ids: string[] }>(db, `select channel_ids from public.ai_settings`)).channel_ids).toEqual([fb])
    }))

  it('a disconnected channel no longer blocks every save, and keeps its switch for when it is connected again', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559121')
      const owner = await turnOn(db, [fb])
      await asService(db)
      await db.query(`select public.inbox_channel_status($1, 'DISCONNECTED', null)`, [fb])
      // Any save (the reply language here) failed before with "a chosen channel is not connected to this store".
      await asUser(db, owner)
      const view = await value<{ settings: { reply_language: string; channel_ids: string[] } }>(db, `select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ reply_language: 'BANGLISH', channel_ids: [fb] })])
      expect(view.settings).toMatchObject({ reply_language: 'BANGLISH', channel_ids: [fb] })
      // Disconnected: it answers nothing.
      const m = await customerSays(db, fb, 'psid-d1', 'hello')
      expect((await claim(db, m.conversation_id)).skip).toBeTruthy()
      // Connected again (the same Page): the same connection, its chats, and AI replies on without touching the switch.
      const same = await channel(db, '5559121')
      expect(same).toBe(fb)
      const m2 = await customerSays(db, fb, 'psid-d1', 'hello?', ago(5))
      expect(m2.conversation_id).toBe(m.conversation_id)
      expect((await claim(db, m2.conversation_id)).lease).toBeTruthy()
    }))
})

describe('Unreplied says why, and only an answer clears it', () => {
  it('each failure has its own start: the AI model, Meta refusing the send, a send Meta did not confirm, no answer in the store', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559201')
      await turnOn(db, [fb])
      // The AI model failed: tried again by itself.
      const a = await customerSays(db, fb, 'psid-a', 'price koto?')
      await finish(db, a.conversation_id, (await claim(db, a.conversation_id)).lease, { status: 'FAILED', error: 'Gemini is busy' })
      const ai = await state(db, a.conversation_id)
      expect(ai).toMatchObject({ queue: 'UNREPLIED', mode: 'AI', unreplied_reason: 'AI generation failed: Gemini is busy' })
      expect(ai.due_at).not.toBeNull()
      // Meta refused the send (the Page is restricted): no retry, the messages count as handled for the assistant.
      const b = await customerSays(db, fb, 'psid-b', 'web link din')
      const cb = await claim(db, b.conversation_id)
      await finish(db, b.conversation_id, cb.lease, { status: 'FAILED', kind: 'SEND_FAILED', final: true, answered_until: cb.last_customer_at,
        error: 'Meta has temporarily stopped this Page from sending messages [HTTP 400, code 10, subcode 2018300, trace AxYz]' })
      const sent = await state(db, b.conversation_id)
      expect(sent.unreplied_reason).toBe('Meta send failed: Meta has temporarily stopped this Page from sending messages [HTTP 400, code 10, subcode 2018300, trace AxYz]')
      expect(sent.due_at).toBeNull()
      expect(sent.answered_until).not.toBeNull()
      // The run then hands it to the team with the same reason.
      await asService(db)
      await db.query(`select public.ai_handover($1, $2)`, [b.conversation_id, 'Meta send failed: Meta has temporarily stopped this Page from sending messages'])
      expect(await state(db, b.conversation_id)).toMatchObject({ queue: 'UNREPLIED', mode: 'HUMAN', unreplied_reason: 'Meta send failed: Meta has temporarily stopped this Page from sending messages' })
      // The assistant has no answer (its hand_over): needs a person's answer.
      const c = await customerSays(db, fb, 'psid-c', 'wholesale den?')
      const cc = await claim(db, c.conversation_id)
      await finish(db, c.conversation_id, cc.lease, { status: 'REPLIED', answered_until: cc.last_customer_at, queue: 'UNREPLIED', handoff: true, handover_reason: 'Wholesale prices are not in the store' })
      expect(await state(db, c.conversation_id)).toMatchObject({ queue: 'UNREPLIED', mode: 'HUMAN', unreplied_reason: 'Needs staff answer: Wholesale prices are not in the store' })
      // The helper keeps a reason that already says what happened.
      await asSystem(db)
      expect(await value(db, `select public._ai_reason('UNCONFIRMED', 'timeout')`)).toBe('Delivery unconfirmed: timeout')
      expect(await value(db, `select public._ai_reason('AI_FAILED', 'Meta send failed: x')`)).toBe('Meta send failed: x')
      expect(await value(db, `select public._ai_reason(null, null)`)).toBe('Needs staff answer')
    }))

  it('"let me check" from the team leaves the question in Unreplied; the answer clears it; a failed reply does not', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559211')
      const owner = await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-h', 'wholesale den?')
      const c = await claim(db, m.conversation_id)
      await finish(db, m.conversation_id, c.lease, { status: 'REPLIED', answered_until: c.last_customer_at, queue: 'UNREPLIED', handoff: true, handover_reason: 'Wholesale prices are not in the store' })
      // A reply that failed to send clears nothing.
      await asService(db)
      await db.query(`select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({ conversation_id: m.conversation_id, body: 'jeu', error: 'Meta refused' }), owner])
      expect((await state(db, m.conversation_id)).queue).toBe('UNREPLIED')
      // "Let me check": sent as a holding reply.
      await teamReplies(db, m.conversation_id, owner, 'Ektu dekhe janacchi apu', { holding: true })
      expect((await state(db, m.conversation_id)).queue).toBe('UNREPLIED')
      await asSystem(db)
      expect(await one(db, `select holding, status from public.inbox_messages where conversation_id = $1 and body = 'Ektu dekhe janacchi apu'`, [m.conversation_id])).toEqual({ holding: true, status: 'SENT' })
      // The customer is still marked as waiting on the conversation.
      expect((await one<{ awaiting_since: string | null }>(db, `select awaiting_since from public.inbox_conversations where id = $1`, [m.conversation_id])).awaiting_since).not.toBeNull()
      // The real answer clears it.
      await teamReplies(db, m.conversation_id, owner, 'Wholesale e 10 pcs er upore 15% kom.')
      expect((await state(db, m.conversation_id)).queue).toBe('RESOLVED')
    }))

  it('a new customer message does not take a chat out of Unreplied; a late answer to the older message does not clear the newer question', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559221')
      await turnOn(db, [fb])
      const m1 = await customerSays(db, fb, 'psid-n', 'price koto?', ago(60))
      const c1 = await claim(db, m1.conversation_id)
      await finish(db, m1.conversation_id, c1.lease, { status: 'FAILED', error: 'Gemini is busy' })
      expect((await state(db, m1.conversation_id)).queue).toBe('UNREPLIED')
      // The retry starts (it holds the first message only)...
      const c2 = await claim(db, m1.conversation_id)
      expect(c2.lease).toBeTruthy()
      // ...and the customer asks something new while it runs. Before, that alone moved the chat to Active.
      await customerSays(db, fb, 'psid-n', 'delivery charge koto?', ago(1))
      expect((await state(db, m1.conversation_id)).queue).toBe('UNREPLIED')
      // The late answer covers the first message only: the chat stays in Unreplied, and is due again for the new one.
      const late = await finish(db, m1.conversation_id, c2.lease, { status: 'REPLIED', answered_until: c2.last_customer_at, reply: 'Dam ৳690' })
      expect(late).toMatchObject({ again: true, queue: 'UNREPLIED' })
      // Answering the newer question clears it.
      const c3 = await claim(db, m1.conversation_id)
      const done = await finish(db, m1.conversation_id, c3.lease, { status: 'REPLIED', answered_until: c3.last_customer_at, reply: 'Dhakar vitore ৳60' })
      expect(done).toMatchObject({ again: false, queue: 'ACTIVE' })
    }))

  it('a reply Meta did not confirm: no second send; Meta\'s own copy of it clears "Delivery unconfirmed" and takes the failed one\'s place', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559231')
      await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-u', 'price koto?')
      const c = await claim(db, m.conversation_id)
      // The send timed out: recorded as failed with that reason, the run ends for good and the chat waits.
      await asService(db)
      await db.query(`select public.inbox_record_outgoing($1::jsonb, null)`, [JSON.stringify({ conversation_id: m.conversation_id, body: 'Dam ৳690 apu.', auto_kind: 'AI',
        error: 'Delivery unconfirmed: Meta did not answer in time, so the message may or may not have arrived' })])
      await finish(db, m.conversation_id, c.lease, { status: 'FAILED', kind: 'UNCONFIRMED', final: true, answered_until: c.last_customer_at, error: 'Delivery unconfirmed: Meta did not answer in time, so the message may or may not have arrived' })
      await db.query(`select public.ai_handover($1, $2)`, [m.conversation_id, 'Delivery unconfirmed: Meta did not answer in time'])
      const waiting = await state(db, m.conversation_id)
      expect(waiting).toMatchObject({ queue: 'UNREPLIED', mode: 'HUMAN', due_at: null })
      expect(waiting.unreplied_reason).toMatch(/^Delivery unconfirmed/)
      // Nothing is due: it is not sent again.
      await asService(db)
      expect((await value<string[]>(db, `select public.ai_due_list(20)`))).not.toContain(m.conversation_id)
      // Meta's own copy of the message arrives (its echo): it did reach the customer.
      await db.query(`select public.inbox_ingest($1::jsonb)`, [JSON.stringify({ channel_id: fb, kind: 'MESSAGE', thread_key: 'psid-u', customer: { external_id: 'psid-u' },
        message: { external_id: 'mid.echo-1', direction: 'OUT', body: 'Dam ৳690 apu.', created_at: new Date().toISOString() } })])
      expect(await state(db, m.conversation_id)).toMatchObject({ queue: 'ACTIVE', mode: 'AI', unreplied_reason: null })
      await asSystem(db)
      const rows = await db.query(`select status, auto_kind, sender_name, external_id from public.inbox_messages where conversation_id = $1 and direction = 'OUT'`, [m.conversation_id])
      expect(rows.rows).toEqual([{ status: 'SENT', auto_kind: 'AI', sender_name: 'AI assistant', external_id: 'mid.echo-1' }])
    }))

  it('WhatsApp says later that the reply was not delivered: the chat goes back to Unreplied', () =>
    inTx(async (db) => {
      await platform(db)
      const wa = await channel(db, '5559241', 'WHATSAPP')
      await turnOn(db, [wa])
      const m = await customerSays(db, wa, '8801711000900', 'price koto?')
      const c = await claim(db, m.conversation_id)
      await asService(db)
      await db.query(`select public.inbox_record_outgoing($1::jsonb, null)`, [JSON.stringify({ conversation_id: m.conversation_id, body: 'Dam ৳690 apu.', auto_kind: 'AI', external_id: 'wamid.1' })])
      await finish(db, m.conversation_id, c.lease, { status: 'REPLIED', answered_until: c.last_customer_at, reply: 'Dam ৳690 apu.' })
      expect((await state(db, m.conversation_id)).queue).toBe('ACTIVE')
      await asService(db)
      await db.query(`select public.inbox_message_status($1, 'wamid.1', 'FAILED', 'Message undeliverable')`, [wa])
      expect(await state(db, m.conversation_id)).toMatchObject({ queue: 'UNREPLIED', unreplied_reason: 'Meta send failed: the reply was not delivered (Message undeliverable)' })
    }))
})

describe('what was about to be sent stops when a person or the customer steps in', () => {
  it('ai_may_send: not after a take-over or a pause; and it says when the customer wrote again', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559301')
      const owner = await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-s', 'gold bracelet er pic dao', ago(20))
      const c = await claim(db, m.conversation_id)
      const may = async () => { await asService(db); return value<{ ok: boolean; newer: boolean }>(db, `select public.ai_may_send($1, $2, $3)`, [m.conversation_id, c.lease, c.last_customer_at]) }
      expect(await may()).toEqual({ ok: true, newer: false })
      // "gold na, silver": the gold photo still queued must not go.
      await customerSays(db, fb, 'psid-s', 'gold na, silver ta', ago(1))
      expect(await may()).toEqual({ ok: true, newer: true })
      // A person takes the chat over: nothing more of this answer goes.
      await asUser(db, owner)
      await db.query(`select public.ai_take_over($1)`, [m.conversation_id])
      expect((await may()).ok).toBe(false)
      // Another run's lease is not this one's.
      await asService(db)
      expect((await value<{ ok: boolean }>(db, `select public.ai_may_send($1, gen_random_uuid(), $2)`, [m.conversation_id, c.last_customer_at])).ok).toBe(false)
    }))
})

describe('each colour\'s own photo', () => {
  it('ai_variant_images gives the photo linked to each variant, and none for a variant without one', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const made = await createProduct(db, { name: 'Leaf Bracelet', price: 690, variants: [{ sku: 'LEAF-GOLD', title: 'Gold', price: 690 }, { sku: 'LEAF-SILVER', title: 'Silver', price: 650 }] })
      const p = { id: made.productId }
      await asSystem(db)
      const variants = (await db.query<{ id: string; title: string }>(`select id, title from public.product_variants where product_id = $1 order by title`, [p.id])).rows
      const gold = variants.find((v) => v.title === 'Gold')!
      const silver = variants.find((v) => v.title === 'Silver')!
      await db.query(`insert into public.product_images (product_id, url, position, is_primary) values ($1, 'https://cdn.example.com/leaf.jpg', 0, true)`, [p.id])
      await db.query(`insert into public.product_images (product_id, variant_id, url, position, is_primary) values ($1, $2, 'https://cdn.example.com/leaf-gold.jpg', 1, false)`, [p.id, gold.id])
      await asUser(db, owner)
      expect(await value(db, `select public.ai_variant_images($1)`, [p.id])).toEqual({ [gold.id]: 'https://cdn.example.com/leaf-gold.jpg' })
      await asSystem(db)
      await db.query(`insert into public.product_images (product_id, variant_id, url, position, is_primary) values ($1, $2, 'https://cdn.example.com/leaf-silver.jpg', 2, false)`, [p.id, silver.id])
      await asUser(db, owner)
      expect(await value(db, `select public.ai_variant_images($1)`, [p.id])).toEqual({ [gold.id]: 'https://cdn.example.com/leaf-gold.jpg', [silver.id]: 'https://cdn.example.com/leaf-silver.jpg' })
    }))
})
