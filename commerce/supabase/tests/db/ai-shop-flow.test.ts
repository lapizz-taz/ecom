import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createProduct, createStaff, finishAiSetup, sellOn } from '../support/fixtures'

afterAll(closePool)

// SQL 8 (7 Dec 2026): the store's greeting, product links from the website where customers buy, the old price when a
// product is on sale, customers' photos linked to products (Train AI), the order note and the same total as the
// summary, Advance payment and Spam in AI Management, and several AI providers at once (Super Admin).

const MERCHANT = '00000000-0000-4000-8000-000000000001'
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function platform(db: Db, value: Record<string, unknown> = { enabled: true, model: 'gemini-3.5-flash-lite' }, keys: string[] = ['ai.gemini']) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', $1::jsonb)
                  on conflict (key) do update set value = excluded.value`, [JSON.stringify(value)])
  await asService(db, null)
  for (const k of keys) await db.query(`select public.platform_secret_store($1, '{"api_key": "test-key-not-real"}'::jsonb, 'test…key', null)`, [k])
}

async function channel(db: Db, externalId = '5558001'): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Sonar Page' })])).id
}

type Ingested = { conversation_id: string; message_id: string }
async function customerSays(db: Db, ch: string, thread: string, body: string): Promise<Ingested> {
  await asService(db)
  const r = await value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Nadia' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: ago(10) },
  })])
  // As the inbox does on a new message: the assistant is due to answer it.
  await db.query(`select public.ai_on_message($1, $2)`, [r.conversation_id, r.message_id])
  return r
}

async function turnOn(db: Db, channels: string[]) {
  const owner = await createStaff(db, 'OWNER')
  await finishAiSetup(db, owner)
  await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ enabled: true, channel_ids: channels })])
  return owner
}

async function finish(db: Db, conversation: string, p: Record<string, unknown>) {
  await asService(db)
  const claim = await value<{ lease: string }>(db, `select public.ai_claim($1, 0)`, [conversation])
  return value<{ again?: boolean }>(db, `select public.ai_finish($1, $2, $3::jsonb)`, [conversation, claim.lease, JSON.stringify(p)])
}

describe('the store\'s greeting', () => {
  it('saved by a manager, shown in the settings and given to the assistant; others cannot change it', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db)
      const owner = await turnOn(db, [fb])
      const view = await value<{ settings: { greeting: string | null } }>(db, `select public.ai_greeting_save($1)`, ['  Assalamu alaikum! Sonar e shagotom.  '])
      expect(view.settings.greeting).toBe('Assalamu alaikum! Sonar e shagotom.')
      await expectError(db, `select public.ai_greeting_save($1)`, ['x'.repeat(501)], /up to 500 characters/)
      // Customers get what is published (SQL 12): the manager publishes the change.
      await db.query(`select public.ai_training_publish()`)

      const m = await customerSays(db, fb, 'psid-g1', 'hi')
      await asService(db)
      const claim = await value<{ context: { settings: { greeting: string | null } } }>(db, `select public.ai_claim($1, 0)`, [m.conversation_id])
      expect(claim.context.settings.greeting).toBe('Assalamu alaikum! Sonar e shagotom.')

      // Empty: no greeting.
      await asUser(db, owner)
      expect((await value<{ settings: { greeting: string | null } }>(db, `select public.ai_greeting_save('')`)).settings.greeting).toBeNull()
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_greeting_save('Hello')`, [], /permission|PERMISSION/i)
    }))
})

describe('prices and links in the assistant\'s catalog', () => {
  it('the selling price and, on sale, the old price; never the cost', () =>
    inTx(async (db) => {
      const { productId } = await createProduct(db, { name: 'Silver Chain Bracelet', price: 690, cost: 300, stock: 5 })
      await asSystem(db)
      await db.query(`update public.products set compare_at_price = 850 where id = $1`, [productId])
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const hits = await value<Array<Record<string, unknown>>>(db, `select public.ai_catalog_search('bracelet', 5)`)
      const hit = hits.find((h) => h.product_id === productId)!
      expect(Number(hit.price_min)).toBe(690)
      expect(Number(hit.compare_at)).toBe(850)
      expect(JSON.stringify(hit)).not.toMatch(/cost/i)
      // An old price at or under the price is no sale.
      await asSystem(db)
      await db.query(`update public.products set compare_at_price = 690 where id = $1`, [productId])
      await asUser(db, owner)
      const again = (await value<Array<Record<string, unknown>>>(db, `select public.ai_catalog_search('bracelet', 5)`)).find((h) => h.product_id === productId)!
      expect(again.compare_at).toBeNull()
    }))

  it('the search keeps to its limit', () =>
    inTx(async (db) => {
      for (let i = 0; i < 6; i++) await createProduct(db, { name: `Moon Ring ${i}`, price: 1000 + i, stock: 3 })
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      expect((await value<unknown[]>(db, `select public.ai_catalog_search('moon ring', 4)`)).length).toBe(4)
    }))

  it('the link is the page on the website where customers buy: the store\'s own domain, the Shopify page, or none', () =>
    inTx(async (db) => {
      const { productId } = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 4 })
      const owner = await createStaff(db, 'OWNER')
      const link = async () => {
        await asUser(db, owner)
        return (await value<{ link: string | null }>(db, `select public.ai_product($1)`, [productId])).link
      }
      // Own website, no domain connected yet: no link (never a made-up address).
      await sellOn(db, 'OWN')
      expect(await link()).toBeNull()
      await asSystem(db)
      await db.query(`insert into public.store_domains (merchant_id, domain, status, is_primary) values ($1, 'shop-test-sonar.com', 'ACTIVE', true)`, [MERCHANT])
      const slug = await value<string>(db, `select slug from public.products where id = $1`, [productId])
      expect(await link()).toBe(`https://shop-test-sonar.com/product/${slug}`)

      // Selling on Shopify: the product's Shopify page (from the store's catalog), not the closed Fullfilio website.
      await asService(db)
      const c = await value<string>(db, `select (public.channel_upsert($1, null)).id`, [JSON.stringify({ platform: 'SHOPIFY', shop_domain: 'sonar-test.myshopify.com', auth_mode: 'TOKEN' })])
      await asSystem(db)
      await db.query(`update public.sales_channels set status = 'CONNECTED' where id = $1`, [c])
      await sellOn(db, 'SHOPIFY')
      const variant = await value<string>(db, `select id from public.product_variants where product_id = $1 limit 1`, [productId])
      await asService(db)
      await db.query(`select public.channel_catalog_import($1, $2, '[]')`, [c, JSON.stringify([{
        external_variant_id: '9001', external_product_id: '8001', inventory_item_id: null, sku: null, barcode: null, product_title: 'Moon Ring',
        variant_title: 'Default Title', product_status: 'ACTIVE', tracked: false, levels: [], price: '1250', options: {},
      }])])
      await asSystem(db)
      await db.query(`insert into public.sales_channel_variants (channel_id, variant_id, external_variant_id, external_product_id) values ($1, $2, '9001', '8001')
                      on conflict do nothing`, [c, variant])
      expect(await link()).toBeNull()
      await asService(db)
      expect(await value<number>(db, `select public.channel_catalog_set_urls($1, $2::jsonb)`, [c, JSON.stringify({ '8001': 'https://sonar.example/products/moon-ring', '8002': 'https://x.example/p' })])).toBe(1)
      // Only https addresses are kept.
      expect(await value<number>(db, `select public.channel_catalog_set_urls($1, $2::jsonb)`, [c, JSON.stringify({ '8001': 'javascript:alert(1)' })])).toBe(0)
      expect(await link()).toBe('https://sonar.example/products/moon-ring')

      // No website: no link.
      await sellOn(db, 'OFF')
      expect(await link()).toBeNull()

      // Only the system may store links.
      await asUser(db, owner)
      await expectError(db, `select public.channel_catalog_set_urls($1, '{}'::jsonb)`, [c], /permission|PERMISSION/i)
    }))
})

describe('Train AI: customers\' photos linked to products', () => {
  it('a manager links a photo; up to six are kept per product, three are compared; the descriptions help find it', () =>
    inTx(async (db) => {
      const { productId } = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 4 })
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const photo = (n: number) => ({ product_id: productId, mime: 'image/jpeg', data: 'A'.repeat(200 + n), description: `A silver moon ring, photo ${n}` })
      for (let n = 1; n <= 4; n++) {
        const saved = await value<{ product_name: string; photos: number }>(db, `select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify(photo(n))])
        expect(saved.product_name).toBe('Moon Ring')
        expect(saved.photos).toBe(n)
      }
      const linked = await value<Array<{ product_id: string; description: string }>>(db, `select public.ai_photo_links_for($1::uuid[])`, [[productId]])
      expect(linked.map((l) => l.description)).toEqual(['A silver moon ring, photo 4', 'A silver moon ring, photo 3', 'A silver moon ring, photo 2'])
      const brief = await value<Array<{ product_id: string; linked: string[] | null }>>(db, `select public.ai_catalog_brief(50)`)
      expect(brief.find((b) => b.product_id === productId)?.linked).toEqual(['A silver moon ring, photo 4', 'A silver moon ring, photo 3'])

      await expectError(db, `select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify({ ...photo(1), mime: 'image/gif' })], /JPEG, PNG or WebP/)
      await expectError(db, `select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify({ ...photo(1), data: 'not base64 !!' + 'A'.repeat(200) })], /too large or not readable/)
      await expectError(db, `select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify({ ...photo(1), product_id: '11111111-1111-4111-8111-111111111111' })], /product of this store/)
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_photo_link_save($1::jsonb)`, [JSON.stringify(photo(5))], /permission|PERMISSION/i)
    }))
})

describe('orders the assistant places', () => {
  async function orderSetup(db: Db) {
    await platform(db)
    const fb = await channel(db, '5558101')
    await turnOn(db, [fb])
    const { variantIds } = await createProduct(db, { name: 'Moon Ring', price: 1250, stock: 10 })
    const m = await customerSays(db, fb, 'psid-o1', 'ji confirm')
    await asService(db)
    const quote = await value<{ subtotal: number; delivery_charge: number; total: number }>(db, `select public.ai_quote($1::jsonb, 'Dhaka')`,
      [JSON.stringify([{ variant_id: variantIds[0], quantity: 2 }])])
    const pending = (id: string, total: number, note?: string) => db.query(
      `insert into public.ai_conversations (conversation_id, merchant_id, pending) values ($1, $3, $2::jsonb)
       on conflict (conversation_id) do update set pending = excluded.pending`, [m.conversation_id, JSON.stringify({
        id, kind: 'NEW_ORDER', items: [{ variant_id: variantIds[0], quantity: 2 }],
        customer: { name: 'Nadia Rahman', phone: '01711000701', address: 'House 12, Road 5, Mirpur, Dhaka', district: 'Dhaka' },
        total, summary: 'Order summary …', created_at: new Date().toISOString(), ...(note ? { note } : {}),
      }), MERCHANT])
    return { m, quote, pending }
  }

  it('the order carries the same total as the summary, delivery included, and a note for the team with the customer\'s own note', () =>
    inTx(async (db) => {
      const { m, quote, pending } = await orderSetup(db)
      expect(Number(quote.delivery_charge)).toBeGreaterThan(0)
      const id = '22222222-2222-4222-8222-222222222222'
      await pending(id, Number(quote.total), 'Gift wrap please')
      const placed = await value<{ order_id: string; total: number; subtotal: number }>(db, `select public.ai_place_order($1, $2)`, [m.conversation_id, id])
      expect(Number(placed.total)).toBe(Number(quote.total))
      expect(Number(placed.subtotal)).toBe(Number(quote.subtotal))
      await asSystem(db)
      const order = await one<{ total_amount: string; delivery_charge: string; customer_note: string | null }>(db,
        `select total_amount, delivery_charge, customer_note from public.orders where id = $1`, [placed.order_id])
      expect(Number(order.total_amount)).toBe(Number(quote.total))
      expect(Number(order.delivery_charge)).toBe(Number(quote.delivery_charge))
      expect(order.customer_note).toBe('Gift wrap please')
      // The team's note on the order page (internal: never on a label or an invoice).
      const notes = await db.query<{ body: string; visibility: string; created_by_name: string }>(`select body, visibility::text, created_by_name from public.order_notes where order_id = $1`, [placed.order_id])
      expect(notes.rows).toEqual([{ body: 'This order was placed by the Fullfilio AI assistant in the Messenger chat. Please review and reconfirm the order details before processing. Customer\'s note: Gift wrap please',
        visibility: 'INTERNAL', created_by_name: 'AI assistant' }])
      // A repeated yes: the same order, no second note.
      await asService(db)
      await db.query(`select public.ai_place_order($1, $2)`, [m.conversation_id, id])
      await asSystem(db)
      expect(await value<number>(db, `select count(*)::int from public.order_notes where order_id = $1`, [placed.order_id])).toBe(1)
    }))

  it('a total that is no longer right (a price or the delivery charge changed): no order', () =>
    inTx(async (db) => {
      const { m, quote, pending } = await orderSetup(db)
      const id = '33333333-3333-4333-8333-333333333333'
      await pending(id, Number(quote.total) - 60)
      await expectError(db, `select public.ai_place_order($1, $2)`, [m.conversation_id, id], /TOTAL_CHANGED/)
      await asSystem(db)
      expect(await value<number>(db, `select count(*)::int from public.orders where idempotency_key = $1`, [`ai:${id}`])).toBe(0)
    }))
})

describe('AI Management: Advance payment and Spam', () => {
  it('a payment proof goes to Advance payment and waits for the team; a team reply moves it on', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5558201')
      const owner = await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-p1', 'bkash e advance dilam')
      await finish(db, m.conversation_id, { status: 'REPLIED', reply: 'Dhonnobad!', queue: 'PAYMENT', payment_note: 'bKash: screenshot sent, TrxID 9A7B6C5D4E, ৳200',
        handover_reason: 'Advance payment: bKash: screenshot sent', answered_until: ago(5) })
      await asUser(db, owner)
      const view = await value<{ queue: string; payment_note: string; mode: string }>(db, `select public.ai_conversation_view($1)`, [m.conversation_id])
      expect(view).toMatchObject({ queue: 'PAYMENT', payment_note: 'bKash: screenshot sent, TrxID 9A7B6C5D4E, ৳200', mode: 'HUMAN' })
      expect((await value<Record<string, number>>(db, `select public.ai_inbox_counts()`)).PAYMENT).toBe(1)
      const list = await value<{ items: Array<{ ai: { queue: string; payment: string } }> }>(db, `select public.ai_inbox_list($1::jsonb)`, [JSON.stringify({ queue: 'PAYMENT' })])
      expect(list.items[0].ai).toMatchObject({ queue: 'PAYMENT', payment: 'bKash: screenshot sent, TrxID 9A7B6C5D4E, ৳200' })
      await asSystem(db)
      expect(await value<string[]>(db, `select labels from public.inbox_conversations where id = $1`, [m.conversation_id])).toContain('Advance payment')

      // The team replies (the inbox records the reply as the service): the chat leaves Advance payment.
      await asService(db)
      await db.query(`select public.inbox_record_outgoing($1::jsonb, $2)`, [JSON.stringify({ conversation_id: m.conversation_id, external_id: 'staff-p1', body: 'Payment peyechi, order confirm.' }), owner])
      await asUser(db, owner)
      expect((await value<{ queue: string }>(db, `select public.ai_conversation_view($1)`, [m.conversation_id])).queue).toBe('RESOLVED')
    }))

  it('spam: nothing answered, the assistant stops there; the team can mark a chat as spam or take it back out', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5558301')
      const owner = await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-s1', 'boost your page 10k followers')
      await finish(db, m.conversation_id, { status: 'SKIPPED', queue: 'SPAM', spam_reason: 'An ad for another business', answered_until: ago(5) })
      await asUser(db, owner)
      const spam = await value<{ queue: string; spam_reason: string; mode: string }>(db, `select public.ai_conversation_view($1)`, [m.conversation_id])
      expect(spam).toMatchObject({ queue: 'SPAM', spam_reason: 'An ad for another business', mode: 'HUMAN' })
      expect((await value<Record<string, number>>(db, `select public.ai_inbox_counts()`)).SPAM).toBe(1)

      // Not spam: back to Active, and the assistant answers again.
      const back = await value<{ queue: string; mode: string; spam_reason: string | null }>(db, `select public.ai_mark_spam($1, false)`, [m.conversation_id])
      expect(back).toMatchObject({ queue: 'ACTIVE', mode: 'AI', spam_reason: null })

      // A team member marks another chat as spam.
      const other = await customerSays(db, fb, 'psid-s2', 'asdfgh')
      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      const marked = await value<{ queue: string; spam_reason: string }>(db, `select public.ai_mark_spam($1, true)`, [other.conversation_id])
      expect(marked).toMatchObject({ queue: 'SPAM', spam_reason: 'Marked as spam by the team' })
      await asSystem(db)
      expect(await value<string[]>(db, `select labels from public.inbox_conversations where id = $1`, [other.conversation_id])).toContain('Spam')
    }))

  // SQL 22 (11 Dec 2026): live, a chat the owner took out of Spam went straight back in, because the assistant answered
  // its waiting (abusive) messages and marked it spam again.
  it('a chat the team took out of Spam stays out: the assistant cannot put it back, only the team can', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db, '5558302')
      const owner = await turnOn(db, [fb])
      const m = await customerSays(db, fb, 'psid-s3', 'abusive words')
      await finish(db, m.conversation_id, { status: 'SKIPPED', queue: 'SPAM', spam_reason: 'Abusive words', answered_until: ago(5) })
      await asUser(db, owner)
      await db.query(`select public.ai_mark_spam($1, false)`, [m.conversation_id])

      // The assistant is told (its chat state), and its next run reports Spam again: the chat stays in Active.
      await asSystem(db)
      const ctx = await value<{ state: { spam_cleared_at: string | null } }>(db, `select public._ai_context($1)`, [m.conversation_id])
      expect(ctx.state.spam_cleared_at).not.toBeNull()
      await customerSays(db, fb, 'psid-s3', 'more abusive words')
      await finish(db, m.conversation_id, { status: 'SKIPPED', queue: 'SPAM', spam_reason: 'Abusive words', answered_until: ago(0) })
      await asUser(db, owner)
      expect(await value<{ queue: string; mode: string }>(db, `select public.ai_conversation_view($1)`, [m.conversation_id])).toMatchObject({ queue: 'ACTIVE', mode: 'AI' })

      // The team can still mark it spam; that clears the mark, and Not spam sets it again.
      expect(await value<{ queue: string }>(db, `select public.ai_mark_spam($1, true)`, [m.conversation_id])).toMatchObject({ queue: 'SPAM' })
      await asSystem(db)
      expect(await value(db, `select spam_cleared_at from public.ai_conversations where conversation_id = $1`, [m.conversation_id])).toBeNull()
      await asUser(db, owner)
      expect(await value<{ queue: string }>(db, `select public.ai_mark_spam($1, false)`, [m.conversation_id])).toMatchObject({ queue: 'ACTIVE' })
    }))
})

describe('several AI providers at once', () => {
  it('the first provider in Super Admin\'s list with its key answers; with none, the assistant is off', () =>
    inTx(async (db) => {
      await platform(db, { enabled: true, providers: [{ id: 'ANTHROPIC', on: true }, { id: 'GROQ', model: 'llama-3.1-8b-instant', on: true }, { id: 'GEMINI', on: true }] }, ['ai.gemini'])
      await asService(db, null)
      let p = await value<{ provider: string; model: string; has_key: boolean; providers: number }>(db, `select public._platform_ai_settings()`)
      expect(p).toMatchObject({ provider: 'GEMINI', model: 'gemini-3.5-flash-lite', has_key: true, providers: 1 })

      await db.query(`select public.platform_secret_store('ai.groq', '{"api_key": "gsk_not_real"}'::jsonb, 'gsk_…real', null)`)
      p = await value(db, `select public._platform_ai_settings()`)
      expect(p).toMatchObject({ provider: 'GROQ', model: 'llama-3.1-8b-instant', providers: 2 })

      await db.query(`select public.platform_secret_store('ai.anthropic', '{"api_key": "sk-ant-not-real"}'::jsonb, 'sk-a…real', null)`)
      p = await value(db, `select public._platform_ai_settings()`)
      expect(p).toMatchObject({ provider: 'ANTHROPIC', model: 'claude-opus-5-5', providers: 3 })

      // Switched off in the list: the next one answers.
      await platform(db, { enabled: true, providers: [{ id: 'ANTHROPIC', on: false }, { id: 'GROQ', on: true }] }, [])
      await asService(db, null)
      p = await value(db, `select public._platform_ai_settings()`)
      expect(p).toMatchObject({ provider: 'GROQ', model: 'llama-3.3-70b-versatile', providers: 1 })

      // The older one-provider setting still reads as before.
      await platform(db, { enabled: true, provider: 'OPENAI', model: 'gpt-4.1-mini' }, [])
      await asService(db, null)
      p = await value(db, `select public._platform_ai_settings()`)
      expect(p).toMatchObject({ provider: 'OPENAI', has_key: false })
    }))
})
