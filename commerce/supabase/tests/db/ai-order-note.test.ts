import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createOrder, createProduct, createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// SQL 25 (12 Dec 2026, from the owner's live chat): a note the customer asks for ("Note ta die dien", a gift box) is added
// to their order at once, with no second summary to confirm: only their own order (proven in the chat), only while it
// is pending and never printed, only where the shop lets the assistant change orders, and added to what was noted.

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

const note = (db: Db, id: string) => value<string | null>(db, `select customer_note from public.orders where id = $1`, [id])

describe('a note added to the customer\'s order at once', () => {
  it('their own pending order: the note is on it, added to what was noted before, never twice', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559201')
      const owner = await turnOn(db, [fb])
      const p = await createProduct(db, { name: 'Four Leaf Clover Bracelet', price: 409, stock: 5 })
      const mine = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01301734510' })
      const stranger = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01811000999' })
      const m = await customerSays(db, fb, 'psid-n1', 'Note ta die dien')
      await asSystem(db)
      await db.query(`update public.ai_conversations set verified_order_ids = array[$2::uuid] where conversation_id = $1`, [m.conversation_id, mine.id])
      await db.query(`update public.orders set customer_note = null where id = $1`, [mine.id])

      await asService(db)
      const out = await value<{ number: string; total: number }>(db, `select public.ai_add_order_note($1, $2, $3)`, [m.conversation_id, mine.id, '  gift box   er akta '])
      expect(out.number).toBeTruthy()
      await asSystem(db)
      expect(await note(db, mine.id)).toBe('gift box er akta')
      // A second note joins the first; the same words again change nothing.
      await asService(db)
      await db.query(`select public.ai_add_order_note($1, $2, $3)`, [m.conversation_id, mine.id, 'call before coming'])
      await db.query(`select public.ai_add_order_note($1, $2, $3)`, [m.conversation_id, mine.id, 'Gift box er akta'])
      await asSystem(db)
      expect(await note(db, mine.id)).toBe('gift box er akta; call before coming')

      // Someone else's order, an empty note, a staff member calling it: refused.
      await asService(db)
      await expectError(db, `select public.ai_add_order_note($1, $2, 'gift box')`, [m.conversation_id, stranger.id], /NOT_VERIFIED/)
      await expectError(db, `select public.ai_add_order_note($1, $2, '   ')`, [m.conversation_id, mine.id], /NO_NOTE/)
      await asUser(db, owner)
      await expectError(db, `select public.ai_add_order_note($1, $2, 'gift box')`, [m.conversation_id, mine.id], /permission denied|PERMISSION_DENIED/i)
      await asSystem(db)
      expect(await note(db, stranger.id) ?? '').not.toContain('gift box')
    }))

  it('a printed order, or a shop that does not let the assistant change orders: no note', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5559202')
      const owner = await turnOn(db, [fb])
      const p = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 5 })
      const mine = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01711000702' })
      const m = await customerSays(db, fb, 'psid-n2', 'gift box diben')
      await asSystem(db)
      await db.query(`update public.ai_conversations set verified_order_ids = array[$2::uuid] where conversation_id = $1`, [m.conversation_id, mine.id])
      await db.query(`update public.orders set customer_note = null, label_printed_at = now(), label_print_count = 1 where id = $1`, [mine.id])
      await asService(db)
      await expectError(db, `select public.ai_add_order_note($1, $2, 'gift box')`, [m.conversation_id, mine.id], /ORDER_LOCKED: PRINTED/)
      await asSystem(db)
      expect(await note(db, mine.id)).toBeNull()
      await db.query(`update public.orders set label_printed_at = null, label_print_count = 0 where id = $1`, [mine.id])
      await asUser(db, owner)
      await db.query(`select public.ai_settings_save('{"can_change_orders": false}'::jsonb)`)
      await db.query(`select public.ai_training_publish(null, 'No changes by the assistant', null)`)
      await asService(db)
      await expectError(db, `select public.ai_add_order_note($1, $2, 'gift box')`, [m.conversation_id, mine.id], /NOT_ALLOWED/)
    }))
})
