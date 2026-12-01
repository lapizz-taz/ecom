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
