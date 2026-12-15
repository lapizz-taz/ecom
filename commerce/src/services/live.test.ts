import { describe, expect, it } from 'vitest'
import { periodText } from '@/pages/admin/ads-hub'
import { adWarning, type LosingAd } from './live'

const ad = (p: Partial<LosingAd>): LosingAd => ({
  key: '8201', level: 'AD', name: 'Ring reel', campaign_name: 'Eid rings', platform: 'META', spend: 2000, spend_settled: 1600, orders: 10, settled: 8,
  delivered: 5, returned: 3, cancelled: 0, in_progress: 2, revenue: 5000, cogs: 2000, courier_cost: 900, profit: -3200, return_rate: 37.5, kind: 'LOSS', ...p,
})
const taka = (n: number) => `৳${n.toLocaleString('en-US')}`

describe('the warning for an ad', () => {
  it('says how many came back and what was lost, like the owner\'s example', () => {
    expect(adWarning(ad({ return_rate: 40 }), 'in the last 7 days', taka)).toBe('40% of its finished orders came back; you lost ৳3,200 on it in the last 7 days.')
    expect(adWarning(ad({ return_rate: null }), 'today', taka)).toBe('You lost ৳3,200 on it today.')
  })
  it('an ad still in profit with many returns is a softer warning', () => {
    expect(adWarning(ad({ kind: 'HIGH_RETURNS', profit: 500, return_rate: 33.3 }), 'in the last 30 days', taka))
      .toBe('33% of its finished orders came back. Still in profit in the last 30 days, but returns are eating it.')
  })
})

describe('the period in words', () => {
  const today = new Date(2026, 11, 15)
  it('a range ending today counts its days', () => {
    expect(periodText('2026-12-09', '2026-12-15', today)).toBe('in the last 7 days')
    expect(periodText('2026-12-15', '2026-12-15', today)).toBe('today')
  })
  it('an older range gives its dates', () => {
    expect(periodText('2026-11-01', '2026-11-30', today)).toMatch(/^between .+ and .+$/)
  })
})
