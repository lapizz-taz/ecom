// Where a conversation goes after an answer (AI Management): the customer's intent from what the assistant looked up,
// a problem report that must reach the team as a ticket even when the model missed it, and the team's approved
// answers closest to what the customer asked.
import { fromBanglaDigits } from './language.ts'
import type { Pending, Step } from './types.ts'

export type TicketKind = 'DAMAGED' | 'MISSING_ITEM' | 'WRONG_ITEM' | 'DELIVERY' | 'RETURN_REFUND' | 'OTHER'
export const TICKET_KINDS: TicketKind[] = ['DAMAGED', 'MISSING_ITEM', 'WRONG_ITEM', 'DELIVERY', 'RETURN_REFUND', 'OTHER']
export type Intent = 'PRODUCT' | 'ORDER' | 'TRACKING' | 'CHANGE' | 'PROBLEM' | 'OTHER'

// Only plain reports of an item that came broken, wrong or short: questions about the future ("will it break?",
// "venge jabe?") and delivery questions are left to the model, which tracks the order first.
const PROBLEMS: Array<{ kind: TicketKind; re: RegExp }> = [
  { kind: 'DAMAGED', re: /\b(arrived|came|come|received|recieved|got|delivered|reached)\s+(\w+\s+){0,2}(damaged|broken|cracked|defective|faulty|torn|scratched)\b/i },
  { kind: 'DAMAGED', re: /\b(got|received|recieved|sent me|delivered)\s+(a|an|the|my)?\s*(damaged|broken|cracked|defective|faulty|torn)\b/i },
  { kind: 'DAMAGED', re: /\b(is|was|are|were)\s+(\w+\s+)?(damaged|broken|cracked|defective|torn)\s+(when|on arrival|in the (box|parcel|package))\b/i },
  { kind: 'DAMAGED', re: /\b(vanga|bhanga|nosto|noshto|fata|chera|chhera)\s+(ring|product|prodak|item|jinis|mal|piece|ashche|asche|ase|ashse|aise|peyechi|pelam|paisi|paichi|dise|disen|diyechen)\b/i },
  { kind: 'DAMAGED', re: /\b(venge|bhenge|vange|nosto hoye|noshto hoye|fete)\s+(geche|gese|gece|ashche|asche|ase|ashse|aise)\b/i },
  { kind: 'DAMAGED', re: /(ভাঙা|ভাঙ্গা|নষ্ট|ফাটা|ছেঁড়া)\s*(প্রোডাক্ট|জিনিস|আংটি|রিং|পণ্য|মাল|এসেছে|আসছে|পেয়েছি|পেলাম|দিয়েছেন)/ },
  { kind: 'DAMAGED', re: /(ভেঙে|ভেঙ্গে|নষ্ট হয়ে|ফেটে)\s*(গেছে|এসেছে|আসছে)/ },
  { kind: 'WRONG_ITEM', re: /\b(sent|send|delivered|received|got|gave)\s+(me\s+)?(a|an|the)?\s*wrong\s+(item|product|size|colou?r|one|ring|order|thing)\b/i },
  { kind: 'WRONG_ITEM', re: /\bwrong\s+(item|product|size|colou?r|ring|order)\s+(was\s+|has\s+been\s+)?(sent|delivered|came|arrived)\b/i },
  { kind: 'WRONG_ITEM', re: /\b(vul|bhul|wrong)\s+(product|prodak|item|size|color|colour|jinis|mal|ring)\s+(dise|disen|diyechen|diyecen|ashche|asche|ase|aise|pathaisen|pathiyechen|pelam|peyechi|paisi)\b/i },
  { kind: 'WRONG_ITEM', re: /ভুল\s*(প্রোডাক্ট|জিনিস|সাইজ|কালার|রং|পণ্য|আংটি)\s*(দিয়েছেন|এসেছে|পাঠিয়েছেন|পেয়েছি|পেলাম)/ },
  { kind: 'MISSING_ITEM', re: /\b(one|an?|the|my)\s+(item|piece|product|earring|ring|part)\s+(is|was)\s+missing\b/i },
  { kind: 'MISSING_ITEM', re: /\bmissing\s+(from|in)\s+(the|my)\s+(box|parcel|package|order)\b/i },
  { kind: 'MISSING_ITEM', re: /(একটা|একটি|১টা)\s*(প্রোডাক্ট|জিনিস|পিস)\s*(পাইনি|পাই নাই|কম)/ },
]
const NEGATION = /\b(not|never|no|isn'?t|wasn'?t|aren'?t|won'?t|didn'?t)\s+(\w+\s+)?$/i

/** A problem report in the customer's own words, or null. Summary: their words, for the ticket. */
export function detectProblem(texts: string[]): { kind: TicketKind; summary: string } | null {
  for (const raw of [...texts].reverse()) {
    const text = raw.replace(/\s+/g, ' ').trim()
    if (!text) continue
    for (const p of PROBLEMS) {
      const m = p.re.exec(text)
      if (m && !NEGATION.test(text.slice(0, m.index))) return { kind: p.kind, summary: text.slice(0, 300) }
    }
  }
  return null
}

const PRODUCT_TOOLS = ['search_products', 'get_product', 'match_photo', 'send_product_photos', 'quote']

/** What the customer wanted in this answer, from what the assistant did; null when nothing says (a greeting, thanks). */
export function intentOf(steps: Step[], o: { ticket: boolean; handoff: boolean; pending: Pending | null; orderPlaced: boolean }): Intent | null {
  if (o.ticket) return 'PROBLEM'
  const used = new Set(steps.filter((s) => !s.error).map((s) => s.tool))
  if (o.orderPlaced || used.has('place_order') || used.has('prepare_order') || used.has('request_preorder') || o.pending?.kind === 'NEW_ORDER') return 'ORDER'
  if (used.has('prepare_order_change') || used.has('apply_order_change') || o.pending?.kind === 'CHANGE_ORDER') return 'CHANGE'
  if (used.has('find_orders')) return 'TRACKING'
  if (PRODUCT_TOOLS.some((t) => used.has(t))) return 'PRODUCT'
  return o.handoff ? 'OTHER' : null
}

// ---------------------------------------------------------------- approved answers
const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'do', 'does', 'you', 'your', 'i', 'me', 'my', 'to', 'of', 'in', 'it', 'this', 'that', 'for', 'on',
  'and', 'or', 'can', 'what', 'how', 'please', 'pls', 'plz', 'ki', 'ar', 'ta', 'te', 'ache', 'ase', 'apu', 'vai', 'bhai', 'bhaiya', 'ji', 'hi', 'hello',
  'কি', 'আর', 'আছে', 'আপু', 'ভাই', 'জি', 'টা', 'কী'])

export const normText = (s: string) => fromBanglaDigits(s).toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim()
export const words = (s: string) => new Set(normText(s).split(' ').filter((w) => w.length >= 2 && !STOP.has(w)))
export function grams(s: string): Set<string> {
  const t = ` ${normText(s)} `
  const out = new Set<string>()
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3))
  return out
}
const overlap = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n / Math.min(a.size, b.size)
}
const dice = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return (2 * n) / (a.size + b.size)
}

/** How close an approved answer's question is to what the customer wrote (0–1): shared words, then shared letters. */
export function similarity(question: string, asked: string): number {
  return similarityTo(question, words(asked), grams(asked))
}
/** similarity() with the asked text's words and letters worked out once, for comparing it with many questions. */
function similarityTo(question: string, askedWords: Set<string>, askedGrams: Set<string>): number {
  const w = overlap(words(question), askedWords)
  const g = dice(grams(question), askedGrams)
  return Math.round((0.6 * w + 0.4 * g) * 1000) / 1000
}

export interface Example { id?: string; customer: string; reply: string; note?: string | null }

/**
 * The approved answers for this answer: the closest to the customer's latest messages first, then the newest ones
 * (they come newest first) for the shop's style, at most `max`.
 */
export function rankExamples<T extends Example>(examples: T[], asked: string[], max = 15): { picked: T[]; relevant: Array<T & { score: number }> } {
  const text = asked.join(' ').slice(-600)
  const aw = words(text)
  const ag = grams(text)
  const scored = examples.map((e, i) => ({ e, i, score: text ? similarityTo(e.customer, aw, ag) : 0 }))
  const relevant = scored.filter((x) => x.score >= 0.34).sort((a, b) => b.score - a.score).slice(0, max)
  const taken = new Set(relevant.map((x) => x.i))
  const picked = relevant.map((x) => x.e)
  for (let i = 0; i < examples.length && picked.length < Math.min(max, relevant.length + 6); i++) {
    if (!taken.has(i)) {
      picked.push(examples[i])
      taken.add(i)
    }
  }
  return { picked, relevant: relevant.map((x) => ({ ...x.e, score: x.score })) }
}
