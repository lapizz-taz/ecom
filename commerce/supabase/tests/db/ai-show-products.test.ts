import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createProduct, createStaff, finishAiSetup } from '../support/fixtures'

afterAll(closePool)

// SQL 10 (8 Dec 2026): how each shop shows its products (all or a few at a time, the link, the feature, those out of
// stock), several products' details in one request, and the rest of an answer that did not fit in one server call
// (kept in the database, a few taken per call and ticked off one by one, stopped when the customer writes again,
// picked up by the every-minute run when no call came for it).

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

async function platform(db: Db) {
  await asSystem(db, null)
  await db.query(`insert into public.platform_settings (key, value) values ('ai_assistant', '{"enabled": true, "model": "gemini-3.5-flash-lite"}'::jsonb)
                  on conflict (key) do update set value = excluded.value`)
  await asService(db, null)
  await db.query(`select public.platform_secret_store('ai.gemini', '{"api_key": "test-key-not-real"}'::jsonb, 'test…key', null)`)
}

async function channel(db: Db, externalId = '5560001'): Promise<string> {
  await asService(db)
  return (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`,
    [JSON.stringify({ platform: 'FACEBOOK', external_id: externalId, name: 'Sonar Page' })])).id
}

type Ingested = { conversation_id: string; message_id: string }
async function customerSays(db: Db, ch: string, thread: string, body: string, secondsAgo = 10): Promise<Ingested> {
  await asService(db)
  const r = await value<Ingested>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Nadia' },
    message: { external_id: `m-${Math.random().toString(36).slice(2)}`, body, created_at: ago(secondsAgo) },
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

type Show = { show: number; link: boolean; feature: boolean; out_of_stock: boolean }
const cards = (n: number) => Array.from({ length: n }, (_, i) => ({ product_id: `p-${i + 1}`, title: `Bracelet ${i + 1}`, subtitle: 'Dam ৳409', feature: null, image_url: null, url: null }))
const unsent = (n: number) => ({ cards: cards(n), after: ['Kon bracelet ta order korte chan?'], lang: 'BANGLISH', at: new Date().toISOString() })

describe('how a shop shows its products', () => {
  it('saved by a manager, shown in the settings and given to the assistant; nothing saved means the default; others cannot change it', () =>
    inTx(async (db) => {
      await platform(db)
      const fb = await channel(db)
      const owner = await turnOn(db, [fb])
      // Nothing saved yet: the key is there, empty (the screens then show the default: all, with feature and link).
      const before = await value<{ settings: { products: Show | null } }>(db, `select public.ai_settings_view()`)
      expect('products' in before.settings).toBe(true)
      expect(before.settings.products).toBeNull()

      const view = await value<{ settings: { products: Show } }>(db, `select public.ai_products_save($1::jsonb)`, [JSON.stringify({ show: 5, link: false })])
      expect(view.settings.products).toEqual({ show: 5, link: false, feature: true, out_of_stock: true, send: 'CAROUSEL_LIMIT' })
      await expectError(db, `select public.ai_products_save($1::jsonb)`, [JSON.stringify({ show: 7 })], /3, 5 or 10 at a time/)
      await expectError(db, `select public.ai_products_save('[]'::jsonb)`, [], /choose how products are shown/)
      // Customers get what is published (SQL 12): the manager publishes the change.
      await db.query(`select public.ai_training_publish()`)

      // The assistant's context for a chat carries it.
      const m = await customerSays(db, fb, 'psid-s1', 'bracelet dekhao')
      await asService(db)
      const claim = await value<{ context: { settings: { products: Show; greeting: string | null } } }>(db, `select public.ai_claim($1, 0)`, [m.conversation_id])
      expect(claim.context.settings.products).toEqual({ show: 5, link: false, feature: true, out_of_stock: true, send: 'CAROUSEL_LIMIT' })

      // Saving the other settings leaves it alone; all of them again.
      await asUser(db, owner)
      await db.query(`select public.ai_settings_save($1::jsonb)`, [JSON.stringify({ shop_notes: 'Delivery in 2 days.' })])
      expect((await value<{ settings: { products: Show } }>(db, `select public.ai_settings_view()`)).settings.products.show).toBe(5)
      const all = await value<{ settings: { products: Show } }>(db, `select public.ai_products_save($1::jsonb)`, [JSON.stringify({ show: 0, link: true, feature: false, out_of_stock: false })])
      expect(all.settings.products).toEqual({ show: 0, link: true, feature: false, out_of_stock: false, send: 'CAROUSEL_LIMIT' })
      // How several products are sent (SQL 24, error #17765): carousel and the limit unless the store chose otherwise.
      const oneByOne = await value<{ settings: { products: Show } }>(db, `select public.ai_products_save($1::jsonb)`, [JSON.stringify({ show: 0, send: 'ONE_BY_ONE' })])
      expect(oneByOne.settings.products).toMatchObject({ send: 'ONE_BY_ONE' })
      const carousel = await value<{ settings: { products: Show } }>(db, `select public.ai_products_save($1::jsonb)`, [JSON.stringify({ show: 0, send: 'CAROUSEL' })])
      expect(carousel.settings.products).toMatchObject({ send: 'CAROUSEL' })
      await expectError(db, `select public.ai_products_save($1::jsonb)`, [JSON.stringify({ show: 0, send: 'EVERY_PHOTO' })], /Smart, a carousel or one by one/)

      const moderator = await createStaff(db, 'MODERATOR')
      await asUser(db, moderator)
      await expectError(db, `select public.ai_products_save($1::jsonb)`, [JSON.stringify({ show: 3 })], /permission|PERMISSION/i)
    }))
})

describe('several products in one request', () => {
  it('each as ai_product gives it, in the order asked; one that is not for sale comes back empty', () =>
    inTx(async (db) => {
      await platform(db)
      const owner = await turnOn(db, [await channel(db)])
      await asUser(db, owner)
      const a = await createProduct(db, { name: 'Moon Bracelet', price: 690, stock: 4 })
      const b = await createProduct(db, { name: 'Star Bracelet', price: 450, stock: 2 })
      const missing = '00000000-0000-4000-8000-0000000000aa'
      const list = await value<Array<{ product_id: string; name: string } | null>>(db, `select public.ai_products($1::uuid[])`, [[b.productId, missing, a.productId]])
      expect(list.map((p) => p?.name ?? null)).toEqual(['Star Bracelet', null, 'Moon Bracelet'])
      const one = await value<{ name: string }>(db, `select public.ai_product($1)`, [a.productId])
      expect(list[2]).toEqual(one)
      expect(await value(db, `select public.ai_products('{}'::uuid[])`)).toEqual([])
    }))
})

describe('the rest of an answer that did not fit in one server call', () => {
  type Taken = { cards: Array<{ title: string }>; left: number; lang: string; at: string; tries: number }
  const titles = (t: { cards: Array<{ title: string }> } | null) => (t?.cards ?? []).map((c) => c.title)
  const stored = async (db: Db, id: string) => (await one<{ unsent: { cards: unknown[]; taking: unknown[]; after: string[] } | null }>(db,
    `select unsent from public.ai_conversations where conversation_id = $1`, [id])).unsent

  /** A chat answered (nothing else due), with the assistant on. */
  async function answered(db: Db, thread: string) {
    await platform(db)
    const fb = await channel(db)
    const owner = await turnOn(db, [fb])
    const m = await customerSays(db, fb, thread, 'bracelet dekhao')
    await asService(db)
    const claim = await value<{ lease: string; last_customer_at: string }>(db, `select public.ai_claim($1, 0)`, [m.conversation_id])
    await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [m.conversation_id, claim.lease, JSON.stringify({ status: 'REPLIED', reply: 'Photos', answered_until: claim.last_customer_at })])
    // (Turning the assistant on also asks for the product photos to be described, which keeps the run awake: not here.)
    await asSystem(db)
    await db.query(`update public.ai_settings set photos_requested_at = null`)
    await asService(db)
    return { fb, owner, id: m.conversation_id, thread }
  }

  it('a few per call, each ticked off as it goes; the words after them once, when the last has gone', () =>
    inTx(async (db) => {
      const { id } = await answered(db, 'psid-u1')
      const rest = unsent(8)
      expect(await value<boolean>(db, `select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(rest)])).toBe(true)
      await expectError(db, `select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify({ cards: [], at: 'x' })], /nothing to keep/)
      await expectError(db, `select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(unsent(21))], /nothing to keep/)
      await expectError(db, `select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify({ cards: cards(2) })], /nothing to keep/)

      // The first call takes five: they are "being sent", three still wait.
      const first = await value<Taken>(db, `select public.ai_unsent_take($1, 5)`, [id])
      expect(titles(first)).toEqual(['Bracelet 1', 'Bracelet 2', 'Bracelet 3', 'Bracelet 4', 'Bracelet 5'])
      expect(first).toMatchObject({ left: 3, lang: 'BANGLISH', at: rest.at })
      expect((await stored(db, id))!.cards).toHaveLength(3)
      // The words after the last product are not handed out while products wait.
      expect(await value(db, `select public.ai_unsent_finish($1, $2)`, [id, rest.at])).toBeNull()
      // Each product that went is ticked off; the next may go.
      for (let i = 0; i < 5; i++) expect(await value<boolean>(db, `select public.ai_unsent_next($1, $2)`, [id, rest.at])).toBe(true)
      expect((await stored(db, id))!.taking).toEqual([])
      // Another answer's name gets nothing, and changes nothing.
      expect(await value<boolean>(db, `select public.ai_unsent_next($1, 'someone-else')`, [id])).toBe(false)
      expect(await value(db, `select public.ai_unsent_finish($1, 'someone-else')`, [id])).toBeNull()

      // The next call takes the last three (asking for five).
      const second = await value<Taken>(db, `select public.ai_unsent_take($1, 5)`, [id])
      expect(titles(second)).toEqual(['Bracelet 6', 'Bracelet 7', 'Bracelet 8'])
      expect(second.left).toBe(0)
      // Still being sent: the closing words wait.
      expect(await value(db, `select public.ai_unsent_finish($1, $2)`, [id, rest.at])).toBeNull()
      for (let i = 0; i < 3; i++) await db.query(`select public.ai_unsent_next($1, $2)`, [id, rest.at])
      expect(await value<string[]>(db, `select public.ai_unsent_finish($1, $2)`, [id, rest.at])).toEqual(['Kon bracelet ta order korte chan?'])
      // Once: nothing is left, for anyone.
      expect(await stored(db, id)).toBeNull()
      expect(await value(db, `select public.ai_unsent_finish($1, $2)`, [id, rest.at])).toBeNull()
      expect(await value(db, `select public.ai_unsent_take($1, 5)`, [id])).toBeNull()
      // A call with no room for even one takes none (and loses none).
      await db.query(`select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(unsent(2))])
      expect(await value<Taken>(db, `select public.ai_unsent_take($1, 0)`, [id])).toMatchObject({ cards: [], left: 2 })
      expect(titles(await value<Taken>(db, `select public.ai_unsent_take($1)`, [id]))).toEqual(['Bracelet 1', 'Bracelet 2'])
    }))

  it('a call that died mid-way loses nothing: what it took and did not send goes first again', () =>
    inTx(async (db) => {
      const { id } = await answered(db, 'psid-u2')
      const rest = unsent(8)
      await db.query(`select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(rest)])
      await db.query(`select public.ai_unsent_take($1, 5)`, [id])
      // Two went, then the call died.
      await db.query(`select public.ai_unsent_next($1, $2)`, [id, rest.at])
      await db.query(`select public.ai_unsent_next($1, $2)`, [id, rest.at])

      // Just taken from: the every-minute run leaves it alone (a call may still be sending).
      expect(await value<string[]>(db, `select public.ai_unsent_due(10)`)).toEqual([])
      expect(await value<boolean>(db, `select public.ai_due()`)).toBe(false)
      // 45 seconds without a call: the every-minute run wakes for it and lists it.
      await asSystem(db)
      await db.query(`update public.ai_conversations set unsent_at = now() - interval '50 seconds' where conversation_id = $1`, [id])
      await asService(db)
      expect(await value<boolean>(db, `select public.ai_due()`)).toBe(true)
      expect(await value<string[]>(db, `select public.ai_unsent_due(10)`)).toEqual([id])
      // Its take starts with the three the dead call did not send, then the ones that waited.
      const again = await value<Taken>(db, `select public.ai_unsent_take($1, 5)`, [id])
      expect(titles(again)).toEqual(['Bracelet 3', 'Bracelet 4', 'Bracelet 5', 'Bracelet 6', 'Bracelet 7'])
      expect(again.left).toBe(1)

      // Products went in the call before it died, so this one starts fresh (nothing is held against the first product).
      expect(again.tries).toBe(0)

      // 15 minutes after the answer: dropped, never sent late (however often calls came for it).
      await asSystem(db)
      await db.query(`update public.ai_conversations set unsent_saved_at = now() - interval '16 minutes' where conversation_id = $1`, [id])
      await asService(db)
      expect(await value<string[]>(db, `select public.ai_unsent_due(10)`)).toEqual([])
      expect(await value(db, `select public.ai_unsent_take($1, 5)`, [id])).toBeNull()
      expect(await stored(db, id)).toBeNull()
    }))

  it('a product that cannot be sent does not hold the others up, and a customer who cannot be reached is not tried for ever', () =>
    inTx(async (db) => {
      const { id } = await answered(db, 'psid-u5')
      const rest = unsent(4)
      await db.query(`select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(rest)])
      const take = () => value<Taken | null>(db, `select public.ai_unsent_take($1, 5)`, [id])
      // The first call takes all four and dies on the first (nothing ticked off).
      expect(await take()).toMatchObject({ tries: 0, left: 0 })
      // The second call gets them again and is told one call before it sent nothing (it sends the first without its photo).
      const second = await take()
      expect(second!.tries).toBe(1)
      expect(titles(second)).toEqual(['Bracelet 1', 'Bracelet 2', 'Bracelet 3', 'Bracelet 4'])
      // Nothing again: the first product is left out, the others go.
      const third = await take()
      expect(third!.tries).toBe(2)
      expect(titles(third)).toEqual(['Bracelet 2', 'Bracelet 3', 'Bracelet 4'])
      expect(await value<boolean>(db, `select public.ai_unsent_next($1, $2)`, [id, rest.at])).toBe(true)
      // A product went: the count starts again, even with products still taken (the call ran out of time).
      const fourth = await take()
      expect(fourth!.tries).toBe(0)
      expect(titles(fourth)).toEqual(['Bracelet 3', 'Bracelet 4'])
      // From here nothing goes any more (the customer blocked the page): four calls in a row, then the rest is dropped.
      expect((await take())!.tries).toBe(1)
      const dropped = await take()
      expect(dropped!.tries).toBe(2)
      expect(titles(dropped)).toEqual(['Bracelet 4'])
      expect((await take())!.tries).toBe(3)
      expect(await take()).toBeNull()
      expect(await stored(db, id)).toBeNull()
      expect(await value<string[]>(db, `select public.ai_unsent_due(10)`)).toEqual([])
    }))

  it('the customer writes again: nothing more goes, and the new answer gets the products that were not sent', () =>
    inTx(async (db) => {
      const { fb, id, thread } = await answered(db, 'psid-u3')
      const rest = unsent(8)
      await db.query(`select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(rest)])
      await db.query(`select public.ai_unsent_take($1, 5)`, [id])
      expect(await value<boolean>(db, `select public.ai_unsent_next($1, $2)`, [id, rest.at])).toBe(true)

      // The customer writes while the second of the five is being sent.
      const m2 = await customerSays(db, fb, thread, 'eta nibo', 2)
      expect(m2.conversation_id).toBe(id)
      await asService(db)
      // That one went (it is ticked off), and the answer is no: the call stops.
      expect(await value<boolean>(db, `select public.ai_unsent_next($1, $2)`, [id, rest.at])).toBe(false)
      // No call takes more, and the question which one to order is not asked.
      expect(await value(db, `select public.ai_unsent_take($1, 5)`, [id])).toBeNull()
      expect(await value(db, `select public.ai_unsent_finish($1, $2)`, [id, rest.at])).toBeNull()
      // Kept for the new answer: it reads the six that did not go, in their order. Reading drops nothing, so an
      // answer that fails and is tried again reads them again.
      const claim = await value<{ lease: string; last_customer_at: string }>(db, `select public.ai_claim($1, 0)`, [id])
      expect(claim.lease).toBeTruthy()
      const peek = () => value<{ cards: Array<{ title: string }>; at: string } | null>(db, `select public.ai_unsent_peek($1)`, [id])
      const waiting = await peek()
      expect(titles(waiting)).toEqual(['Bracelet 3', 'Bracelet 4', 'Bracelet 5', 'Bracelet 6', 'Bracelet 7', 'Bracelet 8'])
      expect(waiting!.at).toBe(rest.at)
      expect(titles(await peek())).toHaveLength(6)
      // While the answer is being written no call takes from it.
      expect(await value(db, `select public.ai_unsent_take($1, 5)`, [id])).toBeNull()
      // Once it has answered, it drops them: only that answer's (another name drops nothing).
      expect(await value<boolean>(db, `select public.ai_unsent_stop($1, 'someone-else')`, [id])).toBe(false)
      expect(await value<boolean>(db, `select public.ai_unsent_stop($1, $2)`, [id, rest.at])).toBe(true)
      expect(await stored(db, id)).toBeNull()
      expect(await peek()).toBeNull()
      expect(await value<boolean>(db, `select public.ai_unsent_stop($1)`, [id])).toBe(false)
      // The old call, still running, is told no.
      expect(await value<boolean>(db, `select public.ai_unsent_next($1, $2)`, [id, rest.at])).toBe(false)

      // While the new answer is being written, its own rest can be saved; no call takes from it until it is finished.
      const mine = { ...unsent(4), at: 'the-new-answer' }
      await db.query(`select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(mine)])
      expect(await value(db, `select public.ai_unsent_take($1, 5)`, [id])).toBeNull()
      await db.query(`select public.ai_finish($1, $2, $3::jsonb)`, [id, claim.lease, JSON.stringify({ status: 'REPLIED', reply: 'Rings', answered_until: claim.last_customer_at })])
      expect(titles(await value<Taken>(db, `select public.ai_unsent_take($1, 5)`, [id]))).toHaveLength(4)
      // The older answer's call cannot tick off or finish the newer one's.
      expect(await value<boolean>(db, `select public.ai_unsent_next($1, $2)`, [id, rest.at])).toBe(false)
      expect((await stored(db, id))!.taking).toHaveLength(4)
    }))

  it('a person takes the chat over: the rest is dropped; only the server reaches any of it', () =>
    inTx(async (db) => {
      const { owner, id } = await answered(db, 'psid-u4')
      const rest = unsent(6)
      await db.query(`select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(rest)])
      await db.query(`select public.ai_unsent_take($1, 5)`, [id])
      await asUser(db, owner)
      await db.query(`select public.ai_take_over($1)`, [id])
      await asService(db)
      // The call in flight is told no, and nothing more is handed out.
      expect(await value<boolean>(db, `select public.ai_unsent_next($1, $2)`, [id, rest.at])).toBe(false)
      expect(await value(db, `select public.ai_unsent_take($1, 5)`, [id])).toBeNull()
      expect(await stored(db, id)).toBeNull()

      // Without pg_net (this test database) the server cannot be called back: the caller carries on by itself.
      expect(await value<boolean>(db, `select public.ai_kick($1)`, [id])).toBe(false)

      // Staff cannot reach any of it.
      await asUser(db, owner)
      await expectError(db, `select public.ai_unsent_save($1, $2::jsonb)`, [id, JSON.stringify(unsent(1))], /permission|PERMISSION/i)
      await expectError(db, `select public.ai_unsent_take($1, 5)`, [id], /permission|PERMISSION/i)
      await expectError(db, `select public.ai_unsent_next($1, 'x')`, [id], /permission|PERMISSION/i)
      await expectError(db, `select public.ai_unsent_finish($1, 'x')`, [id], /permission|PERMISSION/i)
      await expectError(db, `select public.ai_unsent_peek($1)`, [id], /permission|PERMISSION/i)
      await expectError(db, `select public.ai_unsent_stop($1)`, [id], /permission|PERMISSION/i)
      await expectError(db, `select public.ai_unsent_due(10)`, [], /permission|PERMISSION/i)
      await expectError(db, `select public.ai_kick($1)`, [id], /permission|PERMISSION/i)
    }))
})
