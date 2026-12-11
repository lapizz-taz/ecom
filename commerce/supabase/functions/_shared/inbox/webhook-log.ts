/**
 * Whether one Meta delivery goes to the Error Tracker (error #1508, 11 Dec 2026).
 *
 * The line was written whenever fewer messages were stored than events came in. But most events are not messages: a
 * read receipt, a delivery status, an ad referral, an edited comment, Meta repeating a message it already sent. Those
 * are handled and store no new message, so every "seen" receipt wrote "Meta webhook: 1 event(s), 0 stored" (16,226
 * times). Now only what was really lost is written: an event for a Page or number no store has connected, or one whose
 * channel is missing. Events that failed while being saved are already written on their own ("Inbox event not stored").
 */
export interface WebhookTally {
  /** Events in the delivery. */
  events: number
  /** New messages saved. */
  stored: number
  /** Events for an account no store has connected. */
  no_store: number
  /** Events for a store whose channel was not found. */
  no_channel: number
}

/** The line for the Error Tracker, or null when nothing Meta sent was lost. */
export function webhookProblem(t: WebhookTally): string | null {
  if (t.no_store + t.no_channel === 0) return null
  const lost = [t.no_store ? `${t.no_store} for an account no store has connected` : '', t.no_channel ? `${t.no_channel} with no channel` : ''].filter(Boolean).join(', ')
  return `Meta webhook: ${t.events} event(s), ${t.stored} stored; not handled: ${lost}`
}
