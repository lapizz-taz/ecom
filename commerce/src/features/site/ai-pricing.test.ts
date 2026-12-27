import { describe, expect, it } from 'vitest'
import { addonSaving } from './ai-pricing'

describe('addonSaving', () => {
  it('gives the add-on discount against the same plan on its own', () => {
    expect(addonSaving(4000, 5000)).toBe(20)
    expect(addonSaving(5600, 7000)).toBe(20)
  })

  it('says nothing when the add-on is not cheaper or the plan is unknown', () => {
    expect(addonSaving(5000, 5000)).toBe(0)
    expect(addonSaving(6000, 5000)).toBe(0)
    expect(addonSaving(4000, undefined)).toBe(0)
    expect(addonSaving(4000, 0)).toBe(0)
  })
})
