import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, inTx, one, value } from '../support/db'
import { createOrder, createProduct, createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// SQL 9 (8 Dec 2026, from the owner's live chats): a chat the assistant could not answer waits for a person in
// AI Management → Unreplied (a failed try, a run the server stopped, a message that reached it too late); the order
// status by the mobile number the customer gives or the one saved on the chat; replies to a message in the assistant's
// view of the chat.

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function platform(db: Db) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', '{"enabled": true, "model": "gemini-3.5-flash-lite"}'::jsonb)
                  on conflict (key) do update set value = excluded.value`)
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'test…key', null)`)
}

async function channel(db: Db, externalId = '5559001'): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Sonar Page' })])).id
}

type Ingested = { conversation_id: string; message_id: string }
async function customerSays(db: Db, ch: string, thread: string, body: string, at = ago(10), replyTo?: string): Promise<Ingested> {
  await asService(db)
  const r = await value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Mahabuba' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: at, ...(replyTo ? { reply_to_external_id: replyTo } : {}) },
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

const state = (db: Db, conversation: string) =>
  one<{ queue: string; mode: string; unreplied_reason: string | null; last_error: string | null; due_at: string | null; attempts: number }>(
    db, `select queue, mode, unreplied_reason, last_error, due_at, attempts from public.ai_conversations where conversation_id = $1`, [conversation])

async function claim(db: Db, conversation: string): Promise<{ lease?: string; skip?: string }> {
  await asService(db)
  return value(db, `select public.ai_claim($1, 0)`, [conversation])
}

describe('a chat the assistant could not answer waits for a person in Unreplied', () => {
  it('a failed try (the AI model busy or down): Unreplied at once, still trying; answered later, it moves on', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db)
      const owner = await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-1', 'order staus ki atat')
      // It was Resolved (the live chat): a failed try must not leave it there.
      await asSystem(db)
      await db.query(`update public.ai_conversations set queue = 'RESOLVED' where conversation_id = $1`, [m.conversation_id])
      const c1 = await claim(db, m.conversation_id)
      await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [m.conversation_id, c1.lease, JSON.stringify({ status: 'FAILED', error: 'Gemini is busy or the key reached its limit; it tries again shortly' })])
      await asSystem(db)
      const failed = await state(db, m.conversation_id)
      expect(failed).toMatchObject({ queue: 'UNREPLIED', mode: 'AI', last_error: 'Gemini is busy or the key reached its limit; it tries again shortly' })
      expect(failed.unreplied_reason).toBe('AI generation failed: Gemini is busy or the key reached its limit; it tries again shortly')
      expect(failed.due_at).not.toBeNull()
      // Counted where the team looks (AI Management → Unreplied).
      await asUser(db, owner)
      expect((await value<Record<string, number>>(db, `select public.ai_inbox_counts()`)).UNREPLIED).toBe(1)

      // The next try answers: it moves on (Active).
      const c2 = await claim(db, m.conversation_id)
      expect(c2.lease).toBeTruthy()
      await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [m.conversation_id, c2.lease, JSON.stringify({ status: 'REPLIED', answered_until: new Date().toISOString(), reply: 'Order 1003: courier e ache.' })])
      await asSystem(db)
      expect(await state(db, m.conversation_id)).toMatchObject({ queue: 'ACTIVE', last_error: null, attempts: 0 })
    }))

  it('a ticket stays a ticket when a try fails', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559002')
      await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-2', 'ring ta venge geche')
      await asSystem(db)
      await db.query(`update public.ai_conversations set queue = 'TICKET' where conversation_id = $1`, [m.conversation_id])
      const c = await claim(db, m.conversation_id)
      await db.query(`select public.ai_finish($1, $2, '{"status": "FAILED", "error": "Gemini had a problem on its side"}'::jsonb)`, [m.conversation_id, c.lease])
      await asSystem(db)
      expect((await state(db, m.conversation_id)).queue).toBe('TICKET')
    }))

  it('a run the server stopped: Unreplied and tried again; after three stops the team takes it', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559003')
      await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-3', 'bracelet ache?')
      for (let stop = 1; stop <= 3; stop++) {
        const c = await claim(db, m.conversation_id)
        expect(c.lease, `try ${stop}`).toBeTruthy()
        // The server ended the run: no answer recorded, the lease runs out.
        await asSystem(db)
        await db.query(`update public.ai_conversations set lease_until = now() - interval '1 minute' where conversation_id = $1`, [m.conversation_id])
        await asService(db)
        await db.query(`select public.ai_due_list(20)`)
        await asSystem(db)
        const s = await state(db, m.conversation_id)
        expect(s.queue, `try ${stop}`).toBe('UNREPLIED')
        if (stop < 3) {
          expect(s).toMatchObject({ mode: 'AI', unreplied_reason: 'AI generation failed: the assistant stopped while answering' })
          expect(s.due_at).not.toBeNull()
        } else {
          expect(s).toMatchObject({ mode: 'HUMAN', last_error: 'The assistant stopped while answering, three times' })
          expect(s.due_at).toBeNull()
          const labels = await value<string[]>(db, `select coalesce(labels, '{}') from public.inbox_conversations where id = $1`, [m.conversation_id])
          expect(labels).toContain('Needs a person')
        }
      }
    }))

  it('a customer message that reached the assistant over 30 minutes late: Unreplied, not silently skipped', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559004')
      await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-4', 'order er ki obostha?', ago(40 * 60))
      await asSystem(db)
      await db.query(`update public.ai_conversations set queue = 'RESOLVED', due_at = now() where conversation_id = $1`, [m.conversation_id])
      expect((await claim(db, m.conversation_id)).skip).toBe('TOO_OLD')
      await asSystem(db)
      expect(await state(db, m.conversation_id)).toMatchObject({ queue: 'UNREPLIED', unreplied_reason: 'Needs staff answer: the customer waited over 30 minutes and the assistant did not answer' })
    }))
})

describe('the order status by the customer\'s mobile number', () => {
  it('the number saved on the chat finds its latest orders for their status (no name or address); a change still needs the order number', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559005')
      await turnOn(db, [fb])
      const { variantIds } = await createProduct(db, { price: 799, stock: 20 })
      const order = await createOrder(db, { phone: '01301734510', items: [{ variantId: variantIds[0], quantity: 1 }] })
      const m = await customerSays(db, fb, 'psid-5', 'order staus ki atat')
      await asSystem(db)
      await db.query(`update public.inbox_conversations set customer_phone = '01301734510' where id = $1`, [m.conversation_id])
      await asService(db)
      const found = await value<{ verified_by: string; orders: Array<Record<string, unknown>>; needs: string[] }>(db, `select public.ai_find_orders($1, null, null)`, [m.conversation_id])
      expect(found.verified_by).toBe('PHONE')
      expect(found.orders.map((o) => o.number)).toEqual([order.order_number])
      expect(found.orders[0]).toMatchObject({ status_only: true })
      expect(found.orders[0]).not.toHaveProperty('address')
      // Not proven for a change: nothing remembered in the chat.
      await asSystem(db)
      expect(await value<string[]>(db, `select verified_order_ids from public.ai_conversations where conversation_id = $1`, [m.conversation_id])).toEqual([])
      // With the order number and that number: proven (an edit may go on).
      await asService(db)
      const proven = await value<{ verified_by: string; orders: Array<Record<string, unknown>> }>(db, `select public.ai_find_orders($1, $2, null)`, [m.conversation_id, order.order_number])
      expect(proven.verified_by).toBe('NUMBER_AND_PHONE')
      expect(proven.orders[0]).toHaveProperty('address')
    }))

  it('the order made in this chat (its order request) is the customer\'s own without anything more', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559006')
      await turnOn(db, [fb])
      const { variantIds } = await createProduct(db, { price: 409, stock: 20 })
      const order = await createOrder(db, { phone: '01805721839', items: [{ variantId: variantIds[0], quantity: 1 }] })
      const m = await customerSays(db, fb, 'psid-6', 'amar order kothay?')
      await asSystem(db)
      await db.query(`update public.ai_conversations set order_request_id = $2 where conversation_id = $1`, [m.conversation_id, order.id])
      await asService(db)
      const found = await value<{ verified_by: string; orders: Array<{ number: string }> }>(db, `select public.ai_find_orders($1, null, null)`, [m.conversation_id])
      expect(found.verified_by).toBe('THREAD')
      expect(found.orders.map((o) => o.number)).toEqual([order.order_number])
    }))
})

describe('replies in the assistant\'s view of the chat', () => {
  it('a customer message says which message it replies to (Messenger\'s reply to the shop\'s photo)', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559007')
      await turnOn(db, [fb])
      const first = await customerSays(db, fb, 'psid-7', 'bracelet nibo')
      await asSystem(db)
      await db.query(`select public.inbox_record_outgoing($1::jsonb, null)`, [JSON.stringify({ conversation_id: first.conversation_id, body: '', auto_kind: 'AI', external_id: 'mid.photo-1',
        attachments: [{ type: 'image', url: 'https://cdn.shopify.com/b2.png', product_id: '00000000-0000-4000-8000-0000000000b2', name: 'Four Leaf Clover Bracelet White' }] })])
      const reply = await customerSays(db, fb, 'psid-7', 'Ata', ago(5), 'mid.photo-1')
      await asSystem(db)
      const photoId = await value<string>(db, `select id from public.inbox_messages where external_id = 'mid.photo-1'`)
      const ctx = await value<{ messages: Array<{ id: string; reply_to: string | null; attachments: Array<{ product_id?: string }> }> }>(db, `select public._ai_context($1)`, [reply.conversation_id])
      const ata = ctx.messages.find((x) => x.id === reply.message_id)
      expect(ata?.reply_to).toBe(photoId)
      expect(ctx.messages.find((x) => x.id === photoId)?.attachments[0].product_id).toBe('00000000-0000-4000-8000-0000000000b2')
    }))
})
