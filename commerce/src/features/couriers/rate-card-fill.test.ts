import { describe, expect, it } from 'vitest'
import { fillFromCourier } from './rate-card'

describe('filling the charges from the courier', () => {
  it('takes zone prices and COD from Pathao and the return charge from the invoices', () => {
    const r = fillFromCourier({ on: false, discount: { type: 'FLAT', value: 5 } }, null,
      { supported: true, base_kg: 1, cod_percent: 1, zones: { z1: { charge: 60, per_kg: 15 }, other: { charge: 110, per_kg: 20 }, z2: { error: 'Pathao: no city matches "X"' } } },
      { parcels: 40, zones: { z1: { charge: 65, parcels: 30 } }, cod_percent: 0.9, return: { type: 'PERCENT', value: 50, parcels: 6 } })
    expect(r.card).toMatchObject({ on: true, base_kg: 1, discount: { type: 'NONE' }, zones: { z1: { charge: 60, per_kg: 15 } }, other: { charge: 110, per_kg: 20 }, return: { type: 'PERCENT', value: 50 } })
    expect(r.cod).toBe(1)
    expect(r.from).toEqual(["Pathao's price list (2 places)", '40 parcels on its invoices'])
    expect(r.missing).toHaveLength(1)
  })

  it('uses only the invoices when there is no price list, and keeps what nothing gives', () => {
    const r = fillFromCourier({ zones: { z9: { charge: 99, per_kg: 9 } } }, 2, { supported: false },
      { parcels: 3, zones: { z1: { charge: 70, parcels: 3 } }, cod_percent: '1.25', return: { type: 'SAME', parcels: 1 } })
    expect(r.card.zones).toEqual({ z9: { charge: 99, per_kg: 9 }, z1: { charge: 70 } })
    expect(r.cod).toBe(1.25)
    expect(r.card.return).toEqual({ type: 'SAME', value: null })
  })

  it('changes nothing when neither has anything', () => {
    const r = fillFromCourier({ on: true }, 1, null, { parcels: 0 })
    expect(r.from).toEqual([])
    expect(r.cod).toBe(1)
  })
})
