// The AI assistant's setup (7 Dec 2026): what the store answers before the assistant talks to customers, the choices
// each answer offers (shared with the setup screens, src/features/inbox/ai-setup), and how the answers are told to the
// assistant. Delivery charges and times are the store's own delivery zones and free-delivery threshold (one source
// with New Order and the website); everything else lives in ai_settings.knowledge (keys checked by _ai_setup_spec).

export interface SetupKnowledge {
  store_name?: string
  sells?: string
  no_delivery?: string
  payment_methods?: string[]
  advance_rule?: string
  advance_note?: string
  order_mode?: 'CHAT' | 'LINK' | 'BOTH'
  website_url?: string
  collect?: string[]
  lookup?: string[]
  product_extra?: string
  return_days?: number
  return_conditions?: string
  return_pays_damaged?: string
  return_pays_wrong?: string
  return_pays_mind?: string
  find_by?: string[]
  cancel_how?: string
  updates_note?: string
  style_example?: string
  support_hours?: string
  price_ask?: string[]
  open_parcel?: string
  open_parcel_check?: string
  pickup?: boolean
  pickup_address?: string
  pickup_hours?: string
  pickup_note?: string
  sold_out?: string[]
  confirmed_when?: string
  repeat_back?: string[]
  combine?: string
  combine_delivery?: string
  combine_note?: string
  last_price?: string
  advance_verify?: string
  damaged_send?: string
  late_delivery?: string
  size_chart?: string
  size_ask?: string
  photo_matches?: string
  gift_wrap?: boolean
  gift_note?: boolean
  gift_hide_price?: boolean
  gift_charge?: string
  preorder_advance?: string
  preorder_days?: string
  preorder_note?: string
}

export interface DeliveryZoneFact { name: string; charge: number; return_charge?: number; estimated_days?: string | null; is_default: boolean; districts?: string[]; areas?: string[] }
export interface DeliveryFacts { zones: DeliveryZoneFact[]; free_over: number }

export type Choice = { value: string; label: string }

export const PAYMENT_METHODS: Choice[] = [
  { value: 'COD', label: 'Cash on delivery' }, { value: 'BKASH', label: 'bKash' }, { value: 'NAGAD', label: 'Nagad' },
  { value: 'ROCKET', label: 'Rocket' }, { value: 'CARD', label: 'Card' }, { value: 'BANK', label: 'Bank transfer' },
]
export const ADVANCE_RULES: Choice[] = [
  { value: 'NONE', label: 'Never: cash on delivery for everyone' },
  { value: 'OUTSIDE_DHAKA', label: 'The delivery charge in advance, outside Dhaka' },
  { value: 'DELIVERY', label: 'The delivery charge in advance, for every order' },
  { value: 'PARTIAL', label: 'Part of the price in advance' },
  { value: 'FULL', label: 'The full price in advance' },
  { value: 'RISKY', label: 'Only when the fraud check asks for it' },
]
export const ORDER_MODES: Choice[] = [
  { value: 'CHAT', label: 'Help them order in the chat' },
  { value: 'LINK', label: 'Send a link to the website' },
  { value: 'BOTH', label: 'Either: order in the chat, or the link if they prefer' },
]
export const COLLECT: Choice[] = [
  { value: 'ALT_PHONE', label: 'A second phone number' }, { value: 'LANDMARK', label: 'A nearby landmark' },
  { value: 'EMAIL', label: 'Email' }, { value: 'NOTE', label: 'A note for the order' },
]
export const LOOKUP: Choice[] = [
  { value: 'PRICE', label: 'Price' }, { value: 'STOCK', label: 'Stock' }, { value: 'SIZES', label: 'Sizes' }, { value: 'COLOURS', label: 'Colours' },
]
export const WHO_PAYS: Choice[] = [{ value: 'SHOP', label: 'The shop' }, { value: 'CUSTOMER', label: 'The customer' }]
export const WHO_PAYS_MIND: Choice[] = [...WHO_PAYS, { value: 'NOT_ALLOWED', label: 'No return for a change of mind' }]
export const FIND_BY: Choice[] = [{ value: 'ORDER_NUMBER', label: 'The order number' }, { value: 'PHONE', label: 'The mobile number on the order' }]
export const CANCEL_HOW: Choice[] = [
  { value: 'TEAM', label: 'The assistant passes the request to the team' },
  { value: 'CALL', label: 'The customer calls the shop' },
  { value: 'NO', label: 'Orders cannot be cancelled after confirming' },
]
export const PRICE_ASK: Choice[] = [
  { value: 'SCREENSHOT', label: 'A screenshot' }, { value: 'LINK', label: 'The product link' }, { value: 'NAME', label: 'The product name' },
]
export const OPEN_PARCEL: Choice[] = [
  { value: 'YES', label: 'Yes, they can open and check it before paying' },
  { value: 'RIDER', label: 'Yes, but only in front of the rider' },
  { value: 'NO', label: 'No, they pay first' },
]
export const SOLD_OUT: Choice[] = [
  { value: 'SIMILAR', label: 'Suggest a similar product in stock' },
  { value: 'RESTOCK', label: 'Offer to tell them when it is back' },
  { value: 'TEAM', label: 'Connect them with the team' },
]
export const CONFIRMED_WHEN: Choice[] = [
  { value: 'DETAILS', label: 'When the customer gives the details and says yes' },
  { value: 'ADVANCE', label: 'When the customer pays the advance' },
  { value: 'TEAM', label: 'When the team calls and confirms' },
]
export const REPEAT_BACK: Choice[] = [
  { value: 'PHOTO', label: 'Product photo' }, { value: 'COLOUR', label: 'Colour' }, { value: 'SIZE', label: 'Size' },
  { value: 'QUANTITY', label: 'Quantity' }, { value: 'DELIVERY', label: 'Delivery fee' }, { value: 'TOTAL', label: 'Total' },
]
export const COMBINE: Choice[] = [{ value: 'YES', label: 'Yes, in one parcel' }, { value: 'NO', label: 'No, each item ships on its own' }]
export const COMBINE_DELIVERY: Choice[] = [
  { value: 'ONE', label: 'One delivery charge for the parcel' },
  { value: 'EACH', label: 'A delivery charge for each item' },
  { value: 'NOTE', label: 'Something else (write it)' },
]
export const PHOTO_MATCHES: Choice[] = [
  { value: 'ASK', label: 'Show the closest matches and ask which one' },
  { value: 'TEAM', label: 'Pass it to the team' },
]

const label = (list: Choice[], v: string | undefined) => list.find((c) => c.value === v)?.label
const labels = (list: Choice[], vs: string[] | undefined) => (vs ?? []).map((v) => label(list, v)).filter(Boolean) as string[]
const tk = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** Which product questions apply, from what the store sells and its product names. */
export function productTopics(sells: string | undefined, productNames: string[] = []): { sizes: boolean; jewellery: boolean; lengths: boolean } {
  const text = `${sells ?? ''} ${productNames.slice(0, 400).join(' ')}`.toLowerCase()
  const has = (re: RegExp) => re.test(text)
  return {
    sizes: has(/\b(ring|rings|angti|shirt|t-shirt|tshirt|dress|kurti|kurta|saree|sari|three[- ]piece|panjabi|punjabi|pant|pants|jeans|hijab|borka|burqa|abaya|tops?|skirt|shoe|shoes|sandal|clothing|fashion|wear|apparel|জামা|শাড়ি|আংটি)\b/),
    jewellery: has(/\b(jewell?ery|jewelry|ring|rings|earring|earrings|necklace|bracelet|bangle|pendant|chain|anklet|nose ?pin|gold[- ]plated|silver|gohona|গহনা|গয়না|অলংকার)\b/),
    lengths: has(/\b(bracelet|bracelets|necklace|necklaces|chain|chains|anklet|bangle|choker)\b/),
  }
}

/** The setup's answers told to the assistant: facts it may share, and how the shop wants things done. */
export function setupPrompt(k: SetupKnowledge, delivery: DeliveryFacts | null | undefined, preorderProducts: string[] = []): string {
  const lines: string[] = []
  const add = (s: string | false | null | undefined) => { if (s) lines.push(s) }

  if (k.store_name || k.sells) add(`Shop: ${[k.store_name, k.sells && `sells ${lowerFirst(k.sells)}`].filter(Boolean).join(', ')}.`)

  const zones = delivery?.zones ?? []
  if (zones.length) {
    add('Delivery charges and times (from the shop\'s delivery settings; for an exact total with the products always use quote):')
    for (const z of zones) {
      const where = z.is_default ? 'everywhere else' : [...(z.districts ?? []), ...(z.areas ?? [])].slice(0, 12).join(', ')
      add(`- ${z.name}${where ? ` (${where})` : ''}: ${tk(Number(z.charge))}${z.estimated_days ? `, ${z.estimated_days} working days` : ''}`)
    }
  }
  if (delivery && Number(delivery.free_over) > 0) add(`Free delivery on orders of ${tk(Number(delivery.free_over))} or more (quote applies it).`)
  add(k.no_delivery && `The shop does not deliver to: ${k.no_delivery}.`)

  const pay = labels(PAYMENT_METHODS, k.payment_methods)
  if (pay.length) add(`Payment: ${pay.join(', ')}.`)
  const advance = label(ADVANCE_RULES, k.advance_rule)
  if (advance) add(`Advance payment: ${lowerFirst(advance)}.${k.advance_note ? ` ${k.advance_note}` : ''}`)
  else add(k.advance_note && `Advance payment: ${k.advance_note}`)
  add(k.advance_verify && `How the team checks an advance before confirming: ${k.advance_verify}`)

  if (k.order_mode === 'LINK') add(`Ordering: customers order on the website${k.website_url ? ` (${k.website_url})` : ''}. When someone wants to buy, help them choose and send the link; do not take the order in the chat.`)
  else if (k.order_mode === 'BOTH') add(`Ordering: help customers order in the chat, or send the website link${k.website_url ? ` (${k.website_url})` : ''} if they prefer.`)
  else if (k.order_mode === 'CHAT' && k.website_url) add(`The shop's website: ${k.website_url}.`)
  const extra = labels(COLLECT, k.collect)
  if (extra.length && k.order_mode !== 'LINK') add(`For a chat order, also ask for: ${extra.map(lowerFirst).join(', ')}.`)
  const repeat = labels(REPEAT_BACK, k.repeat_back)
  if (repeat.length && k.order_mode !== 'LINK') {
    add(`The order summary must show the ${repeat.filter((r) => r !== 'Product photo').map(lowerFirst).join(', ')}${(k.repeat_back ?? []).includes('PHOTO') ? '; also send the product photo with send_product_photos together with the summary' : ''}.`)
  }
  if (k.confirmed_when === 'DETAILS') add('An order counts as confirmed when the customer gives the details and says yes: after place_order, tell them it is confirmed.')
  else if (k.confirmed_when === 'ADVANCE') add('An order counts as confirmed only once the advance is paid: after place_order, tell them how to pay the advance and that the order is confirmed after it.')
  else if (k.confirmed_when === 'TEAM') add('An order counts as confirmed when the team calls and confirms it: after place_order, tell them the team will call to confirm.')
  if (k.combine === 'YES') add(`Several items can go in one parcel${k.combine_delivery === 'ONE' ? ' with one delivery charge' : k.combine_delivery === 'EACH' ? ', with a delivery charge for each item' : ''}.${k.combine_note ? ` ${k.combine_note}` : ''}`)
  else if (k.combine === 'NO') add(`Each item ships in its own parcel.${k.combine_note ? ` ${k.combine_note}` : ''}`)
  add(k.last_price && `When a customer asks for a lower price ("last price koto?"): ${k.last_price} Never offer any other discount.`)

  const ask = labels(PRICE_ASK, k.price_ask)
  if (ask.length) add(`When someone asks the price without saying which product ("price koto?"), ask for ${ask.map(lowerFirst).join(' or ')}.`)
  const sold = k.sold_out ?? []
  if (sold.length) {
    add(`When an item is sold out: ${[
      sold.includes('SIMILAR') && 'suggest a similar product that is in stock (search_products)',
      sold.includes('RESTOCK') && 'offer to let them know when it is back',
      sold.includes('TEAM') && 'offer to connect them with the team (hand_over)',
    ].filter(Boolean).join('; ')}.`)
  }
  if (k.photo_matches === 'TEAM') add('When a customer\'s photo looks like several products, hand over to the team instead of guessing.')
  const lookup = k.lookup
  if (lookup && lookup.length) {
    const share = labels(LOOKUP, lookup).map(lowerFirst)
    add(`Product details you may share from the catalog: ${share.join(', ')}.${!lookup.includes('STOCK') ? ' Do not say how many are left; say only whether it is available.' : ''}${!lookup.includes('PRICE') ? ' Do not tell prices; hand over price questions.' : ''}`)
  }
  add(k.product_extra && `More about the products: ${k.product_extra}`)
  add(k.size_chart && `Size chart: ${k.size_chart}`)
  add(k.size_ask && `To help choose a size, ask for: ${k.size_ask}`)
  const gifts = [k.gift_wrap && `gift wrapping${k.gift_charge ? ` (${k.gift_charge})` : ''}`, k.gift_note && 'a gift note', k.gift_hide_price && 'the price left off the invoice'].filter(Boolean)
  if (gifts.length) add(`Gift orders: ${gifts.join(', ')}. Put the customer's wish in the order note.`)
  if (preorderProducts.length || k.preorder_advance || k.preorder_days || k.preorder_note) {
    add(`Pre-orders${preorderProducts.length ? ` (${preorderProducts.slice(0, 20).join(', ')})` : ''}:${k.preorder_advance ? ` advance ${k.preorder_advance};` : ''}${k.preorder_days ? ` delivery in ${k.preorder_days};` : ''}${k.preorder_note ? ` ${k.preorder_note}` : ''}`.replace(/;$/, '.'))
  }

  if (k.return_days !== undefined && k.return_days !== null) {
    const days = Number(k.return_days)
    const pays = [
      k.return_pays_damaged && `a damaged item: ${lowerFirst(label(WHO_PAYS, k.return_pays_damaged) ?? '')} pays the delivery`,
      k.return_pays_wrong && `a wrong item: ${lowerFirst(label(WHO_PAYS, k.return_pays_wrong) ?? '')} pays the delivery`,
      k.return_pays_mind && (k.return_pays_mind === 'NOT_ALLOWED' ? 'no return for a change of mind' : `a change of mind: ${lowerFirst(label(WHO_PAYS, k.return_pays_mind) ?? '')} pays the delivery`),
    ].filter(Boolean)
    add(`Returns and exchanges: ${days > 0 ? `within ${days} day${days === 1 ? '' : 's'} of delivery` : 'none after delivery'}.${k.return_conditions ? ` ${k.return_conditions}` : ''}${pays.length ? ` For ${pays.join('; ')}.` : ''} Never promise a refund or a date yourself.`)
  }
  add(k.damaged_send && `For a damaged or wrong item, ask the customer to send: ${k.damaged_send} (and open a ticket with report_problem).`)
  add(k.late_delivery && `A late delivery, or the rider cannot reach them: ${k.late_delivery}`)
  const open = label(OPEN_PARCEL, k.open_parcel)
  if (open) add(`Opening the parcel before paying: ${lowerFirst(open)}.${k.open_parcel_check && k.open_parcel !== 'NO' ? ` They can check: ${k.open_parcel_check}` : ''}`)
  if (k.pickup === true) add(`Pickup from the shop: yes${k.pickup_address ? `, at ${k.pickup_address}` : ''}${k.pickup_hours ? `, ${k.pickup_hours}` : ''}.${k.pickup_note ? ` ${k.pickup_note}` : ''}`)
  else if (k.pickup === false) add('Pickup from the shop: no, every order is delivered.')

  const find = labels(FIND_BY, k.find_by)
  if (find.length) add(`To find a customer's order, ask for ${find.map(lowerFirst).join(' or ')}.`)
  if (k.cancel_how === 'TEAM') add('To cancel an order, take the request and hand over to the team (hand_over); you cannot cancel yourself.')
  else if (k.cancel_how === 'CALL') add('To cancel an order, the customer calls the shop; say so politely.')
  else if (k.cancel_how === 'NO') add('Orders cannot be cancelled after they are confirmed; offer to pass any problem to the team.')
  add(k.updates_note && `Order updates: ${k.updates_note}`)
  add(k.support_hours && `The team's hours: ${k.support_hours}.`)
  add(k.style_example && `Write in the shop's own voice, like this example from the team (in the customer's language, still short): "${k.style_example}"`)
  return lines.join('\n')
}
