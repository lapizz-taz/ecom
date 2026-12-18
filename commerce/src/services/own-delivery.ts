import { env } from '@/lib/env'
import { isR2Path, signedFileUrl, uploadFile } from '@/lib/files'
import { fromJson } from '@/lib/json'
import { merchantFolder } from '@/lib/merchant'
import { supabase } from '@/lib/supabase'

// Own Delivery: the business's own riders under its own delivery brand (docs/OWN-DELIVERY.md). Every rule lives in
// the database functions these call; the rider functions return only what a rider may see.

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never)
  if (error) throw error
  return fromJson<T>(data)
}

export type ParcelStatus = 'PENDING' | 'BOOKED' | 'PICKED_UP' | 'IN_TRANSIT' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'PARTIALLY_DELIVERED'
  | 'FAILED' | 'ON_HOLD' | 'RETURNING' | 'RETURNED' | 'CANCELLED'
export type Outcome = 'DELIVERED' | 'PARTIAL' | 'FAILED' | 'ON_HOLD' | 'RETURN'
export type Reason = 'CUSTOMER_REFUSED' | 'NOT_REACHABLE' | 'PHONE_OFF' | 'WRONG_ADDRESS' | 'ASKED_LATER_DATE' | 'NO_MONEY' | 'DAMAGED' | 'OTHER'
export type ApprovalKind = 'PARTIAL' | 'AMOUNT_CHANGE' | 'CHARGE_CHANGE' | 'REFUSAL_RETURN' | 'RESCHEDULE'
export type FeeOutcome = 'DELIVERED' | 'PARTIAL' | 'PAID_RETURN' | 'UNPAID_RETURN' | 'FAILED_ATTEMPT' | 'PICKUP'
export type Vehicle = 'BIKE' | 'CYCLE' | 'FOOT' | 'VAN'

export interface FeeRule { id: string; outcome: FeeOutcome; zone_id: string | null; zone: string | null; amount: number }

export interface OwnDeliverySettings {
  enabled: boolean
  brand_name: string | null
  brand_logo: string | null
  show_store_name_on_tracking: boolean
  tracking_prefix: string | null
  max_attempts: number
  proof_required: 'NONE' | 'PHOTO'
  approvals_enabled: boolean
  approval_types: ApprovalKind[]
  dispatch_phone: string | null
  refusal_charge_source: 'ZONE_CHARGE' | 'FIXED'
  refusal_charge_amount: number
  fee_mode: 'KEEP_FROM_CASH' | 'PAY_SEPARATELY'
  show_rider_earnings: boolean
  show_rider_on_tracking: boolean
  rider_cash_limit: number | null
  extra_cost_per_parcel: number
  auto_assign_by_zone: boolean
  /** The platform feature is on for this business. */
  feature: boolean
  /** The feature and the business's own switch are both on. */
  active: boolean
  courier: { id: string; name: string; is_active: boolean; tracking_url_template: string | null } | null
  fee_rules: FeeRule[]
  can_manage: boolean
  can_dispatch: boolean
  can_cash: boolean
  public_base: string
}

export const ownDeliverySettings = () => rpc<OwnDeliverySettings>('own_delivery_settings')
export const setOwnDeliveryEnabled = (on: boolean, brandName?: string) =>
  rpc<OwnDeliverySettings>('own_delivery_set_enabled', { p_on: on, p_brand_name: brandName ?? null })
export const saveOwnDeliverySettings = (patch: Partial<OwnDeliverySettings>) =>
  rpc<OwnDeliverySettings>('own_delivery_save_settings', { p: patch })
export const saveFeeRules = (rules: Array<{ outcome: FeeOutcome; zone_id: string | null; amount: number; remove?: boolean }>) =>
  rpc<FeeRule[]>('rider_fee_rules_save', { p_rules: rules })

// ---------------------------------------------------------------- riders
export interface Rider {
  id: string
  name: string
  phone: string | null
  vehicle: Vehicle
  zone_ids: string[]
  /** Areas this rider covers (Mirpur, Kazipara…): orders whose area or address names one are theirs. */
  areas: string[]
  is_active: boolean
  cash_limit: number | null
  fee_overrides: Partial<Record<FeeOutcome, number>>
  note: string | null
  profile_id: string | null
  login: string | null
  /** Null for staff without the Cash permission. */
  cash_with_rider: number | null
  parcels_out: number
}
export const riders = () => rpc<Rider[]>('riders_list')

/** Approved orders not booked yet that a rider covers (their areas or zones): "Book N orders with Fullfilio Delivery". */
export interface Bookable {
  enabled: boolean; courier_id: string | null; brand: string; total: number
  orders: Array<{ id: string; order_number: string; rider_id: string; rider: string }>
  riders: Array<{ name: string; count: number }>
}
export const ownBookable = () => rpc<Bookable>('own_delivery_bookable')
/** The rider takes a parcel given to them: out for delivery (once the label is printed). */
export const riderReceive = (shipmentId: string) => rpc<RiderParcel & { result: 'OK' | 'ALREADY' }>('rider_receive', { p_shipment: shipmentId })
export const saveRider = (r: Partial<Rider> & { name: string }) => rpc<Rider>('rider_save', { p: r })
export const deactivateRider = (id: string) => rpc<Rider>('rider_deactivate', { p_rider: id })

// ---------------------------------------------------------------- parcels
export interface OwnParcel {
  shipment_id: string
  order_id: string
  order_number: string
  order_status: string
  tracking_code: string
  status: ParcelStatus
  customer_name: string
  phone: string
  address: string
  area: string | null
  district: string | null
  zone_id: string | null
  zone: string | null
  rider_id: string | null
  rider: string | null
  collect_amount: number
  collected_amount: number
  attempt_count: number
  max_attempts: number
  next_attempt_on: string | null
  return_type: 'PAID' | 'UNPAID' | null
  last_reason: Reason | null
  pending_approval_id: string | null
  proof_photo_path: string | null
  booked_at: string
  updated_at: string
  delivered_at: string | null
  /** The order's label is printed: only then may the parcel go to a rider. */
  label_printed?: boolean
}
export interface ParcelFilters { stage?: string; rider_id?: string; zone_id?: string; from?: string; to?: string; q?: string; limit?: number; offset?: number }
export const ownParcels = (f: ParcelFilters) => rpc<{ total: number; rows: OwnParcel[] }>('own_parcels_list', { p: f })

export interface TimelineStep { at: string; kind: 'ORDER' | 'PARCEL' | 'ATTEMPT' | 'APPROVAL' | 'SCAN' | 'CALL' | 'CASH'; status: string; text: string | null; amount?: number; rider?: string; proof?: string; note?: string; by?: string }
export const parcelTimeline = (shipmentId: string) => rpc<{ parcel: OwnParcel; steps: TimelineStep[] }>('own_parcel_timeline', { p_shipment: shipmentId })

/** The Own Delivery parcel of an order, for the link on the order page. */
export async function parcelOfOrder(orderNumber: string): Promise<OwnParcel | null> {
  const r = await ownParcels({ q: orderNumber, limit: 1 })
  return r.rows.find((p) => p.order_number === orderNumber) ?? null
}

export interface OutcomeInput {
  outcome: Outcome
  reason?: Reason
  note?: string
  /** Partial: what the customer kept. */
  kept?: Array<{ order_item_id: string; quantity: number }>
  amount?: number
  return_type?: 'PAID' | 'UNPAID'
  charge?: number
  date?: string
  photo_path?: string
  lat?: number
  lng?: number
  event_key?: string
}
export const recordOutcomeForRider = (shipmentId: string, p: OutcomeInput) => rpc<OwnParcel>('own_parcel_record_outcome', { p_shipment: shipmentId, p })
export const rescheduleParcel = (shipmentId: string, date: string, note?: string) =>
  rpc<OwnParcel>('own_parcel_reschedule', { p_shipment: shipmentId, p_date: date, p_note: note ?? null })
export const correctParcel = (shipmentId: string, status: ParcelStatus, reason: string) =>
  rpc<OwnParcel>('own_parcel_correct', { p_shipment: shipmentId, p_status: status, p_reason: reason })

// ---------------------------------------------------------------- dispatch
export interface ScanResult { result: 'OK' | 'ALREADY' | 'ERROR' | 'NOT_FOUND' | 'CASH_LIMIT'; message: string; parcel?: OwnParcel; code?: string }
export const dispatchScan = (code: string, riderId: string | null, action: 'OUT' | 'PICKUP' | 'HUB' = 'OUT', override?: string) =>
  rpc<ScanResult>('dispatch_scan', { p_code: code, p_rider: riderId, p_action: action, p_override: override ?? null })
export const dispatchAssign = (shipmentIds: string[], riderId: string, override?: string): Promise<{ assigned: number; skipped: number; not_printed?: number }> =>
  rpc<{ assigned: number; skipped: number }>('dispatch_assign', { p_shipments: shipmentIds, p_rider: riderId, p_override: override ?? null })
export const dispatchUnassign = (shipmentIds: string[]) => rpc<{ unassigned: number; skipped: number }>('dispatch_unassign', { p_shipments: shipmentIds })

// ---------------------------------------------------------------- approvals
export interface Approval {
  id: string
  kind: ApprovalKind
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
  requested: {
    outcome?: Outcome; reason?: Reason; note?: string; date?: string; amount?: number; charge?: number; return_type?: 'PAID' | 'UNPAID'
    old_amount?: number; new_amount?: number; returned_value?: number; default_charge?: number
    items_back?: Array<{ order_item_id: string; name: string; variant: string | null; quantity: number }>
  }
  created_at: string
  decided_at: string | null
  decision_note: string | null
  decided_by: string | null
  rider: string | null
  parcel: OwnParcel
}
export const approvals = (status: 'PENDING' | 'ALL' = 'PENDING') => rpc<{ pending: number; items: Approval[] }>('own_delivery_approvals_list', { p_status: status })
export const decideApproval = (id: string, approve: boolean, note?: string) =>
  rpc<unknown>('own_delivery_approval_decide', { p_approval: id, p_approve: approve, p_note: note ?? null })

// ---------------------------------------------------------------- overview, runs, reports
export interface Overview {
  date: string
  to_dispatch: number
  unassigned: number
  out_for_delivery: number
  delivered: number
  partial: number
  failed: number
  on_hold: number
  rts: number
  due_today: number
  approvals: number
  expected_out?: number | null
  cash_with_riders?: number
  collected_today?: number
  handed_over_today?: number
  short_or_over_today?: number
}
export const overview = (date?: string) => rpc<Overview>('own_delivery_overview', { p_date: date ?? null })

export interface RunCard {
  rider_id: string
  name: string
  phone: string | null
  vehicle: Vehicle
  run_open: boolean
  assigned: number
  out: number
  returns_with_rider: number
  outcomes: { delivered: number; partial: number; failed: number; on_hold: number; returned: number }
  cash_with_rider: number | null
  cash_limit: number | null
}
export const runs = (date?: string) => rpc<RunCard[]>('own_delivery_runs', { p_date: date ?? null })

export interface ReportRider {
  rider_id: string; name: string; assigned: number; delivered: number; partial: number; failed: number; on_hold: number; returned: number
  success_rate: number | null; average_attempts: number | null; collected: number | null; shortages: number | null; fees: number | null
}
export interface Report {
  from: string; to: string
  riders: ReportRider[]
  zones: Array<{ zone_id: string | null; zone: string; finished: number; delivered: number; success_rate: number | null }>
  days: Array<{ day: string; collected: number; handed_over: number; short_or_over: number }> | null
}
export const report = (from: string, to: string) => rpc<Report>('own_delivery_report', { p_from: from, p_to: to })

// ---------------------------------------------------------------- cash
export interface RiderBalance {
  rider_id: string; name: string; is_active: boolean; balance: number; collected_today: number; returns_with_rider: number; unpaid_fees: number
  last_handover: { at: string; received: number; difference: number } | null
}
export const riderBalances = () => rpc<RiderBalance[]>('rider_balances')
export interface HandoverPreview {
  cash_with_rider: number; fees_to_keep: number; expected: number; unpaid_fees: number; fee_mode: 'KEEP_FROM_CASH' | 'PAY_SEPARATELY'; returns: OwnParcel[]
}
export const handoverPreview = (riderId: string) => rpc<HandoverPreview>('rider_handover_preview', { p_rider: riderId })
export const receiveHandover = (riderId: string, received: number, returnedCodes: string[], note?: string) =>
  rpc<{ expected_cash: number; difference: number; fees_kept: number; balance_after: number; parcels_settled: number }>('receive_handover',
    { p_rider: riderId, p_received: received, p_returned_codes: returnedCodes, p_note: note ?? null })
export const adjustRiderCash = (riderId: string, amount: number, reason: string) =>
  rpc<{ balance: number }>('rider_cash_adjust', { p_rider: riderId, p_amount: amount, p_reason: reason })
export const payRiderFees = (riderId: string, amount: number, note?: string) =>
  rpc<{ unpaid_fees: number }>('rider_fee_pay', { p_rider: riderId, p_amount: amount, p_note: note ?? null })
export interface CashHistory {
  ledger: Array<{ id: string; at: string; kind: 'COLLECTED' | 'HANDED_OVER' | 'FEE_KEPT' | 'ADJUSTMENT'; amount: number; note: string | null; order_number: string | null; by: string | null }>
  handovers: Array<{ id: string; created_at: string; expected_cash: number; received_cash: number; difference: number; returns_expected: number; returns_received: number; note: string | null; received_by_name: string | null }>
  unpaid_fees: number
}
export const riderCashHistory = (riderId: string) => rpc<CashHistory>('rider_cash_history', { p_rider: riderId })

// ---------------------------------------------------------------- the rider app
export interface RiderParcel {
  shipment_id: string
  tracking_code: string
  order_number: string
  status: ParcelStatus
  customer_name: string
  phone: string
  address: string
  area: string | null
  district: string | null
  note: string | null
  items: Array<{ order_item_id: string; name: string; variant: string | null; quantity: number }>
  /** The one figure a rider sees: what to collect now. */
  collect: number
  label_printed?: boolean
  attempt_count: number
  max_attempts: number
  next_attempt_on: string | null
  calls: number
  approval: {
    id: string; kind: ApprovalKind; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'; note: string | null
    collect: number | null; items_back: Array<{ name: string; variant: string | null; quantity: number }> | null
    reason: Reason | null; date: string | null; created_at: string; decided_at: string | null
  } | null
}
export interface RiderDay {
  rider: { id: string; name: string }
  brand_name: string | null
  dispatch_phone: string | null
  proof_required: 'NONE' | 'PHOTO'
  parcels: RiderParcel[]
  counts: { out: number; delivered_today: number; returning: number }
  cash_with_you: number
  earnings_today: number | null
}
export const riderMyDay = () => rpc<RiderDay>('rider_my_day')
export const riderParcel = (ref: string) => rpc<RiderParcel>('rider_parcel', { p_ref: ref })
export type RiderResult = RiderParcel & { result: 'DONE' | 'PENDING_APPROVAL' | 'DUPLICATE' }
export const riderRecordOutcome = (shipmentId: string, p: OutcomeInput) => rpc<RiderResult>('rider_record_outcome', { p_shipment: shipmentId, p })
export const riderRequestApproval = (shipmentId: string, p: OutcomeInput & { kind?: ApprovalKind }) =>
  rpc<RiderResult>('rider_request_approval', { p_shipment: shipmentId, p })
export const riderCancelApproval = (approvalId: string) => rpc<RiderParcel>('rider_cancel_approval', { p_approval: approvalId })
export const riderLogCall = (shipmentId: string, outcome: 'ANSWERED' | 'NO_ANSWER' | 'BUSY' | 'SWITCHED_OFF' | 'WRONG_NUMBER' = 'ANSWERED') =>
  rpc<{ ok: boolean }>('rider_log_call', { p_shipment: shipmentId, p_outcome: outcome })
export const riderPartialPreview = (shipmentId: string, kept: Array<{ order_item_id: string; quantity: number }>) =>
  rpc<{ collect: number; units_back: number; units_kept: number }>('rider_partial_preview', { p_shipment: shipmentId, p_kept: kept })
export interface RiderCash {
  cash_with_you: number
  collected_today: number
  handed_over_today: number
  last_handover: { at: string; received: number } | null
  returns: Array<{ shipment_id: string; tracking_code: string; order_number: string; customer_name: string }>
  show_earnings: boolean
  earnings_today: number | null
  unpaid_fees: number | null
}
export const riderMyCash = () => rpc<RiderCash>('rider_my_cash')

const PROOF_BUCKET = 'delivery-proof'
/** A proof photo, kept privately in the business's own folder; returns the path saved with the attempt. */
export async function uploadProofPhoto(shipmentId: string, file: Blob): Promise<string> {
  const named = new File([file], `${shipmentId}-${Date.now()}.jpg`, { type: file.type || 'image/jpeg' })
  if (env.filesOnR2) return (await uploadFile(PROOF_BUCKET, 'proof', named)).path
  const path = `${merchantFolder()}/${shipmentId}/${named.name}`
  const { error } = await supabase.storage.from(PROOF_BUCKET).upload(path, named, { contentType: named.type })
  if (error) throw error
  return path
}
/** A five-minute link to a proof photo (staff with Own Delivery access). */
export async function proofPhotoUrl(path: string): Promise<string> {
  if (isR2Path(path)) return signedFileUrl(PROOF_BUCKET, path)
  const { data, error } = await supabase.storage.from(PROOF_BUCKET).createSignedUrl(path, 300)
  if (error) throw error
  return data.signedUrl
}

// ---------------------------------------------------------------- the public tracking page
export interface PublicParcel {
  code: string
  brand_name: string
  brand_logo: string | null
  store_name: string | null
  status: ParcelStatus
  order_stage: 'PACKING' | 'READY_TO_SHIP' | null
  steps: Array<{ status: ParcelStatus; at: string }>
  /** A day when on hold or failed; else the zone's delivery days ("1-2"). */
  expected: string | null
  amount_to_pay: number | null
  rider: { name: string; phone: string | null } | null
}
export const trackParcel = (code: string) => rpc<PublicParcel | null>('track_parcel', { p_code: code })

/** A Fullfilio Delivery booking made by mistake, still at the shop: cancelled so the order can go with another courier. */
export const cancelOwnDelivery = (orderId: string, reason: string) =>
  rpc<{ cancelled: boolean; shipment_id: string }>('order_cancel_own_delivery', { p_order: orderId, p_reason: reason })

/** Fullfilio Delivery parcels the shop can still take back: not yet out with a rider. */
export const OWN_CANCELLABLE = ['PENDING', 'BOOKED', 'PICKED_UP']

/**
 * Cancel the order's courier booking, any courier (SQL 47). Fullfilio Delivery is cancelled in full; Pathao, Steadfast,
 * RedX and the rest are cancelled in their own panel first (their connections have no cancel), then removed here.
 */
export const cancelDelivery = (orderId: string, reason: string, cancelledWithCourier: boolean) =>
  rpc<{ cancelled: boolean; kind: 'OWN' | 'COURIER'; courier?: string }>('order_cancel_delivery',
    { p_order: orderId, p_reason: reason, p_cancelled_with_courier: cancelledWithCourier })
