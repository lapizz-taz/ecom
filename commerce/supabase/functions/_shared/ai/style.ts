// How the assistant's words go out, whatever the model wrote (the owner's word, 7 Dec 2026: talk like a person, no
// dashes anywhere): no dashes as punctuation or between a word and its Banglish ending ("Silver-ti" → "Silver ti",
// "রিং-টি" → "রিংটি"), ranges in words ("৳1,250 থেকে ৳1,450"), and the taka sign before the amount ("149৳" → "৳149").
// Links, order numbers (ATH-1000, 1046-E1), phone numbers and product names (T-Shirt) keep their hyphens.
import type { Lang } from './language.ts'

const RANGE: Record<Lang, string> = { EN: ' to ', BANGLISH: ' theke ', BN: ' থেকে ' }
/** Banglish endings written after a dash ("ring-ta", "Silver-ti-r", "Dhaka-e"). */
const ENDING = new RegExp('([A-Za-z])-(ti|ta|tir|tar|r|er|e|te|gulo|guli|gula|der|ke)(?![A-Za-z])', 'g')

/** Words that address the customer as a man or a woman. */
const ADDRESS = /(^|[\s,])(?:apu+|apa|bhaiya|bhaia|vaiya|vaia|bhai|vai|sir|madam|ma'?am|bro|sis)(?=[\s,.!?😊🙂]|$)/gi
const BN_ADDRESS = /(^|[\s,])(?:ভাইয়া|ভাইয়া|আপু|আপা|ভাই|স্যার|ম্যাডাম)(?=[\s,.!?।😊🙂]|$)/g

function tidy(s: string, lang: Lang): string {
  let t = s
    // 149৳ or 149 ৳ → ৳149. Not when the sign already stands before the next amount ("size 7 ৳1,250" stays: the 7 is
    // not the price).
    .replace(/([\d০-৯][\d০-৯,]*(?:\.\d+)?)৳(?![\d০-৯])/g, '৳$1')
    .replace(/([\d০-৯][\d০-৯,]*(?:\.\d+)?)[ \t]৳(?![ \t]?[\d০-৯])/g, '৳$1')
    // A mobile number written with a dash: 01711-000701 → 01711000701
    .replace(/\b(01\d{3})[-–](\d{6})\b/g, '$1$2')
    // ৳1,250–৳1,450, ৳500-800, sizes 6-9 → in words
    .replace(/(৳[ \t]?[\d০-৯][\d০-৯,.]*)[ \t]*[–—-][ \t]*(৳?[ \t]?[\d০-৯][\d০-৯,.]*)/g, `$1${RANGE[lang]}$2`)
    .replace(/(^|[^\w০-৯.-])([\d০-৯]{1,6})[ \t]*[–—-][ \t]*([\d০-৯]{1,6})(?![\w০-৯-])/g, `$1$2${RANGE[lang]}$3`)
    // A line whose bullet is a dash
    .replace(/^([ \t]*)[-–—][ \t]+/gm, '$1• ')
  // The Banglish ending without its dash (twice: "Silver-ti-r" has two), "ti r" → "tir"
  t = t.replace(ENDING, '$1 $2').replace(ENDING, '$1 $2').replace(/\b(ti|ta) (r|er)\b/g, '$1$2')
  // No "apu", "bhaiya", "sir" or "madam": the shop cannot know whether the customer is a man or a woman (the owner, 8 and
  // 14 Dec 2026: "Amader kache kono chain nei apu" went live).
  const before = t
  t = t.replace(ADDRESS, '$1').replace(BN_ADDRESS, '$1')
  if (t !== before) {
    t = t.replace(/[ \t]+([,.!?।])/g, '$1').replace(/,(?=[,.!?।])/g, '').replace(/^[ \t]*[,.!?][ \t]*/gm, '').replace(/[ \t]{2,}/g, ' ')
      // "Apu, dam ৳1,250" → "Dam ৳1,250"
      .replace(/[ \t]+(?=\n)/g, '')
      .replace(/(^|[.!?\n][ \t]*)([a-z])/g, (_m, a: string, c: string) => `${a}${c.toUpperCase()}`)
  }
  return t
    // Bangla: "রিং-টি" → "রিংটি"
    .replace(/([ঀ-৿])-(?=[ঀ-৿])/g, '$1')
    // Dashes as punctuation → a comma
    .replace(/[ \t]+[–—-][ \t]+/g, ', ')
    .replace(/[ \t]*[–—][ \t]*/g, ', ')
    .replace(/,[ \t]*,/g, ',')
    .replace(/[ \t]+,/g, ',')
}

/** The model's words as the shop writes them: no dashes, the taka sign before amounts. Links stay as they are. */
export function humanize(text: string, lang: Lang): string {
  return text.split(/(https?:\/\/\S+)/g).map((part, i) => (i % 2 ? part : tidy(part, lang))).join('').replace(/[ \t]+$/, '')
}
