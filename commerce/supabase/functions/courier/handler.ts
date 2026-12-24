// Staff courier operations through the CourierService abstraction:
//   connect, save_options, courier_stores, disconnect, test_connection, set_webhook_secret, create_shipment,
//   create_shipments, cancel_shipment, sync_status, sync_all, tracking, delivery_cost,
//   force_check (a logged status check in batches, for the progress dialog),
//   wallet_sync (COD wallet: Steadfast's balance and payments; also scheduled as wallet_cron),
//   exchange_on_courier (Pathao's own exchange, made on the original order's delivered consignment)
// Credentials entered in "Connect courier" are tested against the courier,
// then stored in Vault by the service role; they never come back to a browser.
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import {
  buildCourierProvider, COURIER_FIELDS, COURIER_TRACKING, type CourierCredentials, courierProviderFor, type CourierRow,
  COURIER_OPTIONAL_FIELDS, type CourierOptions, courierOptions, credentialHint, invalidCredentialFields, itemDescription,
  missingCredentialFields,
} from '../_shared/courier/registry.ts'
import { withBookingClaim } from '../_shared/courier/booking.ts'
import { PathaoProvider, type PathaoStore, RedxProvider, SteadfastProvider } from '../_shared/courier/providers.ts'
import type { PayoutParcel } from '../_shared/courier/payouts.ts'
import { CourierNotSupportedError, type TrackingInfo, type TrackingStep } from '../_shared/courier/types.ts'
import { isCronRequest } from '../_shared/cron.ts'
import { handle, HttpError, json, readJson } from '../_shared/http.ts'
import { parse } from '../_shared/schemas.ts'
import { adminClient, forEachMerchant, merchantOf, requireStaff, rpc } from '../_shared/supabase.ts'

const credential = z.union([z.string().trim().max(500), z.boolean(), z.number()])
const options = z.object({
  account_phone: z.string().trim().max(20).regex(/^[0-9+\- ]*$/, 'Use digits for the phone number').optional(),
  store_id: z.string().trim().regex(/^\d{0,12}$/, 'Store ID is a number').optional(),
  item_type: z.union([z.literal(1), z.literal(2)]).optional(),
  allow_without_zone: z.boolean().optional(),
  send_weight: z.boolean().optional(),
  default_note: z.string().trim().max(200).optional(),
  send_product_names: z.boolean().optional(),
}).strict()

const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('connect'),
    courier_id: z.uuid().optional(),
    provider: z.enum(['steadfast', 'pathao', 'redx']),
    name: z.string().trim().min(2).max(60).optional(),
    credentials: z.record(z.string().regex(/^[a-z_]+$/), credential),
    options: options.optional(),
    is_active: z.boolean().optional(),
  }),
  z.object({ action: z.literal('save_options'), courier_id: z.uuid(), options, is_active: z.boolean().optional() }),
  // Pathao / RedX pickup stores, from the saved login (courier_id) or from keys being entered.
  z.object({
    action: z.literal('courier_stores'), courier_id: z.uuid().optional(), provider: z.enum(['pathao', 'redx']).default('pathao'),
    credentials: z.record(z.string().regex(/^[a-z_]+$/), credential).optional(),
  }),
  z.object({ action: z.literal('disconnect'), courier_id: z.uuid() }),
  z.object({
    action: z.literal('create_shipment'), order_id: z.uuid(), courier_id: z.uuid(), note: z.string().max(300).optional(),
    store_id: z.string().regex(/^\d{1,12}$/).optional(),
  }),
  z.object({ action: z.literal('create_shipments'), order_ids: z.array(z.uuid()).min(1).max(50), courier_id: z.uuid(), store_id: z.string().regex(/^\d{1,12}$/).optional() }),
  z.object({ action: z.literal('cancel_shipment'), shipment_id: z.uuid() }),
  z.object({ action: z.literal('sync_status'), shipment_id: z.uuid() }),
  z.object({ action: z.literal('sync_all'), courier_id: z.uuid().optional() }),
  z.object({
    action: z.literal('force_check'), courier_id: z.uuid().optional(), scope: z.enum(['all', 'shipped']).default('all'),
    run_id: z.uuid().optional(), after: z.uuid().optional(), batch: z.number().int().min(1).max(25).default(10),
  }),
  // The parcel's journey: by shipment, or by order (its active parcel), as the order lists know only the order.
  z.object({ action: z.literal('tracking'), shipment_id: z.uuid().optional(), order_id: z.uuid().optional() }),
  z.object({
    action: z.literal('delivery_cost'),
    courier_id: z.uuid(),
    district: z.string().min(2).max(60),
    area: z.string().max(80).optional(),
    weight_grams: z.number().int().positive().optional(),
    cod_amount: z.number().nonnegative().optional(),
  }),
  z.object({ action: z.literal('test_connection'), courier_id: z.uuid() }),
  // This store's own price for each of its delivery zones, from the courier's price list (Pathao), to fill its charges.
  z.object({ action: z.literal('courier_rates'), courier_id: z.uuid(), base_kg: z.number().positive().max(9).optional() }),
  z.object({ action: z.literal('set_webhook_secret'), courier_id: z.uuid(), secret: z.string().trim().min(16).max(200) }),
  z.object({ action: z.literal('wallet_sync') }),
  z.object({ action: z.literal('exchange_on_courier'), order_id: z.uuid() }),
  z.object({ action: z.literal('wallet_cron') }),
])

const COURIER_COLUMNS = 'id, name, provider, api_enabled, tracking_url_template, config'
const SYNCABLE = ['BOOKED', 'PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD', 'RETURNING']
const BOOKABLE = ['CONFIRMED', 'PROCESSING', 'PACKING', 'READY_TO_SHIP']
const PERMISSION: Record<string, string> = {
  connect: 'couriers.manage', disconnect: 'couriers.manage', test_connection: 'couriers.manage', set_webhook_secret: 'couriers.manage',
  save_options: 'couriers.manage', courier_stores: 'couriers.manage', courier_rates: 'couriers.manage',
  // Anyone who can see the order can follow its parcel (the journey shows no costs).
  tracking: 'orders.view',
  // The COD wallet is money: Finance.
  wallet_sync: 'finance.view',
}

/** Merges booking options (and the store list) into couriers.config; keys never go there. */
async function saveOptions(client: SupabaseClient, courierId: string, patch: CourierOptions & { stores?: PathaoStore[]; stores_synced_at?: string }, isActive?: boolean) {
  const { data, error } = await client.from('couriers').select('config').eq('id', courierId).maybeSingle()
  if (error || !data) throw new HttpError(404, 'Courier not found', 'NOT_FOUND')
  const config = { ...((data.config as Record<string, unknown> | null) ?? {}) }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    if (v === '') delete config[k]
    else config[k] = v
  }
  const update: Record<string, unknown> = { config }
  if (isActive !== undefined) update.is_active = isActive
  const { error: saveError } = await client.from('couriers').update(update).eq('id', courierId)
  if (saveError) throw new HttpError(500, 'Could not save the courier settings', 'INTERNAL')
  return config
}

function storesFrom(provider: unknown): PathaoProvider | RedxProvider {
  if (!(provider instanceof PathaoProvider) && !(provider instanceof RedxProvider)) throw new HttpError(422, 'Pickup stores are a Pathao and RedX feature', 'NOT_SUPPORTED')
  return provider
}

async function loadCourier(client: SupabaseClient, id: string): Promise<CourierRow> {
  const { data } = await client.from('couriers').select(COURIER_COLUMNS).eq('id', id).maybeSingle()
  if (!data) throw new HttpError(404, 'Courier not found', 'NOT_FOUND')
  return data as CourierRow
}

async function loadShipment(client: SupabaseClient, id: string) {
  const { data, error } = await client
    .from('shipments')
    .select(`id, order_id, tracking_number, consignment_id, status, couriers(${COURIER_COLUMNS}), orders(order_number)`)
    .eq('id', id)
    .maybeSingle()
  if (error || !data) throw new HttpError(404, 'Shipment not found', 'NOT_FOUND')
  return {
    ...data,
    courier: data.couriers as unknown as CourierRow,
    orderNumber: (data.orders as unknown as { order_number: string }).order_number,
  }
}

/** The order's current parcel (the active one, else the latest). */
async function activeShipmentId(client: SupabaseClient, orderId: string): Promise<string | null> {
  const { data, error } = await client.from('shipments').select('id, is_active').eq('order_id', orderId)
    .order('is_active', { ascending: false }).order('created_at', { ascending: false }).limit(1)
  if (error) throw new Error(error.message)
  return data?.[0]?.id ?? null
}

/**
 * Every step of a parcel's journey, newest first: from the courier's own tracking when it has one
 * (live), else the courier updates Fullfilio stored (webhooks, status checks, staff changes).
 */
async function journeyOf(client: SupabaseClient, admin: SupabaseClient, shipment: Awaited<ReturnType<typeof loadShipment>>) {
  let live: TrackingInfo | null = null
  let problem: string | null = null
  try {
    live = await (await courierProviderFor(admin, shipment.courier)).getTracking({
      consignmentId: shipment.consignment_id,
      trackingNumber: shipment.tracking_number,
      orderNumber: shipment.orderNumber,
    })
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error)
  }
  const fromCourier = live?.journey?.length ? live.journey : null
  let steps: TrackingStep[] = fromCourier ?? []
  if (!fromCourier) {
    const { data, error } = await client.from('shipment_events').select('status, description, location, occurred_at')
      .eq('shipment_id', shipment.id).order('occurred_at', { ascending: false }).limit(100)
    if (error) throw new Error(error.message)
    steps = (data ?? []).map((e) => ({
      at: e.occurred_at as string,
      text: (e.description as string | null)?.trim() || STATUS_TEXT[e.status as string] || String(e.status),
      note: (e.location as string | null) ?? null,
      stage: STATUS_TEXT[e.status as string] ?? null,
    }))
  }
  const code = shipment.tracking_number ?? shipment.consignment_id
  const template = shipment.courier.tracking_url_template
  return {
    courier: shipment.courier.name,
    provider: shipment.courier.provider,
    tracking_number: code,
    status: shipment.status,
    // The courier's own page, also when its tracking did not answer.
    url: live?.url ?? (template && code ? template.replace('{tracking}', encodeURIComponent(code)) : null),
    live: !!fromCourier,
    stage: (fromCourier ? live?.stage : null) ?? steps[0]?.stage ?? null,
    steps,
    // Said only when nothing came from the courier, so staff know why the journey is short.
    problem: fromCourier ? null : problem,
  }
}

/** Fullfilio's own parcel statuses, for steps that have no courier wording. */
const STATUS_TEXT: Record<string, string> = {
  PENDING: 'Waiting to be booked', BOOKED: 'Booked with the courier', PICKED_UP: 'Picked up', IN_TRANSIT: 'In transit',
  OUT_FOR_DELIVERY: 'Out for delivery', DELIVERED: 'Delivered', PARTIALLY_DELIVERED: 'Partly delivered', FAILED: 'Delivery failed',
  RETURNING: 'Returning', RETURNED: 'Returned', CANCELLED: 'Cancelled', ON_HOLD: 'On hold',
}

async function syncOne(client: SupabaseClient, admin: SupabaseClient, shipmentId: string) {
  const shipment = await loadShipment(client, shipmentId)
  const provider = await courierProviderFor(admin, shipment.courier)
  const result = await provider.getShipmentStatus({
    consignmentId: shipment.consignment_id,
    trackingNumber: shipment.tracking_number,
    orderNumber: shipment.orderNumber,
  })
  if (result.status && result.status !== shipment.status) {
    await rpc(client, 'apply_shipment_status', {
      p_shipment_id: shipment.id,
      p_status: result.status,
      p_description: `Courier status: ${result.providerStatus}`,
      p_location: null,
      p_occurred_at: null,
      p_source: 'API',
      p_raw: result.raw,
      p_event_key: `${provider.code}:${shipment.consignment_id ?? shipment.tracking_number}:${result.providerStatus}`,
    })
  }
  return { shipment_id: shipment.id, provider_status: result.providerStatus, status: result.status ?? shipment.status }
}

/** Books one order with the courier's API and records the shipment. */
async function bookOrder(client: SupabaseClient, admin: SupabaseClient, orderId: string, courier: CourierRow, note?: string | null, storeId?: string | null) {
  const { data: order, error } = await client
    .from('orders')
    .select('id, order_number, status, customer_name, customer_phone, shipping_address, shipping_area, shipping_district, cod_amount, order_items(quantity, product_name, product_variants(weight_grams)), shipments(id, courier_id, tracking_number, is_active)')
    .eq('id', orderId)
    .maybeSingle()
  if (error || !order) throw new HttpError(404, 'Order not found', 'NOT_FOUND')
  if (!BOOKABLE.includes(order.status)) {
    throw new HttpError(409, `${order.order_number} is ${order.status.toLowerCase().replace(/_/g, ' ')} and cannot be booked`, 'INVALID_STATE')
  }
  const active = (order.shipments as Array<{ courier_id: string; tracking_number: string | null; is_active: boolean }>)
    .find((s) => s.is_active)
  if (active?.tracking_number) {
    throw new HttpError(409, `${order.order_number} is already booked (${active.tracking_number})`, 'ALREADY_BOOKED')
  }
  const provider = await courierProviderFor(admin, courier)
  // An order without a district books all the same (5 Dec 2026): Steadfast reads the address, and Pathao and RedX
  // work the district out from it (shipmentPlace in providers.ts). Nobody is asked to choose one first.
  const opts = courierOptions(courier.config)
  const items = order.order_items as unknown as Array<{ quantity: number; product_name: string | null; product_variants: { weight_grams: number | null } | null }>
  // Weight only when every item has one; otherwise the courier's minimum is used.
  const weightGrams = items.every((i) => i.product_variants?.weight_grams)
    ? items.reduce((s, i) => s + i.quantity * Number(i.product_variants!.weight_grams), 0) : null
  const parcelNote = note?.trim() || opts.default_note || null
  const created = await withBookingClaim(client, order.id, courier.id, () => provider.createShipment({
    orderNumber: order.order_number,
    recipientName: order.customer_name,
    recipientPhone: order.customer_phone,
    recipientAddress: order.shipping_address,
    district: order.shipping_district ?? '',
    area: order.shipping_area,
    codAmount: Number(order.cod_amount),
    itemCount: items.reduce((s, i) => s + i.quantity, 0),
    weightGrams,
    note: parcelNote,
    itemDescription: opts.send_product_names ? itemDescription(items) : null,
    storeId: storeId ?? null,
  }))
  return rpc(client, 'assign_courier', {
    p_order_id: order.id,
    p_courier_id: courier.id,
    p_tracking_number: created.trackingNumber,
    p_shipping_cost: created.cost ?? null,
    p_note: parcelNote,
    p_consignment_id: created.consignmentId,
    p_provider_payload: created.raw as Record<string, unknown>,
  })
}

/**
 * Pathao's own exchange for an exchange order (1046-E1), as its merchant panel's "Exchange" button: made on
 * the original order's delivered Pathao parcel, with the amount the rider collects and the exchange note.
 * The exchange order's parcel remembers the consignment it was made on (exchange_of), so Pathao's messages
 * about the exchange reach it, and takes the exchange's own consignment id when Pathao gives one.
 */
async function exchangeOnCourier(client: SupabaseClient, admin: SupabaseClient, orderId: string) {
  const info = await rpc<{ exchange_for: { order_id: string; order_number: string; courier_note: string | null } | null }>(
    client, 'order_exchange_info', { p_order_id: orderId })
  const of = info?.exchange_for
  if (!of) throw new HttpError(422, 'This order is not an exchange', 'VALIDATION')
  const { data: order, error } = await client.from('orders')
    .select('id, order_number, status, cod_amount, shipments(courier_id, tracking_number, consignment_id, is_active, provider_payload)')
    .eq('id', orderId).maybeSingle()
  if (error || !order) throw new HttpError(404, 'Order not found', 'NOT_FOUND')
  if (!BOOKABLE.includes(order.status)) {
    throw new HttpError(409, `${order.order_number} is ${order.status.toLowerCase().replace(/_/g, ' ')} and cannot be booked`, 'INVALID_STATE')
  }
  const active = (order.shipments as Array<{ tracking_number: string | null; consignment_id: string | null; is_active: boolean; provider_payload: Record<string, unknown> | null }>)
    .find((s) => s.is_active)
  if (active?.tracking_number || active?.consignment_id || active?.provider_payload?.exchange_of) {
    throw new HttpError(409, `${order.order_number} is already booked`, 'ALREADY_BOOKED')
  }
  const { data: parcels, error: parcelError } = await client.from('shipments')
    .select('courier_id, consignment_id, tracking_number, status, is_active')
    .eq('order_id', of.order_id).order('is_active', { ascending: false }).order('created_at', { ascending: false })
  if (parcelError) throw new HttpError(500, 'Could not load the original parcel', 'INTERNAL')
  const original = (parcels ?? []).find((s) => ['DELIVERED', 'PARTIALLY_DELIVERED'].includes(s.status as string) && (s.consignment_id || s.tracking_number))
  if (!original) throw new HttpError(422, `Order ${of.order_number} has no delivered parcel to exchange`, 'VALIDATION')
  const courier = await loadCourier(client, original.courier_id as string)
  const provider = courier.provider === 'pathao' && courier.api_enabled ? await courierProviderFor(admin, courier) : null
  if (!(provider instanceof PathaoProvider)) {
    throw new HttpError(422, `Order ${of.order_number} was not delivered by a connected Pathao account: book the exchange as a new parcel`, 'NOT_SUPPORTED')
  }
  const consignment = String(original.consignment_id ?? original.tracking_number)
  const made = await withBookingClaim(client, order.id, courier.id, () => provider.createExchange({
    consignmentId: consignment, collectAmount: Number(order.cod_amount), note: of.courier_note,
  })).catch((e: unknown) => {
    // Pathao's own answer reaches the person (not "Something went wrong" from us), and is still logged as an error.
    if (!(e instanceof Error) || e instanceof HttpError || !e.message.startsWith('Pathao:')) throw e
    const refused = new HttpError(502, e.message, 'COURIER_REFUSED')
    refused.internal = e
    throw refused
  })
  return rpc(client, 'assign_courier', {
    p_order_id: order.id,
    p_courier_id: courier.id,
    p_tracking_number: made.consignmentId,
    p_shipping_cost: null,
    p_note: of.courier_note,
    p_consignment_id: made.consignmentId,
    p_provider_payload: { exchange_of: consignment, pathao_exchange: made.raw },
  })
}

/** Refreshes active API parcels from the courier (one merchant at a time). */
async function syncAll(client: SupabaseClient, admin: SupabaseClient, courierId?: string) {
  let query = client
    .from('shipments')
    .select('id, couriers!inner(api_enabled)')
    .eq('is_active', true)
    .eq('couriers.api_enabled', true)
    .in('status', SYNCABLE)
    .limit(50)
  // A service-role client reads every merchant's rows: keep to this one.
  const merchant = merchantOf(client)
  if (merchant) query = query.eq('merchant_id', merchant)
  if (courierId) query = query.eq('courier_id', courierId)
  const { data, error } = await query
  if (error) throw new HttpError(500, 'Could not load shipments', 'INTERNAL')
  const results = []
  for (const row of data ?? []) {
    try {
      results.push(await syncOne(client, admin, row.id))
    } catch (e) {
      results.push({ shipment_id: row.id, error: (e as Error).message })
    }
  }
  return { synced: results.length, results }
}

const SHIPPED = ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD', 'RETURNING']
type RunRow = { id: string; total: number; checked: number; changed: number; failed: number; finished_at: string | null }
type CheckOutcome = { shipment_id: string; order_number: string; courier: string; before: string; status?: string; provider_status?: string; error?: string }

/**
 * One batch of a logged status check: the next `batch` active parcels after `after`
 * (by id, so batches never repeat or skip one), each asked from its courier. A parcel
 * that fails is tried once more before it is reported.
 */
async function checkBatch(client: SupabaseClient, admin: SupabaseClient, run: RunRow, opts: { scope: 'all' | 'shipped'; courierId?: string; after?: string; batch: number }) {
  let query = client
    .from('shipments')
    .select('id, status, couriers!inner(name, api_enabled), orders(order_number)')
    .eq('is_active', true)
    .eq('couriers.api_enabled', true)
    .in('status', opts.scope === 'shipped' ? SHIPPED : SYNCABLE)
    .order('id')
    .limit(opts.batch)
  const merchant = merchantOf(client)
  if (merchant) query = query.eq('merchant_id', merchant)
  if (opts.courierId) query = query.eq('courier_id', opts.courierId)
  if (opts.after) query = query.gt('id', opts.after)
  const { data, error } = await query
  if (error) throw new HttpError(500, 'Could not load shipments', 'INTERNAL')
  const rows = (data ?? []) as unknown as Array<{ id: string; status: string; couriers: { name: string }; orders: { order_number: string } | null }>
  const results: CheckOutcome[] = []
  for (const row of rows) {
    const base = { shipment_id: row.id, order_number: row.orders?.order_number ?? '', courier: row.couriers.name, before: row.status }
    let outcome: CheckOutcome
    try {
      const r = await syncOne(client, admin, row.id)
      outcome = { ...base, status: r.status, provider_status: r.provider_status }
    } catch (first) {
      try {
        await new Promise((resolve) => setTimeout(resolve, 800))
        const r = await syncOne(client, admin, row.id)
        outcome = { ...base, status: r.status, provider_status: r.provider_status }
      } catch (e) {
        outcome = { ...base, error: ((e as Error).message || (first as Error).message || 'No answer').slice(0, 300) }
      }
    }
    results.push(outcome)
  }
  const done = rows.length < opts.batch
  const errors = results.filter((r) => r.error).map((r) => ({ order_number: r.order_number, courier: r.courier, error: r.error, at: new Date().toISOString() }))
  const updated = await rpc<RunRow>(client, 'courier_sync_run_progress', {
    p_run_id: run.id, p_checked: results.filter((r) => !r.error).length,
    p_changed: results.filter((r) => !r.error && r.status !== r.before).length, p_errors: errors, p_done: done,
  })
  return { run: updated, results, next: done ? null : rows[rows.length - 1]?.id ?? null, done }
}

/** The scheduled check for one store, when its setting says it is due: every active parcel, batch by batch. */
async function scheduledCheck(admin: SupabaseClient) {
  if (!(await rpc<boolean>(admin, 'courier_sync_due'))) return { skipped: true }
  let run = await rpc<RunRow>(admin, 'courier_sync_run_start', { p_trigger: 'SCHEDULED', p_scope: 'all', p_courier_id: null })
  const deadline = Date.now() + 100_000
  let after: string | undefined
  for (let i = 0; i < 30; i++) {
    const last = Date.now() > deadline || i === 29
    const r = await checkBatch(admin, admin, run, { scope: 'all', after, batch: 20 })
    run = r.run
    if (r.done) break
    after = r.next ?? undefined
    if (last) {
      run = await rpc<RunRow>(admin, 'courier_sync_run_progress', { p_run_id: run.id, p_checked: 0, p_changed: 0, p_errors: [], p_done: true })
      break
    }
  }
  return { run_id: run.id, checked: run.checked, changed: run.changed, failed: run.failed }
}

/**
 * COD wallet: each connected Steadfast account's balance and its payments. A payment not seen yet, or seen
 * while it was only ready, is read with its parcels and recorded (cod_wallet_record_payout checks it as a
 * courier invoice and, once paid, pays the orders).
 * Pathao (its merchant API has no payments call): its merchant panel's invoices, each with its parcels and
 * Pathao's own figures, and what it has not paid yet (pathaoWallet). Its "paid" webhook still records a payout
 * the moment it comes; the figures follow here.
 */
async function walletSync(admin: SupabaseClient) {
  const merchant = merchantOf(admin)
  let query = admin.from('couriers').select(COURIER_COLUMNS).in('provider', ['steadfast', 'pathao']).eq('api_enabled', true).eq('is_active', true)
  if (merchant) query = query.eq('merchant_id', merchant)
  const { data, error } = await query
  if (error) throw new HttpError(500, 'Could not load couriers', 'INTERNAL')
  const out: Array<{ courier: string; balance: number | null; recorded: number; read?: Record<string, number>; error?: string }> = []
  for (const courier of (data ?? []) as CourierRow[]) {
    let balance: number | null = null
    let recorded = 0
    let pending: unknown = null
    let read: Record<string, number> | undefined
    try {
      const provider = await courierProviderFor(admin, courier)
      const { data: known } = await admin.from('courier_payouts').select('external_id, status, amount, parcel_count, created_at').eq('courier_id', courier.id)
      if (provider instanceof PathaoProvider) {
        const r = await pathaoWallet(admin, courier, provider, known ?? []).catch((e) => {
          if (e instanceof CourierNotSupportedError) return null // a sandbox account: no merchant panel
          throw e
        })
        if (!r) continue
        ;({ balance, recorded, pending, read } = r)
      } else if (provider instanceof SteadfastProvider) {
        balance = await provider.getBalance()
        const seen = new Map((known ?? []).map((k) => [k.external_id as string, {
          status: k.status as string,
          // Parcels not read yet (the detail did not answer): tried again for two days.
          settled: Number(k.parcel_count) > 0 || Date.parse(k.created_at as string) < Date.now() - 2 * 86_400_000,
        }]))
        // Newest first: stop at the first page where everything was already recorded (or a page repeats).
        for (let page = 1; page <= 3; page++) {
          const payments = await provider.listPayments(page)
          if (!payments.length) break
          let fresh = false
          for (const p of payments) {
            const was = seen.get(p.external_id)
            if (was?.settled && (was.status === 'PAID' || p.status === 'READY')) continue
            fresh = true
            const detail = await provider.getPayment(p.external_id).catch(() => null)
            const payout = { ...p, ...(detail ?? {}), status: detail?.status === 'PAID' || p.status === 'PAID' ? 'PAID' : 'READY' }
            await rpc(admin, 'cod_wallet_record_payout', { p_courier_id: courier.id, p: payout })
            seen.set(p.external_id, { status: payout.status, settled: true })
            recorded++
          }
          if (!fresh) break
        }
      } else {
        continue
      }
      await rpc(admin, 'cod_wallet_balance_save', { p_courier_id: courier.id, p_balance: balance, p_error: null, p_pending: pending })
      out.push({ courier: courier.name, balance, recorded, ...(read ? { read } : {}) })
    } catch (e) {
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 300)
      await rpc(admin, 'cod_wallet_balance_save', { p_courier_id: courier.id, p_balance: balance, p_error: message }).catch(() => undefined)
      out.push({ courier: courier.name, balance, recorded, error: message })
    }
  }
  return { couriers: out }
}

/**
 * Pathao's invoices from its merchant panel, newest first. One not recorded with Pathao's figures yet (a payout
 * its "paid" webhook made, worked out from our records), or recorded while it was not paid, is read with its
 * parcels and recorded with Pathao's figures; the statement Fullfilio made from it takes them too. What Pathao
 * owes is its own count: the invoices not paid, parcels in review and finished parcels on no invoice yet.
 */
async function pathaoWallet(admin: SupabaseClient, courier: CourierRow, provider: PathaoProvider,
  known: Array<Record<string, unknown>>): Promise<{ balance: number | null; recorded: number; pending: unknown; read: Record<string, number> }> {
  const seen = new Map(known.map((k) => [k.external_id as string, { status: k.status as string, stated: k.amount !== null && k.amount !== undefined }]))
  const listed = new Set<string>()
  const unpaid: PayoutParcel[] = []
  let recorded = 0
  let listedTotal = 0
  let parcelsRead = 0
  // The last 60 days at most (Atheron: one invoice a day or so).
  for (let page = 1; page <= 3; page++) {
    const invoices = await provider.listInvoices(page)
    listedTotal += invoices.length
    if (!invoices.length) break
    let fresh = false
    for (const inv of invoices) {
      const was = seen.get(inv.external_id)
      if (listed.has(inv.external_id)) continue
      listed.add(inv.external_id)
      if (was?.stated && was.status === 'PAID' && inv.status === 'PAID') continue
      fresh = true
      const parcels = await provider.getInvoiceParcels(inv.external_id)
      parcelsRead += parcels.length
      if (!parcels.length) continue
      const amount = Math.round(parcels.reduce((s, p) => s + (p.payout ?? 0), 0) * 100) / 100
      await rpc(admin, 'cod_wallet_record_payout', { p_courier_id: courier.id, p: { ...inv, amount, parcels } })
      seen.set(inv.external_id, { status: inv.status, stated: true })
      if (inv.status !== 'PAID') unpaid.push(...parcels)
      recorded++
    }
    if (!fresh) break
  }
  // Invoices recorded earlier, still not paid and not on the pages read: their parcels are owed too.
  const open = known.filter((k) => k.status !== 'PAID' && !listed.has(k.external_id as string)).map((k) => k.external_id as string)
  for (const id of open.slice(0, 10)) unpaid.push(...await provider.getInvoiceParcels(id).catch(() => []))
  // No invoice could be listed at all: Pathao's count is not trusted (the wallet keeps its own estimate).
  if (!listedTotal && !known.length) return { balance: null, recorded, pending: null, read: { invoices: 0, parcels: 0 } }
  if (!listedTotal) throw new Error('Pathao: its invoice list came back empty although invoices were recorded before; its count is not used')
  const pending = await provider.pendingPayout(unpaid)
  return { balance: pending.amount, recorded, pending: pending.parcels, read: { invoices: listedTotal, parcels: parcelsRead, owed_parcels: pending.parcels.length } }
}

function notSupported(error: unknown): never {
  if (error instanceof CourierNotSupportedError) throw new HttpError(422, error.message, 'NOT_SUPPORTED')
  throw error
}

export default (
  handle(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED')
    const body = await readJson<{ action?: string }>(req)

    // pg_cron (or the Worker's scheduler) can trigger a periodic sync: the same check as every other scheduled call.
    const input = parse(schema, body)
    if (input.action === 'sync_all' && await isCronRequest(req, adminClient())) {
      // Scheduled: only stores that turned the automatic check on, and only when it is due.
      return json(req, await forEachMerchant('courier', (admin) => scheduledCheck(admin)))
    }
    if (input.action === 'wallet_cron') {
      if (!(await isCronRequest(req, adminClient()))) throw new HttpError(403, 'Scheduled calls only', 'FORBIDDEN')
      return json(req, await forEachMerchant('courier-wallet', (admin) => walletSync(admin)))
    }
    const staff = await requireStaff(req, PERMISSION[input.action] ?? 'shipments.manage', { read: input.action === 'tracking' })
    const client = staff.client
    const admin = staff.admin

    try {
      switch (input.action) {
        case 'connect': {
          const missing = missingCredentialFields(input.provider, input.credentials as CourierCredentials)
          if (missing.length) throw new HttpError(422, `Fill in: ${missing.join(', ').replace(/_/g, ' ').replace('panel ', 'account ')}`, 'VALIDATION')
          const invalid = invalidCredentialFields(input.provider, input.credentials as CourierCredentials)
          if (invalid.length) throw new HttpError(422, `Check the ${invalid.join(', ')}`, 'VALIDATION')
          // Only the known fields are kept (plus the sandbox switch); empty optional ones are left out.
          const creds: CourierCredentials = Object.fromEntries(
            [...COURIER_FIELDS[input.provider], ...(COURIER_OPTIONAL_FIELDS[input.provider] ?? []), 'sandbox']
              .filter((k) => k in input.credentials && input.credentials[k] !== '').map((k) => [k, input.credentials[k]]))
          const opts = (input.options ?? {}) as CourierOptions
          const built = buildCourierProvider(input.provider, creds, null, opts)
          const test = await built.testConnection()
          if (!test.ok) throw new HttpError(422, `Could not connect: ${test.message}`, 'CONNECTION_FAILED')
          const stores = built instanceof PathaoProvider || built instanceof RedxProvider ? await built.listStores().catch(() => undefined) : undefined

          let courierId = input.courier_id
          if (!courierId) {
            const { data, error } = await client.from('couriers').insert({
              name: input.name ?? input.provider[0].toUpperCase() + input.provider.slice(1),
              provider: input.provider,
              tracking_url_template: COURIER_TRACKING[input.provider],
            }).select('id').single()
            if (error || !data) throw new HttpError(500, 'Could not create the courier', 'INTERNAL')
            courierId = data.id
          } else {
            await loadCourier(client, courierId)
          }
          await rpc(admin, 'courier_credentials_store', {
            p_courier_id: courierId,
            p_provider: input.provider,
            p_credentials: creds,
            p_hint: credentialHint(input.provider, creds),
            p_actor: staff.user.id,
          })
          await saveOptions(client, courierId!, { ...opts, ...(stores ? { stores, stores_synced_at: new Date().toISOString() } : {}) }, input.is_active)
          return json(req, { courier_id: courierId, ok: true, message: test.message })
        }
        case 'save_options': {
          const courier = await loadCourier(client, input.courier_id)
          const opts = input.options as CourierOptions
          const known = (courier.config?.stores as PathaoStore[] | undefined) ?? []
          if (['pathao', 'redx'].includes(courier.provider) && opts.store_id && known.length && !known.some((s) => s.id === opts.store_id)) {
            throw new HttpError(422, `Store ${opts.store_id} is not on this ${courier.provider === 'redx' ? 'RedX' : 'Pathao'} account — sync the stores first`, 'VALIDATION')
          }
          const config = await saveOptions(client, input.courier_id, opts, input.is_active)
          return json(req, { ok: true, options: courierOptions(config) })
        }
        case 'courier_stores': {
          let provider
          if (input.credentials && Object.keys(input.credentials).length) {
            const missing = missingCredentialFields(input.provider, input.credentials as CourierCredentials)
            if (missing.length) throw new HttpError(422, `Fill in: ${missing.join(', ').replace(/_/g, ' ')}`, 'VALIDATION')
            provider = buildCourierProvider(input.provider, input.credentials as CourierCredentials)
          } else if (input.courier_id) {
            const courier = await loadCourier(client, input.courier_id)
            provider = await courierProviderFor(admin, { ...courier, api_enabled: true })
          } else {
            throw new HttpError(422, input.provider === 'redx' ? 'Enter the RedX access token first' : 'Enter the Pathao keys first', 'VALIDATION')
          }
          let stores: PathaoStore[]
          try {
            stores = await storesFrom(provider).listStores()
          } catch (e) {
            if (e instanceof HttpError) throw e
            throw new HttpError(422, (e as Error).message, 'CONNECTION_FAILED')
          }
          // Saved connection: remember the list so orders can pick a store without asking Pathao.
          if (input.courier_id && !input.credentials) await saveOptions(client, input.courier_id, { stores, stores_synced_at: new Date().toISOString() })
          return json(req, { stores })
        }
        case 'disconnect': {
          await loadCourier(client, input.courier_id)
          await rpc(admin, 'courier_credentials_clear', { p_courier_id: input.courier_id, p_actor: staff.user.id })
          return json(req, { ok: true })
        }
        case 'create_shipment': {
          const courier = await loadCourier(client, input.courier_id)
          return json(req, { shipment: await bookOrder(client, admin, input.order_id, courier, input.note, input.store_id) })
        }
        case 'exchange_on_courier':
          return json(req, { shipment: await exchangeOnCourier(client, admin, input.order_id) })
        case 'create_shipments': {
          const courier = await loadCourier(client, input.courier_id)
          const results: Array<{ order_id: string; ok: boolean; tracking_number?: string | null; error?: string }> = []
          for (const orderId of input.order_ids) {
            try {
              const shipment = await bookOrder(client, admin, orderId, courier, null, input.store_id) as { tracking_number: string | null }
              results.push({ order_id: orderId, ok: true, tracking_number: shipment.tracking_number })
            } catch (e) {
              results.push({ order_id: orderId, ok: false, error: e instanceof HttpError || e instanceof Error ? e.message : String(e) })
            }
          }
          return json(req, { booked: results.filter((r) => r.ok).length, results })
        }
        case 'cancel_shipment': {
          const shipment = await loadShipment(client, input.shipment_id)
          await (await courierProviderFor(admin, shipment.courier)).cancelShipment({
            consignmentId: shipment.consignment_id,
            trackingNumber: shipment.tracking_number,
            orderNumber: shipment.orderNumber,
          })
          const updated = await rpc(client, 'apply_shipment_status', {
            p_shipment_id: shipment.id, p_status: 'CANCELLED', p_description: 'Cancelled with courier',
            p_location: null, p_occurred_at: null, p_source: 'API', p_raw: null, p_event_key: null,
          })
          return json(req, { shipment: updated })
        }
        case 'sync_status':
          return json(req, await syncOne(client, admin, input.shipment_id))
        case 'sync_all':
          return json(req, await syncAll(client, admin, input.courier_id))
        case 'force_check': {
          const run = input.run_id
            ? { id: input.run_id, total: 0, checked: 0, changed: 0, failed: 0, finished_at: null }
            : await rpc<RunRow>(client, 'courier_sync_run_start', { p_trigger: 'MANUAL', p_scope: input.scope, p_courier_id: input.courier_id ?? null })
          const r = await checkBatch(client, admin, run, { scope: input.scope, courierId: input.courier_id, after: input.after, batch: input.batch })
          return json(req, { ...r, run: { ...r.run, total: r.run.total || run.total } })
        }
        case 'tracking': {
          const shipmentId = input.shipment_id ?? (input.order_id ? await activeShipmentId(client, input.order_id) : null)
          if (!shipmentId) throw new HttpError(404, 'This order has no parcel with a courier yet', 'NOT_FOUND')
          const shipment = await loadShipment(client, shipmentId)
          return json(req, { tracking: await journeyOf(client, admin, shipment) })
        }
        case 'delivery_cost': {
          const courier = await loadCourier(client, input.courier_id)
          const cost = await (await courierProviderFor(admin, courier)).getDeliveryCost({
            district: input.district, area: input.area, weightGrams: input.weight_grams, codAmount: input.cod_amount ?? 0,
          })
          if (cost !== null) return json(req, { cost, source: 'courier' })
          const zone = await rpc<{ charge: number } | null>(admin, 'resolve_delivery_zone', {
            p_district: input.district, p_area: input.area ?? null,
          })
          return json(req, { cost: zone?.charge ?? null, source: 'zone' })
        }
        case 'set_webhook_secret': {
          await loadCourier(client, input.courier_id)
          await rpc(admin, 'courier_webhook_secret_set', {
            p_courier_id: input.courier_id, p_secret: input.secret, p_actor: staff.user.id,
          })
          return json(req, { ok: true, hint: `••••${input.secret.slice(-4)}` })
        }
        case 'wallet_sync':
          // Read as the service role for this merchant: recording payouts is the system's job.
          return json(req, await walletSync(admin))
        case 'courier_rates': {
          const courier = await loadCourier(client, input.courier_id)
          if (courier.provider !== 'pathao') return json(req, { supported: false })
          const provider = await courierProviderFor(admin, { ...courier, api_enabled: true })
          if (!(provider instanceof PathaoProvider)) return json(req, { supported: false })
          const { data: zones, error } = await client.from('delivery_zones').select('id, districts, areas').eq('is_active', true)
          if (error) throw new HttpError(500, 'Could not read your delivery zones', 'INTERNAL')
          const rows = (zones ?? []) as Array<{ id: string; districts: string[] | null; areas: string[] | null }>
          const places = [...rows.map((z) => ({ key: z.id, district: z.districts?.[0] ?? '', area: z.areas?.[0] ?? null })), { key: 'other', district: '', area: null }]
          // A zone with no district (the rest of the country), and any other place: a district no zone names.
          const named = new Set(rows.flatMap((z) => z.districts ?? []).map((d) => d.toLowerCase()))
          const elsewhere = ['Rajshahi', 'Khulna', 'Sylhet', 'Rangpur', 'Barishal', 'Mymensingh', 'Chattogram'].find((d) => !named.has(d.toLowerCase())) ?? 'Rajshahi'
          for (const p of places) if (!p.district) { p.district = elsewhere; p.area = null }
          try {
            return json(req, { supported: true, ...(await provider.priceList(places, input.base_kg ?? 1)) })
          } catch (e) {
            return json(req, { supported: true, error: (e as Error).message.slice(0, 200) })
          }
        }
        case 'test_connection': {
          const courier = await loadCourier(client, input.courier_id)
          let result: { ok: boolean; message: string }
          try {
            result = await (await courierProviderFor(admin, { ...courier, api_enabled: true })).testConnection()
          } catch (e) {
            result = { ok: false, message: (e as Error).message }
          }
          await client.from('couriers').update({
            api_status: result.ok ? 'CONNECTED' : 'ERROR',
            api_checked_at: new Date().toISOString(),
          }).eq('id', input.courier_id)
          return json(req, result)
        }
      }
    } catch (error) {
      notSupported(error)
    }
  })
)
