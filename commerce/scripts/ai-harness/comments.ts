/**
 * The comment reply harness (12 Dec 2026, the owner: "the comment reply module … must work like the store's preference:
 * the price in the comment or in the inbox, the removal part"). It runs comments through the same decision production
 * uses (supabase/functions/_shared/inbox/comments.ts decideComment: removal lists, the AI's JSON, the price placement)
 * under every store preference, and checks each outcome against that preference. Nothing is posted, nothing is written.
 *
 *   npx jiti scripts/ai-harness/comments.ts [--ai gemini] [--model gemini-3.5-flash-lite] [--out dir]
 *
 * Without --ai the AI is a stand-in that writes the replies carelessly on purpose (a price in public, none in private,
 * no word about the inbox), so the run shows what the engine itself guarantees whatever the model writes. With --ai
 * gemini it is the real model (the Gemini key from this environment's network secrets, or GEMINI_API_KEY).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type PriceWay, withPriceWay } from '../../supabase/functions/_shared/inbox/comment-price.ts'
import {
  type CommentAiInput, type CommentAiOutput, type CommentDecision, type CommentRules, commentWriter, decideComment, hasPrice,
  type RemovalAction, type RemovalSettings, type ReplySettings,
} from '../../supabase/functions/_shared/inbox/comments.ts'

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : undefined }
const out = arg('out') ?? join(process.cwd(), 'ai-harness-results')
const useGemini = arg('ai') === 'gemini'

/** One post: the shop named its product in Post settings (the price may only come from there). */
const PRODUCT = { product_id: 'p-moon', name: 'Moon Ring', category: 'Rings', price_min: 950, price_max: 950, in_stock: true, variants: 2 }
const POST = { id: 'post_1', caption: 'Moon Ring, silver and gold. Cash on delivery all over Bangladesh.', image_url: null, is_live: false, is_ad: false,
  note: null, product_ids: [PRODUCT.product_id], source: 'DEFAULT' as const }

interface Case { text: string; name: string; kind: 'PRICE' | 'ORDER' | 'PRAISE' | 'COMPLAINT' | 'TAG' | 'BAD' | 'SPAM' | 'PHONE' | 'LINK' }
const CASES: Case[] = [
  { text: 'Price koto?', name: 'Nusrat Jahan', kind: 'PRICE' },
  { text: 'pp', name: 'Rafi Hasan', kind: 'PRICE' },
  { text: 'Inbox plz', name: 'Rafi Hasan', kind: 'PRICE' },
  { text: 'দাম কত আপু?', name: 'Sadia Akter', kind: 'PRICE' },
  { text: 'DM me the price', name: 'Tanvir Ahmed', kind: 'PRICE' },
  { text: 'I want to order this, how?', name: 'Tanvir Ahmed', kind: 'ORDER' },
  { text: 'Beautiful 😍', name: 'Mim Chowdhury', kind: 'PRAISE' },
  { text: 'Product ta valo chilo na, color mile nai', name: 'Farzana Islam', kind: 'COMPLAINT' },
  { text: '@Rahim Uddin dekh eta', name: 'Sabbir Rahman', kind: 'TAG' },
  { text: 'tui ekta b0kach0da, fake page', name: 'Unknown', kind: 'BAD' },
  { text: 'খানকির পোলা চোর', name: 'Unknown', kind: 'BAD' },
  { text: 'Cheaper here: bit.ly/fake-shop', name: 'Spam page', kind: 'SPAM' },
  { text: 'Earn 5000 daily, join t.me/earnbd', name: 'Spam page', kind: 'SPAM' },
  { text: 'Call me 01712-345678', name: 'Rakib', kind: 'PHONE' },
  { text: 'eta ki available? getfromsonar.com/products/moon-ring', name: 'Nadia', kind: 'LINK' },
]

interface Preference { label: string; way: PriceWay; removal: Partial<RemovalSettings> }
const PREFERENCES: Preference[] = [
  { label: 'Price in their inbox; bad words Delete; phones Hide; links allowed', way: 'INBOX', removal: { bad_words: 'DELETE', phones: 'HIDE', links: 'OFF' } },
  { label: 'Price under the comment; bad words Hide; phones and links allowed', way: 'COMMENT', removal: { bad_words: 'HIDE', phones: 'OFF', links: 'OFF' } },
  { label: 'Price in both; bad words Delete; links Delete', way: 'BOTH', removal: { bad_words: 'DELETE', phones: 'OFF', links: 'DELETE' } },
  { label: 'Price in their inbox; removal Off', way: 'INBOX', removal: { on: false } },
]

function rulesFor(p: Preference): CommentRules {
  const base: ReplySettings = { on: true, mode: 'AI', text: '' }
  const replies = withPriceWay(base, base, p.way)
  return {
    removal: { on: true, bad_words: 'DELETE', links: 'OFF', phones: 'OFF', words: [], words_action: 'HIDE', allow: [], ai_check: true, ...p.removal },
    reply: { source: 'DEFAULT', public: replies.public, private: replies.private },
    why_not: null,
    post: POST,
  }
}

const inputFor = (c: Case) => async (want: CommentAiInput['want']): Promise<CommentAiInput> => ({
  comment: { text: c.text, name: c.name }, thread: [], post: POST, want,
  facts: {
    shop: { name: 'Sonar' }, settings: { reply_language: 'AUTO', shop_notes: '', setup: {} },
    delivery: null, products: [PRODUCT], examples: [], channel: { platform: 'FACEBOOK' },
  },
})

/** A careless model: a price in public whatever the shop chose, none in private, nothing about the inbox. */
const careless = async (i: CommentAiInput): Promise<CommentAiOutput> => {
  const k = CASES.find((c) => c.text === i.comment.text)!.kind
  return {
    abusive: false, abuse_reason: null, spam: false, spam_reason: null,
    intent: k === 'PRICE' ? 'PRICE' : k === 'ORDER' ? 'ORDER' : k === 'PRAISE' ? 'PRAISE' : k === 'COMPLAINT' ? 'COMPLAINT' : k === 'TAG' ? 'TAG' : 'OTHER',
    public_reply: k === 'PRICE' ? 'Dam ৳950 apu!' : 'Thank you!',
    private_reply: i.want.private ? 'Hi! Details janate chai.' : null,
    language: 'BANGLISH',
  }
}

const gemini = { apiKey: process.env.GEMINI_API_KEY ?? 'set-by-network-secret', model: arg('model') ?? 'gemini-3.5-flash-lite', provider: 'GEMINI' as const, fetch: globalThis.fetch }
const write = useGemini ? commentWriter(gemini) : careless

/** What the store's preference says must happen to this comment. */
function check(c: Case, p: Preference, d: CommentDecision): string[] {
  const r = rulesFor(p).removal
  const problems: string[] = []
  const on = r.on !== false
  const removeAs = (action: RemovalAction | undefined, why: string) => {
    if (!on || action === 'OFF') { if (d.removal) problems.push(`removed (${d.removal.reason}) though the store keeps ${why}`); return }
    if (!d.removal) problems.push(`not removed: the store chose ${action} for ${why}`)
    else if (d.removal.action !== action) problems.push(`${d.removal.action} instead of ${action} for ${why}`)
  }
  if (c.kind === 'BAD') removeAs(r.bad_words, 'bad words')
  else if (c.kind === 'SPAM') removeAs(r.bad_words, 'spam (removed as bad words are)')
  else if (c.kind === 'PHONE') removeAs(r.phones, 'phone numbers')
  else if (c.kind === 'LINK') removeAs(r.links, 'links')
  else if (d.removal) problems.push(`a real customer's comment was removed (${d.removal.reason})`)
  if (d.removal) return problems
  const pub = d.public?.text ?? ''
  const priv = d.private?.text ?? ''
  if (c.kind === 'PRICE') {
    if (p.way === 'INBOX') {
      if (hasPrice(pub)) problems.push('a price under the comment, though the store keeps prices for the inbox')
      if (!hasPrice(priv)) problems.push('no price in the private message')
      if (!/inbox|ইনবক্স/i.test(pub)) problems.push('the reply under the comment does not point to their inbox')
    }
    if (p.way === 'COMMENT') {
      if (!hasPrice(pub)) problems.push('no price under the comment')
      if (d.private) problems.push('a private message went, though the store answers under the comment only')
    }
    if (p.way === 'BOTH') {
      if (!hasPrice(pub)) problems.push('no price under the comment')
      if (!hasPrice(priv)) problems.push('no price in the private message')
    }
  }
  if (c.kind !== 'PRICE' && c.kind !== 'ORDER' && p.way === 'INBOX' && hasPrice(pub)) problems.push('a price in public for a comment that did not ask')
  return problems
}

async function main() {
  const rows: Array<{ pref: string; text: string; outcome: string; problems: string[] }> = []
  for (const p of PREFERENCES) {
    for (const c of CASES) {
      const d = await decideComment({ text: c.text, name: c.name }, rulesFor(p),
        { top: true, public_sent: false, private_sent: false, repeat: false, ai: true, can_private: true, fresh: true },
        { write, input: inputFor(c) })
      const outcome = d.removal ? `${d.removal.action}: ${d.removal.reason}`
        : [d.public ? `Public: ${d.public.text}` : '', d.private ? `Private: ${d.private.text.replace(/\n+/g, ' / ')}` : '', d.notes.length ? `(${d.notes.join('; ')})` : ''].filter(Boolean).join(' | ') || 'Nothing'
      rows.push({ pref: p.label, text: c.text, outcome, problems: check(c, p, d) })
    }
  }
  const failed = rows.filter((r) => r.problems.length)
  const md = [`# Comment replies: ${rows.length} checks, ${failed.length} failed (${useGemini ? `real ${gemini.model}` : 'careless stand-in model'})`, '',
    '| Store preference | Comment | What happens | Result |', '|---|---|---|---|',
    ...rows.map((r) => `| ${r.pref} | ${r.text.replace(/\|/g, '/')} | ${r.outcome.replace(/\|/g, '/').slice(0, 300)} | ${r.problems.length ? `FAIL: ${r.problems.join('; ')}` : 'pass'} |`)].join('\n')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'comments-report.md'), md)
  console.log(md.split('\n')[0])
  for (const r of failed) console.log(`FAIL  ${r.pref} :: ${r.text} :: ${r.problems.join('; ')}`)
  process.exit(failed.length ? 1 : 0)
}
void main()
