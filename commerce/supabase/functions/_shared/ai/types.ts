// Shapes shared by the assistant's engine, tools and preview.
import type { AgentConfig } from './behaviour.ts'
import type { Lang, ReplySetting } from './language.ts'
import type { DeliveryFacts, SetupKnowledge } from './setup.ts'
import type { Totals } from './summary.ts'

export type Platform = 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP' | 'WEB'

export interface AiAttachment { type: string; url?: string; media_id?: string; mime?: string; name?: string; caption?: string; product_id?: string }

export interface AiMessage {
  id: string
  direction: 'IN' | 'OUT'
  body: string | null
  attachments: AiAttachment[]
  transcript: string | null
  created_at: string
  auto_kind: string | null
  staff: boolean
  /** The message this one answers (Messenger's and WhatsApp's reply to a message). */
  reply_to?: string | null
}

export interface PendingItem { variant_id: string; quantity: number }
export interface Pending {
  id: string
  kind: 'NEW_ORDER' | 'CHANGE_ORDER'
  items?: PendingItem[]
  customer?: { name: string; phone: string; address: string; district?: string | null; area?: string | null }
  order_id?: string
  order_number?: string
  changes?: Record<string, string | number>
  /** A note the customer asked for on a new order. */
  note?: string
  /** The coupon code the customer gave (checked when the summary was made, and again when the order is placed). */
  coupon?: string
  total: number
  summary: string
  /** The summary's own numbers (products, delivery charge, total), for the confirmation once they say yes. */
  totals?: Totals
  /** The delivery area's working days ("1-2"), for the confirmation. */
  days?: string | null
  /** A change: the order's products as they were before it (name and quantity), so the customer hears "from 1 to 2". */
  before?: Array<{ name: string; variant?: string | null; quantity: number }>
  created_at: string
  /** When the summary reached the customer (set once the reply is sent). */
  presented_at?: string | null
}

export interface PhotoMatch { product_id: string; name: string; confidence: number }
export interface Memory {
  /**
   * When this chat session started: the customer's first message after 12 hours without one from them. What is
   * remembered belongs to that session; a later session starts with nothing remembered (the transcript stays for staff).
   */
  session?: string
  /** The product the conversation is about ("etar price", "silver ta nibo"), with the colour or size chosen when one is. */
  focus?: { product_id: string; name: string; variant_id?: string; variant?: string }
  /** What each customer photo was matched to, by message id. */
  photos?: Record<string, PhotoMatch[]>
  /** The order last placed in this chat; `key` (its products and quantities) and `at` keep the same order from being started again by a question about it. */
  last_order?: { id: string; number: string; total: number; key?: string; at?: string }
  /**
   * The name, mobile and address the customer gave for an order in this chat (the owner, 12 Dec 2026: "yes, the same
   * address" got the three questions again). Used for what the model leaves out of the next order; the summary shows them
   * and nothing is ordered before the customer's yes. Kept when a new 12-hour session starts.
   */
  customer?: { name?: string; phone?: string; address?: string }
  /** The customer was asked which product their photo shows (it matched none with confidence): the message id of that photo. A second photo nobody can place goes to the team. */
  photo_asked?: string
  /** The customer was asked for the ticket's details (photos, order number, mobile, what they want) at this time: asked once, then the ticket opens with what there is. */
  ticket_asked?: string
  /** Set by the database when the store's hand-over time passed with no answer from the team: the assistant answers again (once). */
  resumed?: string
  /** Set by the database while Meta held the Page and this chat waited (from when): the next answer begins with a short sorry for the wait (once). */
  held?: string
  /** The products the order details were last asked for (variant and quantity): the same ask is not introduced twice. */
  asked_for?: string
  /** What the customer last asked to see ("silver bracelet, under ৳600"), so a follow-up keeps the preferences. */
  browse?: { query: string; kind: string | null; words: string[]; extra: string[]; min?: number | null; max?: number | null; at: string; offered?: boolean; all?: boolean
    /** The products already shown of it, and how many are left ("aro dekhan" gives the next ones). */
    shown?: string[]; left?: number
    /** Some of those left were on their way when the customer wrote again, and were not sent (said once, in the next answer). */
    cut?: boolean }
}

/** The ad, post or link the chat came from (Meta's referral), with the ad's own words when the store's ads are synced. */
export interface AdContext {
  source: 'AD' | 'POST' | 'LINK' | 'PRODUCT' | 'OTHER'
  ad_id?: string
  post_id?: string
  product_id?: string
  ref?: string
  title?: string
  body?: string
  photo_url?: string
  video_url?: string
  source_url?: string
  at?: string
  ad_name?: string
  ad_text?: string
  post_caption?: string
  post_image_url?: string
}

export interface AiContext {
  /** A store that sells services: its services, opening hours and booking rules (null for one that only sells products). */
  business?: import('./services.ts').BusinessInfo | null
  /** How customers reach the business (Business Settings): told to a customer who asks. */
  contact?: { website?: string; phone?: string; email?: string; address?: string } | null
  /** The website where the shop's customers buy, from its own connection (its own store's domain, Shopify or
   *  WooCommerce); null when it sells without one. Never made up. */
  website?: { url: string; platform: 'OWN' | 'SHOPIFY' | 'WOOCOMMERCE' } | null
  conversation: { id: string; thread_key: string; customer_name: string | null; customer_phone: string | null; customer_address: string | null; linked_order_id: string | null }
  /** Where the chat came from, when Meta said (an ad, a post, a link). */
  ad?: AdContext | null
  channel: { id: string; platform: Platform; name: string; external_id: string; page_id: string | null; status?: string }
  shop: { name: string }
  settings: {
    reply_language: ReplySetting; can_take_orders: boolean; can_track_orders: boolean; can_change_orders: boolean
    order_after: 'PENDING' | 'CONFIRM'; shop_notes: string; handover_notes: string
    /** What the customer gets when the assistant hands the chat to the team (the store's own words). */
    handoff_message?: string
    /** The store's greeting, sent at the start of a chat (none: the assistant greets in its own words). */
    greeting?: string | null
    /** How the shop wants the agent to behave (AI Trainer → Behaviour and rules). */
    config?: AgentConfig | null
    /** The store's answers to the setup (delivery, payment, returns, order updates, …). */
    setup?: SetupKnowledge
    /**
     * How products are shown (AI assistant → Settings → Showing products): {show: 0 (all) | 3 | 5 | 10 at a time, link,
     * feature, out_of_stock, send}. None saved: every product, each with its feature and link, those out of stock too.
     * `send` (12 Dec 2026, error #17765): how several products go on Messenger and Instagram, see ProductSend.
     */
    products?: { show?: number; link?: boolean; feature?: boolean; out_of_stock?: boolean; send?: ProductSend } | null
  }
  /** The store's delivery areas and free-delivery offer (its delivery settings). */
  delivery?: DeliveryFacts | null
  platform: { enabled: boolean; model: string; provider?: 'GEMINI' | 'OPENAI' }
  state: { memory: Memory; pending: Pending | null; language: Lang | null; verified_order_ids: string[]; answered_until: string | null; queue?: string | null
    /** When the team took this chat out of Spam (SQL 22); the assistant never moves it back. */
    spam_cleared_at?: string | null }
  /** The training version this chat is answered from (none before a store's first version, or in a draft test). */
  training?: { version_id?: string; number: number | null; name: string } | null
  messages: AiMessage[]
  /** The team's approved answers, newest first. */
  examples: Array<{ id?: string; customer: string; reply: string; note?: string | null }>
  /** The shop's own documents (Knowledge files): FAQs, policies, size guides. */
  documents?: Array<{ id?: string; title: string; body: string }>
  /** The passages of those documents picked for this answer (set by the engine). */
  passages?: Array<{ doc: string; heading: string | null; text: string }>
  /** What the shop sells, from the AI Product Map: each group with a few words customers use and how many products. */
  product_map?: Array<{ name: string; words: string[]; count: number }>
  /** The shop's products by name and category, for a shop with no AI Product Map (set by the engine). */
  catalog?: string[]
}

export interface InlineMedia { mime: string; data: string }

/** A product as a card: its photo, name and selling price, and its page where customers buy. */
export interface ProductCard { product_id: string; title: string; subtitle: string; image_url: string | null; url: string | null; feature?: string | null }

export type Outgoing = { kind: 'text'; text: string } | { kind: 'image'; url: string; caption?: string } | { kind: 'cards'; cards: ProductCard[] }

export interface Step { tool: string; args?: Record<string, unknown>; result?: string; note?: string; ms?: number; error?: string }

export interface CatalogHit {
  product_id: string; name: string; category?: string | null; price_min: number; price_max: number; in_stock: boolean; variants: number; image_url: string | null
  /** The AI Product Map group the search found it in (the shop's own grouping). */
  group?: string | null
  /** The old price when it is on sale (the highest compare-at above a variant's price). */
  compare_at?: number | null
  /** Its page where customers buy (the store's own website, or its Shopify or WooCommerce page); none with no website. */
  link?: string | null
}
export interface ProductVariant { variant_id: string; title: string; size?: string | null; color?: string | null; options?: unknown; price: number; compare_at_price?: number | null; in_stock: boolean; available?: number | null }
export interface ProductDetail { product_id: string; name: string; category?: string | null; description?: string | null; option_names?: unknown; shipping_note?: string | null; variants: ProductVariant[]; images: string[]; pre_order?: boolean; link?: string | null }
export interface BriefItem {
  product_id: string; name: string; category?: string | null; brand?: string | null; tags?: string[] | null; caption?: string | null; image_url: string | null
  /** What the customers' photos linked to it show (Train AI). */
  linked?: string[] | null
}
export interface QuoteLine { variant_id: string; product_id: string; name: string; variant: string | null; quantity: number; unit_price: number; line_total: number; available?: number | null }
export interface QuoteCoupon { code: string; valid: boolean; message: string | null; reason?: string | null; discount: number; delivery_discount: number }
export interface Quote { lines: QuoteLine[]; subtotal: number; discount: number; delivery_charge: number; total: number; delivery_zone?: string | null; estimated_days?: string | null; stock_errors: Array<{ variant_id: string; code: string; message: string; available?: number }>; coupon?: QuoteCoupon | null }

export interface OrderJson {
  id: string; number: string; web_number?: string | null; store_number?: string | null; placed_at: string; stage: string; status: string
  customer_name: string; phone_last_digits: string; address: string; district?: string | null
  items: Array<{ variant_id: string | null; name: string; variant: string | null; quantity: number; unit_price: number; line_total: number }>
  subtotal: number; discount: number; delivery_charge: number; total: number; paid: number; cod_amount: number | null
  shipment: { courier?: string | null; tracking_number?: string | null; tracking_url?: string | null; status?: string | null } | null
  last_update: { message?: string | null; status?: string | null; at?: string | null } | null
  lock: string | null
  /** Found by a mobile number alone (SQL 9): for its status only, no name or address, and no proof for a change. */
  status_only?: boolean
}
export interface FindResult { verified_by: string | null; orders: OrderJson[]; needs: string[] }
export interface PlaceResult { order_id: string; order_number: string; total: number; delivery_charge?: number; status: string; new: boolean; preview?: boolean }
export interface TicketResult { id: string; number: number | string; kind: string; status?: string; new: boolean }

/** What the customer wants for a reported problem (Tickets, SQL 70). */
export type TicketWants = 'REFUND' | 'REPLACEMENT' | 'EXCHANGE' | 'RETURN' | 'REPAIR' | 'INFO' | 'OTHER'
/** The details a ticket carries beside its summary: what the customer wants, their mobile, the product, their photos. */
export interface TicketDetails { wants?: TicketWants | null; wants_note?: string | null; phone?: string | null; product?: string | null; photo_message_ids?: string[] }
/** How the shop wants tickets opened (Tickets → How the AI opens tickets): what to collect first and its own instructions. */
export interface TicketRules { collect: { photos: boolean; order_number: boolean; phone: boolean; wants: boolean }; instructions: string }

/** What the tools reach: the database (live, as the service; or preview, as the staff member) and media. */
export interface ToolEnv {
  preview: boolean
  searchProducts(query: string, limit: number): Promise<CatalogHit[]>
  product(id: string): Promise<ProductDetail | null>
  /** Several products in one call, in the order asked (null for one not for sale); without it they are read one by one. */
  products?(ids: string[]): Promise<Array<ProductDetail | null>>
  catalogBrief(): Promise<BriefItem[]>
  quote(items: PendingItem[], district: string | null, area: string | null, phone: string | null, coupon?: string | null): Promise<Quote>
  findOrders(orderNumber: string | null, phone: string | null): Promise<FindResult>
  placeOrder(pending: Pending): Promise<PlaceResult>
  applyChange(pending: Pending): Promise<OrderJson>
  /** Adds the customer's note to one of their orders at once (SQL 25); missing before SQL 25 is run. */
  addNote?(orderId: string, note: string): Promise<OrderJson>
  /** Cancels an order the customer proved is theirs, while it is pending and never printed (ORDER_LOCKED otherwise). */
  cancelOrder?(orderId: string, words: string): Promise<OrderJson>
  /** Opens a ticket for the team (or adds to this conversation's open one). */
  createTicket(kind: string, summary: string, orderNumber: string | null, details?: TicketDetails): Promise<TicketResult>
  /** The shop's rules for opening tickets (none on an older database: every detail asked, no instructions). */
  ticketRules?(): Promise<TicketRules | null>
  /** A product photo, small, for comparing with a customer's photo. */
  image(url: string): Promise<InlineMedia | null>
  /** The photo (or voice note) a customer sent in a message. */
  customerMedia(message: AiMessage): Promise<InlineMedia | null>
  /** Customers' photos the team linked to these products (Train AI), up to two each. */
  linkedPhotos?(productIds: string[]): Promise<Array<{ product_id: string; mime: string; data: string; variant_id?: string | null; variant?: string | null; notes?: string | null }>>
  /** Each variant's own photo for one product ({variant_id: url}); none for a variant without one. */
  variantImages?(productId: string): Promise<Record<string, string>>
  /** Bookings (a store that sells services): the free times of a day, a booking for this chat, its bookings, a change to one. */
  slots?(serviceId: string, day: string): Promise<import('./services.ts').DaySlots>
  book?(serviceId: string, local: string, name: string, phone: string, note: string | null): Promise<import('./services.ts').BookResult>
  bookings?(): Promise<Array<import('./services.ts').BookingJson>>
  changeBooking?(bookingId: string, action: 'CANCEL' | 'RESCHEDULE', local: string | null, reason: string | null): Promise<import('./services.ts').BookResult>
}

/**
 * How several products are sent (AI Controls → Showing products): CAROUSEL, up to 10 in one swipeable message on
 * Messenger and Instagram; ONE_BY_ONE, every product as its own photo then its words (never a carousel or a list); or
 * CAROUSEL_LIMIT (the default, kept as the saved name), a carousel too: the safety limit it carried was taken out on 14 Dec 2026.
 */
export type ProductSend = 'CAROUSEL' | 'ONE_BY_ONE' | 'CAROUSEL_LIMIT' | 'SMART'
