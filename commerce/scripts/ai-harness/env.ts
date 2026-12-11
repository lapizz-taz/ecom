/**
 * The AI agent test harness: a store snapshot as the agent's tools see it (11 Dec 2026, after the prompt leak on Sonar).
 *
 * The snapshot is what production's own database functions return for one store (ai_product for every product,
 * ai_catalog_brief, the published training, the delivery zones, the website from _ai_store_website). Export it with
 * `scripts/ai-harness/export-store.sql` (read only, as the system, no customer data) and keep it outside the repo.
 * Nothing here reaches a customer: orders, changes and tickets are kept in memory.
 */
import type { AiContext, BriefItem, CatalogHit, FindResult, OrderJson, Pending, ProductDetail, Quote, ToolEnv } from '../../supabase/functions/_shared/ai/types.ts'

export interface StoreSnapshot {
  shop_name: string
  model: string
  website: AiContext['website']
  contact: AiContext['contact']
  business: AiContext['business']
  delivery: { zones: Array<{ id: string; name: string; districts: string[]; areas: string[]; charge: number; return_charge: number; estimated_days: string | null; is_default: boolean; sort_order: number }>; free_over: number }
  settings: Record<string, unknown>
  published: { number: number; name: string; settings: Record<string, unknown> | null; examples: Array<{ id?: string; customer: string; reply: string; note?: string | null }>; documents: Array<{ id: string; title: string; body: string }>; product_map: Array<{ name: string; words?: string[]; product_ids?: string[] }> } | null
  catalog_brief: BriefItem[]
  products: ProductDetail[]
}

/** Words customers use for a kind (English, Banglish, Bangla): enough for the harness's catalog search. */
const KINDS: Record<string, string[]> = {
  ring: ['ring', 'rings', 'angti', 'aংটি', 'আংটি'],
  bracelet: ['bracelet', 'bracelets', 'braslet', 'brecelet', 'ব্রেসলেট'],
  necklace: ['necklace', 'necklaces', 'chain', 'mala', 'pendant', 'নেকলেস', 'মালা', 'লকেট'],
  bangle: ['bangle', 'bangles', 'churi', 'chudi', 'চুড়ি', 'বালা', 'cuff'],
}
const norm = (s: string) => s.toLowerCase().normalize('NFC')

export interface Recorded { orders: OrderJson[]; tickets: Array<{ kind: string; summary: string; order: string | null }>; changes: Pending[]; cancels: string[] }

export function storeEnv(snap: StoreSnapshot, over: { outOfStock?: string[] } = {}): ToolEnv & { recorded: Recorded } {
  const products = snap.products.map((p) => over.outOfStock?.includes(p.name)
    ? { ...p, variants: p.variants.map((v) => ({ ...v, in_stock: false, available: 0 })) } : p)
  const byId = new Map(products.map((p) => [p.product_id, p]))
  const variant = (id: string) => { for (const p of products) { const v = p.variants.find((x) => x.variant_id === id); if (v) return { p, v } } return null }
  const recorded: Recorded = { orders: [], tickets: [], changes: [], cancels: [] }
  const hit = (p: ProductDetail): CatalogHit => {
    const prices = p.variants.map((v) => Number(v.price))
    const compare = Math.max(0, ...p.variants.map((v) => Number(v.compare_at_price ?? 0)))
    return { product_id: p.product_id, name: p.name, category: p.category ?? null, price_min: Math.min(...prices), price_max: Math.max(...prices),
      in_stock: p.variants.some((v) => v.in_stock), variants: p.variants.length, image_url: p.images[0] ?? null,
      compare_at: compare > Math.min(...prices) ? compare : null, link: p.link ?? null }
  }
  const search = (q: string, limit: number) => {
    const words = norm(q).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1)
    const wanted = words.flatMap((w) => Object.entries(KINDS).filter(([, ws]) => ws.includes(w)).map(([k]) => k))
    const scored = products.map((p) => {
      const hay = norm(`${p.name} ${p.category ?? ''}`)
      let s = 0
      for (const w of words) if (hay.includes(w)) s += 2
      for (const k of wanted) if (hay.includes(k) || hay.includes(k === 'necklace' ? 'pendant' : k)) s += 3
      return { p, s }
    }).filter((x) => x.s > 0 || !words.length).sort((a, b) => b.s - a.s || Number(b.p.variants.some((v) => v.in_stock)) - Number(a.p.variants.some((v) => v.in_stock)))
    return scored.slice(0, limit).map((x) => hit(x.p))
  }
  const zoneFor = (district: string | null) => {
    const d = norm(district ?? '')
    return snap.delivery.zones.find((z) => d && z.districts.some((x) => norm(x) === d)) ?? snap.delivery.zones.find((z) => z.is_default) ?? snap.delivery.zones[0]
  }
  const quote = async (items: NonNullable<Pending['items']>, district: string | null): Promise<Quote> => {
    const lines = items.map((i) => {
      const found = variant(i.variant_id)
      const unit = Number(found?.v.price ?? 0)
      return { variant_id: i.variant_id, product_id: found?.p.product_id ?? '', name: found?.p.name ?? 'Unknown', variant: found && found.v.title !== 'Default' ? found.v.title : null,
        quantity: i.quantity, unit_price: unit, line_total: unit * i.quantity, available: found?.v.available ?? null }
    })
    const subtotal = lines.reduce((t, l) => t + l.line_total, 0)
    const zone = district ? zoneFor(district) : null
    const delivery = zone ? (snap.delivery.free_over > 0 && subtotal >= snap.delivery.free_over ? 0 : Number(zone.charge)) : 0
    const stock_errors = lines.filter((l) => !variant(l.variant_id)?.v.in_stock || (l.available != null && l.available < l.quantity))
      .map((l) => ({ variant_id: l.variant_id, code: 'OUT_OF_STOCK', message: `${l.name} is out of stock`, available: l.available ?? 0 }))
    return { lines, subtotal, discount: 0, delivery_charge: delivery, total: subtotal + delivery, delivery_zone: zone?.name ?? null, estimated_days: zone?.estimated_days ?? null, stock_errors, coupon: null }
  }
  const orderJson = (p: Pending, n: number): OrderJson => ({
    id: `test-${n}`, number: `TEST-${1000 + n}`, placed_at: new Date().toISOString(), stage: 'PENDING', status: 'PROCESSING',
    customer_name: p.customer?.name ?? 'Customer', phone_last_digits: (p.customer?.phone ?? '').slice(-3), address: p.customer?.address ?? '', district: p.customer?.district ?? null,
    items: (p.items ?? []).map((i) => { const f = variant(i.variant_id); const u = Number(f?.v.price ?? 0); return { variant_id: i.variant_id, name: f?.p.name ?? '', variant: null, quantity: i.quantity, unit_price: u, line_total: u * i.quantity } }),
    subtotal: p.totals?.subtotal ?? p.total, discount: 0, delivery_charge: p.totals?.delivery_charge ?? 0, total: p.total, paid: 0, cod_amount: p.total, shipment: null, last_update: null, lock: null,
  })
  return {
    preview: true,
    recorded,
    searchProducts: async (q, limit) => search(q, limit),
    product: async (id) => byId.get(id) ?? null,
    products: async (ids) => ids.map((id) => byId.get(id) ?? null),
    catalogBrief: async () => snap.catalog_brief,
    quote: async (items, district) => quote(items, district),
    findOrders: async (num, phone): Promise<FindResult> => {
      const orders = recorded.orders.filter((o) => (!num || o.number === num) && (!phone || phone.endsWith(o.phone_last_digits)))
      return { verified_by: orders.length ? 'THREAD' : null, orders, needs: orders.length ? [] : ['order_number', 'phone'] }
    },
    placeOrder: async (p) => {
      const o = orderJson(p, recorded.orders.length + 1)
      recorded.orders.push(o)
      return { order_id: o.id, order_number: o.number, total: o.total, delivery_charge: o.delivery_charge, status: 'PENDING', new: true, preview: true }
    },
    applyChange: async (p) => {
      recorded.changes.push(p)
      const o = recorded.orders.find((x) => x.number === p.order_number) ?? recorded.orders[0]
      if (!o) throw new Error('NOT_FOUND: order not found')
      return { ...o, total: p.total }
    },
    cancelOrder: async (id) => {
      const o = recorded.orders.find((x) => x.id === id)
      if (!o) throw new Error('NOT_FOUND: order not found')
      recorded.cancels.push(id)
      return { ...o, stage: 'CANCELLED', status: 'CANCELLED' }
    },
    createTicket: async (kind, summary, order) => { recorded.tickets.push({ kind, summary, order }); return { id: 't1', number: 1001, kind, status: 'OPEN', new: recorded.tickets.length === 1 } },
    image: async () => null,
    customerMedia: async () => null,
    linkedPhotos: async () => [],
    variantImages: async () => ({}),
  }
}

/** The context the live engine builds for a chat (runner.ts: the same fields), from the snapshot. */
export function storeContext(snap: StoreSnapshot, over: Partial<AiContext> = {}, settings: Record<string, unknown> = {}): AiContext {
  const pub = snap.published?.settings ?? {}
  const s = { ...snap.settings, ...pub, ...settings } as Record<string, unknown>
  return {
    business: snap.business ?? null, contact: snap.contact ?? null, website: snap.website ?? null,
    conversation: { id: 'harness', thread_key: 'harness', customer_name: 'Test customer', customer_phone: null, customer_address: null, linked_order_id: null },
    channel: { id: 'harness', platform: 'FACEBOOK', name: snap.shop_name, external_id: '0', page_id: null },
    shop: { name: snap.shop_name },
    settings: {
      reply_language: (s.reply_language as 'AUTO') ?? 'AUTO', can_take_orders: s.can_take_orders !== false, can_track_orders: s.can_track_orders !== false,
      can_change_orders: s.can_change_orders !== false, order_after: (s.order_after as 'PENDING') ?? 'PENDING',
      shop_notes: String(s.shop_notes ?? ''), handover_notes: String(s.handover_notes ?? ''), handoff_message: String(s.handoff_message ?? ''),
      greeting: typeof s.greeting === 'string' ? s.greeting : null,
      products: s.products && typeof s.products === 'object' ? s.products as AiContext['settings']['products'] : null,
      config: s.config && typeof s.config === 'object' ? s.config as AiContext['settings']['config'] : null,
      setup: (s.knowledge as AiContext['settings']['setup']) ?? {},
    },
    training: { number: snap.published?.number ?? null, name: snap.published?.name ?? 'Published' },
    delivery: { zones: snap.delivery.zones as unknown as NonNullable<AiContext['delivery']>['zones'], free_over: snap.delivery.free_over },
    platform: { enabled: true, model: snap.model },
    state: { memory: {}, pending: null, language: null, verified_order_ids: [], answered_until: null },
    messages: [],
    examples: (snap.published?.examples ?? []).map((e) => ({ id: e.id, customer: e.customer, reply: e.reply, note: e.note ?? null })),
    documents: snap.published?.documents ?? [],
    product_map: (snap.published?.product_map ?? []).map((g) => ({ name: g.name, words: (g.words ?? []).slice(0, 6), count: (g.product_ids ?? []).length })),
    ...over,
  }
}
