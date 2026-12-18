// Graph API calls the inbox makes: read a Page / Instagram account / WhatsApp
// number when it is connected, subscribe it to the app's webhooks, send
// messages and comment replies, and fetch WhatsApp media. Tokens go in the
// Authorization header, never in a URL; appsecret_proof is added when the
// store saved its app secret.
import { env } from '../env.ts'
import { MetaApiError } from '../meta/graph.ts'
import type { InboxAttachment } from './parse.ts'
import { BodyTooLargeError, isPublicHttpUrl, readCapped, safeFetch } from '../net.ts'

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
    const err = body?.error as { message?: string; code?: number; error_subcode?: number; error_user_msg?: string; fbtrace_id?: string } | undefined
    if (!response.ok || err) {
      const said = err?.error_user_msg || err?.message || `HTTP ${response.status}`
      throw new MetaApiError(friendly(err?.code, err?.error_subcode, said), err?.code, err?.error_subcode, response.status,
        typeof err?.fbtrace_id === 'string' ? err.fbtrace_id.slice(0, 40) : undefined, said.slice(0, 300))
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

  /**
   * A product photo as a file we upload ourselves, so Meta never has to fetch it: when Meta fetches a Shopify photo by
   * its link it refuses it ("(#100) Upload attachment failure", seen live on 8 Dec 2026). JPEG, PNG or GIF only (what
   * Messenger and WhatsApp take), at most 8 MB; null when the photo cannot be had. Never sends the token.
   */
  async photoFile(url: string): Promise<OutgoingFile | null> {
    return (await this.photo(url)).file ?? null
  }

  /** The same, with why it could not be had (kept in the answer's record, never the token or a customer's words). */
  async photo(url: string): Promise<{ file?: OutgoingFile; why?: string }> {
    if (!/^https?:\/\//i.test(url)) return { why: 'not a web link' }
    // Public web addresses only, each redirect checked again (#43).
    if (!isPublicHttpUrl(url, { allowHttp: true })) return { why: 'not a public web address' }
    const started = Date.now()
    try {
      // 8 seconds at most: a slow photo must not use up the call (the owner's live chat, 14 Dec 2026).
      const response = await safeFetch(url, { headers: { Accept: 'image/jpeg,image/png;q=0.9,image/gif;q=0.5' }, signal: AbortSignal.timeout(8_000) },
        { allowHttp: true, fetchImpl: this.fetchFn })
      const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase().replace('image/jpg', 'image/jpeg')
      // A body that is not read keeps its connection open, and a Worker has only six at a time: always let it go.
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return { why: `the photo server answered HTTP ${response.status}` }
      }
      if (!/^image\/(jpeg|png|gif)$/.test(mime)) {
        await response.body?.cancel().catch(() => undefined)
        return { why: `the photo server sent ${mime || 'no type'}` }
      }
      // Read only up to the limit (#68).
      let bytes: Uint8Array
      try {
        bytes = await readCapped(response, 8_000_000)
      } catch (e) {
        if (e instanceof BodyTooLargeError) return { why: 'the photo is over 8,000,000 bytes' }
        throw e
      }
      if (!bytes.length) return { why: 'the photo is 0 bytes' }
      return { file: { name: `photo.${mime === 'image/jpeg' ? 'jpg' : mime.slice(6)}`, mime, data: '', bytes } }
    } catch (e) {
      return { why: `the photo could not be fetched in ${Math.round((Date.now() - started) / 100) / 10} s (${e instanceof Error ? e.name : 'error'})` }
    }
  }

  /** A file the Graph API hands out by URL (WhatsApp media), with the same token. */
  async download(url: string): Promise<{ bytes: Uint8Array; mime: string }> {
    const response = await this.fetchFn(url, { headers: { Authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new MetaApiError(`Could not download the file (HTTP ${response.status})`, undefined, undefined, response.status)
    return { bytes: await readCapped(response, 25_000_000), mime: response.headers.get('content-type') ?? 'application/octet-stream' }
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

/**
 * Why a message did not go, for the team and for what happens next:
 *   RESTRICTED   Meta has stopped this Page (or the person who connected it) from sending for a while
 *   TOKEN        the connection's token expired or was revoked
 *   PERMISSION   the app may not message for this Page (a permission, or the Page is not subscribed)
 *   WINDOW       more than 24 hours since the customer wrote
 *   UNREACHABLE  this customer cannot get messages (blocked the Page, left)
 *   RATE         Meta asked us to slow down: trying again later works
 *   UNCONFIRMED  no answer from Meta (a timeout, its servers failing): the message may or may not have arrived
 *   OTHER        anything else Meta refused
 */
export type SendFailureKind = 'RESTRICTED' | 'TOKEN' | 'PERMISSION' | 'WINDOW' | 'UNREACHABLE' | 'RATE' | 'UNCONFIRMED' | 'OTHER'
export interface SendFailure {
  kind: SendFailureKind
  /** Trying again by itself cannot help: a person has to act (or wait for Meta). */
  final: boolean
  /** What the store owner does about it (shown beside the channel); null when there is nothing to do. */
  action: string | null
  status?: number; code?: number; subcode?: number; trace?: string
}

/** How a Meta hold on the Page starts, where it is noted beside the channel (the runner pauses on it). */
export const PAGE_ON_HOLD = 'Meta has temporarily stopped this Page from sending messages.'

const ACTIONS: Record<SendFailureKind, string | null> = {
  RESTRICTED: `${PAGE_ON_HOLD} Fullfilio cannot lift this. Open Meta Business Suite → Inbox, and Page Quality (or Account Quality for the account that connected the Page), to see the restriction and when it ends. Customer messages still arrive here. The AI assistant keeps its chats and tries again by itself every 20 minutes until Meta lifts it (nothing is sent meanwhile).`,
  TOKEN: 'The connection to this Page expired or was revoked. Connect it again under Messaging → Channels (its chats stay).',
  PERMISSION: 'Meta did not let Fullfilio message for this Page. Connect it again under Messaging → Channels and allow every permission asked (messages and Page access); in Meta Business Suite check that Fullfilio is still connected to the Page.',
  WINDOW: null,
  UNREACHABLE: null,
  RATE: null,
  UNCONFIRMED: null,
  OTHER: null,
}

/** Reads a failed send: Meta's refusal by its code and words, or no answer at all. */
export function sendFailure(e: unknown): SendFailure {
  if (!(e instanceof MetaApiError)) {
    // No answer from Meta (a timeout, the connection lost): the message may have arrived.
    const name = (e as { name?: string } | null)?.name ?? ''
    const lost = name === 'TimeoutError' || name === 'AbortError' || /timed? ?out|aborted|network|fetch failed|ECONNRESET|socket/i.test((e as Error)?.message ?? '')
    return { kind: lost ? 'UNCONFIRMED' : 'OTHER', final: lost, action: null }
  }
  const { code, subcode, status, trace } = e
  const said = `${e.detail ?? ''} ${e.message}`
  const kind: SendFailureKind = code === 190 || code === 102 ? 'TOKEN'
    : (code === 10 && subcode === 2018278) || code === 131047 ? 'WINDOW'
    : code === 551 || subcode === 1545041 || code === 131026 ? 'UNREACHABLE'
    // Meta's own words for a Page or account it has put on hold ("You are temporarily restricted from sending messages").
    : code === 368 || /restrict|temporarily blocked|deemed abusive|spam/i.test(said) ? 'RESTRICTED'
    : code !== undefined && ([4, 17, 32, 613].includes(code) || (code >= 80000 && code <= 80014)) ? 'RATE'
    : code === 10 || code === 200 || (code !== undefined && code > 200 && code < 300) ? 'PERMISSION'
    : status !== undefined && status >= 500 ? 'UNCONFIRMED'
    : 'OTHER'
  return { kind, final: kind !== 'RATE' && kind !== 'OTHER', action: ACTIONS[kind], status, code, subcode, trace }
}

/**
 * A failed send in words for the message's record, the run and the error log: what it means, then Meta's own numbers
 * for it (HTTP status, error code and subcode, its trace id). Never a token.
 */
export function failureText(e: unknown): string {
  const f = sendFailure(e)
  const message = e instanceof Error ? e.message : String(e)
  // A private reply to a comment that Meta will not take (code 100, subcode 2534025): a comment gets one private
  // reply only, within 7 days, so a second one, or one on an old comment, is refused. Said plainly (11 Dec 2026).
  const privateReply = e instanceof MetaApiError && (e.subcode === 2534025 || /invalid for a private reply/i.test(`${e.detail ?? ''} ${e.message}`))
  const head = privateReply ? 'Meta did not take the private message: a comment can get one private reply only, within 7 days of the comment. Reply under the comment instead'
    : f.kind === 'RESTRICTED' ? 'Meta has temporarily stopped this Page from sending messages'
    : f.kind === 'UNCONFIRMED' ? 'Delivery unconfirmed: Meta did not answer in time, so the message may or may not have arrived' : message
  const facts = [f.status ? `HTTP ${f.status}` : '', f.code !== undefined ? `code ${f.code}` : '', f.subcode !== undefined ? `subcode ${f.subcode}` : '', f.trace ? `trace ${f.trace}` : ''].filter(Boolean).join(', ')
  const said = f.kind === 'RESTRICTED' && e instanceof MetaApiError && e.detail ? ` Meta said: "${e.detail.slice(0, 160)}"` : ''
  return `${head}${said ? `.${said}` : ''}${facts ? ` [${facts}]` : ''}`.slice(0, 480)
}

export const hint = (token: string) => `••••${token.slice(-4)}`

export interface OutgoingFile {
  name: string
  mime: string
  /** base64 (files the team attaches); empty when `bytes` is given. */
  data: string
  /** The raw bytes (product photos): sent as they are, without turning them into base64 and back. */
  bytes?: Uint8Array
}


/**
 * A product photo as we fetch it to upload it ourselves: an http or https link (null otherwise, e.g. a drawn
 * placeholder), a Shopify photo as a JPEG at most 1080 px wide instead of the original (often a large PNG), which
 * Shopify's image server makes from the same link (`width`, `format`). A WooCommerce shop's photo on plain http is
 * fetched too: Meta gets the bytes, never that link.
 */
export function photoSource(url: string | null | undefined): string | null {
  if (!url || !/^https?:\/\//i.test(url)) return null
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.hostname === 'cdn.shopify.com' || u.pathname.includes('/cdn/shop/')) {
    if (!u.searchParams.has('width') && !u.searchParams.has('height')) u.searchParams.set('width', '1080')
    if (!u.searchParams.has('format')) u.searchParams.set('format', 'jpg')
  }
  return u.toString()
}

/** A product photo's link as Meta may be given it (a card's picture, a WhatsApp image by link): https only, else null. */
export function sendablePhoto(url: string | null | undefined): string | null {
  const u = photoSource(url)
  return u && /^https:\/\//i.test(u) ? u : null
}

export function attachmentType(mime: string): 'image' | 'video' | 'audio' | 'file' {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return 'file'
}

function blobOf(file: OutgoingFile): Blob {
  if (file.bytes) return new Blob([file.bytes], { type: file.mime })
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
  /** A photo already uploaded for this chat (uploadPhoto: Messenger/Instagram attachment id, WhatsApp media id), sent by its id. */
  media_id?: string
  /** Send `image_url` by its link only: no copy fetched or uploaded (it was tried already). */
  by_link?: boolean
  /** WhatsApp: the message this answers. */
  reply_to_external_id?: string
  /** Comments: answer in the customer's inbox instead of under the post. */
  private_reply?: boolean
}

/** Sends one message; returns the platform's message id and what was attached. */
export async function sendMessage(g: InboxGraph, t: SendTarget, input: SendInput): Promise<{ external_id: string | null; attachments: InboxAttachment[]; recipient_id?: string | null; caption_id?: string | null; attachment_id?: string | null }> {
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
    let payload: Record<string, unknown> | null = null
    // A photo uploaded beforehand goes by its id; else a product photo goes as a file we upload, like Messenger's (else by
    // its link, as before).
    if (input.media_id) {
      payload = { ...base, type: 'image', image: { id: input.media_id, ...(text ? { caption: text } : {}) } }
      attachments = input.image_url ? [{ type: 'image', url: input.image_url }] : []
    }
    const photo = !payload && !input.file && !input.by_link && input.image_url ? await g.photoFile(photoSource(input.image_url) ?? input.image_url) : null
    const file = payload ? null : input.file ?? photo
    if (file) {
      const form = new FormData()
      form.set('messaging_product', 'whatsapp')
      form.set('type', file.mime)
      form.set('file', blobOf(file), file.name)
      const media = await g.postForm<{ id: string }>(`${t.account_id}/media`, form).catch((e: unknown) => {
        if (!photo) throw e
        return null
      })
      if (media) {
        const type = attachmentType(file.mime)
        const kind = type === 'file' ? 'document' : type
        payload = { ...base, type: kind, [kind]: { id: media.id, ...(kind === 'document' ? { filename: file.name } : {}), ...(text && kind !== 'audio' ? { caption: text } : {}) } }
        attachments = photo ? [{ type: 'image', url: input.image_url! }] : [{ type, media_id: media.id, mime: file.mime, name: file.name }]
      }
    }
    if (payload) {
      // Sent below.
    } else if (input.image_url) {
      payload = { ...base, type: 'image', image: { link: sendablePhoto(input.image_url) ?? input.image_url, ...(text ? { caption: text } : {}) } }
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
  let message: Record<string, unknown> | null = null
  // A product photo goes as a file we upload: Meta refuses to fetch a Shopify photo by its link ("(#100) Upload
  // attachment failure"). When it cannot be had or uploaded, the link is tried as before.
  if (input.media_id) {
    message = { attachment: { type: 'image', payload: { attachment_id: input.media_id } } }
    attachments = input.image_url ? [{ type: 'image', url: input.image_url }] : []
  }
  const photo = !message && !input.file && !input.by_link && input.image_url ? await g.photoFile(photoSource(input.image_url) ?? input.image_url) : null
  const file = message ? null : input.file ?? photo
  if (file) {
    const type = attachmentType(file.mime)
    const form = new FormData()
    form.set('message', JSON.stringify({ attachment: { type, payload: { is_reusable: true } } }))
    if (t.platform === 'INSTAGRAM') form.set('platform', 'instagram')
    form.set('filedata', blobOf(file), file.name)
    const up = await g.postForm<{ attachment_id: string }>(`${sender}/message_attachments`, form).catch((e: unknown) => {
      if (!photo) throw e
      return null
    })
    if (up) {
      message = { attachment: { type, payload: { attachment_id: up.attachment_id } } }
      attachments = photo ? [{ type: 'image', url: input.image_url! }] : [{ type, mime: file.mime, name: file.name }]
    }
  }
  if (message) {
    // Sent below.
  } else if (input.image_url) {
    message = { attachment: { type: 'image', payload: { url: sendablePhoto(input.image_url) ?? input.image_url, is_reusable: true } } }
    attachments = [{ type: 'image', url: input.image_url }]
  } else {
    message = { text: text ?? '' }
  }
  const r = await g.post<{ message_id?: string; recipient_id?: string; attachment_id?: string }>(`${sender}/messages`, { recipient, ...window, message }).catch((e: unknown) => {
    throw t.kind === 'COMMENT' ? privateReplyError(e) : e
  })
  // A file goes as its own message; a caption follows as text (its own message id, so a reply to it is understood).
  let caption: string | null = null
  if ((input.file || input.image_url || input.media_id) && text) {
    caption = (await g.post<{ message_id?: string }>(`${sender}/messages`, { recipient, ...window, message: { text } })).message_id ?? null
  }
  // A private reply to a comment: Meta also says who it went to (the chat it starts is theirs).
  return { external_id: r.message_id ?? null, attachments, ...(t.kind === 'COMMENT' ? { recipient_id: r.recipient_id ?? null } : {}), ...(caption ? { caption_id: caption } : {}),
    ...(r.attachment_id ? { attachment_id: r.attachment_id } : {}) }
}

/**
 * A product as a card: its photo, name, price, main feature ("Gold plated stainless steel") and the page to open (null
 * when the store has no page for it).
 */
export interface CardInput { product_id?: string; title: string; subtitle: string; feature?: string | null; image_url: string | null; url: string | null }

const cut = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t)
/** A card in words: the name, the price, the link. */
export const cardText = (c: CardInput) => [c.title, c.subtitle, c.feature, c.url].filter(Boolean).join('\n')

/** What the inbox records for each message one product went as: its words, its photo (with the product it shows). */
export interface SentCard { external_id: string | null; attachments: InboxAttachment[]; body: string }

/** Up to this many products go one by one (the owner: every product of the kind). */
export const MAX_SENT_CARDS = 20

/**
 * Products one by one, each as its photo with the name, price and link under it (the owner's way, 8 Dec 2026: "one by
 * one product pic and price"). The photo is uploaded as a file (Meta refuses to fetch a Shopify photo by its link,
 * "(#100) Upload attachment failure"); when it cannot be had, Messenger and Instagram get a card with the photo's link
 * (Meta shows it from there), else the product goes as text, so the customer always gets every name and price. Each
 * message sent comes back with its words for the inbox.
 *
 * `max`: at most this many go now; with `deadline`, none is started past it. The ones not sent come back in `rest`, for
 * the caller to send in a later call (or as text): one call must end in time and within the server's request limit.
 * `onSent` gets each message right after Meta took it, in order, while the next ones are sent (the inbox records it
 * before Meta's own echo of it arrives). `next` is asked after each product: false stops the batch there (the customer
 * wrote again, a person took the chat over), and what was not sent comes back in `rest` with `stopped`.
 */
export async function sendCardsBatch(g: InboxGraph, t: SendTarget, cards: CardInput[], view: string,
  opts: { deadline?: number; max?: number; onSent?: (r: SentCard) => Promise<void>; next?: () => Promise<boolean>; onIssue?: (issue: string) => void } = {}): Promise<{ sent: SentCard[]; rest: CardInput[]; stopped?: boolean }> {
  const all = cards.slice(0, MAX_SENT_CARDS)
  const list = all.slice(0, Math.max(0, opts.max ?? all.length))
  // Messenger and Instagram: the photo goes by its link (Meta fetches the JPEG copy itself), or by the id Meta gave
  // it before; nothing is downloaded or uploaded here first (photoFirst). WhatsApp: each photo starts uploading at
  // once, four at a time (none started past the deadline), and each product goes as soon as its own photo is ready.
  const uploads = t.platform === 'WEB' || t.kind === 'COMMENT' || byLink(t)
    ? list.map((c) => Promise.resolve(byLink(t) ? knownPhoto(t, photoSource(c.image_url)) : null))
    : startPool(list, 4, async (c) => {
      const source = photoSource(c.image_url)
      if (!source) return null
      const got = await productPhoto(g, t, source)
      if (!got.id && got.why) opts.onIssue?.(`${c.title}: ${got.why}`)
      return got.id ?? null
    }, opts.deadline)
  const sent: SentCard[] = []
  // What was sent is handed over one after another, in order, without holding up the next send.
  let handed: Promise<void> = Promise.resolve()
  const hand = (rs: SentCard[]) => {
    sent.push(...rs)
    if (opts.onSent) for (const r of rs) handed = handed.then(() => opts.onSent!(r)).catch(() => undefined)
  }
  try {
    for (const [i, c] of list.entries()) {
      const uploaded = await beforeDeadline(uploads[i], opts.deadline)
      // Out of time (the call must end before the server stops it): the rest is the caller's.
      if (uploaded === LATE || (opts.deadline && Date.now() > opts.deadline)) {
        if (uploaded === LATE) opts.onIssue?.(`${c.title}: its photo was not ready before the call had to end`)
        return { sent, rest: all.slice(i) }
      }
      hand(await sendCard(g, t, c, view, uploaded, (why) => opts.onIssue?.(`${c.title}: ${why}`)))
      if (opts.next && !(await opts.next())) return { sent, rest: all.slice(i + 1), stopped: true }
    }
    return { sent, rest: all.slice(list.length) }
  } finally {
    await handed
  }
}

/** The products not sent as photos, in one message as text, so every name and price still reaches the customer. */
export async function sendCardsAsText(g: InboxGraph, t: SendTarget, cards: CardInput[]): Promise<SentCard[]> {
  if (!cards.length) return []
  const body = cards.map(cardText).join('\n\n')
  const r = await sendMessage(g, t, { text: body.length > 1990 ? `${body.slice(0, 1989)}…` : body })
  return [{ external_id: r.external_id, attachments: r.attachments, body }]
}

/** Every product now: as photos while there is time, the rest in one message as text. */
export async function sendCards(g: InboxGraph, t: SendTarget, cards: CardInput[], view: string, opts: { deadline?: number } = {}): Promise<SentCard[]> {
  const { sent, rest } = await sendCardsBatch(g, t, cards, view, opts)
  return [...sent, ...await sendCardsAsText(g, t, rest)]
}

/** A carousel holds at most this many products (Meta's limit for a generic template). */
export const CAROUSEL_SIZE = 10

/**
 * Several products as carousels on Messenger and Instagram: up to 10 in one message, each card with its photo, name,
 * price and feature, and a button to its page (12 Dec 2026, error #17765: Sonar's Page was put on hold by Meta right
 * after 30 and then 46 messages to one customer in 15 minutes, a photo and a price message per product; 20 products
 * are 2 messages this way). Meta fetches each card's photo from its link, so a Shopify photo goes as its JPEG copy.
 * A carousel Meta refuses for its content goes as one text message with the same names, prices and links; a refusal
 * about the Page itself (on hold, signed out) is thrown, so the chat waits for the team.
 */
export async function sendCarousel(g: InboxGraph, t: SendTarget, cards: CardInput[], view: string): Promise<SentCard[]> {
  const out: SentCard[] = []
  const sender = t.platform === 'INSTAGRAM' ? (t.page_id ?? t.account_id) : t.account_id
  const window = t.inside_window ? { messaging_type: 'RESPONSE' } : { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }
  for (let i = 0; i < Math.min(cards.length, MAX_SENT_CARDS); i += CAROUSEL_SIZE) {
    const part = cards.slice(i, Math.min(i + CAROUSEL_SIZE, MAX_SENT_CARDS))
    const elements = part.map((c) => {
      const photo = sendablePhoto(c.image_url)
      return {
        title: cut(c.title, 80),
        subtitle: cut([c.subtitle, c.feature].filter(Boolean).join(' · '), 80),
        ...(photo ? { image_url: photo } : {}),
        ...(c.url && t.platform === 'FACEBOOK' ? { default_action: { type: 'web_url', url: c.url } } : {}),
        ...(c.url ? { buttons: [{ type: 'web_url', url: c.url, title: cut(view, 20) }] } : {}),
      }
    })
    const body = part.map(cardText).join('\n\n')
    try {
      const r = await g.post<{ message_id?: string }>(`${sender}/messages`, {
        recipient: { id: t.to }, ...window,
        message: { attachment: { type: 'template', payload: { template_type: 'generic', elements } } },
      })
      // Each card's photo is recorded with its product, so the inbox shows them and a reply to the message is understood.
      const attachments = part.flatMap((c) => {
        const photo = sendablePhoto(c.image_url)
        return photo ? [{ type: 'image' as const, url: photo, ...(c.product_id ? { product_id: c.product_id, name: c.title } : {}) }] : []
      })
      out.push({ external_id: r.message_id ?? null, attachments: attachments as InboxAttachment[], body })
    } catch (e) {
      if (sendFailure(e).final) throw e
      console.warn(`A product carousel was refused by Meta, sent as text instead: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`)
      out.push(...await sendCardsAsText(g, t, part))
    }
  }
  return out
}

const LATE = Symbol('late')

/** The promise's value, or LATE when `until` comes first (no wait without one). */
async function beforeDeadline<R>(p: Promise<R>, until?: number): Promise<R | typeof LATE> {
  if (!until) return p
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<typeof LATE>((resolve) => { timer = setTimeout(() => resolve(LATE), Math.max(0, until - Date.now())) })
  try {
    return await Promise.race([p, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Starts `fn` on the items, at most `size` at a time in their order, and gives each item's own promise at once: it
 * settles with the item's result (null when it failed, or was not started because `until` had passed).
 */
export function startPool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R | null>, until?: number): Array<Promise<R | null>> {
  const settle: Array<(v: R | null) => void> = []
  const promises = items.map(() => new Promise<R | null>((resolve) => { settle.push(resolve) }))
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      settle[i](until && Date.now() > until ? null : await fn(items[i]).catch(() => null))
    }
  }
  for (let k = 0; k < Math.min(size, items.length); k++) void worker()
  return promises
}

/**
 * Photos Meta already has for a Page or Instagram account (Messenger keeps them: is_reusable), by the account and the
 * photo's link, while this server runs: the same product photo is not fetched, uploaded or fetched by Meta again.
 */
const reusable = new Map<string, { id: string; at: number }>()
const REUSE_MS = 6 * 60 * 60 * 1000
/** Accounts where Meta refused a photo by its link (it is uploaded there instead, for a while). */
const linkRefused = new Map<string, number>()
const REFUSED_MS = 60 * 60 * 1000
/** Forgets the photos Meta has and the links it refused (tests). */
export function clearPhotoCache(): void {
  reusable.clear()
  linkRefused.clear()
}

const accountOf = (t: SendTarget) => `${t.platform}:${t.platform === 'INSTAGRAM' ? (t.page_id ?? t.account_id) : t.account_id}`
const photoKey = (t: SendTarget, source: string | null) => (source && (t.platform === 'FACEBOOK' || t.platform === 'INSTAGRAM') ? `${accountOf(t)}:${source}` : null)

/** The id Meta gave this photo for this account before, if any. */
function knownPhoto(t: SendTarget, source: string | null): string | null {
  const key = photoKey(t, source)
  const known = key ? reusable.get(key) : undefined
  return known && Date.now() - known.at < REUSE_MS ? known.id : null
}

function rememberPhoto(t: SendTarget, source: string | null, id: string | null | undefined): void {
  const key = photoKey(t, source)
  if (!key || !id) return
  if (reusable.size > 2000) reusable.clear()
  reusable.set(key, { id, at: Date.now() })
}

/**
 * Messenger and Instagram take a product photo by its link: Meta fetches the JPEG copy itself, so the server sends one
 * small request per photo instead of fetching the photo, encoding it and uploading it (14 Dec 2026: on Sonar every
 * photo took 25 to 30 seconds that way and then failed, the products fell back to cards and the call ran out of time).
 * Where Meta refused a link for that account in the last hour, the photo is uploaded instead.
 */
function byLink(t: SendTarget): boolean {
  if ((t.platform !== 'FACEBOOK' && t.platform !== 'INSTAGRAM') || t.kind === 'COMMENT') return false
  const refused = linkRefused.get(accountOf(t))
  return !refused || Date.now() - refused > REFUSED_MS
}

/** A product photo for this chat: the id Meta has for it, else fetched and uploaded now; with why when it cannot be had. */
export async function productPhoto(g: InboxGraph, t: SendTarget, source: string): Promise<{ id?: string; why?: string }> {
  const known = knownPhoto(t, source)
  if (known) return { id: known }
  const got = await g.photo(source)
  if (!got.file) return { why: got.why }
  const up = await uploadPhotoWhy(g, t, got.file)
  if (up.id) rememberPhoto(t, source, up.id)
  return up
}

/** A photo uploaded for this chat: the attachment id (Messenger, Instagram) or the media id (WhatsApp); null when Meta refuses it. */
export async function uploadPhoto(g: InboxGraph, t: SendTarget, file: OutgoingFile): Promise<string | null> {
  return (await uploadPhotoWhy(g, t, file)).id ?? null
}

async function uploadPhotoWhy(g: InboxGraph, t: SendTarget, file: OutgoingFile): Promise<{ id?: string; why?: string }> {
  const form = new FormData()
  const started = Date.now()
  try {
    if (t.platform === 'WHATSAPP') {
      form.set('messaging_product', 'whatsapp')
      form.set('type', file.mime)
      form.set('file', blobOf(file), file.name)
      const up = await beforeDeadline(g.postForm<{ id?: string }>(`${t.account_id}/media`, form), Date.now() + 12_000)
      if (up === LATE) return { why: 'the upload to WhatsApp took over 12 s' }
      return up.id ? { id: up.id } : { why: 'WhatsApp gave no id for the upload' }
    }
    if (t.platform === 'FACEBOOK' || t.platform === 'INSTAGRAM') {
      const sender = t.platform === 'INSTAGRAM' ? (t.page_id ?? t.account_id) : t.account_id
      form.set('message', JSON.stringify({ attachment: { type: 'image', payload: { is_reusable: true } } }))
      if (t.platform === 'INSTAGRAM') form.set('platform', 'instagram')
      form.set('filedata', blobOf(file), file.name)
      // 12 seconds at most: when the upload hangs, the photo goes by its link instead.
      const up = await beforeDeadline(g.postForm<{ attachment_id?: string }>(`${sender}/message_attachments`, form), Date.now() + 12_000)
      if (up === LATE) return { why: 'the upload to Meta took over 12 s' }
      return up.attachment_id ? { id: up.attachment_id } : { why: 'Meta gave no id for the upload' }
    }
  } catch (e) {
    return { why: `the upload was refused after ${Math.round((Date.now() - started) / 100) / 10} s: ${refusal(e)}` }
  }
  return { why: 'this channel takes no uploads' }
}

/** Meta's refusal in short: its code and its own words, never the token. */
function refusal(e: unknown): string {
  if (e instanceof MetaApiError) return `${e.code ? `code ${e.code}${e.subcode ? `/${e.subcode}` : ''}, ` : ''}${e.status ? `HTTP ${e.status}, ` : ''}${(e.detail ?? e.message).slice(0, 160)}`
  return e instanceof Error ? `${e.name}: ${e.message.slice(0, 160)}` : String(e).slice(0, 160)
}

async function sendCard(g: InboxGraph, t: SendTarget, c: CardInput, view: string, uploaded: string | null, issue: (why: string) => void = () => undefined): Promise<SentCard[]> {
  const body = cardText(c)
  const photo = sendablePhoto(c.image_url)
  const source = photoSource(c.image_url)
  // The photo's record says which product it shows, so a customer who replies "ata" to it is understood.
  const tag = (a: InboxAttachment[]) => a.map((x) => (x.type === 'image' && c.product_id ? { ...x, product_id: c.product_id, name: c.title } : x))
  /** The photo, then its words (two messages on Messenger and Instagram: each recorded, so a reply to either is understood). */
  const pair = (r: Awaited<ReturnType<typeof sendMessage>>): SentCard[] => (r.caption_id
    ? [{ external_id: r.external_id, attachments: tag(r.attachments), body: '' }, { external_id: r.caption_id, attachments: [], body }]
    : [{ external_id: r.external_id, attachments: tag(r.attachments), body }])
  const failed = (step: string) => (e: unknown) => {
    // Meta stopped the Page, its sign-in or this customer: nothing else would go either; the caller handles it.
    if (sendFailure(e).final) throw e
    issue(`${step}: ${refusal(e)}`)
    return null
  }
  // A photo Meta already has (sent before, or uploaded just now), with the name, price and link under it.
  if (uploaded) {
    const r = await sendMessage(g, t, { media_id: uploaded, image_url: c.image_url ?? undefined, text: body }).catch(failed('sending the photo by its id'))
    if (r) return pair(r)
  }
  // Messenger and Instagram: the photo by its link (Meta fetches the JPEG copy), then its words.
  if (photo && byLink(t)) {
    const r = await sendMessage(g, t, { image_url: photo, text: body, by_link: true }).catch(failed('sending the photo by its link'))
    if (r) {
      rememberPhoto(t, source, r.attachment_id)
      // The inbox keeps the product's own photo (as it does for an uploaded one), not the copy Meta fetched.
      return pair({ ...r, attachments: c.image_url ? [{ type: 'image', url: c.image_url }] : r.attachments })
    }
    linkRefused.set(accountOf(t), Date.now())
  }
  // Messenger and Instagram when the link was refused: the photo uploaded here, then sent by its id.
  if (source && !uploaded && (t.platform === 'FACEBOOK' || t.platform === 'INSTAGRAM') && t.kind !== 'COMMENT') {
    const up = await productPhoto(g, t, source)
    if (up.id) {
      const r = await sendMessage(g, t, { media_id: up.id, image_url: c.image_url ?? undefined, text: body }).catch(failed('sending the uploaded photo'))
      if (r) return pair(r)
    } else if (up.why) issue(up.why)
  }
  // The website chat shows the photo from its link; WhatsApp is given the link when the upload failed.
  if (photo && (t.platform === 'WEB' || t.platform === 'WHATSAPP')) {
    const r = await sendMessage(g, t, { image_url: photo, text: body, by_link: true }).catch(failed('sending the photo by its link'))
    if (r) return pair(r)
  }
  // Last before words alone: a card with the photo (Messenger and Instagram).
  if ((t.platform === 'FACEBOOK' || t.platform === 'INSTAGRAM') && t.kind !== 'COMMENT') {
    const sender = t.platform === 'INSTAGRAM' ? (t.page_id ?? t.account_id) : t.account_id
    const window = t.inside_window ? { messaging_type: 'RESPONSE' } : { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }
    const element = {
      title: cut(c.title, 80),
      subtitle: cut(c.subtitle, 80),
      ...(photo ? { image_url: photo } : {}),
      // Messenger opens the page when the card itself is tapped; Instagram has the button only.
      ...(c.url && t.platform === 'FACEBOOK' ? { default_action: { type: 'web_url', url: c.url } } : {}),
      ...(c.url ? { buttons: [{ type: 'web_url', url: c.url, title: cut(view, 20) }] } : {}),
    }
    try {
      const r = await g.post<{ message_id?: string }>(`${sender}/messages`, {
        recipient: { id: t.to }, ...window,
        message: { attachment: { type: 'template', payload: { template_type: 'generic', elements: [element] } } },
      })
      issue('sent as a card instead of a photo')
      return [{ external_id: r.message_id ?? null, attachments: tag(photo ? [{ type: 'image', url: photo }] : []), body }]
    } catch (e) {
      if (sendFailure(e).final) throw e
      issue(`the card was refused too: ${refusal(e)}`)
    }
  }
  const r = await sendMessage(g, t, { text: body })
  if (photo) issue('sent as words only')
  return [{ external_id: r.external_id, attachments: r.attachments, body }]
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
