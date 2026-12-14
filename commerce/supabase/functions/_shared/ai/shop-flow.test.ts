import { describe, expect, it, vi } from 'vitest'
import { runTurn } from './engine.ts'
import { humanize } from './style.ts'
import { detailsAsk, orderSummary, placedConfirmation } from './summary.ts'
import type { AiContext, AiMessage, CatalogHit, Pending, PlaceResult, Quote, ToolEnv } from './types.ts'

// The chat from the first hello to a confirmed order, against a scripted model: the store's greeting, products as cards
// with the selling price, the order summary with the delivery charge for the customer's area, the order placed for the
// same total, a payment proof for the team, spam, and the shop's way of writing (no dashes, ৳ before the amount).

type Reply = { text?: string; calls?: Array<{ name: string; args: Record<string, unknown> }> }
function fakeModel(script: Reply[]) {
  const requests: Array<Record<string, unknown>> = []
  const f = vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>)
    const r = script.shift() ?? { text: '' }
    const parts = r.calls ? r.calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) : [{ text: r.text ?? '' }]
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 } }), { status: 200 })
  })
  return { f, requests }
}

const now = new Date('2026-12-07T10:00:00Z')
const at = (s: number) => new Date(now.getTime() - s * 1000).toISOString()
const msg = (id: string, direction: 'IN' | 'OUT', body: string | null, ago: number, extra: Partial<AiMessage> = {}): AiMessage =>
  ({ id, direction, body, attachments: [], transcript: null, created_at: at(ago), auto_kind: direction === 'OUT' ? 'AI' : null, staff: false, ...extra })

const bracelet: CatalogHit = {
  product_id: 'p-b1', name: 'Silver Chain Bracelet', category: 'Bracelets', price_min: 690, price_max: 690, compare_at: 850, in_stock: true, variants: 1,
  image_url: 'https://cdn.shopify.com/b1.jpg', link: 'https://shop.example.com/products/silver-chain-bracelet',
}
const product = { product_id: 'p-b1', name: 'Silver Chain Bracelet', category: 'Bracelets', description: 'Sterling silver', option_names: [], shipping_note: null,
  variants: [{ variant_id: 'v-b1', title: 'Default Title', price: 690, compare_at: 850, in_stock: true, available: 9 }], images: [bracelet.image_url!], link: bracelet.link }

/** The store's delivery charges by area (as its delivery zones would price it), free over ৳2,000. */
function quoteOf(items: Array<{ variant_id: string; quantity: number }>, district: string | null): Quote {
  const lines = items.map((i) => ({ variant_id: i.variant_id, product_id: 'p-b1', name: 'Silver Chain Bracelet', variant: null, quantity: i.quantity, unit_price: 690, line_total: 690 * i.quantity }))
  const subtotal = lines.reduce((n, l) => n + l.line_total, 0)
  const zone = district === 'Dhaka' ? { name: 'Inside Dhaka', charge: 60 } : { name: 'Rest of Bangladesh', charge: 130 }
  const delivery = subtotal >= 2000 ? 0 : zone.charge
  return { lines, subtotal, discount: 0, delivery_charge: delivery, total: subtotal + delivery, delivery_zone: zone.name, stock_errors: [] }
}

function env(): ToolEnv & { placed: Pending[] } {
  const placed: Pending[] = []
  return {
    preview: false, placed,
    searchProducts: async () => [bracelet],
    product: async (id) => (id === 'p-b1' ? product : null),
    catalogBrief: async () => [],
    quote: async (items, district) => quoteOf(items, district),
    findOrders: async () => ({ verified_by: null, orders: [], needs: [] }),
    placeOrder: async (p): Promise<PlaceResult> => {
      placed.push(p)
      // The order is saved with the same items and address, priced again by the store: the same total.
      return { order_id: 'o-1', order_number: 'W10501', total: quoteOf(p.items, p.customer.district).total, status: 'PENDING', new: true }
    },
    applyChange: async () => { throw new Error('not used') },
    createTicket: async (kind) => ({ id: 't1', number: 1001, kind, status: 'OPEN', new: true }),
    image: async () => null,
    customerMedia: async (m) => (m.attachments.length ? { mime: 'image/jpeg', data: 'CCCC' } : null),
  }
}

function context(messages: AiMessage[], over: Partial<AiContext> = {}): AiContext {
  return {
    conversation: { id: 'c1', thread_key: 'psid-1', customer_name: 'Nadia', customer_phone: null, customer_address: null, linked_order_id: null },
    channel: { id: 'ch1', platform: 'FACEBOOK', name: 'Shop page', external_id: '1', page_id: null },
    shop: { name: 'Sonar' },
    settings: { reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', shop_notes: '', handover_notes: '',
      greeting: 'আসসালামু আলাইকুম! Sonar এ স্বাগতম। কীভাবে সাহায্য করতে পারি?' },
    platform: { enabled: true, model: 'gemini-3.5-flash-lite' },
    state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: null },
    messages, examples: [], ...over,
  }
}
const model = (f: ReturnType<typeof fakeModel>['f']) => ({ apiKey: 'test', model: 'gemini-3.5-flash-lite', fetch: f as unknown as typeof fetch })

describe('the store\'s greeting', () => {
  it('only hello at the start of a chat: the AI reads it and says there is nothing to add, so the greeting is the whole answer', async () => {
    // No list of greeting words: the message goes to the model like any other (the owner, 9 Dec 2026).
    const m = fakeModel([{ text: 'NONE' }])
    const r = await runTurn(context([msg('m1', 'IN', 'Assalamu alaikum', 5)]), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'আসসালামু আলাইকুম! Sonar এ স্বাগতম। কীভাবে সাহায্য করতে পারি?' }])
    expect(m.f).toHaveBeenCalledTimes(1)
    expect(r.handoff).toBe(false)
    expect(r.route.queue).toBeNull()
    // The model is told the greeting goes first, and what to answer when there is nothing to add.
    const system = String((m.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)
    expect(system).toContain('reply with <reply>NONE</reply>')
    expect(system).toContain('Sonar এ স্বাগতম')
  })

  it('a question in the first message: the greeting first, then the answer; never again later', async () => {
    const m = fakeModel([{ calls: [{ name: 'send_product_photos', args: { query: 'bracelet' } }] }])
    const first = await runTurn(context([msg('m1', 'IN', 'Bracelet আছে?', 5)]), { env: env(), gemini: model(m.f), now: () => now })
    expect(first.outgoing[0]).toEqual({ kind: 'text', text: 'আসসালামু আলাইকুম! Sonar এ স্বাগতম। কীভাবে সাহায্য করতে পারি?' })
    // Then the bracelet as its photo with its name and price, and whether to order it.
    expect(first.outgoing[1]).toMatchObject({ kind: 'cards', cards: [{ title: 'Silver Chain Bracelet', subtitle: 'আগের দাম ৳৮৫০, এখন মাত্র ৳৬৯০' }] })
    expect(first.outgoing[2]).toEqual({ kind: 'text', text: 'এটা অর্ডার করতে চান?' })
    // The model decided to show them, in one round.
    expect(m.requests).toHaveLength(1)
    // A question for the model: it is told the greeting went, so it does not greet again.
    const asked = fakeModel([{ text: 'ঢাকার ভিতরে ৳৬০।' }])
    const delivery = await runTurn(context([msg('m1', 'IN', 'ডেলিভারি চার্জ কত?', 5)]), { env: env(), gemini: model(asked.f), now: () => now })
    expect(delivery.outgoing[0]).toEqual({ kind: 'text', text: 'আসসালামু আলাইকুম! Sonar এ স্বাগতম। কীভাবে সাহায্য করতে পারি?' })
    expect(String((asked.requests[0] as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text)).toContain('GREETING')
    const later = await runTurn(context([msg('m1', 'IN', 'hi', 60), msg('m2', 'OUT', 'hello', 50), msg('m3', 'IN', 'hello', 5)],
      { state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: at(50) } }), { env: env(), gemini: model(fakeModel([{ text: 'Ji bolun?' }]).f), now: () => now })
    expect(later.outgoing).toEqual([{ kind: 'text', text: 'Ji bolun?' }])
  })

  it('no greeting saved: the model answers in its own words', async () => {
    const r = await runTurn(context([msg('m1', 'IN', 'hi', 5)], { settings: { ...context([]).settings, greeting: null } }), { env: env(), gemini: model(fakeModel([{ text: 'Hello! How can we help?' }]).f), now: () => now })
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Hello! How can we help?' }])
  })
})

describe('from the products to a confirmed order, the same total everywhere', () => {
  it('the price in the chat is the selling price; the summary adds the delivery charge for the area; the order is saved for that total', async () => {
    const e = env()
    // 1. "Bracelet আছে?": the bracelet as its photo with the old and the new selling price, its main feature and the
    //    store's page, then whether to order it (the owner's video, 8 Dec 2026).
    const browse = await runTurn(context([msg('m1', 'IN', 'Bracelet আছে?', 5)], { settings: { ...context([]).settings, greeting: null } }),
      { env: e, gemini: model(fakeModel([{ calls: [{ name: 'send_product_photos', args: { query: 'bracelet' } }] }]).f), now: () => now })
    expect(browse.outgoing).toEqual([
      // With its main feature, from its own description.
      { kind: 'cards', cards: [{ product_id: 'p-b1', title: 'Silver Chain Bracelet', subtitle: 'আগের দাম ৳৮৫০, এখন মাত্র ৳৬৯০', image_url: bracelet.image_url, url: bracelet.link, feature: 'Sterling silver' }] },
      { kind: 'text', text: 'এটা অর্ডার করতে চান?' },
    ])

    // 2. The details without the area: it asks for the area first (the delivery charge depends on it).
    const askArea = fakeModel([
      { calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-b1', quantity: 2 }], customer_name: 'Nadia Rahman', phone: '01711000701', address: 'House 12 Road 5' } }] },
      { text: 'Apnar area ar district ta bolben? Delivery charge er jonno.' },
    ])
    const r2 = await runTurn(context([msg('m2', 'IN', '2 ta nibo. Nadia Rahman, 01711000701, House 12 Road 5', 5)], { settings: { ...context([]).settings, greeting: null } }),
      { env: e, gemini: model(askArea.f), now: () => now })
    expect(r2.state.pending).toBeNull()
    expect(JSON.stringify(r2.state.steps)).toContain('the area and district of the address')
    // The shop's own question for the area, not the model's words.
    // What is being ordered first (nothing was asked before in this chat), then the question.
    expect(r2.outgoing).toEqual([{ kind: 'text', text: 'Ji, apnar jonno confirm korchi:\n• Silver Chain Bracelet × 2\n\nDelivery charge er jonno apnar area ar district ta bolben? (Jemon: Mirpur, Dhaka)' }])

    // 3. With the area: the summary shows the products' price, the delivery charge for Mirpur, Dhaka, and the total.
    const prepare = fakeModel([
      { calls: [{ name: 'prepare_order', args: { items: [{ variant_id: 'v-b1', quantity: 2 }], customer_name: 'Nadia Rahman', phone: '01711000701', address: 'House 12, Road 5, Mirpur, Dhaka' } }] },
      { text: 'Order ta confirm korben?' },
    ])
    // The chat as the assistant sees it: their name and number came in the message before.
    const r3 = await runTurn(context([msg('m2', 'IN', '2 ta nibo. Nadia Rahman, 01711000701, House 12 Road 5', 20), msg('m2a', 'OUT', 'Apnar area ar district ta bolben?', 10),
      msg('m3', 'IN', 'House 12, Road 5, Mirpur, Dhaka', 5)], { settings: { ...context([]).settings, greeting: null } }),
      { env: e, gemini: model(prepare.f), now: () => now })
    const pending = r3.state.pending!
    expect(pending.total).toBe(1440)
    expect(pending.summary).toContain('• Silver Chain Bracelet × 2: ৳1,380')
    expect(pending.summary).toContain('Product er dam: ৳1,380')
    expect(pending.summary).toContain('Delivery charge (Inside Dhaka): ৳60')
    expect(pending.summary).toContain('Total: ৳1,440 (cash on delivery)')
    // The customer gets the summary exactly, not the model's words.
    expect(r3.outgoing).toEqual([{ kind: 'text', text: pending.summary }])

    // 4. "ji" in a new message: placed once, for the total the customer saw.
    const yes = fakeModel([{ calls: [{ name: 'place_order', args: { confirmation: 'ji' } }] }, { text: 'Dhonnobad apu!' }])
    const shown = { ...pending, presented_at: at(30) }
    const r4 = await runTurn(context([msg('m4', 'OUT', pending.summary, 30), msg('m5', 'IN', 'ji', 5)],
      { settings: { ...context([]).settings, greeting: null }, state: { memory: r3.state.memory, pending: shown, language: 'BANGLISH', verified_order_ids: [], answered_until: at(30) } }),
    { env: e, gemini: model(yes.f), now: () => now })
    expect(e.placed).toHaveLength(1)
    expect(e.placed[0].total).toBe(1440)
    expect(r4.state.memory.last_order).toMatchObject({ id: 'o-1', number: 'W10501', total: 1440, key: 'v-b1x2' })
    // The confirmation as the owner wrote it (8 Dec 2026), from the summary the customer said yes to, not the model's words.
    expect(r4.outgoing).toHaveLength(1)
    const confirmation = r4.outgoing[0].kind === 'text' ? r4.outgoing[0].text : ''
    expect(confirmation.split('\n').slice(0, 11)).toEqual([
      'Apnar order successfully place hoyeche ✅',
      'Order number: W10501',
      '',
      'Silver Chain Bracelet x 2',
      '1,380 taka',
      '',
      'Delivery charge 60 taka',
      'Total: 1,440 taka',
      '',
      'Delivery details',
      'Phone number: 01711000701',
    ])
    expect(confirmation).toContain('Address: House 12, Road 5, Mirpur, Dhaka')
    expect(confirmation.endsWith('Order korar jonno dhonnobad')).toBe(true)
    expect(confirmation).not.toContain('Dhonnobad apu!')
  })

  it('the confirmation in English and Bangla, with the delivery days and a coupon', () => {
    const p = { number: 'W10502', lines: [{ name: 'Spider-Man Chain Necklace', variant: null, quantity: 1, unit_price: 349, line_total: 349 }], delivery_charge: 120,
      total: 469, phone: '01743644301', address: 'Mymensingh Sadar, College Road', days: '2-3' }
    expect(placedConfirmation(p, 'EN')).toBe([
      'Your Order has been placed successfully ✅', 'Order number: W10502', '', 'Spider-Man Chain Necklace x 1', '349 Taka', '', 'Delivery Charge 120 Taka', 'Total: 469 Taka', '',
      'Delivery Details', 'Phone Number: 01743644301', 'Address: Mymensingh Sadar, College Road', '', 'We hope you will receive your order within 2 to 3 working days.', 'Thank you for ordering',
    ].join('\n'))
    const bn = placedConfirmation({ ...p, discount: 50, coupon: 'EID10', total: 419, days: '1-2' }, 'BN')
    expect(bn).toContain('আপনার অর্ডার সফলভাবে হয়েছে ✅')
    expect(bn).toContain('Spider-Man Chain Necklace x ১\n৩৪৯ টাকা')
    expect(bn).toContain('ছাড় (EID10): ৫০ টাকা')
    expect(bn).toContain('ডেলিভারি চার্জ ১২০ টাকা\nমোট: ৪১৯ টাকা')
    expect(bn).toContain('আশা করছি ১ থেকে ২ কর্মদিবসের মধ্যে অর্ডারটি পেয়ে যাবেন।')
    expect(placedConfirmation({ ...p, delivery_charge: 0, total: 349, days: 'soon after Eid' }, 'BANGLISH')).toContain('Delivery charge Free\nTotal: 349 taka')
  })

  it('the question for what is missing: only what is missing, in the shop\'s words', () => {
    expect(detailsAsk({ phone: true, address: true }, 'EN')).toBe('To place your order, we need:\n1. Mobile number\n2. Delivery address (with area and district)')
    expect(detailsAsk({ name: true, phone: true, address: true }, 'BN')).toBe('অর্ডার করতে আমাদের লাগবে:\n১. আপনার নাম\n২. মোবাইল নম্বর\n৩. ডেলিভারি ঠিকানা (এলাকা ও জেলা সহ)')
    expect(detailsAsk({ phone: 'invalid' }, 'BANGLISH')).toBe('Order korte amader lagbe:\n1. Mobile number (01 diye shuru, 11 digit)')
    expect(detailsAsk({ area: true }, 'EN')).toBe('Which area and district is the address in? (For example: Mirpur, Dhaka) The delivery charge depends on it.')
    expect(detailsAsk({ phone: true, area: true }, 'EN')).toBe('To place your order, we need:\n1. Mobile number\n2. Delivery address (with area and district)')
    expect(detailsAsk({}, 'EN')).toBeNull()
  })

  it('free delivery only when the store\'s own pricing makes it free', () => {
    const over = quoteOf([{ variant_id: 'v-b1', quantity: 3 }], 'Dhaka')
    expect(over.delivery_charge).toBe(0)
    const summary = orderSummary({ lines: over.lines, subtotal: over.subtotal, delivery_charge: 0, total: over.total, delivery_zone: 'Inside Dhaka' },
      { name: 'Nadia', phone: '01711000701', address: 'Mirpur, Dhaka' }, 'EN')
    expect(summary).toContain('Delivery charge (Inside Dhaka): Free')
    const under = quoteOf([{ variant_id: 'v-b1', quantity: 1 }], 'Khulna')
    expect(orderSummary({ lines: under.lines, subtotal: under.subtotal, delivery_charge: under.delivery_charge, total: under.total, delivery_zone: under.delivery_zone },
      { name: 'Nadia', phone: '01711000701', address: 'Sonadanga, Khulna' }, 'EN')).toContain('Delivery charge (Rest of Bangladesh): ৳130')
  })
})

describe('advance payments and spam', () => {
  it('a payment screenshot with the TrxID goes to Advance payment, and the customer hears that the team will check it', async () => {
    const shot = msg('m1', 'IN', 'bkash e 200 taka advance dilam, TrxID 9A7B6C5D4E', 5, { attachments: [{ type: 'image', url: 'https://cdn.fb/x.jpg', mime: 'image/jpeg' }] })
    const m = fakeModel([{ calls: [{ name: 'submit_payment_proof', args: { method: 'bKash', transaction_id: '9A7B6C5D4E', amount: 200 } }] }, { text: 'Pelam apu.' }])
    const r = await runTurn(context([shot], { settings: { ...context([]).settings, greeting: null } }), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.route.queue).toBe('PAYMENT')
    expect(r.state.payment).toEqual({ note: 'bKash: screenshot sent, TrxID 9A7B6C5D4E, ৳200' })
    expect(r.handoff).toBe(false)
    // The model already thanked them: only who checks it is added.
    expect(r.text).toBe('Pelam.\n\nAmader team payment ta check kore apnake janabe.')
  })

  it('no screenshot yet: it asks for one instead', async () => {
    const m = fakeModel([{ calls: [{ name: 'submit_payment_proof', args: { method: 'bKash', last_digits: '0701' } }] }, { text: 'Payment er screenshot ta diben?' }])
    const r = await runTurn(context([msg('m1', 'IN', 'bkash korechi, 0701 theke', 5)], { settings: { ...context([]).settings, greeting: null } }), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.route.queue).toBeNull()
    expect(r.state.payment).toBeNull()
    expect(JSON.stringify(r.state.steps)).toContain('a screenshot of the payment')
  })

  it('abuse goes to Spam: nothing is sent and the model is not asked', async () => {
    const m = fakeModel([])
    const r = await runTurn(context([msg('m1', 'IN', 'khankir pola', 5)]), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.route.queue).toBe('SPAM')
    expect(r.outgoing).toEqual([])
    expect(m.f).not.toHaveBeenCalled()
  })

  // SQL 22 (11 Dec 2026): live, the owner took a chat out of Spam and the waiting abusive message put it straight back.
  it('a chat the team took out of Spam is never put back: the model answers it, and mark_spam is not offered', async () => {
    const m = fakeModel([{ text: 'Apu, kivabe help korte pari?' }])
    const base = context([msg('m1', 'IN', 'khankir pola', 5)], { settings: { ...context([]).settings, greeting: null } })
    const cleared = { ...base, state: { ...base.state, spam_cleared_at: new Date(now.getTime() - 60_000).toISOString() } }
    const r = await runTurn(cleared, { env: env(), gemini: model(m.f), now: () => now })
    expect(r.route.queue).not.toBe('SPAM')
    expect(r.state.spam).toBeFalsy()
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Kivabe help korte pari?' }])
    expect(JSON.stringify(m.requests[0])).not.toContain('"mark_spam"')
    // Even a model that calls it anyway (an older tool list) cannot.
    const again = fakeModel([{ calls: [{ name: 'mark_spam', args: { reason: 'Abuse' } }] }, { text: 'Ji bolun.' }])
    const r2 = await runTurn(cleared, { env: env(), gemini: model(again.f), now: () => now })
    expect(r2.route.queue).not.toBe('SPAM')
  })

  it('a customer who swears while asking about an order is answered, not sent to Spam', async () => {
    const m = fakeModel([{ text: 'Apu, order number ta din, ami dekhe janacchi.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'bal er service, amar order ta kothay?', 5)], { settings: { ...context([]).settings, greeting: null } }), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.route.queue).not.toBe('SPAM')
    expect(r.outgoing).toEqual([{ kind: 'text', text: 'Order number ta din, ami dekhe janacchi.' }])
  })

  it('the model can mark a scam or an ad for another business as spam', async () => {
    const m = fakeModel([{ calls: [{ name: 'mark_spam', args: { reason: 'An ad for another business' } }] }])
    const r = await runTurn(context([msg('m1', 'IN', 'Boost your page followers 10k only 500tk inbox now', 5)]), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.route.queue).toBe('SPAM')
    expect(r.state.spam).toBe('An ad for another business')
    expect(r.outgoing).toEqual([])
  })

  it('a complaint with a rude word is a ticket, not spam', async () => {
    const m = fakeModel([{ text: 'Sorry apu.' }])
    const r = await runTurn(context([msg('m1', 'IN', 'faltu product, ring ta bhanga ashche', 5)], { settings: { ...context([]).settings, greeting: null } }), { env: env(), gemini: model(m.f), now: () => now })
    expect(r.route.queue).toBe('TICKET')
  })
})

describe('the shop\'s way of writing', () => {
  it.each([
    ['Snake Wrap Open Ring Silver-ti 149৳!', 'BANGLISH', 'Snake Wrap Open Ring Silver ti ৳149!'],
    // A number before a price that is written right is not the price: the sign stays where it is.
    ['Ji apu, Bracelet 2 ৳310. Koyta lagbe?', 'BANGLISH', 'Ji, Bracelet 2 ৳310. Koyta lagbe?'],
    ['Amader kache kono chain nei apu, apnader ki onno kichu dekhbo? 😊', 'BANGLISH', 'Amader kache kono chain nei, apnader ki onno kichu dekhbo? 😊'],
    ['Apu, dam ৳1,250 🙂', 'BANGLISH', 'Dam ৳1,250 🙂'],
    ['জি আপু, আছে।', 'BN', 'জি, আছে।'],
    ['Sure sir, here it is: https://shop.example/p/apu-ring', 'EN', 'Sure, here it is: https://shop.example/p/apu-ring'],
    ['Moon Ring size 7 ৳1,250, size 8 ৳1,450', 'EN', 'Moon Ring size 7 ৳1,250, size 8 ৳1,450'],
    ['রিং সাইজ ৭ ৳১,২৫০', 'BN', 'রিং সাইজ ৭ ৳১,২৫০'],
    ['Silver 149 ৳, Gold 200৳ and 2 ta 380 ৳.', 'EN', 'Silver ৳149, Gold ৳200 and 2 ta ৳380.'],
    ['Ring-ta 1250 ৳ apu', 'BANGLISH', 'Ring ta ৳1250'],
    ['দাম ৳১,২৫০–৳১,৪৫০', 'BN', 'দাম ৳১,২৫০ থেকে ৳১,৪৫০'],
    ['রিং-টি পাবেন', 'BN', 'রিংটি পাবেন'],
    ['Sizes 6-9 available — order now', 'EN', 'Sizes 6 to 9 available, order now'],
    ['- Moon Ring\n- Star Ring', 'EN', '• Moon Ring\n• Star Ring'],
    ['Call 01711-000701', 'EN', 'Call 01711000701'],
  ])('%s → %s', (text, lang, want) => {
    expect(humanize(text, lang as 'EN')).toBe(want)
  })

  it('links, order numbers and product names keep their hyphens', () => {
    expect(humanize('Order ATH-1000 and 1046-E1 · https://shop.example.com/products/silver-ring-2 · T-Shirt', 'EN'))
      .toBe('Order ATH-1000 and 1046-E1 · https://shop.example.com/products/silver-ring-2 · T-Shirt')
  })
})
