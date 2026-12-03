import { describe, expect, it } from 'vitest'
import { isFullPhone } from './order-search'

// Search shows web orders only for a customer's whole mobile number (3 Dec 2026).
describe('isFullPhone', () => {
  it('a whole mobile number, written any usual way', () => {
    for (const q of ['01601066882', '+8801601066882', '8801601066882', '01601-066882', ' 01601 066882 ', '০১৬০১০৬৬৮৮২']) expect(isFullPhone(q)).toBe(true)
  })
  it('not part of a number, an invoice, a name or a tracking ID', () => {
    for (const q of ['0160106688', '016010668821', '1000', 'W10003', 'Mahi', 'DA011226KYU7FY', '01201066882']) expect(isFullPhone(q)).toBe(false)
  })
})
