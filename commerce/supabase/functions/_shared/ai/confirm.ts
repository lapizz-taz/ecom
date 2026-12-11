// Short answers and numbers in a customer's own words (the owner's list, 11 Dec 2026).
//  - "yes", "ji", "জি", "ok": a short answer says nothing about the language the chat is in, and when an order summary
//    waits for their yes it is the yes.
//  - "Two Stone Ring" is a product's name, not two of them: a quantity above 1 needs a number of the customer's own
//    that is not part of the product's name.
// The AI model reads every message; these only guard what it does with them (the reply language, an order placed
// once, a quantity nobody asked for).

import { fromBanglaDigits } from './language.ts'

const strip = (s: string) => fromBanglaDigits(s).toLowerCase().replace(/[^a-z0-9ঀ-৿\s]/g, ' ').replace(/\s+/g, ' ').trim()

/** Words of a yes. */
const YES = new Set([
  'yes', 'yeah', 'yep', 'yup', 'ya', 'yah', 'ok', 'okay', 'okey', 'oky', 'k', 'kk', 'sure', 'confirm', 'confirmed', 'done', 'right', 'alright', 'correct',
  'ji', 'jee', 'jii', 'g', 'hae', 'haa', 'haan', 'han', 'ha', 'hya', 'hmm', 'hm', 'hum', 'accha', 'acha', 'achha', 'thik', 'tik', 'ache', 'ase', 'koren', 'korun', 'kore', 'din', 'den',
  'জি', 'জ্বি', 'জী', 'জ্বী', 'হ্যাঁ', 'হ্যা', 'হা', 'হাঁ', 'হুম', 'ঠিক', 'আছে', 'আচ্ছা', 'ওকে', 'কনফার্ম', 'করুন', 'করেন', 'দিন',
])
/** Words that go with a short answer and add nothing ("ji vai", "ok thanks", "yes please"). */
const FILLER = new Set([
  'please', 'pls', 'plz', 'thanks', 'thank', 'you', 'thx', 'ty', 'dhonnobad', 'donnobad', 'vai', 'bhai', 'vaia', 'vaiya', 'bhaiya', 'apu', 'apa', 'sir', 'madam', 'it', 'this',
  'the', 'order', 'my', 'eta', 'ta', 'amar', 'ধন্যবাদ', 'ভাই', 'ভাইয়া', 'আপু', 'আপা', 'অর্ডার', 'টা', 'এটা', 'আমার',
])
/** Words of a no, alone or with fillers. */
const NO = new Set(['no', 'na', 'nah', 'nope', 'not', 'cancel', 'thak', 'thaak', 'lagbe', 'chai', 'nibo', 'না', 'থাক', 'বাতিল', 'লাগবে', 'চাই'])

/**
 * A short answer that says nothing about the language: "yes", "ji", "জি", "ok thanks", "na". The chat's language stays
 * what it was (the owner, 11 Dec 2026: a short "yes" or "ji" should preserve the conversation's language).
 */
export function isShortAnswer(text: string | null | undefined): boolean {
  const w = strip(text ?? '').split(' ').filter(Boolean)
  if (!w.length || w.length > 4) return false
  return w.every((x) => YES.has(x) || FILLER.has(x) || NO.has(x)) && w.some((x) => YES.has(x) || NO.has(x))
}

/** A plain yes and nothing else: "yes", "ji confirm", "জি", "হ্যাঁ", "ok", "thik ache", "confirm koren". Never one with a no in it. */
export function isYes(text: string | null | undefined): boolean {
  const w = strip(text ?? '').split(' ').filter(Boolean)
  if (!w.length || w.length > 4) return false
  if (w.some((x) => NO.has(x) && !YES.has(x))) return false
  return w.every((x) => YES.has(x) || FILLER.has(x)) && w.some((x) => YES.has(x))
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, ek: 1, ekta: 1, ekti: 1, akta: 1, 'এক': 1, 'একটা': 1, 'একটি': 1,
  two: 2, dui: 2, duita: 2, duto: 2, duti: 2, duta: 2, duitai: 2, couple: 2, pair: 2, jora: 2, 'দুই': 2, 'দুটা': 2, 'দুইটা': 2, 'দুটো': 2, 'দুটি': 2, 'জোড়া': 2,
  three: 3, tin: 3, tinta: 3, tinti: 3, 'তিন': 3, 'তিনটা': 3, 'তিনটি': 3, 'তিনটে': 3,
  four: 4, char: 4, charta: 4, charti: 4, 'চার': 4, 'চারটা': 4, 'চারটি': 4,
  five: 5, pach: 5, panch: 5, pachta: 5, panchta: 5, 'পাঁচ': 5, 'পাঁচটা': 5, 'পাঁচটি': 5,
  six: 6, choy: 6, choyta: 6, 'ছয়': 6, 'ছয়টা': 6,
  seven: 7, sat: 7, shat: 7, satta: 7, 'সাত': 7, 'সাতটা': 7,
  eight: 8, at: 8, aat: 8, atta: 8, 'আট': 8, 'আটটা': 8,
  nine: 9, noy: 9, noyta: 9, 'নয়': 9, 'নয়টা': 9,
  ten: 10, dosh: 10, doshta: 10, 'দশ': 10, 'দশটা': 10,
}

/** A token as the number it writes ("2", "2ta", "২টা", "two", "duita", "দুইটা", "x2"), or null. Long digit runs (a phone, a price) are not counts. */
function numberOf(token: string): number | null {
  const word = NUMBER_WORDS[token]
  if (word) return word
  const m = /^x?(\d{1,2})(?:ta|ti|te|টা|টি|টে|pcs|pc|piece|pieces|x)?$/.exec(token)
  return m ? Number(m[1]) : null
}

const tokens = (s: string) => strip(s).split(' ').filter(Boolean)

/**
 * Did the customer write this number themselves, outside a product's name? "Two Stone Ring nibo" has no count of its
 * own ("two" belongs to the name, next to "stone"); "Two Stone Ring 2 ta nibo" and "duita dibo" do.
 */
export function quantityWritten(customerTexts: string[], n: number, productNames: string[]): boolean {
  const names = productNames.map(tokens).filter((x) => x.length > 0)
  for (const text of customerTexts) {
    const t = tokens(text)
    for (let i = 0; i < t.length; i++) {
      if (numberOf(t[i]) !== n) continue
      // Part of a product's name as the customer wrote it: the word beside it is the word beside it in the name.
      const inName = names.some((name) => name.some((w, j) => (numberOf(w) === n || w === t[i])
        && ((j + 1 < name.length && t[i + 1] === name[j + 1]) || (j > 0 && t[i - 1] === name[j - 1]))))
      if (!inName) return true
    }
  }
  return false
}
