// Graph API calls the inbox makes: read a Page / Instagram account / WhatsApp
// number when it is connected, subscribe it to the app's webhooks, send
// messages and comment replies, and fetch WhatsApp media. Tokens go in the
// Authorization header, never in a URL; appsecret_proof is added when the
// store saved its app secret.
import { env } from '../env.ts'
import { MetaApiError } from '../meta/graph.ts'
import type { InboxAttachment } from './parse.ts'

type FetchFn = typeof fetch

/** Where a connected Page / Instagram account / WhatsApp number keeps its access token (integration_secret_*). */
export const inboxChannelKey = (id: string) => `inbox.channel.${id.replace(/-/g, '')}`

async function hmacHex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('')
}

export class InboxGraph {
  private readonly root: string
  constructor(private readonly token: string, private readonly appSecret = '', private readonly fetchFn: FetchFn = fetch) {
    const base = (env('META_GRAPH_URL') ?? 'https://graph.facebook.com').replace(/\/+$/, '')
    this.root = `${base}/${env('META_GRAPH_VERSION') ?? 'v23.0'}`
  }

  private async url(path: string, params: Record<string, string> = {}): Promise<URL> {
    const u = new URL(`${this.root}/${path.replace(/^\/+/, '')}`)
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
    if (this.appSecret) u.searchParams.set('appsecret_proof', await hmacHex(this.appSecret, this.token))
    return u
  }

  private async call<T>(url: URL, init: RequestInit = {}): Promise<T> {
    const response = await this.fetchFn(url.toString(), {
      ...init,
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30_000),
    })
    const text = await response.text()
    let body: Record<string, unknown> | null = null
    try {
      body = JSON.parse(text)
    } catch {
      // not JSON
    }
    const err = body?.error as { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } | undefined
    if (!response.ok || err) {
      throw new MetaApiError(friendly(err?.code, err?.error_subcode, err?.error_user_msg || err?.message || `HTTP ${response.status}`), err?.code, err?.error_subcode, response.status)
    }
    return (body ?? {}) as T
  }

  get<T = Record<string, unknown>>(path: string, params: Record<string, string> = {}): Promise<T> {
    return this.url(path, params).then((u) => this.call<T>(u))
  }

  post<T = Record<string, unknown>>(path: string, body: Record<string, unknown>, params: Record<string, string> = {}): Promise<T> {
    return this.url(path, params).then((u) => this.call<T>(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
  }

  delete<T = Record<string, unknown>>(path: string, params: Record<string, string> = {}): Promise<T> {
    return this.url(path, params).then((u) => this.call<T>(u, { method: 'DELETE' }))
  }

  postForm<T = Record<string, unknown>>(path: string, form: FormData): Promise<T> {
    return this.url(path).then((u) => this.call<T>(u, { method: 'POST', body: form }))
  }

  /** A file the Graph API hands out by URL (WhatsApp media), with the same token. */
  async download(url: string): Promise<{ bytes: Uint8Array; mime: string }> {
    const response = await this.fetchFn(url, { headers: { Authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new MetaApiError(`Could not download the file (HTTP ${response.status})`, undefined, undefined, response.status)
    return { bytes: new Uint8Array(await response.arrayBuffer()), mime: response.headers.get('content-type') ?? 'application/octet-stream' }
  }
}

/** Meta's error codes in words staff can act on. */
export function friendly(code: number | undefined, subcode: number | undefined, message: string): string {
  if (code === 190) return 'The access token expired or was revoked. Reconnect this channel with a new token.'
  if (code === 10 && subcode === 2018278) return 'More than 24 hours have passed since the customer last wrote, so Meta does not allow a normal reply.'
  if (code === 10 || code === 200) return `Meta refused: ${message} (check the app's permissions and that the Page is subscribed).`
  if (code === 131047) return 'More than 24 hours have passed since the customer last wrote. WhatsApp only allows an approved template now.'
  if (code === 131026) return 'WhatsApp could not deliver to this number (not on WhatsApp, or an old app version).'
  if (code === 551) return 'This person is not available right now (they may have blocked the Page).'
  if (code === 4 || code === 613 || code === 80006) return 'Meta asked us to slow down. Try again in a minute.'
  return `Meta: ${message}`
}

export const hint = (token: string) => `••••${token.slice(-4)}`

export interface OutgoingFile { name: string; mime: string; data: string /* base64 */ }

export function attachmentType(mime: string): 'image' | 'video' | 'audio' | 'file' {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return 'file'
}

function blobOf(file: OutgoingFile): Blob {
  const bin = atob(file.data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: file.mime })
}

export interface SendTarget {
  platform: 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP' | 'WEB'
  /** Page id (Messenger), Instagram account id, or WhatsApp phone number id. */
  account_id: string
  /** The Page that sends for an Instagram account. */
  page_id?: string | null
  kind: 'MESSAGE' | 'COMMENT'
  /** DMs: PSID / IGSID / WhatsApp number. Comments: the comment to answer. */
  to: string
  inside_window: boolean
}

export interface SendInput {
  text?: string
  file?: OutgoingFile
  image_url?: string
  /** WhatsApp: the message this answers. */
  reply_to_external_id?: string
  /** Comments: answer in the customer's inbox instead of under the post. */
  private_reply?: boolean
}

/** Sends one message; returns the platform's message id and what was attached. */
export async function sendMessage(g: InboxGraph, t: SendTarget, input: SendInput): Promise<{ external_id: string | null; attachments: InboxAttachment[]; recipient_id?: string | null }> {
  const text = input.text?.trim()
  // The store's website chat: nothing to send anywhere; the visitor's chat window picks the message up.
  if (t.platform === 'WEB') {
    if (input.file) throw new Error('Files cannot be sent in the website chat yet: send a link instead')
    return { external_id: `web-${crypto.randomUUID()}`, attachments: input.image_url ? [{ type: 'image', url: input.image_url }] : [] }
  }
  if (t.platform === 'WHATSAPP') {
    const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: t.to,
      ...(input.reply_to_external_id ? { context: { message_id: input.reply_to_external_id } } : {}) }
    let attachments: InboxAttachment[] = []
    let payload: Record<string, unknown>
    if (input.file) {
      const form = new FormData()
      form.set('messaging_product', 'whatsapp')
      form.set('type', input.file.mime)
      form.set('file', blobOf(input.file), input.file.name)
      const media = await g.postForm<{ id: string }>(`${t.account_id}/media`, form)
      const type = attachmentType(input.file.mime)
      const kind = type === 'file' ? 'document' : type
      payload = { ...base, type: kind, [kind]: { id: media.id, ...(kind === 'document' ? { filename: input.file.name } : {}), ...(text && kind !== 'audio' ? { caption: text } : {}) } }
      attachments = [{ type, media_id: media.id, mime: input.file.mime, name: input.file.name }]
    } else if (input.image_url) {
      payload = { ...base, type: 'image', image: { link: input.image_url, ...(text ? { caption: text } : {}) } }
      attachments = [{ type: 'image', url: input.image_url }]
    } else {
      payload = { ...base, type: 'text', text: { body: text ?? '', preview_url: true } }
    }
    const r = await g.post<{ messages?: Array<{ id: string }> }>(`${t.account_id}/messages`, payload)
    return { external_id: r.messages?.[0]?.id ?? null, attachments }
  }

  // Comments answered under the post.
  if (t.kind === 'COMMENT' && !input.private_reply) {
    if (!text) throw new MetaApiError('Write a reply first; files cannot be posted as a comment reply.')
    const r = t.platform === 'FACEBOOK'
      ? await g.post<{ id?: string }>(`${t.to}/comments`, { message: text })
      : await g.post<{ id?: string }>(`${t.to}/replies`, { message: text })
    return { external_id: r.id ?? null, attachments: [] }
  }

  // Messenger and Instagram DMs (or a private reply to a comment).
  const sender = t.platform === 'INSTAGRAM' ? (t.page_id ?? t.account_id) : t.account_id
  const recipient = t.kind === 'COMMENT' ? { comment_id: t.to } : { id: t.to }
  const window = t.kind === 'COMMENT' || t.inside_window
    ? { messaging_type: 'RESPONSE' }
    : { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }
  let attachments: InboxAttachment[] = []
  let message: Record<string, unknown>
  if (input.file) {
    const type = attachmentType(input.file.mime)
    const form = new FormData()
    form.set('message', JSON.stringify({ attachment: { type, payload: { is_reusable: true } } }))
    if (t.platform === 'INSTAGRAM') form.set('platform', 'instagram')
    form.set('filedata', blobOf(input.file), input.file.name)
    const up = await g.postForm<{ attachment_id: string }>(`${sender}/message_attachments`, form)
    message = { attachment: { type, payload: { attachment_id: up.attachment_id } } }
    attachments = [{ type, mime: input.file.mime, name: input.file.name }]
  } else if (input.image_url) {
    message = { attachment: { type: 'image', payload: { url: input.image_url, is_reusable: true } } }
    attachments = [{ type: 'image', url: input.image_url }]
  } else {
    message = { text: text ?? '' }
  }
  const r = await g.post<{ message_id?: string; recipient_id?: string }>(`${sender}/messages`, { recipient, ...window, message }).catch((e: unknown) => {
    throw t.kind === 'COMMENT' ? privateReplyError(e) : e
  })
  // A file goes as its own message; a caption follows as text.
  if ((input.file || input.image_url) && text) {
    await g.post(`${sender}/messages`, { recipient, ...window, message: { text } })
  }
  // A private reply to a comment: Meta also says who it went to (the chat it starts is theirs).
  return { external_id: r.message_id ?? null, attachments, ...(t.kind === 'COMMENT' ? { recipient_id: r.recipient_id ?? null } : {}) }
}

/** A product as a card: its photo, name, price and the page to open (null when the store has no page for it). */
export interface CardInput { title: string; subtitle: string; image_url: string | null; url: string | null }

const cut = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t)
/** A card in words: the name, the price, the link. */
export const cardText = (c: CardInput) => [c.title, c.subtitle, c.url].filter(Boolean).join('\n')

/**
 * Products as cards. Messenger and Instagram show them side by side (a generic template: photo, name, price and a
 * button to the product's page, up to 10); WhatsApp has no such card for a free reply, so each product goes as its
 * photo with the name, price and link under it; the website chat shows the same. Each message sent comes back with
 * its words for the inbox. When Meta refuses the cards, the products go once more as plain text, so the customer still
 * gets every name and price.
 */
export async function sendCards(g: InboxGraph, t: SendTarget, cards: CardInput[], view: string): Promise<Array<{ external_id: string | null; attachments: InboxAttachment[]; body: string }>> {
  const list = cards.slice(0, 10)
  if (!list.length) return []
  if (t.platform === 'WEB' || t.platform === 'WHATSAPP' || t.kind === 'COMMENT') {
    const out: Array<{ external_id: string | null; attachments: InboxAttachment[]; body: string }> = []
    for (const c of list) {
      const body = cardText(c)
      // A photo the platform cannot fetch (not https, or refused) does not stop the rest: that product goes as text.
      const photo = c.image_url?.startsWith('https://') ? c.image_url : null
      const r = await (photo ? sendMessage(g, t, { image_url: photo, text: body }).catch(() => null) : Promise.resolve(null))
        ?? await sendMessage(g, t, { text: body })
      out.push({ ...r, body })
    }
    return out
  }
  const sender = t.platform === 'INSTAGRAM' ? (t.page_id ?? t.account_id) : t.account_id
  const window = t.inside_window ? { messaging_type: 'RESPONSE' } : { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }
  const elements = list.map((c) => ({
    title: cut(c.title, 80),
    subtitle: cut(c.subtitle, 80),
    ...(c.image_url?.startsWith('https://') ? { image_url: c.image_url } : {}),
    // Messenger opens the page when the card itself is tapped; Instagram has the button only.
    ...(c.url && t.platform === 'FACEBOOK' ? { default_action: { type: 'web_url', url: c.url } } : {}),
    ...(c.url ? { buttons: [{ type: 'web_url', url: c.url, title: cut(view, 20) }] } : {}),
  }))
  const body = list.map((c) => `• ${c.title}: ${c.subtitle}`).join('\n')
  const attachments: InboxAttachment[] = list.filter((c) => c.image_url).map((c) => ({ type: 'image' as const, url: c.image_url! }))
  try {
    const r = await g.post<{ message_id?: string }>(`${sender}/messages`, {
      recipient: { id: t.to }, ...window,
      message: { attachment: { type: 'template', payload: { template_type: 'generic', elements } } },
    })
    return [{ external_id: r.message_id ?? null, attachments, body }]
  } catch (e) {
    console.warn(`Product cards refused by Meta, sent as text instead: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`)
    const text = list.map(cardText).join('\n\n')
    const r = await sendMessage(g, t, { text: text.length > 1990 ? `${text.slice(0, 1989)}…` : text })
    return [{ ...r, body: text }]
  }
}

/**
 * Meta allows one private message per comment, within 7 days of it. Its own wording ("(#-1) The comment
 * you are trying to reply to, already has a reply") does not say what to do; this does.
 */
export function privateReplyError(e: unknown): unknown {
  const text = e instanceof Error ? e.message : String(e)
  if (/already has a reply|already been replied|already replied/i.test(text)) {
    return new MetaApiError('Meta allows one private message per comment, and this comment already has one. When the customer answers it, the chat carries on in Inbox.')
  }
  if (/outside of (the )?allowed window|7 days|too old/i.test(text)) {
    return new MetaApiError('Meta allows a private message only within 7 days of the comment. Reply in public instead.')
  }
  return e
}

export type CommentOp = 'like' | 'unlike' | 'hide' | 'unhide' | 'delete'

/** Like, hide or delete a Facebook or Instagram comment (or the Page's own reply). */
export async function commentAction(g: InboxGraph, platform: 'FACEBOOK' | 'INSTAGRAM', commentId: string, op: CommentOp): Promise<void> {
  if (platform === 'INSTAGRAM') {
    if (op === 'like' || op === 'unlike') throw new MetaApiError('Instagram does not let apps like comments. Reply to it instead.')
    if (op === 'delete') await g.delete(commentId)
    else await g.post(commentId, {}, { hide: op === 'hide' ? 'true' : 'false' })
    return
  }
  if (op === 'like') await g.post(`${commentId}/likes`, {})
  else if (op === 'unlike') await g.delete(`${commentId}/likes`)
  else if (op === 'delete') await g.delete(commentId)
  else await g.post(commentId, { is_hidden: op === 'hide' })
}

export interface PostDetails {
  caption: string | null; image_url: string | null; permalink: string | null; media_type: string | null
  posted_at: string | null; likes: number | null; shares: number | null; comments: number | null; is_ad: boolean
  /** A live video (Facebook Live, Instagram Live), on now or ended. */
  is_live?: boolean
}

type FbPost = {
  message?: string; full_picture?: string; permalink_url?: string; created_time?: string; status_type?: string
  shares?: { count?: number }; reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } }
  is_eligible_for_promotion?: boolean; promotion_status?: string
}
type IgMedia = {
  caption?: string; media_url?: string; thumbnail_url?: string; permalink?: string; timestamp?: string
  like_count?: number; comments_count?: number; media_type?: string; media_product_type?: string
}

/** The caption, picture, link and counts of the post or ad a comment is on. */
export async function fetchPost(g: InboxGraph, platform: 'FACEBOOK' | 'INSTAGRAM', postId: string): Promise<PostDetails> {
  if (platform === 'INSTAGRAM') {
    const m = await g.get<IgMedia>(postId, { fields: 'caption,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,media_type,media_product_type' })
    return {
      caption: m.caption ?? null, image_url: m.media_type === 'VIDEO' ? (m.thumbnail_url ?? null) : (m.media_url ?? m.thumbnail_url ?? null),
      permalink: m.permalink ?? null, media_type: m.media_product_type === 'REELS' ? 'REELS' : (m.media_type ?? null), posted_at: m.timestamp ?? null,
      likes: m.like_count ?? null, shares: null, comments: m.comments_count ?? null, is_ad: m.media_product_type === 'AD',
    }
  }
  const p = await g.get<FbPost>(postId, {
    fields: 'message,full_picture,permalink_url,created_time,status_type,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)',
  })
  return {
    caption: p.message ?? null, image_url: p.full_picture ?? null, permalink: p.permalink_url ?? null, media_type: p.status_type ?? null,
    posted_at: p.created_time ?? null, likes: p.reactions?.summary?.total_count ?? null, shares: p.shares?.count ?? null,
    comments: p.comments?.summary?.total_count ?? null, is_ad: false,
    ...(p.status_type === 'added_video' && (await isLiveVideo(g, postId)) ? { is_live: true } : {}),
  }
}

/** Whether a Facebook video post is a live video: its video has a live status (live now, or a past broadcast). */
async function isLiveVideo(g: InboxGraph, postId: string): Promise<boolean> {
  const a = await g.get<{ attachments?: { data?: Array<{ type?: string; target?: { id?: string } }> } }>(postId, { fields: 'attachments{type,target{id}}' }).catch(() => null)
  const att = a?.attachments?.data?.[0]
  if (att?.type && /live/i.test(att.type)) return true
  if (!att?.target?.id) return false
  const v = await g.get<{ live_status?: string }>(att.target.id, { fields: 'live_status' }).catch(() => null)
  return !!v?.live_status
}

/** The Page's (or Instagram account's) latest posts, for Post settings: up to `limit`, newest first. */
export async function fetchRecentPosts(g: InboxGraph, platform: 'FACEBOOK' | 'INSTAGRAM', accountId: string, limit = 25): Promise<Array<PostDetails & { external_id: string }>> {
  if (platform === 'INSTAGRAM') {
    const r = await g.get<{ data?: Array<IgMedia & { id: string }> }>(`${accountId}/media`, {
      fields: 'id,caption,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,media_type,media_product_type', limit: String(limit),
    })
    return (r.data ?? []).map((m) => ({
      external_id: m.id, caption: m.caption ?? null, image_url: m.media_type === 'VIDEO' ? (m.thumbnail_url ?? null) : (m.media_url ?? m.thumbnail_url ?? null),
      permalink: m.permalink ?? null, media_type: m.media_product_type === 'REELS' ? 'REELS' : (m.media_type ?? null), posted_at: m.timestamp ?? null,
      likes: m.like_count ?? null, shares: null, comments: m.comments_count ?? null, is_ad: m.media_product_type === 'AD',
    }))
  }
  const r = await g.get<{ data?: Array<FbPost & { id: string; is_published?: boolean }> }>(`${accountId}/posts`, {
    fields: 'id,message,full_picture,permalink_url,created_time,status_type,is_published,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)',
    limit: String(limit),
  })
  const posts = (r.data ?? []).map((p) => ({
    external_id: p.id, caption: p.message ?? null, image_url: p.full_picture ?? null, permalink: p.permalink_url ?? null, media_type: p.status_type ?? null,
    posted_at: p.created_time ?? null, likes: p.reactions?.summary?.total_count ?? null, shares: p.shares?.count ?? null,
    comments: p.comments?.summary?.total_count ?? null, is_ad: p.is_published === false, is_live: false,
  }))
  // Video posts: which are live videos (the latest ten).
  for (const p of posts.filter((x) => x.media_type === 'added_video').slice(0, 10)) p.is_live = await isLiveVideo(g, p.external_id)
  return posts
}
