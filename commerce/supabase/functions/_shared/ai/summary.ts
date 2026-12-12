// The words the assistant sends for an order: the itemized summary before the customer says yes, the change
// summary, the confirmation with the real order number, and an order's status. Written here, from the catalog's
// and the order's own numbers, so a price or total in the chat is never the model's guess.
import { type Lang, qty, taka } from './language.ts'

export interface SummaryLine { name: string; variant?: string | null; quantity: number; unit_price: number; line_total: number }
export interface Totals {
  lines: SummaryLine[]; subtotal: number; delivery_charge: number; discount?: number; total: number; delivery_zone?: string | null
  /** The coupon behind the discount (or the free delivery). */
  coupon?: string | null; delivery_discount?: number
}
export interface Customer { name: string; phone: string; address: string; /** The customer's note (gift box, a delivery time…), shown so they see it was taken. */ note?: string | null }

const item = (l: SummaryLine, lang: Lang) =>
  `• ${l.name}${l.variant ? ` (${l.variant})` : ''} × ${qty(l.quantity, lang)}: ${taka(l.line_total, lang)}`

const T = {
  EN: {
    title: 'Order summary', subtotal: 'Products', delivery: 'Delivery charge', free: 'Free', discount: 'Discount', off: 'off', total: 'Total', cod: 'cash on delivery',
    coupon: 'Coupon', freeDelivery: 'free delivery',
    name: 'Name', phone: 'Mobile', address: 'Address', note: 'Note', confirm: 'Reply "yes" to confirm this order.',
    changeTitle: (n: string) => `Order ${n}, after the change`, changeConfirm: 'Reply "yes" to make this change.',
    placed: (n: string, t: string) => `Your order is placed. Order number: ${n}. Total ${t}, cash on delivery. Thank you!`,
    changed: (n: string, t: string) => `Order ${n} is updated. New total ${t}.`,
  },
  BN: {
    title: 'অর্ডারের বিবরণ', subtotal: 'পণ্যের দাম', delivery: 'ডেলিভারি চার্জ', free: 'ফ্রি', discount: 'ছাড়', off: 'ছাড়', total: 'মোট', cod: 'ক্যাশ অন ডেলিভারি',
    coupon: 'কুপন', freeDelivery: 'ফ্রি ডেলিভারি',
    name: 'নাম', phone: 'মোবাইল', address: 'ঠিকানা', note: 'নোট', confirm: 'অর্ডারটি কনফার্ম করতে "হ্যাঁ" লিখুন।',
    changeTitle: (n: string) => `অর্ডার ${n}, পরিবর্তনের পর`, changeConfirm: 'পরিবর্তনটি করতে "হ্যাঁ" লিখুন।',
    placed: (n: string, t: string) => `আপনার অর্ডার হয়ে গেছে। অর্ডার নম্বর: ${n}। মোট ${t}, ক্যাশ অন ডেলিভারি। ধন্যবাদ!`,
    changed: (n: string, t: string) => `অর্ডার ${n} আপডেট হয়েছে। নতুন মোট ${t}।`,
  },
  BANGLISH: {
    title: 'Order summary', subtotal: 'Product er dam', delivery: 'Delivery charge', free: 'Free', discount: 'Discount', off: 'chhar', total: 'Total', cod: 'cash on delivery',
    coupon: 'Coupon', freeDelivery: 'free delivery',
    name: 'Nam', phone: 'Mobile', address: 'Thikana', note: 'Note', confirm: 'Order confirm korte "ji" ba "yes" likhun.',
    changeTitle: (n: string) => `Order ${n}, change er por`, changeConfirm: 'Change ta korte "ji" ba "yes" likhun.',
    placed: (n: string, t: string) => `Apnar order hoye geche. Order number: ${n}. Total ${t}, cash on delivery. Dhonnobad!`,
    changed: (n: string, t: string) => `Order ${n} update hoyeche. Notun total ${t}.`,
  },
} as const

function totalsBlock(t: Totals, lang: Lang): string[] {
  const w = T[lang]
  return [
    ...t.lines.map((l) => item(l, lang)),
    `${w.subtotal}: ${taka(t.subtotal, lang)}`,
    // Free only when the store's own pricing made it free (its free-delivery offer, a coupon).
    `${w.delivery}${t.delivery_zone ? ` (${t.delivery_zone})` : ''}: ${Number(t.delivery_charge) > 0 ? taka(t.delivery_charge, lang) : w.free}`,
    ...(t.discount ? [`${t.coupon ? `${w.coupon} ${t.coupon}` : w.discount}: ${taka(t.discount, lang)}${t.coupon ? ` ${w.off}` : ''}`] : []),
    ...(t.coupon && !t.discount && t.delivery_discount ? [`${w.coupon} ${t.coupon}: ${w.freeDelivery}`] : []),
    `${w.total}: ${taka(t.total, lang)} (${w.cod})`,
  ]
}

export function orderSummary(t: Totals, c: Customer, lang: Lang): string {
  const w = T[lang]
  return [w.title, ...totalsBlock(t, lang), `${w.name}: ${c.name}`, `${w.phone}: ${c.phone}`, `${w.address}: ${c.address}`, ...noteLine(c, lang), '', w.confirm].join('\n')
}

export function changeSummary(orderNumber: string, t: Totals, c: Customer, lang: Lang): string {
  const w = T[lang]
  return [w.changeTitle(orderNumber), ...totalsBlock(t, lang), `${w.name}: ${c.name}`, `${w.phone}: ${c.phone}`, `${w.address}: ${c.address}`, ...noteLine(c, lang), '', w.changeConfirm].join('\n')
}

const noteLine = (c: { note?: string | null }, lang: Lang) => (c.note?.trim() ? [`${T[lang].note}: ${c.note.trim()}`] : [])

/**
 * The customer asked for a note (the owner, 12 Dec 2026: "when I told to add the note, it should reply like yes sir,
 * we will add the note", in the chat's language). Said first, so they see it was taken.
 */
const NOTE = {
  EN: { added: (n: string) => `Sure, I've added your note: ${n}`, onOrder: (o: string, n: string) => `Sure, I've added your note to order ${o} ✅\nNote: ${n}` },
  BANGLISH: { added: (n: string) => `Ji, apnar note ta add kore dilam: ${n}`, onOrder: (o: string, n: string) => `Ji, order ${o} e apnar note ta add kore diyechi ✅\nNote: ${n}` },
  BN: { added: (n: string) => `জি, আপনার নোটটা যোগ করে দিলাম: ${n}`, onOrder: (o: string, n: string) => `জি, অর্ডার ${o} এ আপনার নোটটা যোগ করে দিয়েছি ✅\nনোট: ${n}` },
} as const
export const noteAddedText = (note: string, lang: Lang) => NOTE[lang].added(note.trim())
export const noteOnOrderText = (orderNumber: string, note: string, lang: Lang) => NOTE[lang].onOrder(orderNumber, note.trim())

export const placedText = (orderNumber: string, total: number, lang: Lang) => T[lang].placed(orderNumber, taka(total, lang))

/**
 * What is still needed for the order, in the owner's words (8 Dec 2026): "To place your order, we need: 1. Mobile number
 * 2. Delivery address". Only what is missing; the name only when the chat has none; just the area when the address has
 * no area or district (the delivery charge depends on it).
 */
const ASK = {
  EN: { head: 'To place your order, we need:', name: 'Your name', phone: 'Mobile number', badPhone: 'Mobile number (11 digits, starting with 01)',
    address: 'Delivery address (with area and district)', area: 'Which area and district is the address in? (For example: Mirpur, Dhaka) The delivery charge depends on it.' },
  BANGLISH: { head: 'Order korte amader lagbe:', name: 'Apnar nam', phone: 'Mobile number', badPhone: 'Mobile number (01 diye shuru, 11 digit)',
    address: 'Delivery address (area o district soho)', area: 'Delivery charge er jonno apnar area ar district ta bolben? (Jemon: Mirpur, Dhaka)' },
  BN: { head: 'অর্ডার করতে আমাদের লাগবে:', name: 'আপনার নাম', phone: 'মোবাইল নম্বর', badPhone: 'মোবাইল নম্বর (০১ দিয়ে শুরু, ১১ সংখ্যা)',
    address: 'ডেলিভারি ঠিকানা (এলাকা ও জেলা সহ)', area: 'ডেলিভারি চার্জ জানাতে আপনার এলাকা আর জেলাটা বলবেন? (যেমন: মিরপুর, ঢাকা)' },
} as const

/** The shop's last few messages already ask for the order details (in any language): the question is not introduced again. */
export function detailsAsked(messages: Array<{ direction: string; body: string | null }>): boolean {
  const heads = (Object.values(ASK) as Array<{ head: string; area: string }>).flatMap((w) => [w.head, w.area])
  return messages.filter((m) => m.direction === 'OUT').slice(-3).some((m) => heads.some((h) => (m.body ?? '').includes(h.slice(0, 24))))
}

export interface MissingDetails { name?: boolean; phone?: boolean | 'invalid'; address?: boolean; area?: boolean }
export function detailsAsk(m: MissingDetails, lang: Lang): string | null {
  const w = ASK[lang]
  const wanted: Array<string | null> = [m.name ? w.name : null, m.phone ? (m.phone === 'invalid' ? w.badPhone : w.phone) : null,
    m.address || (m.area && (m.name || m.phone)) ? w.address : null]
  const items = wanted.filter((x): x is string => !!x)
  if (!items.length) return m.area ? w.area : null
  return [w.head, ...items.map((t, i) => `${qty(i + 1, lang)}. ${t}`)].join('\n')
}

/** An order the assistant placed, for the confirmation. */
export interface Placed { number: string; lines: SummaryLine[]; delivery_charge: number; discount?: number; coupon?: string | null; total: number; phone: string; address: string; days?: string | null; note?: string | null }

/** "1-2" (a delivery area's working days) in words: "1 to 2 working days"; null when it is not a number of days. */
function daysText(raw: string | null | undefined, lang: Lang): string | null {
  const t = (raw ?? '').trim()
  const range = /^(\d+)\s*(?:-|–|to)\s*(\d+)\s*(?:working\s+)?(?:days?)?$/i.exec(t)
  const one = /^(\d+)\s*(?:working\s+)?(?:days?)?$/i.exec(t)
  if (!range && !one) return null
  const [a, b] = range ? [Number(range[1]), Number(range[2])] : [Number(one![1]), null]
  if (lang === 'BN') return b !== null ? `${qty(a, lang)} থেকে ${qty(b, lang)} কর্মদিবস` : `${qty(a, lang)} কর্মদিবস`
  if (lang === 'BANGLISH') return b !== null ? `${a} theke ${b} working day` : `${a} working day`
  return b !== null ? `${a} to ${b} working days` : `${a} working day${a === 1 ? '' : 's'}`
}

const PLACED = {
  EN: { ok: 'Your Order has been placed successfully ✅', number: 'Order number', delivery: 'Delivery Charge', free: 'Free', discount: 'Discount', total: 'Total',
    details: 'Delivery Details', phone: 'Phone Number', address: 'Address', thanks: 'Thank you for ordering', unit: 'Taka',
    when: (d: string | null) => (d ? `We hope you will receive your order within ${d}.` : 'We hope you will receive your order soon.') },
  BANGLISH: { ok: 'Apnar order successfully place hoyeche ✅', number: 'Order number', delivery: 'Delivery charge', free: 'Free', discount: 'Discount', total: 'Total',
    details: 'Delivery details', phone: 'Phone number', address: 'Address', thanks: 'Order korar jonno dhonnobad', unit: 'taka',
    when: (d: string | null) => (d ? `Asha kori ${d} er moddhe order ta peye jaben.` : 'Asha kori khub taratari order ta peye jaben.') },
  BN: { ok: 'আপনার অর্ডার সফলভাবে হয়েছে ✅', number: 'অর্ডার নম্বর', delivery: 'ডেলিভারি চার্জ', free: 'ফ্রি', discount: 'ছাড়', total: 'মোট',
    details: 'ডেলিভারির তথ্য', phone: 'ফোন নম্বর', address: 'ঠিকানা', thanks: 'অর্ডার করার জন্য ধন্যবাদ', unit: 'টাকা',
    when: (d: string | null) => (d ? `আশা করছি ${d}ের মধ্যে অর্ডারটি পেয়ে যাবেন।` : 'আশা করছি খুব শিগগিরই অর্ডারটি পেয়ে যাবেন।') },
} as const

/**
 * The confirmation once the order is in, as the owner wrote it (8 Dec 2026), from the confirmed summary's own numbers:
 *   Your Order has been placed successfully ✅ / Order number / each product x quantity and its price / Delivery Charge /
 *   Total / Delivery Details: Phone Number, Address / when it should arrive / Thank you for ordering
 */
export function placedConfirmation(p: Placed, lang: Lang): string {
  const w = PLACED[lang]
  const money = (n: number) => `${taka(n, lang).replace('৳', '')} ${w.unit}`
  return [
    w.ok,
    `${w.number}: ${p.number}`,
    '',
    ...p.lines.flatMap((l) => [`${l.name}${l.variant ? ` (${l.variant})` : ''} x ${qty(l.quantity, lang)}`, money(l.line_total)]),
    '',
    ...(p.discount ? [`${w.discount}${p.coupon ? ` (${p.coupon})` : ''}: ${money(p.discount)}`] : []),
    `${w.delivery} ${Number(p.delivery_charge) > 0 ? money(p.delivery_charge) : w.free}`,
    `${w.total}: ${money(p.total)}`,
    '',
    w.details,
    `${w.phone}: ${p.phone}`,
    `${w.address}: ${p.address}`,
    ...(p.note?.trim() ? [`${T[lang].note}: ${p.note.trim()}`] : []),
    '',
    w.when(daysText(p.days, lang)),
    w.thanks,
  ].join('\n')
}

// The ticket number the customer can quote (digits as they are, so it matches the team's screen).
const TICKET = {
  EN: { sorry: (n: string) => `Sorry about this. We have noted it as ticket ${n}.`, number: (n: string) => `Your ticket number is ${n}.` },
  BN: { sorry: (n: string) => `এর জন্য আমরা দুঃখিত। বিষয়টি টিকিট ${n} হিসেবে নেওয়া হয়েছে।`, number: (n: string) => `আপনার টিকিট নম্বর ${n}।` },
  BANGLISH: { sorry: (n: string) => `Er jonno amra dukkhito. Bishoy ta ticket ${n} hishebe neya hoyeche.`, number: (n: string) => `Apnar ticket number ${n}.` },
} as const
/** "Sorry … ticket 1001" when nothing else was said, else just the number to add to the reply. */
export const ticketText = (number: string, lang: Lang, alone: boolean) => (alone ? TICKET[lang].sorry(number) : TICKET[lang].number(number))
export const changedText = (orderNumber: string, total: number, lang: Lang) => T[lang].changed(orderNumber, taka(total, lang))

// A pre-order passed to the team: the customer hears who confirms it.
const PREORDER = {
  EN: 'Your preorder is with our team; they will confirm it and the advance with you.',
  BN: 'আপনার প্রি অর্ডারটি আমাদের টিমের কাছে পাঠানো হয়েছে; তারা আপনার সাথে অর্ডার আর অ্যাডভান্স কনফার্ম করবে।',
  BANGLISH: 'Apnar preorder ta amader team er kache pathano hoyeche; tara apnar sathe order ar advance confirm korbe.',
} as const
export const preorderText = (lang: Lang) => PREORDER[lang]

/** Whether a reply already carries this amount (৳2,560, 2560, ২,৫৬০…). */
export function mentionsAmount(text: string, amount: number): boolean {
  const plain = String(Math.round(amount))
  const digits = text.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/[,\s]/g, '')
  return digits.includes(plain)
}

export interface OrderView {
  number: string
  web_number?: string | null
  stage: string
  status: string
  total: number
  cod_amount?: number | null
  placed_at?: string
  shipment?: { courier?: string | null; tracking_number?: string | null; tracking_url?: string | null; status?: string | null } | null
  last_update?: { message?: string | null; at?: string | null } | null
  lock?: string | null
}

const STAGE: Record<string, Record<Lang, string>> = {
  WEB: { EN: 'received, waiting for our confirmation call', BN: 'পেয়েছি, কনফার্মেশনের অপেক্ষায়', BANGLISH: 'peyechi, confirmation er opekkhay' },
  PENDING: { EN: 'confirmed and being prepared', BN: 'কনফার্ম হয়েছে, প্রস্তুত হচ্ছে', BANGLISH: 'confirm hoyeche, ready kora hocche' },
  PRE_ORDER: { EN: 'a preorder, waiting for stock', BN: 'প্রি অর্ডার, স্টক আসার অপেক্ষায়', BANGLISH: 'preorder, stock asar opekkhay' },
  RTS: { EN: 'packed and ready for the courier', BN: 'প্যাক করা হয়েছে, কুরিয়ারে দেওয়ার অপেক্ষায়', BANGLISH: 'pack kora hoyeche, courier e deyar opekkhay' },
  SHIPPED: { EN: 'with the courier', BN: 'কুরিয়ারে আছে', BANGLISH: 'courier e ache' },
  DELIVERED: { EN: 'delivered', BN: 'ডেলিভারি হয়েছে', BANGLISH: 'delivery hoyeche' },
  PARTIAL: { EN: 'partly delivered', BN: 'আংশিক ডেলিভারি হয়েছে', BANGLISH: 'partial delivery hoyeche' },
  RETURN_PENDING: { EN: 'on its way back to us', BN: 'আমাদের কাছে ফেরত আসছে', BANGLISH: 'amader kache ferot asche' },
  RETURNED: { EN: 'returned to us', BN: 'ফেরত এসেছে', BANGLISH: 'ferot esheche' },
  CANCELLED: { EN: 'cancelled', BN: 'বাতিল হয়েছে', BANGLISH: 'cancel hoyeche' },
  LOST: { EN: 'reported lost by the courier; our team is checking', BN: 'কুরিয়ার হারিয়েছে বলেছে; আমাদের টিম দেখছে', BANGLISH: 'courier harieche bolche; amader team dekhche' },
}

/** One line a customer understands: "Order 1046: with the courier (Steadfast). Tracking: https://…". */
export function statusLine(o: OrderView, lang: Lang): string {
  const stage = STAGE[o.stage]?.[lang] ?? o.status.toLowerCase().replace(/_/g, ' ')
  const courier = o.shipment?.courier ? ` (${o.shipment.courier})` : ''
  const track = o.shipment?.tracking_url
    ? { EN: ` Tracking: ${o.shipment.tracking_url}`, BN: ` ট্র্যাকিং: ${o.shipment.tracking_url}`, BANGLISH: ` Tracking: ${o.shipment.tracking_url}` }[lang]
    : o.shipment?.tracking_number ? { EN: ` Tracking number: ${o.shipment.tracking_number}`, BN: ` ট্র্যাকিং নম্বর: ${o.shipment.tracking_number}`, BANGLISH: ` Tracking number: ${o.shipment.tracking_number}` }[lang] : ''
  const order = { EN: 'Order', BN: 'অর্ডার', BANGLISH: 'Order' }[lang]
  return `${order} ${o.number}: ${stage}${courier}.${track}`
}

const LOCK: Record<string, Record<Lang, string>> = {
  PRINTED: { EN: 'its parcel label is already printed and it is being packed', BN: 'পার্সেল লেবেল প্রিন্ট হয়ে গেছে, প্যাকিং চলছে', BANGLISH: 'parcel label print hoye geche, packing cholche' },
  PACKED: { EN: 'it is already packed for the courier', BN: 'কুরিয়ারের জন্য প্যাক হয়ে গেছে', BANGLISH: 'courier er jonno pack hoye geche' },
  BOOKED: { EN: 'it is already booked with the courier', BN: 'কুরিয়ারে বুক হয়ে গেছে', BANGLISH: 'courier e book hoye geche' },
  SHIPPED: { EN: 'it has already been shipped', BN: 'পাঠানো হয়ে গেছে', BANGLISH: 'pathano hoye geche' },
  CANCELLED: { EN: 'it is cancelled', BN: 'বাতিল হয়েছে', BANGLISH: 'cancel hoyeche' },
  MERGED: { EN: 'it was merged into another order', BN: 'অন্য অর্ডারের সাথে যুক্ত হয়েছে', BANGLISH: 'onno order er sathe merge hoyeche' },
  NOT_PENDING: { EN: 'it is past the stage where it can change', BN: 'পরিবর্তনের ধাপ পার হয়ে গেছে', BANGLISH: 'change er stage par hoye geche' },
}
/** Why an order cannot change, as one sentence in the customer's language ("Order 1046: parcel label print hoye geche …"). */
export function lockReason(lock: string, lang: Lang, number: string): string {
  const why = LOCK[lock]?.[lang] ?? LOCK.NOT_PENDING[lang]
  if (lang === 'BN') return `অর্ডার ${number}: ${why}, তাই এখন আর পরিবর্তন করা যাবে না।`
  if (lang === 'BANGLISH') return `Order ${number}: ${why}, tai ekhon ar change kora jabe na.`
  return `Order ${number} can't be changed now: ${why}.`
}

// A customer's payment proof passed to the team (AI Management → Advance payment): who checks it.
const PAYMENT = {
  EN: { thanks: 'Thank you! ', text: 'Our team will check the payment and confirm it with you.' },
  BN: { thanks: 'ধন্যবাদ! ', text: 'আমাদের টিম পেমেন্টটি যাচাই করে আপনাকে জানাবে।' },
  BANGLISH: { thanks: 'Dhonnobad! ', text: 'Amader team payment ta check kore apnake janabe.' },
} as const
/** Who checks the payment; with the thanks when nothing else was said. */
export const paymentText = (lang: Lang, alone = true) => `${alone ? PAYMENT[lang].thanks : ''}${PAYMENT[lang].text}`

// ---------------------------------------------------------------------------------------------------------------
// Texts the engine writes itself, so the customer always hears them, in their language, whatever the AI model wrote
// (the owner's live chat, 10 Dec 2026: a quantity change was applied and nothing was said; "cancel" got no answer).

const DONE = {
  EN: {
    changed: (n: string) => `Done, order ${n} is updated ✅`,
    cancelled: (n: string) => `Order ${n} is cancelled ✅ Nothing will be sent and there is nothing to pay. Tell us any time you would like to order again.`,
    dropped: 'No problem, nothing was ordered. Tell us any time you would like to order.',
    confirming: 'Sure, confirming this for you:',
    notOurs: 'Sorry, this is not one of our products. We do not sell this kind of product.',
    weHave: (kinds: string) => `We have: ${kinds}. Tell us which one you would like to see.`,
  },
  BN: {
    changed: (n: string) => `জি, অর্ডার ${n} আপডেট হয়ে গেছে ✅`,
    cancelled: (n: string) => `অর্ডার ${n} বাতিল করা হয়েছে ✅ কিছু পাঠানো হবে না, কোনো টাকাও লাগবে না। আবার অর্ডার করতে চাইলে জানাবেন।`,
    dropped: 'ঠিক আছে, কোনো অর্ডার করা হয়নি। অর্ডার করতে চাইলে জানাবেন।',
    confirming: 'জি, আপনার জন্য কনফার্ম করছি:',
    notOurs: 'দুঃখিত, এটা আমাদের পণ্য না। আমরা এই ধরনের পণ্য বিক্রি করি না।',
    weHave: (kinds: string) => `আমাদের আছে: ${kinds}। কোনটা দেখতে চান জানাবেন।`,
  },
  BANGLISH: {
    changed: (n: string) => `Ji, order ${n} update hoye geche ✅`,
    cancelled: (n: string) => `Order ${n} cancel kore deya hoyeche ✅ Kichu pathano hobe na, kono taka o lagbe na. Abar order korte chaile janaben.`,
    dropped: 'Thik ache, kono order kora hoyni. Order korte chaile janaben.',
    confirming: 'Ji, apnar jonno confirm korchi:',
    notOurs: 'Sorry, eta amader product na. Amra ei dhoroner product sell kori na.',
    weHave: (kinds: string) => `Amader ache: ${kinds}. Kon ta dekhte chan janaben.`,
  },
} as const

/** The order as it is after a change the customer confirmed: its products, the delivery charge and the new total. */
export function changedConfirmation(orderNumber: string, t: Totals | null | undefined, total: number, lang: Lang,
  before?: Array<{ name: string; variant?: string | null; quantity: number }> | null): string {
  if (!t) return [DONE[lang].changed(orderNumber), `${T[lang].total}: ${taka(total, lang)} (${T[lang].cod})`].join('\n')
  return [DONE[lang].changed(orderNumber), ...quantityChanges(t, before, lang), ...totalsBlock(t, lang)].join('\n')
}

const QUANTITY = {
  EN: (name: string, from: string, to: string) => `${name}: quantity changed from ${from} to ${to}.`,
  BN: (name: string, from: string, to: string) => `${name} এর পরিমাণ ${from}টা থেকে ${to}টা করা হয়েছে।`,
  BANGLISH: (name: string, from: string, to: string) => `${name} er quantity ${from} ta theke ${to} ta kora hoyeche.`,
} as const
/**
 * What changed, said plainly (the owner, 11 Dec 2026: "state the item and new quantity"): one line for each product
 * whose quantity is not what it was, "Moon Ring er quantity 1 ta theke 2 ta kora hoyeche." No "bhaiya" or "apu": the
 * customer may be either.
 */
function quantityChanges(t: Totals, before: Array<{ name: string; variant?: string | null; quantity: number }> | null | undefined, lang: Lang): string[] {
  if (!before?.length) return []
  const same = (a: { name: string; variant?: string | null }, b: { name: string; variant?: string | null }) => a.name === b.name && (a.variant ?? '') === (b.variant ?? '')
  return t.lines
    .map((l) => ({ l, was: before.find((b) => same(b, l)) }))
    .filter((x) => x.was && x.was.quantity !== x.l.quantity)
    .map((x) => QUANTITY[lang](`${x.l.name}${x.l.variant ? ` (${x.l.variant})` : ''}`, qty(x.was!.quantity, lang), qty(x.l.quantity, lang)))
}

const PHOTO_ASK = {
  EN: { one: (a: string) => `I can't tell from the photo which product this is. Do you mean ${a}?`, two: (a: string, b: string) => `I can't tell from the photo which product this is. Do you mean ${a} or ${b}?`,
    none: 'I can\'t tell from the photo which product this is. Could you tell me its name, or which of our posts you saw it in?' },
  BN: { one: (a: string) => `ছবিটা দেখে ঠিক বুঝতে পারছি না কোন প্রোডাক্টটা। আপনি কি ${a} এর কথা বলছেন?`, two: (a: string, b: string) => `ছবিটা দেখে ঠিক বুঝতে পারছি না কোন প্রোডাক্টটা। আপনি কি ${a} নাকি ${b} এর কথা বলছেন?`,
    none: 'ছবিটা দেখে ঠিক বুঝতে পারছি না কোন প্রোডাক্টটা। প্রোডাক্টের নামটা, বা আমাদের কোন পোস্টে দেখেছেন, একটু বলবেন?' },
  BANGLISH: { one: (a: string) => `Chobi ta dekhe thik bujhte parchi na kon product ta. Apni ki ${a} er kotha bolchen?`, two: (a: string, b: string) => `Chobi ta dekhe thik bujhte parchi na kon product ta. Apni ki ${a} naki ${b} er kotha bolchen?`,
    none: 'Chobi ta dekhe thik bujhte parchi na kon product ta. Product er nam ta, ba amader kon post e dekhechen, ektu bolben?' },
} as const
/**
 * One focused question for a photo that could be one of the shop's products but matches none with confidence: the one
 * or two it came closest to are named (never shown or priced); with none close, the product's name is asked.
 */
export function photoAskText(lang: Lang, close: string[]): string {
  const p = PHOTO_ASK[lang]
  return close.length >= 2 ? p.two(close[0], close[1]) : close.length === 1 ? p.one(close[0]) : p.none
}

/** An order cancelled at the customer's word. */
export const cancelledText = (orderNumber: string, lang: Lang) => DONE[lang].cancelled(orderNumber)
/** A summary the customer did not want after all: nothing was ordered. */
export const droppedText = (lang: Lang) => DONE[lang].dropped

/** What is being ordered, said before the details are asked ("Ji, apnar jonno confirm korchi: • Moon Ring × 1"). */
export function confirmingLine(lines: Array<{ name: string; variant?: string | null; quantity: number }>, lang: Lang): string {
  const items = lines.map((l) => `• ${l.name}${l.variant ? ` (${l.variant})` : ''} × ${qty(l.quantity, lang)}`)
  return items.length ? [DONE[lang].confirming, ...items].join('\n') : ''
}

const STILL = {
  EN: 'Sorry for the wait. Our team is still checking this for you and will reply here. Meanwhile, tell us if there is anything else we can help with.',
  BN: 'দেরি হওয়ার জন্য দুঃখিত। আমাদের টিম বিষয়টি দেখছে, এখানেই জানাবে। এর মধ্যে আর কিছু জানতে চাইলে বলুন।',
  BANGLISH: 'Deri hoyar jonno dukkhito. Amader team bishoy ta dekhche, ekhanei janabe. Er moddhe ar kichu jante chaile bolun.',
} as const
/** The team has not answered in the store's time and the assistant still has no answer: the customer is not left in silence. */
export const stillCheckingText = (lang: Lang) => STILL[lang]

/** A photo of something the shop does not sell at all (another shop's earphones in a jewellery shop). */
export function notOursText(lang: Lang, kinds: string[] = []): string {
  const have = kinds.map((k) => k.trim()).filter(Boolean).slice(0, 6)
  return [DONE[lang].notOurs, have.length ? DONE[lang].weHave(have.join(', ')) : ''].filter(Boolean).join(' ')
}
