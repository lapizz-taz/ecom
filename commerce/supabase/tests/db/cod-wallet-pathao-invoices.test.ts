import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, inTx, num, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// COD wallet: Pathao's own invoices (2 Dec 2026). The courier function reads Pathao's merchant panel (each invoice
// with its parcels and Pathao's figures, and what Pathao has not paid yet); here: a payout made from Pathao's
// "paid" message takes Pathao's figures, the statement made from it and the orders' courier charges follow; a
// return the customer paid for; a partly delivered parcel on two invoices; an exchange on the same consignment;
// and what the wallet shows (Pathao's own count, parcels on the way or on hold, parcels to check).

const phone = () => `0171${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`

async function pathao(db: Db) {
  await asSystem(db)
  return value<string>(db, `insert into public.couriers(name, provider) values ($1, 'pathao') returning id`, [`Atheron ${Math.random().toString(36).slice(2, 7)}`])
}

/** An order shipped with Pathao and taken to `status` (by Pathao's message, or by hand). */
async function shipped(db: Db, c: string, opts: { status?: string; source?: 'WEBHOOK' | 'MANUAL'; price?: number; items?: 1 | 2; fee?: number } = {}) {
  const p = await createProduct(db, { name: 'Linen shirt', price: opts.price ?? 1900, cost: 700, variants: [
    { sku: `LS-M-${phone()}`, title: 'M', stock: 5 }, { sku: `LS-L-${phone()}`, title: 'L', stock: 5 }] })
  const items = (opts.items ?? 1) === 2
    ? [{ variantId: p.variantIds[0], quantity: 1 }, { variantId: p.variantIds[1], quantity: 1 }]
    : [{ variantId: p.variantIds[0], quantity: 1 }]
  const o = await createOrder(db, { phone: phone(), items })
  await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  await asSystem(db)
  const cid = `DA${Math.floor(Math.random() * 1e9)}`
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, $4)`, [o.id, c, cid, opts.fee ?? 70])
  await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
  const status = opts.status ?? 'DELIVERED'
  if (status !== 'PICKED_UP') {
    await db.query(`select public.apply_shipment_status($1, $2::public.shipment_status, null, null, null, $3::public.data_source, null, $4)`,
      [ship, status, opts.source ?? 'WEBHOOK', `k-${ship}-s`])
  }
  const order = await value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [o.id])
  return { order, ship, cid, product: p }
}

const paid = async (db: Db, c: string, consignment: string, invoice: string, at = '2026-11-23T06:49:00Z') => {
  await asService(db)
  return value<Record<string, any>>(db, `select public.record_courier_webhook($1, 'pathao', $2)`, [c, JSON.stringify({
    event_key: `pathao:${consignment}:order.paid:${invoice}`, event_type: 'order.paid', consignment_id: consignment, order_ref: null,
    provider_status: 'paid', status: null, occurred_at: at, charges: {}, payload: { event: 'order.paid', consignment_id: consignment, invoice_id: invoice } })])
}
const finalize = async (db: Db) => {
  await asSystem(db)
  await db.query(`update public.courier_payouts set last_parcel_at = now() - interval '11 minutes'`)
  return value<number>(db, `select public._finalize_courier_payouts()`)
}

/** A row of Pathao's invoice breakdown, as the courier function passes it on (payouts.ts pathaoInvoiceParcels). */
const row = (consignment: string, type: string, cash: number, fees: { del?: number; ret?: number; cod?: number; other?: number } = {}) => ({
  consignment_id: consignment, order_ref: null, courier_status: type, cod_collected: cash,
  delivery_fee: fees.del ?? 0, return_fee: fees.ret ?? 0, cod_fee: fees.cod ?? 0, other_fee: fees.other ?? 0,
  payout: Math.round((cash - (fees.del ?? 0) - (fees.ret ?? 0) - (fees.cod ?? 0) - (fees.other ?? 0)) * 100) / 100,
})
const record = (db: Db, c: string, invoice: string, rows: ReturnType<typeof row>[], status: 'PAID' | 'READY' = 'PAID') =>
  asService(db).then(() => value<Record<string, any>>(db, `select public.cod_wallet_record_payout($1, $2)`, [c, JSON.stringify({
    external_id: invoice, status, amount: Math.round(rows.reduce((s, r) => s + r.payout, 0) * 100) / 100,
    ready_at: '2026-11-23T06:00:00Z', paid_at: status === 'PAID' ? '2026-11-23T09:00:00Z' : null,
    payload: { invoice_id: invoice, status: status === 'PAID' ? 'Paid' : 'Unpaid' }, parcels: rows })]))

const inv = (db: Db, invoice: string) => asSystem(db).then(() =>
  value<Record<string, any>>(db, `select to_jsonb(i) from public.courier_invoices i where invoice_number = $1`, [invoice]))
const line = (db: Db, invoice: string, shipmentId: string) => asSystem(db).then(() =>
  value<Record<string, any>>(db, `select to_jsonb(l) from public.courier_invoice_lines l join public.courier_invoices i on i.id = l.invoice_id
    where i.invoice_number = $1 and l.shipment_id = $2`, [invoice, shipmentId]))
const charges = (db: Db, shipmentId: string) => asSystem(db).then(() =>
  value<Record<string, number>>(db, `select coalesce(jsonb_object_agg(kind, total), '{}') from (select kind, sum(amount)::float as total
    from public.shipment_charges where shipment_id = $1 group by kind) t`, [shipmentId]))
const order = (db: Db, id: string) => asSystem(db).then(() => value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [id]))
const owner = async (db: Db) => asUser(db, await createStaff(db, 'OWNER'))

describe("COD wallet: a Pathao payout takes Pathao's own figures", () => {
  it('a payout made from the "paid" message (our estimate) is put right: the statement, what was paid and the courier charges', () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const a = await shipped(db, c, { price: 1900 })
      const b = await shipped(db, c, { price: 1500 })
      const cash = (x: typeof a) => num(x.order.cod_amount)
      await paid(db, c, a.cid, '231126APFQKHK')
      await paid(db, c, b.cid, '231126APFQKHK')
      await finalize(db)
      // Worked out from our records: ৳70 a parcel.
      const before = await inv(db, '231126APFQKHK')
      expect(before).toMatchObject({ status: 'PAID', matched_count: 2 })
      expect(num(before.payout_reported)).toBe(cash(a) + cash(b) - 140)
      expect((await charges(db, a.ship)).DELIVERY).toBe(70)
      const paidA = num((await order(db, a.order.id)).amount_paid)

      // Pathao's figures: ৳60 delivery and its 0.5% COD fee.
      const codFee = (x: typeof a) => Math.round(cash(x) * 0.5) / 100
      const r = await record(db, c, '231126APFQKHK', [row(a.cid, 'Delivery', cash(a), { del: 60, cod: codFee(a) }), row(b.cid, 'Delivery', cash(b), { del: 60, cod: codFee(b) })])
      expect(r).toMatchObject({ status: 'PAID', new_parcels: 0, restated: 2 })

      const after = await inv(db, '231126APFQKHK')
      const pathaoPays = Math.round((cash(a) + cash(b) - 120 - codFee(a) - codFee(b)) * 100) / 100
      expect(after.status).toBe('PAID')
      expect(num(after.payout_reported)).toBe(pathaoPays)
      expect(num(after.amount_paid)).toBe(pathaoPays)
      expect(num(after.delivery_fees)).toBe(120)
      expect(num(after.cod_fees)).toBeCloseTo(codFee(a) + codFee(b), 2)
      // The check against our ৳70 still says what differs.
      expect(await line(db, '231126APFQKHK', a.ship)).toMatchObject({ match_status: 'MISMATCH', issues: ['Courier fees 60.00, expected 70.00'] })
      const payout = await value<Record<string, any>>(db, `select to_jsonb(p) from public.courier_payouts p where external_id = '231126APFQKHK'`)
      expect(num(payout.amount)).toBe(pathaoPays)
      expect(num(payout.fees)).toBeCloseTo(120 + codFee(a) + codFee(b), 2)
      // The orders' courier charges are Pathao's (their profit), and they were not paid twice.
      expect(await charges(db, a.ship)).toMatchObject({ DELIVERY: 60, COD_FEE: codFee(a) })
      expect(num((await order(db, a.order.id)).amount_paid)).toBe(paidA)

      // Read again (the next sync): nothing changes.
      await record(db, c, '231126APFQKHK', [row(a.cid, 'Delivery', cash(a), { del: 60, cod: codFee(a) }), row(b.cid, 'Delivery', cash(b), { del: 60, cod: codFee(b) })])
      expect(num((await inv(db, '231126APFQKHK')).amount_paid)).toBe(pathaoPays)
      expect(await charges(db, a.ship)).toMatchObject({ DELIVERY: 60, COD_FEE: codFee(a) })

      await owner(db)
      const w = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      expect(num(w.last_payout.amount)).toBe(pathaoPays)
      expect(w.last_payout).toMatchObject({ stated: true, external_id: '231126APFQKHK' })
      const list = await value<Record<string, any>>(db, `select public.cod_wallet_payouts(null, null)`)
      expect(list.payouts.find((x: any) => x.external_id === '231126APFQKHK')).toMatchObject({ stated: true })
    }))

  it('a return the customer paid for at the door: the cash is recorded as paid and kept; no return fee when Pathao charges none', () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const r = await shipped(db, c, { status: 'RETURNED' })
      await asSystem(db)
      await db.query(`select public._set_shipment_charge($1, 'RETURN', 35, 'ESTIMATE', $2, 'Return charge', null, current_date)`, [r.ship, `ret-${r.ship}`])
      await paid(db, c, r.cid, 'PAID-RET')
      await finalize(db)
      // Worked out: nothing collected, the return charge below zero, nothing paid.
      expect(num((await inv(db, 'PAID-RET')).payout_reported)).toBe(-35)
      expect(num((await order(db, r.order.id)).amount_paid)).toBe(0)

      // Pathao: the customer paid the ৳70 delivery charge to the rider; Pathao kept its ৳60 delivery fee.
      await record(db, c, 'PAID-RET', [row(r.cid, 'Return', 70, { ret: 60 })])
      const l = await line(db, 'PAID-RET', r.ship)
      expect(num(l.cod_collected)).toBe(70)
      expect(num(l.expected_cod)).toBe(70)
      expect(num(l.return_fee)).toBe(60)
      expect(num(l.delivery_fee)).toBe(0)
      const s = await inv(db, 'PAID-RET')
      expect(num(s.payout_reported)).toBe(10)
      expect(num(s.amount_paid)).toBe(10)
      const o = await order(db, r.order.id)
      expect(num(o.amount_paid)).toBe(70)
      expect(o.advance_resolution).toBe('RETAINED')
      const ch = await charges(db, r.ship)
      expect(ch.RETURN).toBe(60)
      expect(ch.DELIVERY ?? 0).toBe(0)
    }))

  it('a partly delivered parcel on two invoices (the cash, then the return): billed once, both charges on the order', () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const pd = await shipped(db, c, { status: 'PARTIALLY_DELIVERED', price: 1860, items: 2, fee: 60 })
      await asSystem(db)
      await db.query(`update public.shipments set collected_amount = 1980 where id = $1`, [pd.ship])
      // Read from Pathao before its "paid" messages came: recorded with its figures from the start.
      await record(db, c, '081126AVEUMHV', [row(pd.cid, 'Partial Delivery', 1980, { del: 60, cod: 9.9 })])
      await record(db, c, '101126AZKCKPX', [row(pd.cid, 'Return', 0, { ret: 30 })])
      expect(await line(db, '081126AVEUMHV', pd.ship)).toMatchObject({ match_status: 'MATCHED', courier_status: 'Partial Delivery' })
      expect(num((await line(db, '081126AVEUMHV', pd.ship)).cod_collected)).toBe(1980)
      const again = await line(db, '101126AZKCKPX', pd.ship)
      expect(again.match_status).toBe('DUPLICATE')
      expect(num(again.return_fee)).toBe(30)
      expect(num((await inv(db, '081126AVEUMHV')).amount_paid)).toBe(1910.1)
      expect(num((await inv(db, '101126AZKCKPX')).payout_reported)).toBe(-30)
      expect(num((await inv(db, '101126AZKCKPX')).amount_paid)).toBe(0)
      expect(num((await order(db, pd.order.id)).amount_paid)).toBe(1980)
      expect(await charges(db, pd.ship)).toMatchObject({ DELIVERY: 60, RETURN: 30, COD_FEE: 9.9 })
      // Pathao's "paid" message for it afterwards adds nothing.
      await paid(db, c, pd.cid, '081126AVEUMHV')
      await finalize(db)
      expect(await value<number>(db, `select count(*)::int from public.courier_invoices where courier_id = $1`, [c])).toBe(2)
      expect(num((await order(db, pd.order.id)).amount_paid)).toBe(1980)
    }))

  it('an exchange Pathao made on the delivered consignment is its own line, for the exchange order', () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const d = await shipped(db, c, { price: 1860 })
      const item = await value<string>(db, `select id from public.order_items where order_id = $1`, [d.order.id])
      await owner(db)
      const x = await value<Record<string, any>>(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: d.order.id,
        back: [{ order_item_id: item, quantity: 1 }], send: [{ variant_id: d.product.variantIds[1], quantity: 1 }], delivery_charge: 120 })])
      await asSystem(db)
      const xs = await value<string>(db, `select id from public.assign_courier($1, $2, null, null, $3, null, $4)`, [x.order_id, c, x.courier_note,
        JSON.stringify({ exchange_of: d.cid })])
      await db.query(`update public.shipments set status = 'DELIVERED', delivered_at = now(), collected_amount = 120 where id = $1`, [xs])
      // One invoice: the original's cash and, on the same consignment, the exchange's.
      await record(db, c, 'EXCH-1', [row(d.cid, 'Delivery', num(d.order.cod_amount), { del: 60 }), row(d.cid, 'Exchange', 120, { del: 60 })])
      expect(await value<number>(db, `select count(*)::int from public.courier_payout_parcels pp join public.courier_payouts p on p.id = pp.payout_id
        where p.external_id = 'EXCH-1'`)).toBe(2)
      const ex = await line(db, 'EXCH-1', xs)
      expect(ex.order_id).toBe(x.order_id)
      expect(['MATCHED', 'MISMATCH']).toContain(ex.match_status)
      expect(num(ex.cod_collected)).toBe(120)
      expect((await line(db, 'EXCH-1', d.ship)).match_status).not.toBe('DUPLICATE')
    }))
})

describe('COD wallet: what Pathao owes, by its own count', () => {
  it("owes what Pathao lists; parcels on the way or on hold are not owed; parcels marked delivered here but not on Pathao's list are to check", () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const listed = await shipped(db, c, { price: 1714 })
      const byHand = await shipped(db, c, { price: 1980, source: 'MANUAL' })
      const unconfirmed = await shipped(db, c, { price: 1200 })
      const hold = await shipped(db, c, { status: 'ON_HOLD' })
      const way = await shipped(db, c, { status: 'IN_TRANSIT' })
      await owner(db)
      const est = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      const mine = (w: Record<string, any>) => w.couriers.find((x: any) => x.id === c)
      // Before Pathao is read: our estimate, every parcel marked delivered.
      expect(mine(est)).toMatchObject({ owed_source: 'ESTIMATE', owed_parcels: 3, updates: 'WEBHOOK', to_check: [] })

      // Pathao's panel: the one parcel it finished and has not invoiced, less its fee.
      await asService(db)
      await db.query(`select public.cod_wallet_balance_save($1, $2, null, $3)`, [c, 1654.43, JSON.stringify([
        { consignment_id: listed.cid, order_ref: listed.order.order_number, stage: 'PREPARING', amount: 1654.43 }])])
      await owner(db)
      const w = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      const p = mine(w)
      expect(p).toMatchObject({ owed_source: 'COURIER', owed_parcels: 1, updates: 'API', sync_error: null })
      expect(num(p.owed)).toBe(1654.43)
      expect(p.next_payout).toMatchObject({ status: 'EXPECTED', parcels: 1 })
      expect(num(p.on_the_way)).toBe(num(hold.order.cod_amount) + num(way.order.cod_amount))
      expect(p.on_the_way_count).toBe(2)
      expect(p.to_check.map((x: any) => [x.order_number, x.by_hand]).sort()).toEqual(
        [[byHand.order.order_number, true], [unconfirmed.order.order_number, false]].sort())

      // The panel could not be read: the error is shown; the last count stands for 6 hours.
      await asService(db)
      await db.query(`select public.cod_wallet_balance_save($1, null, 'Pathao: the merchant panel did not accept the email or password')`, [c])
      await owner(db)
      const e = mine(await value<Record<string, any>>(db, `select public.cod_wallet_overview()`))
      expect(e).toMatchObject({ owed_source: 'COURIER', sync_error: 'Pathao: the merchant panel did not accept the email or password' })
      expect(num(e.owed)).toBe(1654.43)

      // Seven hours later without a fresh read: back to our estimate, nothing to check.
      await asSystem(db)
      await db.query(`update public.courier_wallets set balance_at = now() - interval '7 hours', pending_at = now() - interval '7 hours' where courier_id = $1`, [c])
      await owner(db)
      expect(mine(await value<Record<string, any>>(db, `select public.cod_wallet_overview()`))).toMatchObject({ owed_source: 'ESTIMATE', to_check: [] })
    }))

  it('only the courier function records payouts and counts', () =>
    inTx(async (db) => {
      const c = await pathao(db)
      await owner(db)
      await expect(db.query(`select public.cod_wallet_balance_save($1, 1, null, '[]')`, [c])).rejects.toThrow(/PERMISSION_DENIED|permission denied/)
    }))
})
