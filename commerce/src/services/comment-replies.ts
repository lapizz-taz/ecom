import { invokeFunction } from '@/lib/functions'
import { fromJson } from '@/lib/json'
import { supabase } from '@/lib/supabase'
import type { InboxPlatform } from '@/services/inbox'

// Messaging → Comment replies: defaults for every post (public replies, private replies, automatic comment removal,
// live videos), each post's own settings, and trying a comment (nothing is posted).

export type RemovalAction = 'DELETE' | 'HIDE' | 'OFF'
export interface ReplySettings { on: boolean; mode: 'AI' | 'TEXT'; text: string; say_price?: boolean }
export interface RemovalSettings {
  on: boolean; bad_words: RemovalAction; links: RemovalAction; phones: RemovalAction
  words: string[]; words_action: 'DELETE' | 'HIDE'; allow: string[]; ai_check: boolean
}
export interface CommentSettings {
  saved: boolean
  public: ReplySettings
  private: ReplySettings
  removal: RemovalSettings
  live_videos: boolean
  /** Empty: every Page and Instagram account. */
  channel_ids: string[]
}
export interface CommentActivity {
  id: string; kind: 'MODERATION' | 'COMMENT_REPLY'; status: 'SENT' | 'FAILED' | 'SKIPPED' | 'DONE'; action: 'DELETE' | 'HIDE' | 'PUBLIC' | 'PRIVATE' | null
  detail: string | null; created_at: string; conversation_id: string | null; comment: string; name: string | null; platform: InboxPlatform | null; post_caption: string | null
}
export interface CommentSettingsView {
  settings: CommentSettings
  can_manage: boolean
  ai: { available: boolean }
  channels: Array<{ id: string; platform: 'FACEBOOK' | 'INSTAGRAM'; name: string; status: string; receive_comments: boolean }>
  stats: { deleted: number; hidden: number; public: number; private: number; failed: number }
  recent: CommentActivity[]
}

export type PostMode = 'DEFAULT' | 'CUSTOM' | 'OFF'
export type PostTab = 'ALL' | 'CUSTOM' | 'OFF' | 'LIVE' | 'ADS'
export interface PostProduct { product_id: string; name: string; price_min: number | null; price_max: number | null; in_stock: boolean; image_url: string | null }
export interface PostRow {
  channel_id: string; platform: 'FACEBOOK' | 'INSTAGRAM'; external_id: string; caption: string | null; image_url: string | null; permalink: string | null
  media_type: string | null; is_ad: boolean; is_live: boolean; posted_at: string | null; likes: number | null; comments: number | null
  inbox_comments: number; last_comment_at: string | null; mode: PostMode
  public_reply: Partial<ReplySettings>; private_reply: Partial<ReplySettings>; note: string | null; products: PostProduct[]
}
export interface PostList { counts: { all: number; custom: number; off: number; live: number; ads: number; default: number }; total: number; posts: PostRow[] }

export interface CommentTry {
  removal: { action: 'DELETE' | 'HIDE'; reason: string; kind: string } | null
  public: { text: string; by: 'AI' | 'TEXT' } | null
  private: { text: string; by: 'AI' | 'TEXT' } | null
  notes: string[]
  ai: { abusive: boolean; abuse_reason: string | null; intent: string; language: 'BN' | 'EN' | 'BANGLISH' } | null
  ai_error: string | null
  source: 'DEFAULT' | 'POST' | 'OFF'
  why_not: string | null
  products: PostProduct[]
  ms: number
}
export interface CommentCheckRow { text: string; name: string; about: string; real: boolean; result: CommentTry }

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await supabase.rpc(fn as never, args as never)
  if (error) throw error
  return fromJson<T>(data)
}

export const commentSettings = () => rpc<CommentSettingsView>('inbox_comment_settings')
export const commentSettingsSave = (p: Partial<Omit<CommentSettings, 'saved' | 'removal'>> & { removal?: Partial<RemovalSettings> }) =>
  rpc<CommentSettingsView>('inbox_comment_settings_save', { p })
export const postSettingsList = (p: { channel_id?: string | null; tab?: PostTab; q?: string; limit?: number; offset?: number }) =>
  rpc<PostList>('inbox_post_settings_list', { p })
export const postSettingsSave = (p: {
  channel_id: string; post_external_id: string; mode: PostMode; public?: ReplySettings; private?: ReplySettings; product_ids?: string[]; note?: string | null
}) => rpc<{ mode: PostMode }>('inbox_post_settings_save', { p })

export const commentTry = (input: { channel_id: string; post_id: string; text: string; name?: string }) =>
  invokeFunction<CommentTry>('inbox', { action: 'comment_preview', ...input })
export const commentCheck = (input: { channel_id: string; post_id: string }) =>
  invokeFunction<{ results: CommentCheckRow[] }>('inbox', { action: 'comment_check', ...input })
export const loadPosts = (channel_id: string) => invokeFunction<{ ok: boolean; loaded: number }>('inbox', { action: 'comment_posts_load', channel_id })
/** Products for a post (the assistant's own product search: the product map's groups, then the catalog). */
export const productSearch = (q: string) => rpc<PostProduct[]>('ai_product_search', { p_query: q, p_limit: 8 })
