import { describe, expect, it } from 'vitest'
import { finderQuery } from './order-status-finder'

describe('send order status: what was typed', () => {
  it('reads a pasted phone number as its local digits', () => {
    expect(finderQuery('+880 1711-000001')).toBe('01711000001')
    expect(finderQuery('8801711000001')).toBe('01711000001')
    expect(finderQuery('00880 1711 000001')).toBe('01711000001')
    expect(finderQuery(' 01711 000 001 ')).toBe('01711000001')
  })
  it('leaves an invoice number as it is', () => {
    expect(finderQuery('1046')).toBe('1046')
    expect(finderQuery('ATH-1000')).toBe('ATH-1000')
    expect(finderQuery(' 1046-E1 ')).toBe('1046-E1')
  })
})
