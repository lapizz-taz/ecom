import { describe, expect, it } from 'vitest'
import { numberingMode, orderNumberSample } from './advanced-settings'

describe('order number settings', () => {
  it('numbers orders as they come in unless "when approved" was saved', () => {
    expect(numberingMode(undefined)).toBe('ARRIVAL')
    expect(numberingMode('ARRIVAL')).toBe('ARRIVAL')
    expect(numberingMode('APPROVAL')).toBe('APPROVAL')
    expect(numberingMode('approval')).toBe('APPROVAL')
  })

  it('shows the first numbers with the prefix', () => {
    expect(orderNumberSample('', 1000)).toBe('1000, 1001, …')
    expect(orderNumberSample('ATH', 5000)).toBe('ATH-5000, ATH-5001, …')
    expect(orderNumberSample('', 0)).toBe('1000, 1001, …')
  })
})
