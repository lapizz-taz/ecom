import { invokeFunction } from '@/lib/functions'
import { asJson, fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'
import type { Enums, Tables } from '@/types/database'
import type {
  CheckoutLead, FraudQueueItem, FulfillmentSummary, OrderListItem, OrderStatus, Paged, QueueCounts, Quote, ReviewStatus, ScanAction, ScanResult,
} from '@/types/domain'

export interface OrderFilters {
  q?: string
  statuses?: OrderStatus[]
  payment_status?: string
  payment_method?: string
  fraud_status?: string
  risk_level?: string
  source?: string
  courier_id?: string
  district?: string
  customer_id?: string
  date_from?: string
  date_to?: string
  has_due?: boolean
  duplicates?: boolean
  label?: 'printed' | 'not_printed'
  queue?: 'web' | 'approved'
  /** Only exchange parcels (1046-E1): Approved Orders → Exchange. */
  exchange?: boolean
  review_status?: string
  stage?: string
  follow_up_due?: boolean
  tags?: string[]
  employee?: string
  product_code?: string
  product_name?: string
  /** With a product filter: only orders that contain nothing else. */
  only_product?: boolean
  qty_min?: number
  qty_max?: number
  customer_orders_min?: number
  customer_orders_max?: number
  success_min?: number
  success_max?: number
  web_source?: string
  channel?: string
  reference?: string
  uploaded?: 'yes' | 'no'
  /** Only these orders (the Search page reads the orders it found through the list). */
  ids?: string[]
  /** The active parcel's stage (SQL 39): PENDING, PICKUP_FAILED, PICKED, IN_TRANSIT, OUT_FOR_DELIVERY, ON_HOLD, DELIVERED, PARTIAL, PAID, DELIVERY_FAILED, RETURNING, RETURNED, CANCELLED. */
  parcel?: string[]
  /** Days since the parcel was booked with the courier. */
  parcel_age_min?: number
  parcel_age_max?: number
}

export interface OrderFilterOptions {
  tags: Array<{ name: string; color: string }>
  employees: Array<{ id: string; name: string }>
  sources: string[]
  channels: string[]
}

export async function orderFilterOptions(): Promise<OrderFilterOptions> {
  const { data, error } = await supabase.rpc('admin_order_filter_options')
  if (error) throw error
  return fromJson<OrderFilterOptions>(data)
}

export async function setOrderTags(ids: string[], add: string[], remove: string[] = []) {
  const { data, error } = await supabase.rpc('order_set_tags', { p_order_ids: ids, p_add: add, p_remove: remove })
  if (error) throw error
  return data
}

export interface CourierLineRecord {
  courier: string; name?: string; orders: number; delivered: number; cancelled: number
  success_ratio?: number | null; rate_only?: boolean; parcel_range?: string | null
  /** Why this courier could not be checked (its sign-in failed). */
  notice?: string | null
  /** BD Courier, or our sign-in to the courier's own merchant panel. */
  source?: 'bd_courier' | 'sign_in'
  /** Fraud reports other merchants filed on the number, as the courier counts them. */
  fraud_reports?: number
}
/** The store's delivery-success thresholds (Settings → Fraud). */
export interface DeliveryPolicy { good_min: number; mid_min: number; min_parcels: number }
export interface OrderCustomerRecord {
  ours: { total: number; delivered: number; cancelled: number; returned: number; in_progress: number; by_stage: Record<string, number> | null }
  check: {
    id: string; checked_at: string; provider: string; rate: number | null; tier: string | null
    total: number; delivered: number; cancelled: number
    couriers: CourierLineRecord[] | null
    verdict: { label?: string | null; reasons?: string[] } | null
    status?: 'SUCCESS' | 'PARTIAL' | 'ERROR'
    parcels?: number | null
    returned?: number; failed?: number
    service?: string | null
    /** Sources that could not be reached for this check. */
    notes?: string[] | null
  } | null
  /** A newer check for this phone that failed. */
  last_failure?: { at: string; error: string } | null
  policy?: DeliveryPolicy | null
  shipment: { courier: string; provider: string; tracking_number: string | null; consignment_id: string | null; cod_amount: number | null; uploaded: boolean; tracking_url: string | null } | null
}

/** The same record for a phone with no order yet (New Order, incomplete checkouts). */
export type PhoneCustomerRecord = Omit<OrderCustomerRecord, 'shipment'> & { phone: string; shipment?: null }

/** Looks the phone up with the couriers (reusing a check from the last half hour) and returns its record. */
export function phoneCustomerRecord(phone: string) {
  return invokeFunction<{ record: PhoneCustomerRecord; looked_up: boolean; lookup_error: string | null }>('fraud-check', { action: 'phone_record', phone })
}

/** Other orders placed from the same IP address (newest five, and how many in all). */
export async function ordersFromIp(ip: string, exceptOrderId: string): Promise<{ total: number; orders: Array<{ id: string; order_number: string }> }> {
  const { data, count, error } = await supabase.from('orders').select('id, order_number', { count: 'exact' })
    .eq('client_ip', ip).neq('id', exceptOrderId).order('created_at', { ascending: false }).limit(5)
  if (error) throw error
  return { total: count ?? 0, orders: data ?? [] }
}

/** What is already known for a phone, without starting a courier lookup. */
export async function knownPhoneRecord(phone: string): Promise<PhoneCustomerRecord> {
  const { data, error } = await supabase.rpc('admin_phone_customer_record', { p_phone: phone })
  if (error) throw error
  return fromJson<PhoneCustomerRecord>(data)
}

/** The latest success rate per phone, for a page of incomplete checkouts (only what is already known). */
export async function phoneCourierSummaries(phones: string[]): Promise<Record<string, OrderListItem['courier_history']>> {
  if (phones.length === 0) return {}
  const { data, error } = await supabase.rpc('admin_phone_courier_summaries', { p_phones: phones })
  if (error) throw error
  return fromJson<Record<string, OrderListItem['courier_history']>>(data) ?? {}
}

export async function orderCustomerRecord(orderId: string): Promise<OrderCustomerRecord> {
  const { data, error } = await supabase.rpc('admin_order_customer_record', { p_order_id: orderId })
  if (error) throw error
  return fromJson<OrderCustomerRecord>(data)
}

/** Every product of one order, in the order they were added ("+ more items" in the order lists). */
export async function orderLines(orderId: string): Promise<Array<{ id: string; product_name: string; variant_title: string | null; sku: string | null; quantity: number; image_url: string | null }>> {
  const { data, error } = await supabase.from('order_items').select('id, product_name, variant_title, sku, quantity, image_url').eq('order_id', orderId).order('created_at')
  if (error) throw error
  return data ?? []
}

export async function searchOrders(filters: OrderFilters, sort = 'created_at', direction: 'asc' | 'desc' = 'desc', limit = 25, offset = 0): Promise<Paged<OrderListItem>> {
  const clean = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)))
  const { data, error } = await supabase.rpc('admin_search_orders', { p_filters: asJson(clean), p_sort: sort, p_direction: direction, p_limit: limit, p_offset: offset })
  if (error) throw error
  return fromJson<Paged<OrderListItem>>(data)
}

/**
 * Every matching order's id and stage, for Select all: one light call (SQL 63, filter key ids_only) instead of every
 * order in full, 200 at a time. Before SQL 63 is run the search ignores the key and gives one page of full rows, so
 * then the orders are read page by page as before.
 */
export async function selectAllOrders(filters: OrderFilters, max = 5000): Promise<Array<Pick<OrderListItem, 'id' | 'stage'>>> {
  const light = await searchOrders({ ...filters, ids_only: true } as OrderFilters, 'created_at', 'desc', max, 0)
  if (light.items.length >= Math.min(light.total, max)) return light.items.slice(0, max)
  return exportOrders(filters, max)
}

/** Fetches up to `max` matching orders page by page (for CSV export). */
export async function exportOrders(filters: OrderFilters, max = 5000): Promise<OrderListItem[]> {
  // The first page says how many there are; the rest are read side by side (four at a time), not one after another.
  const size = 200
  const first = await searchOrders(filters, 'created_at', 'desc', size, 0)
  const want = Math.min(first.total, max)
  const offsets: number[] = []
  for (let o = size; o < want; o += size) offsets.push(o)
  const pages: OrderListItem[][] = new Array(offsets.length)
  let next = 0
  const worker = async () => {
    while (next < offsets.length) {
      const i = next++
      pages[i] = (await searchOrders(filters, 'created_at', 'desc', size, offsets[i])).items
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, offsets.length) }, worker))
  const seen = new Set<string>()
  return [first.items, ...pages].flat().filter((o) => (seen.has(o.id) ? false : (seen.add(o.id), true))).slice(0, max)
}

export async function statusCounts(): Promise<Record<string, number>> {
  const { data, error } = await supabase.rpc('admin_order_status_counts')
  if (error) throw error
  return fromJson<Record<string, number>>(data) ?? {}
}

// Every column except the costs (cost_total, unit_cost): staff cannot read those from the tables;
// people allowed to see costs get them from orderCostSummary().

export async function getOrder(id: string) {
  const { data, error } = await supabase
    .from('orders')
    .select(`id, order_number, customer_id, auth_user_id, source, status, payment_method, payment_status, fraud_status, risk_level, fraud_check_id, customer_name, customer_phone, customer_email, shipping_address, shipping_area, shipping_city, shipping_district, shipping_postal_code, delivery_zone_id, delivery_method, subtotal, coupon_id, coupon_code, coupon_discount, manual_discount, discount_total, delivery_charge, delivery_discount, return_charge, total_amount, advance_required, advance_type, advance_due_at, amount_paid, amount_refunded, cod_amount, advance_resolution, customer_note, cancel_reason, idempotency_key, utm_source, utm_medium, utm_campaign, confirmed_at, shipped_at, delivered_at, cancelled_at, returned_at, created_by, created_at, updated_at, fraud_decision, duplicate_of, duplicate_status, merged_into, merged_count, label_printed_at, label_last_printed_at, label_printed_by, label_print_count, review_status, review_note, follow_up_at, contact_attempts, last_contact_at, review_updated_at, review_updated_by, approved_by, partial_return_amount, lost_at, assigned_to, assigned_at, client_ip, user_agent, tags, sales_channel_id, external_order_id, external_order_number, duplicate_reason, merchant_id, tax_amount, branch_id,
      order_items(id, order_id, product_id, variant_id, product_name, variant_title, sku, image_url, unit_price, quantity, line_subtotal, discount_amount, line_total, track_inventory, requires_production, returned_quantity, damaged_quantity, created_at, updated_at, merchant_id),
      order_notes(*),
      order_status_history(*),
      order_payments(*),
      payments(*),
      shipments(*, couriers(id, name, provider, api_enabled, tracking_url_template), shipment_events(*), shipment_charges(*)),
      production_orders(*, production_items(*)),
      fraud_check:fraud_checks!orders_fraud_check_fk(*),
      fraud_reviews(*),
      customer:customers(id, full_name, phone, email, segment, status, risk_level, total_orders, delivered_orders, cancelled_orders, returned_orders, failed_deliveries, total_spent),
      delivery_zone:delivery_zones(name, charge, return_charge),
      attribution:order_attributions(*)`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data
}
export type OrderDetail = NonNullable<Awaited<ReturnType<typeof getOrder>>>

export async function transitionOrder(id: string, to: OrderStatus, note?: string) {
  const { data, error } = await supabase.rpc('transition_order_status', { p_order_id: id, p_to: to, p_note: note || undefined })
  if (error) throw error
  return data
}

export async function bulkTransition(ids: string[], to: OrderStatus, note?: string) {
  const { data, error } = await supabase.rpc('bulk_transition_orders', { p_order_ids: ids, p_to: to, p_note: note || undefined })
  if (error) throw error
  return fromJson<{ updated: number; failed: Array<{ order_number: string; error: string }> }>(data)
}

export async function updateOrder(id: string, changes: Record<string, unknown>) {
  const { data, error } = await supabase.rpc('admin_update_order', { p_order_id: id, p_changes: asJson(changes) })
  if (error) throw error
  return data
}

export async function setOrderItems(id: string, items: Array<{ variant_id: string; quantity: number; unit_price?: number }>) {
  const { data, error } = await supabase.rpc('admin_set_order_items', { p_order_id: id, p_items: asJson(items) })
  if (error) throw error
  return data
}

export async function duplicateOrder(id: string) {
  const { data, error } = await supabase.rpc('admin_duplicate_order', { p_order_id: id })
  if (error) throw error
  return data
}

export async function addOrderNote(id: string, body: string, visibility: Enums<'note_visibility'> = 'INTERNAL', kind: Enums<'note_kind'> = 'NOTE') {
  const { data, error } = await supabase.rpc('add_order_note', { p_order_id: id, p_body: body, p_visibility: visibility, p_kind: kind })
  if (error) throw error
  return data
}

export interface ManualOrderPayload {
  customer: { full_name: string; phone: string; email?: string | null }
  shipping: { address: string; area?: string | null; city?: string | null; district: string; postal_code?: string | null }
  items: Array<{ variant_id: string; quantity: number; unit_price?: number }>
  delivery_method: string
  payment_method: Enums<'payment_method'>
  coupon_code?: string | null
  manual_discount?: number
  delivery_charge?: number | null
  customer_note?: string | null
  internal_note?: string | null
}

export async function createManualOrder(payload: ManualOrderPayload, confirm: boolean) {
  const { data, error } = await supabase.rpc('admin_create_order', { p_payload: asJson(payload), p_confirm: confirm })
  if (error) throw error
  return data
}

export async function adminQuote(items: Array<{ variant_id: string; quantity: number; unit_price?: number }>, district: string, area?: string, method = 'standard', coupon?: string, phone?: string): Promise<Quote> {
  const { data, error } = await supabase.rpc('admin_quote_order', {
    p_items: asJson(items), p_district: district, p_area: area || undefined, p_delivery_method: method,
    p_coupon_code: coupon || undefined, p_phone: phone || undefined,
  })
  if (error) throw error
  return fromJson<Quote>(data)
}

export async function recordPayment(input: { orderId: string; kind: Enums<'order_payment_kind'>; channel: Enums<'payment_channel'>; amount: number; reference?: string; note?: string; idempotencyKey: string }) {
  const { data, error } = await supabase.rpc('record_order_payment', {
    p_order_id: input.orderId, p_kind: input.kind, p_channel: input.channel, p_amount: input.amount,
    p_reference: input.reference || undefined, p_note: input.note || undefined, p_idempotency_key: input.idempotencyKey,
  })
  if (error) throw error
  return data
}

export async function verifyManualPayment(paymentId: string, approve: boolean, note?: string) {
  const { data, error } = await supabase.rpc('verify_manual_payment', { p_payment_id: paymentId, p_approve: approve, p_note: note || undefined })
  if (error) throw error
  return data
}

/** Asks bKash / PayStation about an online payment the customer never came back from. */
export function checkGatewayPayment(paymentId: string) {
  return invokeFunction<{ status: string }>('payments', { action: 'check_payment', payment_id: paymentId })
}

export async function refundOrder(input: { orderId: string; amount: number; channel: Enums<'payment_channel'>; reason: string; idempotencyKey: string }) {
  const { data, error } = await supabase.rpc('refund_order', {
    p_order_id: input.orderId, p_amount: input.amount, p_channel: input.channel, p_reason: input.reason, p_idempotency_key: input.idempotencyKey,
  })
  if (error) throw error
  return data
}

export async function retainAdvance(orderId: string, note: string) {
  const { data, error } = await supabase.rpc('retain_order_advance', { p_order_id: orderId, p_note: note })
  if (error) throw error
  return data
}

export async function processReturn(orderId: string, items: Array<{ order_item_id: string; quantity: number; condition: 'RESTOCK' | 'DAMAGED' }>, note?: string) {
  const { data, error } = await supabase.rpc('process_order_return', { p_order_id: orderId, p_items: asJson(items), p_note: note || undefined })
  if (error) throw error
  return data
}

export async function assignCourier(input: { orderId: string; courierId: string; trackingNumber?: string; shippingCost?: number | null; note?: string }) {
  const { data, error } = await supabase.rpc('assign_courier', {
    p_order_id: input.orderId, p_courier_id: input.courierId, p_tracking_number: input.trackingNumber || undefined,
    p_shipping_cost: input.shippingCost ?? undefined, p_note: input.note || undefined,
  })
  if (error) throw error
  return data
}

export function bookWithCourierApi(orderId: string, courierId: string, note?: string) {
  return invokeFunction<{ shipment: unknown }>('courier', { action: 'create_shipment', order_id: orderId, courier_id: courierId, note })
}

export async function updateShipment(shipmentId: string, changes: Record<string, unknown>) {
  const { data, error } = await supabase.rpc('update_shipment', { p_shipment_id: shipmentId, p_changes: asJson(changes) })
  if (error) throw error
  return data
}

export async function applyShipmentStatus(shipmentId: string, status: Enums<'shipment_status'>, description?: string) {
  const { data, error } = await supabase.rpc('apply_shipment_status', { p_shipment_id: shipmentId, p_status: status, p_description: description || undefined })
  if (error) throw error
  return data
}

export function runFraudCheck(orderId: string, apply = true) {
  return invokeFunction<{ check: Record<string, unknown>; order: unknown }>('fraud-check', { order_id: orderId, apply })
}

export async function fraudReviewDecide(orderId: string, action: 'APPROVE' | 'REQUEST_ADVANCE' | 'REJECT', opts: { advance?: number; note?: string; blockCustomer?: boolean } = {}) {
  const { data, error } = await supabase.rpc('fraud_review_decide', {
    p_order_id: orderId, p_action: action, p_advance_amount: opts.advance, p_note: opts.note || undefined, p_block_customer: opts.blockCustomer ?? false,
  })
  if (error) throw error
  return data
}

export async function fraudQueue(statuses: OrderStatus[], risk?: Enums<'risk_level'>, limit = 25, offset = 0): Promise<Paged<FraudQueueItem>> {
  const { data, error } = await supabase.rpc('admin_fraud_queue', { p_statuses: statuses, p_risk_level: risk, p_limit: limit, p_offset: offset })
  if (error) throw error
  return fromJson<Paged<FraudQueueItem>>(data)
}

// -----------------------------------------------------------------------------
// Fulfilment: duplicates, labels, scanning
// -----------------------------------------------------------------------------
export async function fulfillmentSummary(): Promise<FulfillmentSummary> {
  const { data, error } = await supabase.rpc('admin_fulfillment_summary')
  if (error) throw error
  return fromJson<FulfillmentSummary>(data)
}

export async function mergeOrders(orderId: string, intoOrderId: string) {
  const { data, error } = await supabase.rpc('admin_merge_orders', { p_order_id: orderId, p_into_order_id: intoOrderId })
  if (error) throw error
  return data
}

/** Cost of goods for one order and its lines (finance, price override, product/purchase managers, marketing, reports). */
export async function orderCostSummary(id: string) {
  const { data, error } = await supabase.rpc('order_cost_summary' as never, { p_order: id } as never)
  if (error) throw error
  return data as unknown as { cost_total: number; items: Array<{ id: string; unit_cost: number }> }
}

export async function getOrderBrief(id: string) {
  const { data, error } = await supabase.from('orders')
    .select('id, order_number, status, total_amount, created_at, customer_name, shipping_address').eq('id', id).maybeSingle()
  if (error) throw error
  return data
}

export async function dismissDuplicate(orderId: string) {
  const { error } = await supabase.rpc('admin_dismiss_duplicate', { p_order_id: orderId })
  if (error) throw error
}

/** Records a label print; the ids in the order the labels came out (sort: how they were ordered, SQL 38). */
export async function markLabelsPrinted(orderIds: string[], format: string, sort?: string) {
  const args: Record<string, unknown> = { p_order_ids: orderIds, p_format: format }
  if (sort && sort !== 'LISTED') args.p_sort = sort
  let { data, error } = await supabase.rpc('mark_labels_printed', args as never)
  // Before SQL 38 the database has no print order yet: record the print the old way.
  if (error && args.p_sort && (error.code === 'PGRST202' || /p_sort|function .*does not exist/i.test(error.message ?? ''))) {
    ({ data, error } = await supabase.rpc('mark_labels_printed', { p_order_ids: orderIds, p_format: format }))
  }
  if (error) throw error
  return fromJson<{ printed: number; reprinted: number; skipped: Array<{ order_number: string; reason: string }> }>(data)
}

/** Everything a shipping label needs, for up to 200 orders. */
export async function labelOrders(ids: string[]) {
  const { data, error } = await supabase
    .from('orders')
    .select(`id, order_number, status, created_at, customer_name, customer_phone, shipping_address, shipping_area, shipping_city,
      shipping_district, shipping_postal_code, total_amount, amount_paid, cod_amount, payment_method, customer_note,
      subtotal, delivery_charge, delivery_discount, discount_total, delivery_method,
      label_printed_at, label_print_count,
      order_items(product_name, variant_title, sku, quantity, unit_price, line_subtotal, image_url, product_id, variant_id),
      shipments(is_active, tracking_number, consignment_id, couriers(name, provider, tracking_url_template))`)
    .in('id', ids.slice(0, 200))
  if (error) throw error
  const order = new Map(ids.map((id, i) => [id, i]))
  return (data ?? []).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
}

/**
 * A picture for each order line that was saved without one: the variant's own photo, else the product's main photo.
 * Keyed by variant id and by product id. A failed lookup leaves the lines without pictures.
 */
export async function linePictures(lines: Array<{ image_url?: string | null; product_id?: string | null; variant_id?: string | null }>) {
  const products = [...new Set(lines.filter((l) => !l.image_url && l.product_id).map((l) => l.product_id as string))]
  const out = new Map<string, string>()
  if (!products.length) return out
  const { data, error } = await supabase.from('product_images').select('product_id, variant_id, url, is_primary, position')
    .in('product_id', products.slice(0, 300)).order('is_primary', { ascending: false }).order('position')
  if (error) return out
  for (const r of data ?? []) {
    if (r.variant_id && !out.has(r.variant_id)) out.set(r.variant_id, r.url)
    if (!out.has(r.product_id)) out.set(r.product_id, r.url)
  }
  return out
}
export type LabelOrder = Awaited<ReturnType<typeof labelOrders>>[number]

/** The newest approved order, to preview the label design with real data. */
export async function latestLabelOrder(): Promise<LabelOrder | null> {
  const { data, error } = await supabase.from('orders').select('id').not('confirmed_at', 'is', null)
    .order('confirmed_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  return data ? (await labelOrders([data.id]))[0] ?? null : null
}

export async function scanParcel(code: string, action: ScanAction, courierId?: string | null): Promise<ScanResult> {
  const { data, error } = await supabase.rpc('scan_parcel', { p_code: code, p_action: action, p_courier_id: courierId || undefined })
  if (error) throw error
  return fromJson<ScanResult>(data)
}

/**
 * Orders as they stand now, for the new-order popup: a live "new order" event carries the row as it
 * was first saved, before its items and total (so it reads ৳0). Up to 300 orders, 100 per request.
 */
export async function ordersNow(ids: string[]): Promise<Array<{ id: string; order_number: string; customer_name: string; total_amount: number }>> {
  const rows: Array<{ id: string; order_number: string; customer_name: string; total_amount: number }> = []
  for (let i = 0; i < Math.min(ids.length, 300); i += 100) {
    const { data, error } = await supabase.from('orders').select('id, order_number, customer_name, total_amount').in('id', ids.slice(i, i + 100))
    if (error) throw error
    rows.push(...(data ?? []))
  }
  return rows
}

/** The newest scans; with `after`, only scans saved after that time (the Scan page's reset point). */
export async function recentScans(limit = 50, after?: string | null) {
  let query = supabase
    .from('parcel_scans')
    .select('id, code, action, order_id, order_number, result, message, from_status, to_status, scanned_by_name, created_at')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (after) query = query.gt('created_at', after)
  const { data, error } = await query
  if (error) throw error
  return data ?? []
}
export type ScanLogRow = Awaited<ReturnType<typeof recentScans>>[number]

export type OrderSource = Tables<'order_sources'>
export const SOURCE_CHANNELS = [
  { value: 'messaging', label: 'Messaging' },
  { value: 'phone', label: 'Phone' },
  { value: 'organic_social', label: 'Social (organic)' },
  { value: 'offline', label: 'Offline / shop' },
  { value: 'referral', label: 'Referral' },
  { value: 'direct', label: 'Direct / repeat' },
  { value: 'other', label: 'Other' },
] as const

/** Sources staff can pick for a manual order (Settings → General Settings → Order sources). */
export async function listOrderSources(includeInactive = false): Promise<OrderSource[]> {
  let q = supabase.from('order_sources').select('*').order('sort_order').order('label')
  if (!includeInactive) q = q.eq('is_active', true)
  const { data, error } = await q
  if (error) throw error
  return data ?? []
}
export async function saveOrderSource(p: Partial<OrderSource>) {
  const { data, error } = await supabase.rpc('order_source_save', { p: p as never })
  if (error) throw error
  return data as unknown as OrderSource
}
export interface SourceStat { kind: 'manual' | 'tracked' | 'none'; label: string; channel: string; orders: number; delivered: number; returned: number; cancelled: number; delivered_value: number }
export async function orderSourceStats(days: number): Promise<SourceStat[]> {
  const { data, error } = await supabase.rpc('order_source_stats', { p_days: days })
  if (error) throw error
  return (data ?? []) as unknown as SourceStat[]
}

export async function setOrderSource(orderId: string, source: string, note?: string) {
  const { data, error } = await supabase.rpc('admin_set_order_source', { p_order_id: orderId, p_source: source, p_note: note || undefined })
  if (error) throw error
  return data
}

// ------------------------------------------------------------ web / approved

export async function listReviewStatuses(includeInactive = false): Promise<ReviewStatus[]> {
  let query = supabase.from('order_review_statuses').select('*').order('sort_order').order('label')
  if (!includeInactive) query = query.eq('is_active', true)
  const { data, error } = await query
  if (error) throw error
  return data
}

export async function saveReviewStatus(input: Partial<ReviewStatus> & { label: string }) {
  const { data, error } = await supabase.rpc('admin_save_review_status', { p: asJson(input) })
  if (error) throw error
  return data
}

type BatchResult = { failed: Array<{ order_id: string; order_number: string; error: string }> }

export async function setWebOrderStatus(ids: string[], status: string, note?: string, followUpAt?: string | null) {
  const { data, error } = await supabase.rpc('set_web_order_status', {
    p_order_ids: ids, p_status: status, p_note: note || undefined, p_follow_up_at: followUpAt || undefined,
  })
  if (error) throw error
  return fromJson<BatchResult & { updated: number }>(data)
}

export async function approveOrders(ids: string[], note?: string) {
  const { data, error } = await supabase.rpc('approve_orders', { p_order_ids: ids, p_note: note || undefined })
  if (error) throw error
  const r = fromJson<BatchResult & { approved: number }>(data)
  // "LIMIT_REACHED: approving an order costs…" reads better without the code.
  return { ...r, failed: r.failed.map((f) => ({ ...f, error: f.error.replace(/^[A-Z_]+: /, '') })) }
}

export async function queueCounts(): Promise<QueueCounts> {
  const { data, error } = await supabase.rpc('admin_order_queue_counts')
  if (error) throw error
  return fromJson<QueueCounts>(data)
}

export async function recordPartialDelivery(orderId: string, items: Array<{ order_item_id: string; quantity: number }>, note?: string) {
  const { data, error } = await supabase.rpc('record_partial_delivery', { p_order_id: orderId, p_items: asJson(items), p_note: note || undefined })
  if (error) throw error
  return data
}

export async function listCheckoutLeads(statuses: string[] = ['OPEN', 'CONTACTED'], q = '', limit = 25, offset = 0): Promise<Paged<CheckoutLead>> {
  let query = supabase.from('checkout_leads').select('*', { count: 'exact' }).in('status', statuses)
    .order('updated_at', { ascending: false }).range(offset, offset + limit - 1)
  const term = q.trim().replace(/[%,()]/g, '')
  if (term) query = query.or(`phone.ilike.%${term}%,customer_name.ilike.%${term}%`)
  const { data, error, count } = await query
  if (error) throw error
  return { items: data, total: count ?? 0 }
}

export async function getCheckoutLead(id: string): Promise<CheckoutLead | null> {
  const { data, error } = await supabase.from('checkout_leads').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data
}

export async function updateCheckoutLead(id: string, status: 'OPEN' | 'CONTACTED' | 'DISMISSED', note?: string) {
  const { data, error } = await supabase.rpc('admin_update_checkout_lead', { p_id: id, p_status: status, p_note: note || undefined })
  if (error) throw error
  return data
}

export async function linkCheckoutLead(leadId: string, orderId: string) {
  const { data, error } = await supabase.rpc('admin_link_checkout_lead', { p_lead_id: leadId, p_order_id: orderId })
  if (error) throw error
  return data
}

export interface MergeInfo {
  primary: { id: string; order_number: string; status: string; review_status: string; total: number; created_at: string }
  is_primary: boolean
  merges: Array<{
    id: string; kind: 'AUTO' | 'MANUAL'; at: string; amount: number; reason: string | null
    items: Array<{ product_name: string; variant_title: string | null; quantity: number }>
    source_status: string | null; source_review_status: string | null; review_after: string | null
    source: { id: string; order_number: string; created_at: string } | null
  }>
  items: Array<{ name: string; variant: string | null; quantity: number; line_total: number }>
}

/** Who was merged into what, for the order page (null when the order was never merged). */
export async function orderMergeInfo(orderId: string): Promise<MergeInfo | null> {
  const { data, error } = await supabase.rpc('order_merge_info', { p_order_id: orderId })
  if (error) throw error
  return (data ?? null) as unknown as MergeInfo | null
}

export async function autoMergeScan(): Promise<{ merged: number }> {
  const { data, error } = await supabase.rpc('admin_auto_merge_scan')
  if (error) throw error
  return data as unknown as { merged: number }
}

export type DuplicateOrder = { id: string; order_number: string; stage: string; status: OrderStatus; total: number; created_at: string; district: string | null; items: string | null }
export type DuplicateGroup = { phone: string; name: string | null; count: number; same_items: boolean; first_at: string; last_at: string; orders: DuplicateOrder[] }

/** Customers with more than one approved order in the chosen stages (server-side check). */
export async function findDuplicateOrders(stages: string[]) {
  const { data, error } = await supabase.rpc('admin_duplicate_orders', { p_stages: stages })
  if (error) throw error
  return data as unknown as { groups: DuplicateGroup[]; orders: number }
}
