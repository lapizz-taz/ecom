// Where a customer who comments gets the price (the owner, 8 Dec 2026: "shop owners want the customer to know the
// price in comments, or go to inbox, or in the comments as well"): in their inbox (a private message with the price,
// and "check your inbox" under the comment), under the comment, or both.
//
// It is a way of reading the reply settings a shop already has (public replies, private replies, "may say the price
// in public"), so nothing new is stored. Kept free of other imports: the admin's screens use it too.
export type PriceWay = 'INBOX' | 'COMMENT' | 'BOTH'

export interface PriceReply { on: boolean; mode: 'AI' | 'TEXT'; text: string; say_price?: boolean }

/** The way these settings give the price; null when they are another mix (no reply under comments, or no price anywhere). */
export function priceWay(pub: PriceReply, priv: PriceReply): PriceWay | null {
  if (!pub.on) return null
  const inComment = pub.mode === 'AI' && !!pub.say_price
  if (priv.on) return inComment ? 'BOTH' : 'INBOX'
  return inComment ? 'COMMENT' : null
}

/**
 * The reply settings for a way. The AI writes whichever reply carries the price (it knows the post's product and
 * reads what each comment asks); the shop's own texts stay as they are, for when the AI cannot answer.
 */
export function withPriceWay<P extends PriceReply, Q extends PriceReply>(pub: P, priv: Q, way: PriceWay): { public: P; private: Q } {
  if (way === 'INBOX') return { public: { ...pub, on: true, say_price: false }, private: { ...priv, on: true, mode: 'AI' } }
  if (way === 'COMMENT') return { public: { ...pub, on: true, mode: 'AI', say_price: true }, private: { ...priv, on: false } }
  return { public: { ...pub, on: true, mode: 'AI', say_price: true }, private: { ...priv, on: true, mode: 'AI' } }
}

/** What each way does, in a line (the admin's screens). */
export const PRICE_WAYS: Array<{ value: PriceWay; label: string; title: string; hint: string }> = [
  { value: 'INBOX', label: 'Inbox', title: 'In their inbox', hint: 'A private message with the price and details. Under the comment: "Check your inbox, we sent you the details."' },
  { value: 'COMMENT', label: 'Comment', title: 'Under the comment', hint: 'The price in the public reply, for everyone to see. No private message.' },
  { value: 'BOTH', label: 'Both', title: 'Both', hint: 'The price under the comment, and the details in their inbox as well.' },
]
