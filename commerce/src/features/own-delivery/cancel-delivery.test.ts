import { describe, expect, it } from 'vitest'
import { deliveryChange, ownBookingCancellable } from './cancel-delivery'

describe('Change delivery method', () => {
  it('offers it for Fullfilio Delivery still at the shop, and for an order no courier has yet', () => {
    expect(deliveryChange('READY_TO_SHIP', { provider: 'own', status: 'BOOKED', tracking_number: 'FFABCDEFGH' })).toBe('own')
    expect(deliveryChange('CONFIRMED', null)).toBe('none')
    expect(deliveryChange('PACKING', { provider: 'pathao', status: 'PENDING', tracking_number: null })).toBe('none')
  })
  it('not once a courier has the parcel, a rider is out with it, or the order is past booking', () => {
    expect(deliveryChange('READY_TO_SHIP', { provider: 'pathao', status: 'BOOKED', tracking_number: 'DT1234' })).toBeNull()
    expect(deliveryChange('READY_TO_SHIP', { provider: 'own', status: 'OUT_FOR_DELIVERY', tracking_number: 'FFABCDEFGH' })).toBeNull()
    expect(deliveryChange('SHIPPED', { provider: 'own', status: 'PICKED_UP', tracking_number: 'FFABCDEFGH' })).toBeNull()
    expect(deliveryChange('DELIVERED', null)).toBeNull()
  })
  it('Cancel Fullfilio Delivery only for the own courier before it is out', () => {
    expect(ownBookingCancellable({ provider: 'own', status: 'PICKED_UP' })).toBe(true)
    expect(ownBookingCancellable({ provider: 'steadfast', status: 'BOOKED' })).toBe(false)
  })
})
