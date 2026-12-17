import { describe, expect, it } from 'vitest'
import { courierStatusShort } from './courier-journey'

describe('courierStatusShort', () => {
  it("says the courier's own status in short", () => {
    expect(courierStatusShort('BOOKED', 'pickup_requested')?.label).toBe('Pickup requested')
    expect(courierStatusShort('BOOKED', 'assigned-for-pickup')?.label).toBe('Assigned for pickup')
    expect(courierStatusShort('IN_TRANSIT', 'at_the_sorting_hub')?.label).toBe('At sorting hub')
    expect(courierStatusShort('IN_TRANSIT', 'received_at_last_mile_hub')?.label).toBe('At last mile hub')
    expect(courierStatusShort('ON_HOLD', 'pickup_failed')?.label).toBe('Pickup failed')
    expect(courierStatusShort('DELIVERED', 'delivered')?.label).toBe('Delivered')
    expect(courierStatusShort('BOOKED', 'Pickup Requested')?.label).toBe('Pickup requested')
    expect(courierStatusShort('IN_TRANSIT', 'agent-area-change')?.label).toBe('Agent area change')
  })
  it('falls back to our status: booked reads Pending, never Not booked', () => {
    expect(courierStatusShort('BOOKED')?.label).toBe('Pending')
    expect(courierStatusShort('PENDING')?.label).toBe('Pending')
    expect(courierStatusShort('DELIVERED', null)).toMatchObject({ label: 'Delivered', tone: 'bg-emerald-500' })
    expect(courierStatusShort(null, 'delivered')).toBeNull()
    // An order marked Lost reads Lost, whatever the courier last said.
    expect(courierStatusShort('LOST', 'in_transit')).toMatchObject({ label: 'Lost', tone: 'bg-red-600' })
  })
})
