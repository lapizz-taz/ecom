// How customers write (Bangla script, English, or Banglish: Bangla in English letters, often misspelt and mixed),
// which language the assistant answers in, and money in taka for each.

export type Lang = 'BN' | 'EN' | 'BANGLISH'
/** BANGLISH_EN: the customer's language like Auto, but never Bangla script (Banglish or English only). */
export type ReplySetting = 'AUTO' | 'BANGLISH_EN' | Lang

const BANGLA = /[ঀ-৿]/g
const LATIN = /[A-Za-z]/g

/**
 * Everyday Banglish words, misspellings included ("koto", "kto", "ache", "ase", "lagbe", "vai"). Two of them, or a
 * quarter of a short message, make it Banglish; English words alone ("price", "size", "order") never do.
 */
const BANGLISH = new Set([
  'ami', 'amar', 'amake', 'apni', 'apnar', 'apnara', 'tumi', 'tomar', 'apu', 'apa', 'vai', 'bhai', 'vaia', 'vaiya', 'bhaiya', 'bhaia', 'sir',
  'koto', 'kto', 'koto?', 'dam', 'daam', 'dām', 'ache', 'ace', 'ase', 'achhe', 'acche', 'nai', 'nei', 'naki', 'ki', 'kii', 'keno', 'kivabe', 'kibhabe',
  'kemon', 'kothay', 'kotay', 'kobe', 'koyta', 'koita', 'kotodin', 'kototi', 'kon', 'konta', 'konti', 'kar', 'jonno', 'theke',
  'nibo', 'nebo', 'nite', 'nitam', 'chai', 'cai', 'chaai', 'lagbe', 'lagbo', 'dorkar', 'dibo', 'diben', 'den', 'dena', 'deben', 'diyen',
  'koren', 'korben', 'korbo', 'korte', 'kore', 'korsi', 'korechi', 'kora', 'hobe', 'hbe', 'hoy', 'hoi', 'hoibo', 'hoise', 'hoyeche', 'holo',
  'pabo', 'paben', 'pathan', 'pathaben', 'pathiye', 'pathabo', 'asbe', 'ashbe', 'jabe', 'jai', 'jabo', 'parbo', 'parben',
  'ta', 'ti', 'ta?', 'gula', 'gulo', 'ekta', 'ekti', 'duita', 'duto', 'tinta', 'ar', 'aro', 'arekta', 'shudhu', 'sudhu', 'eta', 'etar', 'ota', 'otar', 'oita', 'eita',
  'taka', 'tk', 'tka', 'ajke', 'aj', 'kal', 'kalke', 'porshu', 'thik', 'ache?', 'achha', 'accha', 'acha', 'hmm', 'ji', 'jee', 'hae', 'haa', 'han', 'hya', 'na',
  'valo', 'bhalo', 'sundor', 'onek', 'ektu', 'kom', 'beshi', 'dhonnobad', 'donnobad', 'shukria', 'salam', 'assalamualaikum', 'vabi', 'bhabi',
  'thikana', 'mobile', 'nambar', 'nomber', 'baire', 'vitore', 'bhitore', 'dhakar',
  // Seen live (12 Dec 2026: "Amk kichu bracelet dekhan" was answered in Bangla script) and their everyday spellings.
  'amk', 'amay', 'amr', 'amra', 'amader', 'apne', 'apnr', 'apnake', 'tmi', 'tmr', 'kichu', 'kisu', 'kicu', 'kichhu', 'kono', 'kuno',
  'dekhan', 'dekhao', 'dekhaw', 'dekhai', 'dekhi', 'dekhte', 'dekhen', 'dekhabo', 'dekhben', 'chobi', 'chhobi', 'chabi',
  'bolen', 'bolun', 'bolo', 'bolben', 'bolsi', 'kotha', 'kothay', 'korun', 'korsen', 'korlam', 'korechen', 'korchi', 'korsi',
  'ekhon', 'akhon', 'ekhn', 'agei', 'ager', 'agee', 'dilam', 'disi', 'dichi', 'diyechi', 'diye', 'dise', 'dilo', 'deya', 'dewa', 'deoa',
  'thakbe', 'thakben', 'thakbo', 'thake', 'oi', 'ei', 'kemne', 'kno', 'lgbe', 'lagbe?', 'chaile', 'chaichi', 'chacchi', 'chaiche',
  'janaben', 'janan', 'jante', 'janben', 'janabo', 'bujhlam', 'bujhi', 'kintu', 'tahole', 'tobe', 'hoyse', 'hoyeche', 'hoyni', 'hoini',
  'nibo?', 'neben', 'niben', 'pathaben?', 'pathiyen', 'deyen', 'diben?', 'shob', 'sob', 'sobgula', 'shobgulo', 'arekto', 'ektu?',
  'mal', 'jinis', 'jinish', 'dami', 'sasta', 'dam?', 'darun', 'bhai?', 'ki?', 'naki?', 'kno?', 'keno?', 'acha?', 'thikache', 'thikase',
])
const ENGLISH_ONLY = new Set(['price', 'size', 'order', 'delivery', 'charge', 'color', 'colour', 'stock', 'available', 'cash', 'total'])
/**
 * Words only an English sentence has. A message needs them to count as English: a name, a mobile number and an
 * address ("Nusrat Jahan, 017…, House 12, Road 5, Mirpur") say nothing about the language and keep the last one.
 */
const ENGLISH = new Set([
  'i', 'im', 'you', 'your', 'we', 'our', 'is', 'are', 'am', 'was', 'were', 'be', 'the', 'a', 'an', 'please', 'pls', 'plz', 'want', 'need', 'would', 'like',
  'how', 'what', 'when', 'where', 'which', 'why', 'who', 'can', 'could', 'do', 'does', 'did', 'have', 'has', 'had', 'my', 'me', 'this', 'that', 'these',
  'it', 'its', 'will', 'to', 'for', 'of', 'and', 'with', 'in', 'on', 'at', 'not', 'dont', 'much', 'many', 'get', 'buy', 'send', 'there', 'here', 'if',
  'so', 'just', 'still', 'already', 'about', 'know', 'tell', 'should', 'any', 'some', 'more', 'today', 'tomorrow', 'now', 'long', 'take', 'cost', 'costs',
  'arrived', 'arrive', 'received', 'receive', 'damaged', 'broken', 'missing', 'came', 'got', 'sent', 'delivered', 'ordered', 'yet', 'never', 'thanks', 'thank',
  'ship', 'shipping', 'deliver',
])

const words = (text: string) => text.toLowerCase().replace(/[^a-zঀ-৿?\s]/g, ' ').split(/\s+/).filter(Boolean)

/** The language one message is written in, or null when it says too little (a photo, "ok", a number). */
export function detectLanguage(text: string | null | undefined): Lang | null {
  const t = (text ?? '').trim()
  if (!t) return null
  const bangla = (t.match(BANGLA) ?? []).length
  const latin = (t.match(LATIN) ?? []).length
  if (bangla > 0 && bangla >= latin * 0.5) return 'BN'
  // "Bracelet আছে?": a product's name in English letters and the rest in Bangla script is Bangla (words, not letters,
  // decide: an English name is long). Bangla digits alone ("৬০০ er moddhe") do not count.
  const tokens = t.split(/\s+/)
  const banglaWords = tokens.filter((x) => /[\u0980-\u09E5\u09F0-\u09FF]/.test(x) && !/[A-Za-z]/.test(x)).length
  const latinWords = tokens.filter((x) => /[A-Za-z]/.test(x)).length
  if (banglaWords >= 1 && banglaWords >= latinWords) return 'BN'
  if (latin < 2) return null
  const w = words(t).filter((x) => /[a-z]/.test(x))
  if (!w.length) return null
  const hits = w.filter((x) => BANGLISH.has(x.replace(/\?+$/, '')) && !ENGLISH_ONLY.has(x)).length
  if (hits >= 2 || (hits >= 1 && hits / w.length >= 0.25)) return 'BANGLISH'
  const english = w.filter((x) => ENGLISH.has(x.replace(/\?+$/, ''))).length
  if (english >= 2 || (english >= 1 && w.length >= 3 && english / w.length >= 0.34)) return 'EN'
  // "ok", "yes confirm", a name and an address: too little to tell.
  return null
}

/** A customer asking to switch: "English please", "banglay bolen", "বাংলায় বলুন", "banglish e". */
export function askedLanguage(text: string | null | undefined): Lang | null {
  const t = (text ?? '').toLowerCase()
  if (/banglish/.test(t)) return 'BANGLISH'
  if (/(in )?english( please| plz)?|ingreji(te)?|ইংরেজি/.test(t)) return 'EN'
  if (/bangla(y|te)|বাংলা(য়|তে)/.test(t)) return 'BN'
  return null
}

const SHORT_ANSWER = new Set([
  'yes', 'yeah', 'yep', 'yup', 'ya', 'ok', 'okay', 'okey', 'k', 'kk', 'sure', 'confirm', 'confirmed', 'done', 'right', 'alright', 'no', 'nope', 'na', 'nah',
  'ji', 'jee', 'jii', 'g', 'hae', 'haa', 'haan', 'han', 'ha', 'hya', 'hmm', 'hm', 'hum', 'accha', 'acha', 'achha', 'thik', 'ache', 'ase',
  'জি', 'জ্বি', 'জী', 'জ্বী', 'হ্যাঁ', 'হ্যা', 'হা', 'হাঁ', 'হুম', 'ঠিক', 'আছে', 'আচ্ছা', 'ওকে', 'কনফার্ম', 'না',
  'please', 'pls', 'plz', 'thanks', 'thank', 'you', 'dhonnobad', 'vai', 'bhai', 'vaiya', 'bhaiya', 'apu', 'sir', 'ধন্যবাদ', 'ভাই', 'ভাইয়া', 'আপু',
])
/** "yes", "ji", "জি", "ok thanks": too short to say which language the chat is in. */
function shortAnswer(text: string): boolean {
  const w = text.toLowerCase().replace(/[^a-z\u0980-\u09ff\s]/g, ' ').split(/\s+/).filter(Boolean)
  return w.length > 0 && w.length <= 4 && w.every((x) => SHORT_ANSWER.has(x))
}

/** The language of the answer: the store's choice, or (Auto) the customer's — their latest clear message, a request to switch winning. */
export function replyLanguage(setting: ReplySetting, previous: Lang | null, customerTexts: string[]): Lang {
  if (setting !== 'AUTO' && setting !== 'BANGLISH_EN') return setting
  // Banglish + English: a customer writing in Bangla script is answered in Banglish.
  const allowed = (l: Lang): Lang => (setting === 'BANGLISH_EN' && l === 'BN' ? 'BANGLISH' : l)
  // The customer's latest words were in English letters (a sentence, not a name, a number or an address): whatever
  // came before, they are never answered in Bangla script (the owner, 12 Dec 2026).
  let latinLatest = false
  let first = true
  for (let i = customerTexts.length - 1; i >= 0; i--) {
    const asked = askedLanguage(customerTexts[i])
    if (asked) return allowed(asked)
    // "yes", "ji", "জি", "ok": a short answer keeps the language the chat is in (the owner, 11 Dec 2026).
    if (shortAnswer(customerTexts[i])) continue
    const seen = detectLanguage(customerTexts[i])
    if (seen) return allowed(latinLatest && seen === 'BN' ? 'BANGLISH' : seen)
    if (first) latinLatest = latinSentence(customerTexts[i])
    first = false
  }
  const fallback = previous ?? 'BANGLISH'
  return allowed(latinLatest && fallback === 'BN' ? 'BANGLISH' : fallback)
}

/** Three or more words in English letters, no Bangla script and no digits (a name, a mobile number or an address says nothing). */
function latinSentence(text: string): boolean {
  if (/[\u0980-\u09FF0-9]/.test(text)) return false
  return text.split(/\s+/).filter((x) => /[A-Za-z]{2,}/.test(x)).length >= 3
}

/**
 * A reply written in the wrong script: Bangla letters in an answer that should be English or Banglish (the owner's
 * live chat, 9 Dec 2026: the customer wrote in English and was answered in Bangla), or none in one that should be
 * Bangla. A Bangla product name inside an English sentence does not count (letters, not a word or two, decide).
 */
export function wrongScript(text: string, lang: Lang, fixed = false): boolean {
  const bangla = (text.match(/[\u0980-\u09E5]/g) ?? []).length
  const latin = (text.replace(/https?:\/\/\S+/g, '').match(LATIN) ?? []).length
  if (lang === 'BN') return bangla === 0 && latin >= 20
  if (bangla >= 4 && bangla > (bangla + latin) * 0.3) return true
  // Both in English letters: English asked and the reply is Banglish, or the other way round (13 Dec 2026: every reply
  // language in AI Controls must hold). Only when the shop fixed the language (Auto follows the customer, whose short
  // messages cannot tell the two apart) and the reply is long enough to tell; product names and prices decide nothing.
  if (!fixed || latin < 20) return false
  const said = detectLanguage(text.replace(/https?:\/\/\S+/g, ''))
  return (lang === 'EN' && said === 'BANGLISH') || (lang === 'BANGLISH' && said === 'EN')
}

const BN_DIGITS = '০১২৩৪৫৬৭৮৯'
export const toBanglaDigits = (s: string) => s.replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)])
export const fromBanglaDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)))

/** Taka as shops in Bangladesh write it: ৳1,250 or ৳1,25,000; in Bangla script ৳১,২৫০. */
export function taka(amount: number | string | null | undefined, lang: Lang): string {
  const n = Number(amount ?? 0)
  const grouped = new Intl.NumberFormat('en-IN', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(Math.round(n * 100) / 100)
  return `৳${lang === 'BN' ? toBanglaDigits(grouped) : grouped}`
}

export const qty = (n: number, lang: Lang) => (lang === 'BN' ? toBanglaDigits(String(n)) : String(n))
