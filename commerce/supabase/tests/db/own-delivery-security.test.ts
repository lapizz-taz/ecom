import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asSystem, asUser, closePool, expectError, inTx, num, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 45 (security audit run 7, group B): Own Delivery approvals and rider cash cannot be got round.

type Store = { owner: string; courier: string; rider: string; riderUser: string }
const APPROVALS = { approvals_enabled: true, approval_types: ['PARTIAL', 'AMOUNT_CHANGE', 'CHARGE_CHANGE', 'RESCHEDULE'] }

async function store(db: Db, settings: Record<string, unknown> = APPROVALS): Promise<Store> {
  await asSystem(db, null)
  await db.query(`update public.features set globally_enabled = true where code = 'own_delivery'`)
  await db.query(`insert into public.merchant_features (merchant_id, feature_code, enabled) values ($1, 'own_delivery', true)
                  on conflict (merchant_id, feature_code) do update set enabled = true`, [MERCHANT_1])
  const owner = await createStaff(db, 'OWNER')
  const riderUser = await createStaff(db, 'DELIVERY_MAN')
  await asUser(db, owner, 'owner@example.com')
  const s = await value<{ courier: { id: string } }>(db, `select public.own_delivery_set_enabled(true, 'Deluxe Delivery')`)
  await db.query(`select public.own_delivery_save_settings($1::jsonb)`, [JSON.stringify(settings)])
  const rider = await value<{ id: string }>(db, `select public.rider_save($1::jsonb)`, [JSON.stringify({ name: 'Rakib Hasan', profile_id: riderUser })])
  return { owner, courier: s.courier.id, rider: rider.id, riderUser }
}

async function booked(db: Db, st: Store) {
  await asSystem(db, MERCHANT_1)
  const p = await createProduct(db, { price: 600, cost: 250, stock: 10 })
  const order = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 2 }] })
  await advanceOrder(db, order.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  await asSystem(db, MERCHANT_1)
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, null, 70, null, null)`, [order.id, st.courier])
  await db.query(`update public.orders set label_printed_at = now() where id = $1`, [order.id])
  return { order, ship }
}

async function out(db: Db, st: Store, ship: string, rider = st.rider) {
  await asSystem(db, MERCHANT_1)
  const code = await value<string>(db, `select tracking_code from public.own_parcels where shipment_id = $1`, [ship])
  await asUser(db, st.owner, 'owner@example.com')
  const r = await value<{ result: string; message: string }>(db, `select public.dispatch_scan($1, $2, 'OUT')`, [code, rider])
  expect(r.result, r.message).toBe('OK')
}

const asRider = (db: Db, st: Store) => asUser(db, st.riderUser, 'rider@example.com')
const shipStatus = async (db: Db, ship: string) => { await asSystem(db); return value<string>(db, `select status::text from public.shipments where id = $1`, [ship]) }

describe('Own Delivery security (SQL 45)', () => {
  it('an outcome in lower case still needs the office to approve a lower amount (finding 4)', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asRider(db, st)
      for (const outcome of ['delivered', ' Delivered ']) {
        const r = await value<{ result: string; approval: { id: string; kind: string } }>(db, `select public.rider_record_outcome($1, $2::jsonb)`,
          [a.ship, JSON.stringify({ outcome, amount: 0, event_key: `lc-${outcome}` })])
        expect(r.result).toBe('PENDING_APPROVAL')
        expect(r.approval.kind).toBe('AMOUNT_CHANGE')
        await db.query(`select public.rider_cancel_approval($1)`, [r.approval.id])
      }
      // A reschedule in lower case is held too.
      const later = new Date(Date.now() + 86_400_000 * 2).toISOString().slice(0, 10)
      const r = await value<{ result: string; approval: { kind: string } }>(db, `select public.rider_record_outcome($1, $2::jsonb)`,
        [a.ship, JSON.stringify({ outcome: 'on_hold', reason: 'CUSTOMER_UNAVAILABLE', date: later, event_key: 'lc-hold' })])
      expect(r).toMatchObject({ result: 'PENDING_APPROVAL', approval: { kind: 'RESCHEDULE' } })
      expect(await shipStatus(db, a.ship)).toBe('OUT_FOR_DELIVERY')
    }))

  it('a request labelled as another kind is refused, and Approve checks the outcome against the kind (finding 27)', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asRider(db, st)
      await expectError(db, `select public.rider_request_approval($1, $2::jsonb)`,
        [a.ship, JSON.stringify({ outcome: 'DELIVERED', amount: 0, kind: 'RESCHEDULE' })], /does not match/)
      // A request saved before SQL 45 with a kind that does not fit cannot be approved.
      const r = await value<{ approval: { id: string } }>(db, `select public.rider_request_approval($1, $2::jsonb)`,
        [a.ship, JSON.stringify({ outcome: 'DELIVERED', amount: 0 })])
      await asSystem(db)
      await db.query(`update public.own_delivery_approvals set kind = 'RESCHEDULE' where id = $1`, [r.approval.id])
      await asUser(db, st.owner, 'owner@example.com')
      await expectError(db, `select public.own_delivery_approval_decide($1, true)`, [r.approval.id], /out of date or does not match/)
      expect(await shipStatus(db, a.ship)).toBe('OUT_FOR_DELIVERY')
      await asUser(db, st.owner, 'owner@example.com')
      await db.query(`select public.own_delivery_approval_decide($1, false, 'Record it again')`, [r.approval.id])
    }))

  it('a request waiting when the parcel goes to another rider is cancelled and cannot be approved (finding 132)', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asRider(db, st)
      const r = await value<{ approval: { id: string } }>(db, `select public.rider_record_outcome($1, $2::jsonb)`,
        [a.ship, JSON.stringify({ outcome: 'DELIVERED', amount: 100, event_key: 'old-1' })])
      // The office gives the parcel to another rider.
      await asUser(db, st.owner, 'owner@example.com')
      const otherUser = await createStaff(db, 'DELIVERY_MAN')
      await asUser(db, st.owner, 'owner@example.com')
      const other = await value<{ id: string }>(db, `select public.rider_save($1::jsonb)`, [JSON.stringify({ name: 'Sumon', profile_id: otherUser })])
      await asSystem(db)
      await db.query(`update public.own_parcels set rider_id = $2 where shipment_id = $1`, [a.ship, other.id])
      expect(await value(db, `select status from public.own_delivery_approvals where id = $1`, [r.approval.id])).toBe('CANCELLED')
      expect(await value(db, `select pending_approval_id from public.own_parcels where shipment_id = $1`, [a.ship])).toBeNull()
      await asUser(db, st.owner, 'owner@example.com')
      await expectError(db, `select public.own_delivery_approval_decide($1, true)`, [r.approval.id], /already cancelled/)
      // No cash was put on either rider.
      await asSystem(db)
      expect(num(await value(db, `select coalesce(sum(amount), 0) from public.rider_cash_ledger where shipment_id = $1`, [a.ship]))).toBe(0)
    }))

  it('"I have it" keeps to the cash limit (finding 133)', () =>
    inTx(async (db) => {
      const st = await store(db, { rider_cash_limit: 100 })
      const a = await booked(db, st)
      const b = await booked(db, st)
      await out(db, st, a.ship)
      await asRider(db, st)
      await db.query(`select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship])
      await asSystem(db)
      await db.query(`update public.own_parcels set rider_id = $2 where shipment_id = $1`, [b.ship, st.rider])
      await asRider(db, st)
      await expectError(db, `select public.rider_receive($1)`, [b.ship], /CASH_LIMIT/)
      expect(await shipStatus(db, b.ship)).not.toBe('OUT_FOR_DELIVERY')
    }))

  it('riders cash and the cash lines of a parcel need the Cash permission (finding 130)', () =>
    inTx(async (db) => {
      const st = await store(db, { approvals_enabled: false })
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asRider(db, st)
      await db.query(`select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship])
      const om = await createStaff(db, 'ORDER_MANAGER') // own_delivery.view and dispatch, no cash
      await asUser(db, om)
      const list = await value<Array<{ cash_with_rider: number | null }>>(db, `select public.riders_list()`)
      expect(list[0].cash_with_rider).toBeNull()
      const steps = await value<{ steps: Array<{ kind: string }> }>(db, `select public.own_parcel_timeline($1)`, [a.ship])
      expect(steps.steps.some((s) => s.kind === 'CASH')).toBe(false)
      await asUser(db, st.owner, 'owner@example.com')
      expect(num((await value<Array<{ cash_with_rider: number }>>(db, `select public.riders_list()`))[0].cash_with_rider)).toBeGreaterThan(0)
      expect((await value<{ steps: Array<{ kind: string }> }>(db, `select public.own_parcel_timeline($1)`, [a.ship])).steps.some((s) => s.kind === 'CASH')).toBe(true)
    }))

  it('a Fullfilio Delivery booking made by mistake is cancelled from the order and the order can be booked again (SQL 46)', () =>
    inTx(async (db) => {
      const st = await store(db, { approvals_enabled: false })
      const a = await booked(db, st)
      await asSystem(db)
      const before = await value<string>(db, `select status::text from public.orders where id = $1`, [a.order.id])
      await asUser(db, st.owner, 'owner@example.com')
      await expectError(db, `select public.order_cancel_own_delivery($1, '')`, [a.order.id], /say why/)
      const r = await value<{ cancelled: boolean }>(db, `select public.order_cancel_own_delivery($1, 'Booked by mistake, sending with Pathao')`, [a.order.id])
      expect(r.cancelled).toBe(true)
      await asSystem(db)
      expect(await value(db, `select count(*)::int from public.shipments where order_id = $1 and is_active`, [a.order.id])).toBe(0)
      expect(await value(db, `select status::text from public.shipments where id = $1`, [a.ship])).toBe('CANCELLED')
      expect(await value(db, `select status::text from public.orders where id = $1`, [a.order.id])).toBe(before)
      expect(await value(db, `select count(*)::int from public.audit_logs where action = 'order.own_delivery_cancel'`)).toBe(1)
      // Nothing left to cancel; a second press says so.
      await asUser(db, st.owner, 'owner@example.com')
      await expectError(db, `select public.order_cancel_own_delivery($1, 'again please')`, [a.order.id], /no Fullfilio Delivery booking/)

      // Out with the rider: no longer cancelled from the order.
      const b = await booked(db, st)
      await out(db, st, b.ship)
      await asUser(db, st.owner, 'owner@example.com')
      await expectError(db, `select public.order_cancel_own_delivery($1, 'Booked by mistake')`, [b.order.id], /out for delivery and can no longer/)
      // A rider cannot do it.
      await asRider(db, st)
      await expectError(db, `select public.order_cancel_own_delivery($1, 'Booked by mistake')`, [b.order.id], /PERMISSION|permission/)
    }))

  it('cancel delivery for any courier (SQL 47): Pathao-style booking needs the courier panel confirmed, picked up is refused', () =>
    inTx(async (db) => {
      const st = await store(db, { approvals_enabled: false })
      // Fullfilio Delivery through the same call.
      const own = await booked(db, st)
      await asUser(db, st.owner, 'owner@example.com')
      const r1 = await value<{ kind: string }>(db, `select public.order_cancel_delivery($1, 'Moving to another courier', false)`, [own.order.id])
      expect(r1.kind).toBe('OWN')
      expect(await shipStatus(db, own.ship)).toBe('CANCELLED')

      // Another courier with a tracking code: refused until cancelled with the courier.
      await asSystem(db, MERCHANT_1)
      const courier = await value<string>(db, `insert into public.couriers (name, provider) values ('Pathao', 'pathao') returning id`)
      const p = await createProduct(db, { price: 500, cost: 200, stock: 10 })
      const order = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      await advanceOrder(db, order.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
      await asSystem(db, MERCHANT_1)
      const ship = await value<string>(db, `select id from public.assign_courier($1, $2, 'DT1812ABC', 70, null, null)`, [order.id, courier])
      const before = await value<string>(db, `select status::text from public.orders where id = $1`, [order.id])
      await asUser(db, st.owner, 'owner@example.com')
      await expectError(db, `select public.order_cancel_delivery($1, 'Wrong courier', false)`, [order.id], /cancel it in Pathao's panel first/)
      const r2 = await value<{ kind: string; courier: string }>(db, `select public.order_cancel_delivery($1, 'Wrong courier', true)`, [order.id])
      expect(r2).toMatchObject({ kind: 'COURIER', courier: 'Pathao' })
      await asSystem(db)
      expect(await value(db, `select is_active from public.shipments where id = $1`, [ship])).toBe(false)
      expect(await value(db, `select status::text from public.orders where id = $1`, [order.id])).toBe(before)
      expect(await value(db, `select count(*)::int from public.audit_logs where action = 'order.delivery_cancel'`)).toBe(1)

      // Picked up by the courier: refused.
      await asSystem(db, MERCHANT_1)
      const ship2 = await value<string>(db, `select id from public.assign_courier($1, $2, 'DT1812ABD', 70, null, null)`, [order.id, courier])
      await db.query(`select public._apply_shipment_status($1, 'PICKED_UP', 'Picked up', null, null, 'MANUAL', null, null)`, [ship2])
      await asUser(db, st.owner, 'owner@example.com')
      await expectError(db, `select public.order_cancel_delivery($1, 'Wrong courier', true)`, [order.id], /already picked it up/)
      // A rider cannot cancel another courier's booking.
      await asSystem(db, MERCHANT_1)
      const o3 = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      await advanceOrder(db, o3.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
      await asSystem(db, MERCHANT_1)
      await db.query(`select public.assign_courier($1, $2, 'DT1812ABE', 70, null, null)`, [o3.id, courier])
      await asRider(db, st)
      await expectError(db, `select public.order_cancel_delivery($1, 'Wrong courier', true)`, [o3.id], /PERMISSION|permission/)
    }))

  it('riders upload proof photos but cannot read them; staff with Own Delivery access can (finding 131)', () =>
    inTx(async (db) => {
      const st = await store(db)
      await asRider(db, st)
      expect(await value(db, `select public.file_access('delivery-proof', 'write')`)).toBeTruthy()
      await expectError(db, `select public.file_access('delivery-proof', 'read')`, [], /PERMISSION|permission|denied/i)
      await asUser(db, st.owner, 'owner@example.com')
      expect(await value(db, `select public.file_access('delivery-proof', 'read')`)).toBeTruthy()
      await asSystem(db)
      const policy = await value<string>(db, `select qual from pg_policies where tablename = 'objects' and policyname = 'delivery proof read'`)
      expect(policy).not.toMatch(/rider\.app/)
    }))
})
