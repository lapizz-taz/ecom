import type { DateRange } from '@/lib/dates'
import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'
import type { ChatReport, InboxPlatform } from '@/services/inbox'

// AI Messaging: the dashboard, leads, ads, Meta conversations and the orders made in chats. Every figure is counted
// by the database from the store's own records.

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never)
  if (error) throw error
  return fromJson<T>(data)
}

/** The range as times: from the first day's start to the end of the last day, on this device's clock. */
export function bounds(r: DateRange): { from: string; to: string } {
  const to = new Date(`${r.to}T00:00:00`)
  to.setDate(to.getDate() + 1)
  return { from: new Date(`${r.from}T00:00:00`).toISOString(), to: to.toISOString() }
}

/** True before SQL 14 is run. */
export const pagesNotInstalled = (e: unknown) => /ai_dashboard|ai_leads|ai_meta_|ai_orders|ai_contacts|ai_segment|ai_broadcast|ai_team|ai_assign|PGRST202|42883|does not exist|Could not find the function/i.test(e instanceof Error ? e.message : JSON.stringify(e ?? ''))

// ---------------------------------------------------------------- dashboard
export interface AiDashboard {
  period: { from: string; to: string }
  messages: {
    total: number; incoming: number; ai_replies: number; human_replies: number; ai_handled: number; human_handled: number; chats: number
    busiest_day: { day: string; incoming: number } | null
    peak_hour: { hour: number; incoming: number } | null
  }
  by_day: Array<{ day: string; incoming: number; ai_replies: number; human_replies: number }>
  by_hour: Array<{ hour: number; incoming: number }>
  credits: { charging: boolean; unlimited: boolean; available: number }
  leads: { total: number; won: number; by_platform: Partial<Record<InboxPlatform, number>>; best_source: InboxPlatform | null }
  orders: { total: number; value: number; by_ai: number; ai_value: number; by_platform: Partial<Record<InboxPlatform, number>>; new_chats: number; converted: number }
  ai: { answers: number; handed_over: number; failed: number; chats: number }
  comments: { total: number; ai_replies: number; to_inbox: number; removed: number; unanswered: number }
  today: { unanswered: number; follow_ups: number; pending_leads: number; failed_ai: number; needs_person: number; tickets: number; order_requests: number }
  yesterday: { incoming: number; ai_replies: number; human_replies: number; chats: number; handed_over: number; ai_orders: number; leads: number }
  /** Reply times, channels and team members (managers only). */
  report: ChatReport | null
}
export const aiDashboard = (r: DateRange) => rpc<AiDashboard>('ai_dashboard', { p_from: bounds(r).from, p_to: bounds(r).to })

// ---------------------------------------------------------------- leads
export type LeadStatus = 'NEW' | 'CONTACTED' | 'QUALIFIED' | 'WON' | 'LOST'
export const LEAD_STATUS: Record<LeadStatus, { label: string; variant: 'info' | 'warning' | 'violet' | 'success' | 'neutral' }> = {
  NEW: { label: 'New', variant: 'info' }, CONTACTED: { label: 'Contacted', variant: 'warning' }, QUALIFIED: { label: 'Qualified', variant: 'violet' },
  WON: { label: 'Won', variant: 'success' }, LOST: { label: 'Lost', variant: 'neutral' },
}
export interface ChatOrderRef { id: string; number: string | null; total: number; status: string }
export interface Lead {
  conversation_id: string; name: string | null; phone: string | null; address: string | null; platform: InboxPlatform; channel: string
  status: LeadStatus; note: string | null; lead_at: string; last_message_at: string | null; last_message: string | null
  follow_up_at: string | null; follow_up_note: string | null; assigned_to: string | null
  ad: { ad_id: string | null; title: string | null } | null
  order: ChatOrderRef | null
}
export interface LeadsView { counts: Partial<Record<LeadStatus, number>>; total: number; follow_ups_due: number; can_edit: boolean; rows: Lead[] }
export interface LeadFilter { status?: string; platform?: string; q?: string; from?: string; to?: string; from_ads?: boolean; follow_up_due?: boolean; limit?: number; offset?: number }
export const aiLeads = (p: LeadFilter) => rpc<LeadsView>('ai_leads', { p })
export const aiLeadUpdate = (conversation: string, p: { status?: LeadStatus; note?: string; follow_up_at?: string | null; follow_up_note?: string }) =>
  rpc<{ conversation_id: string; status: LeadStatus }>('ai_lead_update', { p_conversation: conversation, p })

// ---------------------------------------------------------------- ads
export interface AdRow {
  ad_id: string; ad_name: string | null; title: string | null; thumbnail_url: string | null; status: string | null
  adset_id: string | null; adset_name: string | null; campaign_id: string | null; campaign_name: string | null; platforms: InboxPlatform[]
  chats: number; leads: number; orders: number; sales: number; spend: number | null; impressions: number | null; clicks: number | null
}
export interface MetaAdsView {
  period: { from: string; to: string }
  spend_synced: boolean
  totals: { chats: number; from_ads: number; unattributed: number; leads: number; orders: number; sales: number; spend: number }
  campaigns: Array<{ id: string; name: string }>
  ads: AdRow[]
}
export const aiMetaAds = (r: DateRange, campaign?: string) => rpc<MetaAdsView>('ai_meta_ads', { p_from: bounds(r).from, p_to: bounds(r).to, p_campaign: campaign || null })

// ---------------------------------------------------------------- Meta conversations
export type Handled = 'AI' | 'HUMAN' | 'BOTH' | 'NONE'
export interface MetaConversation {
  conversation_id: string; name: string | null; phone: string | null; platform: InboxPlatform; channel: string; status: 'OPEN' | 'FOLLOW_UP' | 'DONE'
  source: 'AD' | 'POST' | 'DIRECT'; handled: Handled; lead_status: LeadStatus | null; created_at: string; last_message_at: string | null; last_message: string | null
  ad: { ad_id: string | null; title: string | null; campaign: string | null } | null
  order: ChatOrderRef | null
}
export interface MetaConversationsView {
  period: { from: string; to: string }
  totals: { chats: number; messenger: number; instagram: number; from_ads: number; from_posts: number; ai_only: number; team: number; unanswered: number; leads: number; orders: number }
  count: number
  rows: MetaConversation[]
}
export interface MetaConversationFilter { from?: string; to?: string; platform?: string; source?: string; ad_id?: string; campaign_id?: string; handled?: string; status?: string; limit?: number; offset?: number }
export const aiMetaConversations = (p: MetaConversationFilter) => rpc<MetaConversationsView>('ai_meta_conversations', { p })

// ---------------------------------------------------------------- orders made in chats
export interface ChatOrder {
  id: string; number: string | null; customer_name: string | null; customer_phone: string | null; total_amount: number; status: string; source: string | null
  created_at: string; shipping_district: string | null; conversation_id: string; platform: InboxPlatform; made_by: 'AI' | 'TEAM'; items: number; products: string | null
}
export interface ChatOrdersView {
  period: { from: string; to: string }
  totals: { orders: number; value: number; by_ai: number; by_team: number; cancelled: number; delivered: number }
  statuses: Record<string, number>
  count: number
  rows: ChatOrder[]
}
export const aiOrders = (p: { from?: string; to?: string; made_by?: string; status?: string; q?: string; limit?: number; offset?: number }) => rpc<ChatOrdersView>('ai_orders', { p })

// ---------------------------------------------------------------- contacts and segments
export interface SegmentFilter {
  platforms?: InboxPlatform[]; labels?: string[]; lead?: LeadStatus[]; has_order?: 'YES' | 'NO'; has_phone?: boolean; from_ads?: boolean
  active_days?: number; inactive_days?: number
}
/** How many contacts a filter picks; how many can get a message now (Meta's 24 hours); how many opted out. */
export interface SegmentSize { contacts: number; reachable: number; opted_out: number }
export interface Segment { id: string; name: string; filter: SegmentFilter; created_at: string; updated_at: string; size: SegmentSize }
export interface SegmentsView { can_manage: boolean; max: number; labels: string[]; all: SegmentSize; segments: Segment[] }
export const aiSegments = () => rpc<SegmentsView>('ai_segments')
export const aiSegmentPreview = (filter: SegmentFilter) => rpc<SegmentSize>('ai_segment_preview', { p_filter: filter })
export const aiSegmentSave = (p: { id?: string; name: string; filter: SegmentFilter }) => rpc<{ id: string; size: SegmentSize }>('ai_segment_save', { p })
export const aiSegmentDelete = (id: string) => rpc<null>('ai_segment_delete', { p_id: id })

/** A segment's filter in words. */
export function segmentText(f: SegmentFilter): string {
  const names: Record<string, string> = { FACEBOOK: 'Messenger', INSTAGRAM: 'Instagram', WHATSAPP: 'WhatsApp', WEB: 'Website chat' }
  const parts: string[] = []
  if (f.platforms?.length) parts.push(`on ${f.platforms.map((p) => names[p] ?? p).join(' or ')}`)
  if (f.labels?.length) parts.push(`labelled ${f.labels.join(' or ')}`)
  if (f.lead?.length) parts.push(`lead ${f.lead.map((l) => LEAD_STATUS[l].label.toLowerCase()).join(' or ')}`)
  if (f.has_order === 'YES') parts.push('with an order')
  if (f.has_order === 'NO') parts.push('without an order')
  if (f.has_phone) parts.push('gave a mobile number')
  if (f.from_ads) parts.push('came from an ad')
  if (f.active_days) parts.push(`wrote in the last ${f.active_days} day${f.active_days === 1 ? '' : 's'}`)
  if (f.inactive_days) parts.push(`quiet for ${f.inactive_days} day${f.inactive_days === 1 ? '' : 's'} or more`)
  return parts.length ? parts.join(', ') : 'Every contact'
}

export interface ContactRow {
  conversation_id: string; name: string | null; phone: string | null; platform: InboxPlatform; channel: string; labels: string[]
  lead_status: LeadStatus | null; from_ad: boolean; has_order: boolean; first_seen: string; last_customer_message_at: string | null
  opted_out: boolean; reachable: boolean
}
export interface ContactsView { total: number; opted_out: number; reachable: number; can_edit: boolean; segments: Array<{ id: string; name: string }>; rows: ContactRow[] }
export const aiContacts = (p: { q?: string; segment_id?: string; filter?: SegmentFilter; opted?: string; limit?: number; offset?: number }) => rpc<ContactsView>('ai_contacts', { p })
export const aiContactOpt = (conversation: string, out: boolean) => rpc<{ opted_out: boolean }>('ai_contact_opt', { p_conversation: conversation, p_out: out })

// ---------------------------------------------------------------- broadcasts
export type BroadcastStatus = 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'DONE' | 'CANCELLED'
export const BROADCAST_STATUS: Record<BroadcastStatus, { label: string; variant: 'neutral' | 'info' | 'warning' | 'success' | 'outline' }> = {
  DRAFT: { label: 'Draft', variant: 'outline' }, SCHEDULED: { label: 'Scheduled', variant: 'info' }, SENDING: { label: 'Sending', variant: 'warning' },
  DONE: { label: 'Sent', variant: 'success' }, CANCELLED: { label: 'Stopped', variant: 'neutral' },
}
export interface Broadcast {
  id: string; name: string; body: string; segment_id: string | null; segment_name: string | null; status: BroadcastStatus
  scheduled_at: string | null; started_at: string | null; finished_at: string | null; created_at: string; created_by: string | null
  counts: { audience: number; sent: number; failed: number; skipped: number; pending: number; replied: number }
}
export interface BroadcastRecipient { conversation_id: string; name: string | null; platform: InboxPlatform; status: 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED'; detail: string | null; sent_at: string | null; replied: boolean }
export interface BroadcastsView { can_manage: boolean; all: SegmentSize; segments: Array<{ id: string; name: string; size: SegmentSize }>; broadcasts: Broadcast[] }
export const aiBroadcasts = () => rpc<BroadcastsView>('ai_broadcasts')
export const aiBroadcastGet = (id: string) => rpc<Broadcast & { recipients: BroadcastRecipient[] }>('ai_broadcast_get', { p_id: id })
export const aiBroadcastSave = (p: { id?: string; name: string; body: string; segment_id: string | null }) => rpc<{ id: string }>('ai_broadcast_save', { p })
export const aiBroadcastStart = (id: string, at?: string | null) => rpc<{ id: string; audience: number; scheduled_at: string }>('ai_broadcast_start', { p_id: id, p_at: at ?? null })
export const aiBroadcastCancel = (id: string) => rpc<{ not_sent: number }>('ai_broadcast_cancel', { p_id: id })
export const aiBroadcastDelete = (id: string) => rpc<null>('ai_broadcast_delete', { p_id: id })

// ---------------------------------------------------------------- the team
export type AssignMode = 'OFF' | 'ROUND_ROBIN' | 'LEAST_BUSY'
export interface Assignment { mode: AssignMode; members: string[]; paused: string[]; new_chat: boolean; handover: boolean; only_checked_in: boolean; max_open: number | null }
export interface TeamMember {
  user_id: string; name: string; role: string; in_rule: boolean; paused: boolean; checked_in: boolean; last_seen_at: string | null
  open_chats: number; waiting: number; oldest_wait: string | null; replies: number; chats: number; first_replies: number; first_reply_median_s: number | null
  orders: number; assigned: number
}
export interface TeamView {
  period: { from: string; to: string }
  assignment: Assignment
  /** True when the store records attendance (HR), so "checked in" means something. */
  attendance: boolean
  unassigned: { open: number; waiting: number; oldest_wait: string | null }
  by_rule: number; by_hand: number
  recent: Array<{ at: string; how: 'RULE' | 'MANUAL'; event: string | null; to: string | null; by: string | null; conversation_id: string; customer: string | null }>
  members: TeamMember[]
}
export const aiTeam = (r?: DateRange) => rpc<TeamView>('ai_team', r ? { p_from: bounds(r).from, p_to: bounds(r).to } : {})
export const aiAssignmentSave = (p: Assignment) => rpc<Assignment>('ai_assignment_save', { p })
export const aiAssignNow = () => rpc<{ assigned: number }>('ai_assign_now')
