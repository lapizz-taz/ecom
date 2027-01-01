import { describe, expect, it, vi } from 'vitest'
import { notShown } from './availability.ts'
import { quantityWritten } from './confirm.ts'
import { clearCatalogCache, DEFAULT_HANDOFF, geminiAudioForms, runTurn, splitText, transcribe } from './engine.ts'
import { customerMedia, sniffAudio } from './media.ts'
import { checkGeminiKey, DEFAULT_MODEL, friendlyGeminiError, GEMINI_KEY_PATTERN, generate, GeminiError, KEY_CHECK_PROMPT, suggestedModel } from './gemini.ts'
import { askedLanguage, detectLanguage, replyLanguage, taka, wrongScript } from './language.ts'
import { mentionsAmount, statusLine } from './summary.ts'
import { detectProblem, rankExamples, similarity } from './routing.ts'
import { chunkDocument, rankPassages } from './knowledge.ts'
import { bdMobile } from './tools.ts'
import type { AiContext, AiMessage, FindResult, OrderJson, Pending, PlaceResult, TicketResult, ToolEnv } from './types.ts'
import { LIVE_LEAK } from './live-leak.fixture.ts'

// The AI assistant's engine against a scripted Gemini: what it remembers across messages, the order rules the code
// enforces whatever the model says, voice notes, languages and money.

type Reply = { text?: string; calls?: Array<{ name: string; args: Record<string, unknown> }>; json?: unknown }

/** A Gemini stand-in: answers in order, and keeps every request for the checks. */
function fakeGemini(script: Reply[]) {
  const requests: Array<Record<string, unknown>> = []
  const f = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    requests.push(body)
    const r = script.shift()
    if (!r) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '' }] } }] }), { status: 200 })
    const parts = r.json !== undefined ? [{ text: JSON.stringify(r.json) }]
      // A model may write words along with its calls.
      : r.calls ? [...(r.text ? [{ text: r.text }] : []), ...r.calls.map((c, i) => ({ functionCall: { name: c.name, args: c.args }, ...(i === 0 ? { thoughtSignature: 'sig-1' } : {}) }))]
      : [{ text: r.text ?? '' }]
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } }), { status: 200 })
  })
  return { f, requests }
}

const now = new Date('2026-12-06T10:00:00Z')
const at = (s: number) => new Date(now.getTime() - s * 1000).toISOString()
const msg = (id: string, direction: 'IN' | 'OUT', body: string | null, ago: number, extra: Partial<AiMessage> = {}): AiMessage =>
  ({ id, direction, body, attachments: [], transcript: null, created_at: at(ago), auto_kind: direction === 'OUT' ? 'AI' : null, staff: false, ...extra })

function context(messages: AiMessage[], over: Partial<AiContext> = {}): AiContext {
  return {
    conversation: { id: 'c1', thread_key: 'psid-1', customer_name: 'Nadia', customer_phone: null, customer_address: null, linked_order_id: null },
    channel: { id: 'ch1', platform: 'FACEBOOK', name: 'Shop page', external_id: '1', page_id: null },
    shop: { name: 'Isolation' },
    settings: { reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', shop_notes: 'Delivery in 2-3 days inside Dhaka.', handover_notes: '' },
    platform: { enabled: true, model: 'gemini-2.5-flash' },
    state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: null },
    messages,
    examples: [{ customer: 'dam koto?', reply: 'Apu, dam ৳1,250 🙂' }],
    ...over,
  }
}

const ring = { product_id: 'p-ring', name: 'Moon Ring', category: 'Rings', description: 'Sterling silver ring', option_names: ['Metal'], shipping_note: null,
  variants: [
    { variant_id: 'v-silver', title: 'Silver', price: 1250, in_stock: true, available: 6 },
    { variant_id: 'v-gold', title: 'Gold plated', price: 1450, in_stock: true, available: 2 },
  ], images: ['https://cdn.shopify.com/ring.jpg'] }

function order(over: Partial<OrderJson> = {}): OrderJson {
  return { id: 'o1', number: 'W10501', placed_at: at(86400), stage: 'PENDING', status: 'PROCESSING', customer_name: 'Nadia', phone_last_digits: '701', address: 'House 9, Road 2, Mirpur 10, Dhaka',
    district: 'Dhaka', items: [{ variant_id: 'v-silver', name: 'Moon Ring', variant: 'Silver', quantity: 1, unit_price: 1250, line_total: 1250 }],
    subtotal: 1250, discount: 0, delivery_charge: 60, total: 1310, paid: 0, cod_amount: 1310, shipment: null, last_update: null, lock: null, ...over }
}

function env(over: Partial<ToolEnv> = {}): ToolEnv & { placed: Pending[]; tickets: Array<{ kind: string; summary: string; order: string | null }> } {
  const placed: Pending[] = []
  const tickets: Array<{ kind: string; summary: string; order: string | null }> = []
  const byPending = new Map<string, PlaceResult>()
  return {
    preview: false,
    placed,
    tickets,
    createTicket: async (kind, summary, order): Promise<TicketResult> => {
      tickets.push({ kind, summary, order })
      return { id: 't1', number: 1001, kind, status: 'OPEN', new: tickets.length === 1 }
    },
    searchProducts: async () => [{ product_id: 'p-ring', name: 'Moon Ring', category: 'Rings', price_min: 1250, price_max: 1450, in_stock: true, variants: 2, image_url: ring.images[0] }],
    product: async (id) => (id === 'p-ring' ? ring : null),
    catalogBrief: async () => [{ product_id: 'p-ring', name: 'Moon Ring', image_url: ring.images[0] }, { product_id: 'p-star', name: 'Star Ring', image_url: 'https://cdn.shopify.com/star.jpg' }],
    quote: async (items) => {
      const lines = items.map((i) => {
        const v = ring.variants.find((x) => x.variant_id === i.variant_id)!
        return { variant_id: v.variant_id, product_id: 'p-ring', name: 'Moon Ring', variant: v.title, quantity: i.quantity, unit_price: v.price, line_total: v.price * i.quantity }
      })
      const subtotal = lines.reduce((n, l) => n + l.line_total, 0)
      return { lines, subtotal, discount: 0, delivery_charge: 60, total: subtotal + 60, delivery_zone: 'Inside Dhaka', stock_errors: [] }
    },
    findOrders: async () => ({ verified_by: null, orders: [], needs: ['order_number', 'phone'] }),
    placeOrder: async (p) => {
      placed.push(p)
      if (!byPending.has(p.id)) byPending.set(p.id, { order_id: `o-${byPending.size + 1}`, order_number: `W1050${byPending.size + 1}`, total: p.total, status: 'PENDING', new: true })
      return byPending.get(p.id)!
    },
    applyChange: async (p) => order({ total: p.total }),
    image: async () => ({ mime: 'image/jpeg', data: 'AAAA' }),
    customerMedia: async (m) => (m.attachments.some((a) => a.type === 'audio') ? { mime: 'audio/ogg', data: 'BBBB' } : m.attachments.length ? { mime: 'image/jpeg', data: 'CCCC' } : null),
    ...over,
  }
}

const gem = (f: ReturnType<typeof fakeGemini>['f']) => ({ apiKey: 'test', model: 'gemini-2.5-flash', fetch: f as unknown as typeof fetch })

describe('AI assistant: follow-ups', () => {
  it('a ring photo, "etar price koto?", then "silver ta nibo": it remembers which ring', async () => {
    const photo = msg('m-photo', 'IN', null, 20, { attachments: [{ type: 'image', url: 'https://cdn.fb/x.jpg', mime: 'image/jpeg' }] })
    const ask = msg('m-ask', 'IN', 'etar price koto?', 18)
    const g = fakeGemini([
      { calls: [{ name: 'match_photo', args: { message: 'm1' } }] },
      { json: { description: 'a silver ring with a moon', matches: [{ product: 1, confidence: 0.92, why: 'same moon shape' }] } },
      { calls: [{ name: 'get_product', args: { product_id: 'p-ring' } }] },
      { text: 'Apu, eta Moon Ring. Silver ৳1,250, Gold plated ৳1,450.' },
    ])
    const first = await runTurn(context([photo, ask]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(first.text).toContain('Moon Ring')
    expect(first.lang).toBe('BANGLISH')
    expect(first.state.memory.focus).toEqual({ product_id: 'p-ring', name: 'Moon Ring' })
    expect(first.state.memory.photos?.m1?.[0]).toMatchObject({ product_id: 'p-ring' })
    // The customer's photo went to Gemini inline, numbered m1.
    const main = g.requests[0] as { contents: Array<{ parts: Array<{ text?: string; inlineData?: unknown }> }> }
    expect(main.contents.at(-1)!.parts.some((p) => p.inlineData)).toBe(true)
    expect(JSON.stringify(main.contents)).toContain('[m1] (photo)')
    // The model's own parts (with their thought signature) were handed back unchanged.
    expect(JSON.stringify(g.requests[2])).toContain('sig-1')

    // Next message: the remembered ring is in the instructions.
    const g2 = fakeGemini([{ text: 'Silver ta 1 ta nite chacchen? Apnar nam, mobile number ar thikana din.' }])
    const reply = msg('m-reply', 'OUT', first.text, 15)
    const second = await runTurn(context([photo, ask, reply, msg('m-silver', 'IN', 'silver ta nibo', 5)], { state: { memory: first.state.memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: reply.created_at } }),
      { env: env(), gemini: gem(g2.f), now: () => now })
    expect(String((g2.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)).toContain('Product the conversation is about: Moon Ring (product_id p-ring)')
    expect(second.text).toContain('Silver')
  })

  it('a Bangla voice note becomes text first, kept for the team, and the answer is in Bangla', async () => {
    const voice = msg('m-voice', 'IN', null, 10, { attachments: [{ type: 'audio', media_id: '123', mime: 'audio/ogg' }] })
    const g = fakeGemini([
      { text: 'আমি সিলভার আংটিটা ২টা নিতে চাই' },
      { text: 'জি, সিলভার আংটি ২টা। আপনার নাম, মোবাইল নম্বর আর ঠিকানা দিন।' },
    ])
    const r = await runTurn(context([voice]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.transcripts).toEqual([{ message_id: 'm-voice', text: 'আমি সিলভার আংটিটা ২টা নিতে চাই' }])
    expect(JSON.stringify(g.requests[1])).toContain('(voice note: \\"আমি সিলভার আংটিটা ২টা নিতে চাই\\")')
    expect(r.lang).toBe('BN')
  })
})

describe('AI assistant: the ad a chat started from', () => {
  const ad = { source: 'AD' as const, ad_id: '6123', title: 'Moon collection', body: 'Sterling silver, free delivery in Dhaka', photo_url: 'https://scontent.xx.fbcdn.net/ad.jpg' }

  it('"price koto?" from an ad chat: the ad is in the instructions and its photo is matched to the product', async () => {
    const images: string[] = []
    const g = fakeGemini([
      { calls: [{ name: 'match_photo', args: { message: 'ad' } }] },
      { json: { description: 'a silver moon ring', matches: [{ product: 1, confidence: 0.9, why: 'same moon' }] } },
      { calls: [{ name: 'get_product', args: { product_id: 'p-ring' } }] },
      { text: 'Apu, eta Moon Ring: Silver ৳1,250, Gold plated ৳1,450.' },
    ])
    const r = await runTurn(context([msg('m-1', 'IN', 'price koto?', 5)], { ad }),
      { env: env({ image: async (url) => { images.push(url); return { mime: 'image/jpeg', data: 'AAAA' } } }), gemini: gem(g.f), now: () => now })
    const system = String((g.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
    expect(system).toContain('WHERE THIS CHAT STARTED')
    expect(system).toContain('"Moon collection"')
    expect(system).toContain('match_photo using message "ad"')
    // The ad's photo (from Meta) was opened, then the catalog's photos.
    expect(images[0]).toBe('https://scontent.xx.fbcdn.net/ad.jpg')
    expect(r.state.memory.photos?.ad?.[0]).toMatchObject({ product_id: 'p-ring' })
    expect(r.state.memory.focus).toEqual({ product_id: 'p-ring', name: 'Moon Ring' })
    expect(r.text).toContain('Moon Ring')

    // Next time the match is remembered in the instructions instead of asked for again.
    const g2 = fakeGemini([{ text: 'Silver ta nite chan?' }])
    await runTurn(context([msg('m-1', 'IN', 'price koto?', 5), msg('m-2', 'OUT', r.text, 4), msg('m-3', 'IN', 'silver ache?', 1)],
      { ad, state: { memory: r.state.memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(4) } }), { env: env(), gemini: gem(g2.f), now: () => now })
    const system2 = String((g2.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
    expect(system2).toContain("The ad's photo matched: Moon Ring (product_id p-ring")
  })

  it('an ad photo not on Meta\'s servers is never opened; a link chat adds nothing', async () => {
    const opened: string[] = []
    const g = fakeGemini([{ calls: [{ name: 'match_photo', args: { message: 'ad' } }] }, { text: 'Kon product ta? Nam ba screenshot din.' }])
    const r = await runTurn(context([msg('m-1', 'IN', 'price?', 5)], { ad: { ...ad, photo_url: 'https://evil.example/ad.jpg' } }),
      { env: env({ image: async (url) => { opened.push(url); return { mime: 'image/jpeg', data: 'AAAA' } } }), gemini: gem(g.f), now: () => now })
    expect(opened).toEqual([])
    expect(r.state.steps.find((s) => s.tool === 'match_photo')?.result ?? '').not.toContain('%')
    const g2 = fakeGemini([{ text: 'Hello!' }])
    await runTurn(context([msg('m-1', 'IN', 'hi', 5)], { ad: { source: 'LINK', ref: 'eid' } }), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(JSON.stringify(g2.requests[0])).not.toContain('WHERE THIS CHAT STARTED')
  })
})

describe('AI assistant: the shop\'s documents (Knowledge files)', () => {
  const policy = { title: 'Return policy', body: 'Returns\nYou can return an item within 3 days of delivery if it is unused and in its box. Call us before sending it.\n\nRefunds\nRefunds go to bKash within 2 working days after we receive the item.' }
  const care = { title: 'Care guide', body: 'Silver care:\nKeep silver away from perfume and water. Wipe it with a soft cloth after wearing.' }

  it('cuts documents at headings and picks the passages closest to the question', () => {
    const parts = chunkDocument(policy)
    expect(parts.map((p) => p.heading)).toEqual(['Returns', 'Refunds'])
    const top = rankPassages([policy, care], ['return korte chai, koto din er moddhe return kora jabe?'])
    expect(top[0]).toMatchObject({ doc: 'Return policy', heading: 'Returns' })
    expect(rankPassages([policy, care], ['silver kalo hoye jay? perfume dile somossa?'])[0]).toMatchObject({ doc: 'Care guide' })
    expect(rankPassages([policy, care], ['hello'])).toEqual([])
    // A long paragraph is cut at sentence ends.
    const long = chunkDocument({ title: 'Long', body: Array.from({ length: 40 }, (_, i) => `Sentence number ${i} about delivery times.`).join(' ') })
    expect(long.length).toBeGreaterThan(1)
    expect(long.every((p) => p.text.length <= 900)).toBe(true)
  })

  it('the passages go into the instructions as facts, and the run log says which document', async () => {
    const g = fakeGemini([{ text: '3 diner moddhe return kora jabe, unused hote hobe.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'return policy ki? koto din?', 5)], { documents: [policy, care] }), { env: env(), gemini: gem(g.f), now: () => now })
    const system = String((g.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
    expect(system).toContain("FROM THE SHOP'S DOCUMENTS")
    expect(system).toContain('Passage 1 (Return policy › Returns)')
    expect(system).toContain('within 3 days of delivery')
    expect(system).not.toContain('Keep silver away from perfume')
    expect(r.state.steps.find((s) => s.tool === 'knowledge_files')?.note).toContain('Return policy › Returns')
    // No documents: nothing added.
    const g2 = fakeGemini([{ text: 'Hi!' }])
    await runTurn(context([msg('m1', 'IN', 'hi', 5)]), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(JSON.stringify(g2.requests[0])).not.toContain("FROM THE SHOP'S DOCUMENTS")
  })
})

describe('AI assistant: orders only after a yes', () => {
  const details = { items: [{ variant_id: 'v-silver', quantity: 2 }], customer_name: 'Nadia Hossain', phone: '+880 1711-000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' }

  it('makes the summary from the catalog; the model cannot place it in the same answer', async () => {
    const g = fakeGemini([
      { calls: [{ name: 'prepare_order', args: details }, { name: 'place_order', args: { confirmation: 'yes' } }], text: 'Please confirm.' },
      { calls: [{ name: 'place_order', args: { confirmation: 'yes' } }] },
      { text: 'Please confirm.' },
    ])
    const e = env()
    const r = await runTurn(context([msg('m1', 'IN', 'Nadia Hossain, 01711000701, House 9, Road 2, Mirpur 10, Dhaka', 5)]), { env: e, gemini: gem(g.f), now: () => now })
    expect(e.placed).toHaveLength(0)
    expect(r.state.pending).toMatchObject({ kind: 'NEW_ORDER', total: 2560, customer: { phone: '01711000701', district: 'Dhaka' } })
    // The model left the total out: the summary is added.
    expect(r.text).toContain('৳2,560')
    // The summary goes exactly as made: each product, the products' price, the delivery charge for the area, the total.
    expect(r.text).toContain('• Moon Ring (Silver) × 2: ৳2,500\nProduct er dam: ৳2,500\nDelivery charge (Inside Dhaka): ৳60\nTotal: ৳2,560 (cash on delivery)')
    // The model's own words ("Please confirm.") give way to the summary, which asks for the yes itself.
    expect(r.text).not.toContain('Please confirm.')
    expect(r.state.steps.find((s) => s.tool === 'place_order')?.result).toMatch(/no order summary the customer has seen/i)
    // The summary is the whole answer: the model is not asked again after it (one round, so the customer hears at once).
    expect(r.rounds).toBe(1)
    expect(r.state.steps.filter((s) => s.tool === 'place_order')).toHaveLength(1)
  })

  it('places it once, after a new "ji", and the reply carries the real order number', async () => {
    const pending: Pending = { id: 'pend-1', kind: 'NEW_ORDER', items: [{ variant_id: 'v-silver', quantity: 2 }], customer: { name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka', district: 'Dhaka' },
      total: 2560, summary: 'Order summary …', created_at: at(60), presented_at: at(50) }
    const shown = msg('m-sum', 'OUT', 'Order summary …', 50)
    const yes = msg('m-yes', 'IN', 'ji confirm koren', 5)
    const g = fakeGemini([
      { calls: [{ name: 'place_order', args: { confirmation: 'ji confirm koren' } }, { name: 'place_order', args: { confirmation: 'ji confirm koren' } }] },
      { text: 'Dhonnobad apu!' },
    ])
    const e = env()
    const r = await runTurn(context([shown, yes], { state: { memory: {}, pending, language: 'BANGLISH', verified_order_ids: [], answered_until: shown.created_at } }), { env: e, gemini: gem(g.f), now: () => now })
    expect(e.placed).toHaveLength(1)
    expect(r.state.pending).toBeNull()
    expect(r.state.orderId).toBe('o-1')
    expect(r.text).toContain('W10501')
    // A plain yes to the summary they saw is done at once, without asking the AI model (12 Dec 2026: answers were slow).
    expect(g.f).not.toHaveBeenCalled()
    expect(r.state.steps.filter((s) => s.tool === 'place_order')).toHaveLength(1)
    expect(r.state.steps.some((s) => s.tool === 'confirmation')).toBe(true)
  })

  it('a "yes" the customer never wrote, or a "na", places nothing', async () => {
    const pending: Pending = { id: 'pend-2', kind: 'NEW_ORDER', items: [{ variant_id: 'v-silver', quantity: 1 }], customer: { name: 'Nadia', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10' },
      total: 1310, summary: 'Order summary …', created_at: at(60), presented_at: at(50) }
    for (const [said, claimed] of [['ektu pore janabo', 'yes'], ['na', 'na']]) {
      const g = fakeGemini([{ calls: [{ name: 'place_order', args: { confirmation: claimed } }] }, { text: 'Thik ache.' }])
      const e = env()
      await runTurn(context([msg('s', 'OUT', 'Order summary …', 50), msg('c', 'IN', said, 5)], { state: { memory: {}, pending, language: null, verified_order_ids: [], answered_until: at(50) } }), { env: e, gemini: gem(g.f), now: () => now })
      expect(e.placed).toHaveLength(0)
    }
  })

  it('asks for what is missing instead of guessing (a bad number, a short address)', async () => {
    const g = fakeGemini([
      { calls: [{ name: 'prepare_order', args: { ...details, phone: '01711', address: 'Mirpur' } }] },
      { text: 'Apnar 11 digit mobile number ta din?' },
    ])
    const r = await runTurn(context([msg('m1', 'IN', '2 ta nibo, mirpur e pathan 01711', 3)]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(r.state.steps[0].result).toMatch(/mobile number/)
    expect(r.state.steps[0].result).toMatch(/full delivery address/)
    // The shop's own question goes as written (8 Dec 2026), not the model's; the name too, since the customer has not
    // written one (the model's "Nadia Hossain" is not in their messages).
    // What is being ordered goes first (the owner, 11 Dec 2026), then the question.
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Ji, apnar jonno confirm korchi:\n• Moon Ring (Silver) × 2\n\nOrder korte amader lagbe:\n1. Apnar nam\n2. Mobile number (01 diye shuru, 11 digit)\n3. Delivery address (area o district soho)' }])
  })

  it('the product chosen, nothing else: "1. Your name 2. Mobile number 3. Delivery address"; the chat\'s own name is never used', async () => {
    const g = fakeGemini([
      { calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }] } }] },
      { text: 'Apnar nam, mobile number ar address din.' },
    ])
    const r = await runTurn(context([msg('m1', 'IN', 'silver ta nibo', 3)]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Ji, apnar jonno confirm korchi:\n• Moon Ring (Silver) × 1\n\nOrder korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)' }])
    // One round of the model: the question is the engine's, so nothing waits for a second round.
    expect(r.rounds).toBe(1)
    // The number and the address only: the name is still asked (the owner, 8 Dec 2026), even with the model copying the
    // chat's Messenger name.
    const g2 = fakeGemini([
      { calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], customer_name: 'Rakib Khan', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' } }] },
      { text: 'ok' },
    ])
    const chat = { conversation: { ...context([]).conversation, customer_name: 'Rakib Khan' } }
    const next = await runTurn(context([msg('m1', 'IN', 'silver ta nibo', 30), msg('m2', 'OUT', 'Order korte amader lagbe: …', 20), msg('m3', 'IN', '01711000701, House 9, Road 2, Mirpur 10, Dhaka', 3)], chat),
      { env: env(), gemini: gem(g2.f), now: () => now })
    expect(next.state.pending).toBeNull()
    expect(next.outgoing).toEqual([{ kind: 'text', text: 'Order korte amader lagbe:\n1. Apnar nam' }])
    // Their own name: the summary carries it.
    const g3 = fakeGemini([
      { calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], customer_name: 'Sumaiya Akter', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' } }] },
      { text: 'ok' },
    ])
    const last = await runTurn(context([msg('m1', 'IN', 'silver ta nibo', 40), msg('m2', 'OUT', 'Order korte amader lagbe: …', 30), msg('m3', 'IN', '01711000701, House 9, Road 2, Mirpur 10, Dhaka', 20),
      msg('m4', 'OUT', 'Order korte amader lagbe:\n1. Apnar nam', 10), msg('m5', 'IN', 'Sumaiya Akter', 3)], chat), { env: env(), gemini: gem(g3.f), now: () => now })
    expect(last.state.pending?.customer).toMatchObject({ name: 'Sumaiya Akter', phone: '01711000701' })
    expect(last.outgoing[0].kind === 'text' ? last.outgoing[0].text : '').toContain('Nam: Sumaiya Akter')
  })
})

describe('AI assistant: coupon codes in the chat', () => {
  const details = { items: [{ variant_id: 'v-silver', quantity: 2 }], customer_name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' }
  /** The store's quote with its coupons: EID10 takes ৳250 off, FREESHIP clears delivery, OLD expired. */
  const couponEnv = (codes: string[] = []) => env({
    quote: async (items, _d, _a, _p, coupon) => {
      if (coupon) codes.push(coupon)
      const v = ring.variants.find((x) => x.variant_id === items[0].variant_id)!
      const sub = v.price * items[0].quantity
      const c = coupon === 'EID10' ? { code: 'EID10', valid: true, message: 'Coupon applied', discount: 250, delivery_discount: 0 }
        : coupon === 'FREESHIP' ? { code: 'FREESHIP', valid: true, message: 'Free delivery applied', discount: 0, delivery_discount: 60 }
        : coupon ? { code: coupon, valid: false, message: 'This coupon has expired', reason: 'EXPIRED', discount: 0, delivery_discount: 0 } : null
      const discount = c?.valid ? c.discount : 0
      const delivery = 60 - (c?.valid ? c.delivery_discount : 0)
      return { lines: [{ variant_id: v.variant_id, product_id: 'p-ring', name: 'Moon Ring', variant: v.title, quantity: items[0].quantity, unit_price: v.price, line_total: sub }],
        subtotal: sub, discount, delivery_charge: delivery, total: sub - discount + delivery, delivery_zone: 'Inside Dhaka', stock_errors: [], coupon: c }
    },
  })

  it('a working code: checked by the shop\'s rules, shown in the summary, carried by the order', async () => {
    const codes: string[] = []
    const g = fakeGemini([{ calls: [{ name: 'prepare_order', args: { ...details, coupon_code: ' eid10' } }] }, { text: 'Summary ta dekhe confirm korun.' }])
    const e = couponEnv(codes)
    const r = await runTurn(context([msg('m1', 'IN', '2 ta nibo. Nadia Hossain, coupon eid10 use korbo', 5)]), { env: e, gemini: gem(g.f), now: () => now })
    expect(codes).toEqual(['EID10'])
    expect(r.state.pending).toMatchObject({ coupon: 'EID10', total: 2310 })
    expect(r.state.pending?.summary).toContain('Coupon EID10: ৳250 chhar')
    expect(r.state.pending?.summary).toContain('Total: ৳2,310')
    // Free delivery shows as such.
    const g2 = fakeGemini([{ calls: [{ name: 'prepare_order', args: { ...details, coupon_code: 'FREESHIP' } }] }, { text: 'Confirm korun.' }])
    const r2 = await runTurn(context([msg('m1', 'IN', '2 ta nibo. Nadia Hossain. FREESHIP', 5)]), { env: couponEnv(), gemini: gem(g2.f), now: () => now })
    expect(r2.state.pending?.summary).toContain('Coupon FREESHIP: free delivery')
    expect(r2.state.pending?.summary).toContain('Delivery charge (Inside Dhaka): Free')
  })

  it('a code that does not work: no summary, the reason for the customer; a made-up shape is refused', async () => {
    const g = fakeGemini([{ calls: [{ name: 'prepare_order', args: { ...details, coupon_code: 'OLD' } }] }, { text: 'Ei coupon er meyad shesh. Coupon chara order korben?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Nadia Hossain, coupon OLD', 5)]), { env: couponEnv(), gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(r.state.steps[0].result).toContain('This coupon has expired')
    const g2 = fakeGemini([{ calls: [{ name: 'quote', args: { items: details.items, coupon_code: 'free money please!' } }] }, { text: 'Code ta abar check korun.' }])
    const r2 = await runTurn(context([msg('m1', 'IN', 'free money please!', 5)]), { env: couponEnv(), gemini: gem(g2.f), now: () => now })
    expect(r2.state.steps[0].result).toMatch(/does not look like a coupon/)
  })

  it('a code that ran out before the yes: no order, the customer is told', async () => {
    const pending: Pending = { id: 'pend-c', kind: 'NEW_ORDER', items: [{ variant_id: 'v-silver', quantity: 2 }], coupon: 'EID10',
      customer: { name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka', district: 'Dhaka' },
      total: 2310, summary: 'Order summary …', created_at: at(60), presented_at: at(50) }
    const g = fakeGemini([{ calls: [{ name: 'place_order', args: { confirmation: 'ji' } }] }, { text: 'Sorry apu, coupon ta shesh hoye geche.' }])
    const e = env({ placeOrder: async () => { throw new Error('COUPON_INVALID: this coupon has reached its usage limit') } })
    const r = await runTurn(context([msg('s', 'OUT', 'Order summary …', 50), msg('y', 'IN', 'ji', 5)],
      { state: { memory: {}, pending, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }), { env: e, gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(r.state.orderId ?? null).toBeNull()
    expect(r.state.steps[0].result).toMatch(/EID10 no longer works .*usage limit/)
  })
})

describe('AI assistant: tracking and changes', () => {
  it('asks for the order number and phone when the thread proves nothing; sends the status and tracking link once found', async () => {
    const g = fakeGemini([{ calls: [{ name: 'find_orders', args: {} }] }, { text: 'Apnar order number ar je mobile number diye order korechen seta din.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 3)]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.state.steps[0].result).toMatch(/the order number and the mobile number used on the order/)

    const shipped = order({ stage: 'SHIPPED', status: 'SHIPPED', shipment: { courier: 'Steadfast', tracking_number: 'SF1', tracking_url: 'https://steadfast.com.bd/t/SF1' }, lock: 'SHIPPED' })
    const found: FindResult = { verified_by: 'NUMBER_AND_PHONE', orders: [shipped], needs: [] }
    const g2 = fakeGemini([{ calls: [{ name: 'find_orders', args: { order_number: 'W10501', phone: '01711000701' } }] }, { text: 'ok' }])
    const r2 = await runTurn(context([msg('m1', 'IN', 'W10501, 01711000701', 3)]), { env: env({ findOrders: async () => found }), gemini: gem(g2.f), now: () => now })
    // The model looked it up with the order number and the mobile on it; its "ok" leaves the status out, so the status goes too.
    expect(r2.state.steps[0]).toMatchObject({ tool: 'find_orders', args: { order_number: 'W10501', phone: '…701' } })
    expect(r2.state.steps[0].result).toContain('Order W10501: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF1')
    expect(r2.text).toBe('ok\n\nOrder W10501: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF1')
  })

  it('a printed order cannot change even while it shows as Pending; the reason is said plainly', async () => {
    const printed = order({ stage: 'PENDING', lock: 'PRINTED' })
    const g = fakeGemini([{ calls: [{ name: 'prepare_order_change', args: { order_number: 'W10501', address: 'House 4, Road 7, Uttara, Dhaka' } }] }, { text: 'Dukkhito apu…' }])
    const r = await runTurn(context([msg('m1', 'IN', 'thikana change korte chai', 3)], { state: { memory: {}, pending: null, language: 'BANGLISH', verified_order_ids: ['o1'], answered_until: null } }),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [printed], needs: [] }) }), gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(r.state.steps[0].result).toContain('Order W10501: parcel label print hoye geche, packing cholche, tai ekhon ar change kora jabe na.')
  })

  it('"this is my order, change it" with only a mobile number in the chat: printed → not possible; otherwise the order number and the mobile first, no summary', async () => {
    // Found by the chat's mobile number alone (status only): no name or address, and no proof for a change.
    const byPhone = (over: Partial<OrderJson>) => ({ ...order(over), customer_name: undefined, address: undefined, phone_last_digits: undefined, status_only: true } as unknown as OrderJson)
    const ask = { calls: [{ name: 'prepare_order_change', args: { address: 'House 4, Road 7, Uttara, Dhaka' } }] }
    const printed = byPhone({ stage: 'PENDING', lock: 'PRINTED' })
    const g = fakeGemini([ask, { text: 'Dukkhito apu…' }])
    const r = await runTurn(context([msg('m1', 'IN', '01711000799', 4), msg('m2', 'IN', 'eta amar order, address change kore den', 3)]),
      { env: env({ findOrders: async () => ({ verified_by: 'PHONE', orders: [printed], needs: [] }) }), gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(r.state.steps[0].result).toContain('print hoye geche')

    const open = byPhone({})
    const g2 = fakeGemini([ask, { text: 'Order number ar order er mobile number ta din please.' }])
    const r2 = await runTurn(context([msg('m1', 'IN', '01711000799', 4), msg('m2', 'IN', 'eta amar order, address change kore den', 3)]),
      { env: env({ findOrders: async () => ({ verified_by: 'PHONE', orders: [open], needs: [] }) }), gemini: gem(g2.f), now: () => now })
    expect(r2.state.pending).toBeNull()
    type Sent = { contents: Array<{ parts: Array<{ functionResponse?: { response: unknown } }> }> }
    const toolResult = (req: Record<string, unknown>) => (req as unknown as Sent).contents.at(-1)!.parts[0].functionResponse!.response
    const sent = toolResult(g2.requests[1]) as { needs: string[]; advice: string }
    expect(sent.needs).toEqual(['order_number', 'phone'])
    expect(sent.advice).toMatch(/ask for the order number and the mobile number used on the order/)
    expect(r2.text).toBe('Order number ar order er mobile number ta din please.')

    // find_orders shows the model such an order as one it cannot change.
    const g3 = fakeGemini([{ calls: [{ name: 'find_orders', args: {} }] }, { text: 'ok' }])
    await runTurn(context([msg('m1', 'IN', 'amar order ki obostha?', 3)]), { env: env({ findOrders: async () => ({ verified_by: 'PHONE', orders: [open], needs: [] }) }), gemini: gem(g3.f), now: () => now })
    const shown = (toolResult(g3.requests[1]) as { orders: Array<{ can_change: boolean; why_not: string }> }).orders[0]
    expect(shown).toMatchObject({ can_change: false })
    expect(shown.why_not).toMatch(/Found by a mobile number only/)
  })

  it('a pending, unprinted order gets a revised summary first; a label printed before the yes still wins', async () => {
    const open = order()
    const g = fakeGemini([{ calls: [{ name: 'prepare_order_change', args: { order_number: 'W10501', items: [{ variant_id: 'v-gold', quantity: 1 }] } }] }, { text: 'Ei change ta korbo?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'silver er bodole gold dite parben?', 3)]),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [open], needs: [] }) }), gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toMatchObject({ kind: 'CHANGE_ORDER', order_number: 'W10501', items: [{ variant_id: 'v-gold', quantity: 1 }], total: 1510 })
    expect(r.text).toContain('৳1,510')

    const pending = { ...r.state.pending!, presented_at: at(30) }
    const locked = Object.assign(new Error('PRINTED'), { code: 'ORDER_LOCKED' })
    const g2 = fakeGemini([{ calls: [{ name: 'apply_order_change', args: { confirmation: 'ji' } }] }, { text: 'Dukkhito…' }])
    const r2 = await runTurn(context([msg('s', 'OUT', pending.summary, 30), msg('y', 'IN', 'ji', 3)], { state: { memory: {}, pending, language: 'BANGLISH', verified_order_ids: ['o1'], answered_until: at(30) } }),
      { env: env({ applyChange: async () => { throw locked } }), gemini: gem(g2.f), now: () => now })
    expect(r2.state.pending).toBeNull()
    expect(r2.state.steps[0].result).toContain('print hoye geche')
  })

  it('hands over with the store’s own handoff message, once, as the last message', async () => {
    const g = fakeGemini([{ calls: [{ name: 'hand_over', args: { reason: 'Asked about a bulk discount' } }] }, { text: 'A team member will reply soon.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'wholesale e koto discount?', 3)], { settings: { ...context([]).settings, handoff_message: 'Amader team shighroi apnake janabe.' } }),
      { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.state.handover).toBe('Asked about a bulk discount')
    expect(r.handoff).toBe(true)
    expect(r.route).toEqual({ queue: 'UNREPLIED', intent: 'OTHER' })
    // The model's own goodbye gives way to the store's message.
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Amader team shighroi apnake janabe.' }])
  })
})

describe('AI Management: routing by intent', () => {
  const sizes = { ...ring, product_id: 'p-clover', name: 'Clover Ring', variants: [
    { variant_id: 'v6', title: '6', size: '6', price: 1250, in_stock: true, available: 3, options: { Size: '6' } },
    { variant_id: 'v7', title: '7', size: '7', price: 1250, in_stock: true, available: 2, options: { Size: '7' } }] }
  const store = () => env({ product: async (id) => (id === 'p-clover' ? sizes : null),
    searchProducts: async () => [{ product_id: 'p-clover', name: 'Clover Ring', category: 'Rings', price_min: 1250, price_max: 1250, in_stock: true, variants: 2, image_url: null }] })

  it('"Is this ring available in size 7?": answered from the store, stays Active as a product question', async () => {
    const g = fakeGemini([
      { calls: [{ name: 'search_products', args: { query: 'clover ring' } }] },
      { calls: [{ name: 'get_product', args: { product_id: 'p-clover' } }] },
      { text: 'Yes, the Clover Ring is available in size 7 for ৳1,250.' },
    ])
    const r = await runTurn(context([msg('m1', 'IN', 'Is this ring available in size 7?', 3)]), { env: store(), gemini: gem(g.f), now: () => now })
    expect(r.handoff).toBe(false)
    expect(r.route).toEqual({ queue: null, intent: 'PRODUCT' })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Yes, the Clover Ring is available in size 7 for ৳1,250.' }])
  })

  it('a question it cannot answer: only the handoff message (the default one), Unreplied', async () => {
    const g = fakeGemini([{ calls: [{ name: 'hand_over', args: { reason: 'Shipping to Japan is not in the store data' } }] }, { text: '' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Do you ship to Japan?', 3)]), { env: store(), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])
    expect(DEFAULT_HANDOFF).toBe('Someone from our team will get back to you as soon as possible.')
    expect(r).toMatchObject({ handoff: true, route: { queue: 'UNREPLIED', intent: 'OTHER' } })
  })

  it('an answer that says nothing at all goes to the team too', async () => {
    const g = fakeGemini([{ text: '' }])
    const r = await runTurn(context([msg('m1', 'IN', 'ok', 3)]), { env: store(), gemini: gem(g.f), now: () => now })
    expect(r.state.handover).toBe('The assistant had no answer')
    expect(r.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])
  })

  it('"My ring arrived damaged": a ticket through report_problem, an apology with the number, then the handoff message', async () => {
    const e = store()
    const g = fakeGemini([
      { calls: [{ name: 'report_problem', args: { kind: 'DAMAGED', summary: 'The ring arrived damaged' } }] },
      { text: 'I am sorry your ring arrived damaged. Your ticket number is 1001.' },
    ])
    const r = await runTurn(context([msg('m1', 'IN', 'My ring arrived damaged', 3)]), { env: e, gemini: gem(g.f), now: () => now })
    expect(e.tickets).toEqual([{ kind: 'DAMAGED', summary: 'The ring arrived damaged', order: null }])
    expect(r.state.ticket).toEqual({ id: 't1', number: '1001', kind: 'DAMAGED' })
    expect(r).toMatchObject({ handoff: true, route: { queue: 'TICKET', intent: 'PROBLEM' } })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'I am sorry your ring arrived damaged. Your ticket number is 1001.' }, { kind: 'text', text: DEFAULT_HANDOFF }])
    expect(r.state.steps[0].note).toBe('Ticket 1001 opened: The ring arrived damaged')
  })

  it('Tickets (SQL 70): the shop wants details first, so the AI asks once, then opens the ticket with what the customer wants, the mobile and their photo', async () => {
    const details: unknown[] = []
    const e = store()
    const base = e.createTicket
    e.createTicket = async (kind, summary, order, d) => { details.push(d); return base(kind, summary, order, d) }
    e.ticketRules = async () => ({ collect: { photos: true, order_number: true, phone: true, wants: true }, instructions: 'Ask for an unboxing video' })
    const ask = fakeGemini([
      { calls: [{ name: 'report_problem', args: { kind: 'DAMAGED', summary: 'The ring arrived broken' } }] },
      { text: 'Sorry about that. Please send a photo, your order number, mobile number and tell us if you want a replacement or a refund.' },
    ])
    const r1 = await runTurn(context([msg('m1', 'IN', 'Ring ta bhanga ashche', 3)]), { env: e, gemini: gem(ask.f), now: () => now })
    expect(e.tickets).toEqual([])
    expect(r1.state.ticket).toBeNull()
    expect(r1.handoff).toBe(false)
    expect(r1.state.memory.ticket_asked).toBeTruthy()
    const result = String(r1.state.steps.find((s) => s.tool === 'report_problem')?.result)
    expect(result).toContain('ask_first')
    expect(result).toContain('clear photos')
    expect(String(ask.requests[1] ? JSON.stringify(ask.requests[1]) : '')).toContain('Ask for an unboxing video')
    // They answer with a photo, the number and what they want: the ticket opens with all of it.
    const photoId = '11111111-2222-3333-4444-555555555555'
    const open = fakeGemini([
      { calls: [{ name: 'report_problem', args: { kind: 'DAMAGED', summary: 'The ring arrived broken', order_number: '1046', wants: 'REPLACEMENT', phone: '01301734510', product: 'Moon Ring' } }] },
      { text: 'Sorry again. Your ticket number is 1001.' },
    ])
    const r2 = await runTurn(context([msg('m1', 'IN', 'Ring ta bhanga ashche', 60), msg('a1', 'OUT', 'Please send a photo…', 50),
      msg(photoId, 'IN', '1046, 01301734510, notun ring chai', 3, { attachments: [{ type: 'image', url: 'https://example.com/p.jpg' }] })],
      { state: { memory: r1.state.memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }), { env: e, gemini: gem(open.f), now: () => now })
    expect(e.tickets).toEqual([{ kind: 'DAMAGED', summary: 'The ring arrived broken', order: '1046' }])
    expect(details[0]).toMatchObject({ wants: 'REPLACEMENT', phone: '01301734510', product: 'Moon Ring', photo_message_ids: [photoId] })
    expect(r2.state.memory.ticket_asked).toBeUndefined()
    expect(r2.route.queue).toBe('TICKET')
  })

  it('the model missed the problem: the check opens the ticket anyway, with no trained answer', async () => {
    const e = store()
    const g = fakeGemini([{ text: 'Thank you for your message!' }])
    const r = await runTurn(context([msg('m1', 'IN', 'My ring arrived damaged', 3)], { examples: [] }), { env: e, gemini: gem(g.f), now: () => now })
    expect(e.tickets).toEqual([{ kind: 'DAMAGED', summary: 'My ring arrived damaged', order: null }])
    expect(r.route).toEqual({ queue: 'TICKET', intent: 'PROBLEM' })
    expect(r.outgoing.map((o) => (o as { text: string }).text)).toEqual(['Thank you for your message!\n\nYour ticket number is 1001.', DEFAULT_HANDOFF])
    // In Bangla, with nothing else said: an apology with the number.
    const e2 = store()
    const r2 = await runTurn(context([msg('m1', 'IN', 'আংটিটা ভেঙে গেছে', 3)]), { env: e2, gemini: gem(fakeGemini([{ text: '' }]).f), now: () => now })
    expect(e2.tickets[0].kind).toBe('DAMAGED')
    expect(r2.outgoing[0]).toEqual({ kind: 'text', text: 'এর জন্য আমরা দুঃখিত। বিষয়টি টিকিট 1001 হিসেবে নেওয়া হয়েছে।' })
  })

  it('a confirmed order is an order request: intent ORDER, the order id goes to the database', async () => {
    const pending: Pending = { id: 'pend-1', kind: 'NEW_ORDER', items: [{ variant_id: 'v7', quantity: 1 }], customer: { name: 'Nadia', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' },
      total: 1310, summary: 'Order summary …', created_at: at(60), presented_at: at(50) }
    const g = fakeGemini([{ calls: [{ name: 'place_order', args: { confirmation: 'ji confirm' } }] }, { text: 'Dhonnobad!' }])
    const r = await runTurn(context([msg('s', 'OUT', pending.summary, 50), msg('y', 'IN', 'ji confirm', 3)], { state: { memory: {}, pending, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }),
      { env: store(), gemini: gem(g.f), now: () => now })
    expect(r.state.orderId).toBe('o-1')
    expect(r).toMatchObject({ handoff: false, route: { queue: null, intent: 'ORDER' } })
  })

  it('the team’s approved answer closest to the question reaches the instructions; unrelated ones stay out', async () => {
    const examples = [
      ...Array.from({ length: 30 }, (_, i) => ({ customer: `Do you have bracelet model ${i + 1}?`, reply: `Model ${i + 1} is sold out.` })),
      { customer: 'Do you ship to Japan?', reply: 'Yes, by DHL in 7 to 10 days. Shipping is ৳2,500.' },
    ]
    const g = fakeGemini([{ text: 'Ji, Japan e DHL diye 7-10 din e pathai. Shipping ৳2,500.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Japan e pathan?', 3)], { examples }), { env: store(), gemini: gem(g.f), now: () => now })
    const system = String((g.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
    expect(system).toContain('Customer: Do you ship to Japan?\nReply: Yes, by DHL in 7 to 10 days. Shipping is ৳2,500.')
    expect(system).not.toContain('Model 30 is sold out.')
    expect(r.handoff).toBe(false)
    expect(r.state.steps[0]).toMatchObject({ tool: 'approved_answers', note: 'Closest approved answer: "Do you ship to Japan?"' })
  })
})

describe('AI Management: the problem check and approved answers', () => {
  it('finds plain reports of damaged, wrong and missing items in English, Banglish and Bangla, and leaves questions alone', () => {
    const kind = (t: string) => detectProblem([t])?.kind ?? null
    expect(kind('My ring arrived damaged')).toBe('DAMAGED')
    expect(kind('I received a broken ring yesterday')).toBe('DAMAGED')
    expect(kind('ring ta venge geche')).toBe('DAMAGED')
    expect(kind('nosto product dise apnara')).toBe('DAMAGED')
    expect(kind('আংটিটা ভেঙে গেছে')).toBe('DAMAGED')
    expect(kind('You sent me the wrong size')).toBe('WRONG_ITEM')
    expect(kind('vul color dise')).toBe('WRONG_ITEM')
    expect(kind('One earring was missing')).toBe('MISSING_ITEM')
    expect(kind('Is this ring available in size 7?')).toBeNull()
    expect(kind('Will it break easily?')).toBeNull()
    expect(kind('venge jabe na to?')).toBeNull()
    expect(kind('It has not arrived broken, it is perfect')).toBeNull()
    expect(kind('Do you ship to Japan?')).toBeNull()
  })

  it('ranks approved answers by meaning across spellings', () => {
    expect(similarity('Do you ship to Japan?', 'Japan e pathan?')).toBeGreaterThan(0.34)
    expect(similarity('Is cash on delivery available?', 'Japan e pathan?')).toBeLessThan(0.2)
    const r = rankExamples([{ customer: 'cod ache?', reply: 'Ji' }, { customer: 'size 7 ache?', reply: 'Ji, ache' }], ['size 7 hobe?'], 1)
    expect(r.picked.map((e) => e.customer)).toEqual(['size 7 ache?'])
  })
})

describe('AI assistant: languages, numbers and money', () => {
  it('tells Bangla, Banglish and English apart, misspellings included', () => {
    expect(detectLanguage('দাম কত?')).toBe('BN')
    expect(detectLanguage('etar price koto?')).toBe('BANGLISH')
    expect(detectLanguage('vai ring ta ase?')).toBe('BANGLISH')
    expect(detectLanguage('kto tk lagbe delivery soho')).toBe('BANGLISH')
    expect(detectLanguage('What is the price of the silver ring?')).toBe('EN')
    expect(detectLanguage('ok')).toBeNull()
    expect(detectLanguage('I want this ring in gold')).toBe('EN')
    // A name, a number and an address are no language: the conversation keeps the one it had.
    expect(detectLanguage('Nusrat Jahan, 01839382035, House 12, Road 5, Shewrapara, Mirpur, Dhaka')).toBeNull()
    expect(detectLanguage('yes confirm')).toBeNull()
    expect(replyLanguage('AUTO', 'BANGLISH', ['silver ta nibo', 'Nusrat Jahan, 01839382035, House 12, Road 5, Mirpur, Dhaka'])).toBe('BANGLISH')
    expect(askedLanguage('English please')).toBe('EN')
    expect(askedLanguage('বাংলায় বলুন')).toBe('BN')
  })

  it('Auto follows the customer and their request to switch; a fixed choice always wins', () => {
    expect(replyLanguage('AUTO', null, ['dam koto?'])).toBe('BANGLISH')
    expect(replyLanguage('AUTO', 'BANGLISH', ['dam koto?', 'can you reply in english please'])).toBe('EN')
    expect(replyLanguage('AUTO', 'EN', ['ok'])).toBe('EN')
    expect(replyLanguage('BN', null, ['What is the price?'])).toBe('BN')
  })

  it('writes taka as shops do, and reads phone numbers in any form', () => {
    expect(taka(1250, 'EN')).toBe('৳1,250')
    expect(taka(125000, 'BANGLISH')).toBe('৳1,25,000')
    expect(taka(2560, 'BN')).toBe('৳২,৫৬০')
    expect(mentionsAmount('মোট ৳২,৫৬০', 2560)).toBe(true)
    expect(bdMobile('+880 1711-000701')).toBe('01711000701')
    expect(bdMobile('০১৭১১০০০৭০১')).toBe('01711000701')
    expect(bdMobile('8801711000701')).toBe('01711000701')
    expect(bdMobile('01211000701')).toBeNull()
    expect(statusLine({ number: '1046', stage: 'RTS', status: 'READY_TO_SHIP', total: 1310, shipment: null }, 'EN')).toBe('Order 1046: packed and ready for the courier.')
  })

  it('splits a long reply where a paragraph ends', () => {
    const parts = splitText(`${'a'.repeat(1500)}\n\n${'b'.repeat(1000)}`)
    expect(parts.map((p) => p.length)).toEqual([1500, 1000])
  })
})

describe('Gemini client', () => {
  it('tries a busy Gemini once more, and gives a plain error for a bad key', async () => {
    let calls = 0
    const busy = vi.fn(async () => (++calls === 1
      ? new Response(JSON.stringify({ error: { message: 'Resource exhausted' } }), { status: 429 })
      : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), { status: 200 })))
    const out = await generate({ apiKey: 'k', model: 'gemini-2.5-flash', contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }, busy as unknown as typeof fetch, async () => undefined)
    expect(out.text).toBe('ok')
    expect(calls).toBe(2)

    const bad = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key. AIzaSyFAKEFAKEFAKE' } }), { status: 400 }))
    await expect(generate({ apiKey: 'k', model: 'm', contents: [] }, bad as unknown as typeof fetch, async () => undefined)).rejects.toThrow(GeminiError)
    await expect(generate({ apiKey: 'k', model: 'm', contents: [] }, bad as unknown as typeof fetch, async () => undefined)).rejects.toThrow('Gemini did not accept the API key')
    // The key goes in a header, never the address.
    const [url, init] = busy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).not.toContain('key=')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('k')
  })

  // Google's own answer when a new key asks for gemini-2.5-flash (December 2026).
  const CLOSED = 'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements.'
  const ok = (text = 'ok') => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 })
  const notFound = (message: string) => new Response(JSON.stringify({ error: { code: 404, message, status: 'NOT_FOUND' } }), { status: 404 })
  const modelOf = (url: string) => decodeURIComponent(/\/models\/([^:/]+)/.exec(url)?.[1] ?? '')

  it('reads the model Google names in place of a closed one', () => {
    expect(suggestedModel(CLOSED, 'gemini-2.5-flash')).toBe('gemini-3.5-flash-lite')
    expect(suggestedModel('Please update your code to use models/gemini-3.5-flash-lite.', 'gemini-2.5-flash')).toBe('gemini-3.5-flash-lite')
    expect(suggestedModel('models/x is not found for API version v1beta', 'x')).toBeNull()
    expect(suggestedModel('use models/gemini-3.5-flash-lite', 'gemini-3.5-flash-lite')).toBeNull()
    expect(suggestedModel('use models/../../secret', 'gemini-2.5-flash')).toBeNull()
    expect(DEFAULT_MODEL).toBe('gemini-3.5-flash-lite')
  })

  it('answers with the model Google names when the saved one is closed to the key, and goes straight to it next time', async () => {
    const urls: string[] = []
    const f = vi.fn(async (url: string) => { urls.push(url); return modelOf(url) === 'gemini-2.5-flash' ? notFound(CLOSED) : ok('hello') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const first = await generate({ apiKey: 'k', model: 'gemini-2.5-flash', contents: [{ role: 'user', parts: [{ text: 'hi' }] }], thinking: 0 }, f as unknown as typeof fetch, async () => undefined)
    expect(first.text).toBe('hello')
    expect(first.model).toBe('gemini-3.5-flash-lite')
    expect(urls.map(modelOf)).toEqual(['gemini-2.5-flash', 'gemini-3.5-flash-lite'])
    expect(warn).toHaveBeenCalledOnce()
    // The next call skips the closed model.
    await generate({ apiKey: 'k', model: 'gemini-2.5-flash', contents: [] }, f as unknown as typeof fetch, async () => undefined)
    expect(urls.map(modelOf).slice(2)).toEqual(['gemini-3.5-flash-lite'])
    warn.mockRestore()
  })

  it('uses our default when Google names nothing, and gives up once even that is refused', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const urls: string[] = []
    const f = vi.fn(async (url: string) => { urls.push(url); return modelOf(url) === DEFAULT_MODEL ? ok() : notFound('models/gemini-old-x is not found for API version v1beta') })
    const out = await generate({ apiKey: 'k', model: 'gemini-old-x', contents: [] }, f as unknown as typeof fetch, async () => undefined)
    expect(out.model).toBe(DEFAULT_MODEL)
    expect(urls.map(modelOf)).toEqual(['gemini-old-x', DEFAULT_MODEL])
    const never = vi.fn(async () => notFound('models/gemini-gone-y is not found'))
    await expect(generate({ apiKey: 'k', model: 'gemini-gone-y', contents: [] }, never as unknown as typeof fetch, async () => undefined)).rejects.toThrow('not available to the key')
    expect(never).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('asks again without the thinking setting when a model refuses it', async () => {
    const bodies: Array<{ generationConfig: Record<string, unknown> }> = []
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { generationConfig: Record<string, unknown> }
      bodies.push(body)
      return body.generationConfig.thinkingConfig
        ? new Response(JSON.stringify({ error: { code: 400, message: 'Thinking budget is not supported for this model.' } }), { status: 400 })
        : ok('fine')
    })
    const out = await generate({ apiKey: 'k', model: 'gemini-3.9-thinkless', contents: [], thinking: 0 }, f as unknown as typeof fetch, async () => undefined)
    expect(out.text).toBe('fine')
    expect(bodies.map((b) => 'thinkingConfig' in b.generationConfig)).toEqual([true, false])
  })

  it('Check & save makes a tiny real request, and a closed model names the one to type', async () => {
    const seen: Array<{ url: string; body: string }> = []
    const f = vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, body: String(init.body) })
      if ((init.headers as Record<string, string>)['x-goog-api-key'] !== 'good') return new Response(JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 })
      return modelOf(url) === 'gemini-2.5-flash' ? notFound(CLOSED) : ok('OK')
    })
    expect(await checkGeminiKey('good', 'gemini-3.5-flash-lite', f as unknown as typeof fetch)).toEqual({ ok: true, name: 'gemini-3.5-flash-lite' })
    expect(seen[0].url).toMatch(/models\/gemini-3\.5-flash-lite:generateContent$/)
    expect(seen[0].body).toContain(KEY_CHECK_PROMPT)
    const closed = await checkGeminiKey('good', 'gemini-2.5-flash', f as unknown as typeof fetch)
    expect(closed).toEqual({ ok: false, error: 'Gemini does not let this key use gemini-2.5-flash (closed to new keys). Type gemini-3.5-flash-lite as the model and save again' })
    expect(await checkGeminiKey('bad', 'gemini-3.5-flash-lite', f as unknown as typeof fetch)).toEqual({ ok: false, error: 'Gemini did not accept the API key' })
  })

  it('takes both kinds of key Google AI Studio gives, and never repeats one in an error', () => {
    // Made-up keys in the two shapes: the older "AIza…" and the newer "AQ.…" (with a dot, 7 Dec 2026).
    for (const key of ['AIzaSyFAKEfakeFAKEfakeFAKEfake0000', 'AQ.FakeFAKEfakeFAKEfakeFAKEfake-0000']) expect(GEMINI_KEY_PATTERN.test(key)).toBe(true)
    for (const key of ['short', 'AQ.has space in it 0000000000', 'AIza"quote"0000000000000', `AQ.${'x'.repeat(300)}`]) expect(GEMINI_KEY_PATTERN.test(key)).toBe(false)
    const old = friendlyGeminiError(403, 'Permission denied for AIzaSyFAKEfakeFAKEfakeFAKEfake0000 on this project')
    const neu = friendlyGeminiError(403, 'Permission denied for AQ.FakeFAKEfakeFAKEfakeFAKEfake-0000 on this project')
    expect(old).toContain('AIza…')
    expect(neu).toContain('AQ.…')
    expect(old + neu).not.toMatch(/FAKEfake/)
  })
})

/** An OpenAI stand-in: Chat Completions answers in order (text, or tool calls with ids), the voice-note transcription,
 *  and every request kept. */
function fakeOpenAi(script: Reply[], transcript = '') {
  const requests: Array<{ url: string; body: Record<string, unknown> | null; auth: string | null }> = []
  let n = 0
  const f = vi.fn(async (url: string, init: RequestInit) => {
    const auth = new Headers(init.headers).get('authorization')
    if (url.endsWith('/audio/transcriptions')) {
      requests.push({ url, body: null, auth })
      return new Response(JSON.stringify({ text: transcript }), { status: 200 })
    }
    requests.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown>, auth })
    const r = script.shift()
    const message = r?.calls
      ? { role: 'assistant', content: null, tool_calls: r.calls.map((c) => ({ id: `call_${++n}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) }
      : { role: 'assistant', content: r?.json !== undefined ? JSON.stringify(r.json) : r?.text ?? '' }
    return new Response(JSON.stringify({ choices: [{ message, finish_reason: r?.calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 90, completion_tokens: 15 } }), { status: 200 })
  })
  return { f, requests }
}
const openAi = (f: ReturnType<typeof fakeOpenAi>['f']) => ({ apiKey: 'sk-test-0000000000000000000000', model: 'gpt-4.1-mini', provider: 'OPENAI' as const, fetch: f as unknown as typeof fetch })

describe('AI assistant on OpenAI', () => {
  it('the same engine on OpenAI: a tool call goes back with its answer by id, and the reply is the last answer', async () => {
    const o = fakeOpenAi([{ calls: [{ name: 'search_products', args: { query: 'ring' } }] }, { text: 'Apu, Moon Ring ৳1,250 theke shuru.' }])
    // ("Apnader shob product er list diben?" now gets every product at once, from the catalog.)
    const r = await runTurn(context([msg('m1', 'IN', 'Moon ring er material ki?', 5)]), { env: env(), gemini: openAi(o.f), now: () => now })
    expect(r.text).toBe('Moon Ring ৳1,250 theke shuru.')
    expect(o.requests.map((q) => q.url.replace(/^.*\/v1/, ''))).toEqual(['/chat/completions', '/chat/completions'])
    expect(o.requests.every((q) => q.auth === 'Bearer sk-test-0000000000000000000000')).toBe(true)
    const second = o.requests[1].body as { model: string; messages: Array<{ role: string; content?: unknown; tool_calls?: Array<{ id: string; function: { name: string } }>; tool_call_id?: string }>; tools: Array<{ function: { name: string } }> }
    expect(second.model).toBe('gpt-4.1-mini')
    expect(second.messages[0].role).toBe('system')
    const asked = second.messages.find((m) => m.tool_calls)!
    const answered = second.messages.find((m) => m.role === 'tool')!
    expect(asked.tool_calls![0].function.name).toBe('search_products')
    expect(answered.tool_call_id).toBe(asked.tool_calls![0].id)
    expect(String(answered.content)).toContain('Moon Ring')
    expect(second.tools.map((t) => t.function.name)).toEqual(expect.arrayContaining(['search_products', 'get_product', 'prepare_order', 'place_order']))
    expect(r.state.steps.map((s) => s.tool)).toContain('search_products')
  })

  it('a voice note on OpenAI is written down by its transcription model, then answered', async () => {
    const voice = msg('m-voice', 'IN', null, 10, { attachments: [{ type: 'audio', media_id: '123', mime: 'audio/ogg' }] })
    const o = fakeOpenAi([{ text: 'জি, সিলভার আংটি ২টা। আপনার নাম, মোবাইল নম্বর আর ঠিকানা দিন।' }], 'আমি সিলভার আংটিটা ২টা নিতে চাই')
    const r = await runTurn(context([voice]), { env: env(), gemini: openAi(o.f), now: () => now })
    expect(o.requests[0].url).toMatch(/\/audio\/transcriptions$/)
    expect(r.transcripts).toEqual([{ message_id: 'm-voice', text: 'আমি সিলভার আংটিটা ২টা নিতে চাই' }])
    expect(JSON.stringify(o.requests[1].body)).toContain('(voice note: \\"আমি সিলভার আংটিটা ২টা নিতে চাই\\")')
    expect(r.lang).toBe('BN')
  })
})

describe('AI assistant: the AI model decides what to show, the shop decides how', () => {
  const system = (req: Record<string, unknown>) => String((req as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
  const rings = [
    { product_id: 'p-earring', name: 'Pearl Earring', category: 'Jewellery', price_min: 650, price_max: 650, in_stock: true, variants: 1, image_url: null },
    { product_id: 'p-ring', name: 'Moon Ring', category: 'Rings', price_min: 1250, price_max: 1450, in_stock: true, variants: 2, image_url: null },
    { product_id: 'p-clover', name: 'Clover Ring', category: 'Rings', price_min: 990, price_max: 990, in_stock: true, variants: 1, image_url: null },
    { product_id: 'p-old', name: 'Old Ring', category: 'Rings', price_min: 500, price_max: 500, in_stock: false, variants: 1, image_url: null },
  ]
  // As the owner's video shows it (8 Dec 2026): each product as its photo with its name, price (each colour with its price),
  // main feature and link, those out of stock after the others and marked, then "Kon ring ta order korte chan?"; no list.
  const ringCards = [
    { product_id: 'p-ring', title: 'Moon Ring', subtitle: '• Silver: ৳1,250\n• Gold plated: ৳1,450', image_url: 'https://cdn.shopify.com/ring.jpg', url: null, feature: 'Sterling silver' },
    { product_id: 'p-clover', title: 'Clover Ring', subtitle: 'Dam ৳990', image_url: null, url: null, feature: null },
    { product_id: 'p-old', title: 'Old Ring', subtitle: 'Ekhon stock e nei', image_url: null, url: null, feature: null },
  ]
  /** The model's decision to show products. */
  const show = (args: Record<string, unknown>) => ({ calls: [{ name: 'send_product_photos', args }] })
  /** What went out, in a line each. */
  const sent = (r: { outgoing: Array<{ kind: string; text?: string; cards?: Array<{ title: string }> }> }) =>
    r.outgoing.map((o) => (o.kind === 'cards' ? `cards: ${o.cards!.map((c) => c.title).join(', ')}` : o.kind === 'text' ? o.text : o.kind))
  const toolResult = (req: Record<string, unknown>) =>
    (req as { contents: Array<{ parts: Array<{ functionResponse?: { response: Record<string, unknown> } }> }> }).contents.at(-1)!.parts[0].functionResponse!.response
  const withShow = (products: NonNullable<AiContext['settings']['products']>) => ({ settings: { ...context([]).settings, products } })
  const eleven = Array.from({ length: 11 }, (_, i) => ({ product_id: `p-b${i + 1}`, name: `Bracelet ${i + 1}`, category: 'Bracelets', price_min: 300 + i * 10, price_max: 300 + i * 10, in_stock: true, variants: 1,
    image_url: `https://cdn.shopify.com/b${i + 1}.png`, link: `https://sonar.example/products/b${i + 1}` }))

  it('"ring ache?": the model asks for every ring, and each goes as its photo with its name, price, feature and link, then which ring to order', async () => {
    const queries: string[] = []
    const g = fakeGemini([show({ query: 'ring' })])
    const r = await runTurn(context([msg('m1', 'IN', 'ring ache?', 5)]), { env: env({ searchProducts: async (q) => { queries.push(q); return rings } }), gemini: gem(g.f), now: () => now })
    // One request to the model, with its tools: showing products is its decision. No second round (the photos are the answer).
    expect(g.requests).toHaveLength(1)
    expect((g.requests[0] as { tools?: unknown }).tools).toBeDefined()
    expect(system(g.requests[0])).toContain('You decide when products are shown')
    expect(queries).toEqual(['ring'])
    expect(r.outgoing).toEqual([{ kind: 'cards', cards: ringCards }, { kind: 'text', text: 'Kon ring ta order korte chan?' }])
    expect(r.state.steps.map((s) => s.tool)).toEqual(['send_product_photos', 'availability'])
    expect(r.state.steps[0].note).toBe('Showing 3 products: Moon Ring, Clover Ring, Old Ring (out of stock)')
    expect(r.state.steps[1].note).toBe('Sent 3 products, each photo with its name and price, feature and link (1 out of stock, marked)')
    expect(r.rounds).toBe(1)
    expect(r.route.intent).toBe('PRODUCT')
    expect(r.handoff).toBe(false)
    expect(r.text).toBe('Photos: Moon Ring (Silver: ৳1,250, Gold plated: ৳1,450); Clover Ring (Dam ৳990); Old Ring (Ekhon stock e nei)\n\nKon ring ta order korte chan?')
  })

  it('no saved words decide anything: when the model only writes, nothing is looked up and no product goes', async () => {
    for (const words of ['ring ache?', 'pic', 'Bracelet dekhao', 'sob product dekhan', 'all product pic and price', 'amar order kothay?', 'kobe pabo?']) {
      const lookups: string[] = []
      const g = fakeGemini([{ text: 'Ji apu, bolun.' }])
      const r = await runTurn(context([msg('m1', 'IN', words, 5)]), { env: env({
        searchProducts: async (q) => { lookups.push(`search ${q}`); return rings },
        findOrders: async () => { lookups.push('orders'); return { verified_by: 'THREAD', orders: [order()], needs: [] } },
      }), gemini: gem(g.f), now: () => now })
      expect(lookups, words).toEqual([])
      expect(g.requests, words).toHaveLength(1)
      expect(r.outgoing, words).toEqual([{ kind: 'text', text: 'Ji, bolun.' }])
    }
  })

  it('any wording, typos too: what the model understood is what goes ("SHOW ME RINH", "gift er jonno kichu dekhan", "Give all rpdot pic and price")', async () => {
    const g = fakeGemini([show({ query: 'ring' })])
    const r = await runTurn(context([msg('m1', 'IN', 'SHOW ME RINH', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(g.f), now: () => now })
    expect(sent(r)).toEqual(['cards: Moon Ring, Clover Ring, Old Ring', 'Kon ring ta order korte chan?'])

    const shop = [
      { product_id: 'p-old', name: 'Old Ring', category: 'Rings', price_min: 500, price_max: 500, in_stock: false, variants: 1, image_url: null },
      { product_id: 'p-saree', name: 'Silk Saree', category: 'Sarees', price_min: 2200, price_max: 2200, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/saree.jpg' },
      { product_id: 'p-ring', name: 'Moon Ring', category: 'Rings', price_min: 1250, price_max: 1450, in_stock: true, variants: 2, image_url: null },
    ]
    const queries: string[] = []
    // Every product only once the model has read the chat again and is sure the customer's own words ask for it.
    const all = fakeGemini([show({ all: true }), show({ all: true, sure: true })])
    const t = await runTurn(context([msg('m1', 'IN', 'Give all rpdot pic and price', 5)], { settings: { ...context([]).settings, reply_language: 'EN' } }),
      { env: env({ searchProducts: async (q) => { queries.push(q); return shop } }), gemini: gem(all.f), now: () => now })
    // Every product of the shop: the search with no words, in stock first, then which product.
    expect(queries).toEqual([''])
    expect(t.outgoing.map((o) => (o.kind === 'cards' ? o.cards.map((c) => `${c.title}: ${c.subtitle.split('\n')[0]}`) : o.kind === 'text' ? o.text : o.kind))).toEqual([
      ['Silk Saree: Price ৳2,200', 'Moon Ring: • Silver: ৳1,250', 'Old Ring: Currently out of stock'], 'Which product would you like to order?'])
    expect(t.state.memory.browse).toMatchObject({ all: true, shown: ['p-saree', 'p-ring', 'p-old'], left: 0 })
  })

  it('"Bracelet আছে?": in Bangla, the sale price as the shop says it, and the product\'s page', async () => {
    const bracelets = [
      { product_id: 'p-b1', name: 'Silver Chain Bracelet', category: 'Bracelets', price_min: 690, price_max: 690, compare_at: 850, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b1.jpg', link: 'https://sonar.example/products/b1' },
      { product_id: 'p-b2', name: 'Gold Cuff Bracelet', category: 'Bracelets', price_min: 1200, price_max: 1200, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b2.jpg', link: null },
    ]
    const r = await runTurn(context([msg('m1', 'IN', 'Bracelet আছে?', 5)]), { env: env({ searchProducts: async () => bracelets }), gemini: gem(fakeGemini([show({ query: 'bracelet' })]).f), now: () => now })
    expect(r.lang).toBe('BN')
    expect(r.outgoing).toEqual([
      { kind: 'cards', cards: [
        { product_id: 'p-b1', title: 'Silver Chain Bracelet', subtitle: 'আগের দাম ৳৮৫০, এখন মাত্র ৳৬৯০', image_url: 'https://cdn.shopify.com/b1.jpg', url: 'https://sonar.example/products/b1', feature: null },
        { product_id: 'p-b2', title: 'Gold Cuff Bracelet', subtitle: 'দাম ৳১,২০০', image_url: 'https://cdn.shopify.com/b2.jpg', url: null, feature: null },
      ] },
      { kind: 'text', text: 'কোন ব্রেসলেটটা অর্ডার করতে চান?' },
    ])
    const bn = await runTurn(context([msg('m1', 'IN', 'আংটি আছে?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(fakeGemini([show({ query: 'ring' })]).f), now: () => now })
    expect(bn.outgoing[0]).toMatchObject({ kind: 'cards', cards: [{ subtitle: '• Silver: ৳১,২৫০\n• Gold plated: ৳১,৪৫০' }, { subtitle: 'দাম ৳৯৯০' }, { subtitle: 'এখন স্টকে নেই' }] })
    expect(bn.outgoing.at(-1)).toEqual({ kind: 'text', text: 'কোন আংটিটা অর্ডার করতে চান?' })
  })

  it('a colour and a budget the model read from their words: only those; none fits: the model is told what to say', async () => {
    const bracelets = [
      { product_id: 'p-s1', name: 'Silver Chain Bracelet', category: 'Bracelets', price_min: 550, price_max: 550, in_stock: true, variants: 1, image_url: null },
      { product_id: 'p-s2', name: 'Silver Cuff Bracelet', category: 'Bracelets', price_min: 950, price_max: 950, in_stock: true, variants: 1, image_url: null },
      { product_id: 'p-g1', name: 'Gold Bracelet', category: 'Bracelets', price_min: 450, price_max: 450, in_stock: true, variants: 1, image_url: null },
    ]
    const first = await runTurn(context([msg('m1', 'IN', 'Silver bracelet আছে ৬০০ টাকার মধ্যে?', 5)]),
      { env: env({ searchProducts: async () => bracelets }), gemini: gem(fakeGemini([show({ query: 'silver bracelet', max_price: 600 })]).f), now: () => now })
    expect(sent(first)).toEqual(['cards: Silver Chain Bracelet', 'এটা অর্ডার করতে চান?'])
    expect(first.state.memory.browse).toMatchObject({ kind: 'Bracelet', extra: ['silver'], max: 600, shown: ['p-s1'] })
    // What was shown is in the next answer's instructions, so "1000 er moddhe?" is understood.
    const g = fakeGemini([show({ query: 'silver bracelet', max_price: 1000 })])
    const next = await runTurn(context([msg('m1', 'IN', 'Silver bracelet আছে ৬০০ টাকার মধ্যে?', 60), msg('m2', 'OUT', first.text, 50), msg('m3', 'IN', '1000 er moddhe?', 5)],
      { state: { memory: first.state.memory, pending: null, language: 'BN', verified_order_ids: [], answered_until: at(50) } }),
    { env: env({ searchProducts: async () => bracelets }), gemini: gem(g.f), now: () => now })
    expect(system(g.requests[0])).toContain('Products you last showed: silver Bracelet (up to ৳600), 1 of them.')
    expect(sent(next)[0]).toBe('cards: Silver Chain Bracelet, Silver Cuff Bracelet')

    const none = fakeGemini([show({ query: 'silver bracelet', max_price: 600 }), { text: 'দুঃখিত, ৳৬০০ এর মধ্যে silver ব্রেসলেট এখন নেই। অন্য ব্রেসলেট দেখতে চান?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Silver bracelet আছে ৬০০ টাকার মধ্যে?', 5)]), { env: env({ searchProducts: async () => [bracelets[1]] }), gemini: gem(none.f), now: () => now })
    expect(toolResult(none.requests[1])).toMatchObject({ none: true, say: 'দুঃখিত, ৳৬০০ এর মধ্যে silver ব্রেসলেট এখন নেই। অন্য ব্রেসলেট দেখতে চান?' })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'দুঃখিত, ৳৬০০ এর মধ্যে silver ব্রেসলেট এখন নেই। অন্য ব্রেসলেট দেখতে চান?' }])
    expect(r.state.memory.browse?.offered).toBe(true)
  })

  it('another question in the same messages: the model\'s answer first (its message), then every ring\'s photo, then which ring', async () => {
    const g = fakeGemini([show({ query: 'ring', message: 'Amader shop online, Mirpur theke pathai.\n• Moon Ring: ৳1,250\nKon ta pochondo apu?' })])
    const r = await runTurn(context([msg('m1', 'IN', 'Ring ase apu?', 6), msg('m2', 'IN', 'apnader shop kothay?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(g.f), now: () => now })
    // Its list and its own "which one?" are left out: the photos carry the products, the shop's question follows them.
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Amader shop online, Mirpur theke pathai.' }, { kind: 'cards', cards: ringCards }, { kind: 'text', text: 'Kon ring ta order korte chan?' }])
    expect(g.requests).toHaveLength(1)
  })

  it('all means all: every one of the kind, up to twenty; past that, a line saying there are more', async () => {
    const rings12 = Array.from({ length: 12 }, (_, i) => ({ product_id: `p-${i + 1}`, name: `Ring ${i + 1}`, category: 'Rings', price_min: 1001 + i, price_max: 1001 + i, in_stock: true, variants: 1, image_url: null }))
    const twelve = await runTurn(context([msg('m1', 'IN', 'do you have rings?', 5)]), { env: env({ searchProducts: async () => rings12 }), gemini: gem(fakeGemini([show({ query: 'ring' })]).f), now: () => now })
    expect(twelve.outgoing[0].kind === 'cards' ? twelve.outgoing[0].cards.length : 0).toBe(12)
    expect(twelve.outgoing.at(-1)).toEqual({ kind: 'text', text: 'Which ring would you like to order?' })

    const many = Array.from({ length: 25 }, (_, i) => ({ product_id: `p-${i + 1}`, name: `Ring ${i + 1}`, category: 'Rings', price_min: 1001 + i, price_max: 1001 + i, in_stock: true, variants: 1, image_url: null }))
    const limits: number[] = []
    const r = await runTurn(context([msg('m1', 'IN', 'do you have rings?', 5)]), { env: env({ searchProducts: async (_q, limit) => { limits.push(limit); return many.slice(0, limit) } }), gemini: gem(fakeGemini([show({ query: 'ring' })]).f), now: () => now })
    expect(limits).toEqual([20])
    expect(r.outgoing[0].kind === 'cards' ? r.outgoing[0].cards.length : 0).toBe(20)
    expect(r.outgoing.at(-1)).toEqual({ kind: 'text', text: 'There are more. Tell me your budget or colour and I will pick some for you.\n\nWhich ring would you like to order?' })
  })

  it('the shop shows 5 at a time: the first 5 and how many are left; "aro dekhan" gives the next ones, to the last', async () => {
    const e = () => env({ searchProducts: async () => eleven })
    const first = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 5)], withShow({ show: 5 })), { env: e(), gemini: gem(fakeGemini([show({ query: 'bracelet' })]).f), now: () => now })
    expect(sent(first)).toEqual(['cards: Bracelet 1, Bracelet 2, Bracelet 3, Bracelet 4, Bracelet 5', 'Aro 6 ta ache. Dekhte chaile bolun.\n\nKon bracelet ta order korte chan?'])
    expect(first.state.memory.browse).toMatchObject({ kind: 'Bracelet', shown: ['p-b1', 'p-b2', 'p-b3', 'p-b4', 'p-b5'], left: 6 })
    expect(first.state.steps.at(-1)!.note).toBe('Sent 5 products, each photo with its name and price, feature and link; 6 more to show when they ask')

    // The instructions say what was shown and that more are waiting; the model asks for the next ones.
    const turn = async (memory: AiContext['state']['memory'], script: Parameters<typeof fakeGemini>[0]) => {
      const g = fakeGemini(script)
      const r = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 60), msg('o1', 'OUT', 'Kon bracelet ta order korte chan?', 50), msg('m2', 'IN', 'aro dekhan', 5)],
        { ...withShow({ show: 5 }), state: { memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }), { env: e(), gemini: gem(g.f), now: () => now })
      return { g, r }
    }
    const second = await turn(first.state.memory, [show({ more: true })])
    expect(system(second.g.requests[0])).toContain('Products you last showed: Bracelet, 5 of them; 6 more of them are not shown yet: when the customer wants the rest, call send_product_photos with more: true.')
    expect(sent(second.r)).toEqual(['cards: Bracelet 6, Bracelet 7, Bracelet 8, Bracelet 9, Bracelet 10', 'Aro 1 ta ache. Dekhte chaile bolun.\n\nKon bracelet ta order korte chan?'])
    expect(second.r.state.memory.browse).toMatchObject({ shown: eleven.slice(0, 10).map((b) => b.product_id), left: 1 })
    const third = await turn(second.r.state.memory, [show({ more: true })])
    expect(sent(third.r)).toEqual(['cards: Bracelet 11', 'Kon bracelet ta order korte chan?'])
    // Nothing left: the model is told so, and says it.
    const fourth = await turn(third.r.state.memory, [show({ more: true }), { text: 'Apu, sob gulo dekhiyechi. Kon ta nite chan?' }])
    expect(toolResult(fourth.g.requests[1])).toMatchObject({ none: true })
    expect(fourth.r.outgoing).toEqual([{ kind: 'text', text: 'Sob gulo dekhiyechi. Kon ta nite chan?' }])
    // In Bangla and English.
    const bn = await runTurn(context([msg('m1', 'IN', 'ব্রেসলেট দেখান', 5)], withShow({ show: 3 })), { env: e(), gemini: gem(fakeGemini([show({ query: 'bracelet' })]).f), now: () => now })
    expect(bn.outgoing.at(-1)).toEqual({ kind: 'text', text: 'আরও ৮টি আছে। দেখতে চাইলে বলুন।\n\nকোন ব্রেসলেটটা অর্ডার করতে চান?' })
    const en = await runTurn(context([msg('m1', 'IN', 'show me bracelets please', 5)], withShow({ show: 10 })), { env: e(), gemini: gem(fakeGemini([show({ query: 'bracelet' })]).f), now: () => now })
    expect(en.outgoing.at(-1)).toEqual({ kind: 'text', text: 'There is 1 more. Just say if you would like to see it.\n\nWhich bracelet would you like to order?' })
  })

  // Products go a few per server call; when the customer writes before the last one went, the ones still waiting are
  // not sent any more, and this answer is told so (the server takes them out of what was shown: notShown).
  it('the customer wrote while the products were still arriving: the model is told which did not go, and decides', async () => {
    const e = () => env({ searchProducts: async () => eleven })
    const first = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 5)]), { env: e(), gemini: gem(fakeGemini([show({ query: 'bracelet' })]).f), now: () => now })
    expect(first.state.memory.browse).toMatchObject({ kind: 'Bracelet', left: 0 })
    expect(first.state.memory.browse!.shown).toHaveLength(11)
    // Five had gone; the six after them were stopped.
    const memory = notShown(first.state.memory, eleven.slice(5).map((b) => b.product_id))
    const turn = async (text: string, script: Parameters<typeof fakeGemini>[0]) => {
      const g = fakeGemini(script)
      const r = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 60), msg('m2', 'IN', text, 5)],
        { state: { memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }), { env: e(), gemini: gem(g.f), now: () => now })
      return { g, r }
    }
    // "ok": nothing else asked, so the model sends the ones that did not go; they are the next ones, in order.
    const ok = await turn('ok', [show({ more: true })])
    expect(system(ok.g.requests[0])).toContain('Products you last showed: Bracelet, 5 of them; 6 more of them were still on their way when the customer wrote, and were not sent. '
      + 'If the customer chose one or asked for something else, answer that. Otherwise send them now: call send_product_photos with more: true.')
    expect(sent(ok.r)).toEqual(['cards: Bracelet 6, Bracelet 7, Bracelet 8, Bracelet 9, Bracelet 10, Bracelet 11', 'Kon bracelet ta order korte chan?'])
    expect(ok.r.state.memory.browse).toMatchObject({ shown: eleven.map((b) => b.product_id), left: 0 })
    expect(ok.r.state.memory.browse!.cut).toBeUndefined()
    // They chose one: the model answers that and sends no more. The ones not shown stay remembered, said plainly next time.
    const chose = await turn('Bracelet 2 ta nibo', [{ text: 'Ji apu, Bracelet 2 ৳310. Koyta lagbe?' }])
    expect(chose.r.outgoing).toEqual([{ kind: 'text', text: 'Ji, Bracelet 2 ৳310. Koyta lagbe?' }])
    expect(chose.r.state.memory.browse).toMatchObject({ shown: eleven.slice(0, 5).map((b) => b.product_id), left: 6 })
    expect(chose.r.state.memory.browse!.cut).toBeUndefined()
    expect(JSON.stringify(chose.r.state.memory)).not.toContain('"cut"')

    // One product that was already on its way landed after their message: the model's input still ends with what
    // the customer wrote, so the answer is to that.
    const g = fakeGemini([show({ more: true })])
    const late = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 60), msg('o1', 'OUT', 'Bracelet 4\nDam ৳330', 20), msg('m2', 'IN', 'ok', 10), msg('o2', 'OUT', 'Bracelet 5\nDam ৳340', 5)],
      { state: { memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }), { env: e(), gemini: gem(g.f), now: () => now })
    const turns = (g.requests[0] as { contents: Array<{ role: string; parts: Array<{ text?: string }> }> }).contents
    expect(turns.at(-1)).toEqual({ role: 'user', parts: [{ text: '(the customer is still waiting for an answer to what they wrote before your last message:)\n[m2] ok' }] })
    expect(sent(late)[0]).toBe('cards: Bracelet 6, Bracelet 7, Bracelet 8, Bracelet 9, Bracelet 10, Bracelet 11')
  })

  it('the shop\'s switches: no link, no feature, nothing out of stock', async () => {
    const product = async (id: string) => (id === 'p-b1' ? { ...ring, product_id: 'p-b1', name: 'Bracelet 1', option_names: [], variants: [ring.variants[0]], description: '<p>Gold plated stainless steel, tarnish free.</p>' } : null)
    const some = [...eleven.slice(0, 2), { ...eleven[2], in_stock: false }]
    const run = (products: NonNullable<AiContext['settings']['products']> | null) => runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 5)], products ? withShow(products) : {}),
      { env: env({ searchProducts: async () => some, product }), gemini: gem(fakeGemini([show({ query: 'bracelet' })]).f), now: () => now })
    const cards = (r: Awaited<ReturnType<typeof run>>) => (r.outgoing[0].kind === 'cards' ? r.outgoing[0].cards : [])
    // Nothing saved: each product with its feature and link, the one out of stock last, marked.
    const all = cards(await run(null))
    expect(all.map((c) => [c.title, c.subtitle, c.feature, c.url])).toEqual([
      ['Bracelet 1', 'Dam ৳300', 'Gold plated stainless steel · Tarnish free', 'https://sonar.example/products/b1'],
      ['Bracelet 2', 'Dam ৳310', null, 'https://sonar.example/products/b2'],
      ['Bracelet 3', 'Ekhon stock e nei', null, 'https://sonar.example/products/b3'],
    ])
    expect(cards(await run({ link: false })).map((c) => c.url)).toEqual([null, null, null])
    expect(cards(await run({ link: false })).map((c) => c.feature)).toEqual(['Gold plated stainless steel · Tarnish free', null, null])
    expect(cards(await run({ feature: false })).map((c) => c.feature)).toEqual([null, null, null])
    expect(cards(await run({ out_of_stock: false })).map((c) => c.title)).toEqual(['Bracelet 1', 'Bracelet 2'])
    const plain = await run({ link: false, feature: false, out_of_stock: false })
    expect(plain.state.steps.at(-1)!.note).toBe('Sent 2 products, each photo with its name and price')
    // Particular products the model picks get the same treatment.
    const picked = await runTurn(context([msg('m1', 'IN', 'ei duto dekhan', 5)], withShow({ link: false, feature: false })),
      { env: env({ product: async () => ({ ...ring, link: 'https://sonar.example/products/moon-ring' }) }), gemini: gem(fakeGemini([show({ product_ids: ['p-ring'] })]).f), now: () => now })
    expect(picked.outgoing[0]).toMatchObject({ kind: 'cards', cards: [{ product_id: 'p-ring', url: null, feature: null }] })
  })

  it('two kinds in one answer ("ring ar bracelet dekhan"): both go, then which product', async () => {
    const g = fakeGemini([{ calls: [{ name: 'send_product_photos', args: { query: 'ring' } }, { name: 'send_product_photos', args: { query: 'bracelet' } }] }])
    const r = await runTurn(context([msg('m1', 'IN', 'ring ar bracelet dekhan', 5)]), { env: env({ searchProducts: async (q) => (q.includes('ring') ? rings : eleven.slice(0, 2)) }), gemini: gem(g.f), now: () => now })
    expect(sent(r)).toEqual(['cards: Moon Ring, Clover Ring, Old Ring, Bracelet 1, Bracelet 2', 'Kon product ta order korte chan?'])
  })

  it('no products when the model hands over or the shop has none of the kind; the model is told not to say photos were sent', async () => {
    const handed = await runTurn(context([msg('m1', 'IN', 'custom ring banano jabe?', 5)]), { env: env({ searchProducts: async () => rings }),
      gemini: gem(fakeGemini([{ calls: [{ name: 'send_product_photos', args: { query: 'ring' } }, { name: 'hand_over', args: { reason: 'wants a custom ring' } }] }]).f), now: () => now })
    expect(handed.handoff).toBe(true)
    expect(handed.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])
    // Nothing is remembered as shown.
    expect(handed.state.memory.browse).toBeUndefined()

    const none = fakeGemini([show({ query: 'saree' }), { text: 'Dukkhito apu, saree nai.' }])
    const no = await runTurn(context([msg('m1', 'IN', 'saree ache?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(none.f), now: () => now })
    expect(String(toolResult(none.requests[1]).advice)).toMatch(/Nothing in the shop is named "saree".*send_product_photos again.*Do not say photos were sent/)
    expect(no.outgoing).toEqual([{ kind: 'text', text: 'Dukkhito, saree nai.' }])

    const sold = fakeGemini([show({ query: 'ring' }), { text: 'Apu, ring ekhon stock e nai.' }])
    const out = await runTurn(context([msg('m1', 'IN', 'ring ache?', 5)]), { env: env({ searchProducts: async () => [rings[3]] }), gemini: gem(sold.f), now: () => now })
    expect(String(toolResult(sold.requests[1]).advice)).toMatch(/None of that kind is in stock/)
    expect(out.outgoing).toEqual([{ kind: 'text', text: 'Ring ekhon stock e nai.' }])
  })

  it('the owner\'s live chat, 14 Dec 2026: "Chain dekhao" where chains are sold as necklaces: the AI is shown what the shop sells and shows the necklaces, no "nei", no "apu"', async () => {
    const necklaces = [
      { product_id: 'p-butterfly', name: 'Butterfly Pendant Necklace Gold', category: 'Necklace', price_min: 699, price_max: 699, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/butterfly.jpg' },
      { product_id: 'p-clover', name: 'Four Leaf Clover Necklace Black', category: 'Necklace', price_min: 549, price_max: 549, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/clover.jpg' },
    ]
    const search = async (q: string) => (/chain/i.test(q) ? [] : /necklace/i.test(q) ? necklaces : [...rings, ...necklaces])
    // The model first looks for "chain", reads what the shop sells, then asks for necklaces itself.
    const g = fakeGemini([show({ query: 'chain' }), show({ query: 'necklace' })])
    const r = await runTurn(context([msg('m1', 'IN', 'Chain dekhao', 5)], { product_map: [{ name: 'Ring', words: ['ring'], count: 4 }, { name: 'Necklace', words: ['necklace'], count: 2 }] }),
      { env: env({ searchProducts: search }), gemini: gem(g.f), now: () => now })
    const told = toolResult(g.requests[1])
    expect(told.shop_sells).toEqual(['Ring', 'Necklace'])
    expect(told.some_products).toContain('Butterfly Pendant Necklace Gold')
    expect(String(told.advice)).toMatch(/another word than the shop.*call send_product_photos again now/)
    expect(sent(r)[0]).toBe('cards: Butterfly Pendant Necklace Gold, Four Leaf Clover Necklace Black')
    expect(r.outgoing.some((o) => o.kind === 'text' && /nei|nai|apu/i.test(o.text))).toBe(false)

    // A kind the shop really has none of: told once what it sells, then the model says so (and never "apu").
    const none = fakeGemini([show({ query: 'saree' }), show({ query: 'saree' }), { text: 'Dukkhito apu, saree nei. Ring ar necklace ache.' }])
    const no = await runTurn(context([msg('m1', 'IN', 'saree dekhao', 5)]), { env: env({ searchProducts: async (q: string) => (q ? [] : necklaces) }), gemini: gem(none.f), now: () => now })
    expect(String(toolResult(none.requests[2]).advice)).toMatch(/has none of that kind: say so kindly, name the kinds it does have/)
    expect(no.outgoing).toEqual([{ kind: 'text', text: 'Dukkhito, saree nei. Ring ar necklace ache.' }])
  })

  it('the owner\'s live chat, 14 Dec 2026, evening: "amk ring dekhao and chain" in a shop with no AI Product Map: the AI sees every product by name and is told to show each kind, never "nei" unsearched', async () => {
    clearCatalogCache()
    const necklaces = [
      { product_id: 'p-butterfly', name: 'Butterfly Pendant Necklace Gold', category: 'Necklace', price_min: 699, price_max: 699, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/butterfly.jpg' },
      { product_id: 'p-clover', name: 'Four Leaf Clover Chain', category: 'Necklace', price_min: 549, price_max: 549, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/clover.jpg' },
    ]
    let briefs = 0
    const brief = async () => { briefs++; return [
      { product_id: 'p-ring', name: 'Moon Ring', category: 'Ring', image_url: null },
      { product_id: 'p-butterfly', name: 'Butterfly Pendant Necklace Gold', category: 'Necklace', image_url: null },
      { product_id: 'p-clover', name: 'Four Leaf Clover Chain', category: 'Necklace', image_url: null },
    ] }
    const search = async (q: string) => (/necklace/i.test(q) ? necklaces : /ring/i.test(q) ? rings : [...rings, ...necklaces])
    // The model reads the list and shows both kinds: rings, and the necklaces for "chain".
    const g = fakeGemini([{ calls: [{ name: 'send_product_photos', args: { query: 'ring' } }, { name: 'send_product_photos', args: { query: 'necklace' } }] }])
    const r = await runTurn(context([msg('m1', 'IN', 'amk ring dekhao and chain', 5)]), { env: env({ searchProducts: search, catalogBrief: brief }), gemini: gem(g.f), now: () => now })
    const system = String((g.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
    expect(system).toContain('WHAT THE SHOP SELLS (every product of the shop by name, with its category')
    expect(system).toContain('- Moon Ring\n- Butterfly Pendant Necklace Gold\n- Four Leaf Clover Chain (Necklace)')
    expect(system).toMatch(/a "chain" may be what the shop sells as a necklace.*never tell them the shop does not have something without first calling send_product_photos for it/)
    expect(system).toMatch(/two kinds at once.*call send_product_photos once for each kind/)
    expect(sent(r)[0]).toContain('Butterfly Pendant Necklace Gold')
    expect(r.outgoing.some((o) => o.kind === 'text' && /nei|nai/i.test(o.text))).toBe(false)

    // A shop with a Product Map keeps its groups (no product list), and the list is read once per 5 minutes.
    const g2 = fakeGemini([{ text: 'Ji bolun.' }])
    await runTurn(context([msg('m1', 'IN', 'hi', 5)], { product_map: [{ name: 'Ring', words: ['ring'], count: 4 }] }), { env: env({ catalogBrief: brief }), gemini: gem(g2.f), now: () => now })
    expect(String((g2.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)).not.toContain('every product of the shop by name')
    const g3 = fakeGemini([{ text: 'Ji bolun.' }])
    await runTurn(context([msg('m1', 'IN', 'hi', 5)]), { env: env({ catalogBrief: brief }), gemini: gem(g3.f), now: () => now })
    expect(briefs).toBe(1)
  })

  it('particular products the model chooses (the look-alikes of a photo): the photos one by one, then its question', async () => {
    const star = { ...ring, product_id: 'p-star', name: 'Star Ring', images: ['https://cdn.shopify.com/star.jpg'] }
    const two = env({ product: async (id) => (id === 'p-ring' ? ring : id === 'p-star' ? star : null) })
    const g = fakeGemini([show({ product_ids: ['p-ring', 'p-star'], message: 'Duto kachakachi ache apu.\nKon ta bujhacchen?' })])
    const r = await runTurn(context([msg('m1', 'IN', 'ei design er kichu ache?', 5)]), { env: two, gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(1)
    expect(r.outgoing.map((o) => (o.kind === 'cards' ? o.cards.map((c) => c.product_id).join(',') : o.kind === 'text' ? o.text : o.kind))).toEqual([
      'Duto kachakachi ache.', 'p-ring,p-star', 'Kon ta bujhacchen?'])
    // No words from the model: the photos, then the shop's own question. One product: the chat is about it now.
    const bare = await runTurn(context([msg('m1', 'IN', 'ei design er kichu ache?', 5)]), { env: env(), gemini: gem(fakeGemini([show({ product_ids: ['p-ring'] })]).f), now: () => now })
    expect(bare.outgoing.map((o) => (o.kind === 'text' ? o.text : o.kind))).toEqual(['cards', 'Eta order korte chan?'])
    expect(bare.state.memory.focus).toEqual({ product_id: 'p-ring', name: 'Moon Ring' })
  })

  it('one bracelet in the shop: it is the chat\'s product now, so "eta nibo" next means that one', async () => {
    const one = [eleven[0]]
    const r = await runTurn(context([msg('m1', 'IN', 'akta bracelet chai', 5)]), { env: env({ searchProducts: async () => one }), gemini: gem(fakeGemini([show({ query: 'bracelet' })]).f), now: () => now })
    expect(sent(r)).toEqual(['cards: Bracelet 1', 'Eta order korte chan?'])
    expect(r.state.memory.focus).toEqual({ product_id: 'p-b1', name: 'Bracelet 1' })
  })

  // Seen live on 8 Dec 2026: eleven bracelets as one text with no photo, and "pic pathiye dilam" with none sent.
  it('a model that lists the products it looked up as text: they go as photos instead', async () => {
    const found = eleven.slice(0, 3)
    const g = fakeGemini([{ calls: [{ name: 'search_products', args: { query: 'bracelet' } }] },
      { text: 'Ji, amader ei bracelet gulo ache:\n• Bracelet 1: ৳300\n• Bracelet 2: ৳310\n• Bracelet 3: ৳320\nKon ta nite chan?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'bracelet er dam koto?', 5)]), { env: env({ searchProducts: async () => found }), gemini: gem(g.f), now: () => now })
    expect(sent(r)).toEqual(['Ji, amader ei bracelet gulo ache:', 'cards: Bracelet 1, Bracelet 2, Bracelet 3', 'Kon ta order korte chan?'])
    expect(r.state.steps.at(-1)).toMatchObject({ tool: 'send_product_photos', args: { by: 'the list check' } })
    // An answer about one product it looked up stays as it is.
    const single = fakeGemini([{ calls: [{ name: 'search_products', args: { query: 'bracelet' } }] }, { text: 'Bracelet 2 er dam ৳310.' }])
    const s = await runTurn(context([msg('m1', 'IN', 'Bracelet 2 er dam koto?', 5)]), { env: env({ searchProducts: async () => found }), gemini: gem(single.f), now: () => now })
    expect(s.outgoing).toEqual([{ kind: 'text', text: 'Bracelet 2 er dam ৳310.' }])
  })

  it('a model that writes "pic pathiye dilam" without sending any is told so once, and sends them', async () => {
    const g = fakeGemini([{ text: 'Ekhane koyekti bracelet er pic pathiye dilam.' }, show({ query: 'bracelet' })])
    const r = await runTurn(context([msg('m1', 'IN', 'Pic of all', 5)]), { env: env({ searchProducts: async () => eleven.slice(0, 2) }), gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(2)
    expect(JSON.stringify(g.requests[1].contents)).toContain('No photos went to the customer: send_product_photos was not called')
    expect(sent(r)).toEqual(['cards: Bracelet 1, Bracelet 2', 'Kon bracelet ta order korte chan?'])
    expect(r.state.steps[0]).toMatchObject({ tool: 'send_product_photos', args: { by: 'the photo check' } })
    // Told once only: a model that still sends none keeps its (corrected) words.
    const twice = fakeGemini([{ text: 'Photos sent!' }, { text: 'Sorry, which product would you like to see?' }])
    const again = await runTurn(context([msg('m1', 'IN', 'Pic of all', 5)]), { env: env(), gemini: gem(twice.f), now: () => now })
    expect(twice.requests).toHaveLength(2)
    expect(again.outgoing).toEqual([{ kind: 'text', text: 'Sorry, which product would you like to see?' }])
  })

  it('"ring ta ache?" about the ring of the chat and "delivery charge koto?": the model answers, nothing is looked up or added', async () => {
    const queries: string[] = []
    const g = fakeGemini([{ text: 'Ji apu, ache.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'ring ta ache?', 5)], { state: { memory: { focus: { product_id: 'p-ring', name: 'Moon Ring' } }, pending: null, language: null, verified_order_ids: [], answered_until: null } }),
      { env: env({ searchProducts: async (q) => { queries.push(q); return rings } }), gemini: gem(g.f), now: () => now })
    expect(r.text).toBe('Ji, ache.')
    const g2 = fakeGemini([{ text: 'Inside Dhaka ৳60, outside ৳120.' }])
    await runTurn(context([msg('m1', 'IN', 'delivery charge koto?', 5)]), { env: env({ searchProducts: async (q) => { queries.push(q); return rings } }), gemini: gem(g2.f), now: () => now })
    expect(queries).toEqual([])
  })
})

// The owner's live chats on 8 Dec 2026: a number and "order staus ki atat" got nothing (the AI model failed), "Ata" in
// reply to a bracelet's photo was not understood, a screenshot of another shop's earphones got "Leaf Open Ring ache",
// and only two bracelets were sent.
describe('AI assistant: the owner\'s live chats on 8 Dec 2026', () => {
  const system = (request: unknown) => String((request as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
  const refusing = vi.fn(async () => new Response(JSON.stringify({ error: { code: 403, message: 'API key not allowed' } }), { status: 403 }))
  const down = { apiKey: 'k', model: 'gemini-3.5-flash-lite', fetch: refusing as unknown as typeof fetch }
  const shipped = order({ id: 'o-1003', number: '1003', stage: 'SHIPPED', status: 'SHIPPED',
    shipment: { courier: 'Steadfast', tracking_number: 'SF1', tracking_url: 'https://steadfast.com.bd/t/SF1', status: 'in_transit' } })
  // Found by the mobile number alone: for its status only, as the database gives it (no name, address or digits).
  const byPhone = { ...shipped, customer_name: undefined, address: undefined, phone_last_digits: undefined, status_only: true } as unknown as OrderJson

  it('"01805721839" then "order staus ki atat": the orders on that number are looked up first, and their status goes even with the AI model down', async () => {
    const asked: Array<[string | null, string | null]> = []
    const e = env({ findOrders: async (num, phone) => { asked.push([num, phone]); return { verified_by: 'PHONE', orders: [byPhone], needs: [] } } })
    const r = await runTurn(context([msg('m1', 'IN', '01805721839', 10), msg('m2', 'IN', 'order staus ki atat', 5)]), { env: e, gemini: down, now: () => now })
    expect(asked).toEqual([[null, '01805721839']])
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Order 1003: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF1' }])
    expect(r.state.steps.some((s) => s.tool === 'model' && /could not answer/.test(s.note ?? ''))).toBe(true)
    expect(r.handoff).toBe(false)
  })

  it('as it came live: a voice note first, then the number and "order staus ki atat", the AI model down: the note cannot be written down, the status still goes', async () => {
    const voice = msg('v1', 'IN', null, 20, { attachments: [{ type: 'audio', url: 'https://lookaside.fbsbx.com/voice.mp4' }] })
    const e = env({ findOrders: async () => ({ verified_by: 'PHONE', orders: [byPhone], needs: [] }), customerMedia: async () => ({ mime: 'audio/mp4', data: 'AAAA' }) })
    const r = await runTurn(context([voice, msg('m1', 'IN', '01805721839', 10), msg('m2', 'IN', 'order staus ki atat', 5)]), { env: e, gemini: down, now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Order 1003: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF1' }])
    expect(r.transcripts).toEqual([])
    expect(r.state.steps[0]).toMatchObject({ tool: 'voice_note', note: 'The voice note could not be written down: the rest of the messages were answered' })
    // With nothing else the store can say, the try still fails (and is tried again, the voice note too).
    await expect(runTurn(context([voice]), { env: e, gemini: down, now: () => now })).rejects.toThrow(/Gemini refused the key/)
  })

  // The owner's live chat on 8 Dec 2026: "1002?", "1002 order ?", the assistant asked for the mobile number, a wrong number
  // came, and the reply was "Order 1003: cancel hoyeche." (the chat's own order, on another number).
  it('a wrong mobile number for "1002 order ?": no order on that number, in the shop\'s language, never order 1003\'s status', async () => {
    const cancelled = order({ id: 'o-1003', number: '1003', stage: 'CANCELLED', status: 'CANCELLED', phone_last_digits: '701' })
    const asked: Array<[string | null, string | null]> = []
    // As the database answers: the order made in this chat (1003) is left out when the number named is not its own.
    const e = () => env({ findOrders: async (num, phone) => {
      asked.push([num, phone])
      return num === '1002' ? { verified_by: 'THREAD', orders: [], needs: ['check_number_and_phone'] } : { verified_by: 'THREAD', orders: [cancelled], needs: [] }
    } })
    const live = [msg('m1', 'IN', '1002?', 40), msg('m2', 'IN', '1002 order ?', 38), msg('o1', 'OUT', 'Apnar order er mobile number ta din please.', 30), msg('m3', 'IN', '01770493943', 5)]
    const state = { memory: {}, pending: null, language: null, verified_order_ids: ['o-1003'], answered_until: at(30) }
    // The model looks the order up with the number it read in the chat and the mobile number they gave, then (as live)
    // writes about the chat's other order.
    const lookup = (args: Record<string, unknown>, then: string) => fakeGemini([{ calls: [{ name: 'find_orders', args }] }, { text: then }])
    const g = lookup({ order_number: '1002', phone: '01770493943' }, 'Order 1003: cancel hoyeche.')
    const r = await runTurn(context(live, { state }), { env: e(), gemini: gem(g.f), now: () => now })
    expect(asked[0]).toEqual(['1002', '01770493943'])
    expect((g.requests[1] as { contents: Array<{ parts: Array<{ functionResponse?: { response: Record<string, unknown> } }> }> }).contents.at(-1)!.parts[0].functionResponse!.response)
      .toMatchObject({ found: 0, say: '01770493943 number e order 1002 pacchi na. Order korar somoy je mobile number diyechilen, seta ekbar check kore janaben?' })
    expect(r.outgoing).toEqual([{ kind: 'text', text: '01770493943 number e order 1002 pacchi na. Order korar somoy je mobile number diyechilen, seta ekbar check kore janaben?' }])
    expect(r.handoff).toBe(false)

    // In Bangla and in English, as the shop's reply language says.
    const bn = await runTurn(context(live, { state, settings: { ...context([]).settings, reply_language: 'BN' } }),
      { env: e(), gemini: gem(lookup({ order_number: '1002', phone: '01770493943' }, 'অর্ডার 1003 বাতিল হয়েছে।').f), now: () => now })
    expect(bn.outgoing).toEqual([{ kind: 'text', text: '01770493943 নম্বরে অর্ডার 1002 পাচ্ছি না। অর্ডার করার সময় যে মোবাইল নম্বর দিয়েছিলেন, সেটা একবার দেখে জানাবেন?' }])
    const en = await runTurn(context(live, { state, settings: { ...context([]).settings, reply_language: 'EN' } }),
      { env: e(), gemini: gem(lookup({ order_number: '1002', phone: '01770493943' }, 'Order 1003 was cancelled.').f), now: () => now })
    expect(en.outgoing).toEqual([{ kind: 'text', text: "I can't find order 1002 on 01770493943. Could you check the mobile number you used when you ordered?" }])

    // A model that leaves the mobile number out of its lookup: the one they just wrote is used all the same, so the
    // chat's own order (on another number) is not given.
    asked.length = 0
    const lazy = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 20), msg('o1', 'OUT', 'Mobile number ta din please.', 15), msg('m2', 'IN', '01770493943', 5)], { state: { ...state, answered_until: at(15) } }),
      { env: e(), gemini: gem(lookup({}, 'Order 1003: cancel hoyeche.').f), now: () => now })
    expect(asked).toEqual([[null, '01770493943']])
    expect(lazy.outgoing).toEqual([{ kind: 'text', text: '01770493943 number e kono order pacchi na. Order korar somoy je mobile number diyechilen, seta ekbar check kore janaben?' }])

    // The right number: the order's status (added when the model's words leave it out).
    const right = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 20), msg('o1', 'OUT', 'Mobile number ta din please.', 15), msg('m2', 'IN', '01711000701', 5)], { state: { ...state, answered_until: at(15) } }),
      { env: e(), gemini: gem(lookup({ phone: '01711000701' }, 'Ji, dekhchi.').f), now: () => now })
    expect(right.outgoing).toEqual([{ kind: 'text', text: 'Ji, dekhchi.\n\nOrder 1003: cancel hoyeche.' }])
  })

  // The owner's live chat on 8 Dec 2026: "Bracelet dekhao" got "Ji, ache." and a list of 11 bracelets with no photos;
  // the model had sent 8 of the photos itself, so late that none reached the customer.
  it('"Bracelet dekhao": every bracelet at the first ask, each as its photo with its name and price (no list before), then which bracelet', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => ({ product_id: `p-b${i + 1}`, name: `Bracelet ${i + 1}`, category: 'Bracelets', price_min: 300 + i * 10, price_max: 300 + i * 10, in_stock: true, variants: 1, image_url: `https://cdn.shopify.com/b${i + 1}.png`, link: null }))
    const g = fakeGemini([{ calls: [{ name: 'send_product_photos', args: { query: 'bracelet' } }] }])
    const r = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 5)]), { env: env({ searchProducts: async () => eleven }), gemini: gem(g.f), now: () => now })
    // One round of the model (its decision), then the photos: nothing more is asked of it.
    expect(g.requests).toHaveLength(1)
    expect(r.outgoing).toHaveLength(2)
    const cards = r.outgoing[0].kind === 'cards' ? r.outgoing[0].cards : []
    expect(cards.map((c) => c.title)).toEqual(eleven.map((b) => b.name))
    expect(cards.every((c) => c.image_url && /^Dam ৳/.test(c.subtitle))).toBe(true)
    expect(r.outgoing[1]).toEqual({ kind: 'text', text: 'Kon bracelet ta order korte chan?' })
    // Then "Pic" alone: the model, which has the chat, asks for the bracelets again; it is told once that these were just
    // shown, and as the customer does want them again it asks once more, and all of them go.
    const g2 = fakeGemini([{ calls: [{ name: 'send_product_photos', args: { query: 'bracelet' } }] }, { calls: [{ name: 'send_product_photos', args: { query: 'bracelet' } }] }])
    const pic = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 60), msg('o1', 'OUT', r.text, 50), msg('m2', 'IN', 'Pic', 5)],
      { state: { memory: r.state.memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }),
    { env: env({ searchProducts: async () => eleven }), gemini: gem(g2.f), now: () => now })
    expect(system(g2.requests[0])).toContain('Products you last showed: Bracelet, 11 of them.')
    expect(JSON.stringify(g2.requests[1])).toMatch(/showed exactly these products to the customer a few minutes ago/)
    expect(pic.outgoing.map((o) => (o.kind === 'text' ? o.text : `${o.kind}:${o.kind === 'cards' ? o.cards.length : ''}`))).toEqual(['cards:11', 'Kon bracelet ta order korte chan?'])
  })

  it('"amar order kothay?": the model looks their orders up at once; a reply without their status gets it', async () => {
    const g = fakeGemini([{ calls: [{ name: 'find_orders', args: {} }] }, { text: 'Ji, bolun kivabe help korte pari?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 5)]),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [shipped], needs: [] }) }), gemini: gem(g.f), now: () => now })
    expect(system(g.requests[0])).toContain('call find_orders at once')
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Ji, bolun kivabe help korte pari?\n\nOrder 1003: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF1' }])
    expect(r.route.intent).toBe('TRACKING')
    // A reply that gives it already is left as it is.
    const g2 = fakeGemini([{ calls: [{ name: 'find_orders', args: {} }] }, { text: 'Apnar order 1003 courier e ache, tracking: https://steadfast.com.bd/t/SF1' }])
    const r2 = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 5)]),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [shipped], needs: [] }) }), gemini: gem(g2.f), now: () => now })
    expect(r2.outgoing).toEqual([{ kind: 'text', text: 'Apnar order 1003 courier e ache, tracking: https://steadfast.com.bd/t/SF1' }])
  })

  it('the AI model down with nothing from the store to say: the try fails (the chat then waits for a person in Unreplied)', async () => {
    await expect(runTurn(context([msg('m1', 'IN', 'apnader return policy ki?', 5)]), { env: env(), gemini: down, now: () => now })).rejects.toThrow(/Gemini refused the key/)
  })

  it('"ring ache?" with the AI model down: the rings with their prices and photos still go', async () => {
    const r = await runTurn(context([msg('m1', 'IN', 'ring ache?', 5)]), { env: env(), gemini: down, now: () => now })
    expect(r.outgoing).toEqual([
      { kind: 'cards', cards: [{ product_id: 'p-ring', title: 'Moon Ring', subtitle: '• Silver: ৳1,250\n• Gold plated: ৳1,450', image_url: 'https://cdn.shopify.com/ring.jpg', url: null, feature: 'Sterling silver' }] },
      { kind: 'text', text: 'Eta order korte chan?' },
    ])
    // With another question the model must answer, and the model down: the rings still go.
    const both = await runTurn(context([msg('m1', 'IN', 'ring ache?', 6), msg('m2', 'IN', 'apnader shop kothay?', 5)]), { env: env(), gemini: down, now: () => now })
    expect(both.outgoing.map((o) => o.kind)).toEqual(['cards', 'text'])
    expect(both.state.steps.some((s) => s.tool === 'model' && /could not answer/.test(s.note ?? ''))).toBe(true)
  })

  it('"Ata" in reply to the shop\'s photo of a bracelet, or to its words: that product is the one the chat is about', async () => {
    const photo = msg('o1', 'OUT', '', 60, { attachments: [{ type: 'image', url: 'https://cdn.shopify.com/b2.png', product_id: 'p-b2', name: 'Four Leaf Clover Bracelet White' }] })
    const words = msg('o2', 'OUT', 'Four Leaf Clover Bracelet White\nDam ৳409', 59)
    const g = fakeGemini([{ text: 'Ji, Four Leaf Clover Bracelet White ta nite chan?' }])
    const r = await runTurn(context([photo, words, msg('m1', 'IN', 'Ata', 5, { reply_to: 'o1' })]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.state.memory.focus).toEqual({ product_id: 'p-b2', name: 'Four Leaf Clover Bracelet White' })
    expect(system(g.requests[0])).toContain('Product the conversation is about: Four Leaf Clover Bracelet White (product_id p-b2)')
    expect(JSON.stringify(g.requests[0].contents)).toContain('(replying to your message: the photo of Four Leaf Clover Bracelet White) Ata')
    // In reply to its words (Messenger's second message): found by the product's name.
    const r2 = await runTurn(context([msg('o3', 'OUT', 'Moon Ring\nDam ৳1,250 theke ৳1,450', 60), msg('m1', 'IN', 'eta', 5, { reply_to: 'o3' })]),
      { env: env(), gemini: gem(fakeGemini([{ text: 'ok' }]).f), now: () => now })
    expect(r2.state.memory.focus).toEqual({ product_id: 'p-ring', name: 'Moon Ring' })
    // In reply to the list of two: it still has to ask which one.
    const r3 = await runTurn(context([msg('o4', 'OUT', '• Moon Ring: ৳1,250\n• Star Ring: ৳990', 60), msg('m1', 'IN', 'ata', 5, { reply_to: 'o4' })]),
      { env: env(), gemini: gem(fakeGemini([{ text: 'Kon ta apu?' }]).f), now: () => now })
    expect(r3.state.memory.focus).toBeUndefined()
  })

  it('a photo nothing in the catalog matches with confidence (another shop\'s earphones): one question first, then the handoff message and Unreplied; never another product', async () => {
    const shot = msg('m1', 'IN', 'Ata ase', 5, { attachments: [{ type: 'image', url: 'https://cdn.fb/earphones.jpg', mime: 'image/jpeg' }] })
    const script = () => fakeGemini([
      { calls: [{ name: 'match_photo', args: { message: 'm1' } }] },
      { json: { description: 'Chrome earphones on a grey background', matches: [{ product: 1, confidence: 0.4, why: 'gold colour' }] } },
      // A model that ignores the advice and looks a product up anyway.
      { calls: [{ name: 'get_product', args: { product_id: 'p-ring' } }] },
      { text: 'Ji vaiya, Moon Ring stoke ache, dam ৳1,250.' },
    ])
    // The first photo nobody can place (the owner, 11 Dec 2026): one focused question, in the shop's words. The ring
    // it is a little like (40%) is not named, shown or priced, and no person is asked yet.
    const first = await runTurn(context([shot]), { env: env(), gemini: gem(script().f), now: () => now })
    expect(first.handoff).toBe(false)
    expect(first.outgoing).toEqual([{ kind: 'text', text: 'Chobi ta dekhe thik bujhte parchi na kon product ta. Product er nam ta, ba amader kon post e dekhechen, ektu bolben?' }])
    expect(first.state.memory.photo_asked).toBe('m1')
    expect(first.state.memory.focus).toBeUndefined()
    expect(first.state.unknownPhotoMessage).toBe('m1')
    expect(first.rounds).toBe(1)
    // Asked already in this chat and still not identified: the team takes it, with the shop's handoff message only.
    const asked = { memory: { photo_asked: 'm0' }, pending: null, language: null, verified_order_ids: [], answered_until: null }
    const r = await runTurn(context([shot], { state: asked }), { env: env(), gemini: gem(script().f), now: () => now })
    expect(r.handoff).toBe(true)
    expect(r.route.queue).toBe('UNREPLIED')
    expect(r.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])
    expect(r.state.handover).toMatch(/could not match .*earphones/)
    expect(r.state.memory.focus).toBeUndefined()
    // Nothing at all in the catalog like it: the same.
    const g2 = fakeGemini([{ calls: [{ name: 'match_photo', args: { message: 'm1' } }] }, { json: { description: 'earphones', matches: [] } }, { text: 'Dukkhito, eta amader kache nei.' }])
    const r2 = await runTurn(context([shot], { state: asked }), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(r2.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])
  })

  it('"bracelet nibo": every bracelet, each photo with its name, price and main feature, then which one', async () => {
    const bracelets = [
      { product_id: 'p-b1', name: 'Clover Bracelet Black', category: 'Bracelets', price_min: 409, price_max: 409, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b1.png', link: null },
      { product_id: 'p-b2', name: 'Clover Bracelet White', category: 'Bracelets', price_min: 409, price_max: 409, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b2.png', link: null },
    ]
    const product = async (id: string) => (id === 'p-b1' ? { ...ring, product_id: 'p-b1', name: 'Clover Bracelet Black', description: '<p>Gold plated stainless steel, tarnish free.</p>' } : null)
    const r = await runTurn(context([msg('m1', 'IN', 'bracelet nibo', 5)]), { env: env({ searchProducts: async () => bracelets, product }),
      gemini: gem(fakeGemini([{ calls: [{ name: 'send_product_photos', args: { query: 'bracelet' } }] }]).f), now: () => now })
    expect(r.outgoing[0]).toMatchObject({ kind: 'cards', cards: [{ product_id: 'p-b1', feature: 'Gold plated stainless steel · Tarnish free' }, { product_id: 'p-b2', feature: null }] })
    expect(r.outgoing.at(-1)).toEqual({ kind: 'text', text: 'Kon bracelet ta order korte chan?' })
  })

  it('"Moon Ring nibo" (a product chosen by its name): no list, the order goes on with the shop\'s question', async () => {
    const g = fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }] } }] }, { text: 'ok' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Moon Ring nibo', 5)]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Ji, apnar jonno confirm korchi:\n• Moon Ring (Silver) × 1\n\nOrder korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)' }])
  })
})

// The owner's live chat (8 Dec 2026): both failed tries came right after a Messenger voice note (an .mp4 file), with
// Gemini's "Request contains an invalid argument". The Gemini API's audio list has AAC, not MP4.
describe('AI assistant: voice notes Gemini can take', () => {
  const bytes = (head: number[] | string, size = 64) => {
    const b = new Uint8Array(size)
    const h = typeof head === 'string' ? [...head].map((c) => c.charCodeAt(0)) : head
    b.set(h)
    return b
  }
  const mp4 = () => { const b = bytes([0, 0, 0, 0x20]); b.set([...'ftypM4A '].map((c) => c.charCodeAt(0)), 4); return b }

  it('reads what the file is from its first bytes, whatever the file server calls it', () => {
    expect(sniffAudio(mp4())).toBe('audio/mp4')
    expect(sniffAudio(bytes('OggS'))).toBe('audio/ogg')
    expect(sniffAudio(bytes('ID3'))).toBe('audio/mp3')
    expect(sniffAudio(bytes([0xff, 0xfb, 0x90]))).toBe('audio/mp3')
    expect(sniffAudio(bytes([0xff, 0xf1, 0x50]))).toBe('audio/aac')
    const wav = bytes('RIFF'); wav.set([...'WAVE'].map((c) => c.charCodeAt(0)), 8)
    expect(sniffAudio(wav)).toBe('audio/wav')
    expect(sniffAudio(bytes('fLaC'))).toBe('audio/flac')
    expect(sniffAudio(bytes([0x1a, 0x45, 0xdf, 0xa3]))).toBe('audio/webm')
    expect(sniffAudio(bytes('hello world!'))).toBeNull()
  })

  it('a Messenger voice clip (MP4 bytes) is MP4 even when the file server says audio/mpeg or video/mp4', async () => {
    for (const label of ['audio/mpeg', 'video/mp4', 'application/octet-stream']) {
      const f = vi.fn(async () => new Response(mp4(), { status: 200, headers: { 'content-type': label } }))
      const m = await customerMedia(msg('v1', 'IN', null, 5, { attachments: [{ type: 'audio', url: 'https://cdn.fbsbx.com/v/voice.mp4' }] }), null, f as unknown as typeof fetch)
      expect(m?.mime).toBe('audio/mp4')
    }
  })

  it('an MP4 voice note goes as AAC first, then as a video, then as it is; other kinds go once as they are', async () => {
    expect(geminiAudioForms('audio/mp4')).toEqual(['audio/aac', 'video/mp4', 'audio/mp4'])
    expect(geminiAudioForms('audio/ogg')).toEqual(['audio/ogg'])
    // Gemini refuses the first form: the next one is heard.
    const tried: string[] = []
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const mime = JSON.parse(String(init.body)).contents[0].parts[0].inlineData.mimeType as string
      tried.push(mime)
      return mime === 'audio/aac'
        ? new Response(JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Request contains an invalid argument.' } }), { status: 400 })
        : new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Apu amar order ta kobe pabo?' }] }, finishReason: 'STOP' }] }), { status: 200 })
    })
    const t = await transcribe({ apiKey: 'k', model: 'gemini-3.5-flash-lite-voice', fetch: f as unknown as typeof fetch }, { mime: 'audio/mp4', data: 'AAAA' })
    expect(t.text).toBe('Apu amar order ta kobe pabo?')
    // The first refusal is first tried without thinking off (Gemini says only "invalid argument"), then the next form.
    expect(tried).toEqual(['audio/aac', 'audio/aac', 'video/mp4'])
    // Refused in every form: the error goes up (and the rest of the messages are still answered, see above).
    const no = vi.fn(async () => new Response(JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Request contains an invalid argument.' } }), { status: 400 }))
    await expect(transcribe({ apiKey: 'k', model: 'gemini-3.5-flash-lite-voice', fetch: no as unknown as typeof fetch }, { mime: 'audio/mp4', data: 'AAAA' })).rejects.toThrow(/invalid argument/)
    // The model is remembered as refusing thinking off: each form once.
    expect(no).toHaveBeenCalledTimes(3)
  })
})

// The owner's live Messenger chat with the Soñar page (9 and 10 Dec 2026), replayed: what went wrong there, and what
// the engine does now whatever the model writes.
describe('AI assistant: the owner\'s live chat on 9 and 10 Dec 2026', () => {
  const show = (args: Record<string, unknown>) => ({ calls: [{ name: 'send_product_photos', args }] })
  const toolAnswer = (request: unknown) => JSON.stringify((request as { contents: unknown[] }).contents.at(-1))
  const systemOf = (request: unknown) => String((request as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
  const shop = [
    { product_id: 'p-b1', name: 'Clover Bracelet Black', category: 'Bracelets', price_min: 409, price_max: 409, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b1.jpg' },
    { product_id: 'p-b2', name: 'Leaf Bracelet Gold', category: 'Bracelets', price_min: 690, price_max: 690, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b2.jpg' },
    { product_id: 'p-ring', name: 'Moon Ring', category: 'Rings', price_min: 1250, price_max: 1450, in_stock: true, variants: 2, image_url: ring.images[0] },
  ]
  const search = (queries: string[]) => async (q: string) => {
    queries.push(q)
    return q ? shop.filter((h) => h.name.toLowerCase().includes(q.toLowerCase().split(' ').at(-1)!)) : shop
  }

  it('"bracelet", then "show all": all the bracelets, never every product of the shop', async () => {
    const queries: string[] = []
    const g = fakeGemini([show({ all: true }), show({ query: 'bracelet' })])
    const r = await runTurn(context([msg('m1', 'IN', 'Bracelet ache?', 30), msg('m2', 'IN', 'Show all', 5)]),
      { env: env({ searchProducts: search(queries) }), gemini: gem(g.f), now: () => now })
    // The model is told to read the chat again, with the kind the customer named.
    expect(toolAnswer(g.requests[1])).toContain('In this chat the customer named: Bracelet')
    expect(toolAnswer(g.requests[1])).toContain('means all of THAT kind')
    // Nothing of the whole shop was looked up or sent: the bracelets only.
    expect(queries).not.toContain('')
    const cards = r.outgoing.flatMap((o) => (o.kind === 'cards' ? o.cards.map((c) => c.title) : []))
    expect(cards).toEqual(['Clover Bracelet Black', 'Leaf Bracelet Gold'])
    expect(r.state.steps.find((s) => s.tool === 'send_product_photos')?.note).toMatch(/Asked to check/)
  })

  it('every product only when the customer\'s own words ask for it (the model says it is sure)', async () => {
    const queries: string[] = []
    const g = fakeGemini([show({ all: true }), show({ all: true, sure: true })])
    const r = await runTurn(context([msg('m1', 'IN', 'apnader sob product er pic den', 5)]), { env: env({ searchProducts: search(queries) }), gemini: gem(g.f), now: () => now })
    expect(queries).toEqual([''])
    expect(r.outgoing.flatMap((o) => (o.kind === 'cards' ? o.cards.map((c) => c.title) : []))).toHaveLength(3)
  })

  it('"want to order this" on the shop\'s photo (its record names no product): the product named right after it', async () => {
    // A product goes as its photo, then its name and price. This photo's record does not say which product it shows.
    const photo = msg('s1', 'OUT', null, 60, { attachments: [{ type: 'image', url: 'https://cdn.fb/p.jpg', mime: 'image/jpeg' }] })
    const words = msg('s2', 'OUT', 'Moon Ring\nPrice ৳1,250', 58)
    const g = fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }] } }] }])
    const r = await runTurn(context([photo, words, msg('m1', 'IN', 'want to order this', 5, { reply_to: 's1' })]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.state.steps.find((s) => s.tool === 'reply_to')?.note).toBe('The customer replied to the message about Moon Ring')
    expect(systemOf(g.requests[0])).toContain('is a reply to your message about Moon Ring (product_id p-ring)')
    // English in, English out, and straight to the order: what is confirmed, then the details (no "do you want it?").
    expect(r.lang).toBe('EN')
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Sure, confirming this for you:\n• Moon Ring (Silver) × 1\n\nTo place your order, we need:\n1. Your name\n2. Mobile number\n3. Delivery address (with area and district)' }])
    expect(r.rounds).toBe(1)
    expect(r.handoff).toBe(false)
  })

  it('"ata order krbo" as a reply to their own message, which replied to the shop\'s photo: that product', async () => {
    const photo = msg('s1', 'OUT', null, 60, { attachments: [{ type: 'image', url: 'https://cdn.fb/p.jpg', mime: 'image/jpeg', product_id: 'p-ring', name: 'Moon Ring' }] })
    const first = msg('m1', 'IN', 'eta', 40, { reply_to: 's1' })
    const answered = msg('s3', 'OUT', 'Ji, eta Moon Ring.', 30)
    const g = fakeGemini([{ text: 'ok' }])
    const r = await runTurn(context([photo, first, answered, msg('m2', 'IN', 'ata order krbo', 5, { reply_to: 'm1' })],
      { state: { memory: {}, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: answered.created_at } }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.state.memory.focus).toMatchObject({ product_id: 'p-ring' })
    expect(systemOf(g.requests[0])).toContain('is a reply to your message about Moon Ring')
  })

  it('"Yes" when no summary reached the customer: the order is prepared again, no product photos', async () => {
    const g = fakeGemini([
      { calls: [{ name: 'place_order', args: { confirmation: 'Yes' } }] },
      { calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], customer_name: 'Tazul Islam', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' } }] },
    ])
    const e = env()
    const r = await runTurn(context([msg('m1', 'IN', 'Moon Ring silver nibo. Tazul Islam, 01711000701, House 9, Road 2, Mirpur 10, Dhaka', 60), msg('m2', 'IN', 'Yes', 5)],
      { state: { memory: { focus: { product_id: 'p-ring', name: 'Moon Ring' } }, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(30) } }), { env: e, gemini: gem(g.f), now: () => now })
    expect(e.placed).toHaveLength(0)
    expect(r.outgoing.some((o) => o.kind === 'cards')).toBe(false)
    expect(r.text).toContain('Total: ৳1,310 (cash on delivery)')
    expect(r.state.pending).toMatchObject({ kind: 'NEW_ORDER', total: 1310 })
    expect(systemOf(g.requests[0])).toContain('A yes is never a reason to show products or photos')
  })

  it('a quantity change the customer confirms: applied, and the customer hears it at once', async () => {
    const pending: Pending = { id: 'chg-1', kind: 'CHANGE_ORDER', order_id: 'o1', order_number: 'W10501', items: [{ variant_id: 'v-silver', quantity: 2 }], changes: {}, total: 2560,
      summary: 'Order W10501, change er por …', created_at: at(60), presented_at: at(50),
      totals: { lines: [{ name: 'Moon Ring', variant: 'Silver', quantity: 2, unit_price: 1250, line_total: 2500 }], subtotal: 2500, delivery_charge: 60, discount: 0, total: 2560, delivery_zone: 'Inside Dhaka' } }
    const applied: Pending[] = []
    // The model applies it and writes nothing (live, its words waited for another round that never came).
    const g = fakeGemini([{ calls: [{ name: 'apply_order_change', args: { confirmation: 'Hae' } }] }])
    const r = await runTurn(context([msg('m1', 'IN', '2 ta nibo', 70), msg('s1', 'OUT', pending.summary, 50), msg('m2', 'IN', 'Hae', 5)],
      { state: { memory: {}, pending, language: 'BANGLISH', verified_order_ids: ['o1'], answered_until: at(50) } }),
      { env: env({ applyChange: async (p) => { applied.push(p); return order({ total: p.total }) } }), gemini: gem(g.f), now: () => now })
    expect(applied).toHaveLength(1)
    expect(r.rounds).toBe(1)
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Ji, order W10501 update hoye geche ✅\n• Moon Ring (Silver) × 2: ৳2,500\nProduct er dam: ৳2,500\nDelivery charge (Inside Dhaka): ৳60\nTotal: ৳2,560 (cash on delivery)' }])
    expect(r.state.pending).toBeNull()
    expect(r.handoff).toBe(false)
  })

  it('"Cancel koren": the chat\'s own pending order is cancelled and the customer is told; no hand-over', async () => {
    const cancelled: string[] = []
    const g = fakeGemini([{ calls: [{ name: 'cancel_order', args: { words: 'Cancel koren' } }] }])
    const r = await runTurn(context([msg('m1', 'IN', 'Cancel koren', 5)], { state: { memory: { last_order: { id: 'o1', number: 'W10501', total: 1310 } }, pending: null, language: 'BANGLISH', verified_order_ids: ['o1'], answered_until: at(30) } }),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [order()], needs: [] }), cancelOrder: async (id) => { cancelled.push(id); return order({ lock: 'CANCELLED', stage: 'CANCELLED' }) } }), gemini: gem(g.f), now: () => now })
    expect(cancelled).toEqual(['o1'])
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Order W10501 cancel kore deya hoyeche ✅ Kichu pathano hobe na, kono taka o lagbe na. Abar order korte chaile janaben.' }])
    expect(r.handoff).toBe(false)
    expect(r.rounds).toBe(1)
  })

  it('a cancel is never the model\'s idea, a printed order is not cancelled, and one found by a number alone needs proof', async () => {
    const cancelled: string[] = []
    const cancelOrder = async (id: string) => { cancelled.push(id); return order() }
    // The customer did not ask to cancel.
    const g1 = fakeGemini([{ calls: [{ name: 'cancel_order', args: { words: 'cancel koren' } }] }, { text: 'Ji, bolun.' }])
    const r1 = await runTurn(context([msg('m1', 'IN', 'order ta kobe pabo?', 5)]), { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [order()], needs: [] }), cancelOrder }), gemini: gem(g1.f), now: () => now })
    expect(r1.state.steps.find((s) => s.tool === 'cancel_order')?.result).toMatch(/exact words that ask to cancel/)
    // Its label is printed: the reason goes to the customer and the team takes the request.
    const g2 = fakeGemini([{ calls: [{ name: 'cancel_order', args: { words: 'cancel koren' } }] }, { text: 'Order W10501: parcel label print hoye geche, tai ekhon ar change kora jabe na.' }])
    const r2 = await runTurn(context([msg('m1', 'IN', 'order ta cancel koren', 5)]), { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [order({ lock: 'PRINTED' })], needs: [] }), cancelOrder }), gemini: gem(g2.f), now: () => now })
    expect(r2.handoff).toBe(true)
    expect(r2.text).toContain('W10501')
    // Found by a mobile number only (for its status): never cancelled without the order number and the mobile on it.
    const g3 = fakeGemini([{ calls: [{ name: 'cancel_order', args: { words: 'cancel koren' } }] }, { text: 'Order number ar mobile number ta din.' }])
    await runTurn(context([msg('m1', 'IN', 'cancel koren', 5)]), { env: env({ findOrders: async () => ({ verified_by: 'PHONE', orders: [order({ status_only: true })], needs: [] }), cancelOrder }), gemini: gem(g3.f), now: () => now })
    expect(toolAnswer(g3.requests[1])).toContain('ask for the order number and the mobile number')
    expect(cancelled).toEqual([])
  })

  it('"lagbe na" to a summary still waiting: nothing was ordered, said plainly; no order is touched', async () => {
    const pending: Pending = { id: 'p-1', kind: 'NEW_ORDER', items: [{ variant_id: 'v-silver', quantity: 1 }], customer: { name: 'Nadia', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' }, total: 1310,
      summary: 'Order summary …', created_at: at(60), presented_at: at(50) }
    const g = fakeGemini([{ calls: [{ name: 'cancel_order', args: { words: 'lagbe na' } }] }])
    const e = env({ cancelOrder: async () => { throw new Error('must not be called') } })
    const r = await runTurn(context([msg('s1', 'OUT', pending.summary, 50), msg('m1', 'IN', 'thak lagbe na', 5)], { state: { memory: {}, pending, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }), { env: e, gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Thik ache, kono order kora hoyni. Order korte chaile janaben.' }])
    expect(r.state.pending).toBeNull()
    expect(e.placed).toHaveLength(0)
  })

  it('a photo of something the shop does not sell: "not our product", no hand-over; a photo it cannot place: the team', async () => {
    const photo = msg('m1', 'IN', 'eta ache?', 5, { attachments: [{ type: 'image', url: 'https://cdn.fb/x.jpg', mime: 'image/jpeg' }] })
    const g = fakeGemini([
      { calls: [{ name: 'match_photo', args: { message: 'm1' } }] },
      { json: { description: 'white wireless earphones in a case', matches: [], sold_here: false } },
    ])
    const r = await runTurn(context([photo], { product_map: [{ name: 'Rings', words: ['ring'], product_ids: ['p-ring'] }] }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.handoff).toBe(false)
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Sorry, eta amader product na. Amra ei dhoroner product sell kori na. Amader ache: Rings. Kon ta dekhte chan janaben.' }])
    expect(r.rounds).toBe(1)
    // The kind is sold here, but which product it is cannot be told, and the customer was already asked once: only the
    // shop's handoff message, and the team answers.
    const g2 = fakeGemini([
      { calls: [{ name: 'match_photo', args: { message: 'm1' } }] },
      { json: { description: 'a thin gold ring', matches: [{ product: 1, confidence: 0.4, why: 'similar band' }], sold_here: true } },
    ])
    const asked = { memory: { photo_asked: 'm0' }, pending: null, language: null, verified_order_ids: [], answered_until: null }
    const r2 = await runTurn(context([photo], { state: asked }), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(r2.handoff).toBe(true)
    expect(r2.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])
    // The model saying nothing about whether the shop sells it is never read as "not ours".
    const g3 = fakeGemini([{ calls: [{ name: 'match_photo', args: { message: 'm1' } }] }, { json: { description: 'a phone case', matches: [] } }])
    const r3 = await runTurn(context([photo], { state: asked }), { env: env(), gemini: gem(g3.f), now: () => now })
    expect(r3.handoff).toBe(true)
  })

  it('English in, English out: a reply the model wrote in Bangla script is written again in English', async () => {
    const g = fakeGemini([{ text: 'জি, আমাদের ডেলিভারি চার্জ ঢাকার ভিতরে ৬০ টাকা।' }, { text: 'Yes, our delivery charge is ৳60 inside Dhaka.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'How much is the delivery charge?', 5)]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.lang).toBe('EN')
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Yes, our delivery charge is ৳60 inside Dhaka.' }])
    expect(r.state.steps.find((s) => s.tool === 'language')?.note).toMatch(/written again in English/)
    // A reply already in the right language is not sent to the model again.
    const g2 = fakeGemini([{ text: 'Delivery is ৳60 inside Dhaka.' }])
    await runTurn(context([msg('m1', 'IN', 'How much is the delivery charge?', 5)]), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(g2.requests).toHaveLength(1)
  })

  it('"Banglish + English": the customer\'s language, never Bangla script', () => {
    expect(replyLanguage('BANGLISH_EN', null, ['দাম কত?'])).toBe('BANGLISH')
    expect(replyLanguage('BANGLISH_EN', null, ['How much is this?'])).toBe('EN')
    expect(replyLanguage('BANGLISH_EN', null, ['dam koto vai?'])).toBe('BANGLISH')
    expect(replyLanguage('BANGLISH_EN', 'BN', ['ok'])).toBe('BANGLISH')
    expect(replyLanguage('AUTO', null, ['দাম কত?'])).toBe('BN')
    expect(wrongScript('জি, আছে। দাম ৳৬৯০', 'EN')).toBe(true)
    expect(wrongScript('Ji, ache. Dam ৳690', 'BANGLISH')).toBe(false)
    // A Bangla product name inside an English sentence is fine.
    expect(wrongScript('Yes, the রূপা Ring is in stock and costs ৳690 with free delivery today', 'EN')).toBe(false)
    expect(wrongScript('Yes, we have it in stock right now.', 'BN')).toBe(true)
  })

  it('a price question is answered, never handed over; each shop\'s assistant is told only its own shop', async () => {
    const delivery = (charge: number) => [{ name: 'Inside Dhaka', charge, districts: ['Dhaka'], days: '1-2' }]
    const sonar = context([msg('m1', 'IN', 'eta price koto?', 5)], { shop: { name: 'Sonar' }, delivery: delivery(80), settings: { ...context([]).settings, shop_notes: 'Sonar sells jewellery only.' } } as Partial<AiContext>)
    const other = context([msg('m1', 'IN', 'eta price koto?', 5)], { shop: { name: 'Gadget Hub' }, delivery: delivery(120), settings: { ...context([]).settings, shop_notes: 'Gadget Hub sells earphones.' } } as Partial<AiContext>)
    const g1 = fakeGemini([{ text: 'Dam ৳1,250.' }])
    const g2 = fakeGemini([{ text: 'Dam ৳990.' }])
    await runTurn(sonar, { env: env(), gemini: gem(g1.f), now: () => now })
    await runTurn(other, { env: env(), gemini: gem(g2.f), now: () => now })
    const one = systemOf(g1.requests[0])
    const two = systemOf(g2.requests[0])
    expect(one).toContain('Never hand over a question the tools answer: a product\'s price')
    // What one shop's assistant is told has nothing of the other shop in it.
    expect(one).toContain('"Sonar"')
    expect(one).toContain('Sonar sells jewellery only.')
    expect(one).not.toContain('Gadget Hub')
    expect(two).toContain('Gadget Hub sells earphones.')
    expect(two).not.toContain('Sonar')
  })
})

// The hand-over timer (11 Dec 2026): the team has not answered in the store's time, so the assistant answers again.
describe('AI assistant: back from the team after the store\'s hand-over time', () => {
  const systemOf = (request: unknown) => String((request as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
  const waiting = (memory: Record<string, unknown>) => context(
    [msg('m1', 'IN', 'apnader warranty policy ki?', 43_200), msg('s1', 'OUT', DEFAULT_HANDOFF, 43_190, { auto_kind: 'AI_HANDOFF' })],
    { state: { memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(43_201) } })

  it('it answers the waiting message, told to apologise for the wait; said once', async () => {
    const g = fakeGemini([{ text: 'Deri hoyar jonno dukkhito. Amader sob product e 6 mash warranty ache.' }])
    const r = await runTurn(waiting({ resumed: at(5) }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(systemOf(g.requests[0])).toContain('THE TEAM HAS NOT ANSWERED YET')
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Deri hoyar jonno dukkhito. Amader sob product e 6 mash warranty ache.' }])
    expect(r.handoff).toBe(false)
    expect(r.route.queue).toBeNull()
    // The mark is gone from what is remembered: the next answer is an ordinary one.
    expect(r.state.memory.resumed).toBeUndefined()
    expect(r.state.steps.find((s) => s.tool === 'resumed')?.note).toMatch(/answers again/)
    // An ordinary answer is not told any of this.
    const g2 = fakeGemini([{ text: 'Ji.' }])
    await runTurn(waiting({}), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(systemOf(g2.requests[0])).not.toContain('THE TEAM HAS NOT ANSWERED YET')
  })

  it('still no answer: no second handoff message; the customer hears the team is still checking and the chat stays in Unreplied', async () => {
    const g = fakeGemini([{ calls: [{ name: 'hand_over', args: { reason: 'warranty policy is not in the shop\'s answers' } }] }])
    const r = await runTurn(waiting({ resumed: at(5) }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Deri hoyar jonno dukkhito. Amader team bishoy ta dekhche, ekhanei janabe. Er moddhe ar kichu jante chaile bolun.' }])
    expect(r.handoff).toBe(false)
    expect(r.state.handover).toBeNull()
    expect(r.route.queue).toBe('UNREPLIED')
  })
})

// The owner, 12 Dec 2026: while Meta holds the Page the assistant waits and tries again by itself (SQL 26); the
// answer after the hold begins with a short sorry for the wait.
describe('AI assistant: answering after Meta held the Page', () => {
  const systemOf = (request: unknown) => String((request as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
  const waiting = (memory: Record<string, unknown>) => context([msg('m1', 'IN', 'delivery charge koto?', 1_500)],
    { state: { memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: null } })

  it('told to say sorry for the late reply (never why); the mark is said once', async () => {
    const g = fakeGemini([{ text: 'Deri hoyar jonno dukkhito. Dhakar vitore ৳60.' }])
    const r = await runTurn(waiting({ held: at(1_400) }), { env: env(), gemini: gem(g.f), now: () => now })
    const system = systemOf(g.requests[0])
    expect(system).toContain('A LATE REPLY')
    expect(system).toContain('Do not explain why and do not mention Meta')
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Deri hoyar jonno dukkhito. Dhakar vitore ৳60.' }])
    expect(r.handoff).toBe(false)
    expect(r.state.memory.held).toBeUndefined()
    expect(r.state.steps.find((s) => s.tool === 'hold')?.note).toMatch(/tried again by itself/)
    const g2 = fakeGemini([{ text: 'Ji.' }])
    await runTurn(waiting({}), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(systemOf(g2.requests[0])).not.toContain('A LATE REPLY')
  })
})

// The owner's list of 11 Dec 2026 (11 points): each scenario with the reply expected and the order or inbox state after it.
describe('AI assistant: the owner\'s list of 11 Dec 2026', () => {
  const systemOf = (request: unknown) => String((request as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
  const refusing = vi.fn(async () => new Response(JSON.stringify({ error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } }), { status: 503 }))
  const down = { apiKey: 'k', model: 'gemini-3.5-flash-lite', fetch: refusing as unknown as typeof fetch }
  const summary = 'Order summary:\n• Moon Ring (Silver) × 1: ৳1,250\nTotal: ৳1,310'
  const waiting = (): Pending => ({ id: 'sum-1', kind: 'NEW_ORDER', items: [{ variant_id: 'v-silver', quantity: 1 }], customer: { name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka', district: 'Dhaka' },
    total: 1310, summary, created_at: at(60), presented_at: at(50),
    totals: { lines: [{ name: 'Moon Ring', variant: 'Silver', quantity: 1, unit_price: 1250, line_total: 1250 }], subtotal: 1250, delivery_charge: 60, discount: 0, total: 1310, delivery_zone: 'Inside Dhaka' }, days: '1-2' })
  const withSummary = (yes: string, memory = {}) => context([msg('s1', 'OUT', summary, 50), msg('m1', 'IN', yes, 5)],
    { state: { memory, pending: waiting(), language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } })

  it('2. a reply to the third photo with "এটার দাম কত?": the third product, with its own selling price', async () => {
    const photo = (id: string, product: string, name: string, ago: number) => msg(id, 'OUT', '', ago, { attachments: [{ type: 'image', url: `https://cdn.shopify.com/${product}.png`, product_id: product, name }] })
    const third = { ...ring, product_id: 'p-c', name: 'Leaf Bracelet', variants: [{ variant_id: 'v-c', title: 'Default', price: 409, in_stock: true, available: 4 }] }
    const g = fakeGemini([{ calls: [{ name: 'get_product', args: { product_id: 'p-c' } }] }, { text: 'Leaf Bracelet এর দাম ৳৪০৯।' }])
    const r = await runTurn(context([photo('o1', 'p-a', 'Moon Ring', 62), photo('o2', 'p-b', 'Star Ring', 61), photo('o3', 'p-c', 'Leaf Bracelet', 60), msg('m1', 'IN', 'এটার দাম কত?', 5, { reply_to: 'o3' })]),
      { env: env({ product: async (id) => (id === 'p-c' ? third : ring) }), gemini: gem(g.f), now: () => now })
    expect(r.state.memory.focus).toEqual({ product_id: 'p-c', name: 'Leaf Bracelet' })
    expect(systemOf(g.requests[0])).toContain('The customer\'s latest message is a reply to your message about Leaf Bracelet (product_id p-c)')
    expect(JSON.stringify(g.requests[0].contents)).toContain('(replying to your message: the photo of Leaf Bracelet) এটার দাম কত?')
    expect(r.lang).toBe('BN')
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Leaf Bracelet এর দাম ৳৪০৯।' }])
  })

  it('3. a photo that could be the shop\'s but is unclear: one question naming the closest product; never its photo or price', async () => {
    const photo = msg('m1', 'IN', 'eta ache?', 5, { attachments: [{ type: 'image', url: 'https://cdn.fb/x.jpg', mime: 'image/jpeg' }] })
    const g = fakeGemini([
      { calls: [{ name: 'match_photo', args: { message: 'm1' } }] },
      { json: { description: 'a thin silver ring', matches: [{ product: 1, confidence: 0.5, why: 'similar band' }], sold_here: true } },
      { text: 'Ji, Moon Ring ache, dam ৳1,250.' },
    ])
    const r = await runTurn(context([photo]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Chobi ta dekhe thik bujhte parchi na kon product ta. Apni ki Moon Ring er kotha bolchen?' }])
    expect(r.handoff).toBe(false)
    expect(r.route.queue).not.toBe('UNREPLIED')
    // The next answer knows the question was asked: an answer that names the product carries on, anything else goes to the team.
    const g2 = fakeGemini([{ text: 'Ji, Moon Ring. Silver ৳1,250.' }])
    await runTurn(context([photo, msg('s1', 'OUT', 'Apni ki Moon Ring er kotha bolchen?', 4), msg('m2', 'IN', 'ji oita', 2)],
      { state: { memory: r.state.memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(4) } }), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(systemOf(g2.requests[0])).toContain('You asked the customer which product their photo shows')
  })

  it('4. a short "yes", "ji" or "জি" keeps the language the chat is in', async () => {
    expect(replyLanguage('AUTO', 'EN', ['How much is the delivery charge?', 'ji'])).toBe('EN')
    expect(replyLanguage('AUTO', 'EN', ['How much is the delivery charge?', 'জি'])).toBe('EN')
    expect(replyLanguage('AUTO', 'BANGLISH', ['dam koto?', 'yes'])).toBe('BANGLISH')
    expect(replyLanguage('AUTO', 'BN', ['দাম কত?', 'ok thanks'])).toBe('BN')
    expect(replyLanguage('AUTO', 'EN', ['ji'])).toBe('EN')
    // A real sentence still changes it, and Banglish + English never answers in Bangla script.
    expect(replyLanguage('AUTO', 'EN', ['How much?', 'ami nibo, dam koto?'])).toBe('BANGLISH')
    expect(replyLanguage('BANGLISH_EN', 'EN', ['How much is it?', 'জি'])).toBe('EN')
    expect(replyLanguage('BANGLISH_EN', null, ['দাম কত?'])).toBe('BANGLISH')
    const g = fakeGemini([{ text: 'Great, anything else?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'How much is the delivery charge?', 60), msg('s1', 'OUT', 'It is ৳60 inside Dhaka.', 50), msg('m2', 'IN', 'ji', 5)],
      { state: { memory: {}, pending: null, language: 'EN', verified_order_ids: [], answered_until: at(50) } }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.lang).toBe('EN')
  })

  it('5. "Two Stone Ring" is the product\'s name, not two of them; their own "2 ta" is', async () => {
    const two = { quote: async (items: Array<{ variant_id: string; quantity: number }>) => {
      const lines = items.map((i) => ({ variant_id: i.variant_id, product_id: 'p-two', name: 'Two Stone Ring', variant: null, quantity: i.quantity, unit_price: 800, line_total: 800 * i.quantity }))
      return { lines, subtotal: lines[0].line_total, discount: 0, delivery_charge: 60, total: lines[0].line_total + 60, delivery_zone: 'Inside Dhaka', stock_errors: [] }
    } }
    const call = () => fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-two', quantity: 2 }] } }] }])
    const r = await runTurn(context([msg('m1', 'IN', 'Two Stone Ring nibo', 5)]), { env: env(two), gemini: gem(call().f), now: () => now })
    expect(r.outgoing[0]).toMatchObject({ kind: 'text' })
    expect(r.text).toContain('• Two Stone Ring × 1')
    expect(r.state.steps.find((s) => s.tool === 'prepare_order')?.result).toContain('quantity 1 is used')
    // "two stone ring 2 ta", "duita two stone ring": two of them.
    for (const words of ['Two Stone Ring 2 ta nibo', 'duita two stone ring den', 'Two Stone Ring দুইটা']) {
      const r2 = await runTurn(context([msg('m1', 'IN', words, 5)]), { env: env(two), gemini: gem(call().f), now: () => now })
      expect(r2.text, words).toContain('Two Stone Ring × 2')
    }
    expect(quantityWritten(['Two-Stone Ring ta nibo'], 2, ['Two Stone Ring'])).toBe(false)
    expect(quantityWritten(['2 stone ring'], 2, ['Two Stone Ring'])).toBe(false)
    expect(quantityWritten(['House 2, Road 5'], 2, ['Two Stone Ring'])).toBe(true)
  })

  it('5. "yes", "confirm", "জি", "হ্যাঁ" to the summary: the order is placed once and its number returned, whatever the model does', async () => {
    for (const yes of ['yes', 'Yes confirm', 'জি', 'হ্যাঁ', 'ji', 'ok', 'thik ache']) {
      const e = env()
      // Live (9 Dec 2026) a "Yes" got ring photos: the model shows products instead of placing the order.
      const g = fakeGemini([{ calls: [{ name: 'send_product_photos', args: { query: 'ring' } }] }])
      const r = await runTurn(withSummary(yes), { env: e, gemini: gem(g.f), now: () => now })
      expect(e.placed, yes).toHaveLength(1)
      expect(e.placed[0].id).toBe('sum-1')
      expect(r.outgoing, yes).toHaveLength(1)
      expect(r.text, yes).toContain('W10501')
      expect(r.state.pending).toBeNull()
      expect(r.state.steps.find((s) => s.tool === 'place_order')?.args).toMatchObject({ by: 'the confirmation check' })
    }
    // A model that places it itself is not helped twice.
    const e = env()
    const g = fakeGemini([{ calls: [{ name: 'place_order', args: { confirmation: 'ji' } }] }])
    await runTurn(withSummary('ji'), { env: e, gemini: gem(g.f), now: () => now })
    expect(e.placed).toHaveLength(1)
    // Every AI model down: their yes still places the order.
    const e2 = env()
    const r2 = await runTurn(withSummary('জি'), { env: e2, gemini: down, now: () => now })
    expect(e2.placed).toHaveLength(1)
    expect(r2.text).toContain('W10501')
  })

  it('5. a yes with something else in it, or after a later question of the shop\'s, is left to the model', async () => {
    const e = env()
    const g = fakeGemini([{ text: 'Gold plated ta ৳1,450. Seta diye summary dibo?' }])
    const r = await runTurn(withSummary('yes but gold ta den'), { env: e, gemini: gem(g.f), now: () => now })
    expect(e.placed).toHaveLength(0)
    expect(r.text).toContain('Gold plated')
    // The shop asked something else after the summary: "ji" answers that, so the model decides.
    const e2 = env()
    const g2 = fakeGemini([{ text: 'Thik ache, gift wrap kore dibo.' }])
    await runTurn(context([msg('s1', 'OUT', summary, 50), msg('s2', 'OUT', 'Gift wrap lagbe?', 20), msg('m1', 'IN', 'ji', 5)],
      { state: { memory: {}, pending: waiting(), language: 'BANGLISH', verified_order_ids: [], answered_until: at(20) } }), { env: e2, gemini: gem(g2.f), now: () => now })
    expect(e2.placed).toHaveLength(0)
    // A summary that never reached the customer (Meta refused it) is not confirmed by a "yes".
    const e3 = env()
    const g3 = fakeGemini([{ text: 'Summary ta abar pathacchi.' }])
    await runTurn(context([msg('m1', 'IN', 'yes', 5)], { state: { memory: {}, pending: { ...waiting(), presented_at: null }, language: 'BANGLISH', verified_order_ids: [], answered_until: at(20) } }),
      { env: e3, gemini: gem(g3.f), now: () => now })
    expect(e3.placed).toHaveLength(0)
  })

  it('5. the product link asked after the order: the link, and no new checkout', async () => {
    const memory = { focus: { product_id: 'p-ring', name: 'Moon Ring' }, last_order: { id: 'o-1', number: 'W10501', total: 1310, key: 'v-silverx1', at: at(120) } }
    const state = { memory, pending: null, language: 'BANGLISH' as const, verified_order_ids: ['o-1'], answered_until: at(100) }
    const e = env({ product: async () => ({ ...ring, link: 'https://shop.example/product/moon-ring' }) })
    // A model that starts the same order again is told it was placed just now, and then answers the question.
    const g = fakeGemini([
      { calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], customer_name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' } }] },
      { calls: [{ name: 'get_product', args: { product_id: 'p-ring' } }] },
      { text: 'Ei je link: https://shop.example/product/moon-ring' },
    ])
    const r = await runTurn(context([msg('s1', 'OUT', 'Apnar order successfully place hoyeche ✅ Order number: W10501', 100), msg('m1', 'IN', 'product er link ta den', 5)], { state }), { env: e, gemini: gem(g.f), now: () => now })
    expect(r.state.steps.find((s) => s.tool === 'prepare_order')?.result).toContain('already_ordered')
    expect(r.state.pending).toBeNull()
    expect(e.placed).toHaveLength(0)
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Ei je link: https://shop.example/product/moon-ring' }])
    expect(systemOf(g.requests[0])).toContain('a new order is started only when the customer asks to order again')
    // The customer asks for another one: the model says so (again), and the summary is made.
    const g2 = fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], customer_name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka', again: true } }] }])
    const r2 = await runTurn(context([msg('m0', 'IN', 'Nadia Hossain', 300), msg('m1', 'IN', 'arekta order korbo same ta', 5)], { state }), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(r2.state.pending).toMatchObject({ kind: 'NEW_ORDER', total: 1310 })
    // Half an hour later the same products are an ordinary new order.
    const later = { ...state, memory: { ...memory, last_order: { ...memory.last_order, at: at(3600) } } }
    const g3 = fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], customer_name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' } }] }])
    const r3 = await runTurn(context([msg('m0', 'IN', 'Nadia Hossain', 300), msg('m1', 'IN', 'Moon Ring silver ta abar nibo', 5)], { state: later }), { env: env(), gemini: gem(g3.f), now: () => now })
    expect(r3.state.pending).toMatchObject({ kind: 'NEW_ORDER' })
  })

  // The owner's live chat, 12 Dec 2026: W10555 was cancelled, the customer wanted the bracelet again with the same
  // number and address ("Yes", "Same", "E thakbe"), and got "1. Apnar nam 2. Mobile number 3. Delivery address" again
  // and again: the cancelled order still blocked the same products, and the details they kept were not used.
  it('a cancelled order does not block ordering the same again, and "same" uses the details given before', async () => {
    const memory = { last_order: { id: 'o1', number: 'W10501', total: 1310, key: 'v-silverx1', at: at(120) },
      customer: { name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' } }
    const state = { memory, pending: null, language: 'BANGLISH' as const, verified_order_ids: ['o1'], answered_until: at(100) }
    // Cancelled in the chat: the order is no longer "just placed".
    const g1 = fakeGemini([{ calls: [{ name: 'cancel_order', args: { words: 'Cancel koren' } }] }])
    const r1 = await runTurn(context([msg('m1', 'IN', 'Cancel koren', 50)], { state }),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [order()], needs: [] }), cancelOrder: async () => order({ lock: 'CANCELLED', stage: 'CANCELLED' }) }), gemini: gem(g1.f), now: () => now })
    expect(r1.state.memory.last_order?.key).toBeUndefined()
    // "Same": the model leaves the number and address out; they come from the earlier order, the summary shows them.
    const after = { ...state, memory: r1.state.memory, answered_until: at(40) }
    const g2 = fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }] } }] }])
    const r2 = await runTurn(context([msg('m2', 'IN', 'Moon Ring silver ta abar nibo', 30), msg('s1', 'OUT', 'Ager number ar address e thakbe?', 20), msg('m3', 'IN', 'Same', 5)], { state: after }),
      { env: env(), gemini: gem(g2.f), now: () => now })
    expect(r2.state.steps.find((x) => x.tool === 'prepare_order')?.result).not.toContain('already_ordered')
    expect(r2.state.pending).toMatchObject({ kind: 'NEW_ORDER', customer: { name: 'Nadia Hossain', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' } })
    expect(r2.text).not.toContain('Apnar nam')
    expect(systemOf(g2.requests[0])).toContain('Never ask again for details they said to keep')
    // A new name they type wins over the saved one; a new address too.
    const g3 = fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], customer_name: 'Yeasin', address: 'House 150, Kazipara, Mirpur, Dhaka' } }] }])
    const r3 = await runTurn(context([msg('m4', 'IN', 'Yeasin', 10), msg('m5', 'IN', 'House 150, Kazipara, Mirpur, Dhaka', 5)], { state: after }), { env: env(), gemini: gem(g3.f), now: () => now })
    expect(r3.state.pending).toMatchObject({ customer: { name: 'Yeasin', phone: '01711000701', address: 'House 150, Kazipara, Mirpur, Dhaka' } })
  })

  it('6. a quantity change, once saved: the item and "from 1 to 2", in the customer\'s language; nothing said when the save fails', async () => {
    const change = (): Pending => ({ id: 'chg-1', kind: 'CHANGE_ORDER', order_id: 'o1', order_number: 'W10501', items: [{ variant_id: 'v-silver', quantity: 2 }], changes: {}, total: 2560,
      summary: 'Order W10501, change er por …', created_at: at(60), presented_at: at(50), before: [{ name: 'Moon Ring', variant: 'Silver', quantity: 1 }],
      totals: { lines: [{ name: 'Moon Ring', variant: 'Silver', quantity: 2, unit_price: 1250, line_total: 2500 }], subtotal: 2500, delivery_charge: 60, discount: 0, total: 2560, delivery_zone: 'Inside Dhaka' } })
    const turn = (lang: 'BANGLISH' | 'BN' | 'EN', yes: string, e = env()) => runTurn(context([msg('s1', 'OUT', 'Order W10501, change er por …', 50), msg('m2', 'IN', yes, 5)],
      { state: { memory: {}, pending: change(), language: lang, verified_order_ids: ['o1'], answered_until: at(50) } }),
    { env: e, gemini: gem(fakeGemini([{ text: 'ok' }]).f), now: () => now })
    // The model only says "ok": the engine applies the change at their yes and says what changed.
    expect((await turn('BANGLISH', 'ji')).text).toContain('Ji, order W10501 update hoye geche ✅\nMoon Ring (Silver) er quantity 1 ta theke 2 ta kora hoyeche.\n• Moon Ring (Silver) × 2: ৳2,500')
    expect((await turn('BN', 'জি')).text).toContain('Moon Ring (Silver) এর পরিমাণ ১টা থেকে ২টা করা হয়েছে।')
    expect((await turn('EN', 'yes')).text).toContain('Moon Ring (Silver): quantity changed from 1 to 2.')
    // The save fails (the order was printed meanwhile): no "updated", the reason instead.
    const locked = env({ applyChange: async () => { throw Object.assign(new Error('PRINTED'), { code: 'ORDER_LOCKED' }) } })
    const failed = await turn('BANGLISH', 'ji', locked)
    expect(failed.text).not.toContain('update hoye geche')
  })

  it('6. a new quantity read out of a product\'s name is refused: the customer is asked', async () => {
    const two = order({ items: [{ variant_id: 'v-two', name: 'Two Stone Ring', variant: null, quantity: 1, unit_price: 800, line_total: 800 }] })
    const g = fakeGemini([{ calls: [{ name: 'prepare_order_change', args: { order_number: 'W10501', items: [{ variant_id: 'v-two', quantity: 2 }] } }] }, { text: 'Koyta nite chan?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'two stone ring er address change korbo', 5)], { state: { memory: {}, pending: null, language: 'BANGLISH', verified_order_ids: ['o1'], answered_until: null } }),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [two], needs: [] }) }), gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(r.state.steps.find((s) => s.tool === 'prepare_order_change')?.result).toContain('did not write the number 2')
  })
})

describe('AI assistant: a yes that cannot go through', () => {
  it('the order was printed after the change summary: the customer hears why, nothing else is sent', async () => {
    const change: Pending = { id: 'chg-9', kind: 'CHANGE_ORDER', order_id: 'o1', order_number: 'W10501', items: [{ variant_id: 'v-silver', quantity: 2 }], changes: {}, total: 2560,
      summary: 'Order W10501, change er por …', created_at: at(60), presented_at: at(50) }
    const locked = env({ applyChange: async () => { throw Object.assign(new Error('PRINTED'), { code: 'ORDER_LOCKED' }) } })
    const g = fakeGemini([{ calls: [{ name: 'send_product_photos', args: { query: 'ring' } }] }])
    const r = await runTurn(context([msg('s1', 'OUT', change.summary, 50), msg('m1', 'IN', 'ji', 5)],
      { state: { memory: {}, pending: change, language: 'BANGLISH', verified_order_ids: ['o1'], answered_until: at(50) } }), { env: locked, gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toHaveLength(1)
    expect(r.outgoing[0]).toMatchObject({ kind: 'text' })
    expect(r.text).not.toContain('update hoye geche')
    expect(r.text).toMatch(/W10501/)
    expect(r.state.pending).toBeNull()
  })
})

// The shop's website (11 Dec 2026, the owner's live chat on a store selling on Shopify: "Web link ta dio" got
// "Amader kono website nei").
describe('the shop website', () => {
  const site = { url: 'https://getfromsonar.com', platform: 'SHOPIFY' as const }
  const ask = (text: string) => msg('m-web', 'IN', text, 5)

  it('a connected website is in the instructions, and the reply gives it', async () => {
    const g = fakeGemini([{ text: 'Ji, amader website: https://getfromsonar.com 🙂' }])
    const r = await runTurn(context([ask('Web link ta dio')], { website: site }), { env: env(), gemini: gem(g.f), now: () => now })
    const prompt = JSON.stringify(g.requests[0])
    expect(prompt).toContain("THE SHOP'S WEBSITE")
    expect(prompt).toContain('https://getfromsonar.com')
    expect(prompt).toContain('Give only this address')
    expect(prompt).not.toContain('never say it has none')
    expect(prompt).not.toContain('The shop has no website')
    expect(r.text).toContain('https://getfromsonar.com')
  })

  it('a reply that says there is no website while one is connected is replaced by the website', async () => {
    const g = fakeGemini([{ text: 'Amader kono website nei, apnake amra ekhanei shob collection dekhiye order nite parbo.' }])
    const r = await runTurn(context([ask('Web nai?')], { website: site }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.text).not.toMatch(/website nei/i)
    expect(r.text).toContain('https://getfromsonar.com')
    expect(r.text).toMatch(/^Ji, amader website:/)
    expect(r.state.steps?.some((s) => s.tool === 'website') ?? true).toBe(true)
  })

  it('in English and Bangla too', async () => {
    const en = fakeGemini([{ text: "Sorry, we don't have a website. We can show you everything here." }])
    const r1 = await runTurn(context([ask('Do you have a website?')], { website: site }), { env: env(), gemini: gem(en.f), now: () => now })
    expect(r1.text).toBe('Yes, here is our website: https://getfromsonar.com\nYou can see all our products there, or order right here in the chat.')
    const bn = fakeGemini([{ text: 'দুঃখিত, আমাদের কোনো ওয়েবসাইট নেই।' }])
    const r2 = await runTurn(context([ask('আপনাদের ওয়েবসাইট আছে?')], { website: site }), { env: env(), gemini: gem(bn.f), now: () => now })
    expect(r2.text).toContain('https://getfromsonar.com')
    expect(r2.text).toContain('আমাদের ওয়েবসাইট')
  })

  it('with no website connected, the assistant may say so and offer the chat', async () => {
    const g = fakeGemini([{ text: 'Amader kono website nei, apnake ekhanei shob collection dekhiye order nite parbo.' }])
    const r = await runTurn(context([ask('Web link ta dio')], { website: null }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(JSON.stringify(g.requests[0])).toContain('The shop has no website')
    expect(r.text).toContain('website nei')
    expect(r.text).not.toMatch(/https?:\/\//)
  })
})

// Only the message for the customer leaves (11 Dec 2026: on Sonar's Messenger the model wrote its instructions and its
// reasoning, and all of it was sent). The live answer is replayed here.
describe('the output check', () => {
  const site = { url: 'https://maisondesonar.com', platform: 'SHOPIFY' as const }
  const ask = (text: string) => msg('m-out', 'IN', text, 5)

  it('the live leak is never sent: asked once more, the clean reply goes', async () => {
    const g = fakeGemini([{ text: LIVE_LEAK }, { text: '<reply>Ji, amader website: https://maisondesonar.com 😊</reply>' }])
    const r = await runTurn(context([ask('Web link ta dio')], { website: site }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.text).toBe('Ji, amader website: https://maisondesonar.com 😊')
    expect(r.text).not.toMatch(/SHOP'S WEBSITE|Wait,|So I must|Language:/)
    expect(r.handoff).toBe(false)
    expect(g.requests).toHaveLength(2)
    expect(JSON.stringify(g.requests[1])).toContain('Your last answer was not sent')
  })

  it('a second bad answer: nothing the model wrote goes, the team takes the chat', async () => {
    const g = fakeGemini([{ text: LIVE_LEAK }, { text: 'So I must give the link. <reply>Wait, the facts state the website.</reply>' }])
    const r = await runTurn(context([ask('Web link ta dio')], { website: site }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.handoff).toBe(true)
    expect(r.route.queue).toBe('UNREPLIED')
    const sent = r.outgoing.map((o) => (o.kind === 'text' ? o.text : '')).join('\n')
    expect(sent).not.toMatch(/SHOP'S WEBSITE|Wait|So I must|facts state/)
    expect(r.outgoing).toHaveLength(1)
    expect(r.state.handover).toMatch(/The AI reply was blocked/)
  })

  it('notes outside the reply tags are dropped without asking again', async () => {
    const g = fakeGemini([{ text: 'Language: Banglish. Style: short.\n<reply>Ji apu, delivery 2 theke 3 din lage.</reply>' }])
    const r = await runTurn(context([ask('Delivery koto din?')]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.text).toBe('Ji, delivery 2 theke 3 din lage.')
    expect(g.requests).toHaveLength(1)
  })

  it('the same words twice are not sent', async () => {
    const twice = 'Apnar jonno ei ring ta perfect hobe, dam ৳1,250 matro.'
    const g = fakeGemini([{ text: `"${twice}"${twice}` }, { text: `<reply>${twice}</reply>` }])
    const r = await runTurn(context([ask('Ring ta kemon?')]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.text).toBe(twice)
  })

  it('the prompt asks for the reply between tags and says earlier replies may be wrong', async () => {
    const g = fakeGemini([{ text: '<reply>Ji.</reply>' }])
    await runTurn(context([ask('Hello')]), { env: env(), gemini: gem(g.f), now: () => now })
    const system = JSON.stringify(g.requests[0])
    expect(system).toContain('between <reply> and </reply>')
    expect(system).toContain('may contain mistakes')
  })
})

// The owner's live chats of 12 Dec 2026 (Sonar's Messenger): a note asked for with the yes got the same summary again,
// with no word about the note; "Note ta die dien" after the order got a second summary to confirm.
describe('AI assistant: a note the customer asks for', () => {
  const totals = { lines: [{ name: 'Four Leaf Clover Bracelet', variant: 'Black', quantity: 1, unit_price: 409, line_total: 409 }], subtotal: 409, delivery_charge: 80, discount: 0, total: 489, delivery_zone: 'Inside Dhaka' }
  const shownOrder = (): Pending => ({ id: 'pend-note', kind: 'NEW_ORDER', items: [{ variant_id: 'v-silver', quantity: 1 }],
    customer: { name: 'Yeasin', phone: '01301734510', address: 'Dhaka Mirpur 150 no house kazipara', district: 'Dhaka' },
    total: 489, totals, summary: 'Order summary …', created_at: at(60), presented_at: at(50) })
  const noting = () => {
    const notes: Array<{ order: string; note: string }> = []
    return { notes, addNote: async (orderId: string, note: string) => { notes.push({ order: orderId, note }); return order({ id: orderId }) } }
  }
  const turn = async (msgs: ReturnType<typeof msg>[], calls: Array<{ name: string; args: Record<string, unknown> }>, e: ReturnType<typeof env>, pending: Pending | null = shownOrder()) =>
    runTurn(context(msgs, { state: { memory: {}, pending, language: 'BANGLISH', verified_order_ids: ['o-1'], answered_until: at(50) } }),
      { env: e, gemini: gem(fakeGemini([{ calls }, { text: 'ok' }]).f), now: () => now })

  it('"add a gift box and confirm", then "Confirm": the order is placed with the note, and the customer is told', async () => {
    const n = noting()
    const e = env({ addNote: n.addNote })
    const r = await turn([msg('s1', 'OUT', 'Order summary …', 50), msg('m1', 'IN', 'Atr sathe ki gift box er akta nite die conforim kore din', 20), msg('m2', 'IN', 'Pls', 15), msg('m3', 'IN', 'Confirm', 10)],
      // Live, the model prepared the same summary again (with the note): now the order is placed with it.
      [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], note: 'gift box er akta' } }], e)
    expect(e.placed).toHaveLength(1)
    expect(n.notes).toEqual([{ order: 'o-1', note: 'gift box er akta' }])
    expect(r.text).toContain('Ji, apnar note ta add kore dilam: gift box er akta')
    expect(r.text).toContain('Apnar order successfully place hoyeche ✅')
    expect(r.text).toContain('Note: gift box er akta')
    expect(r.text).not.toContain('Order confirm korte')
  })

  it('the model passes the note with place_order: the same', async () => {
    const n = noting()
    const e = env({ addNote: n.addNote })
    const r = await turn([msg('s1', 'OUT', 'Order summary …', 50), msg('m1', 'IN', 'gift wrap kore diben, confirm', 10)],
      [{ name: 'place_order', args: { confirmation: 'confirm', note: 'gift wrap' } }], e)
    expect(e.placed).toHaveLength(1)
    expect(n.notes).toEqual([{ order: 'o-1', note: 'gift wrap' }])
    expect(r.text).toMatch(/^Ji, apnar note ta add kore dilam: gift wrap/)
  })

  it('a note before any yes: the summary shows it, and says it was added', async () => {
    const r = await turn([msg('m1', 'IN', 'Yeasin, 01301734510, Dhaka Mirpur 150 no house kazipara. gift box e diben', 10)],
      [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], customer_name: 'Yeasin', phone: '01301734510', address: 'Dhaka Mirpur 150 no house kazipara', note: 'gift box' } }],
      env(), null)
    expect(r.text).toContain('Ji, apnar note ta add kore dilam: gift box')
    expect(r.text).toContain('Note: gift box\n\nOrder confirm korte')
    expect(r.state.pending).toMatchObject({ kind: 'NEW_ORDER', note: 'gift box' })
  })

  it('"Note ta die dien" after the order: added at once, one line, no second summary to confirm', async () => {
    const n = noting()
    const placed = order({ id: 'o-1', number: 'W10556' })
    const e = env({ addNote: n.addNote, findOrders: async () => ({ verified_by: 'THREAD', orders: [placed], needs: [] }) })
    const r = await turn([msg('m1', 'IN', 'Note ta die dien', 10)], [{ name: 'prepare_order_change', args: { order_number: 'W10556', note: 'gift box er akta' } }], e, null)
    expect(n.notes).toEqual([{ order: 'o-1', note: 'gift box er akta' }])
    expect(r.text).toBe('Ji, order W10556 e apnar note ta add kore diyechi ✅\nNote: gift box er akta')
    expect(r.state.pending).toBeNull()
    // Bangla and English too, in the chat's language.
    const bn = await runTurn(context([msg('m1', 'IN', 'নোটটা দিয়ে দিন', 10)], { state: { memory: {}, pending: null, language: 'BN', verified_order_ids: ['o-1'], answered_until: null } }),
      { env: e, gemini: gem(fakeGemini([{ calls: [{ name: 'prepare_order_change', args: { order_number: 'W10556', note: 'গিফট বক্স' } }] }]).f), now: () => now })
    expect(bn.text).toContain('জি, অর্ডার W10556 এ আপনার নোটটা যোগ করে দিয়েছি ✅')
  })

  it('"Yes" and "Note ta die dien" together: one confirmation with the note, no change summary', async () => {
    const n = noting()
    const e = env({ addNote: n.addNote, findOrders: async () => ({ verified_by: 'THREAD', orders: [order({ id: 'o-1', number: 'W10501' })], needs: [] }) })
    const r = await turn([msg('s1', 'OUT', 'Order summary …', 50), msg('m1', 'IN', 'Yes', 12), msg('m2', 'IN', 'Note ta die dien', 10)],
      [{ name: 'place_order', args: { confirmation: 'Yes' } }, { name: 'prepare_order_change', args: { order_number: 'W10501', note: 'gift box' } }], e)
    expect(e.placed).toHaveLength(1)
    expect(r.text).toContain('Apnar order successfully place hoyeche ✅')
    expect(r.text).toContain('Ji, apnar note ta add kore dilam: gift box')
    expect(r.text).not.toContain('Change ta korte')
  })

  it('a printed order: the note is not added, the customer hears why', async () => {
    const e = env({ addNote: async () => { throw new Error('ORDER_LOCKED: PRINTED') }, findOrders: async () => ({ verified_by: 'THREAD', orders: [order({ id: 'o-1' })], needs: [] }) })
    const r = await turn([msg('m1', 'IN', 'Note ta die dien', 10)], [{ name: 'prepare_order_change', args: { order_number: 'W10501', note: 'gift box' } }], e, null)
    expect(r.state.steps.find((s) => s.tool === 'prepare_order_change')?.result).toContain('can_change')
    expect(r.text).not.toContain('add kore diyechi')
  })

  it('before SQL 25 (no way to add a note at once): the change summary, which now shows the note', async () => {
    const e = env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [order({ id: 'o-1' })], needs: [] }) })
    const r = await turn([msg('m1', 'IN', 'Note ta die dien', 10)], [{ name: 'prepare_order_change', args: { order_number: 'W10501', note: 'gift box' } }], e, null)
    expect(r.text).toContain('Note: gift box')
  })
})

// The owner's live test on Sonar's Messenger, 13 Dec 2026: Bangla chosen in AI Controls → How it replies, then "Collection
// show", "Me", "Ki ki ase" got a Banglish reply. The choice had waited in the draft (fixed in SQL, 20261231001700); here,
// each AI Controls choice is checked where the engine uses it, with the owner's own messages.
describe('AI Controls: each choice changes what the customer gets', () => {
  const live = [msg('m1', 'IN', 'Collection show', 30), msg('m2', 'IN', 'Me', 25), msg('m3', 'IN', 'Ki ki ase', 20)]
  const banglish = 'Amader kache sundor sob jewellery collection ache, apni ki dhoroner jewellery dekhte chan?'
  const withSettings = (s: Partial<AiContext['settings']>) => context(live, { settings: { ...context([]).settings, ...s } })

  it('Bangla: always Bangla script, even to Banglish messages (a Banglish reply is written again in Bangla)', async () => {
    const g = fakeGemini([{ text: banglish }, { text: 'আমাদের কাছে সুন্দর সব জুয়েলারি কালেকশন আছে। আপনি কী ধরনের জুয়েলারি দেখতে চান?' }])
    const r = await runTurn(withSettings({ reply_language: 'BN' }), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.text).toBe('আমাদের কাছে সুন্দর সব জুয়েলারি কালেকশন আছে। আপনি কী ধরনের জুয়েলারি দেখতে চান?')
    expect(r.state.steps.some((s) => s.tool === 'language')).toBe(true)
    // The model is told to write in Bangla script.
    expect(JSON.stringify(g.requests[0])).toMatch(/Bangla script/i)
  })

  it('English: always English; Banglish: always Bangla in English letters; Customer\'s language: Banglish to Banglish', async () => {
    const en = fakeGemini([{ text: banglish }, { text: 'We have a lovely jewellery collection. What kind of jewellery would you like to see?' }])
    expect((await runTurn(withSettings({ reply_language: 'EN' }), { env: env(), gemini: gem(en.f), now: () => now })).text)
      .toBe('We have a lovely jewellery collection. What kind of jewellery would you like to see?')
    const bgl = fakeGemini([{ text: 'আমাদের কাছে সুন্দর কালেকশন আছে।' }, { text: 'Amader kache sundor collection ache.' }])
    expect((await runTurn(context([msg('m1', 'IN', 'আপনাদের কী কী আছে?', 5)], { settings: { ...context([]).settings, reply_language: 'BANGLISH' } }), { env: env(), gemini: gem(bgl.f), now: () => now })).text)
      .toBe('Amader kache sundor collection ache.')
    const auto = fakeGemini([{ text: banglish }])
    const a = await runTurn(withSettings({ reply_language: 'AUTO' }), { env: env(), gemini: gem(auto.f), now: () => now })
    expect(a.text).toBe(banglish)
    expect(auto.requests).toHaveLength(1)
  })

  it('Take orders off: no summary is prepared and a "yes" places nothing', async () => {
    const g = fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }], name: 'Nadia', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' } }] }, { text: 'Amader team apnar sathe jogajog korbe.' }])
    const e = env()
    const r = await runTurn(context([msg('m1', 'IN', 'Moon Ring silver nibo, Nadia, 01711000701, House 9, Road 2, Mirpur 10, Dhaka', 5)], { settings: { ...context([]).settings, can_take_orders: false } }), { env: e, gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(String(r.state.steps.find((s) => s.tool === 'prepare_order')?.result ?? '')).toMatch(/does not let the assistant take orders/)

    const pending: Pending = { id: 'pend-off', kind: 'NEW_ORDER', items: [{ variant_id: 'v-silver', quantity: 1 }], customer: { name: 'Nadia', phone: '01711000701', address: 'House 9, Road 2, Mirpur 10, Dhaka' },
      total: 1310, summary: 'Order summary …', created_at: at(60), presented_at: at(50) }
    const e2 = env()
    await runTurn(context([msg('s', 'OUT', 'Order summary …', 50), msg('y', 'IN', 'ji confirm', 5)], { settings: { ...context([]).settings, can_take_orders: false }, state: { memory: {}, pending, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }),
      { env: e2, gemini: gem(fakeGemini([{ text: 'Amader team apnar sathe jogajog korbe.' }]).f), now: () => now })
    expect(e2.placed).toHaveLength(0)
  })

  it('Track orders off: orders are not looked up; Change and cancel orders off: an order is not cancelled', async () => {
    let looked = 0
    const g = fakeGemini([{ calls: [{ name: 'find_orders', args: { order_number: 'W10501', phone: '01711000701' } }] }, { text: 'Amader team apnake janabe.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'amar order W10501 kothay? 01711000701', 5)], { settings: { ...context([]).settings, can_track_orders: false } }),
      { env: env({ findOrders: async () => { looked++; return { verified_by: 'NUMBER_AND_PHONE', orders: [order()], needs: [] } } }), gemini: gem(g.f), now: () => now })
    expect(looked).toBe(0)
    expect(String(r.state.steps.find((s) => s.tool === 'find_orders')?.result ?? '')).toMatch(/does not let the assistant track orders/)

    let cancelled = 0
    const c = fakeGemini([{ calls: [{ name: 'cancel_order', args: { order_number: 'W10501', words: 'order ta cancel koren' } }] }, { text: 'Amader team dekhbe.' }])
    const rc = await runTurn(context([msg('m1', 'IN', 'order ta cancel koren', 5)], { settings: { ...context([]).settings, can_change_orders: false }, state: { memory: {}, pending: null, language: 'BANGLISH', verified_order_ids: ['o1'], answered_until: null } }),
      { env: env({ cancelOrder: async () => { cancelled++; return { ok: true } } } as Partial<ToolEnv>), gemini: gem(c.f), now: () => now })
    expect(cancelled).toBe(0)
    expect(String(rc.state.steps.find((s) => s.tool === 'cancel_order')?.result ?? '')).toMatch(/does not let the assistant cancel orders/)
  })
})
