import { describe, expect, it, vi } from 'vitest'
import { runTurn } from './engine.ts'
import { systemPrompt } from './prompt.ts'
import { type DeliveryFacts, setupPrompt, type SetupKnowledge } from './setup.ts'
import type { AiContext, ToolEnv } from './types.ts'

// The setup's answers (7 Dec 2026), as the assistant is told them: delivery from the store's own zones, payment,
// returns, opening the parcel, pickup, pre-orders. What the setup no longer asks (product details, order updates,
// "price koto?", sold out, the order summary, several items, bargaining, an advance's check, damaged items, late parcels,
// sizes and care, gifts) the assistant handles with its common-sense rules; a pre-order goes to the team's Pre-orders.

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
  payment_methods: ['COD', 'BKASH', 'NAGAD'], advance_rule: 'OUTSIDE_DHAKA', advance_note: 'bKash 01711-000000 (Payment).',
  return_days: 3, return_conditions: 'Unused, in the box.', return_pays_damaged: 'SHOP', return_pays_wrong: 'SHOP', return_pays_mind: 'NOT_ALLOWED',
  open_parcel: 'RIDER', open_parcel_check: 'colour and size', pickup: true, pickup_address: 'Shop 12, Bashundhara City', pickup_hours: '11 AM–8 PM',
  preorder: 'SOME', preorder_advance: '50% by bKash', preorder_days: '15 to 20 days',
  style_example: 'Ji apu, ring ta available 💛 Size bolben?',
}

describe('the setup told to the assistant', () => {
  it('puts every answer in plain words, with the delivery charges from the store\'s zones', () => {
    const text = setupPrompt(answers, delivery)
    for (const want of [
      'Shop: Sonar Jewellery, sells gold-plated rings, earrings and bracelets.',
      '- Inside Dhaka (dhaka): ৳60, 1-2 working days',
      '- Around Dhaka (gazipur, narayanganj, savar, keraniganj): ৳100, 2-3 working days',
      '- Rest of Bangladesh (everywhere else): ৳130, 3-5 working days',
      'Free delivery on orders of ৳2,000 or more',
      'The shop does not deliver to: Hill Tracts.',
      'Payment: Cash on delivery, bKash, Nagad.',
      'Advance payment: the delivery charge in advance, outside Dhaka. bKash 01711-000000 (Payment).',
      'Returns and exchanges: within 3 days of delivery. Unused, in the box. For a damaged item: the shop pays the delivery; a wrong item: the shop pays the delivery; no return for a change of mind.',
      'Opening the parcel before paying: yes, but only in front of the rider. They can check: colour and size',
      'Pickup from the shop: yes, at Shop 12, Bashundhara City, 11 AM–8 PM.',
      'Pre-orders: only the out-of-stock products get_product marks pre_order can be pre-ordered; advance: 50% by bKash; it takes 15 to 20 days.',
      'like this example from the team',
    ]) expect(text, want).toContain(want)
    // The setup no longer asks for the team's hours (8 Dec 2026): a chat it cannot answer simply goes to the team.
    expect(text).not.toContain("The team's hours")
    expect(setupPrompt({}, null)).toBe('')
    expect(setupPrompt({ preorder: 'ALL' }, null)).toBe('Pre-orders: any product that is out of stock can be pre-ordered.')
    expect(setupPrompt({ preorder: 'NO' }, null)).toBe('Pre-orders: not taken.')
  })

  it('always knows the common-sense rules the setup no longer asks about, and takes orders in the chat', () => {
    const base = { conversation: { id: 'c1', thread_key: 't', customer_name: null, customer_phone: null, customer_address: null, linked_order_id: null },
      channel: { id: 'ch', platform: 'FACEBOOK' as const, name: 'Page', external_id: '1', page_id: null }, shop: { name: 'Sonar' },
      platform: { enabled: true, model: 'gemini-2.5-flash' },
      state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: null }, messages: [], examples: [] }
    const settings = { reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', shop_notes: '', handover_notes: '' }
    const withSetup = systemPrompt({ context: { ...base, delivery, settings: { ...settings, setup: { sells: 'Rings' } } } as AiContext,
      lang: 'EN', memory: {}, pending: null, now: new Date('2026-12-07T08:00:00Z') })
    const none = systemPrompt({ context: { ...base, delivery: null, settings } as AiContext, lang: 'EN', memory: {}, pending: null, now: new Date() })
    for (const text of [withSetup, none]) {
      expect(text).toContain('NEW ORDERS (allowed)')
      expect(text).toContain('COMMON SENSE')
      for (const rule of [
        '"Price koto?" or "dam koto?" without saying which product',
        'ask them to send a screenshot or the product\'s name',
        'Sold out: say plainly that it (or that size or colour) is out of stock right now',
        'Never take an order for something out of stock',
        'Prices are fixed.',
        'Never offer a discount yourself.',
        'Orders are taken here in the chat.',
        'answer from the product\'s own description, options and variants.',
        'If the product\'s own details do not say, do not guess',
        'put the wish in the order note',
        'Pre-orders: only for a product (or the size or colour asked) that is out of stock and that get_product marks pre_order: true',
        'then call request_preorder',
        'Never use prepare_order or place_order for a pre-order.',
        'Several items can go in one order',
        'the confirmation (order number, products, delivery charge, total, phone, address) goes to the customer for you',
        'never ask for them in your own words',
        'and the transaction ID (TrxID)',
        'call submit_payment_proof and say the team will check the payment and confirm',
        'Spam: call mark_spam (and write nothing) only when the chat is not a real customer',
        'Cancelling an order: take the request and call hand_over',
        'A late parcel, or the rider cannot reach them: look the order up (find_orders)',
        'A damaged or wrong item: ask for clear photos',
      ]) expect(text, rule).toContain(rule)
      // Orders are taken in the chat: it never sends customers off to order on a website (a product's link is only shared).
      expect(text).not.toMatch(/(order|buy) (it )?(on|from|through|via) (the|our|your) website/i)
    }
    expect(withSetup).toContain('SHOP SETUP')
    expect(withSetup).toContain('Free delivery on orders of ৳2,000 or more')
    expect(none).not.toContain('SHOP SETUP')
  })

  it('the product tool passes on the product\'s own description, for size, material and care questions', async () => {
    const requests: Array<Record<string, unknown>> = []
    const script = [
      { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'get_product', args: { product_id: 'p-ring' } }, thoughtSignature: 's' }] }, finishReason: 'STOP' }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: 'It is stainless steel, which usually does not rust.' }] }, finishReason: 'STOP' }] },
    ]
    const fetch = vi.fn(async (_u: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(script.shift()), { status: 200 })
    })
    const ring = { product_id: 'p-ring', name: 'Moon Ring', description: 'Stainless steel with 18k gold plating. Adjustable: fits sizes 6 to 9.',
      variants: [{ variant_id: 'v1', title: 'Gold', price: 1250, in_stock: true, available: 5 }], images: [] }
    const env = { preview: false, product: async () => ring, searchProducts: async () => [], catalogBrief: async () => [] } as unknown as ToolEnv
    const context = { conversation: { id: 'c1', thread_key: 't', customer_name: null, customer_phone: null, customer_address: null, linked_order_id: null },
      channel: { id: 'ch', platform: 'FACEBOOK', name: 'Page', external_id: '1', page_id: null }, shop: { name: 'Sonar' },
      settings: { reply_language: 'EN', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', shop_notes: '', handover_notes: '' },
      platform: { enabled: true, model: 'gemini-2.5-flash' },
      state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: null },
      messages: [{ id: 'm1', direction: 'IN', body: 'Is the Moon Ring water resistant?', attachments: [], transcript: null, created_at: new Date(Date.now() - 5000).toISOString(), auto_kind: null, staff: false }],
      examples: [] } as unknown as AiContext
    const turn = await runTurn(context, { env, gemini: { apiKey: 'k', model: 'gemini-2.5-flash', fetch }, deadline: Date.now() + 20_000 })
    expect(turn.text).toContain('stainless steel')
    const sent = JSON.stringify(requests[1])
    expect(sent).toContain('Stainless steel with 18k gold plating. Adjustable: fits sizes 6 to 9.')
    expect(sent).not.toContain('shop_says')
  })

  it('a pre-order: only for an out-of-stock product open to pre-orders; the chat goes to Pre-orders with the assistant\'s own words', async () => {
    const run = async (preOrder: boolean) => {
      const script = [
        { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'request_preorder', args: { product_id: 'p-ring', variant_id: 'v1', quantity: 1,
          customer_name: 'Nadia Rahman', phone: '01711000701', address: 'House 12, Road 5, Mirpur, Dhaka' } }, thoughtSignature: 's' }] }, finishReason: 'STOP' }] },
        { candidates: [{ content: { role: 'model', parts: [{ text: 'Done.' }] }, finishReason: 'STOP' }] },
      ]
      const fetch = vi.fn(async () => new Response(JSON.stringify(script.shift()), { status: 200 }))
      const ring = { product_id: 'p-ring', name: 'Moon Ring', variants: [{ variant_id: 'v1', title: 'Gold', price: 1250, in_stock: false, available: 0 }], images: [], pre_order: preOrder }
      const env = { preview: false, product: async () => ring, searchProducts: async () => [], catalogBrief: async () => [] } as unknown as ToolEnv
      const context = { conversation: { id: 'c1', thread_key: 't', customer_name: null, customer_phone: null, customer_address: null, linked_order_id: null },
        channel: { id: 'ch', platform: 'FACEBOOK', name: 'Page', external_id: '1', page_id: null }, shop: { name: 'Sonar' },
        settings: { reply_language: 'EN', can_take_orders: true, can_track_orders: true, can_change_orders: true, order_after: 'PENDING', shop_notes: '', handover_notes: '',
          handoff_message: 'Someone from our team will get back to you.', setup: { preorder: 'ALL', preorder_advance: '50% by bKash', preorder_days: '15 days' } },
        platform: { enabled: true, model: 'gemini-2.5-flash' },
        state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: null },
        messages: [{ id: 'm1', direction: 'IN', body: 'The Moon Ring is out of stock? I want to pre-order it.', attachments: [], transcript: null,
          created_at: new Date(Date.now() - 5000).toISOString(), auto_kind: null, staff: false }],
        examples: [] } as unknown as AiContext
      return runTurn(context, { env, gemini: { apiKey: 'k', model: 'gemini-2.5-flash', fetch }, deadline: Date.now() + 20_000 })
    }
    const open = await run(true)
    expect(open.route.queue).toBe('PREORDER')
    expect(open.route.intent).toBe('ORDER')
    expect(open.handoff).toBe(false)
    expect(open.state.preorder).toEqual({ item: 'Moon Ring (Gold) × 1', summary: 'Pre-order: Moon Ring (Gold) × 1. Nadia Rahman, 01711000701. House 12, Road 5, Mirpur, Dhaka.' })
    expect(open.text).toContain('Your preorder is with our team')
    expect(open.text).not.toContain('Someone from our team will get back to you')
    // The run log keeps the phone number and address out of the tool's arguments.
    expect(JSON.stringify(open.state.steps)).not.toContain('01711000701')

    const closed = await run(false)
    expect(closed.route.queue).toBeNull()
    expect(closed.state.preorder).toBeNull()
    expect(JSON.stringify(closed.state.steps)).toContain('does not take pre-orders for this product')
  })
})
