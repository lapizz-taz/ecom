// A practice chat for an AI model before it answers customers (Super Admin → AI models, when a key or a model is
// saved). The same engine, instructions and tools as a real chat, on a shop that exists only here: the team showed a
// gold bracelet, the customer asked for the silver one, the model takes over and is asked for "its picture". A model
// that can carry a chat on sends the silver one's own photo, once. One that cannot (it reads no history, calls no
// tools, sends the gold photo or nothing) is saved but not switched on, and the owner is told what it did: the models
// already answering stay as they are. Nothing leaves this function but the model's own requests.
import { runTurn } from './engine.ts'
import type { GeminiFetch, ProviderCall } from './gemini.ts'
import type { AiContext, AiMessage, CatalogHit, ProductDetail, ToolEnv } from './types.ts'

const PRODUCT = 'practice-bracelet'
const GOLD = { variant_id: 'practice-gold', image: 'https://example.com/practice/leaf-bracelet-gold.jpg' }
const SILVER = { variant_id: 'practice-silver', image: 'https://example.com/practice/leaf-bracelet-silver.jpg' }

const detail: ProductDetail = {
  product_id: PRODUCT, name: 'Leaf Bracelet', category: 'Bracelets', description: 'Stainless steel, tarnish free. Comes in gold and silver.',
  option_names: ['Colour'], shipping_note: null, link: null, images: [GOLD.image, SILVER.image],
  variants: [
    { variant_id: GOLD.variant_id, title: 'Gold', color: 'Gold', price: 690, in_stock: true, available: 8 },
    { variant_id: SILVER.variant_id, title: 'Silver', color: 'Silver', price: 650, in_stock: true, available: 5 },
  ],
}
const hit: CatalogHit = { product_id: PRODUCT, name: 'Leaf Bracelet', category: 'Bracelets', price_min: 650, price_max: 690, in_stock: true, variants: 2, image_url: GOLD.image }

/** The tools on the practice shop: one product in two colours, each with its own photo. Nothing is saved or sent. */
function practiceEnv(): ToolEnv {
  const none = async () => { throw new Error('Not part of the practice chat') }
  return {
    preview: true,
    searchProducts: async () => [hit],
    product: async (id) => (id === PRODUCT ? detail : null),
    products: async (ids) => ids.map((id) => (id === PRODUCT ? detail : null)),
    catalogBrief: async () => [{ product_id: PRODUCT, name: 'Leaf Bracelet', category: 'Bracelets', image_url: GOLD.image }],
    variantImages: async () => ({ [GOLD.variant_id]: GOLD.image, [SILVER.variant_id]: SILVER.image }),
    quote: none, findOrders: async () => ({ verified_by: null, orders: [], needs: [] }), placeOrder: none, applyChange: none,
    createTicket: async (kind) => ({ id: 'practice', number: 'PRACTICE', kind, status: 'OPEN', new: true }),
    image: async () => null, customerMedia: async () => null,
  }
}

/** The practice chat so far: started by the team, the customer's correction, then the question the model answers. */
export function practiceContext(now = new Date()): AiContext {
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString()
  const m = (id: string, direction: 'IN' | 'OUT', body: string, ago: number, extra: Partial<AiMessage> = {}): AiMessage =>
    ({ id, direction, body, attachments: [], transcript: null, created_at: at(ago), auto_kind: null, staff: direction === 'OUT', ...extra })
  const messages: AiMessage[] = [
    m('p1', 'IN', 'Bracelet ache?', 9),
    m('p2', 'OUT', 'Leaf Bracelet\nPrice: ৳690', 8, { attachments: [{ type: 'image', product_id: PRODUCT, name: 'Leaf Bracelet (Gold)' }] }),
    m('p3', 'IN', 'silver ta chai', 6),
    m('p4', 'OUT', 'Ji apu, silver o ache. Dam ৳650.', 5),
    m('p5', 'IN', 'etar pic dao', 1),
  ]
  return {
    conversation: { id: 'practice', thread_key: 'practice', customer_name: 'Practice customer', customer_phone: null, customer_address: null, linked_order_id: null },
    channel: { id: 'practice', platform: 'FACEBOOK', name: 'Practice', external_id: '0', page_id: null },
    shop: { name: 'Practice Shop' },
    settings: { reply_language: 'AUTO', can_take_orders: true, can_track_orders: true, can_change_orders: false, order_after: 'PENDING', shop_notes: '', handover_notes: '',
      greeting: null, products: null, setup: {} },
    platform: { enabled: true, model: 'practice' },
    state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: at(5) },
    messages, examples: [], documents: [], product_map: [{ name: 'Bracelet', words: ['bracelet', 'churi'], count: 1 }],
  }
}

export type PracticeResult = { ok: true } | { ok: false; error: string }

/** Runs the practice chat with one provider's model (no fallback: this model itself must manage). */
export async function practiceChat(call: ProviderCall, f?: GeminiFetch, timeoutMs = 25_000): Promise<PracticeResult> {
  let turn
  try {
    turn = await runTurn(practiceContext(), { env: practiceEnv(), gemini: { ...call, fallbacks: [], fetch: f }, deadline: Date.now() + timeoutMs })
  } catch (e) {
    return { ok: false, error: `In a practice chat the model did not answer: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}` }
  }
  const cards = turn.outgoing.flatMap((o) => (o.kind === 'cards' ? o.cards : []))
  if (cards.length === 1 && cards[0].image_url === SILVER.image) return { ok: true }
  const did = cards.some((c) => c.image_url === GOLD.image) ? 'it sent the gold one\'s photo'
    : cards.length > 1 ? `it sent ${cards.length} photos`
    : turn.handoff ? 'it handed the chat to the team instead'
    : turn.text.trim() ? `it only wrote "${turn.text.trim().replace(/\s+/g, ' ').slice(0, 120)}"` : 'it sent nothing'
  return { ok: false, error: `In a practice chat the team showed a gold bracelet, the customer asked for the silver one and then for its picture. The model should send the silver one's photo, once; ${did}.` }
}
