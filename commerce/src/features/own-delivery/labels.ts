import type { BadgeVariant } from '@/components/ui/badge'
import type { ApprovalKind, FeeOutcome, ParcelStatus, Reason, Vehicle } from '@/services/own-delivery'

/** What each parcel status is called in Own Delivery's screens. */
export const PARCEL_STATUS: Record<ParcelStatus, { label: string; variant: BadgeVariant }> = {
  PENDING: { label: 'Waiting', variant: 'neutral' },
  BOOKED: { label: 'Booked', variant: 'neutral' },
  PICKED_UP: { label: 'Picked up', variant: 'info' },
  IN_TRANSIT: { label: 'In transit', variant: 'info' },
  OUT_FOR_DELIVERY: { label: 'Out for delivery', variant: 'info' },
  DELIVERED: { label: 'Delivered', variant: 'success' },
  PARTIALLY_DELIVERED: { label: 'Partial', variant: 'success' },
  ON_HOLD: { label: 'On hold', variant: 'warning' },
  FAILED: { label: 'Failed attempt', variant: 'warning' },
  RETURNING: { label: 'RTS', variant: 'danger' },
  RETURNED: { label: 'Returned', variant: 'neutral' },
  CANCELLED: { label: 'Cancelled', variant: 'neutral' },
}

/** The stage filter on the Parcels page, in the order a parcel moves. */
export const STAGES: Array<{ value: string; label: string }> = [
  { value: '', label: 'All' },
  { value: 'PACKED', label: 'Packed' },
  { value: 'READY_TO_SHIP', label: 'Ready to ship' },
  { value: 'BOOKED', label: 'Booked' },
  { value: 'PICKED_UP', label: 'Picked up' },
  { value: 'IN_TRANSIT', label: 'In transit' },
  { value: 'OUT_FOR_DELIVERY', label: 'Out for delivery' },
  { value: 'DELIVERED', label: 'Delivered' },
  { value: 'PARTIAL', label: 'Partial' },
  { value: 'RTS', label: 'RTS' },
  { value: 'RETURNED', label: 'Returned' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'ON_HOLD', label: 'On hold' },
  { value: 'FAILED', label: 'Failed attempt' },
]

export const REASONS: Record<Reason, string> = {
  CUSTOMER_REFUSED: 'Customer refused',
  NOT_REACHABLE: 'Not reachable',
  PHONE_OFF: 'Phone off',
  WRONG_ADDRESS: 'Wrong address',
  ASKED_LATER_DATE: 'Asked for a later date',
  NO_MONEY: 'No money',
  DAMAGED: 'Damaged',
  OTHER: 'Other',
}

export const APPROVAL_KINDS: Record<ApprovalKind, { label: string; hint: string }> = {
  PARTIAL: { label: 'Partial delivery', hint: 'The customer keeps some items and pays less' },
  AMOUNT_CHANGE: { label: 'Different amount', hint: 'The rider collects a different amount than due' },
  CHARGE_CHANGE: { label: 'Different refusal charge', hint: 'A paid return collects another charge' },
  REFUSAL_RETURN: { label: 'Refusal', hint: 'The customer refuses the parcel' },
  RESCHEDULE: { label: 'Reschedule', hint: 'The customer asks for another day' },
}

export const FEE_OUTCOMES: Record<FeeOutcome, string> = {
  DELIVERED: 'Delivered',
  PARTIAL: 'Partial delivery',
  PAID_RETURN: 'Paid return',
  UNPAID_RETURN: 'Unpaid return',
  FAILED_ATTEMPT: 'Failed attempt',
  PICKUP: 'Pickup',
}

export const VEHICLES: Record<Vehicle, string> = { BIKE: 'Motorbike', CYCLE: 'Bicycle', FOOT: 'On foot', VAN: 'Van' }

export const ATTEMPT_OUTCOMES: Record<string, string> = {
  DELIVERED: 'Delivered', PARTIAL: 'Partly delivered', FAILED: 'Failed attempt', ON_HOLD: 'On hold', RETURN: 'Refused',
}

export const CASH_KINDS: Record<string, string> = {
  COLLECTED: 'Collected', HANDED_OVER: 'Handed over', FEE_KEPT: 'Fees kept', ADJUSTMENT: 'Adjustment',
}
