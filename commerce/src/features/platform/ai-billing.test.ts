import { describe, expect, it } from 'vitest'
import { holdLength } from './ai-billing'

describe('how long a hold lasted (Super Admin → Pages Meta paused)', () => {
  it('minutes from the first refusal to the first message that went through; open or unseen ends say so', () => {
    expect(holdLength({ started_at: '2026-12-11T13:49:00Z', ended_at: '2026-12-11T14:07:00Z', ended_by: 'SENT' })).toBe('18 min')
    expect(holdLength({ started_at: '2026-12-11T13:49:00Z', ended_at: '2026-12-11T16:49:00Z', ended_by: 'SENT' })).toBe('3 h')
    expect(holdLength({ started_at: '2026-12-11T13:49:00Z', ended_at: null, ended_by: null })).toBe('still paused')
    expect(holdLength({ started_at: '2026-12-11T13:49:00Z', ended_at: '2026-12-11T13:52:00Z', ended_by: 'UNKNOWN' })).toBe('end not seen')
  })
})
