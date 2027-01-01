// Tickets (SQL 70, 1 Jan 2027, the owner's module): a customer reports a damaged, wrong or missing item, a delivery
// problem or asks for a return, and the AI (or the team) opens a ticket with what the customer wants, their mobile,
// the order and their photos. The team works it here: in progress, on hold with why, released, fixed, reopened.
import { supabase } from '@/lib/supabase'
import type { Attachment } from '@/services/inbox'
import type { TicketKind, TicketStatus } from '@/services/ai-assistant'

export { TICKET_KIND_LABEL, TICKET_STATUS_LABEL, type TicketKind, type TicketStatus } from '@/services/ai-assistant'

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(fn, args)
  if (error) throw error
  return data as T
}

export type TicketWants = 'REFUND' | 'REPLACEMENT' | 'EXCHANGE' | 'RETURN' | 'REPAIR' | 'INFO' | 'OTHER'
export type TicketPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'
export type TicketFilter = 'ACTIVE' | 'ALL' | TicketStatus

export const TICKET_WANTS_LABEL: Record<TicketWants, string> = {
  REFUND: 'A refund', REPLACEMENT: 'A replacement', EXCHANGE: 'An exchange', RETURN: 'To return it', REPAIR: 'A repair', INFO: 'An answer', OTHER: 'Something else',
}
export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = { URGENT: 'Urgent', HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' }

export interface TicketPhoto { message_id: string; at: string; channel_id: string; caption: string | null; attachment: Attachment }

export interface Ticket {
  id: string; number: number; kind: TicketKind; summary: string; status: TicketStatus; source: 'AI' | 'STAFF'
  conversation_id: string | null; order_id: string | null; order_number: string | null
  customer_name: string | null; customer_phone: string | null; note: string | null
  wants: TicketWants | null; wants_note: string | null; priority: TicketPriority
  assigned_to: string | null; assigned_name: string | null
  hold_reason: string | null; held_at: string | null; resolution: string | null; product_note: string | null
  platform: string | null
  created_at: string; updated_at: string; resolved_at: string | null; created_by_name: string | null; resolved_by_name: string | null
  /** The newest customer photo, on list rows. */
  photo?: TicketPhoto | null
}

export interface TicketCounts { ACTIVE: number; OPEN: number; IN_PROGRESS: number; ON_HOLD: number; RESOLVED: number; ALL: number }
export interface TicketList { rows: Ticket[]; total: number; counts: TicketCounts }

export interface TicketOrderItem { id: string; name: string; variant: string | null; sku: string | null; quantity: number; unit_price: number; line_total: number; image_url: string | null; returned: number | null; damaged: number | null }
export interface TicketOrder { id: string; number: string; status: string; stage: string; created_at: string; total: number; cod_amount: number; customer_name: string | null; customer_phone: string | null; address: string | null; items: TicketOrderItem[] }
export interface TicketChatMessage { id: string; direction: 'IN' | 'OUT'; body: string | null; at: string; attachments: Attachment[]; auto_kind: string | null }
export interface TicketChat { id: string; channel_id: string; platform: string | null; customer_name: string | null; customer_avatar: string | null; last_message_at: string | null; messages: TicketChatMessage[] }
export interface TicketEvent { id: string; kind: 'CREATED' | 'ADDED' | 'STATUS' | 'PRIORITY' | 'ASSIGNED' | 'DETAILS' | 'NOTE'; from: string | null; to: string | null; body: string | null; source: 'AI' | 'STAFF' | 'SYSTEM'; at: string; by: string | null }
export interface TicketView { ticket: Ticket; order: TicketOrder | null; chat: TicketChat | null; photos: TicketPhoto[]; events: TicketEvent[]; team: Array<{ id: string; name: string }> }

export interface TicketRules { collect: { photos: boolean; order_number: boolean; phone: boolean; wants: boolean }; instructions: string }

export interface TicketPatch {
  status?: TicketStatus; hold_reason?: string; resolution?: string; priority?: TicketPriority; assigned_to?: string | null
  kind?: TicketKind; wants?: TicketWants | null; wants_note?: string | null; note?: string | null
}

export const ticketsList = (p: { status?: TicketFilter; kind?: TicketKind | null; mine?: boolean; q?: string; limit?: number; offset?: number }) =>
  rpc<TicketList>('inbox_tickets_list', { p })
export const ticketCounts = () => rpc<{ waiting: number; open: number; on_hold: number }>('inbox_ticket_counts')
export const ticketView = (id: string) => rpc<TicketView>('inbox_ticket_view', { p_id: id })
export const ticketUpdate = (id: string, p: TicketPatch) => rpc<Ticket>('inbox_ticket_update', { p_id: id, p })
export const ticketComment = (id: string, body: string) => rpc<unknown>('inbox_ticket_comment', { p_id: id, p_body: body })
export const ticketRules = () => rpc<TicketRules>('inbox_ticket_settings')
export const ticketRulesSave = (p: TicketRules) => rpc<TicketRules>('inbox_ticket_settings_save', { p })

/** The database has the Tickets module (SQL 70). */
export const ticketsMissing = (e: unknown) => /PGRST202|42883|does not exist|Could not find the function/i.test(String((e as Error)?.message ?? e))
