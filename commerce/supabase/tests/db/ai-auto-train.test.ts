import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, value } from '../support/db'
import { createStaff } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// SQL 29 (12 Dec 2026, the owner: "auto train feature with our chats"): Auto-Train reads the team's own replies of the
// last 90 days with the customer's messages just before each, and saves what the AI model found as drafts.

const ago = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString()

async function channel(db: Db, externalId: string, merchant?: string): Promise<string> {
  await asService(db, merchant)
  return value<string>(db, `select (public.inbox_channel_save($1::jsonb, null)).id`, [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Page' })])
}

async function customer(db: Db, ch: string, thread: string, body: string, at: string, merchant?: string): Promise<string> {
  await asService(db, merchant)
  const r = await value<{ conversation_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Rima' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: at },
  })])
  return r.conversation_id
}

async function reply(db: Db, conversation: string, body: string, at: string, by: string | null, autoKind: string | null = null) {
  await asSystem(db)
  await db.query(`insert into public.inbox_messages (merchant_id, conversation_id, direction, body, sent_by, auto_kind, status, created_at)
                  select merchant_id, id, 'OUT', $2, $3, $4, 'SENT', $5 from public.inbox_conversations where id = $1`, [conversation, body, by, autoKind, at])
}

type Pairs = { pairs: Array<{ q: string; a: string }>; chats: number }

describe('Auto-Train', () => {
  it('reads the team\'s replies with the customer messages they answered: not the AI, not auto replies, not older than asked', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const fb = await channel(db, '7771001')
      const c1 = await customer(db, fb, 'psid-a1', 'Assalamualaikum', ago(50))
      await customer(db, fb, 'psid-a1', 'Delivery charge koto?', ago(49.9))
      await reply(db, c1, 'Dhakay 60, baire 120 taka', ago(49), owner)
      await customer(db, fb, 'psid-a1', 'Return kora jabe?', ago(48))
      await reply(db, c1, 'Ji, 3 diner moddhe', ago(47), null, 'AI')
      const c2 = await customer(db, fb, 'psid-a2', 'COD ache?', ago(30))
      await reply(db, c2, 'Thanks for your message', ago(29.9), null, 'AUTO_REPLY')
      await reply(db, c2, 'Ji, cash on delivery ache', ago(29), owner)
      const old = await customer(db, fb, 'psid-a3', 'Old question', ago(24 * 100))
      await reply(db, old, 'Old answer', ago(24 * 100 - 1), owner)

      await asUser(db, owner)
      const r = await value<Pairs>(db, `select public.ai_auto_train_pairs(90, 200)`)
      expect(r.pairs).toEqual([
        { q: 'COD ache?', a: 'Ji, cash on delivery ache' },
        { q: 'Assalamualaikum\nDelivery charge koto?', a: 'Dhakay 60, baire 120 taka' },
      ])
      expect(r.chats).toBe(2)
    }))

  it('saves drafts the AI does not use yet, leaves out questions the shop already has, and lists them to check', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await db.query(`select public.ai_example_save($1::jsonb)`, [JSON.stringify({ customer_text: 'Return kora jabe?', reply_text: '3 din', source: 'MANUAL' })])
      const saved = await value<{ saved: number; skipped: number }>(db, `select public.ai_auto_train_save($1::jsonb)`, [JSON.stringify({ items: [
        { question: 'Delivery charge koto?', answer: 'Dhakay 60, baire 120 taka', category: 'DELIVERY' },
        { question: 'return kora jabe?', answer: 'Ji', category: 'RETURNS' },
        { question: 'COD ache?', answer: 'Ji ache', category: 'nonsense' },
      ] })])
      expect(saved).toEqual({ saved: 2, skipped: 1 })
      const view = await value<{ last_at: string; approved: number; drafts: Array<{ question: string; category: string }> }>(db, `select public.ai_auto_train_view()`)
      expect(view.drafts.map((d) => [d.question, d.category]).sort()).toEqual([['COD ache?', 'OTHER'], ['Delivery charge koto?', 'DELIVERY']])
      expect(view.approved).toBe(0)
      expect(view.last_at).toBeTruthy()
      await asService(db)
      expect(await value<string[]>(db, `select array_agg(status order by customer_text) from public.ai_examples where note like 'Auto-Train%'`)).toEqual(['DRAFT', 'DRAFT'])

      // Approved with the owner's edit (as the page does), it counts as approved and leaves the list.
      const id = await value<string>(db, `select id from public.ai_examples where customer_text = 'COD ache?'`)
      await asUser(db, owner)
      await db.query(`select public.ai_train_message($1::jsonb)`, [JSON.stringify({ id, customer_text: 'COD ache?', reply_text: 'Ji, cash on delivery ache.', category: 'PAYMENT',
        explanation: 'Auto-Train: learnt from your team\'s replies', status: 'APPROVED' })])
      const after = await value<{ approved: number; drafts: unknown[] }>(db, `select public.ai_auto_train_view()`)
      expect(after.approved).toBe(1)
      expect(after.drafts).toHaveLength(1)
    }))

  it('is for managers only, and each store reads only its own chats', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const moderator = await createStaff(db, 'MODERATOR')
      const fb = await channel(db, '7771002')
      const c = await customer(db, fb, 'psid-b1', 'Size ki ki ache?', ago(5))
      await reply(db, c, 'S, M, L', ago(4), owner)

      const store2 = await createMerchant(db)
      const other = await createStaff(db, 'OWNER', undefined, store2)
      const fb2 = await channel(db, '7772002', store2)
      const c2 = await customer(db, fb2, 'psid-b2', 'Other store question', ago(5), store2)
      await reply(db, c2, 'Other store answer', ago(4), other)

      await asUser(db, moderator)
      await expectError(db, `select public.ai_auto_train_pairs(90, 200)`, [], /permission|PERMISSION|forbidden|denied/i)
      await expectError(db, `select public.ai_auto_train_save('{"items":[{"question":"q","answer":"a"}]}'::jsonb)`, [], /permission|PERMISSION|forbidden|denied/i)
      expect(await value(db, `select public.ai_auto_train_view()`)).toBeNull()

      await asUser(db, owner)
      expect((await value<Pairs>(db, `select public.ai_auto_train_pairs(90, 200)`)).pairs).toEqual([{ q: 'Size ki ki ache?', a: 'S, M, L' }])
      await asUser(db, other, undefined, store2)
      expect((await value<Pairs>(db, `select public.ai_auto_train_pairs(90, 200)`)).pairs).toEqual([{ q: 'Other store question', a: 'Other store answer' }])
    }))
})
