// The AI assistant's setup (7 Dec 2026): what the store answers before the assistant talks to customers, the choices
// each answer offers (shared with the setup screens, src/features/inbox/ai-setup), and how the answers are told to the
// assistant. Delivery charges and times are the store's own delivery zones and free-delivery threshold (one source
// with New Order and the website); everything else lives in ai_settings.knowledge (keys checked by _ai_setup_spec).
// What the setup does not ask (product details, order updates, "price koto?", sold out, the order summary, several
// items, bargaining, an advance's check, damaged items, late parcels, sizes and care, look-alike photos, gifts) the
// assistant handles with the common-sense rules in prompt.ts. Pre-orders are asked: which out-of-stock products
// ("ALL", or "SOME" listed in ai_settings.preorder_products), the advance and how long they take.

export interface SetupKnowledge {
  store_name?: string
  sells?: string
  no_delivery?: string
  payment_methods?: string[]
  advance_rule?: string
  advance_note?: string
  return_days?: number
  return_conditions?: string
  return_pays_damaged?: string
  return_pays_wrong?: string
  return_pays_mind?: string
  style_example?: string
  support_hours?: string
  open_parcel?: string
  open_parcel_check?: string
  pickup?: boolean
  pickup_address?: string
  pickup_hours?: string
  pickup_note?: string
  /** Pre-orders for products that run out: every one ("ALL"), the ones picked ("SOME") or none ("NO"). */
  preorder?: 'ALL' | 'SOME' | 'NO'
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
export const WHO_PAYS: Choice[] = [{ value: 'SHOP', label: 'The shop' }, { value: 'CUSTOMER', label: 'The customer' }]
export const WHO_PAYS_MIND: Choice[] = [...WHO_PAYS, { value: 'NOT_ALLOWED', label: 'No return for a change of mind' }]
export const OPEN_PARCEL: Choice[] = [
  { value: 'YES', label: 'Yes, they can open and check it before paying' },
  { value: 'RIDER', label: 'Yes, but only in front of the rider' },
  { value: 'NO', label: 'No, they pay first' },
]
const label = (list: Choice[], v: string | undefined) => list.find((c) => c.value === v)?.label
const labels = (list: Choice[], vs: string[] | undefined) => (vs ?? []).map((v) => label(list, v)).filter(Boolean) as string[]
const tk = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** The setup's answers told to the assistant: facts it may share, and how the shop wants things done. */
export function setupPrompt(k: SetupKnowledge, delivery: DeliveryFacts | null | undefined): string {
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

  if (k.return_days !== undefined && k.return_days !== null) {
    const days = Number(k.return_days)
    const pays = [
      k.return_pays_damaged && `a damaged item: ${lowerFirst(label(WHO_PAYS, k.return_pays_damaged) ?? '')} pays the delivery`,
      k.return_pays_wrong && `a wrong item: ${lowerFirst(label(WHO_PAYS, k.return_pays_wrong) ?? '')} pays the delivery`,
      k.return_pays_mind && (k.return_pays_mind === 'NOT_ALLOWED' ? 'no return for a change of mind' : `a change of mind: ${lowerFirst(label(WHO_PAYS, k.return_pays_mind) ?? '')} pays the delivery`),
    ].filter(Boolean)
    add(`Returns and exchanges: ${days > 0 ? `within ${days} day${days === 1 ? '' : 's'} of delivery` : 'none after delivery'}.${k.return_conditions ? ` ${k.return_conditions}` : ''}${pays.length ? ` For ${pays.join('; ')}.` : ''} Never promise a refund or a date yourself.`)
  }
  const open = label(OPEN_PARCEL, k.open_parcel)
  if (open) add(`Opening the parcel before paying: ${lowerFirst(open)}.${k.open_parcel_check && k.open_parcel !== 'NO' ? ` They can check: ${k.open_parcel_check}` : ''}`)
  if (k.pickup === true) add(`Pickup from the shop: yes${k.pickup_address ? `, at ${k.pickup_address}` : ''}${k.pickup_hours ? `, ${k.pickup_hours}` : ''}.${k.pickup_note ? ` ${k.pickup_note}` : ''}`)
  else if (k.pickup === false) add('Pickup from the shop: no, every order is delivered.')
  if (k.preorder === 'ALL' || k.preorder === 'SOME') {
    add(`Pre-orders: ${k.preorder === 'ALL' ? 'any product that is out of stock' : 'only the out-of-stock products get_product marks pre_order'} can be pre-ordered${k.preorder_advance ? `; advance: ${k.preorder_advance}` : ''}${k.preorder_days ? `; it takes ${k.preorder_days}` : ''}.${k.preorder_note ? ` ${k.preorder_note}` : ''}`)
  } else if (k.preorder === 'NO') add('Pre-orders: not taken.')

  add(k.support_hours && `The team's hours: ${k.support_hours}.`)
  add(k.style_example && `Write in the shop's own voice, like this example from the team (in the customer's language, still short): "${k.style_example}"`)
  return lines.join('\n')
}
