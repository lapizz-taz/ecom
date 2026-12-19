import { describe, expect, it } from 'vitest'
import { preferredCourier } from './book-courier-dialog'

describe('preferred courier (Settings → Delivery)', () => {
  const connected = [{ id: 'steadfast' }, { id: 'pathao' }]
  it('starts the booking window on the preferred courier when it can book', () => {
    expect(preferredCourier({ couriers: { default_courier_id: 'pathao' } }, connected)).toBe('pathao')
  })
  it('ignores a courier that is no longer connected, or none chosen', () => {
    expect(preferredCourier({ couriers: { default_courier_id: 'redx' } }, connected)).toBeUndefined()
    expect(preferredCourier({ couriers: { default_courier_id: null } }, connected)).toBeUndefined()
    expect(preferredCourier(undefined, connected)).toBeUndefined()
  })
})
