import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createProduct, createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// The AI assistant's setup (7 Dec 2026): the store answers what the assistant needs to know (delivery, payment,
// returns, …) before it can be turned on. Orders are taken in the chat; "price koto?", sold out, bargaining, sizes and
// care, gifts and pre-orders are not asked (the assistant uses common sense and the product's own description). The
// answers set the settings they mean, the engine gets them with the delivery areas, and a chat handed to the team
// goes to the person chosen in the setup.

type View = {
  knowledge: Record<string, unknown>; step: number; done_at: string | null; missing: string[]
  settings: { enabled: boolean; can_take_orders: boolean; order_after: string; reply_language: string; can_track_orders: boolean
    can_change_orders: boolean; handover_notes: string; handoff_assignee: string | null }
  delivery: { zones: Array<{ name: string; charge: number; estimated_days: string | null; is_default: boolean }>; free_over: number; can_edit: boolean }
  team: Array<{ id: string; name: string }>
}

const save = (db: Db, p: Record<string, unknown>) => value<View>(db, `select public.ai_setup_save($1::jsonb)`, [JSON.stringify(p)])

async function platform(db: Db) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', $1::jsonb)
                  on conflict (key) do update set value = excluded.value`,
  [JSON.stringify({ enabled: true, model: 'gemini-2.5-flash', instagram_approved: false })])
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'AIza…test', null)`)
}

async function zones(db: Db) {
  await asSystem(db)
  await db.query(`update public.delivery_zones set is_active = false`)
  await db.query(`insert into public.delivery_zones (name, districts, areas, charge, return_charge, estimated_days, is_default, is_active, sort_order) values
    ('Inside Dhaka', '{dhaka}', '{}', 60, 60, '1-2', false, true, 10),
    ('Around Dhaka', '{gazipur,narayanganj}', '{savar,keraniganj}', 100, 60, '2-3', false, true, 20),
    ('Rest of Bangladesh', '{}', '{}', 130, 60, '3-5', true, true, 30)`)
}

async function channel(db: Db, externalId: string): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Facebook channel' })])).id
}

describe('AI setup: the assistant can be turned on only once the setup is finished', () => {
  it('says what is still missing, then lets it be turned on', () =>
    inTx(async (db) => {
      await platform(db)
      await asSystem(db)
      await db.query(`update public.delivery_zones set is_active = false`)
      const fb = await channel(db, '5553101')
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [fb] })], /SETUP_NEEDED: finish the setup first/)

      let v = await value<View>(db, `select public.ai_setup_view()`)
      expect(v.done_at).toBeNull()
      expect(v.missing).toEqual(['What you sell', 'Delivery charges', 'Payment methods', 'Returns and exchanges'])
      await expectError(db, `select public.ai_setup_save($1::jsonb)`, [JSON.stringify({ knowledge: { sells: 'Rings' }, finish: true })],
        /SETUP_INCOMPLETE: still to answer: Delivery charges, Payment methods, Returns and exchanges/)

      await zones(db)
      await asUser(db, owner)
      // A failed finish keeps nothing it was sent with: each step is saved on its own first.
      v = await save(db, { knowledge: { sells: 'Rings', payment_methods: ['COD', 'BKASH'] }, step: 9 })
      expect(v.step).toBe(9)
      expect(v.missing).toEqual(['Returns and exchanges'])
      await expectError(db, `select public.ai_setup_save('{"finish": true}'::jsonb)`, [], /SETUP_INCOMPLETE: still to answer: Returns and exchanges/)
      v = await save(db, { knowledge: { return_days: 3 }, step: 12, finish: true })
      expect(v.done_at).not.toBeNull()
      expect(v.missing).toEqual([])
      expect(v.step).toBe(12)

      const on = await value<{ settings: { enabled: boolean } }>(db, `select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [fb] })])
      expect(on.settings.enabled).toBe(true)
      // Turning it off and on again needs nothing more.
      await db.query(`select public.ai_settings_save('{"enabled": false}'::jsonb)`)
      await db.query(`select public.ai_settings_save('{"enabled": true}'::jsonb)`)
    }))

  it('anyone who reads the inbox sees the setup; only a manager changes it', () =>
    inTx(async (db) => {
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      const v = await value<View>(db, `select public.ai_setup_view()`)
      expect(v.knowledge).toEqual({})
      await expectError(db, `select public.ai_setup_save($1::jsonb)`, [JSON.stringify({ knowledge: { sells: 'Rings' } })], /inbox\.manage/)
    }))
})

describe('AI setup: the answers', () => {
  it('keeps only known answers, trims them, removes empty ones, and sets the settings they mean', () =>
    inTx(async (db) => {
      await zones(db)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      let v = await save(db, {
        knowledge: {
          sells: `  Gold-plated rings, earrings and necklaces${' x'.repeat(600)}`, store_name: 'Sonar Jewellery', unknown_key: 'dropped',
          payment_methods: ['COD', 'BKASH', '', 'NAGAD'], return_days: 400, pickup: 'yes', style_example: '   ',
          // Questions the setup no longer asks (7 Dec 2026): not kept; orders stay in the chat and Settings keeps when they count as confirmed.
          order_mode: 'LINK', website_url: 'https://sonar.com', price_ask: ['NAME'], sold_out: ['TEAM'], last_price: '10% off', size_chart: 'S M L',
          gift_wrap: true, confirmed_when: 'DETAILS', lookup: ['PRICE'], find_by: ['PHONE'], combine: 'YES', advance_verify: 'TrxID', late_delivery: 'We check',
          preorder_days: '15 days',
        },
        settings: { reply_language: 'BANGLISH', can_change_orders: false, handover_notes: '  Wholesale orders  ' },
      })
      expect(v.knowledge.sells).toHaveLength(600)
      expect(String(v.knowledge.sells).startsWith('Gold-plated rings')).toBe(true)
      expect(v.knowledge).not.toHaveProperty('unknown_key')
      expect(v.knowledge).not.toHaveProperty('style_example')
      expect(v.knowledge).not.toHaveProperty('pickup') // not a yes/no
      expect(v.knowledge.payment_methods).toEqual(['COD', 'BKASH', 'NAGAD'])
      expect(v.knowledge.return_days).toBe(365)
      for (const key of ['order_mode', 'website_url', 'price_ask', 'sold_out', 'last_price', 'size_chart', 'gift_wrap', 'confirmed_when', 'lookup', 'find_by',
        'combine', 'advance_verify', 'late_delivery']) expect(v.knowledge).not.toHaveProperty(key)
      expect(v.knowledge.preorder_days).toBe('15 days')
      // Orders are always taken in the chat; when they count as confirmed stays in Settings.
      expect(v.settings).toMatchObject({ can_take_orders: true, order_after: 'PENDING', reply_language: 'BANGLISH', can_change_orders: false,
        can_track_orders: true, handover_notes: 'Wholesale orders' })

      v = await save(db, { knowledge: { return_days: 0 } })
      expect(v.knowledge.return_days).toBe(0)
      expect(v.knowledge.store_name).toBe('Sonar Jewellery') // earlier answers stay

      await expectError(db, `select public.ai_setup_save($1::jsonb)`, [JSON.stringify({ settings: { reply_language: 'FR' } })], /Auto, Bangla, English or Banglish/)
      expect(v.delivery.zones.map((z) => [z.name, Number(z.charge), z.estimated_days])).toEqual([
        ['Inside Dhaka', 60, '1-2'], ['Around Dhaka', 100, '2-3'], ['Rest of Bangladesh', 130, '3-5']])
      expect(v.delivery.can_edit).toBe(true)
      expect(v.team.some((m) => m.id === owner)).toBe(true)
    }))

  it('pre-orders: the products out of stock now are listed; every one, or the ones picked, can be pre-ordered', () =>
    inTx(async (db) => {
      const gone = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 0 })
      const also = await createProduct(db, { name: 'Star Chain', price: 900, stock: 0 })
      const inStock = await createProduct(db, { name: 'Leaf Studs', price: 700, stock: 5 })
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      type PreView = View & { out_of_stock: Array<{ id: string; name: string }>; preorder_products: string[] }
      let v = await value<PreView>(db, `select public.ai_setup_view()`)
      const ids = v.out_of_stock.map((p) => p.id)
      expect(ids).toEqual(expect.arrayContaining([gone.productId, also.productId]))
      expect(ids).not.toContain(inStock.productId)
      expect(v.preorder_products).toEqual([])

      // The ones picked (an id that is not this store's product is dropped).
      v = await value<PreView>(db, `select public.ai_setup_save($1::jsonb)`, [JSON.stringify({ knowledge: { preorder: 'SOME', preorder_advance: '50% by bKash', preorder_days: '15 days' },
        preorder_products: [gone.productId, '00000000-0000-4000-8000-000000000000'] })])
      expect(v.preorder_products).toEqual([gone.productId])
      expect(v.knowledge).toMatchObject({ preorder: 'SOME', preorder_advance: '50% by bKash', preorder_days: '15 days' })
      const preOrder = async (id: string) => {
        await asService(db)
        return (await value<{ pre_order: boolean }>(db, `select public.ai_product($1)`, [id])).pre_order
      }
      expect(await preOrder(gone.productId)).toBe(true)
      expect(await preOrder(also.productId)).toBe(false)

      // Select all: every product that runs out.
      await asUser(db, owner)
      await save(db, { knowledge: { preorder: 'ALL' }, preorder_products: [] })
      expect(await preOrder(also.productId)).toBe(true)
      // None.
      await asUser(db, owner)
      await save(db, { knowledge: { preorder: 'NO' }, preorder_products: [] })
      expect(await preOrder(gone.productId)).toBe(false)
    }))

  it('questions about sizes, materials and care are answered from the product\'s own description', () =>
    inTx(async (db) => {
      const ring = await createProduct(db, { name: 'Clover Ring', price: 1250 })
      await asSystem(db)
      await db.query(`update public.products set description = $2 where id = $1`,
        [ring.productId, '<p>Stainless steel with <b>18k gold plating</b>.</p><p>Adjustable: fits sizes 6 to 9.</p>'])
      await asService(db)
      const product = await value<Record<string, unknown>>(db, `select public.ai_product($1)`, [ring.productId])
      expect(product.description).toBe('Stainless steel with 18k gold plating . Adjustable: fits sizes 6 to 9.')
      expect(product).not.toHaveProperty('facts')
      // No per-product answers to keep: the setup no longer asks them (SQL 4 took out what SQL 3 added).
      expect(await value(db, `select to_regclass('public.ai_product_facts')::text`)).toBeNull()
      expect(await value(db, `select position('ai_product_facts' in pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure))`)).toBe(0)
      expect(await value(db, `select position('delete from public.ai_runs where merchant_id = p_merchant;' in pg_get_functiondef('public.platform_store_reset(uuid, text, text, text)'::regprocedure)) > 0`)).toBe(true)
    }))
})

describe('AI setup: the engine and the team', () => {
  it('the engine gets the answers, the delivery areas and the free-delivery offer', () =>
    inTx(async (db) => {
      await platform(db)
      await zones(db)
      await asSystem(db)
      await db.query(`insert into public.settings (key, value) values ('delivery', '{"free_delivery_threshold": 2000}'::jsonb)
                      on conflict (merchant_id, key) do update set value = public.settings.value || '{"free_delivery_threshold": 2000}'::jsonb`)
      const fb = await channel(db, '5553201')
      const owner = await createStaff(db, 'OWNER')
      await finishAiSetup(db, owner, { open_parcel: 'RIDER', pickup: true })
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: [fb] })])
      await asService(db)
      const r = await value<{ conversation_id: string; message_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
        channel_id: fb, kind: 'MESSAGE', thread_key: 'psid-setup', customer: { external_id: 'psid-setup', name: 'Nadia' },
        message: { external_id: 'm-setup-1', body: 'delivery charge koto?', created_at: new Date(Date.now() - 60_000).toISOString() },
      })])
      await db.query(`select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])
      const c = await value<{ context: { settings: { setup: Record<string, unknown> }; delivery: { zones: Array<{ name: string; charge: number }>; free_over: number } } }>(
        db, `select public.ai_claim($1, 0)`, [r.conversation_id])
      expect(c.context.settings.setup).toEqual({ sells: "Women's jewellery", payment_methods: ['COD'], return_days: 3, open_parcel: 'RIDER', pickup: true })
      expect(c.context).not.toHaveProperty('preorders')
      expect(c.context.delivery.zones.map((z) => [z.name, Number(z.charge)])).toEqual([['Inside Dhaka', 60], ['Around Dhaka', 100], ['Rest of Bangladesh', 130]])
      expect(Number(c.context.delivery.free_over)).toBe(2000)
    }))

  it('a chat handed to the team goes to the person chosen in the setup, unless someone already has it', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5553301')
      const owner = await createStaff(db, 'OWNER')
      const agent = await createStaff(db, 'MODERATOR')
      await finishAiSetup(db, owner)
      await asUser(db, owner)
      await expectError(db, `select public.ai_setup_save($1::jsonb)`, [JSON.stringify({ handoff_assignee: '00000000-0000-4000-8000-000000000000' })], /active member of your team/)
      const v = await save(db, { handoff_assignee: agent })
      expect(v.settings.handoff_assignee).toBe(agent)

      const ingest = async (thread: string) => {
        await asService(db)
        return value<{ conversation_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
          channel_id: fb, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Rumana' },
          message: { external_id: `m-${thread}`, body: 'Can you engrave a name on the ring?', created_at: new Date(Date.now() - 60_000).toISOString() },
        })])
      }
      const a = await ingest('psid-assign-1')
      await asService(db)
      await db.query(`select public.ai_handover($1, 'Engraving is not in the store')`, [a.conversation_id])
      await asSystem(db)
      expect(await value(db, `select assigned_to from public.inbox_conversations where id = $1`, [a.conversation_id])).toBe(agent)

      const b = await ingest('psid-assign-2')
      await asSystem(db)
      await db.query(`update public.inbox_conversations set assigned_to = $2 where id = $1`, [b.conversation_id, owner])
      await asService(db)
      await db.query(`select public.ai_handover($1, 'Wholesale')`, [b.conversation_id])
      await asSystem(db)
      expect(await value(db, `select assigned_to from public.inbox_conversations where id = $1`, [b.conversation_id])).toBe(owner)
    }))
})
