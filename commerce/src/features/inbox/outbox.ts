import { useSyncExternalStore } from 'react'
import { AppError, toUserMessage } from '@/lib/errors'
import { fileForSending, sendInboxMessage } from '@/services/inbox'

/**
 * Messages the team sends, shown in the chat the moment Send is pressed (like WhatsApp) while they go out in the
 * background. Each conversation sends in order, one after another, so the customer gets them as they were written;
 * the box is free for the next message at once. A message that Meta refused stays in the chat as "Not sent" with
 * Retry. Once the server confirms one, the chat's own copy (from the next refresh) takes its place.
 */
export interface OutboxPayload {
  conversation_id: string
  text?: string
  file?: File
  image_url?: string
  product?: { id: string; name: string }
  reply_to_id?: string
  private_reply?: boolean
  holding?: boolean
}

export interface PendingMessage {
  localId: string
  conversationId: string
  body: string | null
  /** What the bubble shows while it goes: a photo (a local preview or the product photo), a voice note or a file. */
  preview: { type: 'image' | 'audio' | 'video' | 'file'; url?: string; name?: string } | null
  replyTo: { id: string; body: string | null; direction: 'IN' | 'OUT' } | null
  holding: boolean
  createdAt: string
  status: 'SENDING' | 'SENT' | 'FAILED'
  error: string | null
  /** The message's id on the server once it is recorded, so the chat's own copy replaces this one. */
  serverId: string | null
  /** Meta refused it and the server kept the refusal as its own message in the chat (shown there instead of this one). */
  recorded: boolean
  payload: OutboxPayload
}

export interface SendCallbacks {
  /** The server recorded it (Meta took it). */
  onSent?: (m: PendingMessage) => void
  onFailed?: (m: PendingMessage, error: unknown) => void
}

let items: PendingMessage[] = []
const listeners = new Set<() => void>()
const queues = new Map<string, Promise<void>>()
const callbacks = new Map<string, SendCallbacks>()
const previews = new Map<string, string>()

function emit() {
  for (const l of listeners) l()
}
function patch(localId: string, change: Partial<PendingMessage>) {
  items = items.map((m) => (m.localId === localId ? { ...m, ...change } : m))
  emit()
}

function previewOf(p: OutboxPayload, localId: string): PendingMessage['preview'] {
  if (p.file) {
    const type = p.file.type.startsWith('image/') ? 'image' : p.file.type.startsWith('audio/') ? 'audio' : p.file.type.startsWith('video/') ? 'video' : 'file'
    if (type === 'image' || type === 'video') {
      const url = URL.createObjectURL(p.file)
      previews.set(localId, url)
      return { type, url, name: p.file.name }
    }
    return { type, name: p.file.name }
  }
  if (p.image_url) return { type: 'image', url: p.image_url }
  return null
}

async function deliver(localId: string) {
  const m = items.find((x) => x.localId === localId)
  if (!m || m.status === 'SENT') return
  const p = m.payload
  try {
    const r = await sendInboxMessage({
      conversation_id: p.conversation_id, text: p.text?.trim() || undefined,
      file: p.file ? await fileForSending(p.file, p.file.name) : undefined,
      image_url: p.image_url, product: p.product, reply_to_id: p.reply_to_id, private_reply: p.private_reply, holding: p.holding,
    })
    patch(localId, { status: 'SENT', serverId: r.message_id, error: null })
    // No id to match against the chat's own copy: it goes once the chat has surely refreshed.
    if (!r.message_id) setTimeout(() => discard(localId), 8_000)
    const done = items.find((x) => x.localId === localId)
    if (done) callbacks.get(localId)?.onSent?.(done)
  } catch (e) {
    patch(localId, { status: 'FAILED', error: toUserMessage(e), recorded: e instanceof AppError && e.code === 'META_REJECTED' })
    const failed = items.find((x) => x.localId === localId)
    if (failed) callbacks.get(localId)?.onFailed?.(failed, e)
  }
}

/** Runs after everything already queued for the conversation, so messages leave in the order they were written. */
function enqueue(conversationId: string, localId: string) {
  const before = queues.get(conversationId) ?? Promise.resolve()
  const next = before.then(() => deliver(localId))
  queues.set(conversationId, next)
  void next.finally(() => { if (queues.get(conversationId) === next) queues.delete(conversationId) })
}

let counter = 0
/** Shows the message in the chat now and sends it in the background. */
export function sendLater(
  payload: OutboxPayload,
  replyTo: PendingMessage['replyTo'],
  cb: SendCallbacks = {},
): PendingMessage {
  const localId = `local-${Date.now().toString(36)}-${(counter++).toString(36)}`
  const m: PendingMessage = {
    localId, conversationId: payload.conversation_id, body: payload.text?.trim() || null,
    preview: previewOf(payload, localId), replyTo, holding: !!payload.holding,
    createdAt: new Date().toISOString(), status: 'SENDING', error: null, serverId: null, recorded: false, payload,
  }
  items = [...items, m]
  callbacks.set(localId, cb)
  emit()
  enqueue(payload.conversation_id, localId)
  return m
}

/** Sends a message that was not sent again (the same words, file and reply). */
export function retry(localId: string) {
  const m = items.find((x) => x.localId === localId)
  if (!m || m.status !== 'FAILED') return
  patch(localId, { status: 'SENDING', error: null, createdAt: new Date().toISOString() })
  enqueue(m.conversationId, localId)
}

/** Takes a message out of the chat: one that was not sent (Delete), or one the chat's own copy now shows. */
export function discard(localId: string) {
  const url = previews.get(localId)
  if (url) URL.revokeObjectURL(url)
  previews.delete(localId)
  callbacks.delete(localId)
  items = items.filter((x) => x.localId !== localId)
  emit()
}

/** Messages still shown for a conversation: going, failed, or sent but not yet in the chat's own list. */
export function pendingFor(conversationId: string, serverIds: ReadonlySet<string>): PendingMessage[] {
  return items.filter((m) => m.conversationId === conversationId && !(m.serverId && serverIds.has(m.serverId)))
}

/** Sent ones the chat's own list already shows are dropped (their local photo preview is released). */
export function settle(conversationId: string, serverIds: ReadonlySet<string>) {
  for (const m of items) {
    if (m.conversationId === conversationId && m.status === 'SENT' && m.serverId && serverIds.has(m.serverId)) discard(m.localId)
  }
}

export function isSending(): boolean {
  return items.some((m) => m.status === 'SENDING')
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
const snapshot = () => items

/** Re-renders when anything in the outbox changes. */
export function useOutbox(): PendingMessage[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

// Closing the tab while a message is still going would lose it: the browser asks first.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => {
    if (isSending()) { e.preventDefault(); e.returnValue = '' }
  })
}

/** For tests: starts empty. */
export function resetOutbox() {
  for (const m of items) discard(m.localId)
  items = []
  queues.clear()
  emit()
}
