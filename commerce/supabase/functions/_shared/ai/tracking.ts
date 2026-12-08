// "Order er ki obostha?", "order staus ki", "amar parcel kothay", "kobe pabo?", "অর্ডার কোথায়?": a customer asking
// about an order they placed. Read before the model answers (like "ring ache?"), so the reply gives the status of their
// own orders, even when the AI model is down (the owner, 8 Dec 2026: a customer sent her number and "order staus ki
// atat" and got no answer).
import { fromBanglaDigits, type Lang } from './language.ts'
import { statusLine } from './summary.ts'
import type { OrderJson } from './types.ts'

/** Lower case, Bangla digits as ASCII, punctuation as spaces, a space at each end (for whole-word matching). */
const clean = (s: string) => ` ${fromBanglaDigits(s).normalize('NFC').toLowerCase().replace(/[\s,.;:!?()"'“”‘’।-]+/g, ' ').trim()} `

/** Words that say it is about an order or a parcel (misspelt the way customers write them). */
const ORDER = / (order|orders|oder|odar|ordar|ordr|odr|parcel|percel|parsel|pacel|porcel|product|prodact|delivery|delivary|dilivery|deliveri|item|jinis|mal) |অর্ডার|পার্সেল|ডেলিভারি|প্রোডাক্ট|পণ্য/
/** Words that ask where it is, what happened to it or when it comes. */
const STATUS = / (status|staus|stauts|statas|stutas|satus|statues|update|updet|updt|obostha|obosta|abostha|abosta|obstha|obsta|abstha|atat|kothay|kothai|kotay|kothy|koi|koy|kobe|kbe|kokhon|track|tracking|trak|asbe|ashbe|aste|pabo|pab|pabe|paw|pathaisen|pathaichen|pathiyechen|pathano|pathaben|pathan nai|pathanni|shipped|dispatch|ki holo|ki hoise|ki hoyeche|ki hocche|aseni|ashe ni|asheni|ase ni|pai ni|paini|pelam na|ekhono|akhono) |কোথায়|কই|কবে|অবস্থা|স্ট্যাটাস|আপডেট|ট্র্যাক|পাবো|পাব |আসবে|পাঠিয়েছেন|পাঠানো|পাইনি|আসেনি|কি হলো|কী হলো|এখনো/
/** Before buying: "order korle kobe pabo?", "delivery koto din lage?" is a question about the shop, not their order. */
const BEFORE = / (korle|korbo|korte|dile|nile|kinle|nibo|nebo|lage|lagbe|koto din|kotodin|if i order) |করলে|করব|করতে|দিলে|নিলে|লাগে|কত দিন/
/** Their own order ("amar order …"): asking about it when a status word comes with it. */
const PHRASE = / (amar order|amar parcel|amr order|amar odar|my order|my parcel) |আমার অর্ডার|আমার পার্সেল/
/** Said outright in English. */
const OUTRIGHT = / (where is my (order|parcel|package)|track my (order|parcel)|my order status|order status) /

/** A short message that only asks when it comes or how it is going ("kobe pabo?", "update ki?", "কবে পাবো?"). */
const SHORT = / (kobe pabo|kobe pab|kobe asbe|kobe ashbe|kobe dibe|kobe diben|kobe pathaben|update ki|update din|ki obostha|ki abostha|ki obosta|status ki) |কবে পাবো|কবে আসবে|কবে দিবেন|কি অবস্থা|কী অবস্থা/

/** One message asking about an order they placed. */
export function asksOrderStatus(text: string): boolean {
  const t = clean(text)
  if (BEFORE.test(t) && !PHRASE.test(t) && !OUTRIGHT.test(t)) return false
  return OUTRIGHT.test(t) || (ORDER.test(t) && STATUS.test(t)) || (PHRASE.test(t) && STATUS.test(t)) || (t.trim().split(' ').length <= 4 && SHORT.test(t))
}

/** The Bangladeshi mobile numbers in their messages, newest first ("01805721839", "+880 1805-721839", "০১৮০৫…"). */
export function phonesIn(texts: string[]): string[] {
  const out: string[] = []
  for (const text of [...texts].reverse()) {
    for (const m of fromBanglaDigits(text).matchAll(/(?:\+?88)?0[\s-]?1[3-9](?:[\s-]?\d){8}/g)) {
      const d = m[0].replace(/\D/g, '').replace(/^88/, '')
      if (/^01[3-9]\d{8}$/.test(d) && !out.includes(d)) out.push(d)
    }
  }
  return out
}

/** An order number they wrote: "order 1003", "#1003", "W10501", "ATH-1000", "1046-E1" (not a mobile number or an amount). */
export function orderNumberIn(texts: string[]): string | null {
  for (const text of [...texts].reverse()) {
    const t = fromBanglaDigits(text)
    const tagged = /(?:order|oder|odar|invoice|অর্ডার|#)\s*(?:no|number|nombor|num|নম্বর|নং)?\s*[:.#-]?\s*([a-z]{0,5}-?\d{3,7}(?:-e\d{1,2})?)\b/i.exec(t)
    if (tagged && !/^01[3-9]\d{8}$/.test(tagged[1])) return tagged[1].toUpperCase()
    const web = /\b(w\d{5,7})\b/i.exec(t)
    if (web) return web[1].toUpperCase()
  }
  return null
}

const LEAD: Record<Lang, (n: number) => string> = {
  EN: (n) => (n > 1 ? 'Your orders:' : ''),
  BANGLISH: (n) => (n > 1 ? 'Apnar order gulo:' : ''),
  BN: (n) => (n > 1 ? 'আপনার অর্ডারগুলো:' : ''),
}

/** Each order's status as one line the customer understands ("Order 1003: courier e ache (Steadfast). Tracking: …"). */
export function statusText(orders: OrderJson[], lang: Lang): string {
  const lines = orders.map((o) => statusLine({ number: o.number, stage: o.stage, status: o.status, total: Number(o.total), shipment: o.shipment, last_update: o.last_update }, lang))
  if (lines.length === 1) return lines[0]
  return [LEAD[lang](lines.length), ...lines.map((l) => `• ${l}`)].filter(Boolean).join('\n')
}

/** The order numbers a reply already gives (so the status lines are not added twice). */
export const mentionsOrders = (reply: string, orders: OrderJson[]) => orders.every((o) => reply.includes(String(o.number)))
