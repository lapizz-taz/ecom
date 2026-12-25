// Meta webhooks (Messenger, Instagram, WhatsApp Cloud API, Page feed and
// Instagram comments) turned into one shape the inbox stores. Pure: no I/O, so
// every payload Meta documents is covered by unit tests.

/** WEB: the chat bubble on the store's own website (no Meta). */
export type InboxPlatform = 'FACEBOOK' | 'INSTAGRAM' | 'WHATSAPP' | 'WEB'

export interface InboxAttachment {
  type: 'image' | 'video' | 'audio' | 'file' | 'sticker' | 'location' | 'product' | 'other'
  url?: string
  /** WhatsApp media: fetched with the channel's token when shown. */
  media_id?: string
  mime?: string
  name?: string
  caption?: string
  lat?: number
  lng?: number
  /** The shop's own product photo: which product it shows (a customer who replies "ata" to it means this product). */
  product_id?: string
}

/**
 * Where a chat came from, as Meta tells it: a click-to-message ad (Messenger, Instagram, WhatsApp), a boosted or
 * organic post (WhatsApp), or a link with a ref (m.me / ig.me / a Shops product). Stored on the conversation so the
 * team sees the ad and the assistant knows which product "price koto?" means.
 */
export interface InboxReferral {
  source: 'AD' | 'POST' | 'LINK' | 'PRODUCT' | 'OTHER'
  ad_id?: string
  post_id?: string
  product_id?: string
  /** The ref set on the ad or link. */
  ref?: string
  title?: string
  body?: string
  photo_url?: string
  video_url?: string
  source_url?: string
  /** WhatsApp's click id for this ad click (Meta asks to keep it with the conversation). */
  click_id?: string
}

export interface InboxEvent {
  platform: InboxPlatform
  /** Page id, Instagram account id or WhatsApp phone number id the event is for. */
  account_id: string
  /**
   * referral: the customer opened the chat from an ad or link and has not written yet (Messenger, Instagram).
   * edit: a customer changed their comment (Facebook); `message` holds its new words, so removal checks them again.
   */
  type: 'message' | 'status' | 'read' | 'referral' | 'edit' | 'contact'
  /**
   * WhatsApp Business app number (coexistence): a message shared from the app's chat history. Stored, never answered,
   * and the chat is not left unread.
   */
  history?: boolean
  kind?: 'MESSAGE' | 'COMMENT'
  thread_key?: string
  customer?: { external_id?: string; name?: string; phone?: string; avatar?: string }
  /** type LIVE: a comment on a live video. is_ad: an ad's own post (not published on the Page) or a boosted one. */
  post?: { id: string; url?: string; title?: string; type?: string; is_ad?: boolean }
  message?: {
    external_id?: string
    direction: 'IN' | 'OUT'
    body?: string
    attachments?: InboxAttachment[]
    reply_to_external_id?: string
    sender_name?: string
    created_at?: string
    /** WhatsApp: the payload of the quick-reply button the customer tapped (our Confirm / Cancel carry the order's token). */
    button_payload?: string
    /** The ad, post or link this message came from. */
    referral?: InboxReferral
  }
  /** type referral: the ad or link the customer opened the chat from. */
  referral?: InboxReferral
  status?: { external_id: string; status: 'DELIVERED' | 'READ' | 'FAILED' | 'SENT'; error?: string }
  /** Messenger/Instagram read receipt: every message sent before this time was seen. */
  read_until?: string
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : undefined)

/** Seconds or milliseconds since 1970, or an ISO string, as ISO. */
export function toIso(t: unknown): string | undefined {
  if (typeof t === 'number' || (typeof t === 'string' && /^\d+$/.test(t))) {
    const n = Number(t)
    return new Date(n < 1e12 ? n * 1000 : n).toISOString()
  }
  if (typeof t === 'string' && !Number.isNaN(Date.parse(t))) return new Date(t).toISOString()
  return undefined
}

function messengerAttachment(a: Json): InboxAttachment {
  const type = str(a.type)
  const payload = obj(a.payload)
  const url = str(payload.url)
  if (type === 'location') {
    const c = obj(payload.coordinates)
    return { type: 'location', lat: Number(c.lat), lng: Number(c.long), url }
  }
  if (payload.sticker_id) return { type: 'sticker', url }
  const known = ['image', 'video', 'audio', 'file'] as const
  return { type: (known as readonly string[]).includes(type ?? '') ? (type as InboxAttachment['type']) : 'other', url, name: str(payload.title) }
}

const httpUrl = (v: unknown): string | undefined => {
  const u = str(v)
  return u && /^https?:\/\//i.test(u) ? u.slice(0, 1000) : undefined
}
const clip = (v: unknown, n: number): string | undefined => str(v)?.slice(0, n)
const compact = (r: InboxReferral): InboxReferral =>
  Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== '')) as unknown as InboxReferral

/**
 * Messenger and Instagram referral (messaging_referrals, a Get Started postback, or message.referral): an ad
 * (source ADS, ad_id, ads_context_data), an m.me / ig.me link (SHORTLINK, ref) or a Shops product.
 */
export function messengerReferral(raw: unknown): InboxReferral | undefined {
  const r = obj(raw)
  if (!Object.keys(r).length) return undefined
  const ctx = obj(r.ads_context_data)
  const product = obj(r.product)
  const src = (str(r.source) ?? '').toUpperCase()
  const adId = str(r.ad_id)
  const productId = str(product.id) ?? str(ctx.product_id)
  const source: InboxReferral['source'] = src === 'ADS' || adId ? 'AD' : product.id ? 'PRODUCT' : src === 'SHORTLINK' || r.ref ? 'LINK' : 'OTHER'
  const out = compact({
    source, ad_id: adId, post_id: str(ctx.post_id), product_id: productId, ref: clip(r.ref, 250),
    title: clip(ctx.ad_title, 300), photo_url: httpUrl(ctx.photo_url), video_url: httpUrl(ctx.video_url),
  })
  return out.ad_id || out.post_id || out.product_id || out.ref || out.title || out.photo_url ? out : undefined
}

/** WhatsApp Cloud API: the click-to-WhatsApp ad or post (source_type ad / post) a message came from. */
export function whatsappReferral(raw: unknown): InboxReferral | undefined {
  const r = obj(raw)
  if (!Object.keys(r).length) return undefined
  const type = (str(r.source_type) ?? '').toLowerCase()
  const id = str(r.source_id)
  const out = compact({
    source: type === 'ad' ? 'AD' : type === 'post' ? 'POST' : 'OTHER',
    ad_id: type === 'ad' ? id : undefined, post_id: type === 'post' ? id : undefined,
    title: clip(r.headline, 300), body: clip(r.body, 1000),
    photo_url: httpUrl(r.image_url) ?? httpUrl(r.thumbnail_url), video_url: httpUrl(r.video_url),
    source_url: httpUrl(r.source_url), click_id: clip(r.ctwa_clid, 250), ref: clip(r.ref, 250),
  })
  // Sometimes only source_url arrives (the customer wrote before the ad's details loaded on their phone).
  return out.ad_id || out.post_id || out.source_url || out.title ? out : undefined
}

/** Messenger (object "page") and Instagram (object "instagram") messaging events. */
function fromMessaging(platform: 'FACEBOOK' | 'INSTAGRAM', entryId: string, m: Json): InboxEvent[] {
  const sender = str(obj(m.sender).id)
  const recipient = str(obj(m.recipient).id)
  const message = obj(m.message)
  if (m.read || m.delivery) {
    const read = obj(m.read)
    const delivery = obj(m.delivery)
    // Instagram read receipts name the message; Messenger sends a watermark time.
    if (read.mid) return [{ platform, account_id: entryId, type: 'status', status: { external_id: String(read.mid), status: 'READ' } }]
    if (read.watermark) return [{ platform, account_id: entryId, type: 'read', thread_key: sender, read_until: toIso(read.watermark) }]
    return arr(delivery.mids).map((mid) => ({ platform, account_id: entryId, type: 'status' as const, status: { external_id: String(mid), status: 'DELIVERED' as const } }))
  }
  if (!m.message) {
    // Opened from an ad or link (messaging_referrals), or Get Started tapped on one: no message yet.
    const referral = messengerReferral(m.referral) ?? messengerReferral(obj(m.postback).referral)
    return referral && sender && sender !== entryId
      ? [{ platform, account_id: entryId, type: 'referral', thread_key: sender, customer: { external_id: sender }, referral }]
      : []
  }
  if (message.is_deleted) return []
  // An echo is a message the business sent (from here, Meta Business Suite or the phone app).
  const echo = message.is_echo === true
  const customer = echo ? recipient : sender
  if (!customer) return []
  const referral = echo ? undefined : messengerReferral(message.referral) ?? messengerReferral(m.referral)
  const attachments = arr(message.attachments).map((a) => messengerAttachment(obj(a)))
  const replyTo = str(obj(message.reply_to).mid)
  return [{
    platform, account_id: entryId, type: 'message', kind: 'MESSAGE', thread_key: customer,
    customer: { external_id: customer },
    message: {
      external_id: str(message.mid), direction: echo ? 'OUT' : 'IN', body: str(message.text),
      attachments, reply_to_external_id: replyTo, created_at: toIso(m.timestamp),
      ...(referral ? { referral } : {}),
    },
  }]
}

/** Facebook Page feed: comments on the Page's posts and ads. */
function fromFeed(pageId: string, value: Json): InboxEvent[] {
  if (value.item !== 'comment' || (value.verb !== 'add' && value.verb !== 'edited')) return []
  const commentId = str(value.comment_id)
  const postId = str(value.post_id)
  if (!commentId || !postId) return []
  const parent = str(value.parent_id)
  // Replies point at their top-level comment; the thread is that comment.
  const root = parent && parent !== postId ? parent : commentId
  const from = obj(value.from)
  const fromId = str(from.id)
  const photo = str(value.photo)
  const post = obj(value.post)
  // An ad's own post is not published on the Page; a boosted post's promotion is active.
  const isAd = post.is_published === false || post.promotion_status === 'active' ? true : undefined
  if (value.verb === 'edited') {
    if (fromId === pageId) return []
    return [{
      platform: 'FACEBOOK', account_id: pageId, type: 'edit', kind: 'COMMENT', thread_key: root,
      message: { external_id: commentId, direction: 'IN', body: str(value.message), sender_name: str(from.name), created_at: toIso(value.created_time) },
    }]
  }
  return [{
    platform: 'FACEBOOK', account_id: pageId, type: 'message', kind: 'COMMENT', thread_key: root,
    customer: fromId === pageId ? undefined : { external_id: fromId, name: str(from.name) },
    post: { id: postId, url: `https://www.facebook.com/${postId}`, title: str(post.message)?.slice(0, 120), ...(isAd ? { is_ad: true } : {}) },
    message: {
      external_id: commentId, direction: fromId === pageId ? 'OUT' : 'IN', body: str(value.message),
      attachments: photo ? [{ type: 'image', url: photo }] : [], reply_to_external_id: root !== commentId ? root : undefined,
      sender_name: str(from.name), created_at: toIso(value.created_time),
    },
  }]
}

/** Instagram comments (and replies) on posts, Reels and ads; `live`: a comment on a live video (live_comments). */
function fromInstagramComment(accountId: string, value: Json, live = false): InboxEvent[] {
  const id = str(value.id)
  if (!id) return []
  const parent = str(value.parent_id)
  const root = parent ?? id
  const from = obj(value.from)
  const fromId = str(from.id)
  const media = obj(value.media)
  const mine = fromId === accountId
  return [{
    platform: 'INSTAGRAM', account_id: accountId, type: 'message', kind: 'COMMENT', thread_key: root,
    customer: mine ? undefined : { external_id: fromId, name: str(from.username) },
    post: str(media.id) ? { id: String(media.id), type: live ? 'LIVE' : str(media.media_product_type), ...(str(media.media_product_type) === 'AD' ? { is_ad: true } : {}) } : undefined,
    message: {
      external_id: id, direction: mine ? 'OUT' : 'IN', body: str(value.text),
      reply_to_external_id: parent, sender_name: str(from.username), created_at: toIso(value.timestamp) ?? new Date().toISOString(),
    },
  }]
}

const WA_MEDIA = ['image', 'video', 'audio', 'document', 'sticker'] as const

function whatsappMessage(m: Json): { body?: string; attachments: InboxAttachment[]; button_payload?: string } {
  const type = str(m.type)
  if (type === 'text') return { body: str(obj(m.text).body), attachments: [] }
  if ((WA_MEDIA as readonly string[]).includes(type ?? '')) {
    const media = obj(m[type!])
    return {
      body: str(media.caption),
      attachments: [{
        type: type === 'document' ? 'file' : type === 'sticker' ? 'sticker' : (type as 'image' | 'video' | 'audio'),
        media_id: str(media.id), mime: str(media.mime_type), name: str(media.filename),
      }],
    }
  }
  if (type === 'location') {
    const l = obj(m.location)
    return { body: str(l.name) ?? str(l.address), attachments: [{ type: 'location', lat: Number(l.latitude), lng: Number(l.longitude) }] }
  }
  if (type === 'button') return { body: str(obj(m.button).text), attachments: [], button_payload: str(obj(m.button).payload) }
  if (type === 'interactive') {
    const i = obj(m.interactive)
    return { body: str(obj(i.button_reply).title) ?? str(obj(i.list_reply).title), attachments: [], button_payload: str(obj(i.button_reply).id) }
  }
  if (type === 'reaction') return { body: str(obj(m.reaction).emoji), attachments: [] }
  return { body: `[${type ?? 'message'}]`, attachments: [] }
}

/** WhatsApp Cloud API: messages from customers and the status of what was sent. */
function fromWhatsApp(value: Json): InboxEvent[] {
  const meta = obj(value.metadata)
  const phoneId = str(meta.phone_number_id)
  if (!phoneId) return []
  const names = new Map(arr(value.contacts).map((c) => [str(obj(c).wa_id), str(obj(obj(c).profile).name)]))
  const out: InboxEvent[] = []
  for (const raw of arr(value.messages)) {
    const m = obj(raw)
    const from = str(m.from)
    if (!from) continue
    const { body, attachments, button_payload } = whatsappMessage(m)
    const referral = whatsappReferral(m.referral)
    out.push({
      platform: 'WHATSAPP', account_id: phoneId, type: 'message', kind: 'MESSAGE', thread_key: from,
      customer: { external_id: from, phone: from, name: names.get(from) },
      message: {
        external_id: str(m.id), direction: 'IN', body, attachments,
        reply_to_external_id: str(obj(m.context).id), created_at: toIso(m.timestamp),
        ...(button_payload ? { button_payload } : {}),
        ...(referral ? { referral } : {}),
      },
    })
  }
  for (const raw of arr(value.statuses)) {
    const s = obj(raw)
    const id = str(s.id)
    const status = ({ delivered: 'DELIVERED', read: 'READ', failed: 'FAILED', sent: 'SENT' } as const)[String(s.status) as 'delivered']
    if (!id || !status) continue
    const err = obj(arr(s.errors)[0])
    out.push({ platform: 'WHATSAPP', account_id: phoneId, type: 'status',
      status: { external_id: id, status, error: str(obj(err.error_data).details) ?? str(err.title) ?? str(err.message) } })
  }
  return out
}

const digits = (v: unknown) => (str(v) ?? '').replace(/\D/g, '')

/** A message the business sent or received on the WhatsApp Business app, as Meta mirrors it to the API. */
function appMessage(phoneId: string, business: string, raw: unknown, history: boolean): InboxEvent | null {
  const m = obj(raw)
  const from = str(m.from)
  const to = str(m.to) ?? str(m.to_user_id)
  // The business's own number sent it. Without that number (Meta always gives it), an echo is the business's.
  const out = business ? !!from && digits(from) === business : !history
  const customer = out ? to : from
  if (!customer) return null
  const placeholder = str(m.type) === 'media_placeholder'
  const { body, attachments } = placeholder ? { body: undefined, attachments: [] as InboxAttachment[] } : whatsappMessage(m)
  return {
    platform: 'WHATSAPP', account_id: phoneId, type: 'message', kind: 'MESSAGE', thread_key: customer,
    customer: { external_id: customer, ...(/^\d+$/.test(customer) ? { phone: customer } : {}) },
    ...(history ? { history: true } : {}),
    message: {
      external_id: str(m.id), direction: out ? 'OUT' : 'IN',
      // A photo or file in the app's history comes later as its own message with the same id (then it fills this in).
      body: placeholder ? 'Photo or file sent on the WhatsApp Business app' : body, attachments,
      reply_to_external_id: str(obj(m.context).id), created_at: toIso(m.timestamp),
      ...(out ? { sender_name: 'WhatsApp Business app' } : {}),
    },
  }
}

/**
 * WhatsApp Business app numbers kept on the app (coexistence):
 * - smb_message_echoes: what the team sent from the phone app, so the chat in Fullfilio is complete;
 * - history: the app's chats from the last six months, shared once when the number connects;
 * - smb_app_state_sync: the app's contacts (their names fill in chats that have none).
 */
function fromWhatsAppApp(field: string, value: Json): InboxEvent[] {
  const meta = obj(value.metadata)
  const phoneId = str(meta.phone_number_id)
  if (!phoneId) return []
  const business = digits(meta.display_phone_number)
  const out: InboxEvent[] = []
  const history = field === 'history'
  for (const e of arr(value.message_echoes)) {
    const ev = appMessage(phoneId, business, e, history)
    if (ev) out.push(ev)
  }
  if (history) {
    for (const h of arr(value.history)) {
      for (const t of arr(obj(h).threads)) {
        const thread = obj(t)
        for (const m of arr(thread.messages)) {
          // Meta leaves `to` out of history: the thread is the customer.
          const ev = appMessage(phoneId, business, { ...obj(m), to: obj(m).to ?? thread.id }, true)
          if (ev) out.push(ev)
        }
      }
    }
  }
  if (field === 'smb_app_state_sync') {
    for (const s of arr(value.state_sync)) {
      const item = obj(s)
      const c = obj(item.contact)
      const phone = str(c.phone_number)
      const name = str(c.full_name) ?? str(c.first_name)
      if (str(item.type) !== 'contact' || str(item.action) === 'remove' || !phone || !name) continue
      out.push({ platform: 'WHATSAPP', account_id: phoneId, type: 'contact', thread_key: phone, customer: { external_id: phone, phone, name } })
    }
  }
  return out
}

/** WhatsApp account changes worth telling the team about (the number was disconnected from Fullfilio, …). */
export interface WhatsAppAccountUpdate { waba_id: string; event: string; detail?: string }

export function parseAccountUpdates(body: unknown): WhatsAppAccountUpdate[] {
  const root = obj(body)
  if (str(root.object) !== 'whatsapp_business_account') return []
  const out: WhatsAppAccountUpdate[] = []
  for (const rawEntry of arr(root.entry)) {
    const entry = obj(rawEntry)
    for (const c of arr(entry.changes)) {
      const change = obj(c)
      if (change.field !== 'account_update') continue
      const v = obj(change.value)
      const event = str(v.event)
      if (!event) continue
      const info = obj(v.disconnection_info)
      out.push({ waba_id: str(entry.id) ?? '', event, detail: str(info.reason) ?? str(info.initiated_by) })
    }
  }
  return out
}

/** Every inbox event in one webhook delivery. */
export function parseWebhook(body: unknown): InboxEvent[] {
  const root = obj(body)
  const object = str(root.object)
  const out: InboxEvent[] = []
  for (const rawEntry of arr(root.entry)) {
    const entry = obj(rawEntry)
    const id = str(entry.id) ?? ''
    if (object === 'page' || object === 'instagram') {
      const platform = object === 'page' ? 'FACEBOOK' : 'INSTAGRAM'
      for (const m of arr(entry.messaging)) out.push(...fromMessaging(platform, id, obj(m)))
      for (const c of arr(entry.changes)) {
        const change = obj(c)
        if (object === 'page' && change.field === 'feed') out.push(...fromFeed(id, obj(change.value)))
        if (object === 'instagram' && (change.field === 'comments' || change.field === 'live_comments')) out.push(...fromInstagramComment(id, obj(change.value), change.field === 'live_comments'))
      }
    } else if (object === 'whatsapp_business_account') {
      for (const c of arr(entry.changes)) {
        const change = obj(c)
        if (change.field === 'messages') out.push(...fromWhatsApp(obj(change.value)))
        if (change.field === 'smb_message_echoes' || change.field === 'history' || change.field === 'smb_app_state_sync') {
          out.push(...fromWhatsAppApp(String(change.field), obj(change.value)))
        }
      }
    }
  }
  return out
}

async function hmacHex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(message))
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Meta signs every delivery with the app secret (X-Hub-Signature-256: sha256=<hex>). */
export async function validSignature(rawBody: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header?.startsWith('sha256=') || !appSecret) return false
  const expected = await hmacHex(appSecret, rawBody)
  const given = header.slice(7).toLowerCase()
  if (given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i)
  return diff === 0
}

/** Messenger and Instagram allow a normal reply for 24 hours after the customer's last message. */
export function insideReplyWindow(lastCustomerMessageAt: string | null | undefined, now = Date.now()): boolean {
  if (!lastCustomerMessageAt) return false
  return now - Date.parse(lastCustomerMessageAt) < 24 * 3600_000
}
