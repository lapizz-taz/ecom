import { describe, expect, it, vi } from 'vitest'
import { runTurn } from './engine.ts'
import { systemPrompt } from './prompt.ts'
import { type DeliveryFacts, productTopics, setupPrompt, type SetupKnowledge } from './setup.ts'
import type { AiContext, ToolEnv } from './types.ts'

// The setup's answers (7 Dec 2026), as the assistant is told them: delivery from the store's own zones, payment,
// ordering in the chat or by a link, returns, the questions every store gets, and per-product facts.

const delivery: DeliveryFacts = {
  zones: [
    { name: 'Inside Dhaka', charge: 60, estimated_days: '1-2', is_default: false, districts: ['dhaka'], areas: [] },
    { name: 'Around Dhaka', charge: 100, estimated_days: '2-3', is_default: false, districts: ['gazipur', 'narayanganj'], areas: ['savar', 'keraniganj'] },
    { name: 'Rest of Bangladesh', charge: 130, estimated_days: '3-5', is_default: true, districts: [], areas: [] },
  ],
  free_over: 2000,
}

const answers: SetupKnowledge = {
  store_name: 'Sonar Jewellery', sells: 'Gold-plated rings, earrings and bracelets',
  no_delivery: 'Hill Tracts',
  payment_methods: ['COD', 'BKASH', 'NAGAD'], advance_rule: 'OUTSIDE_DHAKA', advance_note: 'bKash 01711-000000 (Payment).', advance_verify: 'Send the transaction ID.',
  order_mode: 'CHAT', website_url: 'https://sonar.com', collect: ['ALT_PHONE'], repeat_back: ['PHOTO', 'SIZE', 'TOTAL'],
  confirmed_when: 'TEAM', combine: 'YES', combine_delivery: 'ONE', last_price: 'Prices are fixed.',
  price_ask: ['SCREENSHOT', 'NAME'], sold_out: ['SIMILAR', 'TEAM'], lookup: ['PRICE', 'SIZES', 'COLOURS'],
  product_extra: 'Keep away from water and perfume.', size_chart: 'Ring sizes 6 to 9 (inner 16.5–19 mm).', size_ask: 'the inner width of a ring that fits',
  gift_wrap: true, gift_charge: '৳50', gift_note: true,
  return_days: 3, return_conditions: 'Unused, in the box.', return_pays_damaged: 'SHOP', return_pays_wrong: 'SHOP', return_pays_mind: 'NOT_ALLOWED',
  damaged_send: 'an unboxing video within 24 hours', late_delivery: 'The team checks with the courier.',
  open_parcel: 'RIDER', open_parcel_check: 'colour and size', pickup: true, pickup_address: 'Shop 12, Bashundhara City', pickup_hours: '11 AM–8 PM',
  find_by: ['ORDER_NUMBER', 'PHONE'], cancel_how: 'TEAM', support_hours: 'every day 10 AM–10 PM',
  style_example: 'Ji apu, ring ta available 💛 Size bolben?',
}

describe('the setup told to the assistant', () => {
  it('puts every answer in plain words, with the delivery charges from the store\'s zones', () => {
    const text = setupPrompt(answers, delivery, ['Moon Bracelet'])
    for (const want of [
      'Shop: Sonar Jewellery, sells gold-plated rings, earrings and bracelets.',
      '- Inside Dhaka (dhaka): ৳60, 1-2 working days',
      '- Around Dhaka (gazipur, narayanganj, savar, keraniganj): ৳100, 2-3 working days',
      '- Rest of Bangladesh (everywhere else): ৳130, 3-5 working days',
      'Free delivery on orders of ৳2,000 or more',
      'The shop does not deliver to: Hill Tracts.',
      'Payment: Cash on delivery, bKash, Nagad.',
      'Advance payment: the delivery charge in advance, outside Dhaka. bKash 01711-000000 (Payment).',
      'How the team checks an advance before confirming: Send the transaction ID.',
      'For a chat order, also ask for: a second phone number.',
      'The order summary must show the size, total; also send the product photo with send_product_photos',
      'tell them the team will call to confirm',
      'Several items can go in one parcel with one delivery charge.',
      'Prices are fixed. Never offer any other discount.',
      'ask for a screenshot or the product name',
      'suggest a similar product that is in stock (search_products); offer to connect them with the team (hand_over)',
      'Do not say how many are left; say only whether it is available.',
      'Size chart: Ring sizes 6 to 9',
      'Gift orders: gift wrapping (৳50), a gift note.',
      'Pre-orders (Moon Bracelet)',
      'Returns and exchanges: within 3 days of delivery. Unused, in the box. For a damaged item: the shop pays the delivery; a wrong item: the shop pays the delivery; no return for a change of mind.',
      'ask the customer to send: an unboxing video within 24 hours',
      'Opening the parcel before paying: yes, but only in front of the rider. They can check: colour and size',
      'Pickup from the shop: yes, at Shop 12, Bashundhara City, 11 AM–8 PM.',
      'ask for the order number or the mobile number on the order',
      'To cancel an order, take the request and hand over to the team',
      "The team's hours: every day 10 AM–10 PM.",
      'like this example from the team',
    ]) expect(text, want).toContain(want)
    expect(setupPrompt({}, null)).toBe('')
  })

  it('orders on the website: the assistant sends the link instead of taking the order', () => {
    const base = { conversation: { id: 'c1', thread_key: 't', customer_name: null, customer_phone: null, customer_address: null, linked_order_id: null },
      channel: { id: 'ch', platform: 'FACEBOOK' as const, name: 'Page', external_id: '1', page_id: null }, shop: { name: 'Sonar' },
      platform: { enabled: true, model: 'gemini-2.5-flash', instagram_approved: false },
      state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: null }, messages: [], examples: [], delivery }
    const link = systemPrompt({ context: { ...base, settings: { reply_language: 'AUTO', can_take_orders: false, can_track_orders: true, can_change_orders: true,
      order_after: 'PENDING', shop_notes: '', handover_notes: '', setup: { order_mode: 'LINK', website_url: 'https://sonar.com' } } } as AiContext,
    lang: 'EN', memory: {}, pending: null, now: new Date('2026-12-07T08:00:00Z') })
    expect(link).toContain('NEW ORDERS (on the website: send the link from the shop setup; do not take orders in the chat)')
    expect(link).toContain('Ordering: customers order on the website (https://sonar.com).')
    expect(link).toContain('SHOP SETUP')
    expect(link).toContain('the shop setup, the shop notes and the approved answers')
    // Without answers the prompt has no setup section, as before.
    const none = systemPrompt({ context: { ...base, delivery: null, settings: { reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: true,
      order_after: 'PENDING', shop_notes: '', handover_notes: '' } } as AiContext, lang: 'EN', memory: {}, pending: null, now: new Date() })
    expect(none).not.toContain('SHOP SETUP')
    expect(none).toContain('NEW ORDERS (allowed)')
  })

  it('shows the product questions that apply to what the store sells', () => {
    expect(productTopics('Gold-plated rings and earrings')).toEqual({ sizes: true, jewellery: true, lengths: false })
    expect(productTopics('Jewellery', ['Moon Bracelet', 'Box Chain'])).toEqual({ sizes: false, jewellery: true, lengths: true })
    expect(productTopics('Three-piece and kurti for women')).toEqual({ sizes: true, jewellery: false, lengths: false })
    expect(productTopics('Phone covers and chargers')).toEqual({ sizes: false, jewellery: false, lengths: false })
  })

  it('the product tool passes on what the shop said about the product', async () => {
    const requests: Array<Record<string, unknown>> = []
    const script = [
      { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'get_product', args: { product_id: 'p-ring' } }, thoughtSignature: 's' }] }, finishReason: 'STOP' }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: 'Yes, it is water resistant.' }] }, finishReason: 'STOP' }] },
    ]
    const fetch = vi.fn(async (_u: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(script.shift()), { status: 200 })
    })
    const ring = { product_id: 'p-ring', name: 'Moon Ring', variants: [{ variant_id: 'v1', title: 'Gold', price: 1250, in_stock: true, available: 5 }], images: [],
      facts: { water_resistant: true, sensitive_skin: true, adjustable: true, length_min: '6', length_max: '9' } }
    const env = { preview: false, product: async () => ring, searchProducts: async () => [], catalogBrief: async () => [] } as unknown as ToolEnv
    const context = { conversation: { id: 'c1', thread_key: 't', customer_name: null, customer_phone: null, customer_address: null, linked_order_id: null },
      channel: { id: 'ch', platform: 'FACEBOOK', name: 'Page', external_id: '1', page_id: null }, shop: { name: 'Sonar' },
      settings: { reply_language: 'EN', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', shop_notes: '', handover_notes: '' },
      platform: { enabled: true, model: 'gemini-2.5-flash', instagram_approved: false },
      state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: null },
      messages: [{ id: 'm1', direction: 'IN', body: 'Is the Moon Ring water resistant?', attachments: [], transcript: null, created_at: new Date(Date.now() - 5000).toISOString(), auto_kind: null, staff: false }],
      examples: [] } as unknown as AiContext
    const turn = await runTurn(context, { env, gemini: { apiKey: 'k', model: 'gemini-2.5-flash', fetch }, deadline: Date.now() + 20_000 })
    expect(turn.text).toContain('water resistant')
    const sent = JSON.stringify(requests[1])
    expect(sent).toContain('"shop_says"')
    expect(sent).toContain('"water_resistant":true')
    expect(sent).toContain('"suitable_for_sensitive_skin":true')
    expect(sent).toContain('"length":"6 to 9"')
  })
})
