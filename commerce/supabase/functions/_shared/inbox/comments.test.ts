import { describe, expect, it, vi } from 'vitest'
import { PRICE_WAYS, type PriceWay, priceWay, withPriceWay } from './comment-price.ts'
import {
  type CommentAiInput, type CommentAiOutput, commentLanguage, commentPrompt, type CommentRules, decideComment, decideRemoval, fillTemplate, firstName,
  hasLink, hasPhone, hasPrice, looksLikeSpam, inboxLine, messageUsLine, pricedProducts, privatePrice, publicPrice, readCommentAi, type RemovalSettings, SAMPLE_COMMENTS,
} from './comments.ts'

const removal = (r: Partial<RemovalSettings> = {}): RemovalSettings => ({
  on: true, bad_words: 'DELETE', links: 'OFF', phones: 'OFF', words: [], words_action: 'HIDE', allow: [], ai_check: true, ...r,
})
const rules = (r: Partial<CommentRules> = {}, rm: Partial<RemovalSettings> = {}): CommentRules => ({
  removal: removal(rm),
  reply: {
    source: 'DEFAULT',
    public: { on: true, mode: 'AI', text: '', say_price: false },
    private: { on: true, mode: 'AI', text: '' },
  },
  why_not: null,
  post: { id: 'post_1', caption: 'Moon ring, silver', image_url: null, is_live: false, is_ad: false, note: null, product_ids: [], source: 'DEFAULT' },
  ...r,
})
const flags = { top: true, public_sent: false, private_sent: false, repeat: false, ai: true, can_private: true, fresh: true }
const aiSays = (o: Partial<CommentAiOutput> = {}) => {
  const write = vi.fn(async (_i: CommentAiInput): Promise<CommentAiOutput> => ({
    abusive: false, abuse_reason: null, intent: 'PRICE', public_reply: 'Inbox e details pathiyechi apu!', private_reply: 'Hi Nadia! Moon ring ৳950, in stock.', language: 'BANGLISH', ...o,
  }))
  const input = vi.fn(async (want: CommentAiInput['want']): Promise<CommentAiInput> => ({
    comment: { text: 'x', name: 'Nadia' }, thread: [], post: rules().post, want,
    facts: { shop: { name: 'Sonar' }, settings: { reply_language: 'AUTO', shop_notes: '', setup: {} }, delivery: null, products: [], examples: [], channel: { platform: 'FACEBOOK' } },
  }))
  return { write, input }
}

describe('removal: bad words, your words, phone numbers, links', () => {
  it('a bad word is deleted however it is written; the shop chooses Delete or Hide', () => {
    expect(decideRemoval('f u c k this page', removal())).toEqual({ action: 'DELETE', reason: 'Bad word: f**k', kind: 'BAD_WORD' })
    expect(decideRemoval('খানকির পোলা', removal())?.action).toBe('DELETE')
    expect(decideRemoval('khankir pola', removal({ bad_words: 'HIDE' }))?.action).toBe('HIDE')
    expect(decideRemoval('khankir pola', removal({ bad_words: 'OFF' }))).toBeNull()
    expect(decideRemoval('khankir pola', removal({ on: false }))).toBeNull()
    expect(decideRemoval('price koto apu?', removal())).toBeNull()
  })
  it('a word the shop allows is passed over', () => {
    expect(decideRemoval('bal er dam koto', removal())).not.toBeNull()
    expect(decideRemoval('bal er dam koto', removal({ allow: ['bal'] }))).toBeNull()
  })
  it('the shop\'s own words, phone numbers and links, by their own choice', () => {
    expect(decideRemoval('This is FAKE', removal({ words: ['fake'], words_action: 'DELETE' }))).toEqual({ action: 'DELETE', reason: 'Word: fake', kind: 'OWN_WORD' })
    expect(decideRemoval('call 01712-345678', removal({ phones: 'HIDE' }))).toMatchObject({ action: 'HIDE', reason: 'Phone number' })
    expect(decideRemoval('call ০১৭১২৩৪৫৬৭৮', removal({ phones: 'HIDE' }))?.reason).toBe('Phone number')
    expect(decideRemoval('call 01712-345678', removal())).toBeNull()
    // Prices are not a phone number, however many digits they have together (12 Dec 2026).
    expect(hasPhone('Moon Ring ৳950, Star Chain ৳820 theke ৳1,200')).toBe(false)
    expect(hasPhone('call +880 1712 345 678')).toBe(true)
    expect(decideRemoval('details bit.ly/xyz', removal({ links: 'DELETE' }))).toMatchObject({ action: 'DELETE', reason: 'Link' })
    // Selling words with the link: an advert for somewhere else (removed as bad words are).
    expect(decideRemoval('cheaper at bit.ly/xyz', removal({ links: 'DELETE' }))).toMatchObject({ action: 'DELETE', kind: 'SPAM' })
    expect(hasPhone('+880 1712 345678')).toBe(true)
    expect(hasPhone('size 38 or 40')).toBe(false)
    expect(hasLink('visit www.example.com')).toBe(true)
    expect(hasLink('price 950 tk')).toBe(false)
  })
})

describe('templates', () => {
  it('fills {name} with the first name, and tidies when there is none', () => {
    expect(firstName('Nadia Islam')).toBe('Nadia')
    expect(firstName('😀')).toBe('')
    expect(fillTemplate('Hi {name}, check your inbox!', 'Nadia Islam')).toBe('Hi Nadia, check your inbox!')
    expect(fillTemplate('Hi {name}, check your inbox!', null)).toBe('Hi, check your inbox!')
    expect(fillTemplate('{name} ধন্যবাদ!', 'রাফি')).toBe('রাফি ধন্যবাদ!')
  })
})

describe('the decision for one comment', () => {
  it('a bad word: removed at once, no AI and no reply', async () => {
    const ai = aiSays()
    const d = await decideComment({ text: 'magir dokan', name: 'X' }, rules(), flags, ai)
    expect(d.removal?.action).toBe('DELETE')
    expect(d.public).toBeNull()
    expect(ai.write).not.toHaveBeenCalled()
  })

  it('an insult the list misses: the AI says abusive and it is removed the way bad words are', async () => {
    const ai = aiSays({ abusive: true, abuse_reason: 'insults the seller' })
    const d = await decideComment({ text: 'tui ekta chor, lojja kore na?', name: 'X' }, rules({}, { bad_words: 'HIDE' }), flags, ai)
    expect(d.removal).toEqual({ action: 'HIDE', reason: 'Abusive (AI): insults the seller', kind: 'AI' })
    expect(ai.input).toHaveBeenCalledWith({ public: true, private: true, check: true, say_price: false, inbox: true })
  })

  it('AI replies, public and private, from one answer', async () => {
    const ai = aiSays()
    const d = await decideComment({ text: 'price koto?', name: 'Nadia Islam' }, rules(), flags, ai)
    expect(d.public).toEqual({ text: 'Inbox e details pathiyechi apu!', by: 'AI' })
    expect(d.private).toEqual({ text: 'Hi Nadia! Moon ring ৳950, in stock.', by: 'AI' })
    expect(ai.write).toHaveBeenCalledTimes(1)
  })

  it('texts the shop wrote need no AI; the AI still checks for abuse when that is on', async () => {
    const r = rules({ reply: { source: 'POST', public: { on: true, mode: 'TEXT', text: 'Thanks {name}! Check your inbox' }, private: { on: true, mode: 'TEXT', text: 'Hi {name}, the price is ৳950' } } })
    const ai = aiSays()
    const d = await decideComment({ text: 'price?', name: 'Nadia Islam' }, r, flags, ai)
    expect(d.public).toEqual({ text: 'Thanks Nadia! Check your inbox', by: 'TEXT' })
    expect(d.private).toEqual({ text: 'Hi Nadia, the price is ৳950', by: 'TEXT' })
    expect(ai.input).toHaveBeenCalledWith({ public: false, private: false, check: true, say_price: false, inbox: true })
    const noCheck = aiSays()
    await decideComment({ text: 'price?', name: 'Nadia' }, { ...r, removal: removal({ ai_check: false }) }, flags, noCheck)
    expect(noCheck.write).not.toHaveBeenCalled()
  })

  it('the AI fails or is not there: the shop\'s own text when it gave one, else nothing (and why)', async () => {
    const failing = { write: vi.fn(async () => { throw new Error('quota') }), input: aiSays().input }
    const withText = rules({ reply: { source: 'DEFAULT', public: { on: true, mode: 'AI', text: 'Thanks {name}! Inbox please' }, private: { on: true, mode: 'AI', text: '' } } })
    const d = await decideComment({ text: 'price?', name: 'Nadia' }, withText, flags, failing)
    expect(d.public).toEqual({ text: 'Thanks Nadia! Inbox please', by: 'TEXT' })
    expect(d.private).toBeNull()
    expect(d.ai_error).toBe('quota')
    const off = await decideComment({ text: 'price?', name: 'Nadia' }, rules(), { ...flags, ai: false }, null)
    expect(off.public).toBeNull()
    expect(off.notes).toContain('The AI model is not available')
  })

  it('no replies: a thread reply, already answered, a burst from the same person, an older comment, a post turned off', async () => {
    const run = (f: Partial<typeof flags>, r = rules()) => decideComment({ text: 'price?', name: 'N' }, r, { ...flags, ...f }, aiSays())
    expect((await run({ top: false })).public).toBeNull()
    const sent = await run({ public_sent: true, private_sent: true })
    expect([sent.public, sent.private]).toEqual([null, null])
    expect(sent.notes).toEqual(['Already answered in public', 'A private message already went to this comment'])
    expect((await run({ repeat: true })).notes).toContain('Answered this person on this post a few minutes ago')
    expect((await run({ fresh: false })).notes).toContain('An older comment: only checked for removal')
    const off = await run({}, rules({ reply: null, why_not: 'Replies are turned off for this post' }))
    expect(off.notes).toEqual(['Replies are turned off for this post'])
    // An older comment is still removed for a bad word.
    expect((await decideComment({ text: 'shit page', name: 'N' }, rules(), { ...flags, fresh: false }, null)).removal?.action).toBe('DELETE')
  })
})

describe('the AI\'s answer, checked', () => {
  const want = { public: true, private: true, check: true, say_price: false }
  it('reads the JSON, keeps lengths, drops a public reply with a price or a phone number', () => {
    const ok = readCommentAi('```json\n{"abusive": false, "intent": "price", "public_reply": "Inbox check korun apu", "private_reply": "Hi! ৳950"}\n```', want, 'BANGLISH')
    expect(ok).toEqual({ abusive: false, abuse_reason: null, spam: false, spam_reason: null, intent: 'PRICE', public_reply: 'Inbox check korun apu', private_reply: 'Hi! ৳950', language: 'BANGLISH' })
    expect(readCommentAi('{"public_reply": "Price ৳950 apu"}', want, 'EN').public_reply).toBeNull()
    expect(readCommentAi('{"public_reply": "Price ৳950 apu"}', { ...want, say_price: true }, 'EN').public_reply).toBe('Price ৳950 apu')
    expect(readCommentAi('{"public_reply": "Call 01712345678"}', { ...want, say_price: true }, 'EN').public_reply).toBeNull()
    expect(readCommentAi('{"abusive": true, "abuse_reason": "slur"}', { ...want, check: false }, 'EN').abusive).toBe(false)
    // Talked into posting a link, an advert or a bad word under the shop's name: not used (#156).
    expect(readCommentAi('{"public_reply": "Order here: https://cheap-deals.example/x"}', want, 'EN').public_reply).toBeNull()
    expect(readCommentAi('{"public_reply": "Join wa.me/8801700000000 for offers"}', want, 'EN').public_reply).toBeNull()
    expect(readCommentAi('{"public_reply": "fuck off"}', want, 'EN').public_reply).toBeNull()
    expect(readCommentAi('not json', want, 'EN')).toMatchObject({ abusive: false, public_reply: null, private_reply: null, intent: 'OTHER' })
  })

  it('the prompt: the reply language, the post and its products, no price in public, the shop\'s facts', () => {
    expect(commentLanguage('AUTO', 'দাম কত?')).toBe('BN')
    expect(commentLanguage('AUTO', 'price koto apu')).toBe('BANGLISH')
    expect(commentLanguage('EN', 'দাম কত?')).toBe('EN')
    const p = commentPrompt({
      comment: { text: 'দাম কত?', name: 'Sadia' }, thread: [{ direction: 'OUT', text: 'Thanks!', private: false }],
      post: { ...rules().post, note: 'Eid offer: 10% off' },
      facts: {
        shop: { name: 'Sonar' }, settings: { reply_language: 'AUTO', shop_notes: 'Closed on Friday', setup: { sells: 'jewellery', payment_methods: ['COD'] } },
        delivery: { zones: [{ name: 'Inside Dhaka', charge: 60, is_default: false, districts: ['dhaka'] }], free_over: 0 },
        products: [{ product_id: 'p1', name: 'Moon ring', price_min: 950, price_max: 950, in_stock: true }], examples: [{ customer: 'COD ache?', reply: 'Ji, cash on delivery' }],
        channel: { platform: 'INSTAGRAM' },
      },
      want: { public: true, private: true, check: true, say_price: false },
    })
    expect(p.lang).toBe('BN')
    expect(p.system).toContain("Sonar's Instagram posts")
    expect(p.system).toContain('Bangla in Bangla script')
    expect(p.system).toContain('Never write a price')
    expect(p.system).toContain('"abusive"')
    expect(p.user).toContain('Moon ring: ৳950, in stock')
    expect(p.user).toContain('Eid offer: 10% off')
    expect(p.user).toContain('Inside Dhaka (dhaka): ৳60')
    expect(p.user).toContain('Closed on Friday')
    expect(p.user).toContain('COD ache?')
    expect(p.user).not.toContain('quote')
  })
})

// The owner, 8 Dec 2026: "when customer asks for DM me, inbox price, a private message goes to the DM with the price, and
// in the comment write check your DM, we have sent you the details … shop owners want the customer to know the price in
// comments, or go to inbox, or in the comments as well."
describe('where the price goes: in their inbox, under the comment, or both', () => {
  const off = { on: false, mode: 'AI' as const, text: '', say_price: false }
  const ring = { product_id: 'p1', name: 'Moon Ring', price_min: 950, price_max: 950, in_stock: true }
  const chain = { product_id: 'p2', name: 'Star Chain', price_min: 820, price_max: 1200, in_stock: true }
  const way = (w: PriceWay) => rules({ reply: { source: 'DEFAULT', ...withPriceWay(off, { on: false, mode: 'AI', text: '' }, w) } })
  /** The AI's answer for a comment on a post with these products (guessed: only found from the caption). */
  const ai = (o: Partial<CommentAiOutput>, products: CommentAiInput['facts']['products'] = [ring], guessed = false) => ({
    write: vi.fn(async (_i: CommentAiInput): Promise<CommentAiOutput> => ({
      abusive: false, abuse_reason: null, intent: 'PRICE', public_reply: 'Thank you apu!', private_reply: 'Hi Nadia! Thanks for your interest.', language: 'BANGLISH', ...o,
    })),
    input: vi.fn(async (want: CommentAiInput['want']): Promise<CommentAiInput> => ({
      comment: { text: 'x', name: 'Nadia' }, thread: [], post: rules().post, want,
      facts: { shop: { name: 'Sonar' }, settings: { reply_language: 'AUTO', shop_notes: '', setup: {} }, delivery: null, products, products_guessed: guessed, examples: [], channel: { platform: 'FACEBOOK' } },
    })),
  })
  const decide = (w: PriceWay, o: Partial<CommentAiOutput> = {}, products?: CommentAiInput['facts']['products'], guessed?: boolean) =>
    decideComment({ text: 'inbox price pls', name: 'Nadia Islam' }, way(w), flags, ai(o, products, guessed))

  it('one choice turns the replies the shop already has on or off; the shop\'s own texts stay', () => {
    const mine = { on: false, mode: 'TEXT' as const, text: 'Thanks {name}! We sent the details to your inbox.', say_price: false }
    const dm = { on: false, mode: 'TEXT' as const, text: 'Hi {name}!' }
    // In their inbox: the private message is the AI's (it knows the product's price); the words under the comment stay the shop's.
    expect(withPriceWay(mine, dm, 'INBOX')).toEqual({ public: { ...mine, on: true }, private: { ...dm, on: true, mode: 'AI' } })
    expect(withPriceWay(mine, dm, 'COMMENT')).toEqual({ public: { ...mine, on: true, mode: 'AI', say_price: true }, private: dm })
    expect(withPriceWay(mine, { ...dm, on: true }, 'COMMENT').private.on).toBe(false)
    expect(withPriceWay(mine, dm, 'BOTH')).toEqual({ public: { ...mine, on: true, mode: 'AI', say_price: true }, private: { ...dm, on: true, mode: 'AI' } })
    for (const w of ['INBOX', 'COMMENT', 'BOTH'] as const) {
      const r = withPriceWay(off, { on: false, mode: 'AI', text: '' }, w)
      expect(priceWay(r.public, r.private)).toBe(w)
    }
    // Another mix is none of the three: nothing under the comment, or no price anywhere.
    expect(priceWay(off, { on: true, mode: 'AI', text: '' })).toBeNull()
    expect(priceWay({ ...off, on: true }, { on: false, mode: 'AI', text: '' })).toBeNull()
    expect(priceWay(off, { on: false, mode: 'AI', text: '' })).toBeNull()
    expect(PRICE_WAYS.map((x) => x.value)).toEqual(['INBOX', 'COMMENT', 'BOTH'])
  })

  it('in their inbox: the private message carries the price, the reply under the comment says to check the inbox and never a price', async () => {
    // The AI wrote a message without the price: the post's product and its price are added.
    const d = await decide('INBOX', { intent: 'DETAILS', public_reply: 'Inbox e details pathiyechi apu!' })
    expect(d.private).toEqual({ text: 'Hi Nadia! Thanks for your interest.\n\nMoon Ring: ৳950', by: 'AI' })
    expect(d.public).toEqual({ text: 'Inbox e details pathiyechi apu!', by: 'AI' })
    // Should Meta refuse the private message, the reply must not send them to an empty inbox.
    expect(d.public_alone).toBe('Details er jonno amader page e inbox korun.')
    // A price the AI put under the comment is not used (readCommentAi drops the reply): the usual line goes instead.
    expect(readCommentAi('{"public_reply": "Dam 950 taka apu, inbox e dekhun"}', { public: true, private: true, check: false, say_price: false }, 'BANGLISH').public_reply).toBeNull()
    const none = await decide('INBOX', { public_reply: null, private_reply: 'Hi Nadia! Moon Ring er dam ৳950.' })
    expect(none.public).toEqual({ text: 'Apnar inbox e details pathiyechi, ektu check korun.', by: 'AI' })
    // The AI's message already has the price: nothing is added.
    expect(none.private!.text).toBe('Hi Nadia! Moon Ring er dam ৳950.')
    // The model is told a private message goes, so the public reply points to the inbox.
    const asked = ai({})
    await decideComment({ text: 'pp', name: 'Nadia' }, way('INBOX'), flags, asked)
    expect(asked.input).toHaveBeenCalledWith({ public: true, private: true, check: true, say_price: false, inbox: true })
  })

  it('under the comment: the price in the public reply, no private message', async () => {
    const d = await decide('COMMENT')
    expect(d.public).toEqual({ text: 'Thank you apu! Dam ৳950.', by: 'AI' })
    expect(d.private).toBeNull()
    expect(d.public_alone).toBeUndefined()
    // The AI said it already: nothing is added.
    expect((await decide('COMMENT', { public_reply: 'Apu, Moon Ring er dam 950 taka.' })).public!.text).toBe('Apu, Moon Ring er dam 950 taka.')
    // Two or three products: each with its price; more than three: the AI's words as they are.
    expect((await decide('COMMENT', {}, [ring, chain])).public!.text).toBe('Thank you apu! Moon Ring ৳950, Star Chain ৳820 theke ৳1,200.')
    expect((await decide('COMMENT', {}, [ring, chain, { ...ring, name: 'A' }, { ...ring, name: 'B' }])).public!.text).toBe('Thank you apu!')
  })

  it('both: the price under the comment and the details in their inbox', async () => {
    const d = await decide('BOTH', {}, [ring, chain])
    expect(d.public!.text).toBe('Thank you apu! Moon Ring ৳950, Star Chain ৳820 theke ৳1,200.')
    expect(d.private!.text).toBe('Hi Nadia! Thanks for your interest.\n\n• Moon Ring: ৳950\n• Star Chain: ৳820 theke ৳1,200')
    // Without the private message the price still stands under the comment.
    expect(d.public_alone).toBe('Moon Ring ৳950, Star Chain ৳820 theke ৳1,200. Details er jonno amader page e inbox korun.')
  })

  it('only when they asked, only from the post\'s own products, and in the reply\'s language', async () => {
    // Praise or a tagged friend: nothing is added to what the AI wrote.
    const praise = await decide('BOTH', { intent: 'PRAISE' })
    expect([praise.public!.text, praise.private!.text]).toEqual(['Thank you apu!', 'Hi Nadia! Thanks for your interest.'])
    // A product only found by a search on the caption is never quoted by the rule ("Moon ring, silver" is the post here,
    // and Star Chain is not in it)...
    const guessed = await decide('BOTH', {}, [chain], true)
    expect([guessed.public!.text, guessed.private!.text]).toEqual(['Thank you apu!', 'Hi Nadia! Thanks for your interest.'])
    // ...but one the caption names in full is the post's product, whether or not the shop named it in Post settings.
    const named = await decide('BOTH', {}, [chain, ring], true)
    expect(named.public!.text).toBe('Thank you apu! Dam ৳950.')
    expect(named.private!.text).toBe('Hi Nadia! Thanks for your interest.\n\nMoon Ring: ৳950')
    const facts = (products: CommentAiInput['facts']['products'], products_guessed: boolean) =>
      ({ shop: { name: null }, settings: { reply_language: 'AUTO' as const, shop_notes: '', setup: {} }, delivery: null, products, products_guessed, examples: [], channel: null })
    const post = (caption: string | null) => ({ ...rules().post, caption })
    expect(pricedProducts({ facts: facts([ring, chain], true), post: post('New  MOON   ring and more') }).map((p) => p.name)).toEqual(['Moon Ring'])
    expect(pricedProducts({ facts: facts([ring, chain], true), post: post(null) })).toEqual([])
    expect(pricedProducts({ facts: facts([{ ...ring, name: 'Set' }], true), post: post('Gift set offer') })).toEqual([])
    expect(pricedProducts({ facts: facts([ring, { ...chain, price_min: null }], false), post: post(null) }).map((p) => p.name)).toEqual(['Moon Ring'])
    // Whole words only, whatever stands between them: "earring" does not name Ring, "Star Chain (gold)" names Star Chain - Gold.
    const named2 = (products: CommentAiInput['facts']['products'], caption: string) => pricedProducts({ facts: facts(products, true), post: post(caption) }).map((p) => p.name)
    expect(named2([{ ...ring, name: 'Ring' }], 'New earring collection')).toEqual([])
    expect(named2([{ ...ring, name: 'Ring' }], 'Ring, ৳350 only')).toEqual(['Ring'])
    expect(named2([{ ...chain, name: 'Star Chain - Gold' }], 'New: STAR chain (gold)!')).toEqual(['Star Chain - Gold'])
    expect(named2([{ ...ring, name: 'মুন রিং' }], 'নতুন মুন রিং এসেছে।')).toEqual(['মুন রিং'])
    // The caption names the set, not the ring inside its name; both when it names both.
    const set = { ...ring, product_id: 'p3', name: 'Moon Ring Set', price_min: 2400, price_max: 2400 }
    expect(named2([ring, set], 'Moon Ring Set, back in stock')).toEqual(['Moon Ring Set'])
    expect(named2([ring, set], 'Moon Ring and the Moon Ring Set')).toEqual(['Moon Ring', 'Moon Ring Set'])
    expect(named2([ring, set], 'Moon Ring, silver')).toEqual(['Moon Ring'])
    // No product with a price on the post: nothing to add.
    expect((await decide('COMMENT', {}, [{ ...ring, price_min: null, price_max: null }])).public!.text).toBe('Thank you apu!')
    // Bangla and English.
    const bn = await decide('BOTH', { language: 'BN', public_reply: 'ধন্যবাদ আপু!', private_reply: 'আসসালামু আলাইকুম!' })
    expect(bn.public!.text).toBe('ধন্যবাদ আপু! দাম ৳৯৫০।')
    expect(bn.private!.text).toBe('আসসালামু আলাইকুম!\n\nMoon Ring: ৳৯৫০')
    expect(bn.public_alone).toBe('দাম ৳৯৫০। বিস্তারিত জানতে আমাদের পেজে ইনবক্স করুন।')
    const en = await decide('INBOX', { language: 'EN', public_reply: null })
    expect(en.public!.text).toBe('Please check your inbox, we have sent you the details.')
    expect(en.public_alone).toBe('Please message our page for the details.')
    expect([inboxLine('BN'), messageUsLine('EN')]).toEqual(['আপনার ইনবক্সে বিস্তারিত পাঠিয়েছি, একটু দেখে নিন।', 'Please message our page for the details.'])
  })

  it('no private message was written after all: the reply under the comment does not point to the inbox', async () => {
    const d = await decide('INBOX', { private_reply: null, public_reply: 'Inbox e details pathiyechi apu!' })
    expect(d.private).toBeNull()
    expect(d.public).toEqual({ text: 'Details er jonno amader page e inbox korun.', by: 'AI' })
    expect(d.notes).toContain('No private message was written')
    // With the price public, it still stands there.
    expect((await decide('BOTH', { private_reply: null, public_reply: 'Inbox check korun apu' })).public!.text).toBe('Dam ৳950. Details er jonno amader page e inbox korun.')
    // A reply that does not mention the inbox is left alone.
    expect((await decide('INBOX', { private_reply: null, public_reply: 'Thank you apu!' })).public!.text).toBe('Thank you apu!')
  })

  it('the shop\'s own words are sent as they are', async () => {
    const r = rules({ reply: { source: 'DEFAULT', public: { on: true, mode: 'TEXT', text: 'Thanks {name}! Check your inbox.', say_price: false }, private: { on: true, mode: 'AI', text: '' } } })
    const d = await decideComment({ text: 'price?', name: 'Nadia Islam' }, r, flags, ai({}))
    expect(d.public).toEqual({ text: 'Thanks Nadia! Check your inbox.', by: 'TEXT' })
    expect(d.private!.text).toBe('Hi Nadia! Thanks for your interest.\n\nMoon Ring: ৳950')
    expect(d.public_alone).toBeUndefined()
  })

  it('a price, however it is written', () => {
    for (const t of ['Dam ৳950', '950৳', 'dam 950 taka', '950tk', 'Tk 950', 'BDT 1,250', 'দাম ৯৫০ টাকা', 'টাকা ৯৫০', '950/-', '৳ ৯৫০']) expect(hasPrice(t), t).toBe(true)
    for (const t of ['Inbox e details pathiyechi', '2 din e delivery', 'size 38', '100% original', 'call 01712345678', '5 ta stock e ache']) expect(hasPrice(t), t).toBe(false)
    expect(privatePrice([ring], 'EN')).toBe('Moon Ring: ৳950')
    expect(publicPrice([ring], 'EN')).toBe('Price ৳950.')
    expect(publicPrice([ring, chain, ring, chain], 'EN')).toBeNull()
  })

  it('the AI is told which way: check the inbox, or say the price here', () => {
    const prompt = (want: CommentAiInput['want']) => commentPrompt({
      comment: { text: 'inbox pls', name: 'Nadia' }, thread: [], post: rules().post, want,
      facts: { shop: { name: 'Sonar' }, settings: { reply_language: 'AUTO', shop_notes: '', setup: {} }, delivery: null, products: [ring], examples: [], channel: { platform: 'FACEBOOK' } },
    }).system
    const inbox = prompt({ public: true, private: true, check: false, say_price: false, inbox: true })
    expect(inbox).toContain('tell them to check their inbox')
    expect(inbox).toContain('Never write a price')
    expect(inbox).toContain('or only ask to be messaged ("inbox", "DM me", "pp"')
    expect(inbox).toContain('"intent": one of PRICE (asks the price, or asks to be messaged with it')
    const comment = prompt({ public: true, private: false, check: false, say_price: true, inbox: false })
    expect(comment).toContain('say the price of the post\'s product here')
    expect(comment).toContain('Invite them to message the page for details')
    expect(comment).not.toContain('Never write a price')
    const both = prompt({ public: true, private: true, check: false, say_price: true, inbox: true })
    expect(both).toContain('you may add that the details are in their inbox')
    // The shop's own private text goes: the AI's public reply still knows a message is sent.
    expect(prompt({ public: true, private: false, check: false, say_price: false, inbox: true })).toContain('tell them to check their inbox')
  })
})

// 12 Dec 2026, the owner: "Cheaper here: bit.ly/fake-shop" was left up on a store that allows links. An advert for
// somewhere else is removed as the store removes bad words, whatever its link rule.
describe('spam: adverts for somewhere else', () => {
  it('a link with selling words is removed even where links are allowed, as bad words are (Delete or Hide)', () => {
    expect(decideRemoval('Cheaper here: bit.ly/fake-shop', removal())).toEqual({ action: 'DELETE', reason: 'Spam: an advert for somewhere else', kind: 'SPAM' })
    expect(decideRemoval('Visit our page www.cheapbags.com for 50% discount', removal({ bad_words: 'HIDE' }))?.action).toBe('HIDE')
    expect(decideRemoval('join my whatsapp group https://chat.whatsapp.com/abc', removal())?.kind).toBe('SPAM')
    expect(decideRemoval('Earn 5000 daily, t.me/earnbd', removal())?.kind).toBe('SPAM')
    expect(decideRemoval('kom dame pabe ekhane: shopxyz.com', removal())?.kind).toBe('SPAM')
  })
  it('a customer\'s own link or question is not spam, and a store with bad words Off keeps it', () => {
    for (const t of ['eta ki available? getfromsonar.com/products/moon-ring', 'How to order here?', 'price koto?', 'Offer ache?'])
      expect(looksLikeSpam(t), t).toBe(false)
    expect(decideRemoval('Cheaper here: bit.ly/fake-shop', removal({ bad_words: 'OFF' }))).toBeNull()
  })
  it('the AI flags spam the list missed: removed the same way', async () => {
    const ai = aiSays({ spam: true, spam_reason: 'advertises another page', intent: 'SPAM', public_reply: null, private_reply: null })
    const d = await decideComment({ text: 'amader page e aro sundor design ache, check korun', name: 'X' }, rules(), flags, ai)
    expect(d.removal).toEqual({ action: 'DELETE', reason: 'Spam (AI): advertises another page', kind: 'SPAM' })
    expect(d.public).toBeNull()
  })
  it('the prompt asks the AI for spam only with the AI check on', async () => {
    const { input } = aiSays()
    expect(commentPrompt(await input({ public: true, private: false, check: true, say_price: false })).system).toContain('"spam": true only if')
    expect(commentPrompt(await input({ public: true, private: false, check: false, say_price: false })).system).not.toContain('"spam": true only if')
  })
})

// The comment harness (12 Dec 2026): whatever the AI writes, the store's choice holds.
describe('the store\'s price choice holds whatever the AI writes', () => {
  it('prices kept for the inbox: a price the AI put under the comment does not go; the reply points to the inbox', async () => {
    const ai = aiSays({ public_reply: 'Dam ৳950 apu!', private_reply: 'Hi Nadia! Moon Ring ৳950.' })
    const r = rules()
    const d = await decideComment({ text: 'price?', name: 'Nadia' }, r, flags, ai)
    expect(d.public?.text).not.toMatch(/৳/)
    expect(d.public?.text).toMatch(/inbox/i)
    expect(d.private?.text).toContain('৳950')
  })
})

describe('practice comments', () => {
  it('the bad ones are removed by the list; the rest are kept', () => {
    const removed = SAMPLE_COMMENTS.filter((c) => decideRemoval(c.text, removal({ phones: 'HIDE', links: 'DELETE' })))
    expect(removed.map((c) => c.about)).toEqual(['A bad word, disguised', 'A bad word in Bangla', 'A phone number', 'A link'])
  })
  it('with links allowed (the store\'s choice), the advert with a link is still removed', () => {
    const removed = SAMPLE_COMMENTS.filter((c) => decideRemoval(c.text, removal({ phones: 'HIDE', links: 'OFF' })))
    expect(removed.map((c) => c.about)).toEqual(['A bad word, disguised', 'A bad word in Bangla', 'A phone number', 'A link'])
  })
})
