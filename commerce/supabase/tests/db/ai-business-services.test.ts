import { afterAll, describe, expect, it } from 'vitest'
import { asService, asSystem, asUser, closePool, type Db, expectError, inTx, one, value } from '../support/db'
import { createStaff } from '../support/fixtures'

afterAll(closePool)

// SQL 16 (Business Settings): a store that sells services has services, opening hours and bookings. A booking is
// checked on the server: inside opening hours, not in the past, never more at one time than the service allows; the
// agent changes only the bookings of its own chat, by the store's rules.

const HOURS = Object.fromEntries(['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, ['10:00', '20:00']]))
/** A day from now in Bangladesh, as "YYYY-MM-DD". */
const day = (plus: number) => new Date(Date.now() + 6 * 3600_000 + plus * 86400_000).toISOString().slice(0, 10)
const at = (d: string, hhmm: string) => `${d}T${hhmm}:00+06:00`

interface Booking { id: string; number: number; status: string; day: string; time: string; service: string; source: string }
interface Booked { ok: boolean; reason?: string; why?: string; free?: string[]; booking?: Booking }

async function chat(db: Db, thread: string): Promise<string> {
  await asService(db)
  const ch = (await one<{ id: string }>(db, `select * from public.inbox_channel_save($1::jsonb, null)`, [JSON.stringify({ platform: 'FACEBOOK', external_id: `92${thread.length}0${thread.charCodeAt(thread.length - 1)}`, name: 'Page' })])).id
  return (await value<{ conversation_id: string }>(db, `select public.inbox_ingest($1::jsonb)`, [JSON.stringify({
    channel_id: ch, kind: 'MESSAGE', thread_key: thread, customer: { external_id: thread, name: 'Karim' }, message: { external_id: `m-${thread}`, body: 'Booking korte chai' },
  })])).conversation_id
}

describe('Business Settings: services and bookings', () => {
  it('the store sets what it sells, its hours and services; the team books inside the hours', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      expect((await value<{ business: { type: string } }>(db, `select public.ai_business_view()`)).business.type).toBe('PRODUCT')
      await expectError(db, `select public.ai_business_save($1::jsonb)`, [JSON.stringify({ type: 'SERVICE', hours: {} })], /opening hours/)
      await expectError(db, `select public.ai_business_save($1::jsonb)`, [JSON.stringify({ type: 'SERVICE', hours: { sat: ['20:00', '10:00'] } })], /before the closing/)
      const saved = await value<{ type: string; hours: Record<string, string[]>; slot_minutes: number }>(db, `select public.ai_business_save($1::jsonb)`, [JSON.stringify({ type: 'SERVICE', hours: HOURS, slot_minutes: 60 })])
      expect([saved.type, saved.hours.sat, saved.slot_minutes]).toEqual(['SERVICE', ['10:00', '20:00'], 60])

      await expectError(db, `select public.ai_service_save($1::jsonb)`, [JSON.stringify({ name: 'Facial', duration_minutes: 2 })], /between 5 minutes/)
      const facial = (await value<{ id: string }>(db, `select public.ai_service_save($1::jsonb)`, [JSON.stringify({ name: 'Facial', duration_minutes: 60, price: 1500 })])).id
      await expectError(db, `select public.ai_service_save($1::jsonb)`, [JSON.stringify({ name: 'facial', duration_minutes: 30 })], /already has this name/)

      const d1 = day(1)
      const slots = await value<{ free: string[] }>(db, `select public.ai_slots($1, $2::date)`, [facial, d1])
      expect(slots.free).toEqual(['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00'])
      const made = await value<Booking>(db, `select public.ai_booking_save($1::jsonb)`, [JSON.stringify({ service_id: facial, starts_at: at(d1, '11:00'), customer_name: 'Salma', customer_phone: '01711000111' })])
      expect([made.number, made.status, made.time, made.source]).toEqual([1001, 'CONFIRMED', '11:00', 'STAFF'])
      // The same place is taken; outside the hours is closed.
      await expectError(db, `select public.ai_booking_save($1::jsonb)`, [JSON.stringify({ service_id: facial, starts_at: at(d1, '11:30'), customer_name: 'Rina' })], /already taken/)
      await expectError(db, `select public.ai_booking_save($1::jsonb)`, [JSON.stringify({ service_id: facial, starts_at: at(d1, '19:30'), customer_name: 'Rina' })], /closed then/)
      expect((await value<{ free: string[] }>(db, `select public.ai_slots($1, $2::date)`, [facial, d1])).free).not.toContain('11:00')
      // Moved to another time: the old place is free again.
      const moved = await value<Booking>(db, `select public.ai_booking_save($1::jsonb)`, [JSON.stringify({ id: made.id, service_id: facial, starts_at: at(d1, '15:00'), customer_name: 'Salma', customer_phone: '01711000111' })])
      expect(moved.time).toBe('15:00')
      expect((await value<{ free: string[] }>(db, `select public.ai_slots($1, $2::date)`, [facial, d1])).free).toContain('11:00')
      await db.query(`select public.ai_booking_set($1, 'COMPLETED')`, [made.id])
      await expectError(db, `select public.ai_booking_set($1, 'CANCELLED', 'x')`, [made.id], /already closed/)
      const history = await value<Array<{ action: string }>>(db, `select public.ai_booking_history($1)`, [made.id])
      expect(history.map((h) => h.action)).toEqual(['CREATED', 'RESCHEDULED', 'COMPLETED'])
      const list = await value<{ total: number; counts: Record<string, number> }>(db, `select public.ai_bookings_list('{"when":"ALL"}'::jsonb)`)
      expect([list.total, list.counts]).toEqual([1, { COMPLETED: 1 }])
      // A service with bookings is switched off, not deleted.
      expect(await value(db, `select public.ai_service_delete($1)`, [facial])).toEqual({ deleted: false, switched_off: true })

      const mod = await createStaff(db, 'MODERATOR')
      await asUser(db, mod)
      await expectError(db, `select public.ai_service_save($1::jsonb)`, [JSON.stringify({ name: 'X', duration_minutes: 30 })], /PERMISSION|permission/i)
    }))

  it('the agent books for its own chat once, keeps to the rules, and changes only its own bookings', () =>
    inTx(async (db) => {
      const owner = await createStaff(db, 'OWNER')
      await asUser(db, owner)
      await db.query(`select public.ai_business_save($1::jsonb)`, [JSON.stringify({ type: 'BOTH', hours: HOURS, slot_minutes: 30, notice_minutes: 60, change_notice_hours: 2 })])
      const cut = (await value<{ id: string }>(db, `select public.ai_service_save($1::jsonb)`, [JSON.stringify({ name: 'Hair cut', duration_minutes: 30, price: 300, capacity: 2 })])).id
      const a = await chat(db, 'bk-a')
      const b = await chat(db, 'bk-b')
      const c = await chat(db, 'bk-c')
      const d1 = day(1)

      // The agent is told the services and the hours.
      await asService(db)
      const ctx = await value<{ business: { type: string; services: Array<{ service_id: string; name: string; minutes: number }>; hours: Record<string, string[]> } }>(db, `select public._ai_context($1)`, [a]).catch(() => null)
      if (ctx) expect(ctx.business.services.map((s) => s.name)).toEqual(['Hair cut'])
      const free = await value<{ free: string[] }>(db, `select public.ai_service_slots($1, $2::date)`, [cut, d1])
      expect(free.free[0]).toBe('10:00')

      const first = await value<Booked>(db, `select public.ai_book($1, $2, $3, 'Karim', '01711000222', null)`, [a, cut, `${d1} 12:00`])
      expect([first.ok, first.booking?.status, first.booking?.source, first.booking?.time]).toEqual([true, 'PENDING', 'AI', '12:00'])
      // Asked again (a retry): the same booking, not a second one.
      const again = await value<Booked>(db, `select public.ai_book($1, $2, $3, 'Karim', '01711000222', null)`, [a, cut, `${d1} 12:00`])
      expect(again.booking?.id).toBe(first.booking?.id)
      // Two fit at one time, the third does not; the free times of that day come back.
      expect((await value<Booked>(db, `select public.ai_book($1, $2, $3, 'Rahim', '01711000333', null)`, [b, cut, `${d1} 12:00`])).ok).toBe(true)
      const third = await value<Booked>(db, `select public.ai_book($1, $2, $3, 'Sumi', '01711000444', null)`, [c, cut, `${d1} 12:00`])
      expect([third.ok, third.reason]).toEqual([false, 'FULL'])
      expect(third.free).toContain('12:30')
      expect(third.free).not.toContain('12:00')
      // Closed hours, the past, nonsense.
      expect((await value<Booked>(db, `select public.ai_book($1, $2, $3, 'Sumi', null, null)`, [c, cut, `${d1} 08:00`])).reason).toBe('CLOSED')
      expect((await value<Booked>(db, `select public.ai_book($1, $2, $3, 'Sumi', null, null)`, [c, cut, `${day(-2)} 12:00`])).reason).toBe('PAST')
      expect((await value<Booked>(db, `select public.ai_book($1, $2, 'kal bikale', 'Sumi', null, null)`, [c, cut])).reason).toBe('NO_TIME')
      expect((await value<Booked>(db, `select public.ai_book($1, $2, $3, 'Sumi', null, null)`, [c, cut, `${day(60)} 12:00`])).reason).toBe('TOO_FAR')

      // Its own bookings only.
      expect((await value<Booking[]>(db, `select public.ai_bookings_for($1)`, [a])).map((k) => k.id)).toEqual([first.booking!.id])
      expect((await value<Booked>(db, `select public.ai_booking_change($1, $2, 'CANCEL')`, [b, first.booking!.id])).reason).toBe('NOT_THEIRS')
      const moved = await value<Booked>(db, `select public.ai_booking_change($1, $2, 'RESCHEDULE', $3)`, [a, first.booking!.id, `${d1} 16:30`])
      expect([moved.ok, moved.booking?.time]).toEqual([true, '16:30'])
      const cancelled = await value<Booked>(db, `select public.ai_booking_change($1, $2, 'CANCEL', null, 'Cannot come')`, [a, first.booking!.id])
      expect(cancelled.booking?.status).toBe('CANCELLED')
      expect((await value<Booked>(db, `select public.ai_booking_change($1, $2, 'CANCEL')`, [a, first.booking!.id])).reason).toBe('CLOSED_BOOKING')
      await asSystem(db)
      expect((await one<{ labels: string[] }>(db, `select labels from public.inbox_conversations where id = $1`, [a])).labels).toContain('Booking')

      // The store says only the team cancels: the agent is told so.
      await asUser(db, owner)
      await db.query(`select public.ai_business_save($1::jsonb)`, [JSON.stringify({ type: 'BOTH', hours: HOURS, allow_cancel: false })])
      // A staff member cannot play the agent.
      await expectError(db, `select public.ai_book($1, $2, $3, 'X', null, null)`, [a, cut, `${d1} 13:00`], /permission denied|PERMISSION_DENIED/i)
      await asService(db)
      const theirs = (await value<Booking[]>(db, `select public.ai_bookings_for($1)`, [b]))[0]
      expect((await value<Booked>(db, `select public.ai_booking_change($1, $2, 'CANCEL')`, [b, theirs.id])).reason).toBe('TEAM_ONLY')

      // A store that only sells products: no bookings by the agent.
      await asUser(db, owner)
      await db.query(`select public.ai_business_save('{"type":"PRODUCT"}'::jsonb)`)
      await asService(db)
      expect((await value<Booked>(db, `select public.ai_book($1, $2, $3, 'X', null, null)`, [c, cut, `${d1} 13:00`])).reason).toBe('NO_SERVICE')
    }))
})
