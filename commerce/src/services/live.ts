// Facebook Live selling (SQL 33): live sessions with product codes, the claims customers comment, and the orders made
// from them. Also: ads that lose money after returns (the ads hub's warning).
import { supabase } from '@/lib/supabase'

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(fn, args)
  if (error) throw error
  return data as T
}

export interface LiveChannel { id: string; platform: 'FACEBOOK' | 'INSTAGRAM'; name: string; receive_comments: boolean; status: string }
export interface LivePost { channel_id: string; external_id: string; caption: string | null; permalink: string | null; image_url: string | null; at: string }
export interface LiveSessionRow {
  id: string; title: string; status: 'ACTIVE' | 'ENDED'; channel_id: string; channel_name: string; platform: 'FACEBOOK' | 'INSTAGRAM'
  post_external_id: string | null; started_at: string; ended_at: string | null; claims: number; ordered: number
}
export interface LiveList { can_manage: boolean; channels: LiveChannel[]; live_posts: LivePost[]; sessions: LiveSessionRow[] }

export interface LiveVariantView { id: string; title: string; size: string | null; color: string | null; price: number; available: number | null }
export interface LiveCodeView {
  id: string; code: string; product_id: string; product_name: string; variant_id: string | null; max_qty: number | null
  track_inventory: boolean; image_url: string | null; price: number; taken: number; ordered: number; claims: number; variants: LiveVariantView[]
}
export type ClaimStatus = 'NEW' | 'NEEDS_SIZE' | 'SOLD_OUT' | 'ORDERED' | 'CANCELLED'
export interface LiveClaimView {
  id: string; code: string; product_name: string; variant_id: string | null; variant_title: string | null; option_text: string | null
  quantity: number; status: ClaimStatus; customer_name: string | null; customer_external_id: string | null; comment_text: string | null
  dm_status: 'SENT' | 'FAILED' | 'SKIPPED' | null; dm_error: string | null; created_at: string; price: number | null
  comment_conversation_id: string | null; chat_id: string | null; replied: boolean; order_id: string | null; order_number: string | null
}
export interface LiveSessionView {
  session: {
    id: string; title: string; status: 'ACTIVE' | 'ENDED'; channel_id: string; channel_name: string | null; platform: 'FACEBOOK' | 'INSTAGRAM' | null
    post_external_id: string | null; dm_text: string; public_text: string | null; started_at: string; ended_at: string | null
    post: { caption: string | null; permalink: string | null; image_url: string | null } | null
  }
  can_manage: boolean
  can_order: boolean
  codes: LiveCodeView[]
  totals: { claims: number; customers: number; waiting: number; ordered: number; sold_out: number; value: number; ordered_value: number }
  claims: LiveClaimView[]
}
export interface LiveCodeInput { code: string; product_id: string; variant_id?: string | null; max_qty?: number | null }
export interface LiveSessionInput { id?: string; channel_id: string; post_external_id?: string | null; title: string; dm_text: string; public_text?: string | null; codes: LiveCodeInput[] }
export interface LiveDraft { session_id: string; title: string; customer_name: string | null; chat_id: string | null; claim_ids: string[]; items: Array<{ variant_id: string; quantity: number; code: string }>; missing_size: string[] }

export const liveList = () => rpc<LiveList>('live_sessions_list')
export const liveView = (id: string) => rpc<LiveSessionView>('live_session_view', { p_id: id })
export const liveSave = (p: LiveSessionInput) => rpc<string>('live_session_save', { p })
export const liveEnd = (id: string) => rpc<void>('live_session_end', { p_id: id })
export const liveClaimUpdate = (id: string, p: { status?: 'NEW' | 'CANCELLED'; variant_id?: string; quantity?: number }) => rpc<void>('live_claim_update', { p_id: id, p })
export const liveDraft = (claimId: string) => rpc<LiveDraft>('live_claim_draft', { p_id: claimId })
export const liveLink = (claimIds: string[], orderId: string) => rpc<void>('live_claims_link', { p_ids: claimIds, p_order: orderId })

/** The message customers get when they did not change it (English: the shop's own words replace it). */
export const DEFAULT_DM = 'Hi {name}, you claimed {items} in our live. Please send your name, mobile number and full address to confirm the order.'

// ---------------------------------------------------------------- ads that lose money
export interface LosingAd {
  key: string; level: 'AD' | 'CAMPAIGN'; name: string; campaign_name: string | null; platform: string
  spend: number; spend_settled: number; orders: number; settled: number; delivered: number; returned: number; cancelled: number; in_progress: number
  revenue: number; cogs: number; courier_cost: number; profit: number; return_rate: number | null; kind: 'LOSS' | 'HIGH_RETURNS'
}
export const losingAds = (from: string, to: string) => rpc<LosingAd[]>('report_ads_losing', { p_from: from, p_to: to })

/** One plain sentence for a flagged ad, like the owner's example: "40% of this ad's orders came back; you lost ৳3,200 on it". */
export function adWarning(a: LosingAd, period: string, money: (n: number) => string): string {
  const back = a.return_rate != null ? `${Math.round(Number(a.return_rate))}% of its finished orders came back` : null
  if (a.kind === 'LOSS') {
    const lost = `you lost ${money(Math.abs(Number(a.profit)))} on it ${period}`
    return back ? `${back}; ${lost}.` : `${lost.charAt(0).toUpperCase()}${lost.slice(1)}.`
  }
  return `${back ?? 'Many of its orders came back'}. Still in profit ${period}, but returns are eating it.`
}
