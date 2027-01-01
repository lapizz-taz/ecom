// The tools Gemini may call, and the rules the code enforces whatever the model says:
//   • prices, stock and totals come from the catalog and the store's own pricing (ai_quote, as New Order);
//   • an order is placed only from a summary the customer already saw, after a NEW message from them that says yes
//     (their words must be in that message), and only once (the summary's id is the order's idempotency key);
//   • tracking and changes only for orders the customer proved are theirs (ai_find_orders);
//   • a change only while the order is pending and its label was never printed (checked again, row locked, when
//     it is applied).
import { placeFromAddress } from '../bd-places.ts'
import { type BrowsePage, browseMemory, browsePage, budgetIn, cardOf, colourCount, matchingHits, MAX_CARDS, noMatchText, type ProductQuestion, productQuestion, questionOf, showProducts, variantCard, variantColour } from './availability.ts'
import { isYes, quantityWritten } from './confirm.ts'
import type { FunctionDeclaration } from './gemini.ts'
import { fromBanglaDigits, type Lang, taka } from './language.ts'
import { TICKET_KINDS, type TicketKind } from './routing.ts'
import { cancelledText, changedConfirmation, changeSummary, confirmingLine, photoAskText, detailsAsk, detailsAsked, droppedText, lockReason, type MissingDetails, noteAddedText, noteOnOrderText, orderSummary, placedConfirmation, statusLine, type Totals } from './summary.ts'
import { notFoundText, onNumber, phonesIn } from './tracking.ts'
import type { AiContext, AiMessage, BriefItem, CatalogHit, InlineMedia, Memory, OrderJson, Outgoing, Pending, PendingItem, ProductCard, Quote, Step, TicketDetails, TicketRules, TicketWants, ToolEnv } from './types.ts'
import { runServiceTool, SERVICE_TOOLS, serviceNote, takesBookings } from './services.ts'
import { type GeminiCtx, matchPhoto } from './vision.ts'

export const TICKET_WANTS: TicketWants[] = ['REFUND', 'REPLACEMENT', 'EXCHANGE', 'RETURN', 'REPAIR', 'INFO', 'OTHER']

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required })
const str = (description: string) => ({ type: 'string', description })
const items = {
  type: 'array', description: 'Products with their exact variant_id (from get_product) and quantity',
  items: obj({ variant_id: str('variant_id from get_product'), quantity: { type: 'integer', description: 'How many (1 or more)' } }, ['variant_id', 'quantity']),
}

export const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  { name: 'search_products', description: 'Look products up by words (English works best: "silver ring", "red saree", "earring") when you need facts about them: prices, stock, which ones exist. It shows the customer nothing; to show them products call send_product_photos.',
    parameters: obj({ query: str('What to look for') }, ['query']) },
  { name: 'get_product', description: 'One product with every variant (size, color…), its price and stock. Call it before quoting a price or taking an order.',
    parameters: obj({ product_id: str('product_id from search_products or match_photo') }, ['product_id']) },
  { name: 'match_photo', description: 'Match a photo or screenshot the customer sent (or the photo of the ad the chat started from) against the shop\'s products.',
    parameters: obj({ message: str('The message number of the photo, like "m3", or "ad" for the ad\'s photo') }, ['message']) },
  { name: 'send_product_photos', description: 'Show the customer products. This is the only way products are shown: each one goes as its photo with its name, price and details, and the question which one they want to order is added after them, so you write none of that. Call it whenever the customer wants to see products, asks what the shop has, asks whether it has a kind of product or what that kind costs, or asks for pictures, in any language, wording or spelling. Only when the customer\'s latest messages ask for it: never because products were shown or discussed earlier. Give query for one kind (every one of it goes, never a few), all: true for the whole shop (only when they ask to see everything), more: true for the next ones after those already shown, or product_ids for particular products (the look-alikes of their photo, products they named, the one being discussed). Call it last: after it you write nothing more. Never say photos were sent without calling it.',
    parameters: obj({
      query: str('The kind of product in English, with a colour or metal if they said one ("bracelet", "silver ring", "saree")'),
      all: { type: 'boolean', description: 'true only when they ask, in their own words, to see every product the shop sells, of every kind. Not when they just want "something" or ask what the shop has: then ask which kind. And not "show all", "sob dekhan", "all pic" after they named a kind or you showed one: that means all of THAT kind, so give query with the kind' },
      sure: { type: 'boolean', description: 'Only with all: true, after this tool asked you to check: true when the customer\'s own words ask for every product of the shop, not all of one kind' },
      more: { type: 'boolean', description: 'true when they want the next ones of what you last showed ("aro dekhan", "more", "baki gula")' },
      max_price: { type: 'number', description: 'Their budget in taka, when they gave one ("600 er moddhe" → 600)' },
      min_price: { type: 'number', description: 'The least they want to pay in taka, when they said so ("1000 er upore" → 1000)' },
      product_ids: { type: 'array', items: { type: 'string' }, description: 'product_id of each, only for particular products' },
      variant_id: str('With one product_id: the variant_id (from get_product) of the colour or size the customer chose, so that colour\'s own photo goes. Leave it out when they chose none'),
      message: str('What to tell the customer before the photos, in their language: your answer to anything else they asked in the same messages. Leave it empty when showing the products is the whole answer. Never an introduction to the photos, a list of the products, their prices or "which one?"'),
    }) },
  { name: 'quote', description: 'Price check: subtotal, delivery charge and total for products, without making an order. Give the address when known (the delivery charge depends on it), and the coupon code if the customer gave one (it says whether the code works).',
    parameters: obj({ items, address: str('Delivery address, if known'), coupon_code: str('A coupon or promo code the customer gave (optional)') }, ['items']) },
  { name: 'prepare_order', description: 'Make the order summary for the customer to confirm. Call it as soon as the customer has chosen what to order, with whatever details you have: the quantity is 1 unless they gave a number (never ask how many). It returns the summary, or the question for the details still missing; either goes to the customer for you exactly as written, so write nothing yourself and call no other tool after it.',
    parameters: obj({ items, customer_name: str('Full name, as the customer wrote it. Leave it out to use the name they gave for an earlier order in this chat'),
      phone: str('Mobile number, 11 digits starting with 01. Leave it out when the customer says to use the same number as before (it is filled in from their earlier order in this chat)'),
      address: str('Full delivery address. Leave it out when the customer says to use the same address as before (filled in from their earlier order in this chat)'),
      note: str('A note the customer asked for on the order (a gift box, gift wrap, a delivery time, "call before coming"), in their words. Pass it every time you call prepare_order for this order. The summary shows it and the customer is told it was added'),
      coupon_code: str('A coupon or promo code the customer gave (optional)'),
      again: { type: 'boolean', description: 'Only when the customer clearly asks to order the same products once more, right after an order of them was placed in this chat' } }, ['items']) },
  { name: 'place_order', description: 'Place the order the customer just confirmed. Only after they said yes to the summary in a new message. When they also ask for a note in the same messages (a gift box, a delivery time), pass it as note: it goes on the order and they are told; do not prepare the summary again for a note.',
    parameters: obj({ confirmation: str('The customer\'s exact words that confirm the order'), note: str('A note they asked for along with their yes (optional)') }, ['confirmation']) },
  { name: 'find_orders', description: 'Find the customer\'s own orders: call it whenever they ask about an order they placed (where it is, when it comes, its status), in any wording. Pass the order number and the mobile number when they gave them (now or earlier in the chat); with neither, it still finds the orders made in this chat (and on WhatsApp, those on the sender\'s number).',
    parameters: obj({ order_number: str('Order number if the customer gave one'), phone: str('Mobile number if the customer gave one, as they wrote it') }) },
  { name: 'prepare_order_change', description: 'Change one of the customer\'s orders (products, quantity, address, name, mobile, note). A note alone (a gift box, a delivery time) is added at once and the customer is told; anything else returns the revised summary to send exactly, or why the order cannot change.',
    parameters: obj({ order_number: str('The order to change'), items: { ...items, description: 'The complete new list of products for the order, if products or quantities change' },
      address: str('New delivery address, if it changes'), customer_name: str('New name, if it changes'), phone: str('New mobile number, if it changes'), note: str('A note the customer asked to add to the order, in their words') }, ['order_number']) },
  { name: 'apply_order_change', description: 'Apply the change the customer just confirmed. Only after they said yes to the revised summary in a new message.',
    parameters: obj({ confirmation: str('The customer\'s exact words that confirm the change') }, ['confirmation']) },
  { name: 'cancel_order', description: 'The customer asks to cancel an order they placed, or says they do not want the order whose summary is waiting for their yes. Cancels it when it is still pending and its label was never printed, and tells the customer for you; write nothing yourself. An order that is printed, booked or on its way cannot be cancelled here: it says why, and the request goes to the team.',
    parameters: obj({ order_number: str('The order to cancel, if they named one; leave it out for the order made in this chat'), words: str('The customer\'s exact words that ask to cancel') }, ['words']) },
  { name: 'report_problem', description: 'The customer reports a problem with an order they received or are waiting for: a damaged, broken or defective item, an item missing, the wrong item, size or colour, a delivery problem, or they want to return it or get a refund. Opens a ticket for the team (more details on the same problem go to the same ticket). Call it even when you have no answer for the problem. The shop may want some details first (photos, the order number, the mobile number, what the customer wants): the result then says what to ask, once.',
    parameters: obj({
      kind: { type: 'string', enum: TICKET_KINDS, description: 'DAMAGED, MISSING_ITEM, WRONG_ITEM, DELIVERY, RETURN_REFUND or OTHER' },
      summary: str('The problem in one or two sentences, in English, for the team (what arrived, what is wrong)'),
      order_number: str('The order number if the customer gave one'),
      wants: { type: 'string', enum: TICKET_WANTS, description: 'What the customer wants done, if they said: REFUND, REPLACEMENT, EXCHANGE, RETURN, REPAIR, INFO (only an answer) or OTHER' },
      wants_note: str('What the customer wants, in their words, in English, if it adds to the choice above (for example "a new ring in size 7")'),
      phone: str('The mobile number the customer wrote for this problem, if they gave one'),
      product: str('Which product has the problem, by its name, if known'),
    }, ['kind', 'summary']) },
  { name: 'request_preorder', description: 'Pass a pre-order to the team. Only for a product, or the size or colour asked, that is out of stock and that get_product says can be pre-ordered (pre_order: true), once the customer wants it and you have the size or colour, the quantity, their full name, mobile number and full address. The chat goes to the team in AI Management → Pre-orders; they confirm the advance and make the order.',
    parameters: obj({ product_id: str('product_id from get_product'), variant_id: str('variant_id of the size or colour (from get_product), when it has more than one'),
      quantity: { type: 'integer', description: 'How many (1 or more)' }, customer_name: str('Full name'), phone: str('Mobile number, 11 digits starting with 01'),
      address: str('Full delivery address'), note: str('Anything else the customer asked to note (optional)') }, ['product_id', 'quantity', 'customer_name', 'phone', 'address']) },
  { name: 'submit_payment_proof', description: 'The customer paid an advance (bKash, Nagad, Rocket) and sent a screenshot of the payment with the transaction ID (TrxID) or the last digits of the number they paid from. Passes it to the team, who check the payment (AI Management → Advance payment). Call it only when the chat has their screenshot and one of those; else ask for what is missing.',
    parameters: obj({ method: str('bKash, Nagad, Rocket or other'), transaction_id: str('The transaction ID (TrxID) if they gave it'),
      last_digits: str('The last 3 or 4 digits of the number they paid from, if they gave them'), amount: { type: 'number', description: 'The amount they say they paid (optional)' },
      order_number: str('The order it is for, if known (optional)') }, ['method']) },
  { name: 'mark_spam', description: 'The chat is not a real customer: abuse, threats or sexual messages, a scam, an ad for another business, or nonsense repeated with no interest in buying. The chat goes to Spam and the assistant stops answering it. Never for a real customer who is rude, complains or asks something you cannot answer.',
    parameters: obj({ reason: str('Why, in a few words, for the team') }, ['reason']) },
  { name: 'hand_over', description: 'Pass the conversation to a person on the team: when the answer is not in what the tools return, the shop notes or the approved answers, or the customer asks for a person. The shop\'s handoff message is sent for you and the assistant stops replying in this chat.',
    parameters: obj({ reason: str('Why, in a few words, for the team (the question you could not answer)') }, ['reason']) },
]

/** The tools for one chat: the booking tools only for a store that takes bookings. */
export const toolsFor = (c: AiContext): FunctionDeclaration[] => {
  const all = takesBookings(c) ? [...TOOL_DECLARATIONS, ...SERVICE_TOOLS] : TOOL_DECLARATIONS
  // A chat the team took out of Spam is a real customer's: the assistant never puts it back (the team can).
  return spamCleared(c) ? all.filter((t) => t.name !== 'mark_spam') : all
}

/** The team took this chat out of Spam (Not spam, or Let AI reply on a spam chat): it is never marked spam by itself again. */
export const spamCleared = (c: AiContext): boolean => !!c.state?.spam_cleared_at

const NO = new Set(['na', 'no', 'nah', 'না', 'not now', 'cancel', 'thak', 'thaak', 'lagbe na', 'chai na', 'nibo na', 'না থাক', 'বাতিল'])
const norm = (s: string) => fromBanglaDigits(s).toLowerCase().replace(/[\s"'“”‘’.,!?।]+/g, ' ').trim()

/** "+880 1711-000 701", "০১৭১১০০০৭০১" → "01711000701"; null when it is not a Bangladeshi mobile number. */
export function bdMobile(raw: string | null | undefined): string | null {
  const d = fromBanglaDigits(raw ?? '').replace(/[^0-9]/g, '').replace(/^(00)?880?(?=1)/, '0')
  const m = d.length === 13 && d.startsWith('88') ? d.slice(2) : d
  return /^01[3-9][0-9]{8}$/.test(m) ? m : null
}

/**
 * A name the customer wrote in this chat (a word of it, of two letters or more, in one of their messages): not the
 * chat's own name, which the model could otherwise copy from the conversation.
 */
/** A cancelled order is no longer "the order just placed": the same products can be ordered again (the owner, 12 Dec 2026). */
function forgetCancelled(state: { memory: Memory }, orderId: string): void {
  const last = state.memory.last_order
  if (last && last.id === orderId) state.memory.last_order = { id: last.id, number: last.number, total: last.total }
}

export function writtenByCustomer(name: string, messages: Array<{ direction: string; body: string | null; transcript?: string | null }>): boolean {
  const said = ` ${messages.filter((m) => m.direction === 'IN').map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`).join(' ')} `
    .normalize('NFC').toLowerCase().replace(/[\s,.;:!?()"'\u0964-]+/g, ' ')
  return name.normalize('NFC').toLowerCase().split(/[\s,.]+/).filter((w) => w.length >= 2).some((w) => said.includes(` ${w} `))
}

/** A customer's photo counts as this product only from this confidence up (below it the customer is asked once, then the team answers). */
export const IDENTIFIED = 0.6
/** A product this close to a customer's photo is named in the question "do you mean …?" (never shown or priced). */
export const CLOSE = 0.45

/** The name on the chat, usable on an order: not a placeholder ("Website visitor", "Customer") or a number. */
export function chatName(raw: string | null | undefined): string {
  const n = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (n.length < 2 || n.length > 80) return ''
  if (/^(website visitor|customer|guest|unknown|user|facebook user|instagram user|whatsapp user)$/i.test(n)) return ''
  if (/^[+\d\s()-]+$/.test(n)) return ''
  return n
}

const shortJson = (v: unknown, max = 300) => {
  const s = JSON.stringify(v)
  return s.length > max ? `${s.slice(0, max)}…` : s
}

export interface ToolState {
  memory: Memory
  pending: Pending | null
  outgoing: Outgoing[]
  steps: Step[]
  handover: string | null
  /** The ticket opened (or added to) in this answer. */
  ticket: { id: string; number: string; kind: string } | null
  /** The customer was asked for the ticket's details first (the shop's rules): no ticket yet, and no fallback opens one. */
  ticketAsk?: boolean
  /** The shop's ticket rules, once read in this answer. */
  ticketRules?: TicketRules
  /** The booking made in this answer (a store that sells services). */
  booked?: import('./services.ts').BookingJson | null
  orderId: string | null
  /** A customer's photo the catalog does not match with confidence: only the handoff message goes. */
  unknownPhoto?: string | null
  /** The message whose photo it was: marked "Unable to identify" in the chat, for the team to train. */
  unknownPhotoMessage?: string | null
  /** A photo that could be one of the shop's products but matches none with confidence: one question to the customer (in the shop's words) before a person is asked. */
  photoAsk?: string | null
  /** Text the reply must carry (an order number, a summary) if the model left it out. */
  mustSay: string[]
  /** A pre-order passed to the team in this answer (the chat goes to Pre-orders). */
  preorder: { summary: string; item: string } | null
  /** A customer's payment proof passed to the team in this answer (the chat goes to Advance payment). */
  payment: { note: string } | null
  /** The chat is spam (it goes to Spam; nothing is sent). */
  spam: string | null
  /** What is still needed for the order, in the owner's words ("To place your order, we need: 1. Mobile number …"). */
  ask: string | null
  /** The confirmation of the order placed in this answer (the products, delivery charge, total and where it goes). */
  placed: string | null
  /** The products of a kind to show now (send_product_photos with a query, all or more): the answer carries them. */
  browse?: BrowsePage | null
  /** The model's words to go before the photos (send_product_photos' message). */
  words?: string | null
  /** The products the model looked up in this answer (search_products): a reply that lists them shows them as photos. */
  found?: CatalogHit[]
  /** The customer's orders the model looked up in this answer (find_orders): a reply without their status gets it. */
  tracked?: OrderJson[]
  /** No order on the mobile number they gave: this goes to the customer, never another order's status. */
  notFound?: string | null
  /** The mobile number they gave in this answer (later lookups keep to it). */
  phoneGiven?: string | null
  /** The order as it is after the change applied in this answer: goes to the customer as written. */
  changed?: string | null
  /** The order cancelled in this answer (or the summary dropped): goes to the customer as written. */
  cancelled?: string | null
  /** A customer's photo of something the shop does not sell at all: the customer is told so (no hand-over). */
  notOurs?: string | null
  /** A product search found nothing by the customer's word and the model was shown what the shop sells (once per answer). */
  renamed?: boolean
  /** The model was told once that the products it asked for were just shown. */
  repeatAsked?: boolean
  /** The answer is complete (a summary, a question, a confirmation the engine writes): no further model round. */
  done?: boolean
}

export interface ToolDeps {
  context: AiContext
  env: ToolEnv
  gemini: GeminiCtx
  lang: Lang
  refs: Map<string, string>
  unanswered: AiMessage[]
  now: () => Date
  /** The summary waiting for a yes when this answer started (only that one can be confirmed). */
  pendingAtStart: Pending | null
}

export function createToolState(memory: Memory, pending: Pending | null): ToolState {
  return { memory: structuredClone(memory ?? {}), pending, outgoing: [], steps: [], handover: null, ticket: null, orderId: null, mustSay: [], preorder: null, payment: null, spam: null, ask: null, placed: null }
}

/** Runs one tool call; every result is a plain object for Gemini, errors included (never thrown). */
export async function runTool(name: string, args: Record<string, unknown>, deps: ToolDeps, state: ToolState): Promise<Record<string, unknown>> {
  const started = Date.now()
  const step: Step = { tool: name, args: redact(args) }
  try {
    const result = await runServiceTool(name, args, deps, state, { mobile: bdMobile, written: writtenByCustomer })
      ?? await TOOLS[name]?.(args, deps, state) ?? { error: `There is no tool called ${name}` }
    step.result = shortJson(result)
    step.note = noteFor(name, args, result)
    return result
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    step.error = message.slice(0, 300)
    return { error: friendly(message) }
  } finally {
    step.ms = Date.now() - started
    state.steps.push(step)
  }
}

const tk = (n: unknown) => taka(Number(n) || 0, 'EN')

/** What a tool found, in a few plain words for the team ("What it did" in Try it and Activity). */
export function noteFor(name: string, args: Record<string, unknown>, r: Record<string, unknown>): string {
  const x = r as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  if (typeof x.error === 'string') return x.error
  const booking = serviceNote(name, args, r)
  if (booking !== null) return booking
  const list = (items: string[], max = 4) => items.slice(0, max).join(', ') + (items.length > max ? ` and ${items.length - max} more` : '')
  switch (name) {
    case 'search_products':
      return x.products?.length ? `${x.products.length} found: ${list(x.products.map((p: { name: string }) => p.name))}` : 'Nothing found'
    case 'get_product':
      return `${x.name}: ${list((x.variants ?? []).map((v: { title: string; price: number; in_stock: boolean }) => `${v.title} ${tk(v.price)}${v.in_stock ? '' : ' (out of stock)'}`), 6)}`
    case 'match_photo':
      return x.matches?.length ? `${list(x.matches.map((m: { name: string; confidence: number }) => `${m.name} ${Math.round(m.confidence * 100)}%`))}${x.matches.length > 1 && /More than one/.test(x.advice ?? '') ? ' (look alike: asks the customer)' : ''}`
        : x.sold_here === false ? `Not a product of this shop${x.photo_shows ? ` (${x.photo_shows})` : ''}: the customer is told so`
        : `No product matches${x.photo_shows ? ` (${x.photo_shows})` : ''}`
    case 'send_product_photos':
      if (x.no_photo_of_this_colour) return `${x.product} has no photo of its own for ${x.colour}: no other colour's photo was sent`
      if (x.check) return `Asked to check: "all" after a kind means all of that kind${x.kinds?.length ? ` (${list(x.kinds)})` : ''}`
      return x.sending ? `Showing ${x.sending} product${x.sending === 1 ? '' : 's'}${x.left ? ` (${x.left} more to show after)` : ''}: ${list((x.products ?? []).map(String))}`
        : x.sent ? `${x.sent} photo${x.sent === 1 ? '' : 's'} sent, each with its name and price` : x.none ? 'None fits what they asked' : 'No photos to send'
    case 'quote':
      return `Total ${tk(x.total)} with delivery ${tk(x.delivery_charge)}${x.coupon ? `, coupon ${x.coupon}` : ''}${x.coupon_problem ? `; coupon: ${x.coupon_problem}` : ''}${x.stock_problems?.length ? `; stock: ${list(x.stock_problems)}` : ''}`
    case 'prepare_order':
      return x.summary ? `Summary sent, total ${tk(x.total)}${args.coupon_code ? `, coupon ${String(args.coupon_code).toUpperCase()}` : ''}` : x.coupon_problem ? `Coupon not applied: ${x.coupon_problem}`
        : x.missing ? `Still needs ${list(x.missing)}` : x.stock_problems ? `Stock: ${list(x.stock_problems)}` : 'No summary'
    case 'place_order':
      return x.order_number ? `Order ${x.order_number} placed, ${tk(x.total)}` : 'No order placed'
    case 'find_orders':
      return x.found ? `${x.found} order${x.found === 1 ? '' : 's'}: ${list(x.orders.map((o: { order_number: string; stage: string }) => `${o.order_number} (${o.stage.toLowerCase().replace(/_/g, ' ')})`))}`
        : x.say ? `No order${args.order_number ? ` ${String(args.order_number)}` : ''} on the mobile number they gave`
        : x.needs?.length ? `Needs ${list(x.needs.map((n: string) => n.replace(/_/g, ' ')))}` : 'No orders found'
    case 'prepare_order_change':
      return x.can_change === false ? `Locked: ${x.reason}` : x.summary ? 'Revised summary sent' : x.needs ? 'The order was not found' : 'No change'
    case 'apply_order_change':
      return x.changed ? `${x.order?.order_number} changed, total ${tk(x.order?.total)}` : `Not changed: ${x.reason ?? ''}`
    case 'cancel_order':
      return x.cancelled ? `${x.order_number} cancelled at the customer's word` : x.dropped ? 'The waiting summary was dropped: nothing was ordered' : x.can_cancel === false ? `Not cancelled: ${x.reason ?? ''}` : x.needs ? 'The order was not found' : 'Not cancelled'
    case 'report_problem':
      return `Ticket ${x.ticket_number}${x.new === false ? ' (added to it)' : ' opened'}: ${String(args.summary ?? '').slice(0, 120)}`
    case 'request_preorder':
      return x.item ? `Pre-order for the team: ${x.item}` : x.missing ? `Still needs ${list(x.missing)}` : 'No pre-order'
    case 'hand_over':
      return `Handed over: ${String(args.reason ?? '')}`
    case 'submit_payment_proof':
      return x.submitted ? `Payment proof for the team: ${x.note ?? ''}` : x.missing ? `Still needs ${list(x.missing)}` : 'No payment proof'
    case 'mark_spam':
      return `Marked as spam: ${String(args.reason ?? '')}`
    default:
      return ''
  }
}

/** Phone numbers and addresses stay out of the run log's arguments. */
function redact(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(args)) out[k] = k === 'phone' ? (typeof v === 'string' ? `…${v.slice(-3)}` : v) : k === 'address' ? '(address)' : v
  return out
}

function friendly(message: string): string {
  const m = message.replace(/^[A-Z_]+:\s*/, '')
  if (/we do not deliver/i.test(message)) return 'The shop does not deliver to that address yet. Ask the customer to check the address or hand over.'
  return m.slice(0, 200)
}

type Tool = (args: Record<string, unknown>, deps: ToolDeps, state: ToolState) => Promise<Record<string, unknown>>

const asItems = (v: unknown): PendingItem[] => (Array.isArray(v) ? v : [])
  .map((x) => ({ variant_id: String((x as Record<string, unknown>)?.variant_id ?? ''), quantity: Math.trunc(Number((x as Record<string, unknown>)?.quantity ?? 0)) }))
  .filter((x) => x.variant_id)

const totalsOf = (q: Quote): Totals => ({ lines: q.lines.map((l) => ({ name: l.name, variant: l.variant, quantity: l.quantity, unit_price: Number(l.unit_price), line_total: Number(l.line_total) })),
  subtotal: Number(q.subtotal), delivery_charge: Number(q.delivery_charge), discount: Number(q.discount) || 0, total: Number(q.total), delivery_zone: q.delivery_zone,
  ...(q.coupon?.valid ? { coupon: q.coupon.code, delivery_discount: Number(q.coupon.delivery_discount) || 0 } : {}) })

/** A coupon or promo code as the customer typed it ("eid10 ", "#EID10") → "EID10"; null when none. */
export function couponCode(v: unknown): string | null {
  const c = typeof v === 'string' ? v.replace(/^[#\s]+|\s+$/g, '').toUpperCase() : ''
  return /^[A-Z0-9_-]{3,32}$/.test(c) ? c : null
}

/** Why a coupon did not work, in words for the customer (the checkout's own reason). */
const couponProblem = (q: Quote) => (q.coupon && !q.coupon.valid ? (q.coupon.message ?? 'This coupon code is not valid') : null)

/** The store's pricing for the items and address; an address outside the delivery list is priced as the default zone. */
async function quoteFor(env: ToolEnv, list: PendingItem[], address: string | null, phone: string | null, coupon: string | null = null): Promise<{ quote: Quote; district: string | null }> {
  const district = address ? placeFromAddress(address)?.district ?? null : null
  try {
    return { quote: await env.quote(list, district, null, phone, coupon), district }
  } catch (e) {
    if (district && /we do not deliver/i.test((e as Error).message)) return { quote: await env.quote(list, null, null, phone, coupon), district: null }
    throw e
  }
}

function confirmedAfter(deps: ToolDeps, pending: Pending, words: string): AiMessage | null {
  const w = norm(words)
  if (!w || NO.has(w)) return null
  const after = pending.presented_at ? Date.parse(pending.presented_at) : Number.POSITIVE_INFINITY
  return deps.unanswered.find((m) => Date.parse(m.created_at) > after && norm(`${m.body ?? ''} ${m.transcript ?? ''}`).includes(w)) ?? null
}

/** An image on Meta's own servers (Facebook, Instagram, WhatsApp): the only ad photos the assistant opens. */
export function metaImageUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && /(^|\.)(fbcdn\.net|cdninstagram\.com|whatsapp\.net|facebook\.com|fbsbx\.com)$/i.test(u.hostname)
  } catch {
    return false
  }
}

/** A note the customer asked for (a gift box, a delivery time), tidied; null when there is none. */
function cleanNote(raw: unknown): string | null {
  const t = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  return t.length >= 2 ? t : null
}
const itemsKey = (list: Array<{ variant_id: string; quantity: number }>) => list.map((i) => `${i.variant_id}x${i.quantity}`).sort().join(',')

/** A plain yes from the customer, in a message after the summary was shown to them ("Confirm", "ji"). */
function yesAfterSummary(deps: ToolDeps, pending: Pending): AiMessage | null {
  if (!pending.presented_at) return null
  const after = Date.parse(pending.presented_at)
  return deps.unanswered.find((m) => Date.parse(m.created_at) > after && !m.attachments?.length && isYes(m.body)) ?? null
}

/** How long after an order the same products are not ordered again without the customer asking to. */
const REORDER_MS = 30 * 60_000

let briefCache: { at: number; key: string; items: BriefItem[] } | null = null

const TOOLS: Record<string, Tool> = {
  async search_products(args, { env }, state) {
    const hits = await env.searchProducts(String(args.query ?? ''), 8)
    state.found = [...(state.found ?? []), ...hits.filter((h) => !(state.found ?? []).some((x) => x.product_id === h.product_id))]
    // The selling price (never the cost); the old price when it is on sale; its page where customers buy.
    return { products: hits.map((h) => ({ product_id: h.product_id, name: h.name, category: h.category,
      price: Number(h.price_min) === Number(h.price_max) ? Number(h.price_min) : `${h.price_min} to ${h.price_max}`,
      old_price: h.compare_at && Number(h.compare_at) > Number(h.price_min) ? Number(h.compare_at) : undefined,
      in_stock: h.in_stock, variants: h.variants, link: h.link ?? undefined })) }
  },

  async get_product(args, { env }, state) {
    const p = await env.product(String(args.product_id ?? ''))
    if (!p) return { error: 'That product is not for sale (or the id is wrong). Search again.' }
    state.memory.focus = { product_id: p.product_id, name: p.name }
    return {
      product_id: p.product_id, name: p.name, category: p.category, description: p.description, shipping_note: p.shipping_note,
      variants: p.variants.map((v) => ({ variant_id: v.variant_id, title: v.title, size: v.size, color: v.color, price: Number(v.price),
        regular_price: v.compare_at_price && Number(v.compare_at_price) > Number(v.price) ? Number(v.compare_at_price) : undefined,
        in_stock: v.in_stock, only_left: v.available !== null && v.available !== undefined && v.available > 0 && v.available <= 3 ? v.available : undefined })),
      // The shop takes pre-orders for it once it is out of stock (request_preorder).
      pre_order: p.pre_order || undefined,
      // Its page where customers buy (the store's own website, or its Shopify or WooCommerce page); none with no website.
      link: p.link ?? undefined,
    }
  },

  async match_photo(args, deps, state) {
    const ref = String(args.message ?? '').trim().toLowerCase()
    let photo: InlineMedia | null
    if (ref === 'ad') {
      // The ad's (or its post's) photo, from Meta's link (only Meta's own image servers).
      const url = [deps.context.ad?.photo_url, deps.context.ad?.post_image_url].find((u) => !!u && metaImageUrl(u))
      if (!url) return { error: 'The ad has no photo: search_products with words from the ad instead' }
      photo = await deps.env.image(url).catch(() => null)
      if (!photo) return { error: 'The ad\'s photo could not be opened: search_products with words from the ad instead' }
    } else {
      const id = deps.refs.get(ref)
      const message = deps.context.messages.find((m) => m.id === id)
      if (!message || !message.attachments?.some((a) => a.type === 'image')) return { error: `Message ${ref} has no photo` }
      photo = await deps.env.customerMedia(message)
      if (!photo) return { error: 'The photo could not be opened' }
    }
    const key = deps.context.conversation.id
    if (!briefCache || briefCache.key !== key || Date.now() - briefCache.at > 60_000) briefCache = { at: Date.now(), key, items: await deps.env.catalogBrief() }
    const r = await matchPhoto(deps.gemini, deps.env, photo, briefCache.items)
    state.memory.photos = { ...(state.memory.photos ?? {}), [ref]: r.matches.map((m) => ({ product_id: m.product_id, name: m.name, confidence: m.confidence })) }
    // A customer's photo nothing in the catalog matches with confidence (the owner, 8 Dec 2026: a screenshot of another
    // shop's earphones got "Leaf Open Ring Gold ache"): the team answers it. Never "we do not have it", never another
    // product: only the shop's handoff message goes, and the chat waits in AI Management → Unreplied.
    // A photo of something the shop does not sell at all (the owner, 11 Dec 2026: "if the product is not from us, we
    // don't sell that type of category, then show that this product is not from us"): the customer is told so, and no
    // person is needed. Only when nothing in the catalog is even close and the model says the shop sells no such thing.
    if (ref !== 'ad' && !r.matches.length && r.sold === false) {
      state.notOurs = r.description || 'a photo'
      state.done = true
      return { photo_shows: r.description, identified: false, sold_here: false, advice: 'The shop does not sell this kind of product: the customer is told so for you. Write nothing about it.' }
    }
    if (ref !== 'ad' && (!r.matches.length || r.matches[0].confidence < IDENTIFIED)) {
      state.done = true
      state.unknownPhotoMessage = deps.refs.get(ref) ?? null
      // It could be one of the shop's products, but which one is not clear: one focused question first (the owner,
      // 11 Dec 2026: "ask one focused question; send it to the human team only if it still can't identify it"). The
      // products it came closest to are named in the question, never shown or priced. Asked once per chat session:
      // a photo nobody can place after that goes to the team.
      if (!state.memory.photo_asked) {
        state.memory.photo_asked = state.unknownPhotoMessage ?? ref
        const close = r.matches.filter((m) => m.confidence >= CLOSE).slice(0, 2).map((m) => m.name)
        state.photoAsk = photoAskText(deps.lang, close)
        return { photo_shows: r.description, identified: false, asked: true, advice: 'The photo could not be matched with confidence: the customer is asked which product it is, for you. Write nothing about it.' }
      }
      state.unknownPhoto = r.description || 'a photo'
      state.handover = `A photo the assistant could not match to a product${r.description ? `: ${r.description.slice(0, 120)}` : ''}`
      return { photo_shows: r.description, identified: false, advice: 'The photo could not be matched to a product: the chat goes to the team. Write nothing about it.' }
    }
    if (r.matches.length && !r.ambiguous) state.memory.focus = { product_id: r.matches[0].product_id, name: r.matches[0].name }
    delete state.memory.photo_asked
    return {
      photo_shows: r.description,
      matches: r.matches.map((m) => ({ product_id: m.product_id, name: m.name, confidence: Math.round(m.confidence * 100) / 100, why: m.why })),
      advice: !r.matches.length ? 'Nothing in the catalog matches. Say so kindly and ask what they are looking for, or hand over.'
        : r.ambiguous ? 'More than one product could be it: call send_product_photos with them and ask which one.'
        : 'One product matches: call get_product for its price and variants before quoting.',
    }
  },

  async send_product_photos(args, { env, lang, context, now }, state) {
    const opts = showProducts(context.settings.products)
    const message = typeof args.message === 'string' ? args.message.trim().slice(0, 1500) : ''
    const ids = [...new Set((Array.isArray(args.product_ids) ? args.product_ids : []).map(String).filter(Boolean))].slice(0, MAX_CARDS)
    const query = typeof args.query === 'string' ? args.query.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    const all = args.all === true || /^(all|everything|all products?|every product)$/i.test(query)
    const last = context.state.memory?.browse ?? null
    const more = args.more === true && !!last
    // "Show all" after a kind was asked means all of that kind (the owner's live chat, 9 Dec 2026: bracelets asked,
    // then "show all", and every product of the shop went). The model reads the chat again before the whole shop goes.
    if (all && !ids.length && !more && args.sure !== true) {
      const said = context.messages.filter((m) => m.direction === 'IN').slice(-12).map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.trim()).filter(Boolean)
      const kinds = [...new Set([...said.map((t) => productQuestion([t])?.kind ?? null), last?.kind ?? null].filter((k): k is string => !!k))]
      return { check: true, kinds,
        advice: `Read the chat again before sending every product. ${kinds.length ? `In this chat the customer named: ${kinds.join(', ')}. ` : ''}"Show all", "sob dekhan", "all pic" after a kind was asked or shown means all of THAT kind: call send_product_photos with query (the kind), not all. Only if the customer's own words ask for every product of the shop, of every kind, call it again with all: true and sure: true.` }
    }
    if (!ids.length && (query || all || more)) {
      // Every product of a kind ("bracelet"), of the shop, or the next ones of what was last shown: all of them (or as
      // many at a time as the shop chose), in stock first; the answer carries each one's photo, name, price, feature and
      // link, then which one to order (the owner, 8 Dec 2026: "all means all").
      const asked: ProductQuestion = all ? { query: '', kind: null, words: [], extra: [], specific: false, all: true }
        : query ? productQuestion([`${query} ache?`]) ?? { query, kind: null, words: query.toLowerCase().split(' '), extra: [], specific: false }
        : questionOf(last!)
      // "More" of the same kind keeps what they asked before (the colour, the budget) and leaves out those they saw.
      const same = more && !!last && (!query || asked.kind === last.kind) && !!asked.all === !!last.all
      const q: ProductQuestion = same ? { ...questionOf(last!), ...(asked.extra.length ? { extra: asked.extra } : {}) } : asked
      const num = (v: unknown) => (Number(v) >= 10 && Number(v) <= 500000 ? Math.round(Number(v)) : null)
      const typed = query ? budgetIn(query) : null
      const max = num(args.max_price) ?? typed?.max ?? null
      const min = num(args.min_price) ?? typed?.min ?? null
      if (max !== null) q.max = max
      if (min !== null) q.min = min
      const hits = await env.searchProducts(q.query, MAX_CARDS).catch(() => null)
      if (!hits) return { error: 'The products could not be looked up just now. Do not say photos were sent.' }
      const matches = matchingHits(hits, q, context.product_map ?? [])
      const page = browsePage(q, matches, hits.length >= MAX_CARDS, opts, same ? last!.shown ?? [] : [])
      if (!page.shown.length) {
        if (same && page.total) return { none: true, advice: 'They have seen every one of them. Say so, and ask which one they would like, or whether they want another kind.' }
        // Some of the kind exist, none with that colour or within that budget: say so and offer the others.
        if (matches.some((h) => h.in_stock) && (q.max != null || q.min != null || q.extra.length)) {
          state.memory.browse = browseMemory(q, now(), true)
          return { none: true, say: noMatchText(q, lang), advice: 'None fits what they asked. Tell the customer this, in their language, and ask whether they would like to see the others (then call again without the limit).' }
        }
        if (matches.length) return { none: true, advice: 'None of that kind is in stock now: say so, and offer a pre-order only if the shop opened it. Do not say photos were sent.' }
        // Nothing by that word. Customers often call a product by another name than the shop does (the owner's live
        // chat, 14 Dec 2026: "Chain dekhao" got "kono chain nei" while the shop sells chains as necklaces). The AI model
        // decides, from what the shop really sells, whether one of those is what the customer means: no list of words.
        if (!state.renamed) {
          state.renamed = true
          const sells = [...(context.product_map ?? []).map((g) => g.name), ...(context.product_map?.length ? [] : context.catalog ?? [])].filter(Boolean).slice(0, 60)
          const some = (await env.searchProducts('', MAX_CARDS).catch(() => [])).map((h) => h.name).slice(0, 20)
          return { none: true, asked: q.query || query, shop_sells: sells.length ? sells : undefined, some_products: some.length ? some : undefined,
            advice: `Nothing in the shop is named "${q.query || query}". Customers often use another word than the shop for the same kind of product (a chain may be sold as a necklace or pendant, a "bala" as a bangle or bracelet, "angti" as a ring). Look at what the shop sells${sells.length ? ' (shop_sells)' : ''} and some_products. If one of those kinds is what the customer means, call send_product_photos again now with that kind as query, and say nothing about the other word. Only if none of them is what they mean: say kindly that the shop does not have it and name what it does have. Do not say photos were sent.` }
        }
        return { none: true, advice: 'The shop has none of that kind: say so kindly, name the kinds it does have, and ask which they would like. Do not say photos were sent.' }
      }
      // The very products the customer was shown minutes ago (the owner's live chat, 14 Dec 2026: "Chain ase?" right
      // after every necklace had gone got all of them again). The AI model is told, once, and decides: point to the
      // ones above and ask which one, or send them again when the customer really wants that.
      if (!more && !state.repeatAsked && last?.shown?.length && last.at && now().getTime() - Date.parse(last.at) < 15 * 60_000
        && page.shown.every((h) => last.shown!.includes(h.product_id))) {
        state.repeatAsked = true
        return { none: true, already_shown: page.shown.map((h) => h.name),
          advice: 'You showed exactly these products to the customer a few minutes ago; they are in the chat above. Unless the customer clearly asks to see them again, do not send them again: say in one short sentence, in their language, that these are the ones above, and ask which one they would like, or whether they want to see another kind. If they do want them again, call send_product_photos again with the same query. Do not say photos were sent.' }
      }
      // A second kind in the same answer ("ring ar bracelet dekhan") joins the first.
      const before = state.browse
      const added = before ? page.shown.filter((h) => !before.shown.some((x) => x.product_id === h.product_id)) : page.shown
      state.browse = before
        ? { question: { query: '', kind: null, words: [], extra: [], specific: false, all: true }, shown: [...before.shown, ...added].slice(0, MAX_CARDS),
          left: before.left + page.left, total: before.total + page.total, seen: before.seen + page.seen, capped: before.capped || page.capped }
        : page
      state.words = [state.words ?? '', message].filter(Boolean).join('\n\n')
      state.outgoing = state.outgoing.filter((o) => o.kind !== 'cards')
      state.memory.browse = browseMemory(q, now(), false, { shown: [...(same ? last!.shown ?? [] : []), ...page.shown.map((h) => h.product_id)], left: page.left })
      return { sending: page.shown.length, left: page.left || undefined, products: page.shown.map((h) => `${h.name}${h.in_stock ? '' : ' (out of stock)'}`),
        note: 'They go to the customer now, each as its photo with its name, price and details, then the question which one they want to order. Write nothing more.' }
    }
    if (!ids.length) return { error: 'Say what to show: query (a kind of product), all: true, more: true, or product_ids.' }
    // Particular products (the look-alikes of a photo, the ones they named): each photo with its name and selling price
    // ("দাম ৳১,২৫০", or the old price and the new one when on sale), one product per message. Looked up side by side.
    const found = env.products ? await env.products(ids).catch(() => ids.map(() => null)) : await Promise.all(ids.map((id) => env.product(id).catch(() => null)))
    // One colour or size of one product ("silver ta chai", then "etar pic dao"): that variant's own photo. A colour
    // without a photo of its own never gets another colour's photo (the owner, 9 Dec 2026): the customer is told.
    const variantId = typeof args.variant_id === 'string' ? args.variant_id.trim() : ''
    const one = ids.length === 1 ? found[0] : null
    const variant = one && variantId ? one.variants.find((v) => v.variant_id === variantId) ?? null : null
    if (variantId && one && !variant) return { error: `That variant_id is not one of ${one.name}'s: call get_product for its variants. Do not say photos were sent.` }
    if (one && variant) {
      state.memory.focus = { product_id: one.product_id, name: one.name, variant_id: variant.variant_id, variant: variant.title }
      // Which photo is that variant's: known once the shop's photos are linked to its variants (unknown before the SQL
      // for it is installed: then the product's main photo goes under the product's own name).
      const own = env.variantImages ? await env.variantImages(one.product_id).catch(() => null) : null
      const colour = variantColour(one, variant)
      if (own && !own[variant.variant_id] && colour && colourCount(one) >= 2) {
        return { no_photo_of_this_colour: true, product: one.name, colour: variant.title,
          advice: `${one.name} has no photo of its own for ${variant.title}. Tell the customer that in one short sentence, and offer the product's main photo (call again without variant_id if they want it) or the team's help. Do not say a photo was sent.` }
      }
      const card = own ? variantCard(one, variant, own[variant.variant_id] ?? null, lang) : cardOf(one, lang)
      if (!card) return { error: 'That product has no photo. Do not say photos were sent.' }
      state.outgoing.push({ kind: 'cards', cards: [card] })
      state.words = message
      return { sent: 1, product: card.title, note: 'Its photo, with its name and price, goes to the customer now. Write nothing more.' }
    }
    const cards = found.map((p) => (p ? cardOf(p, lang) : null)).filter((c): c is ProductCard => !!c)
    if (!cards.length) return { error: 'Those products have no photos. Do not say photos were sent.' }
    state.outgoing.push({ kind: 'cards', cards })
    state.words = message
    return { sent: cards.length, note: 'The photos, each with its name and price, go to the customer now. Write nothing more.' }
  },

  async quote(args, { env }) {
    const list = asItems(args.items)
    if (!list.length) return { error: 'Choose the products first (get_product gives the variant_id).' }
    const coupon = couponCode(args.coupon_code)
    if (args.coupon_code && !coupon) return { error: 'That does not look like a coupon code. Ask the customer to check it.' }
    const { quote } = await quoteFor(env, list, typeof args.address === 'string' ? args.address : null, null, coupon)
    const problem = couponProblem(quote)
    return { ...totalsOf(quote), estimated_delivery_days: quote.estimated_days ?? undefined, stock_problems: quote.stock_errors.map((s) => s.message),
      ...(problem ? { coupon_problem: problem, advice: 'The totals are without the coupon. Tell the customer why the code does not work.' } : {}) }
  },

  async prepare_order(args, deps, state) {
    if (!deps.context.settings.can_take_orders) return { error: 'This shop does not let the assistant take orders: hand over.' }
    const list = asItems(args.items)
    // "Two Stone Ring" is a name, not two of them: a quantity above 1 needs a number the customer wrote themselves,
    // outside the product's name. Without one the quantity is 1.
    let quantityNote: string | null = null
    if (list.some((i) => i.quantity > 1 && i.quantity <= 20)) {
      const texts = deps.context.messages.filter((m) => m.direction === 'IN').map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`)
      const named = await quoteFor(deps.env, list, null, null).then((r) => r.quote.lines).catch(() => null)
      if (named) {
        for (const item of list) {
          if (item.quantity <= 1) continue
          const line = named.find((l) => l.variant_id === item.variant_id)
          const names = line ? [line.name, `${line.name} ${line.variant ?? ''}`] : []
          if (!quantityWritten(texts, item.quantity, names)) {
            quantityNote = `The customer gave no number for ${line?.name ?? 'the product'}: quantity 1 is used (a number inside a product's name is not a quantity).`
            item.quantity = 1
          }
        }
      }
    }
    // The same products as the order just placed in this chat (the owner, 11 Dec 2026: a customer who asks for the
    // product's link after ordering must get the link, not a new checkout): not started again unless they ask to.
    const orderKey = list.map((i) => `${i.variant_id}x${i.quantity}`).sort().join(',')
    const last = state.memory.last_order
    if (list.length && last?.key === orderKey && last.at && deps.now().getTime() - Date.parse(last.at) < REORDER_MS && args.again !== true) {
      return { already_ordered: last.number, advice: `Order ${last.number} with these products was placed in this chat just now. Do not order it again. Answer what the customer asked instead (for the product's link, photo or details call get_product; for the order's status call find_orders). Only if they clearly ask to order the same again, call prepare_order with again: true and the same customer details.` }
    }
    // The customer's own name, as they wrote it in this chat (the owner, 8 Dec 2026: ask the name to confirm the order;
    // the Messenger, Instagram or WhatsApp name is often not the person who receives the parcel).
    const given = String(args.customer_name ?? '').replace(/\s+/g, ' ').trim()
    // What the model leaves out comes from the details the customer gave for an earlier order in this chat ("same
    // address", "agei dilam to"): the summary shows them, and nothing is ordered before their yes.
    const saved = state.memory.customer ?? {}
    const typedPhone = String(args.phone ?? '').trim()
    const typedAddress = String(args.address ?? '').replace(/\s+/g, ' ').trim()
    const name = given && writtenByCustomer(given, deps.context.messages) ? given : (!given && saved.name ? saved.name : '')
    const phone = bdMobile(typedPhone) ?? (!typedPhone && saved.phone ? bdMobile(saved.phone) : null)
    const address = typedAddress.length >= 10 || !saved.address ? typedAddress : saved.address
    const note = cleanNote(args.note)
    // The summary was shown and the customer said yes, asking for a note with it ("gift box er akta nite die confirm kore
    // din", "Confirm"; the owner's live chat, 12 Dec 2026): the note does not change the price, so the order is placed
    // with it, not summarised again.
    const shown = deps.pendingAtStart
    if (note && shown?.kind === 'NEW_ORDER' && state.pending?.id === shown.id && itemsKey(shown.items ?? []) === itemsKey(list)
      && (!typedPhone || bdMobile(typedPhone) === shown.customer?.phone)) {
      const yes = yesAfterSummary(deps, shown)
      if (yes) return TOOLS.place_order({ confirmation: yes.body ?? '', note }, deps, state)
    }
    const missing: string[] = []
    const need: MissingDetails = {}
    if (!list.length) missing.push('the product and variant')
    if (list.some((i) => i.quantity < 1 || i.quantity > 20)) missing.push('a quantity between 1 and 20')
    if (name.length < 2) { missing.push('the customer\'s full name'); need.name = true }
    if (!phone) { missing.push('a valid 11-digit mobile number starting with 01'); need.phone = String(args.phone ?? '').trim() ? 'invalid' : true }
    if (address.length < 10 || address.split(' ').length < 2) { missing.push('the full delivery address (house, road, area, district)'); need.address = true }
    // The delivery charge depends on the area: without one the store's rate cannot be known, so it is asked first.
    else if (!placeFromAddress(address)?.district) { missing.push('the area and district of the address (for example: Mirpur, Dhaka), for the delivery charge'); need.area = true }
    const coupon = couponCode(args.coupon_code)
    if (args.coupon_code && !coupon) missing.push('a coupon code that looks right (letters and numbers)')
    if (missing.length) {
      // Only the customer's details missing (the products are chosen): the owner's question, sent as written.
      let ask = list.length && !list.some((i) => i.quantity < 1 || i.quantity > 20) && !(args.coupon_code && !coupon) ? detailsAsk(need, deps.lang) : null
      // What is being ordered goes first (the owner, 11 Dec 2026: "I am confirming one ring … for you", then the
      // details), unless the details were already asked for these same products.
      if (ask) {
        const key = list.map((i) => `${i.variant_id}x${i.quantity}`).sort().join(',')
        if (state.memory.asked_for !== key && !detailsAsked(deps.context.messages)) {
          const lines = await quoteFor(deps.env, list, null, null).then((r) => r.quote.lines).catch(() => [])
          const line = confirmingLine(lines.map((l) => ({ name: l.name, variant: l.variant, quantity: l.quantity })), deps.lang)
          if (line) ask = `${line}\n\n${ask}`
          state.memory.asked_for = key
        }
        state.done = true
      }
      state.ask = ask
      return ask ? { ...(quantityNote ? { quantity_note: quantityNote } : {}), missing, ask, advice: 'This question goes to the customer as written; add nothing to it.' } : { missing, advice: 'Ask the customer for what is missing, one short question.' }
    }
    state.ask = null
    const { quote, district } = await quoteFor(deps.env, list, address, phone, coupon)
    if (quote.stock_errors.length) return { stock_problems: quote.stock_errors.map((s) => s.message), advice: 'Tell the customer and offer another variant or a smaller quantity.' }
    const problem = couponProblem(quote)
    if (problem) return { coupon_problem: `${coupon}: ${problem}`, advice: 'Tell the customer why the code does not work and ask if they want to order without it; if yes, call prepare_order again without coupon_code.' }
    const totals = totalsOf(quote)
    const pending: Pending = {
      id: crypto.randomUUID(), kind: 'NEW_ORDER', items: list,
      customer: { name, phone: phone!, address, district }, total: Number(quote.total),
      // A note they asked for is shown, and said first, so they see it was taken (the owner, 12 Dec 2026).
      summary: [note && note !== deps.pendingAtStart?.note ? noteAddedText(note, deps.lang) : null,
        orderSummary(totals, { name, phone: phone!, address, note }, deps.lang)].filter(Boolean).join('\n\n'),
      // For the confirmation once they say yes: the products, the delivery charge, the total and the delivery days.
      totals, days: quote.estimated_days ?? null,
      created_at: deps.now().toISOString(), presented_at: null,
      ...(note ? { note } : {}),
      ...(coupon && quote.coupon?.valid ? { coupon } : {}),
    }
    state.pending = pending
    state.memory.customer = { name, phone: phone!, address }
    state.mustSay = [pending.summary]
    state.done = true
    return { ...(quantityNote ? { quantity_note: quantityNote } : {}), summary: pending.summary, total: pending.total, advice: 'This summary goes to the customer for you, exactly as written, with the question to confirm. Write nothing and do not call place_order now.' }
  },

  async place_order(args, deps, state) {
    // AI Controls → Take orders off: nothing is placed, not even a summary shown before it was switched off.
    if (!deps.context.settings.can_take_orders) return { error: 'This shop does not let the assistant take orders: hand over.' }
    const pending = deps.pendingAtStart
    if (!pending || pending.kind !== 'NEW_ORDER' || !state.pending || state.pending.id !== pending.id) {
      return { error: 'There is no order summary the customer has seen yet. Call prepare_order and send its summary first.' }
    }
    if (!confirmedAfter(deps, pending, String(args.confirmation ?? ''))) {
      return { error: 'The customer has not said yes to the summary in a new message. Ask them to confirm.' }
    }
    // A note asked for along with the yes, not on the summary yet: added to the order once it is placed.
    const asked = cleanNote(args.note)
    const extraNote = asked && !(pending.note ?? '').toLowerCase().includes(asked.toLowerCase()) ? asked : null
    if (extraNote && !deps.env.addNote) {
      return { error: 'Call prepare_order again with the same details and this note: the summary with the note goes to the customer to confirm.' }
    }
    let r: Awaited<ReturnType<ToolEnv['placeOrder']>>
    try {
      r = await deps.env.placeOrder(pending)
    } catch (e) {
      // The coupon ran out (or expired) between the summary and the yes: no order; tell the customer.
      if (pending.coupon && /COUPON_INVALID/i.test((e as Error).message)) {
        state.pending = null
        return { error: `The coupon ${pending.coupon} no longer works (${friendly((e as Error).message.replace(/^.*COUPON_INVALID:\s*/i, ''))}). No order was placed. Tell the customer and offer to prepare the order again without it.` }
      }
      // The order would not cost what the summary said (a price or the delivery charge changed): no order.
      if (/TOTAL_CHANGED/i.test((e as Error).message)) {
        state.pending = null
        return { error: 'The price or the delivery charge changed since the summary, so no order was placed. Call prepare_order again with the same details and send the new summary for the customer to confirm.' }
      }
      throw e
    }
    state.pending = null
    state.orderId = r.order_id
    state.memory.last_order = { id: r.order_id, number: r.order_number, total: Number(r.total),
      key: (pending.items ?? []).map((i) => `${i.variant_id}x${i.quantity}`).sort().join(','), at: deps.now().toISOString() }
    delete state.memory.photo_asked
    state.mustSay = [r.order_number]
    let noted = pending.note ?? null
    let ack: string | null = null
    if (extraNote) {
      try {
        await deps.env.addNote!(r.order_id, extraNote)
        noted = [pending.note, extraNote].filter(Boolean).join('; ')
        ack = noteAddedText(extraNote, deps.lang)
      } catch {
        // The order is in; the note could not be added (the database is not ready for it): the team adds it.
        state.handover = `The customer asked to note on order ${r.order_number}: ${extraNote}`
      }
    }
    // The confirmation as the owner wrote it, from the summary the customer said yes to (same total: the order is
    // refused otherwise). A summary made before this existed has no totals: the short confirmation then.
    state.placed = pending.totals && pending.customer
      ? placedConfirmation({ number: r.order_number, lines: pending.totals.lines, delivery_charge: pending.totals.delivery_charge, discount: pending.totals.discount,
        coupon: pending.totals.coupon ?? null, total: Number(r.total), phone: pending.customer.phone, address: pending.customer.address, days: pending.days ?? null, note: noted }, deps.lang)
      : null
    if (ack) state.placed = [ack, state.placed].filter(Boolean).join('\n\n')
    state.done = true
    return { order_number: r.order_number, total: Number(r.total), advice: 'The confirmation with the order number, the products, the delivery charge and the total goes to the customer for you: add nothing to it.' }
  },

  async find_orders(args, deps, state) {
    if (!deps.context.settings.can_track_orders) return { error: 'This shop does not let the assistant track orders: hand over.' }
    const number = typeof args.order_number === 'string' && args.order_number.trim() ? args.order_number.trim() : null
    const typed = typeof args.phone === 'string' && args.phone.trim() ? args.phone.trim() : null
    // A mobile number they gave in this answer is kept to: an order of this chat on another number is not the one they
    // ask about (the owner's live chat, 8 Dec 2026: a wrong number got "Order 1003: cancel hoyeche").
    // (Also one written in the messages this answer is for, when the model left it out.)
    const written = phonesIn(deps.unanswered.map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`))[0] ?? null
    const phone = (typed ? bdMobile(typed) ?? fromBanglaDigits(typed).replace(/[^0-9]/g, '') : null) || state.phoneGiven || written
    if (phone) state.phoneGiven = phone
    const r = await deps.env.findOrders(number, phone)
    const orders = r.orders.filter((o) => !phone || onNumber(o, phone))
    if (!orders.length && phone && phone.length >= 10) {
      // None on that number: said plainly, with the number they typed, never the status of another order.
      const say = notFoundText(deps.lang, phone, number)
      state.notFound = say
      state.tracked = []
      return { found: 0, say, advice: 'There is no such order on that mobile number. Send the customer this, in their language, and nothing about any other order: never give the status of another order, even one made in this chat.' }
    }
    if (!orders.length) {
      return {
        found: 0,
        needs: r.needs,
        advice: r.needs.includes('check_number_and_phone') ? 'No order matches that number and mobile together. Ask the customer to check both.'
          : r.needs.length ? `Ask the customer for: ${r.needs.map((n) => (n === 'order_number' ? 'the order number' : 'the mobile number used on the order')).join(' and ')}.`
          : 'No orders found for this customer.',
      }
    }
    state.notFound = null
    state.tracked = orders.slice(0, 3)
    return {
      found: orders.length,
      orders: orders.map((o) => orderForModel(o, deps.lang)),
      advice: orders.length > 1 ? 'Several orders: ask which one they mean (by number, date or products) unless they already said.' : 'Send the status line.',
    }
  },

  async prepare_order_change(args, deps, state) {
    if (!deps.context.settings.can_change_orders) return { error: 'This shop does not let the assistant change orders: hand over.' }
    const r = await deps.env.findOrders(String(args.order_number ?? ''), null)
    // Only an order the customer proved is theirs (made or linked in this chat, the WhatsApp sender's own number, or its
    // number with the mobile on it). One found by a mobile number alone: a locked one is said to be locked (that is its
    // status), any other needs the order number and the mobile number on it first (the owner, 8 Dec 2026).
    const order = r.orders.find((o) => !o.status_only)
    const seen = r.orders[0]
    if (!order && seen?.lock) {
      return { can_change: false, order_number: seen.number, reason: lockReason(seen.lock, deps.lang, seen.number), advice: 'Explain the reason and offer to pass the request to the team (hand_over).' }
    }
    if (!order && seen) {
      return { found: 0, needs: ['order_number', 'phone'], advice: `${VERIFY_TO_CHANGE} Then call prepare_order_change again with the order number.` }
    }
    if (!order) return { found: 0, needs: r.needs, advice: 'First find the order (find_orders) with its number and the mobile number used on it.' }
    if (order.lock) return { can_change: false, order_number: order.number, reason: lockReason(order.lock, deps.lang, order.number), advice: 'Explain the reason and offer to pass the request to the team (hand_over).' }
    const newItems = asItems(args.items)
    // A note alone ("Note ta die dien", a gift box, a delivery time) changes no product, price or address: it is added at
    // once and the customer is told, with no second summary to confirm (the owner's live chat, 12 Dec 2026).
    const note = cleanNote(args.note)
    const sameItems = !newItems.length || itemsKey(newItems) === itemsKey(order.items.filter((i) => i.variant_id).map((i) => ({ variant_id: i.variant_id!, quantity: i.quantity })))
    const blank = (v: unknown) => typeof v !== 'string' || !v.trim()
    if (note && sameItems && blank(args.address) && blank(args.customer_name) && blank(args.phone) && deps.env.addNote) {
      try {
        await deps.env.addNote(order.id, note)
        state.changed = state.orderId === order.id ? noteAddedText(note, deps.lang) : noteOnOrderText(order.number, note, deps.lang)
        state.done = true
        return { noted: true, order_number: order.number, advice: 'The note is on the order and the customer is told for you. Write nothing.' }
      } catch (e) {
        const lock = /ORDER_LOCKED:\s*([A-Z_]+)/.exec((e as Error).message)?.[1]
        if (lock) return { can_change: false, order_number: order.number, reason: lockReason(lock, deps.lang, order.number), advice: 'Explain the reason and offer to pass the request to the team (hand_over).' }
        // The database is not ready for it yet: the change summary below, which shows the note.
      }
    }
    // A new quantity above 1 is the customer's own number ("2 ta nibo"), never one read out of a product's name.
    const texts = deps.context.messages.filter((m) => m.direction === 'IN').map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`)
    for (const item of newItems) {
      const was = order.items.find((i) => i.variant_id === item.variant_id)
      if (item.quantity > 1 && item.quantity <= 20 && item.quantity !== (was?.quantity ?? 0) && !quantityWritten(texts, item.quantity, order.items.map((i) => i.name))) {
        return { error: `The customer did not write the number ${item.quantity} themselves (a number inside a product's name is not a quantity). Ask how many they want, one short question.` }
      }
    }
    const list = newItems.length ? newItems : order.items.filter((i) => i.variant_id).map((i) => ({ variant_id: i.variant_id!, quantity: i.quantity }))
    if (list.some((i) => i.quantity < 1 || i.quantity > 20)) return { error: 'Quantities must be between 1 and 20.' }
    const address = typeof args.address === 'string' && args.address.trim().length >= 10 ? args.address.replace(/\s+/g, ' ').trim() : null
    const name = typeof args.customer_name === 'string' && args.customer_name.trim().length >= 2 ? args.customer_name.replace(/\s+/g, ' ').trim() : null
    const phone = typeof args.phone === 'string' && args.phone.trim() ? bdMobile(args.phone) : null
    if (typeof args.phone === 'string' && args.phone.trim() && !phone) return { error: 'That mobile number is not valid (11 digits starting with 01).' }
    const { quote, district } = await quoteFor(deps.env, list, address ?? order.address, null)
    if (newItems.length && quote.stock_errors.length) return { stock_problems: quote.stock_errors.map((s) => s.message) }
    const changes: Record<string, string | number> = {}
    if (address) {
      changes.shipping_address = address
      if (district && district !== order.district) changes.shipping_district = district
      if (Number(quote.delivery_charge) !== Number(order.delivery_charge)) changes.delivery_charge = Number(quote.delivery_charge)
    }
    if (name) changes.customer_name = name
    if (phone) changes.customer_phone = phone
    if (typeof args.note === 'string' && args.note.trim()) changes.customer_note = args.note.trim().slice(0, 300)
    if (!newItems.length && !Object.keys(changes).length) return { error: 'Nothing to change: tell me the new products, address, name, mobile or note.' }
    const totals = totalsOf(quote)
    const pending: Pending = {
      id: crypto.randomUUID(), kind: 'CHANGE_ORDER', order_id: order.id, order_number: order.number,
      ...(newItems.length ? { items: newItems } : {}), changes, total: Number(quote.total),
      summary: changeSummary(order.number, totals, { name: name ?? order.customer_name, phone: phone ?? `…${order.phone_last_digits}`, address: address ?? order.address, note: note ?? null }, deps.lang),
      // For the words once they say yes: the order as it will be, and the quantities it had ("from 1 to 2").
      totals,
      ...(newItems.length ? { before: order.items.map((i) => ({ name: i.name, variant: i.variant ?? null, quantity: i.quantity })) } : {}),
      created_at: deps.now().toISOString(), presented_at: null,
    }
    state.pending = pending
    state.mustSay = [pending.summary]
    state.done = true
    return { can_change: true, summary: pending.summary, advice: 'This summary goes to the customer for you, exactly as written, with the question to confirm. Write nothing and do not apply it now.' }
  },

  async apply_order_change(args, deps, state) {
    if (!deps.context.settings.can_change_orders) return { error: 'This shop does not let the assistant change orders: hand over.' }
    const pending = deps.pendingAtStart
    if (!pending || pending.kind !== 'CHANGE_ORDER' || !state.pending || state.pending.id !== pending.id) {
      return { error: 'There is no change summary the customer has seen yet. Call prepare_order_change first.' }
    }
    if (!confirmedAfter(deps, pending, String(args.confirmation ?? ''))) {
      return { error: 'The customer has not said yes to the change in a new message. Ask them to confirm.' }
    }
    try {
      const o = await deps.env.applyChange(pending)
      state.pending = null
      state.mustSay = [o.number]
      // The customer hears it at once, in the engine's own words (the owner's live chat, 10 Dec 2026: the quantity was
      // changed and nothing was said, because the words waited for another round of the model).
      state.changed = changedConfirmation(o.number, pending.totals ?? null, Number(o.total ?? pending.total), deps.lang, pending.before ?? null)
      state.done = true
      return { changed: true, order: orderForModel(o, deps.lang), advice: 'The customer is told the order is updated, with its products and the new total, for you. Write nothing.' }
    } catch (e) {
      state.pending = null
      const err = e as { code?: string; message: string }
      const lock = err.code === 'ORDER_LOCKED' ? err.message.trim() : /ORDER_LOCKED:\s*([A-Z_]+)/.exec(err.message)?.[1]
      if (lock) return { changed: false, reason: lockReason(lock, deps.lang, pending.order_number ?? ''), advice: 'The order locked meanwhile: explain and offer to pass the request to the team.' }
      throw e
    }
  },

  async cancel_order(args, deps, state) {
    const words = String(args.words ?? '')
    // Their own words, in the messages this answer is for (a cancel is never the model's idea).
    const said = norm(words)
    const theirs = !!said && deps.unanswered.some((m) => norm(`${m.body ?? ''} ${m.transcript ?? ''}`).includes(said))
    if (!theirs) return { error: 'Give the customer\'s exact words that ask to cancel, from their latest messages. If they did not ask to cancel, do not call this.' }
    const number = typeof args.order_number === 'string' && args.order_number.trim() ? args.order_number.trim() : null
    // A change waiting for their yes: the change, or the whole order? One short question settles it.
    if (!number && deps.pendingAtStart?.kind === 'CHANGE_ORDER' && state.pending?.id === deps.pendingAtStart.id) {
      return { ask: true, advice: `A change to order ${deps.pendingAtStart.order_number ?? ''} is waiting for their yes. Ask one short question: do they want to leave the order as it was, or cancel the whole order? If the whole order, call cancel_order again with its order_number.` }
    }
    // A summary waiting for their yes and no order named: nothing was ordered yet, so there is nothing to cancel.
    if (!number && deps.pendingAtStart && state.pending?.id === deps.pendingAtStart.id && deps.pendingAtStart.kind === 'NEW_ORDER') {
      state.pending = null
      state.cancelled = droppedText(deps.lang)
      state.done = true
      return { dropped: true, advice: 'Nothing was ordered yet: the customer is told so for you. Write nothing.' }
    }
    if (!deps.context.settings.can_change_orders) return { error: 'This shop does not let the assistant cancel orders: call hand_over.' }
    const r = await deps.env.findOrders(number, null)
    // Only an order the customer proved is theirs (made or linked in this chat, or its number with the mobile on it).
    const proven = r.orders.filter((o) => !o.status_only)
    const lastId = state.memory.last_order?.id
    const order = number ? proven[0] : proven.find((o) => o.id === lastId) ?? (proven.length === 1 ? proven[0] : null)
    if (!order && proven.length > 1) return { found: proven.length, orders: proven.map((o) => o.number), advice: 'Several orders: ask which order number they want to cancel.' }
    if (!order && r.orders[0]) return { found: 0, needs: ['order_number', 'phone'], advice: `${VERIFY_TO_CHANGE} Then call cancel_order again with the order number.` }
    if (!order) return { found: 0, needs: r.needs, advice: 'No order of this customer was found: ask for the order number and the mobile number used on it.' }
    if (order.lock === 'CANCELLED') {
      forgetCancelled(state, order.id)
      state.cancelled = cancelledText(order.number, deps.lang)
      state.done = true
      return { cancelled: true, order_number: order.number, already: true, advice: 'It was cancelled already: the customer is told so for you. Write nothing.' }
    }
    if (order.lock) {
      state.handover = `The customer asks to cancel order ${order.number} (${order.lock.toLowerCase().replace(/_/g, ' ')}): ${words.slice(0, 120)}`
      state.pending = null
      return { can_cancel: false, order_number: order.number, reason: lockReason(order.lock, deps.lang, order.number), advice: 'Explain the reason in one short sentence. The request goes to the team for you: do not promise that it will be cancelled.' }
    }
    if (!deps.env.cancelOrder) {
      state.handover = `The customer asks to cancel order ${order.number}: ${words.slice(0, 120)}`
      state.pending = null
      return { can_cancel: false, order_number: order.number, advice: 'The request goes to the team for you. Say the team will cancel it and confirm; write nothing more.' }
    }
    try {
      const o = await deps.env.cancelOrder(order.id, words.slice(0, 200))
      forgetCancelled(state, order.id)
      state.pending = null
      state.cancelled = cancelledText(o.number ?? order.number, deps.lang)
      state.done = true
      return { cancelled: true, order_number: o.number ?? order.number, advice: 'The customer is told the order is cancelled for you. Write nothing.' }
    } catch (e) {
      const err = e as { code?: string; message: string }
      const lock = err.code === 'ORDER_LOCKED' ? err.message.trim() : /ORDER_LOCKED:\s*([A-Z_]+)/.exec(err.message)?.[1]
      if (!lock) throw e
      state.handover = `The customer asks to cancel order ${order.number} (${lock.toLowerCase().replace(/_/g, ' ')}): ${words.slice(0, 120)}`
      state.pending = null
      return { can_cancel: false, order_number: order.number, reason: lockReason(lock, deps.lang, order.number), advice: 'Explain the reason in one short sentence. The request goes to the team for you.' }
    }
  },

  async report_problem(args, deps, state) {
    const kind = TICKET_KINDS.includes(args.kind as TicketKind) ? (args.kind as TicketKind) : 'OTHER'
    const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null)
    const orderNumber = text(args.order_number, 40)
    const details: TicketDetails = {
      wants: TICKET_WANTS.includes(args.wants as TicketWants) ? (args.wants as TicketWants) : null,
      wants_note: text(args.wants_note, 500), phone: text(args.phone, 30), product: text(args.product, 300),
    }
    const rules = await ticketRules(deps, state)
    const missing = ticketMissing(deps, state, rules, kind, orderNumber, details)
    if (missing.length && !state.memory.ticket_asked && deps.context.state.queue !== 'TICKET') {
      // Asked once; the next report opens the ticket with what there is.
      state.memory.ticket_asked = deps.now().toISOString()
      state.ticketAsk = true
      return { ask_first: missing, ...(rules.instructions ? { shop_instructions: rules.instructions } : {}),
        advice: 'Before the ticket opens, ask the customer for these in one short, kind message (say sorry for the problem first). Do not promise a refund, a replacement or a date. When they answer, call report_problem again with what they gave; it then opens the ticket whatever is still missing.' }
    }
    return openTicket(deps, state, kind, String(args.summary ?? '').replace(/\s+/g, ' ').trim(), orderNumber, details)
  },

  async request_preorder(args, deps, state) {
    const p = await deps.env.product(String(args.product_id ?? ''))
    if (!p) return { error: 'That product is not for sale (or the id is wrong). Search again.' }
    if (!p.pre_order) return { error: 'The shop does not take pre-orders for this product. Say it is out of stock and suggest something that is in stock.' }
    const variant = args.variant_id ? p.variants.find((v) => v.variant_id === String(args.variant_id)) : p.variants.length === 1 ? p.variants[0] : undefined
    if (args.variant_id && !variant) return { error: 'That size or colour is not one of this product\'s variants (get_product lists them).' }
    if (!variant && p.variants.length > 1) return { missing: ['the size or colour'], advice: 'Ask which size or colour they want.' }
    if (variant ? variant.in_stock : p.variants.some((v) => v.in_stock)) return { error: 'It is in stock: take a normal order (prepare_order), not a pre-order.' }
    const quantity = Math.trunc(Number(args.quantity ?? 0))
    const name = String(args.customer_name ?? '').replace(/\s+/g, ' ').trim()
    const phone = bdMobile(String(args.phone ?? ''))
    const address = String(args.address ?? '').replace(/\s+/g, ' ').trim()
    const missing: string[] = []
    if (quantity < 1 || quantity > 20) missing.push('a quantity between 1 and 20')
    if (name.length < 2) missing.push('the customer\'s full name')
    if (!phone) missing.push('a valid 11-digit mobile number starting with 01')
    if (address.length < 10 || address.split(' ').length < 2) missing.push('the full delivery address (house, road, area, district)')
    if (missing.length) return { missing, advice: 'Ask the customer for what is missing, one short question.' }
    const note = String(args.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
    const item = `${p.name}${variant && variant.title && variant.title !== 'Default' ? ` (${variant.title})` : ''} × ${quantity}`
    state.preorder = { item, summary: `Pre-order: ${item}. ${name}, ${phone}. ${address}.${note ? ` Note: ${note}` : ''}`.slice(0, 1000) }
    state.pending = null
    const setup = deps.context.settings.setup ?? {}
    return { done: true, item, advance: setup.preorder_advance ?? null, takes: setup.preorder_days ?? null,
      advice: 'Tell the customer their pre-order is with the team, who will confirm it and the advance with them. Give the advance and how long it takes when you know them. Do not promise a date.' }
  },

  async submit_payment_proof(args, deps, state) {
    const recent = [...deps.context.messages].reverse().slice(0, 15)
    const photo = recent.some((m) => m.direction === 'IN' && m.attachments?.some((a) => a.type === 'image'))
    const trx = String(args.transaction_id ?? '').replace(/[\s#:]/g, '').toUpperCase()
    const last = fromBanglaDigits(String(args.last_digits ?? '')).replace(/\D/g, '')
    const okTrx = /^[A-Z0-9]{6,20}$/.test(trx)
    const okLast = /^\d{3,4}$/.test(last)
    const missing: string[] = []
    if (!photo) missing.push('a screenshot of the payment')
    if (!okTrx && !okLast) missing.push('the transaction ID (TrxID) or the last 3 or 4 digits of the number they paid from')
    if (missing.length) return { missing, advice: 'Ask the customer for what is missing, one short question.' }
    const method = String(args.method ?? 'bKash').trim().slice(0, 20) || 'bKash'
    const amount = Number(args.amount) > 0 ? Math.round(Number(args.amount)) : null
    const order = typeof args.order_number === 'string' && args.order_number.trim() ? args.order_number.trim().slice(0, 30) : null
    const note = [`${method}: screenshot sent`, okTrx ? `TrxID ${trx}` : null, okLast ? `paid from a number ending ${last}` : null,
      amount ? `${taka(amount, 'EN')}` : null, order ? `order ${order}` : null].filter(Boolean).join(', ')
    state.payment = { note }
    return { submitted: true, note, advice: 'Thank the customer and say the team will check the payment and confirm. Never say the payment is received or confirmed.' }
  },

  async mark_spam(args, deps, state) {
    if (spamCleared(deps.context)) return { error: 'Your team took this chat out of Spam: it is a real customer. Answer them.' }
    state.spam = String(args.reason ?? 'Not a real customer chat').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Not a real customer chat'
    return { done: true, advice: 'Write nothing more: nothing is sent and the chat goes to Spam.' }
  },

  async hand_over(args, _deps, state) {
    state.handover = String(args.reason ?? 'The assistant asked for a person').slice(0, 300)
    state.pending = null
    state.done = true
    return { done: true, advice: 'The shop\'s handoff message is sent for you. Do not write your own goodbye or promise a time; answer only the parts you are sure of from the tools, or write nothing.' }
  },
}

const DEFAULT_TICKET_RULES: TicketRules = { collect: { photos: true, order_number: true, phone: true, wants: true }, instructions: '' }

/** The shop's ticket rules, read once per answer; an older database or a failed read gives the defaults. */
async function ticketRules(deps: ToolDeps, state: ToolState): Promise<TicketRules> {
  if (state.ticketRules) return state.ticketRules
  // A server without the rules (older callers, practice chats) opens the ticket at once, as before.
  if (!deps.env.ticketRules) return (state.ticketRules = { collect: { photos: false, order_number: false, phone: false, wants: false }, instructions: '' })
  const r = await deps.env.ticketRules().catch(() => null)
  state.ticketRules = r && r.collect ? { collect: { ...DEFAULT_TICKET_RULES.collect, ...r.collect }, instructions: String(r.instructions ?? '').slice(0, 1500) } : DEFAULT_TICKET_RULES
  return state.ticketRules
}

/** The customer's photos and videos in the chat's recent messages (the last 3 days), newest last: they go on the ticket. */
export function ticketPhotoIds(deps: ToolDeps): string[] {
  const since = deps.now().getTime() - 3 * 86_400_000
  const seen = new Set<string>()
  for (const m of [...deps.context.messages, ...deps.unanswered]) {
    if (m.direction !== 'IN' || !/^[0-9a-f-]{36}$/i.test(m.id) || Date.parse(m.created_at) < since) continue
    if (m.attachments?.some((a) => a.type === 'image' || a.type === 'video')) seen.add(m.id)
  }
  return [...seen].slice(-24)
}

/** What the shop wants collected that the chat does not have yet, in plain words for the model. */
function ticketMissing(deps: ToolDeps, state: ToolState, rules: TicketRules, kind: TicketKind, orderNumber: string | null, d: TicketDetails): string[] {
  const out: string[] = []
  const photoKind = kind === 'DAMAGED' || kind === 'WRONG_ITEM' || kind === 'MISSING_ITEM'
  if (rules.collect.photos && photoKind && !ticketPhotoIds(deps).length) out.push('clear photos of the product and the problem (an unboxing video too, if they have one)')
  const known = orderNumber || deps.context.conversation.linked_order_id || deps.context.state.verified_order_ids?.length || state.memory.last_order
  if (rules.collect.order_number && !known) out.push('the order number')
  const phone = d.phone || state.memory.customer?.phone || deps.context.conversation.customer_phone || deps.context.channel.platform === 'WHATSAPP'
  if (rules.collect.phone && !phone) out.push('the mobile number they ordered with')
  if (rules.collect.wants && !d.wants && !d.wants_note) out.push('what they would like: a refund, a replacement, an exchange or a return')
  return out
}

/** Opens (or adds to) the conversation's ticket; the team then has the conversation. */
export async function openTicket(deps: ToolDeps, state: ToolState, kind: TicketKind, summary: string, orderNumber: string | null, details: TicketDetails = {}): Promise<Record<string, unknown>> {
  const words = summary || deps.unanswered.map((m) => `${m.body ?? ''} ${m.transcript ?? ''}`.trim()).filter(Boolean).join(' ')
  const full: TicketDetails = { ...details, phone: details.phone ?? state.memory.customer?.phone ?? null, photo_message_ids: ticketPhotoIds(deps) }
  const t = await deps.env.createTicket(kind, words.slice(0, 500) || 'The customer reported a problem', orderNumber, full)
  delete state.memory.ticket_asked
  const number = String(t.number)
  state.ticket = { id: t.id, number, kind }
  state.handover = `Ticket ${number}: ${(words || kind).slice(0, 280)}`
  state.pending = null
  return { ticket_number: number, new: t.new,
    advice: 'Apologise in one short sentence and give the customer this ticket number. Do not promise a refund, a replacement or a date. The shop\'s handoff message is added for you.' }
}

function orderForModel(o: OrderJson, lang: Lang) {
  return {
    order_number: o.number, placed: o.placed_at?.slice(0, 10), stage: o.stage,
    status_line: statusLine({ number: o.number, stage: o.stage, status: o.status, total: Number(o.total), shipment: o.shipment, last_update: o.last_update }, lang),
    tracking_link: o.shipment?.tracking_url ?? null,
    items: o.items.map((i) => `${i.name}${i.variant ? ` – ${i.variant}` : ''} × ${i.quantity}`),
    total: Number(o.total), cash_to_pay: o.cod_amount !== null ? Number(o.cod_amount) : undefined,
    can_change: !o.lock && !o.status_only,
    why_not: o.lock ? lockReason(o.lock, lang, o.number) : o.status_only ? VERIFY_TO_CHANGE : undefined,
  }
}

/** An order found by a mobile number alone: its status may be told, a change needs the owner's own proof. */
const VERIFY_TO_CHANGE = 'Found by a mobile number only, for its status. Before any change, ask for the order number and the mobile number used on the order (both).'
