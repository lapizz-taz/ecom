import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_HANDOFF, geminiAudioForms, runTurn, splitText, transcribe } from './engine.ts'
import { customerMedia, sniffAudio } from './media.ts'
import { checkGeminiKey, DEFAULT_MODEL, friendlyGeminiError, GEMINI_KEY_PATTERN, generate, GeminiError, KEY_CHECK_PROMPT, suggestedModel } from './gemini.ts'
import { askedLanguage, detectLanguage, replyLanguage, taka } from './language.ts'
import { mentionsAmount, statusLine } from './summary.ts'
import { detectProblem, rankExamples, similarity } from './routing.ts'
import { chunkDocument, rankPassages } from './knowledge.ts'
import { bdMobile } from './tools.ts'
import type { AiContext, AiMessage, FindResult, OrderJson, Pending, PlaceResult, TicketResult, ToolEnv } from './types.ts'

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
      { calls: [{ name: 'prepare_order', args: details }] },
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
    expect(r.state.steps.filter((s) => s.tool === 'place_order')[1].result).toMatch(/no order summary/i)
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
    const r = await runTurn(context([msg('m1', 'IN', 'mirpur e pathan 01711', 3)]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.state.pending).toBeNull()
    expect(r.state.steps[0].result).toMatch(/mobile number/)
    expect(r.state.steps[0].result).toMatch(/full delivery address/)
    // The shop's own question goes as written (8 Dec 2026), not the model's; the name too, since the customer has not
    // written one (the model's "Nadia Hossain" is not in their messages).
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number (01 diye shuru, 11 digit)\n3. Delivery address (area o district soho)' }])
  })

  it('the product chosen, nothing else: "1. Your name 2. Mobile number 3. Delivery address"; the chat\'s own name is never used', async () => {
    const g = fakeGemini([
      { calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }] } }] },
      { text: 'Apnar nam, mobile number ar address din.' },
    ])
    const r = await runTurn(context([msg('m1', 'IN', 'silver ta nibo', 3)]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)' }])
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
    const r = await runTurn(context([msg('m1', 'IN', 'Nadia Hossain, coupon eid10 use korbo', 5)]), { env: e, gemini: gem(g.f), now: () => now })
    expect(codes).toEqual(['EID10'])
    expect(r.state.pending).toMatchObject({ coupon: 'EID10', total: 2310 })
    expect(r.state.pending?.summary).toContain('Coupon EID10: ৳250 chhar')
    expect(r.state.pending?.summary).toContain('Total: ৳2,310')
    // Free delivery shows as such.
    const g2 = fakeGemini([{ calls: [{ name: 'prepare_order', args: { ...details, coupon_code: 'FREESHIP' } }] }, { text: 'Confirm korun.' }])
    const r2 = await runTurn(context([msg('m1', 'IN', 'Nadia Hossain. FREESHIP', 5)]), { env: couponEnv(), gemini: gem(g2.f), now: () => now })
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
    // The order number and the mobile on it: looked up before the model answers, and the status goes.
    expect(r2.state.steps[0]).toMatchObject({ tool: 'find_orders', args: { by: 'the order status check' } })
    expect(r2.state.steps.find((s) => s.result)?.result).toContain('Order W10501: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF1')
    expect(r2.text).toBe('Order W10501: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF1')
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
    const r = await runTurn(context([msg('m1', 'IN', 'Apnader shob product er list diben?', 5)]), { env: env(), gemini: openAi(o.f), now: () => now })
    expect(r.text).toBe('Apu, Moon Ring ৳1,250 theke shuru.')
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

describe('AI assistant: "ring ache?" gets yes with the names and prices, in every shop', () => {
  const system = (req: Record<string, unknown>) => String((req as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
  const rings = [
    { product_id: 'p-earring', name: 'Pearl Earring', category: 'Jewellery', price_min: 650, price_max: 650, in_stock: true, variants: 1, image_url: null },
    { product_id: 'p-ring', name: 'Moon Ring', category: 'Rings', price_min: 1250, price_max: 1450, in_stock: true, variants: 2, image_url: null },
    { product_id: 'p-clover', name: 'Clover Ring', category: 'Rings', price_min: 990, price_max: 990, in_stock: true, variants: 1, image_url: null },
    { product_id: 'p-old', name: 'Old Ring', category: 'Rings', price_min: 500, price_max: 500, in_stock: false, variants: 1, image_url: null },
  ]

  it('"ring ache?" alone: answered from the catalog at once, the model not asked (it sent a few photos, or too late)', async () => {
    const g = fakeGemini([])
    const r = await runTurn(context([msg('m1', 'IN', 'ring ache?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(0)
    expect(r.outgoing).toEqual([
      { kind: 'text', text: 'Ji, ache.\n\n• Moon Ring: ৳1,250 theke ৳1,450\n• Clover Ring: ৳990' },
      { kind: 'cards', cards: [
        { product_id: 'p-ring', title: 'Moon Ring', subtitle: 'Dam ৳1,250 theke ৳1,450', image_url: null, url: null, feature: 'Sterling silver' },
        { product_id: 'p-clover', title: 'Clover Ring', subtitle: 'Dam ৳990', image_url: null, url: null, feature: null },
      ] },
      { kind: 'text', text: 'Kon ta confirm korte chan?' },
    ])
    expect(r.state.steps.map((s) => s.tool)).toEqual(['search_products', 'availability', 'availability'])
    expect(r.state.steps[1].note).toBe('Answered from the catalog at once (the AI model was not needed)')
    expect(r.rounds).toBe(0)
    expect(r.route.intent).toBe('PRODUCT')
    expect(r.handoff).toBe(false)
    // "hi" and "ok apu" with it change nothing; "kobe pabo?" (a question of its own) goes to the model.
    const hello = await runTurn(context([msg('m1', 'IN', 'hi', 7), msg('m2', 'IN', 'ok apu', 6), msg('m3', 'IN', 'ring ache?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(0)
    expect(hello.outgoing).toHaveLength(3)
    const other = fakeGemini([{ text: 'Ji apu.' }])
    await runTurn(context([msg('m1', 'IN', 'ring ache?', 6), msg('m2', 'IN', 'kobe pabo?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(other.f), now: () => now })
    expect(other.requests).toHaveLength(1)
  })

  it('the products go in the instructions before the model answers, rings only, in stock first', async () => {
    const queries: string[] = []
    const g = fakeGemini([{ text: 'Ji apu, ache! Moon Ring ৳1,250 theke, Clover Ring ৳990.' }])
    // With a question the catalog alone does not answer, the model answers (and the products are in its instructions).
    const r = await runTurn(context([msg('m1', 'IN', 'ring ache?', 6), msg('m2', 'IN', 'apnader shop kothay?', 5)]), { env: env({ searchProducts: async (q) => { queries.push(q); return rings } }), gemini: gem(g.f), now: () => now })
    expect(queries).toEqual(['ring'])
    const s = system(g.requests[0])
    expect(s).toContain('PRODUCTS FOR THE CUSTOMER\'S QUESTION (they ask whether the shop has this kind of product: Ring.')
    expect(s).toContain('- Moon Ring (product_id p-ring): ৳1,250 to ৳1,450\n- Clover Ring (product_id p-clover): ৳990\n- Old Ring (product_id p-old): ৳500, out of stock')
    expect(s).toContain('are added after your sentence for you: the list with each one\'s name and price, then each one\'s photo with its price')
    expect(s).not.toContain('Pearl Earring')
    // The model listed them itself: its line leaves the reply; "Ji, ache.", every ring with its price, then each one's
    // photo with its price (one per message), then which one to confirm (the owner's way, 8 Dec 2026).
    expect(r.outgoing).toEqual([
      { kind: 'text', text: 'Ji, ache.\n\n• Moon Ring: ৳1,250 theke ৳1,450\n• Clover Ring: ৳990' },
      { kind: 'cards', cards: [
        { product_id: 'p-ring', title: 'Moon Ring', subtitle: 'Dam ৳1,250 theke ৳1,450', image_url: null, url: null, feature: 'Sterling silver' },
        { product_id: 'p-clover', title: 'Clover Ring', subtitle: 'Dam ৳990', image_url: null, url: null, feature: null },
      ] },
      { kind: 'text', text: 'Kon ta confirm korte chan?' },
    ])
    expect(r.state.steps[0]).toMatchObject({ tool: 'search_products', args: { query: 'ring', by: 'the availability check' }, note: '3 found: Moon Ring, Clover Ring, Old Ring' })
    expect(r.state.steps.at(-1)).toMatchObject({ tool: 'availability', note: 'Sent 2 products: the list with prices, then each photo with its price' })
    expect(r.route.intent).toBe('PRODUCT')
  })

  it('"Bracelet আছে?": জি, আছে, then every bracelet in stock as a card with its photo, name, selling price and page', async () => {
    const bracelets = [
      { product_id: 'p-b1', name: 'Silver Chain Bracelet', category: 'Bracelets', price_min: 690, price_max: 690, compare_at: 850, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b1.jpg', link: 'https://sonar.example/products/b1' },
      { product_id: 'p-b2', name: 'Gold Cuff Bracelet', category: 'Bracelets', price_min: 1200, price_max: 1200, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b2.jpg', link: null },
    ]
    const g = fakeGemini([])
    const r = await runTurn(context([msg('m1', 'IN', 'Bracelet আছে?', 5)]), { env: env({ searchProducts: async () => bracelets }), gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(0)
    expect(r.lang).toBe('BN')
    expect(r.outgoing).toEqual([
      { kind: 'text', text: 'জি, আছে।\n\n• Silver Chain Bracelet: ৳৬৯০ (আগের দাম ৳৮৫০)\n• Gold Cuff Bracelet: ৳১,২০০' },
      { kind: 'cards', cards: [
        { product_id: 'p-b1', title: 'Silver Chain Bracelet', subtitle: 'আগের দাম ৳৮৫০, এখন মাত্র ৳৬৯০', image_url: 'https://cdn.shopify.com/b1.jpg', url: 'https://sonar.example/products/b1', feature: null },
        { product_id: 'p-b2', title: 'Gold Cuff Bracelet', subtitle: 'দাম ৳১,২০০', image_url: 'https://cdn.shopify.com/b2.jpg', url: null, feature: null },
      ] },
      { kind: 'text', text: 'কোনটা কনফার্ম করতে চান?' },
    ])
    // The old price is in the instructions too, so the model says it the same way when it answers.
    const asked = fakeGemini([{ text: 'জি, আছে।' }])
    await runTurn(context([msg('m1', 'IN', 'Bracelet আছে?', 6), msg('m2', 'IN', 'দোকান কোথায়?', 5)]), { env: env({ searchProducts: async () => bracelets }), gemini: gem(asked.f), now: () => now })
    expect(system(asked.requests[0])).toContain('- Silver Chain Bracelet (product_id p-b1): ৳690, on sale, old price ৳850')
  })

  it('"Silver bracelet আছে ৬০০ টাকার মধ্যে?": only silver ones within ৳600; "1000 er moddhe?" next keeps silver', async () => {
    const bracelets = [
      { product_id: 'p-s1', name: 'Silver Chain Bracelet', category: 'Bracelets', price_min: 550, price_max: 550, in_stock: true, variants: 1, image_url: null },
      { product_id: 'p-s2', name: 'Silver Cuff Bracelet', category: 'Bracelets', price_min: 950, price_max: 950, in_stock: true, variants: 1, image_url: null },
      { product_id: 'p-g1', name: 'Gold Bracelet', category: 'Bracelets', price_min: 450, price_max: 450, in_stock: true, variants: 1, image_url: null },
    ]
    const first = await runTurn(context([msg('m1', 'IN', 'Silver bracelet আছে ৬০০ টাকার মধ্যে?', 5)]),
      { env: env({ searchProducts: async () => bracelets }), gemini: gem(fakeGemini([{ text: 'জি, আছে।' }]).f), now: () => now })
    const cards = first.outgoing.find((o) => o.kind === 'cards')
    expect(cards && cards.kind === 'cards' ? cards.cards.map((c) => c.title) : []).toEqual(['Silver Chain Bracelet'])
    expect(first.state.memory.browse).toMatchObject({ kind: 'Bracelet', extra: ['silver'], max: 600 })
    const next = await runTurn(context([msg('m1', 'IN', 'Silver bracelet আছে ৬০০ টাকার মধ্যে?', 60), msg('m2', 'OUT', 'জি, আছে।', 50), msg('m3', 'IN', '1000 er moddhe?', 5)],
      { state: { memory: first.state.memory, pending: null, language: 'BN', verified_order_ids: [], answered_until: at(50) } }),
    { env: env({ searchProducts: async () => bracelets }), gemini: gem(fakeGemini([{ text: 'Ji, ache.' }]).f), now: () => now })
    const more = next.outgoing.find((o) => o.kind === 'cards')
    expect(more && more.kind === 'cards' ? more.cards.map((c) => c.title) : []).toEqual(['Silver Chain Bracelet', 'Silver Cuff Bracelet'])
  })

  it('none fits: it says so and asks whether to show others', async () => {
    const bracelets = [{ product_id: 'p-s2', name: 'Silver Cuff Bracelet', category: 'Bracelets', price_min: 950, price_max: 950, in_stock: true, variants: 1, image_url: null }]
    const g = fakeGemini([{ text: 'জি, দেখছি।' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Silver bracelet আছে ৬০০ টাকার মধ্যে?', 5)]), { env: env({ searchProducts: async () => bracelets }), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'দুঃখিত, ৳৬০০ এর মধ্যে silver ব্রেসলেট এখন নেই। অন্য ব্রেসলেট দেখতে চান?' }])
    expect(r.state.memory.browse?.offered).toBe(true)
  })

  it('a bare "yes, we have" is followed by the list, the photos and the question', async () => {
    const g = fakeGemini([{ text: 'Ji apu, ache! 😊' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Ring ase apu?', 6), msg('m2', 'IN', 'apnader shop kothay?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(g.f), now: () => now })
    expect(r.outgoing[0]).toEqual({ kind: 'text', text: 'Ji apu, ache! 😊\n\n• Moon Ring: ৳1,250 theke ৳1,450\n• Clover Ring: ৳990' })
    expect(r.outgoing[1]).toMatchObject({ kind: 'cards' })
    expect(r.outgoing[2]).toEqual({ kind: 'text', text: 'Kon ta confirm korte chan?' })
    expect(r.text).toBe('Ji apu, ache! 😊\n\n• Moon Ring: ৳1,250 theke ৳1,450\n• Clover Ring: ৳990\n\nPhotos: Moon Ring (Dam ৳1,250 theke ৳1,450), Clover Ring (Dam ৳990)\n\nKon ta confirm korte chan?')
    expect(r.handoff).toBe(false)
  })

  it('in Bangla, with Bangla digits', async () => {
    const g = fakeGemini([])
    const r = await runTurn(context([msg('m1', 'IN', 'আংটি আছে?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(g.f), now: () => now })
    expect(r.lang).toBe('BN')
    expect(r.outgoing[0]).toEqual({ kind: 'text', text: 'জি, আছে।\n\n• Moon Ring: ৳১,২৫০ থেকে ৳১,৪৫০\n• Clover Ring: ৳৯৯০' })
    expect(r.outgoing.at(-1)).toEqual({ kind: 'text', text: 'কোনটা কনফার্ম করতে চান?' })
  })

  it('no reply from the model: the answer is yes with the cards, not a hand-over', async () => {
    const g = fakeGemini([{ text: '' }])
    const r = await runTurn(context([msg('m1', 'IN', 'angti ase?', 5)]), { env: env({ searchProducts: async () => rings }), gemini: gem(g.f), now: () => now })
    expect(r.outgoing[0]).toEqual({ kind: 'text', text: 'Ji, ache.\n\n• Moon Ring: ৳1,250 theke ৳1,450\n• Clover Ring: ৳990' })
    expect(r.outgoing[1]).toMatchObject({ kind: 'cards' })
    expect(r.handoff).toBe(false)
    expect(r.state.handover).toBeNull()
  })

  it('every one of the kind goes (the owner: "send all bracelet pic"), up to twenty; past that, a line saying there are more', async () => {
    const rings12 = Array.from({ length: 12 }, (_, i) => ({ product_id: `p-${i + 1}`, name: `Ring ${i + 1}`, category: 'Rings', price_min: 1001 + i, price_max: 1001 + i, in_stock: true, variants: 1, image_url: null }))
    const twelve = await runTurn(context([msg('m1', 'IN', 'do you have rings?', 5)]), { env: env({ searchProducts: async () => rings12 }), gemini: gem(fakeGemini([{ text: 'Yes, we have them.' }]).f), now: () => now })
    const all = twelve.outgoing.find((o) => o.kind === 'cards')
    expect(all && all.kind === 'cards' ? all.cards.length : 0).toBe(12)
    expect(twelve.outgoing[0].kind === 'text' ? twelve.outgoing[0].text.includes('There are more') : true).toBe(false)

    const many = Array.from({ length: 25 }, (_, i) => ({ product_id: `p-${i + 1}`, name: `Ring ${i + 1}`, category: 'Rings', price_min: 1001 + i, price_max: 1001 + i, in_stock: true, variants: 1, image_url: null }))
    const g = fakeGemini([{ text: 'Yes, we have them.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'do you have rings?', 5)]), { env: env({ searchProducts: async () => many }), gemini: gem(g.f), now: () => now })
    expect(r.lang).toBe('EN')
    const cards = r.outgoing.find((o) => o.kind === 'cards')
    expect(cards && cards.kind === 'cards' ? cards.cards.length : 0).toBe(20)
    const first = r.outgoing[0]
    expect(first.kind === 'text' ? first.text.split('\n').filter((l) => l.startsWith('• ')).length : 0).toBe(20)
    expect(first.kind === 'text' ? first.text.endsWith('There are more. Tell me your budget or colour and I will pick some for you.') : false).toBe(true)
    expect(r.outgoing.at(-1)).toEqual({ kind: 'text', text: 'Which one would you like to confirm?' })
  })

  it('no cards when the model says none, hands over, or none is in stock; its own photos of a few give way to all of them', async () => {
    // A question the catalog alone does not answer comes with it, so the model answers.
    const both = [msg('m1', 'IN', 'ring ache?', 6), msg('m2', 'IN', 'apnader shop kothay?', 5)]
    const none = await runTurn(context(both), { env: env({ searchProducts: async () => rings }), gemini: gem(fakeGemini([{ text: 'Sorry apu, ekhon ring nai.' }]).f), now: () => now })
    expect(none.outgoing).toEqual([{ kind: 'text', text: 'Sorry apu, ekhon ring nai.' }])

    const handed = await runTurn(context(both), { env: env({ searchProducts: async () => rings }),
      gemini: gem(fakeGemini([{ calls: [{ name: 'hand_over', args: { reason: 'wants a custom ring' } }] }, { text: '' }]).f), now: () => now })
    expect(handed.handoff).toBe(true)
    expect(handed.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])

    // The model sends one ring's photo: every ring goes instead (the list with prices, each photo, which one), and no
    // further round is asked of the model once photos are on their way.
    const g = fakeGemini([{ calls: [{ name: 'send_product_photos', args: { product_ids: ['p-ring'] } }] }, { text: 'Kon ta pochondo apu?' }])
    const photos = await runTurn(context(both), { env: env({ searchProducts: async () => rings }), gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(1)
    expect(photos.outgoing).toEqual([
      { kind: 'text', text: 'Ji, ache.\n\n• Moon Ring: ৳1,250 theke ৳1,450\n• Clover Ring: ৳990' },
      { kind: 'cards', cards: [
        { product_id: 'p-ring', title: 'Moon Ring', subtitle: 'Dam ৳1,250 theke ৳1,450', image_url: null, url: null, feature: 'Sterling silver' },
        { product_id: 'p-clover', title: 'Clover Ring', subtitle: 'Dam ৳990', image_url: null, url: null, feature: null },
      ] },
      { kind: 'text', text: 'Kon ta confirm korte chan?' },
    ])

    const sold = fakeGemini([{ text: 'Apu, ring ekhon stock e nai.' }])
    const out = await runTurn(context([msg('m1', 'IN', 'ring ache?', 5)]), { env: env({ searchProducts: async () => [rings[3]] }), gemini: gem(sold.f), now: () => now })
    expect(system(sold.requests[0])).toContain('- Old Ring (product_id p-old): ৳500, out of stock')
    expect(out.outgoing).toEqual([{ kind: 'text', text: 'Apu, ring ekhon stock e nai.' }])
  })

  it('photos the model chooses itself (look-alikes): its words or "Ei je chobi gulo:", the photos one by one, then the question', async () => {
    const star = { ...ring, product_id: 'p-star', name: 'Star Ring', images: ['https://cdn.shopify.com/star.jpg'] }
    const two = env({ product: async (id) => (id === 'p-ring' ? ring : id === 'p-star' ? star : null) })
    const g = fakeGemini([{ calls: [{ name: 'send_product_photos', args: { product_ids: ['p-ring', 'p-star'] } }], text: 'Duto kachakachi ache apu.\nKon ta bujhacchen?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'ei design er kichu ache?', 5)]), { env: two, gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(1)
    expect(r.outgoing.map((o) => (o.kind === 'cards' ? o.cards.map((c) => c.product_id).join(',') : o.kind === 'text' ? o.text : o.kind))).toEqual([
      'Duto kachakachi ache apu.', 'p-ring,p-star', 'Kon ta bujhacchen?'])
    // No words from the model: the photos with the shop's own lead and question.
    const bare = await runTurn(context([msg('m1', 'IN', 'ei design er kichu ache?', 5)]), { env: env(),
      gemini: gem(fakeGemini([{ calls: [{ name: 'send_product_photos', args: { product_ids: ['p-ring'] } }] }]).f), now: () => now })
    expect(bare.outgoing.map((o) => (o.kind === 'text' ? o.text : o.kind))).toEqual(['Ei je chobi gulo:', 'cards', 'Eta confirm korte chan?'])
    // One product shown: "eta nibo" next means that one.
    expect(bare.state.memory.focus).toEqual({ product_id: 'p-ring', name: 'Moon Ring' })
  })

  // The owner's live chat on 8 Dec 2026: "Yes akta bracelet chai ami" got a text list and no photos, and "Pic of all" got
  // "Ekhane koyekti bracelet er pic pathiye dilam" with none sent.
  const bracelets = [
    { product_id: 'p-b1', name: 'Four Leaf Clover Bracelet Black', category: 'Bracelets', price_min: 409, price_max: 409, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b1.png', link: null },
    { product_id: 'p-b2', name: 'Four Leaf Clover Bracelet Silver', category: 'Bracelets', price_min: 339, price_max: 339, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b2.png', link: null },
  ]

  it('"Yes akta bracelet chai ami" (I want a bracelet): every bracelet with its price, then each photo with its price, then which one', async () => {
    const queries: string[] = []
    const g = fakeGemini([])
    const r = await runTurn(context([msg('m1', 'IN', 'Yes akta bracelet chai ami', 5)]), { env: env({ searchProducts: async (q) => { queries.push(q); return bracelets } }), gemini: gem(g.f), now: () => now })
    expect(queries).toEqual(['bracelet'])
    expect(g.requests).toHaveLength(0)
    expect(r.outgoing).toEqual([
      { kind: 'text', text: 'Ji, ache.\n\n• Four Leaf Clover Bracelet Black: ৳409\n• Four Leaf Clover Bracelet Silver: ৳339' },
      { kind: 'cards', cards: [
        { product_id: 'p-b1', title: 'Four Leaf Clover Bracelet Black', subtitle: 'Dam ৳409', image_url: 'https://cdn.shopify.com/b1.png', url: null, feature: null },
        { product_id: 'p-b2', title: 'Four Leaf Clover Bracelet Silver', subtitle: 'Dam ৳339', image_url: 'https://cdn.shopify.com/b2.png', url: null, feature: null },
      ] },
      { kind: 'text', text: 'Kon ta confirm korte chan?' },
    ])
    expect(r.state.memory.browse).toMatchObject({ kind: 'Bracelet', query: 'bracelet' })
    // Two shown: the customer still has to say which one.
    expect(r.state.memory.focus).toBeUndefined()
  })

  it('one bracelet shown: the chat is about it now, so the next "eta nibo" (I\'ll take this) means that one', async () => {
    const r = await runTurn(context([msg('m1', 'IN', 'Yes akta bracelet chai ami', 5)]), { env: env({ searchProducts: async () => [bracelets[1]] }), gemini: gem(fakeGemini([{ text: 'Ji, ache.' }]).f), now: () => now })
    expect(r.outgoing.at(-1)).toEqual({ kind: 'text', text: 'Eta confirm korte chan?' })
    expect(r.state.memory.focus).toEqual({ product_id: 'p-b2', name: 'Four Leaf Clover Bracelet Silver' })
    const g = fakeGemini([{ text: 'Ji.' }])
    await runTurn(context([msg('m1', 'IN', 'Yes akta bracelet chai ami', 60), msg('m2', 'OUT', r.text, 50), msg('m3', 'IN', 'eta nibo', 5)],
      { state: { memory: r.state.memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }),
    { env: env({ searchProducts: async () => [bracelets[1]] }), gemini: gem(g.f), now: () => now })
    expect(String((g.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)).toContain('Product the conversation is about: Four Leaf Clover Bracelet Silver (product_id p-b2)')
  })

  it('"bracelet dekhan", "show me bracelets" and "আংটি চাই" ask to see them too; "ami order korte chai" and "Ancient Ring silver size 7 nibo" do not', async () => {
    for (const [text, kind] of [['bracelet dekhan', 'Bracelet'], ['show me bracelets', 'Bracelet'], ['bracelet er pic den', 'Bracelet'], ['আংটি চাই', 'Ring']] as const) {
      const r = await runTurn(context([msg('m1', 'IN', text, 5)]), { env: env({ searchProducts: async () => bracelets }), gemini: gem(fakeGemini([{ text: 'Ji.' }]).f), now: () => now })
      expect(r.state.memory.browse?.kind, text).toBe(kind)
    }
    for (const text of ['ami order korte chai', 'Ancient Ring silver size 7 nibo', 'delivery charge koto lagbe?']) {
      const queries: string[] = []
      await runTurn(context([msg('m1', 'IN', text, 5)]), { env: env({ searchProducts: async (q) => { queries.push(q); return bracelets } }), gemini: gem(fakeGemini([{ text: 'Ji.' }]).f), now: () => now })
      expect(queries, text).toEqual([])
    }
  })

  it('"Pic of all" after the list: the photos of the same bracelets, each with its price, then which one', async () => {
    const first = await runTurn(context([msg('m1', 'IN', 'Yes akta bracelet chai ami', 60)]), { env: env({ searchProducts: async () => bracelets }), gemini: gem(fakeGemini([{ text: 'Ji, ache.' }]).f), now: () => now })
    const g = fakeGemini([{ text: 'Ekhane koyekti bracelet er pic pathiye dilam ✨' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Yes akta bracelet chai ami', 60), msg('m2', 'OUT', first.text, 50), msg('m3', 'IN', 'Pic of all', 5)],
      { state: { memory: first.state.memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }),
    { env: env({ searchProducts: async () => bracelets }), gemini: gem(g.f), now: () => now })
    expect(r.outgoing[0]).toEqual({ kind: 'text', text: 'Ei je chobi gulo:' })
    expect(r.outgoing[1]).toMatchObject({ kind: 'cards', cards: [{ title: 'Four Leaf Clover Bracelet Black', subtitle: 'Dam ৳409' }, { title: 'Four Leaf Clover Bracelet Silver', subtitle: 'Dam ৳339' }] })
    expect(r.outgoing[2]).toEqual({ kind: 'text', text: 'Kon ta confirm korte chan?' })
  })

  it('"Pic of all" after a list the model wrote itself: the photos of the products it named, whatever the model says', async () => {
    const g = fakeGemini([{ text: 'Ekhane koyekti ring er pic pathiye dilam, dekhe bolun ✨' }])
    const r = await runTurn(context([msg('m1', 'IN', 'ki ki ache?', 60), msg('m2', 'OUT', 'Ji ache:\n• Star Ring, ৳990\n• Moon Ring, ৳1,250', 50), msg('m3', 'IN', 'Pic of all', 5)],
      { state: { memory: {}, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }),
    { env: env({ product: async (id) => (id === 'p-ring' ? ring : id === 'p-star' ? { ...ring, product_id: 'p-star', name: 'Star Ring', images: ['https://cdn.shopify.com/star.jpg'] } : null) }), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([
      { kind: 'text', text: 'Ei je chobi gulo:' },
      { kind: 'cards', cards: [
        { product_id: 'p-star', title: 'Star Ring', subtitle: 'Dam ৳1,250 theke ৳1,450', image_url: 'https://cdn.shopify.com/star.jpg', url: null, feature: 'Sterling silver' },
        { product_id: 'p-ring', title: 'Moon Ring', subtitle: 'Dam ৳1,250 theke ৳1,450', image_url: 'https://cdn.shopify.com/ring.jpg', url: null, feature: 'Sterling silver' },
      ] },
      { kind: 'text', text: 'Kon ta confirm korte chan?' },
    ])
    expect(r.state.steps.at(-1)).toMatchObject({ tool: 'send_product_photos', args: { by: 'the photo request check' } })
  })

  it('"ring ta ache?" about the ring of the chat: the model answers about it, nothing is looked up or added', async () => {
    const queries: string[] = []
    const g = fakeGemini([{ text: 'Ji apu, ache.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'ring ta ache?', 5)], { state: { memory: { focus: { product_id: 'p-ring', name: 'Moon Ring' } }, pending: null, language: null, verified_order_ids: [], answered_until: null } }),
      { env: env({ searchProducts: async (q) => { queries.push(q); return rings } }), gemini: gem(g.f), now: () => now })
    expect(queries).toEqual([])
    expect(system(g.requests[0])).not.toContain('PRODUCTS FOR THE CUSTOMER\'S QUESTION (they ask')
    expect(r.text).toBe('Ji apu, ache.')
  })

  it('questions about something else are not touched', async () => {
    const queries: string[] = []
    const g = fakeGemini([{ text: 'Inside Dhaka ৳60, outside ৳120.' }])
    await runTurn(context([msg('m1', 'IN', 'delivery charge koto?', 5)]), { env: env({ searchProducts: async (q) => { queries.push(q); return rings } }), gemini: gem(g.f), now: () => now })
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
    const g = fakeGemini([{ text: 'Order 1003: cancel hoyeche.' }])
    const r = await runTurn(context(live, { state }), { env: e(), gemini: gem(g.f), now: () => now })
    // The order they asked about in the message before is looked up with the number they gave.
    expect(asked[0]).toEqual(['1002', '01770493943'])
    expect(system(g.requests[0])).toContain('NO ORDER ON THE MOBILE NUMBER THEY GAVE')
    expect(system(g.requests[0])).not.toContain('Order 1003')
    expect(r.outgoing).toEqual([{ kind: 'text', text: '01770493943 number e order 1002 pacchi na. Order korar somoy je mobile number diyechilen, seta ekbar check kore janaben?' }])
    expect(r.handoff).toBe(false)

    // In Bangla and in English, as the shop's reply language says.
    const bn = await runTurn(context(live, { state, settings: { ...context([]).settings, reply_language: 'BN' } }), { env: e(), gemini: gem(fakeGemini([{ text: 'অর্ডার 1003 বাতিল হয়েছে।' }]).f), now: () => now })
    expect(bn.outgoing).toEqual([{ kind: 'text', text: '01770493943 নম্বরে অর্ডার 1002 পাচ্ছি না। অর্ডার করার সময় যে মোবাইল নম্বর দিয়েছিলেন, সেটা একবার দেখে জানাবেন?' }])
    const en = await runTurn(context(live, { state, settings: { ...context([]).settings, reply_language: 'EN' } }), { env: e(), gemini: gem(fakeGemini([{ text: 'Order 1003 was cancelled.' }]).f), now: () => now })
    expect(en.outgoing).toEqual([{ kind: 'text', text: "I can't find order 1002 on 01770493943. Could you check the mobile number you used when you ordered?" }])

    // No order number named, and the number is not the one on the chat's order: the same, without a number.
    const plain = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 20), msg('o1', 'OUT', 'Mobile number ta din please.', 15), msg('m2', 'IN', '01770493943', 5)], { state: { ...state, answered_until: at(15) } }),
      { env: e(), gemini: gem(fakeGemini([{ text: 'Order 1003: cancel hoyeche.' }]).f), now: () => now })
    expect(plain.outgoing).toEqual([{ kind: 'text', text: '01770493943 number e kono order pacchi na. Order korar somoy je mobile number diyechilen, seta ekbar check kore janaben?' }])

    // The right number: the order's status, as before.
    const right = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 20), msg('o1', 'OUT', 'Mobile number ta din please.', 15), msg('m2', 'IN', '01711000701', 5)], { state: { ...state, answered_until: at(15) } }),
      { env: e(), gemini: gem(fakeGemini([{ text: 'Ji bolun.' }]).f), now: () => now })
    expect(right.outgoing).toEqual([{ kind: 'text', text: 'Order 1003: cancel hoyeche.' }])
  })

  // The owner's live chat on 8 Dec 2026: "Bracelet dekhao" got "Ji, ache." and a list of 11 bracelets with no photos;
  // the model had sent 8 of the photos itself, so late that none reached the customer.
  it('"Bracelet dekhao": every bracelet at once from the catalog, the list, each photo with its name and price, then which one', async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => ({ product_id: `p-b${i + 1}`, name: `Bracelet ${i + 1}`, category: 'Bracelets', price_min: 300 + i * 10, price_max: 300 + i * 10, in_stock: true, variants: 1, image_url: `https://cdn.shopify.com/b${i + 1}.png`, link: null }))
    const g = fakeGemini([])
    const r = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 5)]), { env: env({ searchProducts: async () => eleven }), gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(0)
    expect(r.outgoing).toHaveLength(3)
    expect(r.outgoing[0]).toMatchObject({ kind: 'text' })
    expect(r.outgoing[0].kind === 'text' ? r.outgoing[0].text.split('\n').filter((l) => l.startsWith('• ')) : []).toHaveLength(11)
    const cards = r.outgoing[1].kind === 'cards' ? r.outgoing[1].cards : []
    expect(cards.map((c) => c.title)).toEqual(eleven.map((b) => b.name))
    expect(cards.every((c) => c.image_url && /^Dam ৳/.test(c.subtitle))).toBe(true)
    expect(r.outgoing[2]).toEqual({ kind: 'text', text: 'Kon ta confirm korte chan?' })
    // Then "Pic" alone: the photos again, with the shop's lead and question, still without the model.
    const pic = await runTurn(context([msg('m1', 'IN', 'Bracelet dekhao', 60), msg('o1', 'OUT', r.text, 50), msg('m2', 'IN', 'Pic', 5)],
      { state: { memory: r.state.memory, pending: null, language: 'BANGLISH', verified_order_ids: [], answered_until: at(50) } }),
    { env: env({ searchProducts: async () => eleven }), gemini: gem(g.f), now: () => now })
    expect(g.requests).toHaveLength(0)
    expect(pic.outgoing.map((o) => (o.kind === 'text' ? o.text : `${o.kind}:${o.kind === 'cards' ? o.cards.length : ''}`))).toEqual(['Ei je chobi gulo:', 'cards:11', 'Kon ta confirm korte chan?'])
  })

  it('with the model working: the orders are in its instructions, and a reply without their status gets it', async () => {
    const g = fakeGemini([{ text: 'Ji, bolun kivabe help korte pari?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 5)]),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [shipped], needs: [] }) }), gemini: gem(g.f), now: () => now })
    expect(system(g.requests[0])).toContain('THE CUSTOMER\'S ORDERS (they ask about an order they placed')
    expect(system(g.requests[0])).toContain('Order 1003: courier e ache (Steadfast)')
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Order 1003: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF1' }])
    // A reply that gives it already is left as it is.
    const g2 = fakeGemini([{ text: 'Apnar order 1003 courier e ache, tracking: https://steadfast.com.bd/t/SF1' }])
    const r2 = await runTurn(context([msg('m1', 'IN', 'amar order kothay?', 5)]),
      { env: env({ findOrders: async () => ({ verified_by: 'THREAD', orders: [shipped], needs: [] }) }), gemini: gem(g2.f), now: () => now })
    expect(r2.outgoing).toEqual([{ kind: 'text', text: 'Apnar order 1003 courier e ache, tracking: https://steadfast.com.bd/t/SF1' }])
  })

  it('the AI model down with nothing from the store to say: the try fails (the chat then waits for a person in Unreplied)', async () => {
    await expect(runTurn(context([msg('m1', 'IN', 'apnader return policy ki?', 5)]), { env: env(), gemini: down, now: () => now })).rejects.toThrow(/Gemini refused the key/)
  })

  it('"ring ache?" with the AI model down: the rings with their prices and photos still go', async () => {
    const r = await runTurn(context([msg('m1', 'IN', 'ring ache?', 5)]), { env: env(), gemini: down, now: () => now })
    expect(r.outgoing[0]).toEqual({ kind: 'text', text: 'Ji, ache.\n\n• Moon Ring: ৳1,250 theke ৳1,450' })
    expect(r.outgoing[1]).toMatchObject({ kind: 'cards', cards: [{ product_id: 'p-ring', feature: 'Sterling silver' }] })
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

  it('a photo nothing in the catalog matches with confidence (another shop\'s earphones): only the handoff message, Unreplied, never another product', async () => {
    const shot = msg('m1', 'IN', 'Ata ase', 5, { attachments: [{ type: 'image', url: 'https://cdn.fb/earphones.jpg', mime: 'image/jpeg' }] })
    const g = fakeGemini([
      { calls: [{ name: 'match_photo', args: { message: 'm1' } }] },
      { json: { description: 'Chrome earphones on a grey background', matches: [{ product: 1, confidence: 0.4, why: 'gold colour' }] } },
      // A model that ignores the advice and looks a product up anyway.
      { calls: [{ name: 'get_product', args: { product_id: 'p-ring' } }] },
      { text: 'Ji vaiya, Moon Ring stoke ache, dam ৳1,250.' },
    ])
    const r = await runTurn(context([shot]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.handoff).toBe(true)
    expect(r.route.queue).toBe('UNREPLIED')
    expect(r.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])
    expect(r.state.handover).toMatch(/could not match .*earphones/)
    expect(r.state.memory.focus).toBeUndefined()
    // Nothing at all in the catalog like it: the same.
    const g2 = fakeGemini([{ calls: [{ name: 'match_photo', args: { message: 'm1' } }] }, { json: { description: 'earphones', matches: [] } }, { text: 'Dukkhito, eta amader kache nei.' }])
    const r2 = await runTurn(context([shot]), { env: env(), gemini: gem(g2.f), now: () => now })
    expect(r2.outgoing).toEqual([{ kind: 'text', text: DEFAULT_HANDOFF }])
  })

  it('"bracelet nibo": every bracelet, each photo with its name, price and main feature, then which one', async () => {
    const bracelets = [
      { product_id: 'p-b1', name: 'Clover Bracelet Black', category: 'Bracelets', price_min: 409, price_max: 409, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b1.png', link: null },
      { product_id: 'p-b2', name: 'Clover Bracelet White', category: 'Bracelets', price_min: 409, price_max: 409, in_stock: true, variants: 1, image_url: 'https://cdn.shopify.com/b2.png', link: null },
    ]
    const product = async (id: string) => (id === 'p-b1' ? { ...ring, product_id: 'p-b1', name: 'Clover Bracelet Black', description: '<p>Gold plated stainless steel, tarnish free.</p>' } : null)
    const r = await runTurn(context([msg('m1', 'IN', 'bracelet nibo', 5)]), { env: env({ searchProducts: async () => bracelets, product }), gemini: gem(fakeGemini([{ text: 'Ji, ache.' }]).f), now: () => now })
    expect(r.outgoing[0]).toEqual({ kind: 'text', text: 'Ji, ache.\n\n• Clover Bracelet Black: ৳409\n• Clover Bracelet White: ৳409' })
    expect(r.outgoing[1]).toMatchObject({ kind: 'cards', cards: [{ product_id: 'p-b1', feature: 'Gold plated stainless steel · Tarnish free' }, { product_id: 'p-b2', feature: null }] })
    expect(r.outgoing.at(-1)).toEqual({ kind: 'text', text: 'Kon ta confirm korte chan?' })
  })

  it('"Moon Ring nibo" (a product chosen by its name): no list, the order goes on with the shop\'s question', async () => {
    const g = fakeGemini([{ calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-silver', quantity: 1 }] } }] }, { text: 'ok' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Moon Ring nibo', 5)]), { env: env(), gemini: gem(g.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)' }])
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
    const t = await transcribe({ apiKey: 'k', model: 'gemini-3.5-flash-lite', fetch: f as unknown as typeof fetch }, { mime: 'audio/mp4', data: 'AAAA' })
    expect(t.text).toBe('Apu amar order ta kobe pabo?')
    expect(tried).toEqual(['audio/aac', 'video/mp4'])
    // Refused in every form: the error goes up (and the rest of the messages are still answered, see above).
    const no = vi.fn(async () => new Response(JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Request contains an invalid argument.' } }), { status: 400 }))
    await expect(transcribe({ apiKey: 'k', model: 'gemini-3.5-flash-lite', fetch: no as unknown as typeof fetch }, { mime: 'audio/mp4', data: 'AAAA' })).rejects.toThrow(/invalid argument/)
    expect(no).toHaveBeenCalledTimes(3)
  })
})
