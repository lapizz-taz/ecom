import { afterAll, describe, expect, it } from 'vitest'
import { MERCHANT_1, asAnon, asSystem, asUser, closePool, expectError, inTx, num, one, value, type Db } from '../support/db'
import { advanceOrder, createOrder, createProduct, createStaff, setSetting, storeZone } from '../support/fixtures'
import { createMerchant } from '../support/sweep'

afterAll(closePool)

// Own Delivery, Phase 1 (docs/OWN-DELIVERY.md): a business's own riders under its own delivery brand. The feature is
// BETA and off for everyone; each business also has its own switch. Every rider and office action goes through the
// shipment status rules, so the order, stock and money follow as with any courier, and no SMS is queued.

const CODE = /^[A-Z]{2,4}[A-HJ-NP-Z2-9]{8}$/

/** The platform switches the feature on and enrols the store (BETA). */
async function enrol(db: Db, merchant = MERCHANT_1) {
  await asSystem(db, null)
  await db.query(`update public.features set globally_enabled = true where code = 'own_delivery'`)
  await db.query(`insert into public.merchant_features (merchant_id, feature_code, enabled) values ($1, 'own_delivery', true)
                  on conflict (merchant_id, feature_code) do update set enabled = true`, [merchant])
}

type Store = { owner: string; courier: string; rider: string; riderUser: string }

/** Enrolled, switched on as "Deluxe Delivery", one rider with a login. */
async function store(db: Db, merchant = MERCHANT_1, settings: Record<string, unknown> = {}): Promise<Store> {
  await enrol(db, merchant)
  const owner = await createStaff(db, 'OWNER', undefined, merchant)
  const riderUser = await createStaff(db, 'DELIVERY_MAN', undefined, merchant)
  await asUser(db, owner, 'owner@example.com', merchant)
  const s = await value<{ courier: { id: string } }>(db, `select public.own_delivery_set_enabled(true, 'Deluxe Delivery')`)
  if (Object.keys(settings).length) await db.query(`select public.own_delivery_save_settings($1::jsonb)`, [JSON.stringify(settings)])
  const rider = await value<{ id: string }>(db, `select public.rider_save($1::jsonb)`,
    [JSON.stringify({ name: 'Rakib Hasan', phone: '01711000222', profile_id: riderUser })])
  return { owner, courier: s.courier.id, rider: rider.id, riderUser }
}

/** An order ready to ship, booked with the own courier the way the courier function books it. */
async function booked(db: Db, st: Store, merchant = MERCHANT_1, price = 600) {
  await asSystem(db, merchant)
  const p = await createProduct(db, { price, cost: 250, stock: 10 })
  const order = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 2 }], merchantId: merchant })
  await advanceOrder(db, order.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
  await asSystem(db, merchant)
  const ship = await value<string>(db, `select id from public.assign_courier($1, $2, null, 70, null, null)`, [order.id, st.courier])
  return { order, ship, variant: p.variantIds[0] }
}

/** The office hands the parcel to the rider. */
async function codeOf(db: Db, ship: string, merchant = MERCHANT_1) {
  await asSystem(db, merchant)
  return value<string>(db, `select tracking_code from public.own_parcels where shipment_id = $1`, [ship])
}

async function out(db: Db, st: Store, ship: string, merchant = MERCHANT_1) {
  const code = await codeOf(db, ship, merchant)
  await asUser(db, st.owner, 'owner@example.com', merchant)
  const r = await value<{ result: string; message: string }>(db, `select public.dispatch_scan($1, $2, 'OUT')`, [code, st.rider])
  expect(r.result, r.message).toBe('OK')
  return code
}

async function asRider(db: Db, st: Store, merchant = MERCHANT_1) {
  await asUser(db, st.riderUser, 'rider@example.com', merchant)
}

const shipStatus = (db: Db, ship: string) => value<string>(db, `select status::text from public.shipments where id = $1`, [ship])
const orderStatus = (db: Db, id: string) => value<string>(db, `select status::text from public.orders where id = $1`, [id])
const cash = async (db: Db, rider: string) => {
  await asSystem(db)
  return num(await value(db, `select coalesce(sum(amount), 0) from public.rider_cash_ledger where rider_id = $1`, [rider]))
}

describe('permissions and the Delivery man role', () => {
  it('each role gets the right permissions; the Delivery man only the rider app and no costs', () =>
    inTx(async (db) => {
      await asSystem(db)
      const grants = async (role: string) => (await db.query<{ code: string }>(
        `select p.code from public.role_permissions rp join public.roles r on r.id = rp.role_id join public.permissions p on p.id = rp.permission_id
          where r.merchant_id = $1 and r.code = $2 and (p.code like 'own_delivery.%' or p.code = 'rider.app') order by 1`, [MERCHANT_1, role])).rows.map((r) => r.code)
      expect(await grants('ADMIN')).toEqual(['own_delivery.cash', 'own_delivery.dispatch', 'own_delivery.manage', 'own_delivery.view', 'rider.app'])
      expect(await grants('MANAGER')).toEqual(['own_delivery.cash', 'own_delivery.dispatch', 'own_delivery.view'])
      expect(await grants('ORDER_MANAGER')).toEqual(['own_delivery.dispatch', 'own_delivery.view'])
      expect(await grants('FINANCE_MANAGER')).toEqual(['own_delivery.cash', 'own_delivery.view'])
      const role = await one<{ name: string; rank: number; is_system: boolean; n: number }>(db,
        `select r.name, r.rank, r.is_system, (select count(*)::int from public.role_permissions rp where rp.role_id = r.id) as n
           from public.roles r where r.merchant_id = $1 and r.code = 'DELIVERY_MAN'`, [MERCHANT_1])
      expect(role).toEqual({ name: 'Delivery man', rank: 20, is_system: true, n: 1 })
      expect(await grants('DELIVERY_MAN')).toEqual(['rider.app'])

      // A new store gets the role and the grants too.
      const other = await createMerchant(db)
      await asSystem(db, other)
      expect(await value(db, `select count(*)::int from public.roles where merchant_id = $1 and code = 'DELIVERY_MAN'`, [other])).toBe(1)
      expect(await value(db, `select count(*)::int from public.role_permissions rp join public.roles r on r.id = rp.role_id
        join public.permissions p on p.id = rp.permission_id where r.merchant_id = $1 and r.code = 'MANAGER' and p.code like 'own_delivery.%'`, [other])).toBe(3)

      const st = await store(db)
      await asRider(db, st)
      expect(await value(db, `select public._can_see_costs()`)).toBe(false)
      await expectError(db, `select public.own_parcels_list('{}'::jsonb)`, [], /PERMISSION|permission/)
      await expectError(db, `select public.rider_balances()`, [], /PERMISSION|permission/)
      await expectError(db, `select public.own_delivery_save_settings('{"max_attempts": 5}'::jsonb)`, [], /PERMISSION|permission/)

      const om = await createStaff(db, 'ORDER_MANAGER')
      await asUser(db, om)
      await expectError(db, `select public.rider_cash_adjust($1, 100, 'test')`, [st.rider], /PERMISSION|permission/)
      await expectError(db, `select public.own_delivery_set_enabled(false)`, [], /PERMISSION|permission/)
      await expectError(db, `select public.rider_my_day()`, [], /PERMISSION|permission/)
      expect(await value<{ total: number }>(db, `select public.own_parcels_list('{}'::jsonb)`)).toMatchObject({ total: 0 })
    }))

  it('the rider sees only their own parcels: name, phone, address, items and the amount to collect, never prices', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      const b = await booked(db, st)
      await out(db, st, a.ship)
      // Another rider of the same store.
      await asUser(db, st.owner)
      const otherUser = await createStaff(db, 'DELIVERY_MAN')
      await asUser(db, st.owner)
      const other = await value<{ id: string }>(db, `select public.rider_save($1::jsonb)`, [JSON.stringify({ name: 'Sumon', profile_id: otherUser })])
      const codeB = await codeOf(db, b.ship)
      await asUser(db, st.owner)
      await db.query(`select public.dispatch_scan($1, $2, 'OUT')`, [codeB, other.id])

      await asRider(db, st)
      const day = await value<{ parcels: Array<Record<string, unknown>>; cash_with_you: number; earnings_today: unknown }>(db, `select public.rider_my_day()`)
      expect(day.parcels).toHaveLength(1)
      const p = day.parcels[0]
      expect(Object.keys(p).sort()).toEqual(['address', 'approval', 'area', 'attempt_count', 'calls', 'collect', 'customer_name', 'district',
        'items', 'max_attempts', 'next_attempt_on', 'note', 'order_number', 'phone', 'shipment_id', 'status', 'tracking_code'])
      expect(Object.keys((p.items as Array<Record<string, unknown>>)[0]).sort()).toEqual(['name', 'order_item_id', 'quantity', 'variant'])
      expect(num(p.collect)).toBe(num(a.order.cod_amount))
      expect(day.earnings_today).toBeNull()
      await expectError(db, `select public.rider_parcel($1)`, [b.ship], /NOT_FOUND/)
      await expectError(db, `select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [b.ship], /NOT_FOUND/)

      // A login with rider.app but no rider record is refused.
      const loose = await createStaff(db, 'DELIVERY_MAN')
      await asUser(db, loose)
      await expectError(db, `select public.rider_my_day()`, [], /not set up as a rider/)
    }))
})

describe('the switch and the feature', () => {
  it('off for everyone until the platform switches it on and enrols the store; off per store blocks new bookings only', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await expectError(db, `select public.own_delivery_set_enabled(true, 'Deluxe Delivery')`, [], /FEATURE_OFF/)

      const st = await store(db)
      await asSystem(db)
      const courier = await one<{ name: string; provider: string; is_active: boolean; tracking_url_template: string }>(db,
        `select name, provider, is_active, tracking_url_template from public.couriers where id = $1`, [st.courier])
      expect(courier).toEqual({ name: 'Deluxe Delivery', provider: 'own', is_active: true, tracking_url_template: 'https://fullfilio.com/t/{tracking}' })
      expect(await value(db, `select count(*)::int from public.rider_fee_rules`)).toBe(6)

      // Renaming renames the courier.
      await asUser(db, st.owner)
      await db.query(`select public.own_delivery_save_settings('{"brand_name": "Swift Riders", "tracking_prefix": "sw"}'::jsonb)`)
      await asSystem(db)
      expect(await value(db, `select name from public.couriers where id = $1`, [st.courier])).toBe('Swift Riders')

      const a = await booked(db, st)
      expect(await out(db, st, a.ship)).toMatch(/^SW/)

      // Off: no new booking, but the parcel already out is finished and settled.
      await asUser(db, st.owner)
      const off = await value<{ enabled: boolean; active: boolean }>(db, `select public.own_delivery_set_enabled(false)`)
      expect(off).toMatchObject({ enabled: false, active: false })
      await asSystem(db)
      expect(await value(db, `select is_active from public.couriers where id = $1`, [st.courier])).toBe(false)
      const p = await createProduct(db, { price: 500, stock: 3 })
      const o = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }] })
      await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
      await asSystem(db)
      await expectError(db, `select public.assign_courier($1, $2, null, 70, null, null)`, [o.id, st.courier], /FEATURE_OFF|inactive/)
      await asUser(db, st.owner)
      await expectError(db, `select public.dispatch_scan('X', $1, 'OUT')`, [st.rider], /FEATURE_OFF/)

      await asRider(db, st)
      const done = await value<{ result: string; status: string }>(db, `select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship])
      expect(done).toMatchObject({ result: 'DONE', status: 'DELIVERED' })
      await asUser(db, st.owner)
      const h = await value<{ difference: number }>(db, `select public.receive_handover($1, $2)`, [st.rider, await cash(db, st.rider)])
      expect(num(h.difference)).toBe(0)
    }))

  it('two stores: one with Own Delivery on, one not enrolled; neither sees the other', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      const code = await out(db, st, a.ship)

      const other = await createMerchant(db)
      const owner2 = await createStaff(db, 'OWNER', undefined, other)
      await asUser(db, owner2, 'o2@example.com', other)
      await expectError(db, `select public.own_delivery_set_enabled(true, 'Other Riders')`, [], /FEATURE_OFF/)
      await expectError(db, `select public.own_parcels_list('{}'::jsonb)`, [], /FEATURE_OFF/)

      // Enrolled too: still only its own rows.
      const st2 = await store(db, other)
      await asUser(db, st2.owner, 'o2@example.com', other)
      expect(await value<{ total: number }>(db, `select public.own_parcels_list('{}'::jsonb)`)).toMatchObject({ total: 0 })
      expect(await value<unknown[]>(db, `select public.riders_list()`)).toHaveLength(1)
      const scan = await value<{ result: string }>(db, `select public.dispatch_scan($1, $2, 'OUT')`, [code, st2.rider])
      expect(scan.result).toBe('NOT_FOUND')
      await expectError(db, `select public.own_parcel_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship], /NOT_FOUND/)
      await expectError(db, `select public.dispatch_assign(array[$1::uuid], $2)`, [a.ship, st.rider], /NOT_FOUND/)

      // The rider of store 2 cannot reach store 1's parcel.
      await asUser(db, st2.riderUser, 'r2@example.com', other)
      await expectError(db, `select public.rider_parcel($1)`, [code], /NOT_FOUND/)

      // The public page: on the platform address any code; on another store's domain, nothing.
      await asAnon(db, null)
      expect(await value(db, `select public.track_parcel($1) ->> 'code'`, [code])).toBe(code)
      await asAnon(db, other)
      expect(await value(db, `select public.track_parcel($1)`, [code])).toBeNull()
    }))
})

describe('booking, the status machine and outcomes', () => {
  it('booking issues a code, BOOKED and the cost; illegal moves are refused; delivered settles the order', () =>
    inTx(async (db) => {
      const st = await store(db, MERCHANT_1, { extra_cost_per_parcel: 15 })
      const a = await booked(db, st)
      await asSystem(db)
      const s = await one<{ status: string; tracking_number: string; shipping_cost: string }>(db,
        `select status::text, tracking_number, shipping_cost from public.shipments where id = $1`, [a.ship])
      expect(s.status).toBe('BOOKED')
      expect(s.tracking_number).toMatch(CODE)
      expect(s.tracking_number.startsWith('DE')).toBe(true)
      expect(num(s.shipping_cost)).toBe(55)
      expect(await value(db, `select tracking_code from public.own_parcels where shipment_id = $1`, [a.ship])).toBe(s.tracking_number)

      await expectError(db, `select public.apply_shipment_status($1, 'DELIVERED')`, [a.ship], /INVALID_TRANSITION/)
      await asRider(db, st)
      await expectError(db, `select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship], /NOT_FOUND|not out for delivery/)

      const code = await out(db, st, a.ship)
      await asSystem(db)
      expect(await shipStatus(db, a.ship)).toBe('OUT_FOR_DELIVERY')
      expect(await orderStatus(db, a.order.id)).toBe('SHIPPED')
      await asUser(db, st.owner)
      expect((await value<{ result: string }>(db, `select public.dispatch_scan($1, $2, 'OUT')`, [code, st.rider])).result).toBe('ALREADY')

      await asRider(db, st)
      const key = { outcome: 'DELIVERED', event_key: 'tap-1' }
      const r = await value<{ result: string }>(db, `select public.rider_record_outcome($1, $2::jsonb)`, [a.ship, JSON.stringify(key)])
      expect(r.result).toBe('DONE')
      const again = await value<{ result: string }>(db, `select public.rider_record_outcome($1, $2::jsonb)`, [a.ship, JSON.stringify(key)])
      expect(again.result).toBe('DUPLICATE')
      await asSystem(db)
      expect(await shipStatus(db, a.ship)).toBe('DELIVERED')
      expect(await orderStatus(db, a.order.id)).toBe('DELIVERED')
      expect(await value(db, `select count(*)::int from public.delivery_attempts where shipment_id = $1`, [a.ship])).toBe(1)
      expect(num(await value(db, `select collected_amount from public.shipments where id = $1`, [a.ship]))).toBe(num(a.order.cod_amount))

      // Delivered is final for the rider and the office; a manager corrects it with a reason.
      await expectError(db, `select public.apply_shipment_status($1, 'RETURNING')`, [a.ship], /INVALID_TRANSITION/)
      await asUser(db, st.owner)
      await expectError(db, `select public.own_parcel_correct($1, 'RETURNING', '')`, [a.ship], /say why/)
      const om = await createStaff(db, 'ORDER_MANAGER')
      await asUser(db, om)
      await expectError(db, `select public.own_parcel_correct($1, 'RETURNING', 'Wrong parcel scanned')`, [a.ship], /PERMISSION|permission/)
      await asUser(db, st.owner)
      await db.query(`select public.own_parcel_correct($1, 'RETURNING', 'Wrong parcel scanned')`, [a.ship])
      await asSystem(db)
      expect(await shipStatus(db, a.ship)).toBe('RETURNING')

      // Permanent records refuse changes.
      await expectError(db, `update public.delivery_attempts set note = 'x' where shipment_id = $1`, [a.ship], /permanent|immutable|cannot/i)
      await expectError(db, `delete from public.rider_cash_ledger where rider_id = $1`, [st.rider], /permanent|immutable|cannot/i)
    }))

  it('after the last attempt a failure turns into a return; a reason is required', () =>
    inTx(async (db) => {
      const st = await store(db, MERCHANT_1, { max_attempts: 2 })
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asRider(db, st)
      await expectError(db, `select public.rider_record_outcome($1, '{"outcome": "FAILED"}'::jsonb)`, [a.ship], /choose a reason/)
      await expectError(db, `select public.rider_record_outcome($1, '{"outcome": "FAILED", "reason": "OTHER"}'::jsonb)`, [a.ship], /write what happened/)
      const first = await value<{ status: string }>(db, `select public.rider_record_outcome($1, '{"outcome": "FAILED", "reason": "PHONE_OFF"}'::jsonb)`, [a.ship])
      expect(first.status).toBe('FAILED')
      await asSystem(db)
      expect(await orderStatus(db, a.order.id)).toBe('FAILED_DELIVERY')

      await out(db, st, a.ship)
      await asRider(db, st)
      const second = await value<{ status: string; outcome: { returning_after_max: boolean } }>(db,
        `select public.rider_record_outcome($1, '{"outcome": "FAILED", "reason": "NOT_REACHABLE"}'::jsonb)`, [a.ship])
      expect(second.status).toBe('RETURNING')
      expect(second.outcome.returning_after_max).toBe(true)
      await asSystem(db)
      expect(await value(db, `select count(*)::int from public.delivery_attempts where shipment_id = $1`, [a.ship])).toBe(2)
      expect(await value(db, `select return_type from public.own_parcels where shipment_id = $1`, [a.ship])).toBe('UNPAID')
    }))

  it('no message is queued for this courier while other couriers still send theirs', () =>
    inTx(async (db) => {
      // SMS switched on for the delivery messages, in the daytime (as in messaging-v2.test.ts).
      await asSystem(db)
      await db.query(`update public.platform_settings set value = value || '{"connected": true, "provider": "smsnetbd", "sender_id": "FULLFILIO"}' where key = 'sms'`)
      await setSetting(db, 'sms', { enabled: true })
      await setSetting(db, 'store', { timezone: storeZone(true) })
      await db.query(`insert into public.platform_settings (key, value) values ('billing_controls', '{}') on conflict (key) do nothing`)
      await db.query(`update public.platform_settings set value = jsonb_set(value, '{pricing}', coalesce(value -> 'pricing', '{}') || '{"SMS": {"unit_poisha": 30}}') where key = 'billing_controls'`)
      await db.query(`update public.notifications set is_enabled = (event::text in ('OUT_FOR_DELIVERY', 'DELIVERY_FAILED', 'RETURN_INITIATED', 'ORDER_SHIPPED', 'ORDER_DELIVERED')) where channel = 'SMS'`)
      const st = await store(db)
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asRider(db, st)
      await db.query(`select public.rider_record_outcome($1, '{"outcome": "FAILED", "reason": "PHONE_OFF"}'::jsonb)`, [a.ship])
      await out(db, st, a.ship)
      await asRider(db, st)
      await db.query(`select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship])
      await asSystem(db)
      expect(await value(db, `select count(*)::int from public.notification_logs where order_id = $1`, [a.order.id])).toBe(0)

      // Another courier on another order still queues its messages.
      const pathao = await value<string>(db, `insert into public.couriers(name, provider, api_enabled) values ('Pathao T', 'pathao', true) returning id`)
      const p = await createProduct(db, { price: 500, stock: 3 })
      const o = await createOrder(db, { items: [{ variantId: p.variantIds[0], quantity: 1 }], phone: '01711000333' })
      await advanceOrder(db, o.id, ['CONFIRMED', 'PROCESSING', 'READY_TO_SHIP'])
      await asSystem(db)
      const ship = await value<string>(db, `select id from public.assign_courier($1, $2, 'P-1', 70, null, 'P-1')`, [o.id, pathao])
      await db.query(`select public.apply_shipment_status($1, 'OUT_FOR_DELIVERY')`, [ship])
      await db.query(`select public.apply_shipment_status($1, 'FAILED')`, [ship])
      expect(await value(db, `select count(*)::int from public.notification_logs where order_id = $1`, [o.id])).toBeGreaterThan(0)
    }))
})

describe('approvals', () => {
  it('a partial delivery waits for the office; approve applies the server amount, reject keeps it out with the note', () =>
    inTx(async (db) => {
      const st = await store(db, MERCHANT_1, { dispatch_phone: '01711000999' })
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asSystem(db)
      const item = await one<{ id: string; line_total: string; quantity: number }>(db, `select id, line_total, quantity from public.order_items where order_id = $1`, [a.order.id])
      const back = num(item.line_total) / item.quantity

      // Reject first.
      await asRider(db, st)
      const req = { outcome: 'PARTIAL', items: [{ order_item_id: item.id, quantity: 1 }], event_key: 'p-1' }
      const r = await value<{ result: string; approval: { id: string; kind: string } }>(db, `select public.rider_record_outcome($1, $2::jsonb)`, [a.ship, JSON.stringify(req)])
      expect(r.result).toBe('PENDING_APPROVAL')
      expect(r.approval.kind).toBe('PARTIAL')
      expect(await value<{ dispatch_phone: string }>(db, `select public.rider_my_day()`)).toMatchObject({ dispatch_phone: '01711000999' })
      await expectError(db, `select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship], /waiting for the office/)

      await asUser(db, st.owner)
      const list = await value<{ pending: number; items: Array<{ requested: { returned_value: number; new_amount: number } }> }>(db,
        `select public.own_delivery_approvals_list()`)
      expect(list.pending).toBe(1)
      expect(num(list.items[0].requested.returned_value)).toBe(back)
      await db.query(`select public.own_delivery_approval_decide($1, false, 'Call the customer again')`, [r.approval.id])
      await asSystem(db)
      expect(await shipStatus(db, a.ship)).toBe('OUT_FOR_DELIVERY')
      await asRider(db, st)
      expect(await value(db, `select public.rider_parcel($1) -> 'approval' ->> 'note'`, [a.ship])).toBe('Call the customer again')

      // Then approve.
      const r2 = await value<{ approval: { id: string } }>(db, `select public.rider_record_outcome($1, $2::jsonb)`,
        [a.ship, JSON.stringify({ ...req, event_key: 'p-2' })])
      await asUser(db, st.owner)
      await db.query(`select public.own_delivery_approval_decide($1, true)`, [r2.approval.id])
      await expectError(db, `select public.own_delivery_approval_decide($1, true)`, [r2.approval.id], /already approved/)
      await asSystem(db)
      expect(await shipStatus(db, a.ship)).toBe('PARTIALLY_DELIVERED')
      expect(num(await value(db, `select collected_amount from public.own_parcels where shipment_id = $1`, [a.ship]))).toBe(num(a.order.cod_amount) - back)
      expect(num(await value(db, `select partial_return_amount from public.orders where id = $1`, [a.order.id]))).toBe(back)
    }))

  it('the rider cancels a request; with approvals off a partial delivery is recorded at once', () =>
    inTx(async (db) => {
      const st = await store(db, MERCHANT_1, { approvals_enabled: false })
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asSystem(db)
      const item = await value<string>(db, `select id from public.order_items where order_id = $1`, [a.order.id])

      // The rider can still ask on purpose (a different amount), and cancel it.
      await asRider(db, st)
      const ask = await value<{ approval: { id: string; kind: string } }>(db, `select public.rider_request_approval($1, '{"outcome": "DELIVERED", "amount": 1000}'::jsonb)`, [a.ship])
      expect(ask.approval.kind).toBe('AMOUNT_CHANGE')
      await db.query(`select public.rider_cancel_approval($1)`, [ask.approval.id])
      await expectError(db, `select public.rider_cancel_approval($1)`, [ask.approval.id], /no request waiting/)

      const r = await value<{ result: string; status: string }>(db, `select public.rider_record_outcome($1, $2::jsonb)`,
        [a.ship, JSON.stringify({ outcome: 'PARTIAL', items: [{ order_item_id: item, quantity: 1 }] })])
      expect(r).toMatchObject({ result: 'DONE', status: 'PARTIALLY_DELIVERED' })
    }))

  it('the office records an outcome for the rider without an approval; a paid refusal collects the zone charge', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      await out(db, st, a.ship)
      await asUser(db, st.owner)
      const r = await value<{ status: string; outcome: { collected: number } }>(db,
        `select public.own_parcel_record_outcome($1, '{"outcome": "RETURN", "reason": "CUSTOMER_REFUSED", "return_type": "PAID"}'::jsonb)`, [a.ship])
      expect(r.status).toBe('RETURNING')
      await asSystem(db)
      const zoneCharge = num(await value(db, `select z.charge from public.own_parcels p join public.delivery_zones z on z.id = p.zone_id where p.shipment_id = $1`, [a.ship]))
      expect(num(r.outcome.collected)).toBe(zoneCharge)
      expect(await value(db, `select count(*)::int from public.own_delivery_approvals where shipment_id = $1`, [a.ship])).toBe(0)
    }))
})

describe('cash', () => {
  it('collected, fee kept from the cash, handover with a difference, an adjustment by finance', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      const b = await booked(db, st)
      await out(db, st, a.ship)
      await out(db, st, b.ship)
      await asRider(db, st)
      await db.query(`select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship])
      await db.query(`select public.rider_record_outcome($1, '{"outcome": "RETURN", "reason": "CUSTOMER_REFUSED", "return_type": "UNPAID"}'::jsonb)`, [b.ship])
      const cod = num(a.order.cod_amount)
      // Delivered fee 40 kept from the cash; an unpaid return pays 0.
      expect(await cash(db, st.rider)).toBe(cod - 40)
      await asRider(db, st)
      expect(num(await value(db, `select public.rider_my_cash() ->> 'cash_with_you'`))).toBe(cod - 40)
      expect(await value(db, `select public.rider_my_cash() -> 'earnings_today'`)).toBeNull()

      const codeB = await codeOf(db, b.ship)
      await asUser(db, st.owner)
      const bal = await value<Array<{ balance: number; returns_with_rider: number }>>(db, `select public.rider_balances()`)
      expect(num(bal[0].balance)).toBe(cod - 40)
      expect(bal[0].returns_with_rider).toBe(1)
      const h = await value<{ expected_cash: number; difference: number; returns_received: number; balance_after: number }>(db,
        `select public.receive_handover($1, $2, array[$3])`, [st.rider, cod - 50, codeB])
      expect(num(h.expected_cash)).toBe(cod - 40)
      expect(num(h.difference)).toBe(-10)
      expect(h.returns_received).toBe(1)
      expect(await cash(db, st.rider)).toBe(10)

      const fin = await createStaff(db, 'MANAGER')
      await asUser(db, fin)
      await expectError(db, `select public.rider_cash_adjust($1, -10, 'Paid the rest in bKash')`, [st.rider], /PERMISSION|permission/)
      await asUser(db, st.owner)
      await expectError(db, `select public.rider_cash_adjust($1, -10, '')`, [st.rider], /say why/)
      await db.query(`select public.rider_cash_adjust($1, -10, 'Paid the rest in bKash')`, [st.rider])
      expect(await cash(db, st.rider)).toBe(0)

      // Earnings shown to the rider only when the store allows it.
      await asUser(db, st.owner)
      await db.query(`select public.own_delivery_save_settings('{"show_rider_earnings": true}'::jsonb)`)
      await asRider(db, st)
      expect(num(await value(db, `select public.rider_my_cash() ->> 'earnings_today'`))).toBe(40)

      await asUser(db, st.owner)
      const rep = await value<{ riders: Array<{ delivered: number; returned: number; collected: number; fees: number }> }>(db,
        `select public.own_delivery_report(current_date - 1, current_date + 1)`)
      expect(rep.riders[0]).toMatchObject({ delivered: 1, returned: 1 })
      expect(num(rep.riders[0].fees)).toBe(40)
      const ov = await value<{ delivered: number; rts: number }>(db, `select public.own_delivery_overview()`)
      expect(ov).toMatchObject({ rts: 1 })
    }))

  it('pay separately keeps no fee from the cash; a rider over the cash limit is not sent out', () =>
    inTx(async (db) => {
      const st = await store(db, MERCHANT_1, { fee_mode: 'PAY_SEPARATELY', rider_cash_limit: 100 })
      const a = await booked(db, st)
      const b = await booked(db, st)
      await out(db, st, a.ship)
      await asRider(db, st)
      await db.query(`select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship])
      expect(await cash(db, st.rider)).toBe(num(a.order.cod_amount))
      const codeB = await codeOf(db, b.ship)
      await asUser(db, st.owner)
      const r = await value<{ result: string; message: string }>(db, `select public.dispatch_scan($1, $2, 'OUT')`, [codeB, st.rider])
      expect(r.result).toBe('ERROR')
      expect(r.message).toMatch(/over the limit/)
    }))
})

describe('the public tracking page', () => {
  it('shows the brand, stages, amount to pay and the rider while out, never the address or the store unless allowed', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      const code = await out(db, st, a.ship)
      await asAnon(db, MERCHANT_1)
      const t = await value<Record<string, unknown>>(db, `select public.track_parcel($1)`, [code.toLowerCase()])
      expect(Object.keys(t).sort()).toEqual(['amount_to_pay', 'brand_logo', 'brand_name', 'code', 'expected', 'order_stage', 'rider', 'status', 'steps', 'store_name'])
      expect(t).toMatchObject({ brand_name: 'Deluxe Delivery', status: 'OUT_FOR_DELIVERY', store_name: null, rider: { name: 'Rakib', phone: '01711000222' } })
      expect(num(t.amount_to_pay)).toBe(num(a.order.cod_amount))
      expect(JSON.stringify(t)).not.toMatch(/Dhanmondi|House 1/)
      expect(await value(db, `select public.track_parcel('NOPE')`)).toBeNull()
      expect(await value(db, `select public.track_parcel('DEAAAAAAAA')`)).toBeNull()

      await asUser(db, st.owner)
      await db.query(`select public.own_delivery_save_settings('{"show_store_name_on_tracking": true, "show_rider_on_tracking": false}'::jsonb)`)
      await asAnon(db, MERCHANT_1)
      const t2 = await value<Record<string, unknown>>(db, `select public.track_parcel($1)`, [code])
      expect(t2.store_name).toBeTruthy()
      expect(t2.rider).toBeNull()
    }))
})

describe('lists and the timeline', () => {
  it('filters by stage, rider and search; the timeline joins events, attempts and cash', () =>
    inTx(async (db) => {
      const st = await store(db)
      const a = await booked(db, st)
      const b = await booked(db, st)
      const code = await out(db, st, a.ship)
      await asUser(db, st.owner)
      expect(await value<{ total: number }>(db, `select public.own_parcels_list('{"stage": "OUT_FOR_DELIVERY"}'::jsonb)`)).toMatchObject({ total: 1 })
      expect(await value<{ total: number }>(db, `select public.own_parcels_list('{"stage": "BOOKED"}'::jsonb)`)).toMatchObject({ total: 1 })
      expect(await value<{ total: number }>(db, `select public.own_parcels_list('{"rider_id": "none"}'::jsonb)`)).toMatchObject({ total: 1 })
      expect(await value<{ total: number }>(db, `select public.own_parcels_list($1::jsonb)`, [JSON.stringify({ q: code })])).toMatchObject({ total: 1 })
      const as = await value<{ assigned: number }>(db, `select public.dispatch_assign(array[$1::uuid, $2::uuid], $3)`, [a.ship, b.ship, st.rider])
      expect(as.assigned).toBe(1)

      await asRider(db, st)
      await db.query(`select public.rider_log_call($1, 'NO_ANSWER')`, [a.ship])
      await db.query(`select public.rider_record_outcome($1, '{"outcome": "DELIVERED"}'::jsonb)`, [a.ship])
      await asUser(db, st.owner)
      const tl = await value<{ steps: Array<{ kind: string }> }>(db, `select public.own_parcel_timeline($1)`, [a.ship])
      const kinds = new Set(tl.steps.map((s) => s.kind))
      for (const k of ['PARCEL', 'ATTEMPT', 'CALL', 'CASH']) expect(kinds.has(k), k).toBe(true)

      // Reschedule: an out parcel goes on hold until the day.
      const codeB = await codeOf(db, b.ship)
      await asUser(db, st.owner)
      await db.query(`select public.dispatch_scan($1, $2, 'OUT')`, [codeB, st.rider])
      await db.query(`select public.own_parcel_reschedule($1, current_date + 2)`, [b.ship])
      await asSystem(db)
      expect(await shipStatus(db, b.ship)).toBe('ON_HOLD')
    }))
})
