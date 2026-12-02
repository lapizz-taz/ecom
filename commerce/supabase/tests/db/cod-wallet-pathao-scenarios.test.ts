import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, inTx, num, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// COD wallet, every Pathao case in one month (2 Dec 2026). A shop ships with Pathao; Pathao's invoices are recorded
// as the courier function reads them from its merchant panel (cod_wallet_record_payout with Pathao's figures, some
// after the "paid" message already made a payout from our estimate). At the end Fullfilio's figures must be
// Pathao's own: its Invoices page totals (collected, fee, received), what it still owes, and each order's money.

const phone = () => `0171${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`
const r2 = (n: number) => Math.round(n * 100) / 100

async function pathao(db: Db) {
  await asSystem(db)
  return value<string>(db, `insert into public.couriers(name, provider) values ($1, 'pathao') returning id`, [`Atheron ${Math.random().toString(36).slice(2, 7)}`])
}

type Parcel = { order: Record<string, any>; ship: string; cid: string; product: { variantIds: string[] } }

/** An order booked with Pathao and taken through `steps` (Pathao's messages, or by hand). */
async function parcel(db: Db, c: string, price: number, steps: string[], opts: { items?: 1 | 2; byHand?: boolean } = {}): Promise<Parcel> {
  const p = await createProduct(db, { name: 'Linen shirt', price, cost: 700, variants: [
    { sku: `LS-M-${phone()}`, title: 'M', stock: 5 }, { sku: `LS-L-${phone()}`, title: 'L', stock: 5 }] })
  const items = opts.items === 2
    ? [{ variantId: p.variantIds[0], quantity: 1 }, { variantId: p.variantIds[1], quantity: 1 }]
    : [{ variantId: p.variantIds[0], quantity: 1 }]
  const o = await createOrder(db, { phone: phone(), items })
  await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  await asSystem(db)
  const cid = `DA${Math.floor(Math.random() * 1e9)}`
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, 70)`, [o.id, c, cid])
  for (const [i, st] of steps.entries()) {
    const source = opts.byHand && i === steps.length - 1 ? 'MANUAL' : 'WEBHOOK'
    await db.query(`select public.apply_shipment_status($1, $2::public.shipment_status, null, null, null, $3::public.data_source, null, $4)`,
      [ship, st, source, `k-${ship}-${i}`])
  }
  const order = await value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [o.id])
  return { order, ship, cid, product: p }
}

/** One row of Pathao's invoice breakdown as the courier function passes it on (payouts.ts pathaoInvoiceParcels). */
type Row = { consignment_id: string | null; order_ref: string | null; courier_status: string; cod_collected: number; delivery_fee: number;
  return_fee: number; cod_fee: number; other_fee: number; payout: number }
const row = (cid: string | null, type: string, cash: number, f: { del?: number; ret?: number; cod?: number; other?: number } = {}, ref: string | null = null): Row => ({
  consignment_id: cid, order_ref: ref, courier_status: type, cod_collected: cash, delivery_fee: f.del ?? 0, return_fee: f.ret ?? 0,
  cod_fee: f.cod ?? 0, other_fee: f.other ?? 0, payout: r2(cash - (f.del ?? 0) - (f.ret ?? 0) - (f.cod ?? 0) - (f.other ?? 0)) })
const fee = (r: Row) => r2(r.delivery_fee + r.return_fee + r.cod_fee + r.other_fee)

async function record(db: Db, c: string, id: string, rows: Row[], status: 'PAID' | 'READY', day: string) {
  await asService(db)
  return value<Record<string, any>>(db, `select public.cod_wallet_record_payout($1, $2)`, [c, JSON.stringify({
    external_id: id, status, amount: r2(rows.reduce((s, x) => s + x.payout, 0)), ready_at: `${day}T06:00:00Z`,
    paid_at: status === 'PAID' ? `${day}T09:00:00Z` : null, payload: { invoice_id: id }, parcels: rows })])
}
const paidMessage = async (db: Db, c: string, cid: string, invoice: string, at: string) => {
  await asService(db)
  await db.query(`select public.record_courier_webhook($1, 'pathao', $2)`, [c, JSON.stringify({
    event_key: `pathao:${cid}:order.paid:${invoice}`, event_type: 'order.paid', consignment_id: cid, order_ref: null, provider_status: 'paid',
    status: null, occurred_at: at, charges: {}, payload: { event: 'order.paid', consignment_id: cid, invoice_id: invoice } })])
  await asSystem(db)
  await db.query(`update public.courier_payouts set last_parcel_at = now() - interval '11 minutes'`)
  await db.query(`select public._finalize_courier_payouts()`)
}

const order = (db: Db, id: string) => asSystem(db).then(() => value<Record<string, any>>(db, `select to_jsonb(o) from public.orders o where id = $1`, [id]))
const charges = (db: Db, ship: string) => asSystem(db).then(() => value<Record<string, number>>(db,
  `select coalesce(jsonb_object_agg(kind, total), '{}') from (select kind, sum(amount)::float as total from public.shipment_charges where shipment_id = $1 group by kind) t`, [ship]))
const courierFees = async (db: Db, ship: string) => { const c = await charges(db, ship); return r2((c.DELIVERY ?? 0) + (c.RETURN ?? 0) + (c.COD_FEE ?? 0) + (c.OTHER ?? 0)) }
const lineOf = (db: Db, invoice: string, where: string, arg: string) => asSystem(db).then(() => value<Record<string, any>>(db,
  `select to_jsonb(l) from public.courier_invoice_lines l join public.courier_invoices i on i.id = l.invoice_id where i.invoice_number = $1 and ${where}`, [invoice, arg]))
const owner = async (db: Db) => asUser(db, await createStaff(db, 'OWNER'))

describe('COD wallet: every Pathao case in one month matches Pathao', () => {
  it("Pathao's Invoices page totals, what it owes, each order's money and charges; reading everything again changes nothing", () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const D = ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED']
      // The parcels of the month.
      const A = await parcel(db, c, 1714, D)                                           // delivered
      const B = await parcel(db, c, 1500, D)                                           // delivered; Pathao's "paid" message came first
      const C = await parcel(db, c, 1860, ['PICKED_UP', 'PARTIALLY_DELIVERED'], { items: 2 }) // partly delivered: kept one, paid ৳1,980
      await asSystem(db)
      await db.query(`update public.shipments set collected_amount = 1980 where id = $1`, [C.ship])
      const Dr = await parcel(db, c, 1200, ['PICKED_UP', 'RETURNED'])                  // refused at the door, returned
      const E = await parcel(db, c, 1300, ['PICKED_UP', 'RETURNED'])                   // returned, the customer paid ৳70 delivery to the rider
      const F = await parcel(db, c, 1500, ['PICKED_UP', 'IN_TRANSIT'])                 // lost by Pathao, compensated
      const G = await parcel(db, c, 1860, D)                                           // delivered, then exchanged on the same consignment
      const H = await parcel(db, c, 1860, D)                                           // delivered, exchanged; Pathao gave the exchange its own id
      const I = await parcel(db, c, 1650, D)                                           // delivered, on an invoice not paid yet
      const J = await parcel(db, c, 1714, D)                                           // delivered, not on an invoice yet
      const K = await parcel(db, c, 1980, ['PICKED_UP', 'DELIVERED'], { byHand: true }) // marked delivered by hand (Pathao never said so)
      const L = await parcel(db, c, 1400, ['CANCELLED'])                               // cancelled before pickup
      const M = await parcel(db, c, 1250, ['PICKED_UP', 'ON_HOLD'])                    // on hold
      const N = await parcel(db, c, 1350, ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY']) // out for delivery
      const cash = (p: Parcel) => num(p.order.cod_amount)
      const codFee = (n: number) => r2(n * 0.005)

      // The two exchanges (as the exchange form and the courier function record them; nothing is sent to Pathao).
      const exchange = async (p: Parcel, payload: Record<string, unknown>, consignment: string | null) => {
        const item = await value<string>(db, `select id from public.order_items where order_id = $1`, [p.order.id])
        await owner(db)
        const x = await value<Record<string, any>>(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: p.order.id,
          back: [{ order_item_id: item, quantity: 1 }], send: [{ variant_id: p.product.variantIds[1], quantity: 1 }], delivery_charge: 120 })])
        await asSystem(db)
        const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, null, $4, $3, $5)`,
          [x.order_id, c, consignment, x.courier_note, JSON.stringify(payload)])
        await db.query(`update public.shipments set status = 'DELIVERED', delivered_at = now(), collected_amount = 120 where id = $1`, [ship])
        return { id: x.order_id as string, ship }
      }
      const GX = await exchange(G, { exchange_of: G.cid }, null)
      const HXid = `DX${Math.floor(Math.random() * 1e9)}`
      const HX = await exchange(H, { exchange_of: H.cid }, HXid)

      // Pathao's invoices for the month.
      const inv: Record<string, { rows: Row[]; status: 'PAID' | 'READY'; day: string }> = {
        '081126AVEUMHV': { status: 'PAID', day: '2026-11-08', rows: [row(A.cid, 'Delivery', cash(A), { del: 60, cod: codFee(cash(A)) }),
          row(C.cid, 'Partial Delivery', 1980, { del: 60, cod: codFee(1980) }), row(G.cid, 'Delivery', cash(G), { del: 60, cod: codFee(cash(G)) }),
          row(H.cid, 'Delivery', cash(H), { del: 60, cod: codFee(cash(H)) })] },
        '101126AZKCKPX': { status: 'PAID', day: '2026-11-10', rows: [row(B.cid, 'Delivery', cash(B), { del: 60, cod: codFee(cash(B)) })] },
        // Returns only: below zero; Pathao takes it off a later payout.
        '151126AVBOBUF': { status: 'PAID', day: '2026-11-15', rows: [row(C.cid, 'Return', 0, { ret: 30 }), row(Dr.cid, 'Return', 0, { ret: 60 }),
          row(E.cid, 'Return', 70, { ret: 60 })] },
        '231126APFQKHK': { status: 'PAID', day: '2026-11-23', rows: [row(F.cid, 'Lost', 0, { other: -1500 }),
          row(G.cid, 'Exchange', 120, { del: 60, cod: codFee(120) }), row(HXid, 'Exchange', 120, { del: 60, cod: codFee(120) }),
          row('DA999000111', 'Delivery', 900, { del: 60, cod: codFee(900) })] },             // booked straight in Pathao's panel
        '011226AKRTWQZ': { status: 'READY', day: '2026-12-01', rows: [row(I.cid, 'Delivery', cash(I), { del: 60, cod: codFee(cash(I)) })] },
      }

      // B's "paid" message came before the panel was read: a payout worked out from our estimate (৳70).
      await paidMessage(db, c, B.cid, '101126AZKCKPX', '2026-11-10T09:00:00Z')
      const est = await value<Record<string, any>>(db, `select to_jsonb(i) from public.courier_invoices i where invoice_number = '101126AZKCKPX'`)
      expect(num(est.payout_reported)).toBe(cash(B) - 70)

      const readAll = async () => { for (const [id, x] of Object.entries(inv)) await record(db, c, id, x.rows, x.status, x.day) }
      await readAll()
      // What Pathao still owes, as the courier function reads it: the unpaid invoice and J (finished, on no invoice yet).
      const jOwed = r2(cash(J) - 60 - codFee(cash(J)))
      const owedRows = [{ consignment_id: I.cid, order_ref: null, stage: 'INVOICED', amount: inv['011226AKRTWQZ'].rows[0].payout },
        { consignment_id: J.cid, order_ref: null, stage: 'PREPARING', amount: jOwed }]
      const owes = r2(owedRows.reduce((s, x) => s + x.amount, 0))
      await asService(db)
      await db.query(`select public.cod_wallet_balance_save($1, $2, null, $3)`, [c, owes, JSON.stringify(owedRows)])

      // ── Pathao's Invoices page: Total Collected, Total Fee, Total Received (paid invoices) ──
      const paidRows = Object.values(inv).filter((x) => x.status === 'PAID').flatMap((x) => x.rows)
      const pathaoCollected = r2(paidRows.reduce((s, x) => s + x.cod_collected, 0))
      const pathaoFee = r2(paidRows.reduce((s, x) => s + fee(x), 0))
      const pathaoReceived = r2(pathaoCollected - pathaoFee)
      const snapshot = async () => {
        await asSystem(db)
        const t = await value<Record<string, any>>(db, `select jsonb_build_object(
            'collected', sum(cod_collected), 'fees', sum(delivery_fees + return_fees + cod_fees + other_fees),
            'received', sum(payout_reported), 'paid', sum(amount_paid), 'invoices', count(*))
          from public.courier_invoices where courier_id = $1 and status = 'PAID'`, [c])
        await owner(db)
        const list = await value<Record<string, any>>(db, `select public.cod_wallet_payouts(null, null)`)
        const w = await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)
        await asSystem(db)
        const money = await value<Record<string, any>>(db, `select jsonb_object_agg(id, jsonb_build_object('paid', amount_paid, 'status', status))
          from public.orders where id = any($1::uuid[])`, [[A, B, C, Dr, E, F, G, H, I, J, K, L, M, N].map((p) => p.order.id).concat([GX.id, HX.id])])
        const txns = await value<number>(db, `select count(*)::int from public.finance_transactions where order_id = any($1::uuid[])`,
          [[A, B, C, Dr, E, F, G, H, I, J, K, L, M, N].map((p) => p.order.id).concat([GX.id, HX.id])])
        return { t, list, w: w.couriers.find((x: any) => x.id === c), money, txns }
      }
      const s1 = await snapshot()
      expect(num(s1.t.invoices)).toBe(4)
      expect(num(s1.t.collected)).toBe(pathaoCollected)
      expect(num(s1.t.fees)).toBeCloseTo(pathaoFee, 2)
      expect(num(s1.t.received)).toBeCloseTo(pathaoReceived, 2)
      // The wallet page's "Paid to you" is Pathao's Total Received.
      expect(num(s1.list.paid_total)).toBeCloseTo(pathaoReceived, 2)
      // A payout below zero is recorded as such; nothing was paid on it (it is taken off a later one).
      const neg = s1.list.payouts.find((x: any) => x.external_id === '151126AVBOBUF')
      expect(num(neg.amount)).toBe(-80)
      expect(num((await value<Record<string, any>>(db, `select to_jsonb(i) from public.courier_invoices i where invoice_number = '151126AVBOBUF'`)).amount_paid)).toBe(0)

      // ── What Pathao owes, on the way, to check ──
      expect(s1.w).toMatchObject({ owed_source: 'COURIER', owed_parcels: 2, updates: 'API' })
      expect(num(s1.w.owed)).toBe(owes)
      expect(s1.w.next_payout).toMatchObject({ status: 'READY', external_id: '011226AKRTWQZ', parcels: 1 })
      expect(num(s1.w.next_payout.amount)).toBe(inv['011226AKRTWQZ'].rows[0].payout)
      expect(s1.w.on_the_way_count).toBe(3) // on hold, out for delivery, and the lost parcel (still in transit here)
      expect(num(s1.w.on_the_way)).toBe(cash(M) + cash(N) + cash(F))
      expect(s1.w.to_check.map((x: any) => [x.order_number, x.by_hand])).toEqual([[K.order.order_number, true]])
      expect(num(s1.w.last_payout.amount)).toBe(r2(inv['231126APFQKHK'].rows.reduce((s, x) => s + x.payout, 0)))

      // ── Each order's money ──
      const paidOf = (p: { order: Record<string, any> } | { id: string }) => num(s1.money['order' in p ? p.order.id : p.id].paid)
      expect(paidOf(A)).toBe(num(A.order.total_amount))
      expect(paidOf(B)).toBe(num(B.order.total_amount))
      expect(paidOf(C)).toBe(1980)                    // only what the customer kept
      expect(paidOf(Dr)).toBe(0)
      expect(paidOf(E)).toBe(70)                      // the delivery charge paid at the door, kept
      expect((await order(db, E.order.id)).advance_resolution).toBe('RETAINED')
      expect(paidOf(F)).toBe(0)                       // compensation is not a payment for the goods
      expect(paidOf(GX)).toBe(120)
      expect(paidOf(HX)).toBe(120)
      expect(paidOf(I)).toBe(0)                       // its invoice is not paid yet
      expect(paidOf(J)).toBe(0)
      expect(paidOf(K)).toBe(0)
      expect(paidOf(L)).toBe(0)

      // ── Each order's courier charges are Pathao's ──
      expect(await charges(db, A.ship)).toMatchObject({ DELIVERY: 60, COD_FEE: codFee(cash(A)) })
      expect(await charges(db, B.ship)).toMatchObject({ DELIVERY: 60, COD_FEE: codFee(cash(B)) })   // was our ৳70
      expect(await courierFees(db, C.ship)).toBeCloseTo(60 + codFee(1980) + 30, 2)                 // both invoices
      expect(await courierFees(db, Dr.ship)).toBe(60)
      expect(await courierFees(db, E.ship)).toBe(60)
      expect(await courierFees(db, GX.ship)).toBeCloseTo(60 + codFee(120), 2)
      expect(await courierFees(db, HX.ship)).toBeCloseTo(60 + codFee(120), 2)

      // ── How each parcel was checked ──
      expect((await lineOf(db, '151126AVBOBUF', 'l.shipment_id = $2', C.ship)).match_status).toBe('DUPLICATE') // its cash came on the first
      expect((await lineOf(db, '231126APFQKHK', 'l.shipment_id = $2', GX.ship)).order_id).toBe(GX.id)      // the exchange, not the original
      expect((await lineOf(db, '231126APFQKHK', 'l.shipment_id = $2', HX.ship)).order_id).toBe(HX.id)
      expect((await lineOf(db, '231126APFQKHK', 'l.consignment_id = $2', 'DA999000111')).match_status).toBe('UNMATCHED')
      const lost = await lineOf(db, '231126APFQKHK', 'l.shipment_id = $2', F.ship)
      expect(num(lost.other_fee)).toBe(-1500)
      expect(num(lost.payout)).toBe(1500)

      // ── Read again (every 30 minutes): nothing changes, nothing is paid or charged twice ──
      const chargesBefore = await Promise.all([A, B, C, Dr, E].map((p) => charges(db, p.ship)))
      await readAll()
      await paidMessage(db, c, B.cid, '101126AZKCKPX', '2026-11-10T09:00:00Z')
      const s2 = await snapshot()
      expect(s2.t).toEqual(s1.t)
      expect(s2.money).toEqual(s1.money)
      expect(s2.txns).toBe(s1.txns)
      expect(await Promise.all([A, B, C, Dr, E].map((p) => charges(db, p.ship)))).toEqual(chargesBefore)

      // ── The unpaid invoice is paid: I's order is paid; Pathao owes only J ──
      inv['011226AKRTWQZ'].status = 'PAID'
      await record(db, c, '011226AKRTWQZ', inv['011226AKRTWQZ'].rows, 'PAID', '2026-12-01')
      await asService(db)
      await db.query(`select public.cod_wallet_balance_save($1, $2, null, $3)`, [c, jOwed, JSON.stringify([owedRows[1]])])
      const s3 = await snapshot()
      expect(num(s3.money[I.order.id].paid)).toBe(num(I.order.total_amount))
      expect(num(s3.w.owed)).toBe(jOwed)
      expect(s3.w).toMatchObject({ owed_parcels: 1 })
      expect(s3.w.next_payout).toMatchObject({ status: 'EXPECTED', parcels: 1 })
      expect(await charges(db, I.ship)).toMatchObject({ DELIVERY: 60, COD_FEE: codFee(cash(I)) })
      expect(num(s3.list.paid_total)).toBeCloseTo(r2(pathaoReceived + inv['011226AKRTWQZ'].rows[0].payout), 2)
    }))
})

describe('COD wallet: more Pathao cases', () => {
  it('the same consignment twice on one invoice, neither labelled Exchange: the second goes to the exchange order, nothing is overwritten', () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const G = await parcel(db, c, 1860, ['PICKED_UP', 'DELIVERED'])
      const item = await value<string>(db, `select id from public.order_items where order_id = $1`, [G.order.id])
      await owner(db)
      const x = await value<Record<string, any>>(db, `select public.create_exchange_order($1)`, [JSON.stringify({ order_id: G.order.id,
        back: [{ order_item_id: item, quantity: 1 }], send: [{ variant_id: G.product.variantIds[1], quantity: 1 }], delivery_charge: 120 })])
      await asSystem(db)
      const xs = await value<string>(db, `select id from public.assign_courier($1, $2, null, null, $3, null, $4)`, [x.order_id, c, x.courier_note, JSON.stringify({ exchange_of: G.cid })])
      await db.query(`update public.shipments set status = 'DELIVERED', delivered_at = now(), collected_amount = 120 where id = $1`, [xs])
      const rows = [row(G.cid, 'Delivery', num(G.order.cod_amount), { del: 60 }), row(G.cid, 'Delivery', 120, { del: 60 })]
      await record(db, c, 'TWICE-1', rows, 'PAID', '2026-11-20')
      await record(db, c, 'TWICE-1', rows, 'PAID', '2026-11-20')
      expect(await value<number>(db, `select count(*)::int from public.courier_payout_parcels pp join public.courier_payouts p on p.id = pp.payout_id where p.external_id = 'TWICE-1'`)).toBe(2)
      const i = await value<Record<string, any>>(db, `select to_jsonb(i) from public.courier_invoices i where invoice_number = 'TWICE-1'`)
      expect(num(i.cod_collected)).toBe(num(G.order.cod_amount) + 120)
      expect((await lineOf(db, 'TWICE-1', 'l.shipment_id = $2', xs)).order_id).toBe(x.order_id)
      expect(num((await order(db, G.order.id)).amount_paid)).toBe(num(G.order.total_amount))
      expect(num((await order(db, x.order_id)).amount_paid)).toBe(120)
    }))

  it('a statement uploaded by hand under the same number stands: Pathao\'s figures do not overwrite it', () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const A = await parcel(db, c, 1714, ['PICKED_UP', 'DELIVERED'])
      await owner(db)
      await db.query(`select public.import_courier_invoice($1)`, [JSON.stringify({ courier_id: c, invoice_number: 'HAND-77', file_path: 'statements/hand-77.csv',
        lines: [{ consignment_id: A.cid, cod_collected: num(A.order.cod_amount), delivery_fee: 65 }] })])
      await record(db, c, 'HAND-77', [row(A.cid, 'Delivery', num(A.order.cod_amount), { del: 60, cod: 8.57 })], 'PAID', '2026-11-21')
      const l = await lineOf(db, 'HAND-77', 'l.shipment_id = $2', A.ship)
      expect(num(l.delivery_fee)).toBe(65)
      expect(num(l.cod_fee ?? 0)).toBe(0)
      expect(await value<number>(db, `select count(*)::int from public.courier_invoices where courier_id = $1`, [c])).toBe(1)
      // Paid when Pathao says so, once.
      expect(num((await order(db, A.order.id)).amount_paid)).toBe(num(A.order.total_amount))
    }))

  it('a cancelled parcel and an order cancelled before booking are in none of the figures', () =>
    inTx(async (db) => {
      const c = await pathao(db)
      const L = await parcel(db, c, 1400, ['CANCELLED'])
      const P = await parcel(db, c, 1600, ['PICKED_UP', 'IN_TRANSIT'])
      await owner(db)
      const w = (await value<Record<string, any>>(db, `select public.cod_wallet_overview()`)).couriers.find((x: any) => x.id === c)
      expect(w.on_the_way_count).toBe(1)
      expect(num(w.on_the_way)).toBe(num(P.order.cod_amount))
      expect(num(w.owed)).toBe(0)
      expect(w.to_check).toEqual([])
      expect(num((await order(db, L.order.id)).amount_paid)).toBe(0)
    }))
})
