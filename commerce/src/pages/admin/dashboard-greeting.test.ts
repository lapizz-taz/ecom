import { describe, expect, it } from 'vitest'
import { greeting } from './dashboard'

describe('the dashboard greeting (Dhaka time, first name)', () => {
  it('names the part of the day in Dhaka and the first name only', () => {
    expect(greeting('Tazul Islam', new Date('2026-12-14T03:00:00Z'))).toBe('Good morning, Tazul') // 09:00 in Dhaka
    expect(greeting('Tazul Islam', new Date('2026-12-14T08:30:00Z'))).toBe('Good afternoon, Tazul') // 14:30
    expect(greeting('Tazul Islam', new Date('2026-12-14T14:00:00Z'))).toBe('Good evening, Tazul') // 20:00
  })
  it('an e-mail or no name gives the greeting alone', () => {
    expect(greeting('owner@example.com', new Date('2026-12-14T03:00:00Z'))).toBe('Good morning')
    expect(greeting(null, new Date('2026-12-14T14:00:00Z'))).toBe('Good evening')
  })
})
