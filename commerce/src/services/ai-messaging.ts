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
export const pagesNotInstalled = (e: unknown) => /ai_dashboard|ai_leads|ai_meta_|ai_orders|ai_contacts|ai_team|PGRST202|42883|does not exist|Could not find the function/i.test(e instanceof Error ? e.message : JSON.stringify(e ?? ''))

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
