import { describe, expect, it } from 'vitest'
import { type BookResult, type BusinessInfo, hoursText, runServiceTool, serviceNote, servicesText, takesBookings } from './services.ts'
import { bdMobile, toolsFor, writtenByCustomer } from './tools.ts'
import type { AiContext, AiMessage, ToolEnv } from './types.ts'

const business = (over: Partial<BusinessInfo> = {}): BusinessInfo => ({
  type: 'SERVICE', hours: { sat: ['10:00', '20:00'], sun: ['10:00', '20:00'], mon: ['10:00', '20:00'], tue: ['10:00', '20:00'], wed: ['10:00', '20:00'], thu: ['10:00', '18:00'] },
  slot_minutes: 30, notice_minutes: 60, days_ahead: 30, auto_confirm: false, allow_cancel: true, allow_reschedule: false, change_notice_hours: 2, note: null,
  today: '2026-12-09', weekday: 'wed', now: '14:05',
  services: [{ service_id: 's1', name: 'Hair cut', description: 'Wash and cut', minutes: 30, price: 300 }, { service_id: 's2', name: 'Facial', description: null, minutes: 90, price: null }],
  ...over,
})
const said = (body: string): AiMessage => ({ id: 'm1', direction: 'IN', body, attachments: [], transcript: null, created_at: '2026-12-09T08:00:00Z', auto_kind: null, staff: false })
const ctx = (b: BusinessInfo | null, messages: AiMessage[] = []) => ({ business: b, messages } as unknown as AiContext)
const help = { mobile: bdMobile, written: writtenByCustomer }

describe('a store that sells services', () => {
  it('the booking tools exist only for a store that takes bookings', () => {
    expect(takesBookings(ctx(null))).toBe(false)
    expect(takesBookings(ctx(business({ services: [] })))).toBe(false)
    expect(toolsFor(ctx(null)).some((t) => t.name === 'book_service')).toBe(false)
    const names = toolsFor(ctx(business())).map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['check_availability', 'book_service', 'my_bookings', 'change_booking', 'get_product']))
  })

  it('the agent is told the services, the hours and the rules, in the store\'s own terms', () => {
    expect(hoursText(business().hours)).toBe('Saturday to Wednesday 10:00–20:00; Thursday 10:00–18:00; closed Friday')
    const text = servicesText(business())
    expect(text).toContain('Today is 2026-12-09 (Wednesday), the time now is 14:05')
    expect(text).toContain('- Hair cut (service_id s1): 30 minutes, ৳300. Wash and cut')
    expect(text).toContain('- Facial (service_id s2): 1 h 30 min, price: not set, the team tells it')
    expect(text).toContain('the team will confirm it. Do not call it confirmed')
    expect(text).toContain('only the team moves a booking: hand over; you may cancel one, up to 2 hours before it')
    expect(text).toContain('never ask for a delivery address')
    expect(servicesText(business({ auto_confirm: true }))).toContain('tell them the booking is confirmed')
    expect(servicesText(null)).toBe('')
    expect(servicesText(business({ services: [] }))).toBe('')
  })

  it('a booking needs a real service, a day, a time, and the name and number the customer wrote', async () => {
    const calls: string[] = []
    const env = {
      slots: async (_s: string, day: string) => ({ day, free: ['15:00', '15:30', '16:00'] }),
      book: async (service: string, local: string, name: string, phone: string): Promise<BookResult> => {
        calls.push(`${service}|${local}|${name}|${phone}`)
        return local.endsWith('15:00') ? { ok: false, reason: 'FULL', why: 'that time is already taken', free: ['15:30', '16:00'] }
          : { ok: true, booking: { id: 'b1', number: 1001, service: 'Hair cut', day: '2026-12-10', time: '15:30', status: 'PENDING' } }
      },
    } as unknown as ToolEnv
    const deps = { context: ctx(business(), [said('Ami Karim, 01711000222, kal 3 tay hair cut')]), env }
    const state: { booked?: unknown } = {}

    expect(await runServiceTool('get_product', {}, deps, state, help)).toBeUndefined()
    expect(await runServiceTool('check_availability', { service_id: 'nope', date: '2026-12-10' }, deps, state, help)).toMatchObject({ error: expect.stringContaining('not one of the store\'s services') })
    expect(await runServiceTool('check_availability', { service_id: 's1', date: 'kal' }, deps, state, help)).toMatchObject({ error: 'Give the day as YYYY-MM-DD.' })
    expect(await runServiceTool('check_availability', { service_id: 's1', date: '2026-12-10' }, deps, state, help)).toMatchObject({ service: 'Hair cut', free: ['15:00', '15:30', '16:00'] })

    // A name the customer never wrote (the profile's) and a bad number: asked for, nothing booked.
    const missing = await runServiceTool('book_service', { service_id: 's1', date: '2026-12-10', time: '15:00', customer_name: 'Facebook User', phone: '12345' }, deps, state, help)
    expect(missing?.missing).toEqual(['the customer\'s name (ask them to write it)', 'a valid 11-digit mobile number starting with 01'])
    expect(calls).toEqual([])

    // The time is taken: the free times come back, to offer.
    const full = await runServiceTool('book_service', { service_id: 's1', date: '2026-12-10', time: '3:00'.replace('3', '15'), customer_name: 'Karim', phone: '+880 1711-000222' }, deps, state, help)
    expect(full).toMatchObject({ booked: false, reason: 'FULL', free_times_that_day: ['15:30', '16:00'] })
    expect(serviceNote('book_service', {}, full!)).toBe('Not booked: that time is already taken')

    const ok = await runServiceTool('book_service', { service_id: 's1', date: '2026-12-10', time: '15.30', customer_name: 'Karim', phone: '01711000222' }, deps, state, help)
    expect(ok).toMatchObject({ booked: true, booking_number: 1001, day: '2026-12-10', time: '15:30', status: 'PENDING', price: 300 })
    expect(String(ok?.advice)).toContain('the team will confirm it')
    expect(calls[1]).toBe('s1|2026-12-10 15:30|Karim|01711000222')
    expect(state.booked).toMatchObject({ id: 'b1' })
    expect(serviceNote('book_service', {}, ok!)).toBe('Booked Hair cut on 2026-12-10 at 15:30, booking 1001 (pending)')
  })

  it('a change the store keeps for its team, or one that is too late, is said so', async () => {
    const env = {
      bookings: async () => [{ id: 'b1', number: 1001, service: 'Hair cut', day: '2026-12-10', time: '15:30', status: 'PENDING' }],
      changeBooking: async (_id: string, action: string): Promise<BookResult> => (action === 'RESCHEDULE' ? { ok: false, reason: 'TEAM_ONLY' } : { ok: false, reason: 'TOO_LATE', notice_hours: 2 }),
    } as unknown as ToolEnv
    const deps = { context: ctx(business()), env }
    const mine = await runServiceTool('my_bookings', {}, deps, {}, help)
    expect(mine).toMatchObject({ found: 1, bookings: [{ booking_id: 'b1', number: 1001 }] })
    expect(await runServiceTool('change_booking', { booking_id: 'b1', action: 'RESCHEDULE' }, deps, {}, help)).toMatchObject({ missing: ['the new day and time'] })
    expect((await runServiceTool('change_booking', { booking_id: 'b1', action: 'RESCHEDULE', date: '2026-12-11', time: '11:00' }, deps, {}, help))?.why).toContain('only the team')
    const late = await runServiceTool('change_booking', { booking_id: 'b1', action: 'CANCEL' }, deps, {}, help)
    expect(late?.why).toContain('2 hours of notice')
    expect(serviceNote('change_booking', {}, late!)).toContain('Not changed')
    // A store that takes no bookings: the tool says so.
    expect(await runServiceTool('my_bookings', {}, { context: ctx(null), env }, {}, help)).toMatchObject({ error: 'This store does not take bookings.' })
  })
})

describe('the business\'s contact details', () => {
  it('are told only when set', async () => {
    const { contactText } = await import('./services.ts')
    expect(contactText(null)).toBe('')
    expect(contactText({})).toBe('')
    expect(contactText({ phone: '01711000000', website: 'https://shop.example' })).toContain('Website: https://shop.example\nPhone: 01711000000')
  })
})
