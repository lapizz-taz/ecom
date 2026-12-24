// Bad words in comments (Comment replies → Automatic comment removal): obscene words, sexual slurs and abuse in English,
// Bangla, Banglish and the Hindi/Urdu slurs common in Bangladeshi comments, written any of the ways people write them to
// get past a filter: CAPITALS, f u c k, f.u.c.k, fuuuuck, f**k, sh1t, a$$, 𝐟𝐮𝐜𝐤 or ｆｕｃｋ, hidden zero-width characters,
// Bangla with its endings (খানকির, বালের) and its usual misspellings (মাগী/মাগি, স/শ/ষ).
//
// Built for a shop's comments, where a false hit deletes a customer's question: words that are innocent in Bangla or
// Banglish are matched as whole words only (বাল, not বালা the bangle; chut, not chuti the holiday; চোদ, not চোদ্দ the
// number fourteen), and mild insults ("pagol", "stupid") are left to the AI check, which reads the whole comment.

export type BadWordLang = 'en' | 'bn' | 'banglish' | 'hindi'

export interface BadWordMatch {
  /** The list word that matched, for the log. Show `label` to people, never this. */
  word: string
  /** The word with its middle hidden ("f**k", "খা…"), safe to show in the inbox and the activity log. */
  label: string
  lang: BadWordLang
}

/** How an entry matches: a whole word (with the endings the language adds), anywhere inside a word, or words in order. */
type Mode = 'word' | 'inside' | 'phrase'
interface Entry { w: string; mode: Mode; lang: BadWordLang; endings?: readonly string[] }

// ---------------------------------------------------------------- folding
const ZERO_WIDTH = /[­​-‏⁠-⁤﻿]/g
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '|': 'i', '€': 'e' }

/** Lower case, the same letter however it is styled (𝐟, ｆ), no accents on Latin letters, no hidden characters. */
export function foldLatin(text: string): string {
  return text.normalize('NFKD').replace(ZERO_WIDTH, '').replace(/([A-Za-z])[̀-ͯ]+/g, '$1').normalize('NFKC').toLowerCase()
}

/**
 * Bangla as one spelling: the long and short ি/ী and ু/ূ, স/ষ/শ, ণ/ন and য/জ written the same, no ঁ, no hidden
 * joiners (NFC keeps য় ড় ঢ় as letter + nukta, which stays apart from য/ড/ঢ).
 */
export function foldBangla(text: string): string {
  return text.normalize('NFC').replace(ZERO_WIDTH, '').replace(/ঁ/g, '')
    .replace(/ী/g, 'ি').replace(/ূ/g, 'ু').replace(/ঈ/g, 'ই').replace(/ঊ/g, 'উ')
    .replace(/[ষস]/g, 'শ').replace(/ণ/g, 'ন').replace(/য(?!়)/g, 'জ')
}

// ---------------------------------------------------------------- endings words take
const EN_ENDINGS = ['', 's', 'es', 'y', 'ing', 'in', 'ed', 'er', 'ers'] as const
const BL_ENDINGS = ['', 's', 'r', 'er', 'ra', 'der', 'ke', 're', 'ta', 'ti', 'tar', 'gula', 'gulo', 'i', 'o', 'e', 'dr'] as const
// Bangla endings, written as they are after folding (see foldBangla): -র, -ের, -এর, -রা, -দের, -কে, -রে, -টা, -টি, -গুলো …
const BN_ENDINGS = ['', 'র', 'ের', 'এর', 'রা', 'েরা', 'দের', 'দেরকে', 'কে', 'রে', 'টা', 'টি', 'টার', 'টারে', 'গুলা', 'গুলো', 'গুলি', 'ই', 'ও', 'ে'] as const

const en = (w: string, mode: Mode = 'word', endings: readonly string[] = EN_ENDINGS): Entry => ({ w, mode, lang: 'en', endings })
const bl = (w: string, mode: Mode = 'word', endings: readonly string[] = BL_ENDINGS): Entry => ({ w, mode, lang: 'banglish', endings })
const hi = (w: string, mode: Mode = 'word', endings: readonly string[] = BL_ENDINGS): Entry => ({ w, mode, lang: 'hindi', endings })
const bn = (w: string, mode: Mode = 'word', endings: readonly string[] = BN_ENDINGS): Entry => ({ w, mode, lang: 'bn', endings })

// ---------------------------------------------------------------- the list
// Only words that are abuse in any shop comment. Context-dependent insults are for the AI check.
const RAW_ENTRIES: Entry[] = [
  // English
  en('fuck', 'inside'), en('fuk', 'inside'), en('phuck', 'inside'), en('fck'), en('fuq'), en('fukk', 'inside'),
  en('shit', 'inside'), en('bitch', 'inside'), en('biatch'), en('bastard'), en('asshole', 'inside'), en('arsehole', 'inside'),
  en('dick'), en('dickhead', 'inside'), en('cocksucker', 'inside'), en('pussy'), en('cunt', 'inside'), en('slut'), en('whore', 'inside'),
  en('wanker'), en('twat'), en('retard'), en('nigger', 'inside'), en('nigga', 'inside'), en('faggot', 'inside'), en('fag'),
  en('porn', 'inside'), en('boobs'), en('tits'), en('dildo', 'inside'), en('horny'), en('blowjob', 'inside'),
  en('suck my', 'phrase'), en('jerk off', 'phrase'), en('fuck off', 'phrase'),
  // Banglish (Bangla written in English letters)
  bl('khanki', 'inside'), bl('khanky', 'inside'), bl('magi'), bl('magir'), bl('magichod', 'inside'), bl('chuda'),
  bl('chudbo'), bl('chudlam'), bl('chudum'), bl('chudte'), bl('chodar'), bl('choda'), bl('chudmarani', 'inside'),
  bl('chutmarani', 'inside'), bl('bokachoda', 'inside'), bl('boka choda', 'phrase'), bl('bal', 'word', ['', 'er', 'r', 'ta', 'da', 'chal']),
  bl('baal', 'word', ['', 'er', 'r', 'ta', 'da']), bl('baler', 'word', ['']), bl('shuor'), bl('shuyor'), bl('shuar'), bl('suor'), bl('shuorer'),
  bl('shuorer bachcha', 'phrase'), bl('shuorer baccha', 'phrase'), bl('shuorer bacca', 'phrase'), bl('suorer baccha', 'phrase'),
  bl('kuttar bachcha', 'phrase'), bl('kuttar baccha', 'phrase'), bl('kuttar bacca', 'phrase'), bl('kuttar bachha', 'phrase'),
  bl('haramjada', 'inside'), bl('haramzada', 'inside'), bl('haramjadi', 'inside'), bl('haramzadi', 'inside'), bl('haramkhor', 'inside'),
  bl('harami'), bl('beshya'), bl('beshsha'), bl('bessha'), bl('randi'), bl('gandu'), bl('putki', 'inside'), bl('bhoda', 'word', ['', 'r', 'ta']),
  bl('lewra'), bl('leora'), bl('chut', 'word', ['']),
  bl('bainchod', 'inside'), bl('bainchud', 'inside'), bl('baincod', 'inside'), bl('chodna'), bl('chodon'), bl('chodachudi', 'inside'),
  bl('chudachudi', 'inside'), bl('dhon', 'word', ['', 'er', 'r']), bl('pod mara', 'phrase'), bl('podmara', 'inside'), bl('podmarani', 'inside'),
  // Hindi and Urdu slurs common in Bangladeshi comments
  hi('madarchod', 'inside'), hi('madarchot', 'inside'), hi('maderchod', 'inside'), hi('motherchod', 'inside'), hi('behenchod', 'inside'),
  hi('bhenchod', 'inside'), hi('benchod', 'inside'), hi('bhosdi', 'inside'), hi('bhosda', 'inside'), hi('chutiya'), hi('chutia'), hi('chutiye'),
  hi('lund', 'word', ['', 's']), hi('lauda'), hi('lavda'), hi('maa ki chut', 'phrase'),
  // Bangla script (written as after foldBangla: ী→ি, ূ→ু, স/ষ→শ, ণ→ন, য→জ, no ঁ)
  bn('খানকি', 'inside'), bn('মাগি', 'inside'), bn('চুদ', 'inside'), bn('চোদ', 'inside'), bn('বাল', 'word', ['', 'ের', 'এর', 'টা', 'ছাল', 'রে']),
  bn('শুয়োর', 'inside'), bn('শুওর', 'inside'), bn('শুয়র', 'inside'), bn('শুয়ার', 'inside'),
  bn('কুত্তার বাচ্চা', 'phrase'), bn('কুত্তার বাচ্ছা', 'phrase'), bn('কুত্তার বাচা', 'phrase'), bn('কুকুরের বাচ্চা', 'phrase'),
  bn('হারামজাদ', 'inside'), bn('হারামখোর', 'inside'), bn('হারামি'), bn('বেশ্যা', 'inside'), bn('চুতমারানি', 'inside'), bn('চুত', 'inside'),
  bn('গান্ডু'), bn('পুটকি', 'inside'), bn('ভোদা', 'word', ['', 'র', 'টা', 'রে']), bn('ধোন'), bn('লেওড়া', 'inside'), bn('লেউড়া', 'inside'),
  bn('বেজন্মা'), bn('জারজ'), bn('মাদারচোদ', 'inside'), bn('পোদ', 'word', ['', 'ে', 'ের', 'এ', 'টা']), bn('পোদ মারা', 'phrase'), bn('পোদমারা', 'inside'),
]

// The list as the comments are compared: Bangla words and their endings folded the same way as a comment (see foldBangla).
const ENTRIES: Entry[] = RAW_ENTRIES.map((e) => (e.lang === 'bn'
  ? { ...e, w: foldBangla(e.w), endings: e.endings?.map((x) => foldBangla(x)) }
  : { ...e, w: foldLatin(e.w) }))

// Innocent words that contain a listed word, or start like one. Matched after folding, as whole words.
const ALLOW = new Set([
  // English
  'scunthorpe', 'shitake', 'shiitake', 'shitzu', 'shihtzu', 'cocktail', 'cockpit', 'peacock', 'dickens', 'mishit', 'ashit',
  // Banglish
  'bala', 'bali', 'balish', 'balti', 'balu', 'balance', 'ball', 'balcony', 'chuti', 'chutir', 'chutite', 'magic',
  // Bangla (folded): বালা বালি বালিশ বালক বালিকা বালতি বালু বালাই চোদ্দ (fourteen)
  ...['বালা', 'বালি', 'বালিশ', 'বালক', 'বালিকা', 'বালতি', 'বালু', 'বালাই', 'বালাম'].map((w) => foldBangla(w)),
])
/** Words that start with one of these are innocent (চোদ্দ, চোদ্দো, চোদ্দশ… the number fourteen). */
const ALLOW_PREFIX = ['চোদ্দ', 'চৌদ্দ'].map((w) => foldBangla(w))

/** 3 or more of the same letter in a row → `keep` of them (fuuuck → fuuck with 2, fuck with 1). */
const squeeze = (s: string, keep: 1 | 2) => s.replace(/(.)\1{2,}/gu, keep === 2 ? '$1$1' : '$1').replace(keep === 1 ? /(.)\1+/gu : /$^/, '$1')

const LATIN_TOKEN = /[a-z0-9@$!|€*#]+/g
const BANGLA_TOKEN = /[ঀ-৿]+/g

/** A word's letters for matching: the leet characters as the letters they stand for (1 also as l). */
function deleet(token: string): string[] {
  if (!/[a-z]/.test(token)) return [token]
  const a = token.replace(/[0134578@$!|€]/g, (c) => LEET[c] ?? c)
  return token.includes('1') ? [a, a.replace(/i/g, (m, i: number) => (token[i] === '1' ? 'l' : m))] : [a]
}

interface Prepared { latin: string[]; latinJoined: string[]; latinText: string; bangla: string[]; banglaText: string }

/** The comment's words, as they are and joined back where letters were spaced out (f u c k, f.u.c.k, fu ck). */
function prepare(text: string): Prepared {
  const folded = foldLatin(text)
  // Trailing punctuation is not part of a word ("slut!"), but $ and @ at the start can be letters ("$hit", "@ss").
  const raw = (folded.match(LATIN_TOKEN) ?? []).map((t) => t.replace(/[!|]+$/, '')).filter(Boolean)
  const latin: string[] = []
  for (const t of raw) for (const v of deleet(t)) latin.push(v)
  const joined: string[] = []
  const letters = raw.map((t) => deleet(t)[0].replace(/[*#]/g, ''))
  // Runs of single letters: f u c k / f.u.c.k / f-u-c-k.
  for (let i = 0; i < letters.length; i++) {
    let j = i
    while (j < letters.length && letters[j].length === 1) j++
    if (j - i >= 3) joined.push(letters.slice(i, j).join(''))
    i = Math.max(i, j - 1)
  }
  // A word split in two with a short half: f uck, fu ck, sh it (checked as whole words only, so "is hit" stays apart).
  for (let i = 0; i + 1 < letters.length; i++) if (letters[i].length <= 2 || letters[i + 1].length <= 2) joined.push(letters[i] + letters[i + 1])
  const bfold = foldBangla(text)
  const bangla = bfold.match(BANGLA_TOKEN) ?? []
  return {
    latin, latinJoined: joined, latinText: ` ${letters.map((w) => squeeze(w, 2)).join(' ')} `,
    bangla, banglaText: ` ${bangla.join(' ')} `,
  }
}

// ---------------------------------------------------------------- matching
const isLatin = (e: Entry) => e.lang !== 'bn'
const WORD_ENTRIES = ENTRIES.filter((e) => e.mode === 'word' || e.mode === 'inside')
const PHRASES = ENTRIES.filter((e) => e.mode === 'phrase')

/** Masked for showing: first and last letter of an English word, the first letter of a Bangla one. */
export function maskWord(w: string): string {
  if (/[ঀ-৿]/.test(w)) return `${[...w][0]}…`
  return w.split(' ').map((p) => (p.length <= 2 ? `${p[0]}*` : `${p[0]}${'*'.repeat(p.length - 2)}${p[p.length - 1]}`)).join(' ')
}

const hit = (e: Entry): BadWordMatch => ({ word: e.w, label: maskWord(e.w), lang: e.lang })

// The Latin list prepared once, so a comment word is looked up instead of compared with every word and ending
// (24 Dec 2026: comparing ran the repeat-squeezing regexes about 2,000 times a word, 5 to 12 ms a comment).
// Each key keeps the first entry in list order, so a word matches the same entry as before.
const LATIN_IDX: Array<[Entry, number]> = WORD_ENTRIES.map((e, i) => [e, i] as [Entry, number]).filter(([e]) => isLatin(e))
const firstIn = (map: Map<string, number>, key: string, i: number) => { if (!map.has(key)) map.set(key, i) }
/** A whole word with one of its endings, as written or with 3+ repeats squeezed to 2 (word === full, squeeze2 === full). */
const LATIN_FULL = new Map<string, number>()
/** fuuuck, khaaanki: every repeat squeezed, for forms of 4 letters or more (as → ass would collide). */
const LATIN_SQUEEZED = new Map<string, number>()
/** Entries that also match inside a longer word, with their squeezed form. */
const LATIN_INSIDE: Array<{ i: number; w: string; sq: string }> = []
for (const [e, i] of LATIN_IDX) {
  for (const end of e.endings ?? ['']) {
    const full = e.w + end
    firstIn(LATIN_FULL, full, i)
    if (full.length >= 4) firstIn(LATIN_SQUEEZED, squeeze(full, 1), i)
  }
  if (e.mode === 'inside') LATIN_INSIDE.push({ i, w: e.w, sq: squeeze(e.w, 1) })
}

function latinWord(word: string, strict: boolean): Entry | null {
  if (!word || ALLOW.has(word)) return null
  const sq1 = squeeze(word, 1)
  let best = Math.min(LATIN_FULL.get(word) ?? Infinity, LATIN_FULL.get(squeeze(word, 2)) ?? Infinity, LATIN_SQUEEZED.get(sq1) ?? Infinity)
  // Inside a longer word (motherfucker, fucking), unless the longer word is innocent; not for joined halves.
  if (!strict) {
    for (const x of LATIN_INSIDE) {
      if (x.i >= best) break
      if (word.includes(x.w) || sq1.includes(x.sq)) { best = x.i; break }
    }
  }
  if (best !== Infinity) return WORD_ENTRIES[best]
  // Masked letters: f**k, sh*t, f#ck (each mark one letter; at least two real letters, at most half masked).
  if (/[*#]/.test(word)) {
    const real = word.replace(/[*#]/g, '').length
    if (real >= 2 && real * 2 >= word.length) {
      const re = new RegExp(`^${word.replace(/[*#]/g, '.')}$`)
      for (const e of WORD_ENTRIES) if (isLatin(e) && re.test(e.w)) return e
    }
  }
  return null
}

function banglaWord(word: string): Entry | null {
  if (!word || ALLOW.has(word) || ALLOW_PREFIX.some((p) => word.startsWith(p))) return null
  for (const e of WORD_ENTRIES) {
    if (e.lang !== 'bn') continue
    if (e.mode === 'inside' ? word.includes(e.w) : (e.endings ?? ['']).some((end) => word === e.w + end)) return e
  }
  return null
}

/**
 * The first bad word in a comment, or null. `allow`: words the shop allows (Edit defaults → Allowed words), as whole
 * words: a comment word or a list word the shop allowed is passed over.
 */
export function findBadWord(text: string | null | undefined, allow: readonly string[] = []): BadWordMatch | null {
  if (!text || !text.trim()) return null
  // The middle finger, with any skin tone.
  if (/\u{1F595}/u.test(text)) return { word: '🖕', label: '🖕', lang: 'en' }
  const mine = new Set(allow.flatMap((w) => [foldLatin(w).trim(), foldBangla(w).trim()]).filter(Boolean))
  const ok = (word: string, e: Entry | null) => (e && !mine.has(word) && !mine.has(e.w) ? e : null)
  const p = prepare(text)
  for (const w of p.latin) { const e = ok(w, latinWord(w, false)); if (e) return hit(e) }
  for (const w of p.latinJoined) { const e = ok(w, latinWord(w, true)); if (e) return hit(e) }
  for (const w of p.bangla) { const e = ok(w, banglaWord(w)); if (e) return hit(e) }
  for (const e of PHRASES) {
    const hay = e.lang === 'bn' ? p.banglaText : p.latinText
    if (!mine.has(e.w) && hay.includes(` ${e.w} `)) return hit(e)
  }
  return null
}

/**
 * The shop's own words (Edit defaults → Your words), anywhere in the comment, written any of those ways too: "fake"
 * also finds "FAKE", "f4ke" and "f a k e".
 */
export function findOwnWord(text: string | null | undefined, words: readonly string[]): string | null {
  if (!text || !words.length) return null
  const plain = foldLatin(text)
  const p = prepare(text)
  const hay = [plain, p.latin.join(' '), p.latinJoined.join(' '), foldBangla(text)]
  for (const raw of words) {
    const w = foldLatin(raw).trim()
    if (!w) continue
    const wb = foldBangla(w)
    if (hay.some((h) => h.includes(w) || h.includes(wb))) return raw.trim()
  }
  return null
}

/** How many words the built-in list has, by language (shown on the settings page). */
export function badWordCounts(): Record<BadWordLang, number> {
  const out: Record<BadWordLang, number> = { en: 0, bn: 0, banglish: 0, hindi: 0 }
  for (const e of ENTRIES) out[e.lang]++
  return out
}
