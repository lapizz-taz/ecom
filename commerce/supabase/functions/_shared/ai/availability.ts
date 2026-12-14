// Products for a customer who wants to see them: which products are of the kind asked ("ring" never lists earrings),
// which go now (all of them, or as many at a time as the shop chose) and how each is written (its price, each colour
// with its own, its main feature, "out of stock"). What the customer wants is the AI model's to understand; the fixed
// reading of words here ("ring ache?", "600 er moddhe", "আংটি আছে?") is used on the kind the model names ("silver ring"),
// and on the customer's own words only when every AI model is down.
import { PRODUCT_TYPES } from '../inbox/product-types.ts'
import { fromBanglaDigits, type Lang, taka } from './language.ts'
import type { BriefItem, CatalogHit, Memory, ProductCard, ProductDetail, ProductVariant } from './types.ts'

export type { ProductCard }

/**
 * What the customer asked for: the words to search, the kind of product when we know it, the words that name it,
 * the words that narrow it ("silver" in "silver ring ache?"), and whether it points at one product of the chat
 * ("ring ta ache?": the ring, the one we were talking about).
 */
export interface ProductQuestion {
  query: string; kind: string | null; words: string[]; extra: string[]; specific: boolean
  /** A budget: "৬০০ টাকার মধ্যে" (max 600), "1000 er upore" (min 1000), "500-800". */
  min?: number | null; max?: number | null
  /** Built on the customer's earlier preferences ("600 er moddhe?" after "silver bracelet ache?"). */
  followUp?: boolean
  /** They asked for the pictures ("bracelet er pic den", "pic of all" after a list). */
  photos?: boolean
  /** Every product of the shop ("all product pic and price", "sob product dekhan", "ki ki product ache?"). */
  all?: boolean
}

/** What the customer last asked to see, kept between messages so a follow-up keeps the preferences. */
export interface BrowseMemory {
  query: string; kind: string | null; words: string[]; extra: string[]; min?: number | null; max?: number | null
  at: string
  /** Nothing matched and the assistant asked whether to show other products of that kind. */
  offered?: boolean
  /** They asked for every product of the shop. */
  all?: boolean
  /** The products already shown of it (their ids), and how many are left to show ("more" gives the next ones). */
  shown?: string[]
  left?: number
}

/**
 * How the shop wants products shown (AI assistant → Settings → Showing products): how many at a time (0: all of them, up
 * to 20), and whether each product carries its page link, its main feature, and whether those out of stock are shown.
 */
export interface ShowProducts { show: number; link: boolean; feature: boolean; out_of_stock: boolean }
export const SHOW_STEPS = [0, 3, 5, 10]
export const DEFAULT_SHOW: ShowProducts = { show: 0, link: true, feature: true, out_of_stock: true }

/** The shop's saved choice, with the defaults for what is missing (every product, with its link and feature). */
export function showProducts(saved: unknown): ShowProducts {
  const p = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>
  const show = Number(p.show)
  return { show: SHOW_STEPS.includes(show) ? show : 0, link: p.link !== false, feature: p.feature !== false, out_of_stock: p.out_of_stock !== false }
}

/** Lower case, punctuation as spaces, Bangla kept whole (its vowel signs are marks, not letters). */
const clean = (s: string) => ` ${s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim()} `
const wordsOf = (s: string) => new Set(s.normalize('NFC').split(/\s+/).filter(Boolean))

/**
 * Asking whether there is one, or what it costs, or to see them: "ring ache?", "ring er dam koto?", and (8 Dec 2026)
 * "akta bracelet chai ami", "bracelet dekhan", "bracelet er pic den", "আংটি চাই", "show me rings".
 */
const ASKS = [
  / (ache|ase|asey|ace|acy|achy|asay|achhe|acche|achay|achen|available|availabe|avilable|pawa jabe|paowa jabe|paoa jabe|pabo|pawa jay|pawa jaay) /,
  / do (you|u) (have|sell) | have (you|u) got | (you|u) have any | any .{1,30} available /,
  / (dam|daam|price|prices|how much) | (koto|kto) (taka|tk) /,
  new RegExp(' (আছে|আছেন|পাওয়া যাবে|পাওয়া যায়|পাবো|দাম|কত টাকা) '.normalize('NFC')),
  / (chai|cai|chay|chaai|chacchi|lagbe|lagto|dekhan|dekhaben|dekhao|dekhate|dekhai|dekhabe|dekhte|pic|pics|picture|pictures|photo|photos|chobi|chhobi|image|images|want|need|looking for|show|see) /,
  new RegExp(' (চাই|লাগবে|দেখান|দেখাও|দেখাবেন|দেখতে|ছবি|পিক|ফটো) '.normalize('NFC')),
]

/**
 * Wanting to buy one of a kind, no product named yet: "bracelet nibo", "ekta silver ring kinbo", "ব্রেসলেট নিবো" (the
 * owner, 8 Dec 2026: show every bracelet). With a product's own name ("Ancient Ring nibo") it is a choice, not a question.
 */
const TAKE = new RegExp(' (nibo|nebo|nimu|neb|kinbo|kinmu|কিনবো|কিনব|নিবো|নেবো|নেব|নিব) '.normalize('NFC'))

/** Asking for pictures: "pic of all", "chobi gula den", "ছবি দিন", "photos please". */
const PHOTO_ASK = new RegExp(' (pic|pics|picture|pictures|photo|photos|chobi|chhobi|image|images|ছবি|ছবিগুলো|পিক|পিকচার|ফটো) '.normalize('NFC'))

/** Every product of the shop: "all product", "sob product", "ki ki product", "সব প্রোডাক্ট", "product list", "collection". */
const ALL_WORDS = new RegExp(' (all|sob|shob|sobgula|sobgulo|sokol|ki ki|list|full|puro|pura|সব|সকল|সবগুলো|কি কি|কী কী|লিস্ট) '.normalize('NFC'))
const PRODUCT_WORDS = new RegExp(' (product|products|prodact|prodacts|produt|prduct|item|items|jinis|jinish|mal|প্রোডাক্ট|পণ্য|আইটেম|জিনিস) '.normalize('NFC'))
const COLLECTION = new RegExp(' (collection|catalog|catalogue|কালেকশন|ক্যাটালগ) '.normalize('NFC'))
/** "Give" ("product list din"): asks for every product only together with the words above. */
const GIVE = new RegExp(' (din|den|dao|dibe|diben|dite|give|send|pathan|pathao|দিন|দেন|দাও|দিবেন|পাঠান|পাঠাও) '.normalize('NFC'))
const asksForAll = (t: string, asks: boolean) => (asks || GIVE.test(t)) && (COLLECTION.test(t) || (PRODUCT_WORDS.test(t) && ALL_WORDS.test(t)))

/** Words that say nothing about which product (greetings, "do you have", "price", "the", "your"…). */
const FILLER = wordsOf(`ki kono kichu kichhu apnader apnar apnara apni tomader vai bhai bhaiya vaiya apu apa sir madam mam please plz pls
  ekta akta ekti ta ti gula gulo guli er ar r and or the a an any some you u do does have got has is are there here available availabe
  avilable ache ase asey achhe acche achay achen stock in e te hobe hbe pawa paowa paoa jabe jay jaay pabo dekhan dekhaben dekhao show me
  collection design designs new notun kemon kmn koto kto kot dam daam price prices how much many sell selling kinbo nibo nite chai lagbe
  bhalo valo ok okay hi hello hlw assalamualaikum salam kobe eta etar oita oitar eita sei ei oi amar amake amr jonno jnno hae ji na
  can i get want buy my for with of to it this that what which all item items product products jinis mal kache kase wala wali type model
  shop store page your our we keu kew reply den din dibo diben janaben janan bolen bolben ektu akhon ekhon aj ajke dekhi dekhte pari parbo
  jante chacchi dada still now today more other another else one ones kind kinds types aro onno arekta
  yes ami amra amio need looking see send pic pics picture pictures photo photos chobi chhobi image images dekhate dekhai dekhabe
  cai chay chaai lagto kinte ata atar ota otar eitar sob sobgula sobgulo shob gulor nebo nimu neb kinmu
  আমি আমরা ছবি ছবিগুলো পিক পিকচার ফটো দেখাও দেখাবেন দেখতে সব সবগুলো এইটা ওইটা
  thik thk achha accha acha hmm hum ha haa haan jee jii oke okk dhonnobad thanks thank tnx ty bujhlam bujhchi sure alright fine good nice
  wow sundor shundor darun joss pochondo hoise hoyeche hoye gese geche tumi khub onek admin moderator online active sobai
  taka tk last final fixed kom beshi ace acy achy asay naki kina to toh tho re go ni hoy korbo korben bro vaia apuu plzz k kii currently
  under below within less than lower upto up max maximum budget moddhe moddhey modhe modde vitor vitore bhitore bhitor niche nichey nice
  kome upore opore besi above over min minimum least takar theke between range
  ঠিক আচ্ছা ধন্যবাদ সুন্দর ভালো অনেক খুব হ্যাঁ জি জ্বি হুম পছন্দ হয়েছে দারুণ টাকা টাকার মধ্যে ভিতরে ভেতরে নিচে কম কমে উপরে ওপরে বেশি থেকে বাজেট
  কি কী কোন কোনো কিছু আপনাদের আপনার ভাই ভাইয়া আপু একটা একটি টা টি গুলো এর আর আছে আছেন পাওয়া যাবে যায় পাবো পাব দেখান দাম কত নতুন
  ডিজাইন এটা ওটা এটার ওটার কবে হবে আমার জন্য চাই লাগবে নিবো কিনবো নেবো নেব নিব কিনব প্রোডাক্ট কাছে স্টক স্টকে`)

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
  const asks = ASKS.some((re) => re.test(t))
  if (t.trim().length < 3 || !(asks || TAKE.test(t) || asksForAll(t, asks))) return null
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
    const extra = [...before, ...after].filter((w) => !named.has(w) && !FILLER.has(w) && !COLOUR.has(w) && !/^[\d০-৯]+$/.test(w) && !VOCAB.some((x) => x.phrase === w))
    if (extra.length > 3) return null
    // "bracelet nibo": every bracelet; "Ancient Ring nibo" (a word of its own name) or "silver ta nibo": their choice.
    if (!asks && (extra.some((w) => !COLOUR_NAMES.has(w)) || SPECIFIC_ENDING.test(hit.ending) || /^(ta|ti|টা|টি)$/.test(after[0] ?? ''))) return null
    // "ring ta ache?" / "আংটিটা আছে?": the ring of this chat.
    const specific = SPECIFIC_ENDING.test(hit.ending) || /^(ta|ti|টা|টি)$/.test(after[0] ?? '')
    // The catalog's words are mostly English: the kind's English word, with theirs and the narrowing words.
    const english = hit.v.type.keys[0]
    const query = [...new Set([english, hit.v.phrase, ...extra])].join(' ')
    return { query, kind: hit.v.type.name, words: [hit.v.phrase], extra, specific, ...budgetIn(text), ...(PHOTO_ASK.test(t) ? { photos: true } : {}) }
  }
  // Every product of the shop ("all product pic and price", "ki ki product ache?", "collection ta dekhan").
  if (asksForAll(t, asks)) {
    return { query: '', kind: null, words: [], extra: [], specific: false, all: true, ...budgetIn(text), ...(PHOTO_ASK.test(t) ? { photos: true } : {}) }
  }
  // A kind we do not know ("tasbih ache?"): their own words, when they name something (not "X nibo": that is a choice).
  if (!asks) return null
  const words = tokens.filter((w) => !FILLER.has(w) && !/^[\d০-৯]+$/.test(w))
  if (!words.length || words.length > 3 || words.some((w) => COLOUR.has(w) || COLOUR_NAMES.has(w)) || !words.some((w) => w.length >= 3)) return null
  return { query: words.join(' '), kind: null, words, extra: [], specific: false, ...budgetIn(text), ...(PHOTO_ASK.test(t) ? { photos: true } : {}) }
}

/** Bangla digits as ASCII, "1,200" as 1200, lower case: for reading amounts. */
const amounts = (s: string) => fromBanglaDigits(s.normalize('NFC').toLowerCase()).replace(/(\d),(?=\d{3}\b)/g, '$1')
const N = '(\\d{2,6})'
const CUR = '(?:\\s*(?:tk|taka|takar|৳|টাকা|টাকার))?'
const OF = '(?:\\s*(?:ar|er|r|এর|ের|র))?'
const BUDGET = {
  range: new RegExp(`${N}${CUR}\\s*(?:-|–|to|theke|থেকে)\\s*৳?\\s*${N}`),
  maxAfter: new RegExp(`${N}${CUR}${OF}\\s*(?:moddhe|moddhey|modhe|modde|moddhy|vitore|vitor|bhitore|bhitor|niche|nichey|nice|kome|kom|মধ্যে|ভিতরে|ভেতরে|নিচে|কমে|কম)`),
  maxBefore: new RegExp(`(?:under|below|within|less than|lower than|up ?to|max(?:imum)?|budget(?: is)?|বাজেট)\\s*৳?${CUR}\\s*${N}`),
  minAfter: new RegExp(`${N}${CUR}${OF}\\s*(?:upore|opore|beshi|besi|উপরে|ওপরে|বেশি)`),
  minBefore: new RegExp(`(?:above|over|more than|min(?:imum)?|at least)\\s*৳?${CUR}\\s*${N}`),
}
const sane = (n: number) => (n >= 10 && n <= 500000 ? n : null)

/** A budget in the customer's words: "৬০০ টাকার মধ্যে", "600 er moddhe", "under 600" (max); "1000 er upore" (min); "500-800". */
export function budgetIn(text: string): { min: number | null; max: number | null } | null {
  const t = amounts(text)
  const r = BUDGET.range.exec(t)
  if (r && Number(r[1]) < Number(r[2])) return { min: sane(Number(r[1])), max: sane(Number(r[2])) }
  const max = BUDGET.maxAfter.exec(t) ?? BUDGET.maxBefore.exec(t)
  const min = BUDGET.minAfter.exec(t) ?? BUDGET.minBefore.exec(t)
  const b = { min: min ? sane(Number(min[1])) : null, max: max ? sane(Number(max[1])) : null }
  return b.min !== null || b.max !== null ? b : null
}

/** "ji", "hae", "dekhan", "yes", "জি, দেখান": yes to the offer of other products. */
const YES_SHOW = / (ji|jee|jii|hae|haa|haan|ha|hmm|ok|okay|yes|sure|dekhan|dekhao|dekhte chai|show|show me|জি|জ্বি|হ্যাঁ|হা|দেখান|দেখাও|ঠিক আছে) /
/** "aro dekhan", "more", "onno", "arekta": more of the same. */
const MORE_ASK = / (aro|more|onno|other|another|arekta|আরও|আর|অন্য) /

/**
 * A follow-up on what the customer last asked to see, keeping those preferences: a budget ("600 er moddhe?"), a
 * colour or metal ("silver gula?"), more of them ("aro dekhan"), or yes to the offer of others after no match.
 */
function followUpIn(text: string, last: BrowseMemory): ProductQuestion | null {
  const t = clean(text)
  const tokens = t.trim().split(' ')
  if (!tokens.length || tokens.some((w) => OTHER_TOPIC.has(w))) return null
  const base = { query: last.query, kind: last.kind, words: last.words, specific: false, followUp: true, ...(last.all ? { all: true } : {}) }
  if (last.offered && tokens.length <= 4 && YES_SHOW.test(t)) return { ...base, extra: [], min: null, max: null }
  // "Pic of all", "chobi gula den", "ছবি দিন": the photos of what they last asked to see, with the same preferences.
  if (PHOTO_ASK.test(t) && tokens.length <= 8 && !/ (ta|ti|টা|টি|eta|etar|ata|atar|eita|eitar|ota|otar|oita|oitar|এটা|এটার|এইটা|ওটা|ওইটা) /.test(t)) return { ...base, extra: last.extra, min: last.min ?? null, max: last.max ?? null, photos: true }
  const budget = budgetIn(text)
  // "silver ta ache?" asks about the product of the chat, not more of the kind.
  const specific = / (ta|ti|টা|টি) /.test(t)
  const colours = tokens.filter((w) => COLOUR_NAMES.has(w))
  if (!budget && (!colours.length || specific) && !(MORE_ASK.test(t) && tokens.length <= 5)) return null
  if (tokens.length > 8) return null
  return { ...base, extra: colours.length ? colours : last.extra, min: budget ? budget.min : last.min ?? null, max: budget ? budget.max : last.max ?? null }
}

/**
 * The customer's newest messages first: the first one that asks about a kind of product; else a follow-up on what
 * they last asked to see (within a day), keeping those preferences.
 */
export function productQuestion(texts: string[], last?: BrowseMemory | null, now: Date = new Date()): ProductQuestion | null {
  for (const text of [...texts].reverse()) {
    const q = questionIn(text)
    if (q) return q
  }
  if (!last || !texts.length || now.getTime() - Date.parse(last.at) > 24 * 3600_000) return null
  return followUpIn(texts[texts.length - 1], last)
}

/** What to remember of a question for the next message. */
export const browseMemory = (q: ProductQuestion, now: Date, offered = false, page?: { shown: string[]; left: number }): BrowseMemory =>
  ({ query: q.query, kind: q.kind, words: q.words, extra: q.extra, min: q.min ?? null, max: q.max ?? null, at: now.toISOString(), ...(offered ? { offered } : {}), ...(q.all ? { all: true } : {}),
    ...(page ? { shown: page.shown.slice(0, 60), left: page.left } : {}) })

/**
 * The customer wrote while products were still on their way, and those were not sent: they count as not shown, so
 * "more" brings them. Products that are not of what was last shown change nothing.
 */
export function notShown(memory: Memory, productIds: string[]): Memory {
  const b = memory.browse
  if (!b?.shown?.length || !productIds.length) return memory
  const gone = new Set(productIds)
  const shown = b.shown.filter((id) => !gone.has(id))
  const back = b.shown.length - shown.length
  if (!back) return memory
  return { ...memory, browse: { ...b, shown, left: (b.left ?? 0) + back, cut: true } }
}

/** The question a browse memory stands for (the next ones of it: "aro dekhan"). */
export const questionOf = (m: BrowseMemory): ProductQuestion =>
  ({ query: m.query, kind: m.kind, words: m.words, extra: m.extra, specific: false, min: m.min ?? null, max: m.max ?? null, ...(m.all ? { all: true } : {}) })

/** The products one answer shows, and what is left for the next. */
export interface BrowsePage {
  question: ProductQuestion
  /** These go now, in stock first. */
  shown: CatalogHit[]
  /** How many more fit and were not shown yet. */
  left: number
  /** How many fit in all, and how many of them the customer has seen once these go. */
  total: number
  seen: number
  /** The search gave as many as it can (the shop may have more of the kind). */
  capped: boolean
}

/**
 * Which products go now: every one that fits (in stock first, then, when the shop shows them, those out of stock), without
 * the ones already shown; all of them (up to MAX_CARDS), or as many at a time as the shop chose.
 */
export function browsePage(q: ProductQuestion, matches: CatalogHit[], capped: boolean, opts: ShowProducts, already: string[] = []): BrowsePage {
  const list = inStockFor(matches, q)
  const others = opts.out_of_stock && list.length ? outOfStockFor(matches, q) : []
  const every = [...list, ...others]
  const seen = new Set(already)
  const rest = every.filter((h) => !seen.has(h.product_id))
  const shown = rest.slice(0, Math.min(opts.show || MAX_CARDS, MAX_CARDS))
  return { question: q, shown, left: rest.length - shown.length, total: every.length, seen: every.length - (rest.length - shown.length), capped }
}

const LEFT: Record<Lang, (n: string) => string> = {
  EN: (n) => (n === '1' ? 'There is 1 more. Just say if you would like to see it.' : `There are ${n} more. Just say if you would like to see them.`),
  BANGLISH: (n) => `Aro ${n} ta ache. Dekhte chaile bolun.`,
  BN: (n) => `আরও ${n}টি আছে। দেখতে চাইলে বলুন।`,
}
const LATER: Record<Lang, string> = {
  EN: 'I will send their photos in a few minutes.',
  BANGLISH: 'Chobi gulo kichukkhon er moddhe pathacchi.',
  BN: 'ছবিগুলো কিছুক্ষণের মধ্যে পাঠাচ্ছি।',
}
/** Products that wait for room under the safety limit: their photos follow in a few minutes. */
export const laterText = (lang: Lang) => LATER[lang] ?? LATER.EN
/** After a part of them: how many are left ("Aro 6 ta ache. Dekhte chaile bolun."). */
export const leftText = (left: number, lang: Lang) => LEFT[lang](lang === 'BN' ? String(left).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(left))

/** A product message as the shop wants it: without its link or its feature when the shop turned them off. */
export const styled = (c: ProductCard, opts: ShowProducts): ProductCard => ({ ...c, url: opts.link ? c.url : null, feature: opts.feature ? c.feature ?? null : null })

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
  // Every product of the shop: all of them, in stock first.
  if (q.all) return hits.map((h, i) => ({ h, i })).sort((a, b) => Number(b.h.in_stock) - Number(a.h.in_stock) || a.i - b.i).map((x) => x.h)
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
  return matches.filter((h) => h.in_stock && hasExtra(h, q, words) && inBudget(h, q))
}

/** The ones out of stock now, with the same narrowing words and budget: shown after those in stock, marked. */
export function outOfStockFor(matches: CatalogHit[], q: ProductQuestion): CatalogHit[] {
  const words = q.extra.filter((w) => matches.some((h) => hasExtra(h, q, [w])))
  return matches.filter((h) => !h.in_stock && hasExtra(h, q, words) && inBudget(h, q))
}

/** A product with a size or colour within the budget. */
export const inBudget = (h: CatalogHit, q: ProductQuestion) =>
  (q.max == null || Number(h.price_min) <= q.max) && (q.min == null || Number(h.price_max) >= q.min)

/** Whether the question narrows the kind (a colour or metal some product has, or a budget). */
export const narrowed = (q: ProductQuestion, matches: CatalogHit[]) =>
  q.min != null || q.max != null || q.extra.some((w) => matches.some((h) => hasExtra(h, q, [w])))

const RANGE: Record<Lang, string> = { EN: ' to ', BANGLISH: ' theke ', BN: ' থেকে ' }

/** ৳1,250, or "৳1,250 থেকে ৳1,450" when its sizes or colours cost differently (no dashes in a reply). */
export const priceOf = (h: { price_min: number; price_max: number }, lang: Lang = 'EN') =>
  Number(h.price_min) === Number(h.price_max) ? taka(h.price_min, lang) : `${taka(h.price_min, lang)}${RANGE[lang]}${taka(h.price_max, lang)}`

const PRICE: Record<Lang, { price: string; was: (old: string, now: string) => string }> = {
  EN: { price: 'Price', was: (o, n) => `Was ${o}, now only ${n}` },
  BANGLISH: { price: 'Dam', was: (o, n) => `Ager dam ${o}, ekhon matro ${n}` },
  BN: { price: 'দাম', was: (o, n) => `আগের দাম ${o}, এখন মাত্র ${n}` },
}

/**
 * The selling price as the customer pays it: "দাম ৳৬৯০"; on sale (an old price above it), "আগের দাম ৳৮৫০, এখন মাত্র
 * ৳৬৯০". Never the cost.
 */
export function priceText(h: { price_min: number; price_max: number; compare_at?: number | null }, lang: Lang): string {
  const one = Number(h.price_min) === Number(h.price_max)
  const old = Number(h.compare_at ?? 0)
  if (one && old > Number(h.price_min)) return PRICE[lang].was(taka(old, lang), taka(h.price_min, lang))
  return `${PRICE[lang].price} ${priceOf(h, lang)}`
}

/** One product (from get_product) as a picture card: its first photo, name, selling price and page. */
export function cardOf(p: ProductDetail, lang: Lang): ProductCard | null {
  const url = p.images?.[0]
  if (!url) return null
  const prices = p.variants.map((v) => Number(v.price)).filter((n) => n > 0)
  const olds = p.variants.filter((v) => Number(v.compare_at_price) > Number(v.price)).map((v) => Number(v.compare_at_price))
  const price = prices.length ? priceText({ price_min: Math.min(...prices), price_max: Math.max(...prices), compare_at: olds.length ? Math.max(...olds) : null }, lang) : ''
  return { product_id: p.product_id, title: p.name, subtitle: price, image_url: url, url: p.link ?? null, feature: featureOf(p) || null }
}

/** The products a reply names, in the order it names them (the longest name first when one contains another). */
export function namedIn(reply: string, products: BriefItem[]): BriefItem[] {
  const text = reply.normalize('NFC').toLowerCase()
  const found = products
    .filter((p) => p.name && p.name.trim().length >= 3)
    .map((p) => ({ p, at: text.indexOf(p.name.normalize('NFC').toLowerCase().trim()) }))
    .filter((x) => x.at >= 0)
  return found.sort((a, b) => a.at - b.at || b.p.name.length - a.p.name.length).map((x) => x.p)
}

/** Every product of the kind asked goes, one by one (the owner, 8 Dec 2026: "send all bracelet pic"), up to this many. */
export const MAX_CARDS = 20

/** A product's own words, lower case, one space between words, for finding its features. */
const plain = (s: string) => ` ${s.normalize('NFC').toLowerCase().replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/[\s_/\\,;:()|•·.!?+"'*-]+/g, ' ').trim()} `

/**
 * A product's main features from its own name, description and category, as the shop writes them: the material first
 * ("Gold plated stainless steel", "18K gold plated", "925 sterling silver"), then what customers ask about ("Tarnish
 * free", "Waterproof", "Adjustable"…), at most three. '' when its text says none (nothing is made up).
 */
export function featureOf(p: { name?: string | null; description?: string | null; category?: string | null } | null | undefined): string {
  if (!p) return ''
  const t = plain(`${p.name ?? ''} ${p.description ?? ''} ${p.category ?? ''}`)
  const has = (re: RegExp) => re.test(t)
  const karat = / (1[0-9]|2[0-4]) ?(k|kt|karat|carat|ক্যারেট) /.exec(t)?.[1]
  const plating = has(/ rose gold (plated|plating|plate|coated|coating) /) ? 'rose gold plated'
    : has(/ (gold|golden) (plated|plating|plate|coated|coating|filled|tone) | gold vermeil | গোল্ড প্লেটেড | গোল্ড প্লেট | সোনালি প্রলেপ /) ? `${karat ? `${karat}K ` : ''}gold plated`
    : has(/ silver (plated|plating|plate|coated|coating) | সিলভার প্লেটেড /) ? 'silver plated' : ''
  const base = has(/ stainless steel | stainless | ss 316l? | 316l | স্টেইনলেস স্টিল | স্টেইনলেস /) ? 'stainless steel'
    : has(/ titanium( steel)? | টাইটানিয়াম /) ? 'titanium steel'
    : has(/ 925 sterling silver | sterling silver 925 /) ? '925 sterling silver'
    : has(/ 925 silver | silver 925 | s925 /) ? '925 silver'
    : has(/ sterling silver /) ? 'sterling silver'
    : has(/ রুপা | রূপা /) ? 'silver'
    : has(/ brass | পিতল /) ? 'brass' : has(/ copper | তামা /) ? 'copper' : has(/ zinc alloy | alloy /) ? 'alloy' : ''
  const material = [plating, base].filter(Boolean).join(' ')
  const extras = [
    has(/ (tarnish|tarnishing) (free|resistant|proof) | anti tarnish | non tarnish | no tarnish | does not tarnish | won t tarnish | never fade | color won t fade | no fading | rong jabe na | কালো হবে না | রং যাবে না | টার্নিশ ফ্রি /) ? 'Tarnish free' : '',
    has(/ water ?(proof|resistant) | পানিতে নষ্ট হবে না | ওয়াটারপ্রুফ /) ? 'Waterproof' : '',
    has(/ hypoallergenic | nickel free | lead free | skin friendly | এলার্জি হবে না /) ? 'Skin friendly' : '',
    has(/ adjustable | free size | এডজাস্টেবল | অ্যাডজাস্টেবল /) ? 'Adjustable' : '',
    has(/ (cubic )?zirconia | zircon | cz stones? | american diamond | ad stones? | জারকন /) ? 'Zirconia stones' : '',
  ].filter(Boolean)
  const all = [material ? material[0].toUpperCase() + material.slice(1) : '', ...extras].filter(Boolean).slice(0, 3)
  return all.join(' · ')
}

const MORE: Record<Lang, string> = {
  EN: 'There are more. Tell me your budget or colour and I will pick some for you.',
  BANGLISH: 'Aro ache. Budget ba color bolle beche dite pari.',
  BN: 'আরও আছে। বাজেট বা রং বললে বেছে দিতে পারি।',
}
/** After the list, when there are more than it shows. */
export const moreText = (lang: Lang) => MORE[lang]

const WAS: Record<Lang, string> = { EN: 'was', BANGLISH: 'ager dam', BN: 'আগের দাম' }
/** A product's price in the list: "৳409", "৳1,250 theke ৳1,450", on sale "৳690 (ager dam ৳850)". */
export function listPrice(h: { price_min: number; price_max: number; compare_at?: number | null }, lang: Lang): string {
  const old = Number(h.compare_at ?? 0)
  if (Number(h.price_min) === Number(h.price_max) && old > Number(h.price_min)) return `${taka(h.price_min, lang)} (${WAS[lang]} ${taka(old, lang)})`
  return priceOf(h, lang)
}

const CLOSING: Record<Lang, { many: string; one: string }> = {
  EN: { many: 'Which one would you like to order?', one: 'Would you like to order this one?' },
  BANGLISH: { many: 'Kon ta order korte chan?', one: 'Eta order korte chan?' },
  BN: { many: 'কোনটা অর্ডার করতে চান?', one: 'এটা অর্ডার করতে চান?' },
}
/** After the photos: which one they want. */
export const closingText = (lang: Lang, count: number) => (count === 1 ? CLOSING[lang].one : CLOSING[lang].many)

/**
 * After the photos of a kind: "Kon bracelet ta order korte chan?", "কোন ব্রেসলেটটা অর্ডার করতে চান?", "Which bracelet would
 * you like to order?" (the owner's video, 8 Dec 2026); every product: "Kon product ta …"; one shown: "Eta order korte chan?".
 */
export function closingFor(q: ProductQuestion, lang: Lang, count: number): string {
  if (count === 1) return CLOSING[lang].one
  const type = q.kind ? PRODUCT_TYPES.find((t) => t.name === q.kind) : undefined
  const one = q.all ? null : type ? (lang === 'BN' ? type.words.find((w) => /[\u0980-\u09FF]/.test(w)) ?? null : type.keys[0]) : q.words.join(' ') || null
  if (lang === 'BN') return `কোন ${one ?? 'প্রোডাক্ট'}টা অর্ডার করতে চান?`
  if (lang === 'BANGLISH') return `Kon ${one ?? 'product'} ta order korte chan?`
  return `Which ${one ?? 'product'} would you like to order?`
}

const OUT_OF_STOCK: Record<Lang, { out: string; pre: string }> = {
  EN: { out: 'Currently out of stock', pre: 'Out of stock now, can be preordered' },
  BANGLISH: { out: 'Ekhon stock e nei', pre: 'Ekhon stock e nei, preorder kora jabe' },
  BN: { out: 'এখন স্টকে নেই', pre: 'এখন স্টকে নেই, প্রিঅর্ডার করা যাবে' },
}

/** A variant's colour or metal: its colour, or its first option when that option is one ("Metal": "Silver / 7" → "Silver"). */
function colourOf(v: ProductVariant, firstOption: string): string {
  if ((v.color ?? '').trim()) return v.color!.trim()
  if (!/(colou?r|metal|material|plating|finish|tone|shade|রং|রঙ|কালার)/i.test(firstOption)) return ''
  const first = (v.title ?? '').split(' / ')[0].trim()
  return /^default( title)?$/i.test(first) ? '' : first
}

/** The colour or metal of one variant of a product ('' when its variants differ by something else, like the size). */
export function variantColour(d: ProductDetail, v: ProductVariant): string {
  return colourOf(v, Array.isArray(d.option_names) ? String(d.option_names[0] ?? '') : '')
}

/** How many colours or metals a product comes in. */
export function colourCount(d: ProductDetail): number {
  return new Set(d.variants.map((v) => variantColour(d, v)).filter(Boolean)).size
}

/**
 * One colour or size of a product as a picture card: that variant's own photo (or the product's, when its variants look
 * the same), the product's name with the variant, and the variant's own price.
 */
export function variantCard(p: ProductDetail, v: ProductVariant, image: string | null | undefined, lang: Lang): ProductCard | null {
  const url = image ?? p.images?.[0]
  if (!url) return null
  const old = Number(v.compare_at_price) > Number(v.price) ? Number(v.compare_at_price) : null
  const named = p.variants.length > 1 && !/^default( title)?$/i.test(v.title ?? '')
  const price = v.in_stock ? priceText({ price_min: Number(v.price), price_max: Number(v.price), compare_at: old }, lang) : OUT_OF_STOCK[lang][p.pre_order ? 'pre' : 'out']
  return { product_id: p.product_id, title: named ? `${p.name} (${v.title})` : p.name, subtitle: price, image_url: url, url: p.link ?? null, feature: featureOf(p) || null }
}

/** Each colour or metal with its price, when a product comes in two or more ("• Silver: ৳1,250\n• Gold: ৳1,450"). */
export function colourPrices(d: ProductDetail | null | undefined, lang: Lang): string | null {
  const first = Array.isArray(d?.option_names) ? String(d!.option_names[0] ?? '') : ''
  const vs = (d?.variants ?? []).filter((v) => Number(v.price) > 0).map((v) => Object.assign({}, v, { colour: colourOf(v, first) })).filter((v) => v.colour)
  const colours = [...new Set(vs.map((v) => v.colour))]
  if (colours.length < 2) return null
  return colours.map((c) => {
    const of = vs.filter((v) => v.colour === c)
    const prices = of.map((v) => Number(v.price))
    const olds = of.filter((v) => Number(v.compare_at_price) > Number(v.price)).map((v) => Number(v.compare_at_price))
    const price = listPrice({ price_min: Math.min(...prices), price_max: Math.max(...prices), compare_at: olds.length ? Math.max(...olds) : null }, lang)
    return `• ${c}: ${price}${of.some((v) => v.in_stock) ? '' : ` (${OUT_OF_STOCK[lang].out.toLowerCase()})`}`
  }).join('\n')
}

/**
 * One product of a browse answer, as the owner's video shows it (8 Dec 2026): its photo, then its name, its price (each
 * colour with its price, or "Ekhon stock e nei"), its main feature ("Gold plated stainless steel · Tarnish free") and its
 * page on the shop's website when there is one.
 */
export function browseCard(h: CatalogHit, d: ProductDetail | null | undefined, lang: Lang): ProductCard {
  const price = h.in_stock ? colourPrices(d, lang) ?? priceText(h, lang) : OUT_OF_STOCK[lang][d?.pre_order ? 'pre' : 'out']
  return { product_id: h.product_id, title: h.name, subtitle: price, image_url: h.image_url ?? d?.images?.[0] ?? null, url: h.link ?? d?.link ?? null,
    feature: featureOf(d ?? { name: h.name, category: h.category }) || null }
}

/**
 * The model's own words besides its opening and the products: its answer to another question in the same messages
 * ("ring ache?" and "delivery charge koto?"), kept after the list. Not a last line asking which one: the shop's own
 * question comes after the photos.
 */
export function otherWords(reply: string, products: CatalogHit[], lead: string): string {
  const lines = withoutListedProducts(reply, products).split('\n').map((l) => l.trim()).filter(Boolean)
  const rest = lines.length && lead && lines[0].startsWith(lead) ? [lines[0].slice(lead.length).trim(), ...lines.slice(1)] : lines
  const kept = rest.filter(Boolean)
  while (kept.length && /[?？]\s*$/.test(kept[kept.length - 1]) && kept[kept.length - 1].length <= 120) kept.pop()
  return kept.join('\n')
}

/** The kind in the customer's language: "ব্রেসলেট", "bracelet". */
function kindWord(q: ProductQuestion, lang: Lang): string {
  if (q.all) return lang === 'BN' ? 'প্রোডাক্ট' : lang === 'EN' ? 'products' : 'product'
  const type = q.kind ? PRODUCT_TYPES.find((t) => t.name === q.kind) : undefined
  if (!type) return q.words.join(' ')
  if (lang === 'BN') return type.words.find((w) => /[\u0980-\u09FF]/.test(w)) ?? type.words[0]
  if (lang === 'BANGLISH') return type.words.find((w) => /^[a-z ]+$/.test(w) && !type.keys.slice(0, 2).includes(w)) ?? type.keys[0]
  return type.keys[1] && type.keys[1].endsWith('s') ? type.keys[1] : `${type.keys[0]}s`
}

/**
 * None of that kind with those preferences: say so and ask whether to show others. "দুঃখিত, ৳৬০০ এর মধ্যে silver
 * ব্রেসলেট এখন নেই। অন্য ব্রেসলেট দেখতে চান?"
 */
export function noMatchText(q: ProductQuestion, lang: Lang): string {
  const kind = kindWord(q, lang)
  const what = [...q.extra, kind].join(' ')
  const t = (n: number) => taka(n, lang)
  if (lang === 'BN') {
    const budget = q.max != null && q.min != null ? `${t(q.min)} থেকে ${t(q.max)} এর মধ্যে ` : q.max != null ? `${t(q.max)} এর মধ্যে ` : q.min != null ? `${t(q.min)} এর উপরে ` : ''
    return `দুঃখিত, ${budget}${what} এখন নেই। অন্য ${kind} দেখতে চান?`
  }
  if (lang === 'BANGLISH') {
    const budget = q.max != null && q.min != null ? `${t(q.min)} theke ${t(q.max)} er moddhe ` : q.max != null ? `${t(q.max)} er moddhe ` : q.min != null ? `${t(q.min)} er upore ` : ''
    return `Dukkhito, ${budget}${what} ekhon nei. Onno ${kind} dekhte chan?`
  }
  const budget = q.max != null && q.min != null ? ` between ${t(q.min)} and ${t(q.max)}` : q.max != null ? ` under ${t(q.max)}` : q.min != null ? ` above ${t(q.min)}` : ''
  return `Sorry, we do not have ${what}${budget} right now. Would you like to see other ${kind}?`
}

/** The reply without lines that list these products (they go as cards): bullets, numbered lines, or a line naming one. */
export function withoutListedProducts(reply: string, products: CatalogHit[]): string {
  const names = products.map((h) => h.name.normalize('NFC').toLowerCase())
  return reply.split('\n').filter((line) => {
    const l = line.normalize('NFC').toLowerCase()
    if (names.some((n) => n && l.includes(n))) return false
    return !(/^\s*([•*\-–]|\d+[.)])\s+/.test(line) && /৳|\d{2,}/.test(fromBanglaDigits(line)))
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
