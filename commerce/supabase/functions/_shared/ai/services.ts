// A store that sells services: what the agent is told about them, and the tools it books with. The store's database
// checks every booking (opening hours, notice, how many fit at one time), so a time the model made up is refused.
import type { FunctionDeclaration } from './gemini.ts'
import type { AiContext, AiMessage, ToolEnv } from './types.ts'

export interface ServiceInfo { service_id: string; name: string; description: string | null; minutes: number; price: number | null }
export interface BusinessInfo {
  type: 'SERVICE' | 'BOTH'
  /** Opening hours by day ("sat": ["10:00", "20:00"]); a day that is missing is closed. Bangladesh time. */
  hours: Record<string, [string, string] | undefined>
  slot_minutes: number; notice_minutes: number; days_ahead: number
  auto_confirm: boolean; allow_cancel: boolean; allow_reschedule: boolean; change_notice_hours: number
  note: string | null
  today: string; weekday: string; now: string
  services: ServiceInfo[]
}
export interface BookingJson { id: string; number: number | string; service: string; day: string; time: string; status: string; customer_name?: string }
export interface DaySlots { day: string; free: string[]; reason?: string | null; service?: string; minutes?: number; open?: [string, string] | null }
export interface BookResult { ok: boolean; reason?: string; why?: string; free?: string[]; booking?: BookingJson; notice_hours?: number; preview?: boolean }

/** True when the store takes bookings and has a service to book. */
export const takesBookings = (c: Pick<AiContext, 'business'>): boolean => !!c.business && c.business.services.length > 0

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required })
const str = (description: string) => ({ type: 'string', description })

export const SERVICE_TOOLS: FunctionDeclaration[] = [
  { name: 'check_availability', description: 'The free start times of one service on one day (Bangladesh time). Call it before you offer or accept a time for a booking, and when the customer asks when they can come.',
    parameters: obj({ service_id: str('service_id of the service (from SERVICES AND BOOKINGS)'), date: str('The day, YYYY-MM-DD') }, ['service_id', 'date']) },
  { name: 'book_service', description: 'Book a service for the customer. Only after you told them the service, day, time and price and they said yes in a new message, and you have the name and mobile number they wrote in this chat. The store checks the time again; when it is not free you get the free times of that day back.',
    parameters: obj({ service_id: str('service_id of the service'), date: str('The day, YYYY-MM-DD'), time: str('Start time, HH:MM, 24-hour (16:30)'),
      customer_name: str('The name the customer wrote in this chat'), phone: str('Mobile number, 11 digits starting with 01'), note: str('Anything they asked to note (optional)') },
    ['service_id', 'date', 'time', 'customer_name', 'phone']) },
  { name: 'my_bookings', description: 'The bookings made in this chat (their number, service, day, time and status). Call it when the customer asks about their booking, or before changing one.', parameters: obj({}) },
  { name: 'change_booking', description: 'Cancel a booking made in this chat, or move it to another time, when the customer asks. Only a booking my_bookings returned. When the store does not let the assistant do it, or it is too late, you are told: then hand over.',
    parameters: obj({ booking_id: str('id of the booking, from my_bookings or book_service'), action: { type: 'string', enum: ['CANCEL', 'RESCHEDULE'], description: 'CANCEL or RESCHEDULE' },
      date: str('The new day, YYYY-MM-DD (to reschedule)'), time: str('The new start time, HH:MM, 24-hour (to reschedule)'), reason: str('Why, in a few words (optional)') }, ['booking_id', 'action']) },
]
export const SERVICE_TOOL_NAMES = new Set(SERVICE_TOOLS.map((t) => t.name))

const DAYS: Array<[string, string]> = [['sat', 'Saturday'], ['sun', 'Sunday'], ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday']]
const taka = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`
const length = (m: number) => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} minutes`)

/** The opening hours in one line: "Saturday to Thursday 10:00–20:00; closed Friday". */
export function hoursText(hours: BusinessInfo['hours']): string {
  const runs: Array<{ from: string; to: string; span: string }> = []
  const closed: string[] = []
  for (const [key, name] of DAYS) {
    const h = hours[key]
    if (!h) { closed.push(name); continue }
    const span = `${h[0]}–${h[1]}`
    const last = runs[runs.length - 1]
    // Days in a row with the same hours read as one run.
    if (last && last.span === span && DAYS.findIndex(([, n]) => n === last.to) === DAYS.findIndex(([, n]) => n === name) - 1) last.to = name
    else runs.push({ from: name, to: name, span })
  }
  const open = runs.map((r) => `${r.from === r.to ? r.from : `${r.from} to ${r.to}`} ${r.span}`).join('; ')
  return `${open || 'No opening hours set'}${closed.length && open ? `; closed ${closed.join(', ')}` : ''}`
}

/** The prompt's section for a store that takes bookings ('' for one that does not). */
export function servicesText(b: BusinessInfo | null | undefined): string {
  if (!b || !b.services.length) return ''
  const services = b.services.map((s) => `- ${s.name} (service_id ${s.service_id}): ${length(s.minutes)}${s.price != null ? `, ${taka(s.price)}` : ', price: not set, the team tells it'}${s.description ? `. ${s.description.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`).join('\n')
  const change = [
    b.allow_reschedule ? `you may move a booking made in this chat to another free time, up to ${b.change_notice_hours} hour${b.change_notice_hours === 1 ? '' : 's'} before it` : 'only the team moves a booking: hand over',
    b.allow_cancel ? `you may cancel one, up to ${b.change_notice_hours} hour${b.change_notice_hours === 1 ? '' : 's'} before it` : 'only the team cancels a booking: hand over',
  ].join('; ')
  return `SERVICES AND BOOKINGS (${b.type === 'SERVICE' ? 'this business sells services, not products to deliver' : 'this business also sells services'}; all times are Bangladesh time)
Today is ${b.today} (${DAYS.find(([k]) => k === b.weekday)?.[1] ?? b.weekday}), the time now is ${b.now}. Work out "ajke", "kal", "porshu", "next Friday", "shukrobar" from this date.
Services:
${services}
Opening hours: ${hoursText(b.hours)}.
- Answer questions about a service (what it is, how long it takes, what it costs) from the list above only. Never invent a service, a price or a time.
- To book: find out the service, the day and the time, then the customer's name and mobile number (only a name and a number they wrote in this chat). Call check_availability for that day before you offer or accept a time, and offer only times it returns (two or three of them, not the whole list).
- Then say the service, the day with its date, the time and the price in one short line and ask them to confirm. Only after they say yes in a new message call book_service.
- After book_service succeeds: ${b.auto_confirm ? 'tell them the booking is confirmed, with its booking number, the day and the time' : 'tell them the booking request is noted, with its booking number, the day and the time, and that the team will confirm it. Do not call it confirmed'}.
- When book_service says the time is not free it gives the free times of that day: offer two or three of them. A booking needs at least ${b.notice_minutes >= 120 ? `${Math.round(b.notice_minutes / 60)} hours` : `${b.notice_minutes} minutes`} of notice and can be made up to ${b.days_ahead} days ahead.
- Their bookings: my_bookings lists the ones made in this chat. A booking made another way (by phone, in another chat) you cannot see or change: hand over.
- Changes: ${change}. Use change_booking; when it answers that the team must do it, or that it is too late, say so kindly and hand over.${b.type === 'SERVICE' ? '\n- This business does not deliver products: never ask for a delivery address for a booking, and do not use the order tools for a service.' : '\n- A service is booked with book_service, never with the order tools; no delivery address is needed for a booking.'}${b.note ? `\n- From the store: ${b.note}` : ''}`
}

const LOCAL = /^\d{4}-\d{2}-\d{2}$/
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const clean = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim()
/** "4:30", "16.30" → "16:30" where the model was loose with the format. */
const hhmm = (v: unknown): string => {
  const m = clean(v).replace('.', ':').match(/^(\d{1,2}):(\d{2})$/)
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : clean(v)
}

export interface ServiceDeps { context: AiContext; env: ToolEnv }
export interface ServiceToolState { booked?: BookingJson | null }
type Result = Record<string, unknown>

/** The mobile number in the store's form; null when it is not a Bangladeshi mobile number. */
type Mobile = (raw: string | null | undefined) => string | null
type Written = (name: string, messages: AiMessage[]) => boolean

/** Runs one of the booking tools; undefined when the name is not one of them. */
export async function runServiceTool(name: string, args: Record<string, unknown>, deps: ServiceDeps, state: ServiceToolState, help: { mobile: Mobile; written: Written }): Promise<Result | undefined> {
  if (!SERVICE_TOOL_NAMES.has(name)) return undefined
  const b = deps.context.business
  if (!b || !b.services.length) return { error: 'This store does not take bookings.' }
  const service = (id: unknown) => b.services.find((s) => s.service_id === clean(id))
  switch (name) {
    case 'check_availability': {
      const s = service(args.service_id)
      if (!s) return { error: 'That is not one of the store\'s services. Use a service_id from SERVICES AND BOOKINGS.' }
      const date = clean(args.date)
      if (!LOCAL.test(date)) return { error: 'Give the day as YYYY-MM-DD.' }
      const r = await deps.env.slots?.(s.service_id, date)
      if (!r) return { error: 'Bookings are not available right now. Hand over.' }
      return { service: s.name, day: date, free: r.free, ...(r.free.length ? {} : { none: r.reason === 'CLOSED' ? 'The store is closed that day.' : 'No time is free that day (or it is too soon or too far ahead). Offer another day.' }) }
    }
    case 'book_service': {
      const s = service(args.service_id)
      if (!s) return { error: 'That is not one of the store\'s services. Use a service_id from SERVICES AND BOOKINGS.' }
      const date = clean(args.date), time = hhmm(args.time)
      const given = clean(args.customer_name)
      const person = given && help.written(given, deps.context.messages) ? given : ''
      const phone = help.mobile(clean(args.phone))
      const missing: string[] = []
      if (!LOCAL.test(date)) missing.push('the day')
      if (!HHMM.test(time)) missing.push('the time')
      if (person.length < 2) missing.push('the customer\'s name (ask them to write it)')
      if (!phone) missing.push('a valid 11-digit mobile number starting with 01')
      if (missing.length) return { missing, advice: 'Ask the customer for what is missing, one short question.' }
      const r = await deps.env.book?.(s.service_id, `${date} ${time}`, person, phone!, clean(args.note).slice(0, 300) || null)
      if (!r) return { error: 'Bookings are not available right now. Hand over.' }
      if (!r.ok) return { booked: false, reason: r.reason, why: r.why ?? null, free_times_that_day: r.free ?? [], advice: r.free?.length ? 'Offer two or three of the free times.' : 'Offer another day (check_availability).' }
      state.booked = r.booking ?? null
      return { booked: true, booking_id: r.booking?.id, booking_number: r.booking?.number, service: s.name, day: r.booking?.day ?? date, time: r.booking?.time ?? time,
        status: r.booking?.status, price: s.price, ...(r.preview ? { preview: true } : {}),
        advice: r.booking?.status === 'CONFIRMED' ? 'Tell them the booking is confirmed, with its number, the day and the time.' : 'Tell them the booking request is noted, with its number, the day and the time, and that the team will confirm it.' }
    }
    case 'my_bookings': {
      const list = await deps.env.bookings?.() ?? []
      return { found: list.length, bookings: list.map((k) => ({ booking_id: k.id, number: k.number, service: k.service, day: k.day, time: k.time, status: k.status })),
        ...(list.length ? {} : { advice: 'No booking was made in this chat. If they booked another way, hand over.' }) }
    }
    case 'change_booking': {
      const action = clean(args.action).toUpperCase()
      if (action !== 'CANCEL' && action !== 'RESCHEDULE') return { error: 'action is CANCEL or RESCHEDULE.' }
      const date = clean(args.date), time = hhmm(args.time)
      if (action === 'RESCHEDULE' && (!LOCAL.test(date) || !HHMM.test(time))) return { missing: ['the new day and time'], advice: 'Ask which day and time they want instead, then check_availability.' }
      const r = await deps.env.changeBooking?.(clean(args.booking_id), action, action === 'RESCHEDULE' ? `${date} ${time}` : null, clean(args.reason).slice(0, 200) || null)
      if (!r) return { error: 'Bookings are not available right now. Hand over.' }
      if (!r.ok) {
        const why: Record<string, string> = {
          NOT_THEIRS: 'That booking was not made in this chat. Hand over.', CLOSED_BOOKING: 'That booking is already cancelled or finished.',
          TEAM_ONLY: 'The store lets only the team do this. Tell the customer the team will help, and hand over.',
          TOO_LATE: `It is too close to the booking's time (the store needs ${r.notice_hours ?? b.change_notice_hours} hours of notice). Tell the customer the team will help, and hand over.`,
        }
        return { changed: false, reason: r.reason, why: why[r.reason ?? ''] ?? r.why ?? null, free_times_that_day: r.free ?? [] }
      }
      return { changed: true, action, booking_number: r.booking?.number, service: r.booking?.service, day: r.booking?.day, time: r.booking?.time, status: r.booking?.status,
        advice: action === 'CANCEL' ? 'Tell them the booking is cancelled.' : r.booking?.status === 'CONFIRMED' ? 'Tell them the new day and time, confirmed.' : 'Tell them the new day and time, and that the team will confirm it.' }
    }
  }
  return undefined
}

/** What a booking tool did, in a few plain words for the team. */
export function serviceNote(name: string, args: Record<string, unknown>, r: Record<string, unknown>): string | null {
  if (!SERVICE_TOOL_NAMES.has(name)) return null
  const x = r as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const list = (v: string[], max = 4) => v.slice(0, max).join(', ') + (v.length > max ? ` and ${v.length - max} more` : '')
  switch (name) {
    case 'check_availability':
      return x.free?.length ? `${x.service} on ${x.day}: ${x.free.length} free time${x.free.length === 1 ? '' : 's'} (${list(x.free)})` : `${x.service ?? 'Service'} on ${x.day ?? clean(args.date)}: nothing free`
    case 'book_service':
      return x.booked ? `${x.preview ? 'Would book' : 'Booked'} ${x.service} on ${x.day} at ${x.time}${x.preview ? ' (test chat: no booking made)' : `, booking ${x.booking_number} (${String(x.status).toLowerCase()})`}`
        : x.missing ? `Still needs ${list(x.missing)}` : `Not booked: ${x.why ?? x.reason ?? ''}`
    case 'my_bookings':
      return x.found ? `${x.found} booking${x.found === 1 ? '' : 's'}: ${list(x.bookings.map((k: BookingJson) => `${k.number} ${k.service} ${k.day} ${k.time} (${String(k.status).toLowerCase()})`))}` : 'No bookings in this chat'
    case 'change_booking':
      return x.changed ? `Booking ${x.booking_number} ${x.action === 'CANCEL' ? 'cancelled' : `moved to ${x.day} ${x.time}`}` : x.missing ? `Still needs ${list(x.missing)}` : `Not changed: ${x.why ?? x.reason ?? ''}`
  }
  return null
}

/** The business's own contact details, for a customer who asks ('' when none are set). */
export function contactText(c: AiContext['contact']): string {
  const lines = [c?.website && `Website: ${c.website}`, c?.phone && `Phone: ${c.phone}`, c?.email && `E-mail: ${c.email}`, c?.address && `Address: ${c.address}`].filter(Boolean)
  return lines.length ? `HOW TO REACH THE BUSINESS (give these when a customer asks; never make up another number, link or address)\n${lines.join('\n')}` : ''
}
