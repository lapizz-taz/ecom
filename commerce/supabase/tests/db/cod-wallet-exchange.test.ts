import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, expectError, inTx, num, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff, inventory } from '../support/fixtures'

afterAll(closePool)

// COD wallet and easy exchange (1 Dec 2026). The courier calls (Steadfast's payments API, booking) are in the
// courier function; here: payouts from Pathao's "paid" messages and from Steadfast's payments, each checked as a
// courier invoice and paid on the orders once; what the wallet shows; and an exchange from making it to
// receiving what came back.

const phone = () => `0171${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`

async function courier(db: Db, provider: 'pathao' | 'steadfast' | 'redx' | 'manual') {
  await asSystem(db)
  return value<string>(db, `insert into public.couriers(name, provider) values ($1, $2) returning id`, [`${provider} ${Math.random().toString(36).slice(2, 7)}`, provider])
}

/** A product, an order for it shipped with the courier and delivered (cash collected as reported). */
async function delivered(db: Db, courierId: string, opts: { price?: number; collected?: number | 'cod'; fee?: number } = {}) {
  const p = await createProduct(db, { name: 'Sunset kurti', price: opts.price ?? 1500, cost: 600, variants: [
    { sku: `SUN-M-${phone()}`, title: 'M', stock: 5 }, { sku: `SUN-L-${phone()}`, title: 'L', stock: 5 }] })
  const o = await createOrder(db, { phone: phone(), items: [{ variantId: p.variantIds[0], quantity: 1 }] })
  await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  await asSystem(db)
  const cid = `C${Math.floor(Math.random() * 1e9)}`
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, $4)`, [o.id, courierId, cid, opts.fee ?? 70])
  await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
  await db.query(`select public.apply_shipment_status($1, 'DELIVERED', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-d`])
  if (opts.collected !== undefined) await db.query(`update public.shipments set collected_amount = case when $2::text = 'cod' then cod_amount else $2::numeric end where id = $1`, [ship, String(opts.collected)])
  const order = await value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [o.id])
  return { order, ship, cid, product: p }
}

const pathaoPaid = async (db: Db, courierId: string, consignment: string, invoice: string) => {
  await asService(db)
  return value<Record<string, any>>(db, `select public.record_courier_webhook($1, 'pathao', $2)`, [courierId, JSON.stringify({
    event_key: `pathao:${consignment}:order.paid:${invoice}`, event_type: 'order.paid', consignment_id: consignment,
    order_ref: null, provider_status: 'paid', status: null, occurred_at: '2026-11-30T10:00:00Z', charges: {},
    payload: { event: 'order.paid', consignment_id: consignment, invoice_id: invoice } })])
}

const finalize = async (db: Db) => {
  await asSystem(db)
  await db.query(`update public.courier_payouts set last_parcel_at = now() - interval '11 minutes'`)
  return value<number>(db, `select public._finalize_courier_payouts()`)
}

const owner = async (db: Db) => {
  const id = await createStaff(db, 'OWNER')
  await asUser(db, id)
  return id
}

describe('COD wallet: Pathao payouts from its "paid" message', () => {
  it('collects the parcels of one invoice, then checks them as a courier invoice and pays the orders once', () =>
    inTx(async (db) => {
      const c = await courier(db, 'pathao')
      const a = await delivered(db, c, { collected: 'cod' })
      const b = await delivered(db, c, { collected: 'cod' })
      expect(num(a.order.amount_paid)).toBe(0)

      const r = await pathaoPaid(db, c, a.cid, 'INV-881')
      expect(r.status).toBe('processed')
      await pathaoPaid(db, c, b.cid, 'INV-881')
      await asSystem(db)
      const ev = await value<Record<string, any>>(db, `select to_jsonb(e) from public.courier_webhook_events e where consignment_id = $1`, [a.cid])
      expect(ev).toMatchObject({ result: 'PROCESSED', note: 'Paid out on Pathao invoice INV-881' })
      const payout = await value<Record<string, any>>(db, `select to_jsonb(p) from public.courier_payouts p where courier_id = $1`, [c])
      expect(payout).toMatchObject({ external_id: 'INV-881', status: 'PAID', provider: 'pathao' })
      expect(await value<number>(db, `select count(*)::int from public.courier_payout_parcels where payout_id = $1`, [payout.id])).toBe(2)
      // Still arriving: not checked yet, the orders not paid yet.
      expect(await value<number>(db, `select public._finalize_courier_payouts()`)).toBe(0)

      expect(await finalize(db)).toBe(1)
      const inv = await value<Record<string, any>>(db, `select to_jsonb(i) from public.courier_invoices i where courier_id = $1`, [c])
      expect(inv, JSON.stringify(inv)).toMatchObject({ invoice_number: "INV-881", status: "PAID", line_count: 2, matched_count: 2 })
      expect(num(inv.cod_collected)).toBe(num(a.order.cod_amount) + num(b.order.cod_amount))
      expect(num(inv.difference)).toBe(0)
      for (const o of [a, b]) {
        const paid = await value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [o.order.id])
        expect(num(paid.amount_paid)).toBe(num(o.order.total_amount))
      }
      const after = await value<Record<string, any>>(db, `select to_jsonb(p) from public.courier_payouts p where courier_id = $1`, [c])
      expect(after).toMatchObject({ parcel_count: 2 })
      expect(num(after.cod_collected)).toBe(num(a.order.cod_amount) + num(b.order.cod_amount))

      // The same message again changes nothing; a parcel arriving late gets its own invoice (INV-881-2).
      expect((await pathaoPaid(db, c, a.cid, 'INV-881')).status).toBe('duplicate')
      const late = await delivered(db, c, { collected: 'cod' })
      await pathaoPaid(db, c, late.cid, 'INV-881')
      expect(await finalize(db)).toBe(1)
      expect(await value<string[]>(db, `select array_agg(invoice_number order by invoice_number) from public.courier_invoices where courier_id = $1`, [c]))
        .toEqual(['INV-881', 'INV-881-2'])
    }))

  it('a parcel already paid on a statement uploaded by hand is a duplicate and not paid twice', () =>
    inTx(async (db) => {
      const c = await courier(db, 'pathao')
      const a = await delivered(db, c, { collected: 'cod' })
      await owner(db)
      const up = await value<Record<string, any>>(db, `select public.import_courier_invoice($1)`, [JSON.stringify({
        courier_id: c, invoice_number: 'HAND-1', lines: [{ consignment_id: a.cid, cod_collected: num(a.order.cod_amount), delivery_fee: 70 }] })])
      await db.query(`select public.set_courier_invoice_status($1, 'PAID')`, [up.invoice_id])
      await asSystem(db)
      const paidBefore = await value<string>(db, `select amount_paid from public.orders where id = $1`, [a.order.id])

      await pathaoPaid(db, c, a.cid, 'INV-9')
      await finalize(db)
      const inv = await value<Record<string, any>>(db, `select to_jsonb(i) from public.courier_invoices i where invoice_number = 'INV-9'`)
      expect(inv).toMatchObject({ status: 'PAID', duplicate_count: 1 })
      expect(await value<string>(db, `select amount_paid from public.orders where id = $1`, [a.order.id])).toBe(paidBefore)
    }))
})

describe('COD wallet: partly delivered and returned parcels on Pathao payouts (#1016)', () => {
  /** Two items, shipped; the customer keeps one and pays what the courier reports; the other comes back. */
  async function partly(db: Db, c: string, collected: number) {
    const p = await createProduct(db, { name: 'Sunset kurti', price: 1860, cost: 600, variants: [
      { sku: `PM-${phone()}`, title: 'M', stock: 5 }, { sku: `PL-${phone()}`, title: 'L', stock: 5 }] })
    const o = await createOrder(db, { phone: phone(), items: [{ variantId: p.variantIds[0], quantity: 1 }, { variantId: p.variantIds[1], quantity: 1 }] })
    await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
    await asSystem(db)
    const cid = `P${Math.floor(Math.random() * 1e9)}`
    const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, 60)`, [o.id, c, cid])
    await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
    await db.query(`select public.apply_shipment_status($1, 'PARTIALLY_DELIVERED', 'Customer kept part', null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-pd`])
    await db.query(`update public.shipments set collected_amount = $2 where id = $1`, [ship, collected])
    const order = await value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [o.id])
    return { order, ship, cid }
  }
  const paidAt = async (db: Db, c: string, consignment: string, invoice: string, at: string) => {
    await asService(db)
    return value<Record<string, any>>(db, `select public.record_courier_webhook($1, 'pathao', $2)`, [c, JSON.stringify({
      event_key: `pathao:${consignment}:order.paid:${invoice}`, event_type: 'order.paid', consignment_id: consignment, order_ref: null,
      provider_status: 'paid', status: null, occurred_at: at, charges: {}, payload: { event: 'order.paid', consignment_id: consignment, invoice_id: invoice } })])
  }
  const line = (db: Db, invoice: string, cid: string) =>
    value<Record<string, any>>(db, `select to_jsonb(l) from public.courier_invoice_lines l join public.courier_invoices i on i.id = l.invoice_id
      where i.invoice_number = $1 and l.consignment_id = $2`, [invoice, cid])
  const inv = (db: Db, invoice: string) => value<Record<string, any>>(db, `select to_jsonb(i) from public.courier_invoices i where invoice_number = $1`, [invoice])

  it('a partly delivered parcel is checked against what the courier collected at the door', () =>
    inTx(async (db) => {
      const c = await courier(db, 'pathao')
      const pd = await partly(db, c, 1980)
      expect(pd.order.status).toBe('PARTIALLY_DELIVERED')
      expect(num(pd.order.total_amount)).toBeGreaterThan(3000)
      await paidAt(db, c, pd.cid, 'PI-1', '2026-11-08T07:00:00Z')
      await finalize(db)
      expect(await line(db, 'PI-1', pd.cid)).toMatchObject({ match_status: 'MATCHED', issues: [] })
      expect(num((await line(db, 'PI-1', pd.cid)).expected_cod)).toBe(1980)
    }))

  it('the parcel on two payouts: its cash on the first, nothing on the second; a payout of only a return charge is made (nothing paid)', () =>
    inTx(async (db) => {
      const c = await courier(db, 'pathao')
      const pd = await partly(db, c, 1980)
      await asSystem(db)
      await db.query(`select public._set_shipment_charge($1, 'RETURN', 50, 'WEBHOOK', $2, 'Return charge', null, current_date)`, [pd.ship, `ret-${pd.ship}`])
      // Paid on 8 Nov (the cash) and again on 10 Nov (the return), told in the other order.
      await paidAt(db, c, pd.cid, 'PI-10', '2026-11-10T06:21:00Z')
      await paidAt(db, c, pd.cid, 'PI-08', '2026-11-08T07:01:00Z')
      expect(await finalize(db)).toBe(2)
      expect(await line(db, 'PI-08', pd.cid)).toMatchObject({ match_status: 'MATCHED' })
      expect(num((await line(db, 'PI-08', pd.cid)).cod_collected)).toBe(1980)
      const again = await line(db, 'PI-10', pd.cid)
      expect(again).toMatchObject({ match_status: 'DUPLICATE', courier_status: 'On an earlier payout' })
      expect(num(again.cod_collected)).toBe(0)
      expect(num((await inv(db, 'PI-08')).payout_reported)).toBe(1980 - 60 - 50)
      expect(await inv(db, 'PI-10')).toMatchObject({ status: 'PAID' })
      expect(num((await inv(db, 'PI-10')).payout_reported)).toBe(0)

      // A returned parcel alone on a payout: below zero (the courier takes the charges off a later one).
      const r = await delivered(db, c)
      await asSystem(db)
      await db.query(`update public.shipments set status = 'RETURNED', collected_amount = 0 where id = $1`, [r.ship])
      await db.query(`select public._set_shipment_charge($1, 'RETURN', 50, 'WEBHOOK', $2, 'Return charge', null, current_date)`, [r.ship, `ret-${r.ship}`])
      await paidAt(db, c, r.cid, 'PI-RET', '2026-11-23T06:49:00Z')
      expect(await finalize(db)).toBe(1)
      const ret = await inv(db, 'PI-RET')
      expect(ret).toMatchObject({ status: 'PAID' })
      expect(num(ret.payout_reported)).toBe(-120)
      expect(num(ret.amount_paid)).toBe(0)
      expect(await value(db, `select last_error from public.courier_payouts where external_id = 'PI-RET'`)).toBeNull()

      await owner(db)
      const list = await value<Record<string, any>>(db, `select public.cod_wallet_payouts(null, null)`)
      expect(list.payouts.find((x: any) => x.external_id === 'PI-10')).toMatchObject({ stated: false, mismatched: 0, unmatched: 0, duplicates: 1 })
    }))

  it('putting right payouts made in the wrong order: the cash moves to the first one', () =>
    inTx(async (db) => {
      const c = await courier(db, 'pathao')
      const pd = await partly(db, c, 1980)
      await paidAt(db, c, pd.cid, 'PW-10', '2026-11-10T06:21:00Z')
      await paidAt(db, c, pd.cid, 'PW-08', '2026-11-08T07:01:00Z')
      await asSystem(db)
      // The later one made first (as when Pathao's earlier messages were read again).
      for (const x of ['PW-10', 'PW-08']) await db.query(`select public._bill_courier_payout(id) from public.courier_payouts where external_id = $1`, [x])
      expect(num((await line(db, 'PW-10', pd.cid)).cod_collected)).toBe(1980)
      expect((await line(db, 'PW-08', pd.cid)).match_status).toBe('DUPLICATE')

      const fixed = await value<Record<string, any>>(db, `select public._cod_wallet_repair()`)
      expect(fixed.moved).toBe(1)
      expect(await line(db, 'PW-08', pd.cid)).toMatchObject({ match_status: 'MATCHED', issues: [] })
      expect(num((await line(db, 'PW-08', pd.cid)).cod_collected)).toBe(1980)
      expect(await line(db, 'PW-10', pd.cid)).toMatchObject({ match_status: 'DUPLICATE', issues: ['Already billed on statement PW-08'] })
      expect(num((await line(db, 'PW-10', pd.cid)).cod_collected)).toBe(0)
      expect(num((await inv(db, 'PW-08')).payout_reported)).toBe(1980 - 60)
      expect(num((await inv(db, 'PW-10')).payout_reported)).toBe(0)
      expect(num((await inv(db, 'PW-10')).amount_paid)).toBe(0)
      // The order was paid once.
      expect(num(await value(db, `select amount_paid from public.orders where id = $1`, [pd.order.id]))).toBe(1980)
      // Again: nothing more to move.
      expect((await value<Record<string, any>>(db, `select public._cod_wallet_repair()`)).moved).toBe(0)
    }))
})

describe('COD wallet: Steadfast payouts read from its payments', () => {
  it('a ready payout is checked but not paid; once paid, the orders are; the balance is shown as Steadfast says', () =>
    inTx(async (db) => {
      const c = await courier(db, 'steadfast')
      const a = await delivered(db, c)
      const b = await delivered(db, c)
      const cod = num(a.order.cod_amount)
      const parcels = [a, b].map((x) => ({ consignment_id: x.cid, order_ref: x.order.order_number, cod_collected: cod, delivery_fee: 70, cod_fee: 15 }))
      await asService(db)
      const r1 = await value<Record<string, any>>(db, `select public.cod_wallet_record_payout($1, $2)`, [c, JSON.stringify({
        external_id: 'SFC-1', status: 'READY', amount: 2 * (cod - 85), method: 'bKash', ready_at: '2026-12-03T06:00:00Z', parcels })])
      expect(r1).toMatchObject({ status: 'READY', new_parcels: 2 })
      await asSystem(db)
      expect(await value<string>(db, `select status::text from public.courier_invoices where id = $1`, [r1.invoice_id])).not.toBe('PAID')
      expect(num(await value(db, `select amount_paid from public.orders where id = $1`, [a.order.id]))).toBe(0)

      await asService(db)
      await db.query(`select public.cod_wallet_balance_save($1, 4820)`, [c])
      await owner(db)
      const w = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      const sf = w.couriers.find((x: any) => x.id === c)
      expect(sf).toMatchObject({ owed: 4820, owed_source: 'COURIER', updates: 'API' })
      expect(sf.next_payout).toMatchObject({ status: 'READY', method: 'bKash', external_id: 'SFC-1', parcels: 2 })
      expect(num(sf.next_payout.amount)).toBe(2 * (cod - 85))
      // Ready but not paid: listed whatever dates are chosen (it is dated after them here).
      const early = await value<Record<string, any>>(db, `select public.cod_wallet_payouts('2026-11-01', '2026-11-02')`)
      expect(early.payouts.map((x: any) => x.external_id)).toContain('SFC-1')

      // Paid: the same payout again, with its paid date (the parcels are not listed twice).
      await asService(db)
      const r2 = await value<Record<string, any>>(db, `select public.cod_wallet_record_payout($1, $2)`, [c, JSON.stringify({
        external_id: 'SFC-1', amount: 2 * (cod - 85), method: 'bKash', paid_at: '2026-12-03T09:00:00Z', parcels })])
      expect(r2).toMatchObject({ status: 'PAID', new_parcels: 0 })
      await asSystem(db)
      expect(await value<string>(db, `select status::text from public.courier_invoices where id = $1`, [r1.invoice_id])).toBe('PAID')
      expect(num(await value(db, `select amount_paid from public.orders where id = $1`, [a.order.id]))).toBe(num(a.order.total_amount))
      // The courier's fees replace the estimates.
      expect(num(await value(db, `select sum(amount) from public.shipment_charges where shipment_id = $1 and kind = 'COD_FEE'`, [a.ship]))).toBe(15)

      await owner(db)
      const list = await value<Record<string, any>>(db, `select public.cod_wallet_payouts(null, null)`)
      const row = list.payouts.find((x: any) => x.external_id === 'SFC-1')
      expect(row, JSON.stringify(row)).toMatchObject({ status: 'PAID', parcels: 2, method: 'bKash', checked: true, mismatched: 0, unmatched: 0, difference: 0 })
      const lines = await value<any[]>(db, `select public.cod_wallet_payout_lines($1)`, [row.id])
      expect(lines.map((l) => l.order_number).sort()).toEqual([a.order.order_number, b.order.order_number].sort())
      expect(lines[0]).toMatchObject({ match_status: 'MATCHED', fee: 85 })
    }))

  it('only the system records payouts; the wallet needs finance.view', () =>
    inTx(async (db) => {
      const c = await courier(db, 'steadfast')
      await owner(db)
      await expectError(db, `select public.cod_wallet_record_payout($1, '{"external_id":"X"}')`, [c], /PERMISSION_DENIED|permission denied/)
      await asUser(db, await createStaff(db, 'CALL'))
      await expectError(db, `select public.cod_wallet_overview()`, [], /finance\.view/)
      await expectError(db, `select public.cod_wallet_payouts(null, null)`, [], /finance\.view/)
    }))

  it('the wallet adds up what was delivered today and what is on the way', () =>
    inTx(async (db) => {
      const c = await courier(db, 'pathao')
      await owner(db)
      const before = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      const a = await delivered(db, c, { collected: 'cod' })
      await owner(db)
      const w = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      expect(num(w.collected_today.amount) - num(before.collected_today.amount)).toBe(num(a.order.cod_amount))
      expect(w.collected_today.count - before.collected_today.count).toBe(1)
      const pt = w.couriers.find((x: any) => x.id === c)
      // Not paid yet: owed is the cash less the courier's fee (an estimate), and Pathao's next payout is expected.
      expect(pt).toMatchObject({ owed_source: 'ESTIMATE', owed_parcels: 1, updates: 'WEBHOOK' })
      expect(num(pt.owed)).toBe(num(a.order.cod_amount) - 70)
      expect(pt.next_payout).toMatchObject({ status: 'EXPECTED', parcels: 1 })
      // Paid out: nothing owed any more.
      await pathaoPaid(db, c, a.cid, 'INV-77')
      await finalize(db)
      await owner(db)
      const w2 = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      expect(num(w2.couriers.find((x: any) => x.id === c).owed)).toBe(0)
      expect(w2.last_payout).toMatchObject({ external_id: 'INV-77', checked: true, issues: 0 })
    }))
})

describe('Exchange', () => {
  async function setup(db: Db) {
    const c = await courier(db, 'steadfast')
    const d = await delivered(db, c, { price: 1860 })
    const [m, l] = d.product.variantIds
    const item = await value<string>(db, `select id from public.order_items where order_id = $1`, [d.order.id])
    return { ...d, c, m, l, item }
  }
  const make = (db: Db, orderId: string, back: unknown[], send: unknown[], delivery = 120) =>
    value<Record<string, any>>(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: orderId, back, send, delivery_charge: delivery })])

  it('makes a confirmed order 1046-E1 for the difference plus delivery, with the rider note, and holds the new item', () =>
    inTx(async (db) => {
      const s = await setup(db)
      await owner(db)
      const x = await make(db, s.order.id, [{ order_item_id: s.item, quantity: 1 }], [{ variant_id: s.l, quantity: 1 }])
      expect(x.order_number).toBe(`${s.order.order_number}-E1`)
      expect(num(x.cod_amount)).toBe(120)
      expect(num(x.refund_due)).toBe(0)
      expect(x.courier_note).toBe(`EXCHANGE for order ${s.order.order_number}. Give 1 × Sunset kurti L. Take back 1 × Sunset kurti M. Collect Tk 120.`)
      await asSystem(db)
      const o = await value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [x.order_id])
      expect(o).toMatchObject({ status: 'CONFIRMED', exchange_of: s.order.id, customer_phone: s.order.customer_phone })
      expect(num(o.manual_discount)).toBe(1860)
      expect((await inventory(db, s.l)).reserved).toBe(1)

      await owner(db)
      const info = await value<Record<string, any>>(db, `select public.order_exchange_info($1)`, [s.order.id])
      expect(info.exchanges[0]).toMatchObject({ exchange_number: x.order_number, coming_back: true, booked: false })
      expect((await value<Record<string, any>>(db, `select public.order_exchange_info($1)`, [x.order_id])).exchange_for)
        .toMatchObject({ order_number: s.order.order_number, coming_back: true })
      // One at a time.
      await expectError(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: s.order.id,
        back: [{ order_item_id: s.item, quantity: 1 }], send: [{ variant_id: s.l, quantity: 1 }] })], /still on its way/)
    }))

  it('a cheaper item: nothing below zero, the refund is shown; only delivered orders and their own items', () =>
    inTx(async (db) => {
      const s = await setup(db)
      const cheap = await createProduct(db, { name: 'Cap', price: 500 })
      await owner(db)
      const x = await make(db, s.order.id, [{ order_item_id: s.item, quantity: 1 }], [{ variant_id: cheap.variantIds[0], quantity: 1 }], 0)
      expect(num(x.cod_amount)).toBe(0)
      expect(num(x.refund_due)).toBe(1360)
      expect(x.courier_note).toMatch(/Collect nothing\.$/)

      const other = await createOrder(db, { phone: phone(), items: [{ variantId: s.m, quantity: 1 }] })
      await owner(db)
      await expectError(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: other.id,
        back: [{ order_item_id: s.item, quantity: 1 }], send: [{ variant_id: s.l, quantity: 1 }] })], /only a delivered order/)
      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: s.order.id,
        back: [{ order_item_id: s.item, quantity: 1 }], send: [{ variant_id: s.l, quantity: 1 }] })], /orders\.create/)
    }))

  it('what came back is received on the original (scanner or Receive return): back in stock, the sale stands', () =>
    inTx(async (db) => {
      const s = await setup(db)
      await owner(db)
      const x = await make(db, s.order.id, [{ order_item_id: s.item, quantity: 1 }], [{ variant_id: s.l, quantity: 1 }])
      const stockM = (await inventory(db, s.m)).on_hand
      // The exchange parcel goes out and is delivered.
      await advanceOrder(db, x.order_id, ['PROCESSING', 'READY_TO_SHIP'])
      await asSystem(db)
      const ship = await value<string>(db, `select id from public.assign_courier($1, $2, 'EX123', 70)`, [x.order_id, s.c])
      await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
      await db.query(`select public.apply_shipment_status($1, 'DELIVERED', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-d`])

      // Scanning the exchange parcel in Returned mode opens the items coming back, on the original order.
      await asUser(db, await createStaff(db, 'OWNER'))
      const scan = await value<Record<string, any>>(db, `select public.scan_parcel('EX123', 'RETURNED')`)
      expect(scan).toMatchObject({ result: 'CHOOSE' })
      expect(scan.message).toBe(`Exchange ${x.order_number} — choose what came back`)
      expect(scan.order.id).toBe(s.order.id)
      expect(scan.order.items).toEqual([expect.objectContaining({ id: s.item, expected_back: 1 })])

      // Not an item of the exchange: refused.
      await expectError(db, `select public.process_order_return($1, $2)`, [x.order_id,
        JSON.stringify([{ order_item_id: s.item, quantity: 2, condition: 'RESTOCK' }])], /only 1 of that item|cannot return more/)
      await db.query(`select public.process_order_return($1, $2)`, [s.order.id, JSON.stringify([{ order_item_id: s.item, quantity: 1, condition: 'RESTOCK' }])])
      await asSystem(db)
      expect((await inventory(db, s.m)).on_hand).toBe(stockM + 1)
      expect(await value<string>(db, `select status::text from public.orders where id = $1`, [s.order.id])).toBe('DELIVERED')
      expect(await value(db, `select received_at is not null from public.order_exchanges where exchange_order_id = $1`, [x.order_id])).toBe(true)
      // Received: the next scan says delivered (final) again, and a new exchange can be made.
      await asUser(db, await createStaff(db, 'OWNER'))
      expect((await value<Record<string, any>>(db, `select public.scan_parcel('EX123', 'RETURNED')`)).result).toBe('ERROR')
    }))
})

describe('COD wallet: RedX and Carrybee statements', () => {
  it('a statement uploaded by hand is the payout of a courier without a payments API, checked parcel by parcel', () =>
    inTx(async (db) => {
      const redx = await courier(db, 'redx')
      const a = await delivered(db, redx, { collected: 'cod' })
      const b = await delivered(db, redx, { collected: 'cod' })
      await owner(db)
      const up = await value<Record<string, any>>(db, `select public.import_courier_invoice($1)`, [JSON.stringify({
        courier_id: redx, invoice_number: 'RX-501', lines: [
          { consignment_id: a.cid, cod_collected: num(a.order.cod_amount), delivery_fee: 70 },
          { consignment_id: b.cid, cod_collected: num(b.order.cod_amount) - 100, delivery_fee: 70 }] })])

      // Not marked paid yet: ready, listed whatever the dates, and the courier's next payout.
      let list = await value<Record<string, any>>(db, `select public.cod_wallet_payouts('2020-01-01', '2020-01-31')`)
      const st = list.payouts.find((p: any) => p.id === up.invoice_id)
      expect(st).toMatchObject({ kind: 'STATEMENT', status: 'READY', external_id: 'RX-501', parcels: 2, checked: true, stated: true, mismatched: 1 })
      let wallet = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      const c = wallet.couriers.find((x: any) => x.id === redx)
      expect(c).toMatchObject({ updates: 'STATEMENT', next_payout: { status: 'READY', external_id: 'RX-501', parcels: 2 } })
      expect(num(c.next_payout.amount)).toBe(num(a.order.cod_amount) + num(b.order.cod_amount) - 100 - 140)
      const lines = await value<any[]>(db, `select public.cod_wallet_payout_lines($1)`, [up.invoice_id])
      expect(lines.map((l) => l.match_status).sort()).toEqual(['MATCHED', 'MISMATCH'])

      // Paid: in the paid total, the courier's last payout and the wallet's last payout.
      await db.query(`select public.set_courier_invoice_status($1, 'PAID', null, $2)`, [up.invoice_id, 2500])
      list = await value<Record<string, any>>(db, `select public.cod_wallet_payouts(null, null)`)
      expect(list.payouts.find((p: any) => p.id === up.invoice_id)).toMatchObject({ status: 'PAID', amount: 2500 })
      expect(num(list.paid_total)).toBe(2500)
      wallet = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
      expect(wallet.couriers.find((x: any) => x.id === redx).last_payout).toMatchObject({ external_id: 'RX-501', amount: 2500 })
      expect(wallet.couriers.find((x: any) => x.id === redx).next_payout).toBeNull()
      expect(wallet.last_payout).toMatchObject({ external_id: 'RX-501', amount: 2500, checked: true, issues: 1 })
    }))

  it('a courier added by hand (Carrybee) too; Steadfast and Pathao statements stay with their own payouts', () =>
    inTx(async (db) => {
      const carrybee = await courier(db, 'manual')
      const pathao = await courier(db, 'pathao')
      const a = await delivered(db, carrybee, { collected: 'cod' })
      const b = await delivered(db, pathao, { collected: 'cod' })
      await owner(db)
      const cb = await value<Record<string, any>>(db, `select public.import_courier_invoice($1)`, [JSON.stringify({
        courier_id: carrybee, invoice_number: 'CB-77', lines: [{ consignment_id: a.cid, cod_collected: num(a.order.cod_amount), delivery_fee: 60 }] })])
      const pa = await value<Record<string, any>>(db, `select public.import_courier_invoice($1)`, [JSON.stringify({
        courier_id: pathao, invoice_number: 'PA-HAND', lines: [{ consignment_id: b.cid, cod_collected: num(b.order.cod_amount), delivery_fee: 60 }] })])
      const list = await value<Record<string, any>>(db, `select public.cod_wallet_payouts(null, null)`)
      expect(list.payouts.map((p: any) => p.id)).toContain(cb.invoice_id)
      expect(list.payouts.map((p: any) => p.id)).not.toContain(pa.invoice_id)
      // Someone without finance.view sees none of it.
      await asUser(db, await createStaff(db, 'VIEWER'))
      await expectError(db, `select public.cod_wallet_payouts(null, null)`, [], /finance\.view/)
    }))
})

describe('Approved Orders → Exchange', () => {
  it('lists every exchange with where it stands: to book, on its way, to receive, received', () =>
    inTx(async (db) => {
      const c = await courier(db, 'manual')
      const d = await delivered(db, c, { price: 1860 })
      const item = await value<string>(db, `select id from public.order_items where order_id = $1`, [d.order.id])
      await owner(db)
      const x = await value<Record<string, any>>(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: d.order.id,
        back: [{ order_item_id: item, quantity: 1 }], send: [{ variant_id: d.product.variantIds[1], quantity: 1 }], delivery_charge: 120 })])
      const list = (p: Record<string, unknown> = {}) => value<Record<string, any>>(db, `select public.list_order_exchanges($1)`, [JSON.stringify(p)])

      let r = await list()
      expect(r.counts).toMatchObject({ OPEN: 1, TO_BOOK: 1, ON_THE_WAY: 0, TO_RECEIVE: 0, RECEIVED: 0, ALL: 1 })
      expect(r.items[0]).toMatchObject({ state: 'TO_BOOK', order_number: d.order.order_number, exchange_number: x.order_number,
        items_back: [{ quantity: 1, name: 'Sunset kurti · M' }], items_out: [{ quantity: 1, name: 'Sunset kurti · L' }], courier: null,
        original_courier_id: c })
      expect(num(r.items[0].collect)).toBe(120)

      // Approved Orders → Exchange lists the exchange parcels only.
      const tab = await value<Record<string, any>>(db, `select public.admin_search_orders($1)`, [JSON.stringify({ queue: 'approved', exchange: true })])
      expect(tab.total).toBe(1)
      expect(tab.items[0].id).toBe(x.order_id)

      // Given to a courier without an API (Carrybee): still to book until its tracking number is entered.
      await db.query(`select public.assign_courier($1, $2, null, 60, $3)`, [x.order_id, c, x.courier_note])
      r = await list()
      expect(r.items[0]).toMatchObject({ state: 'TO_BOOK', courier: { id: c, api_enabled: false }, tracking_number: null })
      await advanceOrder(db, x.order_id, ['PROCESSING', 'READY_TO_SHIP'])
      await asUser(db, await createStaff(db, 'OWNER'))
      await db.query(`select public.assign_courier($1, $2, 'CB-9911', 60)`, [x.order_id, c])
      expect((await list()).items[0]).toMatchObject({ state: 'ON_THE_WAY', tracking_number: 'CB-9911' })

      // Delivered: the swapped items are on their way back.
      await asSystem(db)
      const ship = await value<string>(db, `select id from public.shipments where order_id = $1 and is_active`, [x.order_id])
      await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
      await db.query(`select public.apply_shipment_status($1, 'DELIVERED', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-d`])
      await asUser(db, await createStaff(db, 'OWNER'))
      r = await list({ state: 'TO_RECEIVE' })
      expect(r).toMatchObject({ total: 1, counts: { OPEN: 1, TO_RECEIVE: 1 } })

      // Searched by order number, exchange number, phone or tracking.
      expect((await list({ q: x.order_number, state: 'ALL' })).total).toBe(1)
      expect((await list({ q: d.order.customer_phone.slice(-6), state: 'ALL' })).total).toBe(1)
      expect((await list({ q: 'CB-9911', state: 'ALL' })).total).toBe(1)
      expect((await list({ q: 'nobody-like-this', state: 'ALL' })).total).toBe(0)

      await db.query(`select public.process_order_return($1, $2)`, [d.order.id, JSON.stringify([{ order_item_id: item, quantity: 1, condition: 'RESTOCK' }])])
      r = await list({ state: 'RECEIVED' })
      expect(r).toMatchObject({ total: 1, counts: { OPEN: 0, RECEIVED: 1 } })
      expect(r.items[0].received_at).toBeTruthy()
      await expectError(db, `select public.list_order_exchanges($1)`, [JSON.stringify({ state: 'BOGUS' })], /unknown exchange state/)
    }))
})

describe('Partly delivered: the value of what came back (#1016, #1026)', () => {
  async function partly(db: Db) {
    const c = await courier(db, 'pathao')
    const p = await createProduct(db, { name: 'Sunset kurti', price: 1860, cost: 600, variants: [
      { sku: `QM-${phone()}`, title: 'M', stock: 5 }, { sku: `QL-${phone()}`, title: 'L', stock: 5 }] })
    const o = await createOrder(db, { phone: phone(), items: [{ variantId: p.variantIds[0], quantity: 1 }, { variantId: p.variantIds[1], quantity: 1 }] })
    await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
    await asSystem(db)
    const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, 60)`, [o.id, c, `Q${Math.floor(Math.random() * 1e9)}`])
    await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-p`])
    await db.query(`select public.apply_shipment_status($1, 'PARTIALLY_DELIVERED', 'Customer kept part', null, null, 'WEBHOOK', null, $2)`, [ship, `k-${ship}-pd`])
    const items = await db.query<{ id: string }>(`select id from public.order_items where order_id = $1 order by created_at, id`, [o.id])
    const order = await value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [o.id])
    return { order, back: items.rows[1].id }
  }
  const sales = (db: Db, id: string) =>
    value<string>(db, `select sales from public._order_profit_rows(current_date - 1, current_date + 1) where order_id = $1`, [id])

  it('receiving what came back records its value: the profit, the COD due and the books count only what was kept', () =>
    inTx(async (db) => {
      const pd = await partly(db)
      const total = num(pd.order.total_amount)
      await asSystem(db)
      expect(num(await sales(db, pd.order.id))).toBe(total)
      await owner(db)
      await db.query(`select public.process_order_return($1, $2)`, [pd.order.id, JSON.stringify([{ order_item_id: pd.back, quantity: 1, condition: 'RESTOCK' }])])
      await asSystem(db)
      const o = await value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [pd.order.id])
      expect(num(o.partial_return_amount)).toBe(1860)
      expect(num(o.cod_amount)).toBe(total - 1860)
      expect(num(await sales(db, pd.order.id))).toBe(total - 1860)
      expect(num(await value(db, `select coalesce(sum(amount), 0) from public.finance_transactions ft join public.finance_categories c on c.id = ft.category_id
        where ft.order_id = $1 and c.code = 'PARTIAL_RETURNS'`, [pd.order.id]))).toBe(1860)
    }))

  it('a value already recorded with "Partial delivery…" stays as it was', () =>
    inTx(async (db) => {
      const pd = await partly(db)
      await owner(db)
      await db.query(`select public.record_partial_delivery($1, $2)`, [pd.order.id, JSON.stringify([{ order_item_id: pd.back, quantity: 1 }])])
      const before = await value<string>(db, `select partial_return_amount from public.orders where id = $1`, [pd.order.id])
      await db.query(`select public.process_order_return($1, $2)`, [pd.order.id, JSON.stringify([{ order_item_id: pd.back, quantity: 1, condition: 'DAMAGED' }])])
      expect(await value<string>(db, `select partial_return_amount from public.orders where id = $1`, [pd.order.id])).toBe(before)
      await asSystem(db)
      expect(num(await value(db, `select count(*) from public.finance_transactions ft join public.finance_categories c on c.id = ft.category_id
        where ft.order_id = $1 and c.code = 'PARTIAL_RETURNS'`, [pd.order.id]))).toBe(1)
    }))

  it('the dashboard\'s ad spend includes ad costs entered by hand, as its profit does', () =>
    inTx(async (db) => {
      await owner(db)
      const before = await value<Record<string, any>>(db, `select public.dashboard_command_center(current_date - 1, current_date)`)
      await asSystem(db)
      const cat = await value<string>(db, `select id from public.finance_categories where code = 'ADVERTISING' limit 1`)
      await db.query(`insert into public.finance_transactions (type, category_id, amount, txn_date, source) values ('EXPENSE', $1, 2500, current_date, 'MANUAL')`, [cat])
      await owner(db)
      const after = await value<Record<string, any>>(db, `select public.dashboard_command_center(current_date - 1, current_date)`)
      expect(after.ad_spend).not.toBeNull()
      expect(num(after.ad_spend) - num(before.ad_spend)).toBe(2500)
    }))
})

describe('Pathao exchange on the original consignment', () => {
  const event = (db: Db, courierId: string, e: { consignment: string | null; ref?: string | null; type: string; status: string | null; collected?: number; key?: string }) =>
    asService(db).then(() => value<Record<string, any>>(db, `select public.record_courier_webhook($1, 'pathao', $2)`, [courierId, JSON.stringify({
      event_key: e.key ?? `pathao:${e.consignment}:${e.type}:${Math.random()}`, event_type: e.type, consignment_id: e.consignment,
      order_ref: e.ref ?? null, provider_status: e.type.replace(/^order\./, ''), status: e.status, occurred_at: '2026-12-02T10:00:00Z',
      charges: e.collected === undefined ? {} : { collected: e.collected }, payload: { event: e.type, consignment_id: e.consignment } })]))

  /** A delivered Pathao order, its exchange, and the exchange made on Pathao (as the courier function records it). */
  async function made(db: Db) {
    const c = await courier(db, 'pathao')
    const d = await delivered(db, c, { price: 1860 })
    const item = await value<string>(db, `select id from public.order_items where order_id = $1`, [d.order.id])
    await owner(db)
    const x = await value<Record<string, any>>(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: d.order.id,
      back: [{ order_item_id: item, quantity: 1 }], send: [{ variant_id: d.product.variantIds[1], quantity: 1 }], delivery_charge: 120 })])
    await db.query(`select public.assign_courier($1, $2, null, null, $3, null, $4)`, [x.order_id, c, x.courier_note,
      JSON.stringify({ exchange_of: d.cid, pathao_exchange: { message: 'Exchange created' } })])
    return { c, d, x, item }
  }
  const ship = (db: Db, orderId: string) => asSystem(db).then(() =>
    value<Record<string, any>>(db, `select to_jsonb(s) from public.shipments s where order_id = $1 and is_active`, [orderId]))

  it('the Exchanges list counts it as booked and shows the consignment it was made on', () =>
    inTx(async (db) => {
      const m = await made(db)
      const r = await value<Record<string, any>>(db, `select public.list_order_exchanges('{}')`)
      expect(r.items[0]).toMatchObject({ state: 'ON_THE_WAY', exchange_of: m.d.cid, original_consignment: m.d.cid, tracking_number: null })
    }))

  it("Pathao's messages about the exchange parcel reach the exchange order, which takes its consignment id; the original stays delivered", () =>
    inTx(async (db) => {
      const m = await made(db)
      // Packed like any order (courier updates move an order once it is being processed).
      await advanceOrder(db, m.x.order_id, ['PROCESSING', 'READY_TO_SHIP'])
      // The exchange parcel's own messages carry the original order's number.
      await event(db, m.c, { consignment: 'DX0212EX01', ref: m.d.order.order_number, type: 'order.created', status: 'BOOKED' })
      let s = await ship(db, m.x.order_id)
      expect(s).toMatchObject({ consignment_id: 'DX0212EX01', tracking_number: 'DX0212EX01', status: 'BOOKED' })
      expect((await ship(db, m.d.order.id)).status).toBe('DELIVERED')
      await event(db, m.c, { consignment: 'DX0212EX01', type: 'order.exchanged', status: 'DELIVERED', collected: 120 })
      s = await ship(db, m.x.order_id)
      expect(s.status).toBe('DELIVERED')
      expect(num(s.collected_amount)).toBe(120)
      expect((await ship(db, m.d.order.id)).status).toBe('DELIVERED')
      await asSystem(db)
      expect(await value<string>(db, `select status::text from public.orders where id = $1`, [m.x.order_id])).toBe('DELIVERED')
      // Now the exchange is coming back.
      await owner(db)
      expect((await value<Record<string, any>>(db, `select public.list_order_exchanges('{}')`)).items[0].state).toBe('TO_RECEIVE')
    }))

  it('"Exchange" on the original consignment completes the exchange; the original\'s own payout stays on it', () =>
    inTx(async (db) => {
      const m = await made(db)
      await event(db, m.c, { consignment: m.d.cid, type: 'order.exchanged', status: 'DELIVERED', collected: 120 })
      expect((await ship(db, m.x.order_id)).status).toBe('DELIVERED')
      await event(db, m.c, { consignment: m.d.cid, type: 'order.paid', status: null, key: `pathao:${m.d.cid}:order.paid:INV-77` })
      await asSystem(db)
      const where = await value<string>(db, `select shipment_id::text from public.courier_webhook_events where event_type = 'order.paid' order by received_at desc limit 1`)
      expect(where).toBe((await ship(db, m.d.order.id)).id)
    }))
})
