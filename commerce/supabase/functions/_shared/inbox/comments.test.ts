import { describe, expect, it, vi } from 'vitest'
import {
  type CommentAiInput, type CommentAiOutput, commentLanguage, commentPrompt, type CommentRules, decideComment, decideRemoval, fillTemplate, firstName,
  hasLink, hasPhone, readCommentAi, type RemovalSettings, SAMPLE_COMMENTS,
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
    expect(decideRemoval('cheaper at bit.ly/xyz', removal({ links: 'DELETE' }))).toMatchObject({ action: 'DELETE', reason: 'Link' })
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
    expect(ai.input).toHaveBeenCalledWith({ public: true, private: true, check: true, say_price: false })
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
    expect(ai.input).toHaveBeenCalledWith({ public: false, private: false, check: true, say_price: false })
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
    expect(ok).toEqual({ abusive: false, abuse_reason: null, intent: 'PRICE', public_reply: 'Inbox check korun apu', private_reply: 'Hi! ৳950', language: 'BANGLISH' })
    expect(readCommentAi('{"public_reply": "Price ৳950 apu"}', want, 'EN').public_reply).toBeNull()
    expect(readCommentAi('{"public_reply": "Price ৳950 apu"}', { ...want, say_price: true }, 'EN').public_reply).toBe('Price ৳950 apu')
    expect(readCommentAi('{"public_reply": "Call 01712345678"}', { ...want, say_price: true }, 'EN').public_reply).toBeNull()
    expect(readCommentAi('{"abusive": true, "abuse_reason": "slur"}', { ...want, check: false }, 'EN').abusive).toBe(false)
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

describe('practice comments', () => {
  it('the bad ones are removed by the list; the rest are kept', () => {
    const removed = SAMPLE_COMMENTS.filter((c) => decideRemoval(c.text, removal({ phones: 'HIDE', links: 'DELETE' })))
    expect(removed.map((c) => c.about)).toEqual(['A bad word, disguised', 'A bad word in Bangla', 'A phone number', 'A link'])
  })
})
