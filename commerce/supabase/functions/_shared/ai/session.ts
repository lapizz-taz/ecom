// A chat session: the customer's messages with less than 12 hours between one and the next. What the assistant
// remembers (the product talked about, what was shown, a summary waiting for a yes) and the messages it reads belong to
// one session. After 12 hours without a message from the customer, their next message starts a new session: nothing
// remembered, only the new messages read, the shop's greeting once more. The transcript stays for the team.
//
// Only the customer's own messages move the clock: a reply from the team or the assistant, a retry, another AI model
// or a channel connected again never start or stretch a session. Nothing is stored for it but the session's start in
// the memory: it is worked out from the messages each time, so every AI model reads the same.
import type { AiMessage, Memory } from './types.ts'

export const SESSION_GAP_MS = 12 * 3600_000

export interface Session {
  /** The session's first customer message (its time), when known. */
  start: string | null
  /** A new session began since the memory was saved: what was remembered is from an earlier one. */
  fresh: boolean
  /** The messages of this session, oldest first. */
  messages: AiMessage[]
}

/** The current session of a conversation, from its messages (oldest first) and what was remembered. */
export function sessionOf(messages: AiMessage[], memory: Memory | null | undefined): Session {
  const remembered = memory?.session ?? null
  const customer = messages.filter((m) => m.direction === 'IN')
  // The last time the customer came back after 12 hours or more.
  let start: string | null = null
  for (let i = 1; i < customer.length; i++) {
    if (Date.parse(customer[i].created_at) - Date.parse(customer[i - 1].created_at) >= SESSION_GAP_MS) start = customer[i].created_at
  }
  if (start === null) {
    // No break in the messages read: the session remembered, or (nothing remembered yet) the chat as far as it is read.
    return { start: remembered ?? customer[0]?.created_at ?? null, fresh: false, messages }
  }
  const from = Date.parse(start)
  return { start, fresh: remembered !== start, messages: messages.filter((m) => Date.parse(m.created_at) >= from) }
}

/**
 * The product a session is about when nothing says so yet (the chat began with the team, or another AI model, or the
 * memory was lost): the last product photo the shop sent in it. Null when it sent none, or the last two photos sent
 * together are of different products (then the customer is asked which).
 */
export function focusFromHistory(messages: AiMessage[]): { product_id: string; name: string } | null {
  const photos = messages.filter((m) => m.direction === 'OUT')
    .flatMap((m) => (m.attachments ?? []).filter((a) => a.type === 'image' && a.product_id).map((a) => ({ product_id: a.product_id!, name: a.name ?? 'the product', at: Date.parse(m.created_at) })))
  const last = photos[photos.length - 1]
  if (!last) return null
  // Several products shown in one go (within two minutes of the last): none of them is "the" product yet.
  const together = new Set(photos.filter((p) => last.at - p.at < 120_000).map((p) => p.product_id))
  return together.size === 1 ? { product_id: last.product_id, name: last.name } : null
}
