// COD wallet: Steadfast's payments, in the shape cod_wallet_record_payout() stores.
//
// Steadfast documents the paths (GET /get_balance, /payments, /payments/{id}) and a payment's fields
// (payment_id, amount, method, due_bills, paid_bills, charges, total, status_label, created_at, ready_at,
// paid_at), but not what each amount means, nor how a payment lists its parcels. So this reads defensively:
//   * the amount paid: `total`, else `amount` (equal in Steadfast's own example); the courier's whole answer
//     is kept, and the parcel-by-parcel check shows any difference from the orders;
//   * paid: a paid date, or a status label "paid"; anything else is ready, not paid yet;
//   * the parcels: the `consignments` list, or any list of objects carrying a consignment id or invoice;
//     a figure missing from a parcel is filled in from Fullfilio's own records by the database.

export interface PayoutParcel {
  consignment_id: string | null
  order_ref: string | null
  courier_status: string | null
  cod_collected: number | null
  delivery_fee: number | null
  return_fee: number | null
  cod_fee: number | null
  other_fee: number | null
  payout: number | null
}

export interface Payout {
  external_id: string
  status: 'READY' | 'PAID'
  amount: number | null
  method: string | null
  ready_at: string | null
  paid_at: string | null
  payload: Record<string, unknown>
  parcels?: PayoutParcel[]
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
/** Steadfast sends local time without a zone ("2026-02-27 16:27:20"): read it as Dhaka time. */
function courierTime(v: unknown): string | null {
  const t = v === null || v === undefined ? '' : String(v).trim()
  if (!t) return null
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(t) && !Number.isNaN(Date.parse(t))) return new Date(t).toISOString()
  const m = t.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/)
  if (!m) return null
  const d = new Date(`${m[1]}T${m[2] ? (m[2].length === 5 ? `${m[2]}:00` : m[2]) : '00:00:00'}+06:00`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

const text = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim())

function money(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(String(v).replace(/,/g, ''))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

const first = (o: Obj, keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]
  return undefined
}

/** The list of payments in a /payments answer ({payments: [...]}, a bare list, {data: [...]} or {data: {data: [...]}}). */
export function paymentList(body: unknown): Obj[] {
  const pick = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) : null)
  if (Array.isArray(body)) return body.filter(isObj)
  if (!isObj(body)) return []
  return pick(body.payments) ?? (isObj(body.payments) ? pick(body.payments.data) : null)
    ?? pick(body.data) ?? (isObj(body.data) ? pick(body.data.data) : null) ?? []
}

/** One payment, from the list or the detail answer ({payment: {...}} or the payment itself). */
export function normalizePayment(raw: unknown): Payout | null {
  const p = isObj(raw) && isObj(raw.payment) ? raw.payment : raw
  if (!isObj(p)) return null
  const id = text(first(p, ['payment_id', 'id', 'invoice_id', 'invoice']))
  if (!id) return null
  const paidAt = courierTime(p.paid_at)
  const label = (text(p.status_label) ?? text(p.status) ?? '').toLowerCase()
  const paid = !!paidAt || (/\bpaid\b/.test(label) && !/\b(un|not)\s*paid\b/.test(label))
  return {
    external_id: id.slice(0, 80),
    status: paid ? 'PAID' : 'READY',
    amount: money(first(p, ['total', 'amount', 'net_amount', 'payable_amount'])),
    method: text(p.method)?.slice(0, 60) ?? null,
    ready_at: courierTime(p.ready_at) ?? courierTime(p.created_at),
    paid_at: paidAt,
    payload: Object.fromEntries(Object.entries(p).filter(([, v]) => !Array.isArray(v))),
  }
}

const PARCEL_KEYS = ['consignment_id', 'cid', 'tracking_code', 'invoice', 'merchant_invoice']

/** The parcels of a payment: its `consignments`, or any list of objects that name a parcel. */
export function payoutParcels(detail: unknown): PayoutParcel[] {
  const lists: Obj[][] = []
  const walk = (v: unknown, depth: number) => {
    if (depth > 4) return
    if (Array.isArray(v)) {
      const objs = v.filter(isObj)
      if (objs.length && objs.some((o) => PARCEL_KEYS.some((k) => text(o[k])))) lists.push(objs)
      else for (const x of v) walk(x, depth + 1)
    } else if (isObj(v)) {
      for (const x of Object.values(v)) walk(x, depth + 1)
    }
  }
  const root = isObj(detail) && isObj(detail.payment) ? { ...detail.payment, ...detail } : detail
  if (isObj(root) && Array.isArray(root.consignments)) lists.push(root.consignments.filter(isObj))
  else walk(root, 0)

  const seen = new Set<string>()
  const out: PayoutParcel[] = []
  for (const o of lists.flat()) {
    const consignment = text(first(o, ['consignment_id', 'cid', 'tracking_code']))
    const ref = text(first(o, ['invoice', 'merchant_invoice', 'order_id']))
    const key = consignment ?? ref
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({
      consignment_id: consignment,
      order_ref: ref,
      courier_status: text(first(o, ['status', 'delivery_status']))?.slice(0, 60) ?? null,
      cod_collected: money(first(o, ['cod_amount', 'collected_amount', 'cash_collection', 'cod'])),
      delivery_fee: money(first(o, ['delivery_charge', 'delivery_fee'])),
      return_fee: money(first(o, ['return_charge', 'return_fee'])),
      cod_fee: money(first(o, ['cod_charge', 'cod_fee', 'collection_charge'])),
      other_fee: null,
      payout: money(first(o, ['payable_amount', 'payable', 'net_amount'])),
    })
  }
  return out
}

// Pathao's payment invoices, read from its merchant panel (its merchant API has no payments call). The panel's
// own pages show what is read here:
//   * the invoices: GET /api/v1/monetary/invoices/receivable?type=all → {data: {data: [{order_invoice_id,
//     invoice_created_at, status, is_payable, collected_amount, delivery_fee, cod_fee, total_fee, receivable_amount, …}], total}};
//   * an invoice's parcels: GET /api/v1/monetary/invoices/{id}/breakdown → [{consignment_id, merchant_order_id,
//     invoice_type, collectable_amount, collected_amount, delivery_fee, cash_on_delivery_fee, additional_charge,
//     discount, compensation_cost, payout}]. The panel pays out per parcel: collected − (delivery fee + COD fee +
//     additional charge − discount − compensation);
//   * parcels not paid yet: GET /api/v1/monetary/preparing-for-invoice (parcels done but on no invoice yet, with
//     their transfer status) and /payment-in-review; with the parcels of the invoices not paid yet. The panel counts
//     a finished parcel (delivered, partly delivered, returned) as collected − its final fee; one still on the way
//     is not owed yet.

/** One Pathao invoice from its list (the amount comes from its parcels). */
export function normalizePathaoInvoice(raw: unknown): Payout | null {
  if (!isObj(raw)) return null
  // Pathao's invoice list calls the invoice number order_invoice_id (its panel opens an invoice by it).
  const id = text(first(raw, ['order_invoice_id', 'invoice_id', 'invoice_no', 'id']))
  if (!id) return null
  const label = (text(raw.status) ?? text(raw.transfer_status) ?? '').toLowerCase()
  const paid = /\bpaid\b/.test(label) && !/\b(un|not)\s*paid\b/.test(label)
  const made = courierTime(first(raw, ['invoice_created_at', 'created_at']))
  return {
    external_id: id.slice(0, 80),
    status: paid ? 'PAID' : 'READY',
    amount: null,
    method: text(first(raw, ['payout_method', 'payment_method', 'transfer_method']))?.slice(0, 60) ?? null,
    ready_at: made,
    paid_at: paid ? courierTime(first(raw, ['paid_at', 'transferred_at', 'paid_out_at', 'updated_at'])) ?? made : null,
    payload: Object.fromEntries(Object.entries(raw).filter(([, v]) => !Array.isArray(v) && !isObj(v))),
  }
}

/** The rows of a panel list: a bare list, {data: [...]}, {data: {data: [...]}} or {data: {orders: [...]}}. */
export function panelRows(body: unknown): Obj[] {
  const pick = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) : null)
  if (Array.isArray(body)) return body.filter(isObj)
  if (!isObj(body)) return []
  const d = body.data
  return pick(d) ?? (isObj(d) ? pick(d.data) ?? pick(d.orders) ?? pick(d.items) : null) ?? pick(body.orders) ?? []
}

/** The panel said, in a known shape, that there is nothing (an empty list). */
export function panelEmpty(body: unknown): boolean {
  if (Array.isArray(body)) return body.length === 0
  if (!isObj(body)) return false
  const d = body.data
  return (Array.isArray(d) && d.length === 0) || (isObj(d) && ['data', 'orders', 'items'].some((k) => Array.isArray(d[k]) && (d[k] as unknown[]).length === 0))
}

/** The shape of an answer by its field names only (never its values), for an error message. */
export function panelShape(body: unknown): string {
  const kind = (v: unknown) => (Array.isArray(v) ? `list of ${v.length}` : isObj(v) ? `{${Object.keys(v).slice(0, 12).join(', ')}}` : typeof v)
  if (!isObj(body)) return kind(body)
  return Object.entries(body).slice(0, 12).map(([k, v]) => `${k}: ${kind(v)}`).join('; ')
}

const num = (o: Obj, k: string) => money(o[k]) ?? 0
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * What Pathao keeps from one parcel: delivery fee + COD fee + additional charge − discounts − compensation (the
 * payout when its row gives none). Compensation is money Pathao pays for a lost or damaged parcel, not a cut in
 * its charges, so it is left out of the fees below (SQL 62, 24 Dec 2026).
 */
function pathaoFee(o: Obj): number {
  return round2(num(o, 'delivery_fee') + num(o, 'cash_on_delivery_fee') + num(o, 'additional_charge')
    - num(o, 'discount') - num(o, 'promo_discount') - num(o, 'compensation_cost'))
}

/**
 * The parcels of a Pathao invoice, with Pathao's own figures. A returned parcel's delivery fee is its return
 * charge; additional charges less discounts and compensation are its other fee; what it pays out is the panel's.
 */
export function pathaoInvoiceParcels(body: unknown): PayoutParcel[] {
  const out: PayoutParcel[] = []
  for (const o of panelRows(body)) {
    const consignment = text(first(o, ['consignment_id', 'consignment']))
    const ref = text(first(o, ['merchant_order_id', 'order_id']))
    if (!consignment && !ref) continue
    const type = text(first(o, ['invoice_type', 'order_type', 'type']))?.slice(0, 60) ?? null
    const returned = !!type && /return/i.test(type) && !/partial/i.test(type)
    const fee = pathaoFee(o)
    out.push({
      consignment_id: consignment,
      order_ref: ref,
      courier_status: type,
      cod_collected: num(o, 'collected_amount'),
      delivery_fee: returned ? 0 : num(o, 'delivery_fee'),
      return_fee: returned ? num(o, 'delivery_fee') : 0,
      cod_fee: num(o, 'cash_on_delivery_fee'),
      // The fee's own parts: a discount comes off (the database takes it off the delivery fee); compensation does not.
      other_fee: round2(num(o, 'additional_charge') - num(o, 'discount') - num(o, 'promo_discount')),
      payout: money(o.payout) ?? round2(num(o, 'collected_amount') - fee),
    })
  }
  return out
}

export interface PendingParcel {
  consignment_id: string | null
  order_ref: string | null
  /** PREPARING: done, on no invoice yet. IN_REVIEW / INVOICED: on an invoice not paid yet. */
  stage: 'PREPARING' | 'IN_REVIEW' | 'INVOICED'
  amount: number
}

// Pathao's transfer statuses of a finished parcel: delivered 13, returned to the merchant 21, returned 25, partly delivered 26.
const PATHAO_FINISHED = new Set([13, 21, 25, 26])

/**
 * What Pathao owes: the parcels of its invoices not paid yet, parcels whose payment is in review, and finished
 * parcels on no invoice yet; a parcel is counted once, at its latest stage.
 */
export function pathaoPending(lists: { preparing: unknown; review: unknown; invoiced: PayoutParcel[] }): { amount: number; parcels: PendingParcel[] } {
  const parcels: PendingParcel[] = []
  const seen = new Set<string>()
  const add = (o: Obj, stage: PendingParcel['stage'], amount: number) => {
    const consignment = text(first(o, ['consignment_id', 'consignment']))
    const ref = text(first(o, ['merchant_order_id', 'order_ref', 'order_id']))
    const key = consignment ?? ref
    if (!key || seen.has(key)) return
    seen.add(key)
    parcels.push({ consignment_id: consignment, order_ref: ref, stage, amount: round2(amount) })
  }
  for (const p of lists.invoiced) add(p as unknown as Obj, 'INVOICED', p.payout ?? 0)
  for (const o of panelRows(lists.review)) add(o, 'IN_REVIEW', money(o.payout) ?? num(o, 'collected_amount') - (money(o.final_fee) ?? pathaoFee(o)))
  for (const o of panelRows(lists.preparing)) {
    if (!PATHAO_FINISHED.has(Number(o.transfer_status_id))) continue
    add(o, 'PREPARING', num(o, 'collected_amount') - (money(o.final_fee) ?? pathaoFee(o)))
  }
  return { amount: round2(parcels.reduce((s, p) => s + p.amount, 0)), parcels }
}
