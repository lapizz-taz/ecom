import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 17: Train This Message (a question with the right answer, a category and an explanation; Draft or Approved, live
// once the training is published) and Train This Image (a customer's photo kept with the product it shows; only an
// approved one is compared; nothing is deleted to make room).

async function chat(db: Db, thread: string): Promise<{ conv: string; msg: string }> {
  await asService(db)
  const ch = (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`, [JSON.stringify({ platform: 'FACEBOOK', external_id: '930100', name: 'Page' })])).id
  const r = await value<{ conversation_id: string; message_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Mitu' },
    message: { external_id: `m-${thread}`, body: 'Eta ki black e ache?', attachments: [{ type: 'image', url: 'https://example.com/p.jpg' }] },
  })])
  return { conv: r.conversation_id, msg: r.message_id }
}
interface Example { id: string; status: string; category: string | null; published: boolean }
interface Row { id: string; status: string; category: string | null; explanation: string | null; published: boolean; customer_text: string }

describe('Train This Message', () => {
  it('a draft changes nothing; an approved answer answers customers once the training is published', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      const { conv, msg } = await chat(db, 'tm-a')
      await asUser(db, owner)
      const draft = await value<Example>(db, `select public.ai_train_message($1::jsonb)`, [JSON.stringify({
        conversation_id: conv, question_message_id: msg, customer_text: 'Eta ki black e ache?', reply_text: 'Ji, black e ache.', explanation: 'Colour questions: check the variants first',
        category: 'availability', status: 'DRAFT' })])
      expect([draft.status, draft.category, draft.published]).toEqual(['DRAFT', 'AVAILABILITY', false])
      // A draft is not in the training draft, so publishing does not carry it.
      const before = await value<{ snapshot: { examples: Array<{ id: string }> } }>(db, `select public.ai_training_get('draft')`)
      expect(before.snapshot.examples.map((e) => e.id)).not.toContain(draft.id)

      const approved = await value<Example>(db, `select public.ai_train_message($1::jsonb)`, [JSON.stringify({ id: draft.id, customer_text: 'Eta ki black e ache?', reply_text: 'Ji, black e ache.',
        explanation: 'Colour questions: check the variants first', category: 'AVAILABILITY', status: 'APPROVED' })])
      expect([approved.status, approved.published]).toEqual(['APPROVED', false])
      const list = await value<Row[]>(db, `select public.ai_examples_list()`)
      const row = list.find((r) => r.id === draft.id)!
      expect([row.status, row.category, row.explanation, row.published]).toEqual(['APPROVED', 'AVAILABILITY', 'Colour questions: check the variants first', false])
      // Published with the training: live now.
      await db.query(`select public.ai_training_publish()`)
      expect((await value<Row[]>(db, `select public.ai_examples_list()`)).find((r) => r.id === draft.id)?.published).toBe(true)
      await asSystem(db)
      const audit = await one<{ created_by: string; approved_by: string }>(db, `select created_by, approved_by from public.ai_examples where id = $1`, [draft.id])
      expect([audit.created_by, audit.approved_by]).toEqual([owner, owner])

      // Someone who only answers chats suggests; a manager approves.
      const mod = await createStaff(db, 'MODERATOR')
      await asUser(db, mod)
      const suggested = await value<Example>(db, `select public.ai_train_message($1::jsonb)`, [JSON.stringify({ conversation_id: conv, customer_text: 'Delivery koto din?', reply_text: '2 theke 3 din.', category: 'nonsense' })])
      expect([suggested.status, suggested.category]).toEqual(['SUGGESTED', 'OTHER'])
      await expectError(db, `select public.ai_train_message($1::jsonb)`, [JSON.stringify({ id: draft.id, customer_text: 'x', reply_text: 'y' })], /PERMISSION|permission/i)
      await expectError(db, `select public.ai_train_message($1::jsonb)`, [JSON.stringify({ customer_text: '', reply_text: 'y' })], /right answer/)
    }))
})

describe('Train This Image', () => {
  it('a photo is kept with its product and variant; only an approved one is compared; removing is written down', () =>
    inTx(async (db) => {
      const belt = await createProduct(db, { name: 'Leather Belt', price: 900, variants: [{ sku: 'LB-B', title: 'Black', price: 900, stock: 3 }, { sku: 'LB-T', title: 'Tan', price: 900, stock: 0 }] })
      const ring = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 4 })
      const owner = await createStaff(db, 'OWNER')
      const { conv, msg } = await chat(db, 'ti-a')
      // The agent could not identify the customer's photo.
      await asService(db)
      await db.query(`select public.ai_photo_unidentified($1, $2)`, [conv, msg])
      await asSystem(db)
      expect((await one<{ ai_photo: string }>(db, `select ai_photo from public.inbox_messages where id = $1`, [msg])).ai_photo).toBe('UNIDENTIFIED')

      await asUser(db, owner)
      await expectError(db, `select public.ai_photo_unidentified($1, $2)`, [conv, msg], /permission denied|PERMISSION_DENIED/i)
      const base = { product_id: belt.productId, mime: 'image/jpeg', data: 'A'.repeat(300) }
      await expectError(db, `select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify({ ...base, variant_id: ring.variantIds[0] })], /not one of this product/)
      const draft = await value<{ id: string; status: string; variant: string; product_name: string }>(db, `select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify({
        ...base, variant_id: belt.variantIds[0], description: 'A black leather belt with a square buckle', notes: 'The buckle is square', status: 'DRAFT', conversation_id: conv, message_id: msg })])
      expect([draft.status, draft.variant, draft.product_name]).toEqual(['DRAFT', 'Black', 'Leather Belt'])
      // A draft is compared with nothing and does not help find the product.
      expect(await value<unknown[]>(db, `select public.ai_photo_links_for($1::uuid[])`, [[belt.productId]])).toEqual([])
      expect((await value<Array<{ product_id: string; linked: string[] | null }>>(db, `select public.ai_catalog_brief(50)`)).find((b) => b.product_id === belt.productId)?.linked).toBeNull()
      await asSystem(db)
      expect((await one<{ ai_photo: string }>(db, `select ai_photo from public.inbox_messages where id = $1`, [msg])).ai_photo).toBe('TRAINED')

      await asUser(db, owner)
      const approved = await value<{ status: string; approved_by: string | null }>(db, `select public.ai_photo_link_update($1, '{"status":"APPROVED"}'::jsonb)`, [draft.id])
      expect(approved.status).toBe('APPROVED')
      expect(approved.approved_by).toBeTruthy()
      const used = await value<Array<{ product_id: string; variant: string; notes: string }>>(db, `select public.ai_photo_links_for($1::uuid[])`, [[belt.productId, ring.productId]])
      expect(used).toEqual([expect.objectContaining({ product_id: belt.productId, variant: 'Black', notes: 'The buckle is square' })])

      // The wrong product was chosen: moved to the right one (its variant no longer applies).
      const moved = await value<{ product_name: string; variant_id: string | null }>(db, `select public.ai_photo_link_update($1, $2::jsonb)`, [draft.id, JSON.stringify({ product_id: ring.productId })])
      expect([moved.product_name, moved.variant_id]).toEqual(['Moon Ring', null])

      // Six per product, then it says so; nothing is deleted to make room.
      for (let n = 1; n <= 6; n++) await db.query(`select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify({ ...base, data: 'B'.repeat(200 + n) })])
      await expectError(db, `select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify(base)], /already has 6 trained photos/)
      const list = await value<{ total: number; counts: { approved: number; draft: number }; rows: Array<{ id: string }>; history: Array<{ action: string }> }>(db, `select public.ai_photo_links_list('{}'::jsonb)`)
      expect([list.total, list.counts.approved]).toEqual([7, 7])
      expect(list.rows[0]).not.toHaveProperty('data')
      expect((await value<{ mime: string; data: string }>(db, `select public.ai_photo_link_image($1)`, [draft.id])).data).toBe('A'.repeat(300))

      await db.query(`select public.ai_photo_link_delete($1)`, [draft.id])
      const after = await value<{ total: number; history: Array<{ action: string; product: string }> }>(db, `select public.ai_photo_links_list($1::jsonb)`, [JSON.stringify({ product_id: ring.productId })])
      expect(after.total).toBe(0)
      expect(after.history.map((h) => h.action)).toEqual(['REMOVED', 'UPDATED'])
      await asSystem(db)
      expect((await one<{ ai_photo: string }>(db, `select ai_photo from public.inbox_messages where id = $1`, [msg])).ai_photo).toBe('UNIDENTIFIED')

      const mod = await createStaff(db, 'MODERATOR')
      await asUser(db, mod)
      await expectError(db, `select public.ai_photo_link_delete($1)`, [draft.id], /PERMISSION|permission/i)
    }))
})
