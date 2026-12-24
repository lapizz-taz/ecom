import { describe, expect, it } from 'vitest'
import { cleanCard, quote } from './rate-card'

// The same cases as supabase/tests/db/courier-rate-card.test.ts, so the preview on screen matches what is recorded.
const card = {
  on: true, base_kg: 1,
  zones: { dhaka: { charge: 60, per_kg: 15 }, outside: { charge: 120, per_kg: 20 } },
  other: { charge: 100, per_kg: 20 },
  discount: { type: 'PERCENT' as const, value: 10 },
  return: { type: 'PERCENT' as const, value: 50 },
}

describe('courier rate card', () => {
  it('works out delivery and return like the database', () => {
    expect(quote(card, 'dhaka', null)).toEqual({ delivery: 54, ret: 27, extraKg: 0 })
    expect(quote(card, 'outside', 2.3)).toEqual({ delivery: 144, ret: 72, extraKg: 2 })
    expect(quote(card, 'hills', null)).toEqual({ delivery: 90, ret: 45, extraKg: 0 })
    expect(quote({ zones: { z: { charge: 70 } }, discount: { type: 'FLAT', value: 10 }, return: { type: 'NONE' } }, 'z', null)).toMatchObject({ delivery: 60, ret: 0 })
    expect(quote({ zones: { z: { charge: 70 } }, return: { type: 'SAME' } }, 'z', 1)).toMatchObject({ delivery: 70, ret: 70 })
    expect(quote({ zones: {} }, 'z', 1)).toBeNull()
  })
  it('saves without empty rows', () => {
    expect(cleanCard({ on: true, zones: { a: { charge: null }, b: { charge: 60 } }, other: { charge: null } }))
      .toEqual({ on: true, zones: { b: { charge: 60 } }, other: undefined, base_kg: 1, discount: { type: 'NONE' }, return: { type: 'NONE' } })
  })
})
