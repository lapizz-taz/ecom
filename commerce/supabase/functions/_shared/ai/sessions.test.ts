import { describe, expect, it, vi } from 'vitest'
import { runTurn } from './engine.ts'
import { buildHistory, sentText, systemPrompt } from './prompt.ts'
import { practiceChat, practiceContext } from './provider-check.ts'
import { focusFromHistory, SESSION_GAP_MS, sessionOf } from './session.ts'
import type { AiContext, AiMessage, CatalogHit, ProductDetail, ToolEnv } from './types.ts'

// The owner's list of 9 Dec 2026 ("Master prompt for the AI inbox"), at the engine: every model reads the same chat
// (the team's replies and photos too), the latest correction wins, the right colour's photo goes or none, a chat
// session ends after 12 hours without a customer message, the greeting goes once per session with the AI still
// answering, and "hey" never brings photos by itself.

type Reply = { text?: string; calls?: Array<{ name: string; args: Record<string, unknown> }> }
function fakeModel(script: Reply[]) {
  const requests: Array<{ systemInstruction: { parts: Array<{ text: string }> }; contents: Array<{ role: string; parts: Array<{ text?: string }> }> }> = []
  const f = vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)))
    const r = script.shift() ?? { text: '' }
    const parts = r.calls ? r.calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) : [{ text: r.text ?? '' }]
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 } }), { status: 200 })
  })
  return { f, requests }
}
const system = (m: ReturnType<typeof fakeModel>, i = 0) => m.requests[i].systemInstruction.parts[0].text
const chat = (m: ReturnType<typeof fakeModel>, i = 0) => m.requests[i].contents.map((c) => `${c.role}: ${c.parts.map((p) => p.text ?? '').join(' | ')}`).join('\n')

const now = new Date('2026-12-09T10:00:00Z')
const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString()
const msg = (id: string, direction: 'IN' | 'OUT', body: string | null, ago: number, extra: Partial<AiMessage> = {}): AiMessage =>
  ({ id, direction, body, attachments: [], transcript: null, created_at: at(ago), auto_kind: direction === 'OUT' ? 'AI' : null, staff: false, ...extra })

const GOLD = 'https://cdn.example.com/leaf-gold.jpg'
const SILVER = 'https://cdn.example.com/leaf-silver.jpg'
const leaf: ProductDetail = {
  product_id: 'p-leaf', name: 'Leaf Bracelet', category: 'Bracelets', description: 'Stainless steel, tarnish free', option_names: ['Colour'], shipping_note: null,
  images: [GOLD, SILVER], link: 'https://shop.example.com/products/leaf-bracelet',
  variants: [
    { variant_id: 'v-gold', title: 'Gold', color: 'Gold', price: 690, in_stock: true, available: 8 },
    { variant_id: 'v-silver', title: 'Silver', color: 'Silver', price: 650, in_stock: true, available: 0 },
  ],
}
const hit: CatalogHit = { product_id: 'p-leaf', name: 'Leaf Bracelet', category: 'Bracelets', price_min: 650, price_max: 690, in_stock: true, variants: 2, image_url: GOLD, link: leaf.link }

function env(over: Partial<ToolEnv> = {}): ToolEnv {
  return {
    preview: false,
    searchProducts: async () => [hit],
    product: async (id) => (id === 'p-leaf' ? leaf : null),
    products: async (ids) => ids.map((id) => (id === 'p-leaf' ? leaf : null)),
    catalogBrief: async () => [{ product_id: 'p-leaf', name: 'Leaf Bracelet', category: 'Bracelets', image_url: GOLD }],
    variantImages: async () => ({ 'v-gold': GOLD, 'v-silver': SILVER }),
    quote: async () => { throw new Error('not used') },
    findOrders: async () => ({ verified_by: null, orders: [], needs: [] }),
    placeOrder: async () => { throw new Error('not used') },
    applyChange: async () => { throw new Error('not used') },
    createTicket: async (kind) => ({ id: 't1', number: 1001, kind, status: 'OPEN', new: true }),
    image: async () => null,
    customerMedia: async () => null,
    ...over,
  }
}

function context(messages: AiMessage[], over: Partial<AiContext> = {}, state: Partial<AiContext['state']> = {}): AiContext {
  const lastOut = [...messages].reverse().find((m) => m.direction === 'OUT')
  return {
    conversation: { id: 'c1', thread_key: 'psid-1', customer_name: 'Nadia', customer_phone: null, customer_address: null, linked_order_id: null },
    channel: { id: 'ch1', platform: 'FACEBOOK', name: 'Shop page', external_id: '1', page_id: null },
    shop: { name: 'Sonar' },
    settings: { reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', shop_notes: '', handover_notes: '', greeting: null },
    platform: { enabled: true, model: 'gemini-3.5-flash-lite' },
    state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: lastOut?.created_at ?? null, ...state },
    messages, examples: [], product_map: [{ name: 'Bracelet', words: ['bracelet', 'churi'], count: 4 }, { name: 'Ring', words: ['ring', 'angti'], count: 6 }], ...over,
  }
}
const model = (f: ReturnType<typeof fakeModel>['f']) => ({ apiKey: 'test', model: 'gemini-3.5-flash-lite', fetch: f as unknown as typeof fetch })
const GREETING = 'Assalamu alaikum! Sonar e shagotom.'
const greeted = (messages: AiMessage[], state: Partial<AiContext['state']> = {}) => context(messages, { settings: { ...context([]).settings, greeting: GREETING } }, state)

describe('a chat session: 12 hours without a customer message ends it', () => {
  it('is worked out from the customer\'s own messages: a gap of 12 hours starts a new one', () => {
    const day = [msg('a', 'IN', 'Bracelet ache?', 14 * 60), msg('b', 'OUT', 'Ji ache', 14 * 60 - 1), msg('c', 'IN', 'etar pic dao', 1)]
    const s = sessionOf(day, { session: day[0].created_at, focus: { product_id: 'p-leaf', name: 'Leaf Bracelet' } })
    expect(s.fresh).toBe(true)
    expect(s.start).toBe(day[2].created_at)
    expect(s.messages.map((m) => m.id)).toEqual(['c'])
    // Just under 12 hours: the same session.
    const near = [msg('a', 'IN', 'Bracelet ache?', 12 * 60 - 1), msg('c', 'IN', 'etar pic dao', 0)]
    expect(sessionOf(near, {})).toMatchObject({ fresh: false, start: near[0].created_at })
    expect(SESSION_GAP_MS).toBe(12 * 3600_000)
  })

  it('a reply from the team or the assistant, a retry or another model never restarts the clock', () => {
    // The customer wrote 13 hours ago; the team replied an hour ago; the customer writes now: a new session all the same.
    const m = [msg('a', 'IN', 'Bracelet ache?', 13 * 60), msg('b', 'OUT', 'Ji apu', 60, { staff: true, auto_kind: null }), msg('c', 'IN', 'hello', 0)]
    expect(sessionOf(m, { session: m[0].created_at })).toMatchObject({ fresh: true, start: m[2].created_at })
    // The same session read again (a retry, another model, the channel connected again): nothing is fresh.
    expect(sessionOf(m, { session: m[2].created_at })).toMatchObject({ fresh: false, start: m[2].created_at })
    // When the break is no longer among the messages read, the session remembered stands.
    const later = [msg('c', 'IN', 'hello', 30), msg('d', 'OUT', 'Ji bolun', 29), msg('e', 'IN', 'ring ache?', 0)]
    expect(sessionOf(later, { session: 'earlier' })).toMatchObject({ fresh: false, start: 'earlier' })
  })

  it('after 12 hours away "etar pic dao" has nothing to refer to: the earlier chat and what was remembered are not used, and the shop greets once more', async () => {
    const m = fakeModel([{ text: 'Kon product er pic chan apu? Naam ta bolben?' }])
    const history = [
      msg('m1', 'IN', 'Bracelet ache?', 13 * 60), msg('o1', 'OUT', '', 13 * 60 - 1, { attachments: [{ type: 'image', product_id: 'p-leaf', name: 'Leaf Bracelet' }] }),
      msg('m2', 'IN', 'etar pic dao', 1),
    ]
    const r = await runTurn(greeted(history, { memory: { session: history[0].created_at, focus: { product_id: 'p-leaf', name: 'Leaf Bracelet' }, browse: { query: 'bracelet', kind: 'bracelet', words: ['bracelet'], extra: [], at: at(13 * 60), shown: ['p-leaf'] } },
      pending: null, answered_until: history[1].created_at }), { env: env(), gemini: model(m.f), now: () => now })
    // A new session: its greeting, then the AI's question which product they mean. No photo.
    expect(r.outgoing).toEqual([{ kind: 'text', text: GREETING }, { kind: 'text', text: 'Kon product er pic chan apu? Naam ta bolben?' }])
    // The model saw only the new session's message, and nothing remembered from the old one.
    expect(chat(m)).not.toContain('Bracelet ache?')
    expect(system(m)).not.toContain('Leaf Bracelet')
    expect(system(m)).toContain('(nothing yet)')
    // What is saved now belongs to the new session.
    expect(r.state.memory.session).toBe(history[2].created_at)
    expect(r.state.memory.focus).toBeUndefined()
    expect(r.state.steps.some((s) => s.tool === 'session')).toBe(true)
  })

  it('a summary waiting for a yes does not survive 12 hours away', async () => {
    const m = fakeModel([{ text: 'Ji apu, ki lagbe bolun?' }])
    const history = [msg('m1', 'IN', 'order korbo', 13 * 60), msg('o1', 'OUT', 'Summary…', 13 * 60 - 1), msg('m2', 'IN', 'ji', 1)]
    const pending = { id: 'x', kind: 'NEW_ORDER' as const, total: 750, summary: 'Leaf Bracelet × 1: ৳690', created_at: at(13 * 60) }
    const r = await runTurn(context(history, {}, { memory: { session: history[0].created_at }, pending, answered_until: history[1].created_at }), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(system(m)).not.toContain('waiting for the customer\'s yes')
  })
})

describe('the greeting: once per session, and the AI answers whatever they wrote', () => {
  it('"Hey": the greeting, once, and no product photo', async () => {
    const m = fakeModel([{ text: 'NONE' }])
    const r = await runTurn(greeted([msg('m1', 'IN', 'Hey', 0)]), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: GREETING }])
    expect(r.handoff).toBe(false)
  })

  it('a question as the first message: greeted and answered in the same reply', async () => {
    const m = fakeModel([{ calls: [{ name: 'get_product', args: { product_id: 'p-leaf' } }] }, { text: 'Leaf Bracelet silver er dam ৳650 apu.' }])
    const r = await runTurn(greeted([msg('m1', 'IN', 'Silver bracelet er price koto?', 0)]), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: GREETING }, { kind: 'text', text: 'Leaf Bracelet silver er dam ৳650 apu.' }])
  })

  it('the next message in the session is not greeted again, whichever model answers', async () => {
    const m = fakeModel([{ calls: [{ name: 'send_product_photos', args: { product_ids: ['p-leaf'], variant_id: 'v-silver' } }] }])
    const history = [msg('m1', 'IN', 'Silver bracelet er price koto?', 5), msg('o0', 'OUT', GREETING, 4), msg('o1', 'OUT', 'Leaf Bracelet silver er dam ৳650 apu.', 4), msg('m2', 'IN', 'Pic dao', 0)]
    const r = await runTurn(greeted(history, { memory: { session: history[0].created_at, focus: { product_id: 'p-leaf', name: 'Leaf Bracelet' } } }), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.outgoing[0]).toMatchObject({ kind: 'cards', cards: [{ title: 'Leaf Bracelet (Silver)', image_url: SILVER }] })
    expect(r.outgoing.some((o) => o.kind === 'text' && o.text === GREETING)).toBe(false)
    expect(system(m)).not.toContain('GREETING')
  })

  it('a team member already answered in this session: no greeting on top of theirs', async () => {
    const m = fakeModel([{ text: 'Ji apu, ache.' }])
    const history = [msg('m1', 'IN', 'hello', 5), msg('o1', 'OUT', 'Hello apu!', 4, { staff: true, auto_kind: null }), msg('m2', 'IN', 'ring ache?', 0)]
    const r = await runTurn(greeted(history), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Ji apu, ache.' }])
  })

  it('the model fails on the first message: nothing is sent, so the chat waits in Unreplied and the greeting is not sent twice on the retry', async () => {
    const down = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'overloaded', status: 'UNAVAILABLE' } }), { status: 503 }))
    await expect(runTurn(greeted([msg('m1', 'IN', 'delivery charge koto?', 0)]), { env: env(), gemini: { apiKey: 'k', model: 'gemini-3.5-flash-lite', fetch: down as unknown as typeof fetch }, now: () => now }))
      .rejects.toThrow()
  })
})

describe('every model reads the same chat, the team\'s part too', () => {
  it('a photo the team or the assistant sent appears with the product it shows', () => {
    const team = msg('o1', 'OUT', 'Leaf Bracelet\nPrice: ৳690', 5, { staff: true, auto_kind: null, attachments: [{ type: 'image', product_id: 'p-leaf', name: 'Leaf Bracelet' }] })
    expect(sentText(team)).toBe('(sent the photo of Leaf Bracelet, product_id p-leaf) Leaf Bracelet\nPrice: ৳690')
    expect(sentText(msg('o2', 'OUT', null, 5, { attachments: [{ type: 'image' }] }))).toBe('(sent a photo)')
    const h = buildHistory([msg('m1', 'IN', 'Bracelet ache?', 6), team, msg('m2', 'IN', 'silver ta chai', 1)], team.created_at, new Map())
    expect(h.contents.map((c) => c.parts.map((p) => ('text' in p ? p.text : '')).join(' '))).toEqual([
      '[m1] Bracelet ache?', '[team] (sent the photo of Leaf Bracelet, product_id p-leaf) Leaf Bracelet\nPrice: ৳690', '[m2] silver ta chai'])
  })

  it('the team showed the gold one, the customer asked for silver, another model takes over: "etar pic dao" sends the silver one\'s own photo, once', async () => {
    const m = fakeModel([
      { calls: [{ name: 'get_product', args: { product_id: 'p-leaf' } }] },
      { calls: [{ name: 'send_product_photos', args: { product_ids: ['p-leaf'], variant_id: 'v-silver' } }] },
    ])
    const history = [
      msg('m1', 'IN', 'Bracelet ache?', 9),
      msg('o1', 'OUT', 'Leaf Bracelet\nPrice: ৳690', 8, { staff: true, auto_kind: null, attachments: [{ type: 'image', product_id: 'p-leaf', name: 'Leaf Bracelet (Gold)' }] }),
      msg('m2', 'IN', 'silver ta chai', 6), msg('o2', 'OUT', 'Ji apu, silver o ache.', 5, { staff: true, auto_kind: null }), msg('m3', 'IN', 'etar pic dao', 1),
    ]
    // Nothing was remembered (the chat was the team's, and the model is new): the chat itself says it all.
    const r = await runTurn(context(history, { platform: { enabled: true, model: 'llama-3.3-70b-versatile' } }), { env: env(), gemini: model(m.f), now: () => now })
    const cards = r.outgoing.flatMap((o) => (o.kind === 'cards' ? o.cards : []))
    expect(cards).toEqual([{ product_id: 'p-leaf', title: 'Leaf Bracelet (Silver)', subtitle: 'Dam ৳650', image_url: SILVER, url: leaf.link, feature: 'Stainless steel · Tarnish free' }])
    // The model read the team's exchange, and was told to.
    expect(chat(m)).toContain('[team] (sent the photo of Leaf Bracelet (Gold), product_id p-leaf)')
    expect(chat(m)).toContain('silver ta chai')
    expect(system(m)).toContain('READ THE CHAT FIRST')
    expect(system(m)).toContain('The customer\'s latest correction wins')
    // The product the chat is about was read from the team's photo, and the colour chosen is remembered for the next model.
    expect(system(m)).toContain('Product the conversation is about: Leaf Bracelet (Gold) (product_id p-leaf)')
    expect(r.state.memory.focus).toEqual({ product_id: 'p-leaf', name: 'Leaf Bracelet', variant_id: 'v-silver', variant: 'Silver' })
    const next = systemPrompt({ context: context(history), lang: 'BANGLISH', memory: r.state.memory, pending: null, now })
    expect(next).toContain('of it the customer chose: Silver (variant_id v-silver)')
  })

  it('the silver one has no photo of its own: the customer is told, the gold photo is never sent in its place', async () => {
    const m = fakeModel([
      { calls: [{ name: 'send_product_photos', args: { product_ids: ['p-leaf'], variant_id: 'v-silver' } }] },
      { text: 'Apu, silver tar alada chobi ekhono nei. Main chobi ta pathabo, na team ke bolbo?' },
    ])
    const history = [msg('m1', 'IN', 'Leaf bracelet silver tar pic dao', 0)]
    const r = await runTurn(context(history), { env: env({ variantImages: async () => ({ 'v-gold': GOLD }) }), gemini: model(m.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Apu, silver tar alada chobi ekhono nei. Main chobi ta pathabo, na team ke bolbo?' }])
    expect(r.state.steps.find((s) => s.tool === 'send_product_photos')?.note).toBe('Leaf Bracelet has no photo of its own for Silver: no other colour\'s photo was sent')
  })

  it('variants that only differ by size share the product\'s photo', async () => {
    const sized: ProductDetail = { ...leaf, option_names: ['Size'], variants: [{ variant_id: 'v-7', title: '7', size: '7', price: 690, in_stock: true }, { variant_id: 'v-8', title: '8', size: '8', price: 690, in_stock: true }] }
    const m = fakeModel([{ calls: [{ name: 'send_product_photos', args: { product_ids: ['p-leaf'], variant_id: 'v-8' } }] }])
    const r = await runTurn(context([msg('m1', 'IN', 'size 8 er pic dao', 0)]), { env: env({ product: async () => sized, products: async () => [sized], variantImages: async () => ({}) }), gemini: model(m.f), now: () => now })
    expect(r.outgoing[0]).toMatchObject({ kind: 'cards', cards: [{ title: 'Leaf Bracelet (8)', image_url: GOLD }] })
  })

  it('a variant_id that is not the product\'s is refused, not guessed', async () => {
    const m = fakeModel([{ calls: [{ name: 'send_product_photos', args: { product_ids: ['p-leaf'], variant_id: 'v-unknown' } }] }, { text: 'Kon colour ta chan apu, gold na silver?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'oitar pic', 0)]), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Kon colour ta chan apu, gold na silver?' }])
  })

  it('the product a session is about is read from the one photo the shop last sent; several sent together are no single product', () => {
    const one = [msg('o1', 'OUT', '', 5, { attachments: [{ type: 'image', product_id: 'p-leaf', name: 'Leaf Bracelet' }] })]
    expect(focusFromHistory(one)).toEqual({ product_id: 'p-leaf', name: 'Leaf Bracelet' })
    const two = [...one, msg('o2', 'OUT', '', 5, { attachments: [{ type: 'image', product_id: 'p-x', name: 'Moon Ring' }] })]
    expect(focusFromHistory(two)).toBeNull()
    // An older photo, then a later one alone: the later one.
    const later = [msg('o0', 'OUT', '', 60, { attachments: [{ type: 'image', product_id: 'p-x', name: 'Moon Ring' }] }), ...one]
    expect(focusFromHistory(later)).toEqual({ product_id: 'p-leaf', name: 'Leaf Bracelet' })
    expect(focusFromHistory([msg('m1', 'IN', 'hi', 1)])).toBeNull()
  })
})

describe('photos only when the message asks', () => {
  it('the instructions: the latest messages decide, everything only when they ask for everything, a vague want gets a question', async () => {
    const m = fakeModel([{ text: 'Amader bracelet ar ring ache apu. Kon ta dekhte chan?' }])
    // The owner's live chat, 9 Dec 2026: "Amr kichu product lgbe", "Hey", "Hey" got every product's photo.
    const r = await runTurn(context([msg('m1', 'IN', 'Amr kichu product lgbe', 3), msg('m2', 'IN', 'Hey', 1), msg('m3', 'IN', 'Hey', 0)], {}, { answered_until: null }), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Amader bracelet ar ring ache apu. Kon ta dekhte chan?' }])
    const rules = system(m)
    expect(rules).toContain('Send photos only when those messages ask to see products or pictures')
    expect(rules).toContain('Products or photos shown or talked about earlier are never a reason to send photos again')
    expect(rules).toContain('Use it only when the customer asks, in their own words, to see every product of the shop')
    // "Show all" after a kind means that kind (the owner's live chat, 9 Dec 2026).
    expect(rules).toContain('means all of THAT kind')
    expect(rules).toContain('do not send photos yet')
    // The kinds the shop sells are there to answer with.
    expect(rules).toContain('- Bracelet (4 products)')
  })

  it('"hey" after products were shown: words only (the model decides; nothing is added by itself)', async () => {
    const m = fakeModel([{ text: 'Ji apu, bolun?' }])
    const history = [msg('m1', 'IN', 'bracelet dekhan', 30), msg('o1', 'OUT', '', 29, { attachments: [{ type: 'image', product_id: 'p-leaf', name: 'Leaf Bracelet' }] }),
      msg('o2', 'OUT', 'Leaf Bracelet\nDam ৳690', 29), msg('m2', 'IN', 'hey', 0)]
    const r = await runTurn(context(history, {}, { memory: { session: history[0].created_at, browse: { query: 'bracelet', kind: 'bracelet', words: ['bracelet'], extra: [], at: at(29), shown: ['p-leaf'], left: 3 } } }),
      { env: env(), gemini: model(m.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Ji apu, bolun?' }])
  })
})

describe('a new AI model answers a practice chat before it answers customers', () => {
  const call = (f: ReturnType<typeof fakeModel>['f']) => practiceChat({ provider: 'GEMINI', apiKey: 'k', model: 'gemini-3.5-flash-lite' }, f as unknown as typeof fetch)

  it('it passes when it reads the team\'s exchange and sends the silver one\'s photo, once', async () => {
    const m = fakeModel([{ calls: [{ name: 'get_product', args: { product_id: 'practice-bracelet' } }] },
      { calls: [{ name: 'send_product_photos', args: { product_ids: ['practice-bracelet'], variant_id: 'practice-silver' } }] }])
    expect(await call(m.f)).toEqual({ ok: true })
    // The practice chat is the acceptance case: the team showed gold, the customer asked for silver.
    expect(practiceContext().messages.map((x) => x.body)).toEqual(['Bracelet ache?', 'Leaf Bracelet\nPrice: ৳690', 'silver ta chai', 'Ji apu, silver o ache. Dam ৳650.', 'etar pic dao'])
    expect(chat(m)).toContain('[team] (sent the photo of Leaf Bracelet (Gold), product_id practice-bracelet)')
  })

  it('it fails, with what it did, when it sends the gold photo, several photos, words only, or does not answer', async () => {
    const gold = await call(fakeModel([{ calls: [{ name: 'send_product_photos', args: { product_ids: ['practice-bracelet'], variant_id: 'practice-gold' } }] }]).f)
    expect(gold).toEqual({ ok: false, error: expect.stringContaining('it sent the gold one\'s photo') })
    const words = await call(fakeModel([{ text: 'Sure! Which product do you mean?' }]).f)
    expect(words).toEqual({ ok: false, error: expect.stringContaining('it only wrote "Sure! Which product do you mean?"') })
    const whole = await call(fakeModel([{ calls: [{ name: 'send_product_photos', args: { product_ids: ['practice-bracelet'] } }] }]).f)
    expect(whole).toEqual({ ok: false, error: expect.stringContaining('it sent the gold one\'s photo') })
    const down = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'model not found', status: 'NOT_FOUND' } }), { status: 404 }))
    const none = await practiceChat({ provider: 'GEMINI', apiKey: 'k', model: 'x' }, down as unknown as typeof fetch)
    expect(none).toEqual({ ok: false, error: expect.stringContaining('In a practice chat the model did not answer') })
  })
})

describe('the same chat for every provider: whichever model is switched to reads the team\'s exchange and sends the silver one', () => {
  const steps = [{ name: 'get_product', args: { product_id: 'practice-bracelet' } }, { name: 'send_product_photos', args: { product_ids: ['practice-bracelet'], variant_id: 'practice-silver' } }]

  /** A provider that speaks OpenAI's Chat Completions (OpenAI, Groq, OpenRouter, a custom address). */
  function openAiStyle() {
    const bodies: string[] = []
    let n = 0
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body))
      const c = steps[n++]
      const message = c ? { role: 'assistant', content: null, tool_calls: [{ id: `call_${n}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }] } : { role: 'assistant', content: '' }
      return new Response(JSON.stringify({ choices: [{ message, finish_reason: c ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    return { f, bodies }
  }
  /** Claude's Messages API. */
  function claude() {
    const bodies: string[] = []
    let n = 0
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body))
      const c = steps[n++]
      const content = c ? [{ type: 'tool_use', id: `toolu_${n}`, name: c.name, input: c.args }] : [{ type: 'text', text: '' }]
      return new Response(JSON.stringify({ id: `msg_${n}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content, stop_reason: c ? 'tool_use' : 'end_turn', stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    return { f, bodies }
  }

  it.each([
    ['OPENAI', 'gpt-4.1-mini', undefined], ['GROQ', 'llama-3.3-70b-versatile', undefined], ['OPENROUTER', 'openrouter/auto', undefined], ['CUSTOM', 'qwen-max', 'https://router.example.com/v1'],
  ] as const)('%s', async (provider, modelName, baseUrl) => {
    const m = openAiStyle()
    expect(await practiceChat({ provider, apiKey: 'k', model: modelName, baseUrl }, m.f as unknown as typeof fetch)).toEqual({ ok: true })
    // It was given the whole chat: the team's gold photo, the customer's correction, the question, and the same instructions.
    expect(m.bodies[0]).toContain('sent the photo of Leaf Bracelet (Gold), product_id practice-bracelet')
    expect(m.bodies[0]).toContain('silver ta chai')
    expect(m.bodies[0]).toContain('etar pic dao')
    expect(m.bodies[0]).toContain('READ THE CHAT FIRST')
  })

  it('ANTHROPIC', async () => {
    const m = claude()
    expect(await practiceChat({ provider: 'ANTHROPIC', apiKey: 'k', model: 'claude-haiku-5-5' }, m.f as unknown as typeof fetch)).toEqual({ ok: true })
    expect(m.bodies[0]).toContain('sent the photo of Leaf Bracelet (Gold), product_id practice-bracelet')
    expect(m.bodies[0]).toContain('silver ta chai')
    expect(m.bodies[0]).toContain('READ THE CHAT FIRST')
  })
})
