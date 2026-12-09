import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'

// Business Settings: what the business sells (products, services or both), how customers reach it, its opening hours,
// its services and the bookings made for them. Times are Bangladesh time.

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never)
  if (error) throw error
  return fromJson<T>(data)
}
/** True before SQL 16 is run. */
export const businessNotInstalled = (e: unknown) => /ai_business|ai_service|ai_booking|ai_slots|PGRST202|42883|does not exist|Could not find the function/i.test(e instanceof Error ? e.message : JSON.stringify(e ?? ''))

export type BusinessType = 'PRODUCT' | 'SERVICE' | 'BOTH'
export const DAYS: Array<[string, string]> = [['sat', 'Saturday'], ['sun', 'Sunday'], ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday']]
export interface Business {
  type: BusinessType
  hours: Record<string, [string, string] | undefined>
  slot_minutes: number; notice_minutes: number; days_ahead: number
  auto_confirm: boolean; allow_cancel: boolean; allow_reschedule: boolean; change_notice_hours: number
  note: string | null
  contact: { website?: string; phone?: string; email?: string; address?: string }
}
export interface Service { id: string; name: string; description: string | null; duration_minutes: number; price: number | null; capacity: number; active: boolean; upcoming: number }
export interface BusinessView {
  can_manage: boolean; can_book: boolean; shop_name: string | null; business: Business; services: Service[]
  counts: { pending: number; today: number; upcoming: number }
}
export const aiBusinessView = () => rpc<BusinessView>('ai_business_view')
export const aiBusinessSave = (p: Business) => rpc<Business>('ai_business_save', { p })
export const aiServiceSave = (p: Partial<Service> & { name: string; duration_minutes: number }) => rpc<{ id: string }>('ai_service_save', { p })
export const aiServiceDelete = (id: string) => rpc<{ deleted: boolean; switched_off?: boolean }>('ai_service_delete', { p_id: id })

export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW'
export const BOOKING_STATUS: Record<BookingStatus, { label: string; variant: 'warning' | 'success' | 'neutral' | 'info' | 'danger' }> = {
  PENDING: { label: 'To confirm', variant: 'warning' }, CONFIRMED: { label: 'Confirmed', variant: 'success' }, CANCELLED: { label: 'Cancelled', variant: 'neutral' },
  COMPLETED: { label: 'Done', variant: 'info' }, NO_SHOW: { label: 'Did not come', variant: 'danger' },
}
export interface Booking {
  id: string; number: number; service_id: string | null; service: string; starts_at: string; ends_at: string; day: string; time: string
  customer_name: string; customer_phone: string | null; note: string | null; status: BookingStatus; source: 'AI' | 'STAFF'
  conversation_id: string | null; cancel_reason: string | null; created_at: string
}
export interface BookingsView { counts: Partial<Record<BookingStatus, number>>; total: number; can_book: boolean; rows: Booking[] }
export const aiBookings = (p: { when?: 'UPCOMING' | 'TODAY' | 'PAST' | 'ALL'; status?: string; q?: string; service_id?: string; limit?: number; offset?: number }) => rpc<BookingsView>('ai_bookings_list', { p })
export const aiSlots = (service: string, day: string) => rpc<{ day: string; free: string[]; reason?: string | null; open?: [string, string] | null }>('ai_slots', { p_service: service, p_day: day })
/** day "YYYY-MM-DD" and time "HH:MM" in Bangladesh, as a moment. */
export const dhaka = (day: string, time: string) => `${day}T${time}:00+06:00`
export const aiBookingSave = (p: { id?: string; service_id: string; starts_at: string; customer_name: string; customer_phone?: string; note?: string; conversation_id?: string }) => rpc<Booking>('ai_booking_save', { p })
export const aiBookingSet = (id: string, status: Exclude<BookingStatus, 'PENDING'>, reason?: string) => rpc<Booking>('ai_booking_set', { p_id: id, p_status: status, p_reason: reason ?? null })
export const aiBookingHistory = (id: string) => rpc<Array<{ at: string; action: string; detail: string | null; by_ai: boolean; by: string | null }>>('ai_booking_history', { p_id: id })
