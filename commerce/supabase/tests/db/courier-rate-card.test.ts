import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, expectError, inTx, num, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 62 (24 Dec 2026): each store's own courier charges (a delivery charge per delivery zone, extra per kg, a
// discount, the return charge and the COD %), used as each parcel's estimate; and a courier invoice's figures
// set the parcel's charges as soon as the invoice is read, not only once it is paid.

const phone = () => `0171${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`

async function courier(db: Db, rates: Record<string, unknown> | null, codPercent = 1) {
  await asSystem(db)
  const config = { cod_fee_percent: codPercent, ...(rates ? { rates } : {}) }
  return value<string>(db, `insert into public.couriers(name, provider, config) values ($1, 'pathao', $2) returning id`,
    [`Pathao ${Math.random().toString(36).slice(2, 7)}`, JSON.stringify(config)])
}

async function zone(db: Db, name: string) {
  await asSystem(db)
  return value<string>(db, `insert into public.delivery_zones (name, districts, charge, return_charge, is_active)
                            values ($1, '{}', 60, 0, true) returning id`, [`${name} ${Math.random().toString(36).slice(2, 6)}`])
}

/** An order in a delivery zone, ready to ship; grams per item when given. */
async function order(db: Db, zoneId: string | null, opts: { grams?: number; qty?: number } = {}) {
  const p = await createProduct(db, { name: 'Moon Ring', price: 1250, cost: 400, variants: [{ sku: `MR-${phone()}`, title: '7', stock: 9 }] })
  if (opts.grams) {
    await asSystem(db)
    await db.query(`update public.product_variants set weight_grams = $2 where id = $1`, [p.variantIds[0], opts.grams])
  }
  const o = await createOrder(db, { phone: phone(), items: [{ variantId: p.variantIds[0], quantity: opts.qty ?? 1 }] })
  await asSystem(db)
  await db.query(`update public.orders set delivery_zone_id = $2 where id = $1`, [o.id, zoneId])
  await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  return o.id as string
}

const book = async (db: Db, orderId: string, courierId: string, quote: number | null = 70) => {
  await asSystem(db)
  const cid = `C${Math.floor(Math.random() * 1e9)}`
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, $3, $4)`, [orderId, courierId, cid, quote])
  const s = await value<Record<string, any>>(db, `select to_jsonb(s) from public.shipments s where id = $1`, [ship])
  return { ship, cid, cost: num(s.shipping_cost), ret: num(s.return_charge) }
}

const charges = (db: Db, shipmentId: string) => asSystem(db).then(() =>
  value<Record<string, number>>(db, `select coalesce(jsonb_object_agg(kind || ':' || source, total), '{}') from (select kind, source, sum(amount)::float as total
    from public.shipment_charges where shipment_id = $1 group by kind, source) t`, [shipmentId]))

describe('courier charges set by the store', () => {
  it('a parcel takes the zone charge, extra kilos, the discount and the return rule instead of the courier quote', () =>
    inTx(async (db) => {
      const dhaka = await zone(db, 'Inside Dhaka')
      const outside = await zone(db, 'Outside Dhaka')
      const c = await courier(db, {
        on: true, base_kg: 1,
        zones: { [dhaka]: { charge: 60, per_kg: 15 }, [outside]: { charge: 120, per_kg: 20 } },
        other: { charge: 100, per_kg: 20 },
        discount: { type: 'PERCENT', value: 10 },
        return: { type: 'PERCENT', value: 50 },
      })

      // Inside Dhaka, no weight known: the base charge less 10%, the return half of that.
      const a = await book(db, await order(db, dhaka), c, 70)
      expect([a.cost, a.ret]).toEqual([54, 27])
      // Outside Dhaka, 2 × 1.15 kg = 2.3 kg: 2 extra kilos (rounded up) × 20, then 10% off.
      const b = await book(db, await order(db, outside, { grams: 1150, qty: 2 }), c, 70)
      expect([b.cost, b.ret]).toEqual([144, 72])
      // A zone the card does not name: the "other places" charge.
      const d = await book(db, await order(db, await zone(db, 'Hill tracts')), c, 70)
      expect([d.cost, d.ret]).toEqual([90, 45])
    }))

  it('flat discount, no return charge, the same return charge; the card off keeps the courier quote', () =>
    inTx(async (db) => {
      const z = await zone(db, 'Inside Dhaka')
      const flat = await courier(db, { on: true, zones: { [z]: { charge: 70 } }, discount: { type: 'FLAT', value: 10 }, return: { type: 'NONE' } })
      expect((await book(db, await order(db, z), flat)).cost).toBe(60)
      expect((await book(db, await order(db, z), flat)).ret).toBe(0)
      const same = await courier(db, { on: true, zones: { [z]: { charge: 70 } }, return: { type: 'SAME' } })
      const s = await book(db, await order(db, z), same)
      expect([s.cost, s.ret]).toEqual([70, 70])
      const off = await courier(db, { on: false, zones: { [z]: { charge: 70 } } })
      expect((await book(db, await order(db, z), off, 85)).cost).toBe(85)
      const none = await courier(db, null)
      expect((await book(db, await order(db, z), none, 85)).cost).toBe(85)
    }))

  it('a card with a negative charge or an unknown rule is refused', () =>
    inTx(async (db) => {
      await asSystem(db)
      await expectError(db, `insert into public.couriers(name, provider, config) values ('Bad', 'pathao', $1)`, [JSON.stringify({ rates: { on: true, other: { charge: -5 } } })], /couriers_rates_ok/)
      await expectError(db, `insert into public.couriers(name, provider, config) values ('Bad', 'pathao', $1)`, [JSON.stringify({ rates: { on: true, return: { type: 'HALF' } } })], /couriers_rates_ok/)
      await expectError(db, `insert into public.couriers(name, provider, config) values ('Bad', 'pathao', $1)`, [JSON.stringify({ rates: { on: true, discount: { type: 'PERCENT', value: 120 } } })], /couriers_rates_ok/)
    }))

  it('apply: estimates of parcels already booked follow the card; a courier figure is never touched', () =>
    inTx(async (db) => {
      const z = await zone(db, 'Inside Dhaka')
      const c = await courier(db, null)
      const a = await book(db, await order(db, z), c, 80)
      const b = await book(db, await order(db, z), c, 80)
      // a delivered: its estimate (80) is recorded; b charged by the courier's own report.
      await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [a.ship, `k-${a.ship}-p`])
      await db.query(`select public.apply_shipment_status($1, 'DELIVERED', null, null, null, 'WEBHOOK', null, $2)`, [a.ship, `k-${a.ship}-d`])
      expect((await charges(db, a.ship))['DELIVERY:ESTIMATE']).toBe(80)
      await asSystem(db)
      await db.query(`select public._set_shipment_charge($1, 'DELIVERY', 75, 'INVOICE', 'test:b', 'from invoice')`, [b.ship])

      await db.query(`update public.couriers set config = config || $2 where id = $1`,
        [c, JSON.stringify({ rates: { on: true, zones: { [z]: { charge: 60 } }, return: { type: 'PERCENT', value: 50 } } })])
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      const r = await value<Record<string, any>>(db, `select public.courier_rates_apply($1)`, [c])
      expect(r).toMatchObject({ updated: 1, kept: 1 })
      const ca = await charges(db, a.ship)
      expect(ca['DELIVERY:ESTIMATE']).toBe(60)
      await asSystem(db)
      expect(num(await value(db, `select shipping_cost from public.shipments where id = $1`, [a.ship]))).toBe(60)
      expect(num(await value(db, `select return_charge from public.shipments where id = $1`, [a.ship]))).toBe(30)
      expect(num(await value(db, `select shipping_cost from public.shipments where id = $1`, [b.ship]))).toBe(75)
      expect((await charges(db, b.ship))['DELIVERY:INVOICE']).toBe(75)
      // Running it again changes nothing.
      await asUser(db, owner)
      await value(db, `select public.courier_rates_apply($1)`, [c])
      expect((await charges(db, a.ship))['DELIVERY:ESTIMATE']).toBe(60)
    }))

  it('apply needs couriers.manage and the card on', () =>
    inTx(async (db) => {
      const c = await courier(db, null)
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.courier_rates_apply($1)`, [c], /RATES_OFF/)
      const packer = await createStaff(db, 'PACKER')
      await asUser(db, packer)
      await expectError(db, `select public.courier_rates_apply($1)`, [c], /permission|FORBIDDEN|denied/i)
    }))
})

describe('a courier invoice sets the parcel charges when it is read', () => {
  it('an invoice not paid yet already sets the exact delivery, COD and return charges', () =>
    inTx(async (db) => {
      const z = await zone(db, 'Inside Dhaka')
      const c = await courier(db, { on: true, zones: { [z]: { charge: 60 } }, return: { type: 'PERCENT', value: 50 } })
      const a = await book(db, await order(db, z), c)
      await db.query(`select public.apply_shipment_status($1, 'PICKED_UP', null, null, null, 'WEBHOOK', null, $2)`, [a.ship, `k-${a.ship}-p`])
      await db.query(`select public.apply_shipment_status($1, 'DELIVERED', null, null, null, 'WEBHOOK', null, $2)`, [a.ship, `k-${a.ship}-d`])
      const cod = num(await value(db, `select cod_amount from public.shipments where id = $1`, [a.ship]))
      await asService(db)
      await value(db, `select public.cod_wallet_record_payout($1, $2)`, [c, JSON.stringify({
        external_id: 'INV-READY-1', status: 'READY', amount: cod - 55 - 12.5, ready_at: '2026-12-23T06:00:00Z', paid_at: null,
        payload: { status: 'Unpaid' }, parcels: [{ consignment_id: a.cid, order_ref: null, courier_status: 'Delivered',
          cod_collected: cod, delivery_fee: 55, return_fee: 0, cod_fee: 12.5, other_fee: 0, payout: cod - 55 - 12.5 }] })])
      const ch = await charges(db, a.ship)
      const total = (k: string) => Object.entries(ch).filter(([key]) => key.startsWith(k + ':')).reduce((s, [, v]) => s + v, 0)
      expect(total('DELIVERY')).toBe(55)
      expect(total('COD_FEE')).toBe(12.5)
      expect(ch['DELIVERY:INVOICE']).toBe(-5)
    }))
})

describe('the card read from the courier invoices', () => {
  it('gives each zone its usual charge after the discount, the COD % and the return rule', () =>
    inTx(async (db) => {
      const dhaka = await zone(db, 'Inside Dhaka')
      const outside = await zone(db, 'Outside Dhaka')
      const c = await courier(db, null)
      const parcels = []
      const line = (cid: string, f: Record<string, number | string>) => ({
        consignment_id: cid, order_ref: null, courier_status: 'Delivered', cod_collected: 1000, delivery_fee: 0, return_fee: 0,
        cod_fee: 10, other_fee: 0, payout: 0, ...f,
      })
      for (const [z, fee, other] of [[dhaka, 60, 0], [dhaka, 60, 0], [dhaka, 60, -5], [outside, 110, 0]] as const) {
        const b = await book(db, await order(db, z), c)
        parcels.push(line(b.cid, { delivery_fee: fee, other_fee: other }))
      }
      const r = await book(db, await order(db, dhaka), c)
      parcels.push(line(r.cid, { courier_status: 'Return', cod_collected: 0, cod_fee: 0, return_fee: 30 }))
      await asService(db)
      await value(db, `select public.cod_wallet_record_payout($1, $2)`, [c, JSON.stringify({
        external_id: 'INV-LEARN-1', status: 'READY', amount: null, ready_at: '2026-12-23T06:00:00Z', paid_at: null, payload: {}, parcels })])

      await asUser(db, await createStaff(db, 'OWNER'))
      const learned = await value<Record<string, any>>(db, `select public.courier_rates_learned($1)`, [c])
      expect(learned.parcels).toBe(5)
      expect(learned.zones[dhaka]).toMatchObject({ charge: 60, parcels: 3 })
      expect(learned.zones[outside]).toMatchObject({ charge: 110, parcels: 1 })
      expect(learned.other).toBeNull()
      expect(Number(learned.cod_percent)).toBe(1)
      expect(learned.return).toMatchObject({ type: 'PERCENT', value: 50, parcels: 1 })
    }))

  it('says nothing was found for a courier with no invoices, and needs the couriers permission', () =>
    inTx(async (db) => {
      const c = await courier(db, null)
      await asUser(db, await createStaff(db, 'OWNER'))
      expect(await value(db, `select public.courier_rates_learned($1)`, [c])).toEqual({ parcels: 0 })
      await asUser(db, await createStaff(db, 'PACKER'))
      await expectError(db, `select public.courier_rates_learned($1)`, [c], /permission|FORBIDDEN|42501/i)
    }))
})
