// "Ring ache?", "আংটি আছে?", "do you have rings?", "ring er dam koto?": a customer asking whether the shop has a kind of
// product, or what that kind costs. The engine looks the products up before the model answers (they go in the prompt),
// and when the reply leaves them out it adds each one's name and price, so in every shop the customer hears "yes, we
// have" with the products and their prices.
import { PRODUCT_TYPES } from '../inbox/product-types.ts'
import { type Lang, taka, toBanglaDigits } from './language.ts'
import type { CatalogHit } from './types.ts'

/**
 * What the customer asked for: the words to search, the kind of product when we know it, the words that name it,
 * the words that narrow it ("silver" in "silver ring ache?"), and whether it points at one product of the chat
 * ("ring ta ache?": the ring, the one we were talking about).
 */
export interface ProductQuestion { query: string; kind: string | null; words: string[]; extra: string[]; specific: boolean }

/** Lower case, punctuation as spaces, Bangla kept whole (its vowel signs are marks, not letters). */
const clean = (s: string) => ` ${s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim()} `
const wordsOf = (s: string) => new Set(s.normalize('NFC').split(/\s+/).filter(Boolean))

/** Asking whether there is one, or what it costs. */
const ASKS = [
  / (ache|ase|asey|ace|acy|achy|asay|achhe|acche|achay|achen|available|availabe|avilable|pawa jabe|paowa jabe|paoa jabe|pabo|pawa jay|pawa jaay) /,
  / do (you|u) (have|sell) | have (you|u) got | (you|u) have any | any .{1,30} available /,
  / (dam|daam|price|prices|how much) | (koto|kto) (taka|tk) /,
  new RegExp(' (আছে|আছেন|পাওয়া যাবে|পাওয়া যায়|পাবো|দাম|কত টাকা) '.normalize('NFC')),
]

/** Words that say nothing about which product (greetings, "do you have", "price", "the", "your"…). */
const FILLER = wordsOf(`ki kono kichu kichhu apnader apnar apnara apni tomader vai bhai bhaiya vaiya apu apa sir madam mam please plz pls
  ekta akta ekti ta ti gula gulo guli er ar r and or the a an any some you u do does have got has is are there here available availabe
  avilable ache ase asey achhe acche achay achen stock in e te hobe hbe pawa paowa paoa jabe jay jaay pabo dekhan dekhaben dekhao show me
  collection design designs new notun kemon kmn koto kto kot dam daam price prices how much many sell selling kinbo nibo nite chai lagbe
  bhalo valo ok okay hi hello hlw assalamualaikum salam kobe eta etar oita oitar eita sei ei oi amar amake amr jonno jnno hae ji na
  can i get want buy my for with of to it this that what which all item items product products jinis mal kache kase wala wali type model
  shop store page your our we keu kew reply den din dibo diben janaben janan bolen bolben ektu akhon ekhon aj ajke dekhi dekhte pari parbo
  jante chacchi dada still now today more other another else one ones kind kinds types aro onno arekta
  thik thk achha accha acha hmm hum ha haa haan jee jii oke okk dhonnobad thanks thank tnx ty bujhlam bujhchi sure alright fine good nice
  wow sundor shundor darun joss pochondo hoise hoyeche hoye gese geche tumi khub onek admin moderator online active sobai
  taka tk last final fixed kom beshi ace acy achy asay naki kina to toh tho re go ni hoy korbo korben bro vaia apuu plzz k kii currently
  ঠিক আচ্ছা ধন্যবাদ সুন্দর ভালো অনেক খুব হ্যাঁ জি জ্বি হুম পছন্দ হয়েছে দারুণ টাকা
  কি কী কোন কোনো কিছু আপনাদের আপনার ভাই ভাইয়া আপু একটা একটি টা টি গুলো এর আর আছে আছেন পাওয়া যাবে যায় পাবো পাব দেখান দাম কত নতুন
  ডিজাইন এটা ওটা এটার ওটার কবে হবে আমার জন্য চাই লাগবে নিবো কিনবো প্রোডাক্ট কাছে স্টক স্টকে`)

/** "Colour": says nothing about which product ("red color er saree ache?"). */
const COLOUR = wordsOf('color colour colors colours kalar কালার রং রঙ')
/** Colours and metals narrow a kind ("red saree ache?", "silver ring ache?"); alone they ask about the product of the chat. */
const COLOUR_NAMES = wordsOf(`black white red blue green yellow pink purple orange brown grey gray maroon navy golden gold silver rose cream
  offwhite kalo sada lal nil sobuj holud golapi beguni kalo খয়েরি কালো সাদা লাল নীল সবুজ হলুদ গোলাপি বেগুনি মেরুন গোল্ডেন সিলভার`)

/** Words that make it a question about something else ("cash on delivery ache?", "size 7 ache?", "ring er sathe box ase?"). */
const OTHER_TOPIC = wordsOf(`delivery charge cod cash bkash bikash nagad rocket payment pay advance return exchange refund offer discount
  coupon code free shipping courier parcel order orders track tracking size sizes warranty guarantee showroom outlet branch office
  website link number whatsapp imo emi installment card pickup address location time open close khola bondho kothay sathe shathe songe
  box packaging gift manush person human agent
  ডেলিভারি চার্জ ক্যাশ বিকাশ নগদ পেমেন্ট অ্যাডভান্স রিটার্ন এক্সচেঞ্জ অফার ডিসকাউন্ট কুপন অর্ডার সাইজ ঠিকানা দোকান শোরুম কোথায় সাথে`)

/** Words too general to name a kind on their own. */
const TOO_GENERAL = new Set(['set', 'cha', 'kitchen'])

/** Kind words that are also girls' names: "Payel apu ache?" asks for a person, not anklets. */
const NAMES = wordsOf('payel nupur mala পায়েল নূপুর মালা')
const HONORIFIC = wordsOf('apu apa bhai vai bhaiya vaiya di didi dada sir madam mam bhabi ভাই আপু আপা দিদি দাদা স্যার ম্যাডাম ভাবি')

/** Endings written onto a Bangla or Banglish word: আংটির (the ring's), আংটিটা (the ring), angtir, ringgula. */
const BN_ENDINGS = '(?:র|ের|এর|টা|টি|টার|টির|গুলো|গুলি|গুলোর|দের)?'
const LATIN_ENDINGS = '(?:r|er|ta|ti|tar|tir|gula|gulo|guli|s)?'
const SPECIFIC_ENDING = /^(টা|টি|টার|টির|ta|ti|tar|tir)$/
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every word or phrase customers use for a kind, with a pattern that finds it in a cleaned message. */
const VOCAB = PRODUCT_TYPES.flatMap((t) => [...new Set([...t.keys, ...t.words].map((w) => clean(w).trim()).filter((w) => w && !TOO_GENERAL.has(w)))]
  .map((phrase) => {
    const latin = /^[a-z0-9 -]+$/.test(phrase)
    // Endings only on words long enough not to make another word (tea + r ≠ "tear").
    const ending = latin ? (phrase.length >= 4 ? LATIN_ENDINGS : '') : BN_ENDINGS
    return { phrase, type: t, re: new RegExp(` ${escape(phrase)}(${ending}) `, 'g') }
  }))

/** The kind a product's own text names, the longest key first ("ear ring" is an earring, not a ring). */
function kindOf(text: string | null | undefined): string | null {
  const t = clean(text ?? '')
  let best: { name: string; len: number } | null = null
  for (const type of PRODUCT_TYPES) {
    for (const k of type.keys) {
      const key = clean(k).trim()
      if (t.includes(` ${key} `) && (!best || key.length > best.len)) best = { name: type.name, len: key.length }
    }
  }
  return best?.name ?? null
}

/** One message: a question about a kind of product, or null. */
function questionIn(text: string): ProductQuestion | null {
  const t = clean(text)
  if (t.trim().length < 3 || !ASKS.some((re) => re.test(t))) return null
  const tokens = t.trim().split(' ')
  if (tokens.some((w) => OTHER_TOPIC.has(w))) return null
  // The kind word written last is the thing asked for ("light weight ring" is a ring); of two that end together, the
  // longer ("smart watch", not "watch").
  let hit: { v: (typeof VOCAB)[number]; end: number; ending: string; start: number } | null = null
  for (const v of VOCAB) {
    v.re.lastIndex = 0
    for (let m = v.re.exec(t); m; m = v.re.exec(t)) {
      const end = m.index + m[0].length
      if (!hit || end > hit.end || (end === hit.end && v.phrase.length > hit.v.phrase.length)) hit = { v, end, ending: m[1] ?? '', start: m.index }
      v.re.lastIndex = m.index + 1
    }
  }
  if (hit) {
    const named = new Set(hit.v.phrase.split(' '))
    const before = t.slice(0, hit.start).trim().split(' ').filter(Boolean)
    const after = t.slice(hit.end).trim().split(' ').filter(Boolean)
    if (NAMES.has(hit.v.phrase) && !hit.ending && HONORIFIC.has(after[0] ?? '')) return null
    const extra = [...before, ...after].filter((w) => !named.has(w) && !FILLER.has(w) && !COLOUR.has(w) && !/^\d+$/.test(w) && !VOCAB.some((x) => x.phrase === w))
    if (extra.length > 3) return null
    // "ring ta ache?" / "আংটিটা আছে?": the ring of this chat.
    const specific = SPECIFIC_ENDING.test(hit.ending) || /^(ta|ti|টা|টি)$/.test(after[0] ?? '')
    // The catalog's words are mostly English: the kind's English word, with theirs and the narrowing words.
    const english = hit.v.type.keys[0]
    const query = [...new Set([english, hit.v.phrase, ...extra])].join(' ')
    return { query, kind: hit.v.type.name, words: [hit.v.phrase], extra, specific }
  }
  // A kind we do not know ("tasbih ache?"): their own words, when they name something.
  const words = tokens.filter((w) => !FILLER.has(w) && !/^\d+$/.test(w))
  if (!words.length || words.length > 3 || words.some((w) => COLOUR.has(w) || COLOUR_NAMES.has(w)) || !words.some((w) => w.length >= 3)) return null
  return { query: words.join(' '), kind: null, words, extra: [], specific: false }
}

/** The customer's newest messages first: the first one that asks about a kind of product. */
export function productQuestion(texts: string[]): ProductQuestion | null {
  for (const text of [...texts].reverse()) {
    const q = questionIn(text)
    if (q) return q
  }
  return null
}

/** Whether a product's name (or else its category) names one of these words as a whole word. */
function names(h: CatalogHit, terms: string[]): boolean {
  return [h.name, h.category ?? ''].some((s) => {
    const hay = clean(s)
    return terms.some((t) => [t, `${t}s`, `${t}es`].some((f) => hay.includes(` ${f} `)))
  })
}

/**
 * The hits that really are what was asked: a product of a group in the shop's own AI Product Map that their words
 * named, or one whose name or category names the kind as a whole word and is not another kind ("ring" never lists
 * earrings). Those with every narrowing word first, then in stock first.
 */
export function matchingHits(hits: CatalogHit[], q: ProductQuestion, map: Array<{ name: string; words?: string[] | null }> = []): CatalogHit[] {
  const type = q.kind ? PRODUCT_TYPES.find((t) => t.name === q.kind) : undefined
  const terms = [...new Set([...(type ? [...type.keys, ...type.words] : []), ...q.words].map((w) => clean(w).trim()).filter((w) => w.length >= 2))]
  // The shop's own groups for it: named by the kind's words (not by "silver" in "silver ring", which may be a group too).
  const groups = new Set(map.filter((g) => [g.name, ...(g.words ?? [])].some((w) => {
    const hay = clean(w ?? '')
    return terms.some((t) => hay.includes(` ${t} `) || hay.includes(` ${t}s `))
  })).map((g) => g.name.trim().toLowerCase()))
  const keep = hits.filter((h) => {
    if (h.group && groups.has(h.group.trim().toLowerCase())) return true
    if (!names(h, terms)) return false
    const own = kindOf(h.name) ?? kindOf(h.category)
    return !type || !own || own === type.name
  })
  const full = (h: CatalogHit) => hasExtra(h, q)
  return keep
    .map((h, i) => ({ h, i }))
    .sort((a, b) => Number(full(b.h)) - Number(full(a.h)) || Number(b.h.in_stock) - Number(a.h.in_stock) || a.i - b.i)
    .map((x) => x.h)
}

/** Whether a product has every narrowing word ("silver" for "silver ring ache?"). */
export function hasExtra(h: CatalogHit, q: ProductQuestion, words: string[] = q.extra): boolean {
  const hay = clean(`${h.name} ${h.category ?? ''}`)
  return words.every((w) => hay.includes(w))
}

/**
 * The products to name in the answer: in stock, with every narrowing word that some product of that kind has
 * ("silver" narrows when a ring is called silver; "naki" in "ring ache naki?" narrows nothing).
 */
export function inStockFor(matches: CatalogHit[], q: ProductQuestion): CatalogHit[] {
  const words = q.extra.filter((w) => matches.some((h) => hasExtra(h, q, [w])))
  return matches.filter((h) => h.in_stock && hasExtra(h, q, words))
}

/** ৳1,250, or ৳1,250–৳1,450 when its sizes or colours cost differently. */
export const priceOf = (h: { price_min: number; price_max: number }, lang: Lang = 'EN') =>
  Number(h.price_min) === Number(h.price_max) ? taka(h.price_min, lang) : `${taka(h.price_min, lang)}–${taka(h.price_max, lang)}`

const MORE: Record<Lang, (n: number | null) => string> = {
  EN: (n) => (n ? `and ${n} more` : 'and more'),
  BANGLISH: (n) => (n ? `aro ${n} ta ache` : 'aro ache'),
  BN: (n) => (n ? `আরও ${toBanglaDigits(String(n))}টি আছে` : 'আরও আছে'),
}

/**
 * The products, one per line with the name and price (at most five), and how many more there are; `capped` when
 * the search stopped at its limit, so the true number is not known.
 */
export function productLines(products: CatalogHit[], lang: Lang = 'EN', opts: { max?: number; capped?: boolean } = {}): string {
  const max = opts.max ?? 5
  const lines = products.slice(0, max).map((h) => `• ${h.name}: ${priceOf(h, lang)}`)
  const more = products.length - max
  if (more > 0) lines.push(MORE[lang](opts.capped ? null : more))
  return lines.join('\n')
}

const LEAD: Record<Lang, [string, string]> = {
  EN: ['Yes, we have these:', 'Which one would you like?'],
  BANGLISH: ['Ji, ache:', 'Kon ta nite chan?'],
  BN: ['জি, আছে:', 'কোনটি নিতে চান?'],
}

/** The whole answer, when the model wrote none: yes, the products with their prices, and which one. */
export function availableText(products: CatalogHit[], lang: Lang, capped = false): string {
  return `${LEAD[lang][0]}\n${productLines(products, lang, { capped })}\n${LEAD[lang][1]}`
}

/** Whether a reply already names one of them, gives one of their prices, or says any price at all. */
export function mentionsProducts(reply: string, products: CatalogHit[]): boolean {
  const text = reply.normalize('NFC').toLowerCase()
  const digits = text.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/(\d),(?=\d)/g, '$1')
  if (/৳\s*\d|\d\s*(tk|taka|টাকা)\b|টাকা/.test(digits)) return true
  return products.some((h) => text.includes(h.name.normalize('NFC').toLowerCase())
    || [h.price_min, h.price_max].some((p) => Number(p) >= 10 && new RegExp(`(^|[^0-9])${Math.round(Number(p))}([^0-9]|$)`).test(digits)))
}

/** A reply that says the shop does not have it (then nothing is added: two answers would contradict each other). */
export const saysNone = (reply: string) =>
  /\b(nai|nei|nay|not available|unavailable|out of stock|stock out|sold out|don'?t have|do not have|no longer)\b|নেই|নাই|পাওয়া যাচ্ছে না|স্টক আউট|শেষ হয়ে/i
    .test(reply.normalize('NFC'))
