import { describe, expect, it } from 'vitest'
import type { MyDay } from '@/services/hr'
import { breakMinutesToday, dayState } from './my-day'

const at = (hm: string) => `2026-12-06T${hm}:00Z`
const day = (record: Partial<NonNullable<MyDay['record']>> | null, breaks: MyDay['breaks'] = []): MyDay => ({
  date: '2026-12-06', tz: 'UTC', now: at('12:00'), work_day: true, self_check_in: true, shift: null, break_minutes: 0, scheduled_end: null,
  rules: { require_check_in: true, block_during_breaks: true, auto_break: false, auto_break_after: 0, idle_warning_at: 0, max_break_minutes: 60, auto_checkout: false },
  gate: null, breaks, record: record as MyDay['record'],
})

describe('the day on the dashboard', () => {
  it('knows where the day stands', () => {
    expect(dayState(day(null))).toBe('out')
    // A day HR marked (leave) without a check-in is still "not checked in" for the actions.
    expect(dayState(day({ status: 'LEAVE', check_in_at: null, check_out_at: null }))).toBe('out')
    expect(dayState(day({ check_in_at: at('10:00'), check_out_at: null }))).toBe('working')
    expect(dayState(day({ check_in_at: at('10:00'), check_out_at: null }, [{ id: 'b', kind: 'MANUAL', started_at: at('11:00'), ended_at: null }]))).toBe('break')
    expect(dayState(day({ check_in_at: at('10:00'), check_out_at: at('11:30') }))).toBe('done')
  })

  it('counts the breaks, the open one up to now and the time away before checking in again', () => {
    const d = day({ check_in_at: at('10:00'), check_out_at: null }, [
      { id: 'away', kind: 'MANUAL', started_at: at('11:00'), ended_at: at('11:30') },
      { id: 'open', kind: 'MANUAL', started_at: at('11:50'), ended_at: null },
    ])
    expect(breakMinutesToday(d, Date.parse(at('12:00')))).toBe(40)
    expect(breakMinutesToday(day(null), Date.parse(at('12:00')))).toBe(0)
  })
})
