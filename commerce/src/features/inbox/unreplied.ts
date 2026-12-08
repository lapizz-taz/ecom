// Why a chat waits in Unreplied, and which customer messages still wait for an answer.
import type { InboxMessage } from '@/services/inbox'

/** What happened, as the reason starts (ai_finish and ai_handover write it; SQL 11). */
export const UNREPLIED_KINDS = ['AI generation failed', 'Meta send failed', 'Needs staff answer', 'Delivery unconfirmed'] as const
export type UnrepliedKind = (typeof UNREPLIED_KINDS)[number]

const KIND_HINT: Record<UnrepliedKind, string> = {
  'AI generation failed': 'The AI model could not make an answer. The assistant tries again by itself; after three tries the chat is yours.',
  'Meta send failed': 'The answer was made, but Meta refused to deliver it. The details say why.',
  'Needs staff answer': 'The assistant has no answer for this from your store, your setup or your approved answers.',
  'Delivery unconfirmed': 'Meta did not say whether the reply arrived, so it was not sent twice. It clears by itself when Meta confirms it.',
}

/** A reason split into its label ("Meta send failed") and the details after it. Older reasons have no label. */
export function unrepliedReason(reason: string | null | undefined): { kind: UnrepliedKind | null; detail: string; hint: string | null } {
  const text = (reason ?? '').trim()
  const kind = UNREPLIED_KINDS.find((k) => text.startsWith(k)) ?? null
  if (!kind) return { kind: null, detail: text, hint: null }
  return { kind, detail: text.slice(kind.length).replace(/^[:\s]+/, ''), hint: KIND_HINT[kind] }
}

/**
 * The customer messages still waiting for an answer: everything they wrote after the last reply that reached them and
 * was an answer. A failed reply, the store's handoff message and a "let me check" reply are not answers.
 */
export function waitingMessages(messages: InboxMessage[]): Set<string> {
  let last = -1
  messages.forEach((m, i) => {
    if (m.direction === 'OUT' && m.status !== 'FAILED' && m.auto_kind !== 'AI_HANDOFF' && !m.holding) last = i
  })
  return new Set(messages.filter((m, i) => i > last && m.direction === 'IN').map((m) => m.id))
}
