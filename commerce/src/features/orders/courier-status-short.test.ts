import { describe, expect, it } from 'vitest'
import { courierStatusShort, parcelShown } from './courier-journey'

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

describe('parcelShown: the order wins when it is further on than the parcel record', () => {
  it('a parcel received back at the shop reads Returned, not the courier\'s old "Pending"', () => {
    const shown = parcelShown('RETURNED', 'PENDING', 'Pending')
    expect(shown).toEqual({ status: 'RETURNED', courierStatus: null })
    expect(courierStatusShort(shown.status, shown.courierStatus)?.label).toBe('Returned')
  })
  it('the courier\'s own return words stay when the parcel itself says returned', () => {
    expect(parcelShown('RETURNED', 'RETURNED', 'Paid Return')).toEqual({ status: 'RETURNED', courierStatus: 'Paid Return' })
  })
  it('returning, delivered and partly delivered orders the courier never caught up with', () => {
    expect(parcelShown('RETURNING', 'IN_TRANSIT', 'In Transit').status).toBe('RETURNING')
    expect(parcelShown('DELIVERED', 'PENDING', 'Pending').status).toBe('DELIVERED')
    expect(parcelShown('PARTIALLY_DELIVERED', 'OUT_FOR_DELIVERY', null).status).toBe('PARTIALLY_DELIVERED')
  })
  it('otherwise the parcel and the courier\'s words, and Lost always wins', () => {
    expect(parcelShown('SHIPPED', 'IN_TRANSIT', 'At Sorting Hub')).toEqual({ status: 'IN_TRANSIT', courierStatus: 'At Sorting Hub' })
    expect(parcelShown('RETURNED', 'CANCELLED', null).status).toBe('CANCELLED')
    expect(parcelShown('LOST', 'IN_TRANSIT', 'In Transit')).toEqual({ status: 'LOST', courierStatus: null })
  })
})
