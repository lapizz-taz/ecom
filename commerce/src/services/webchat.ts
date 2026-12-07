import { functionHeaders, functionResult } from '@/lib/functions'
import { functionsUrl } from '@/lib/env'
import { AppError } from '@/lib/errors'
import { merchantFetch } from '@/lib/merchant'
import { supabase } from '@/lib/supabase'

// The website chat bubble: settings for the team (Messaging → Channels) and the visitor's side on the storefront.

export interface WebchatSettings {
  enabled: boolean; title: string | null; greeting: string; channel_id: string | null
  store_name: string | null; website_on: boolean; chats_7d: number; last_message_at: string | null; can_manage: boolean
}

const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await (supabase.rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(fn, args)
  if (error) throw error
  return data as T
}

/** Null before the website chat SQL is installed (the card stays hidden). */
export const webchatSettings = () => rpc<WebchatSettings>('webchat_settings_view').catch((e: unknown) => {
  if (/webchat_settings_view|function .* does not exist|schema cache/i.test(String((e as Error)?.message ?? e))) return null
  throw e
})
export const webchatSave = (p: { enabled: boolean; title?: string | null; greeting?: string | null }) => rpc<WebchatSettings>('webchat_settings_save', { p })

// ---------------------------------------------------------------- visitor side
export interface WebchatMessage { id: string; at: string; text: string | null; from: 'visitor' | 'team' | 'assistant' | 'auto'; images: string[] }
export interface WebchatThread { chat: { title: string; greeting: string } | null; messages: WebchatMessage[] }

const SECRET_KEY = 'ff-webchat'

/** This browser's chat secret (its hash names the chat on the server); made once and kept. */
export function webchatSecret(merchant: string): string {
  const key = `${SECRET_KEY}:${merchant}`
  try {
    const saved = localStorage.getItem(key)
    if (saved && /^[0-9a-f]{64}$/.test(saved)) return saved
  } catch { /* private window: a chat for this visit only */ }
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const secret = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  try { localStorage.setItem(key, secret) } catch { /* ignore */ }
  return secret
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  let res: Response
  try {
    res = await merchantFetch(`${functionsUrl('inbox')}?webchat=1`, {
      method: 'POST', headers: { ...(await functionHeaders()), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    throw new AppError('Network problem — please try again', 'NETWORK')
  }
  return functionResult<T>(res)
}

export const webchatSend = (secret: string, text: string, page?: string) => call<WebchatThread>({ action: 'send', secret, text, ...(page ? { page } : {}) })
export const webchatPoll = (secret: string, after?: string | null) => call<WebchatThread>({ action: 'poll', secret, ...(after ? { after } : {}) })
