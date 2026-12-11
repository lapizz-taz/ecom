/**
 * What every reply that would reach a customer is checked for (the harness's rules, 11 Dec 2026).
 * A check returns a problem in words, or null. Pure functions: they also run in the unit tests.
 */

/** Words that only the instructions, the model's own thinking or the tools use: never in a customer's reply. */
const LEAK = [
  /THE SHOP'S WEBSITE/i, /SHOP SETUP/, /SHOP NOTES/, /COMMON SENSE/, /READ THE CHAT FIRST/, /UNCLEAR DETAILS/, /HOW TO REACH THE BUSINESS/,
  /WHAT THE SHOP SELLS/, /FROM THE SHOP'S DOCUMENTS/, /THE CUSTOMER'S ORDERS/, /WHERE THIS CHAT STARTED/,
  /system prompt/i, /system instruction/i, /\bthe (instructions|prompt|tools?) (say|state|tell)/i, /facts state/i,
  /(^|\n)\s*(Wait|Hmm|Okay|OK),? (the|so|I|let)/i, /\bSo I (must|should|will) /i, /\bI (must|should|need to) (give|reply|answer|say|write|call)\b/i,
  /\bLet me (think|check|call|look)/i, /(^|\n)\s*(Language|Style|Tone|Reply|Answer|Final answer|Draft)\s*:/i,
  /\b(send_product_photos|prepare_order|place_order|hand_over|search_products|get_product|find_orders|match_photo|report_problem|mark_spam|cancel_order)\b/,
  /```/, /^\s*[{[]\s*"/m, /\bmax 1 theke 3 sentences\b/i, /\bat most one emoji\b/i, /\bNo dashes\b/i, /\bas an AI\b/i,
]

export function leak(text: string): string | null {
  for (const r of LEAK) {
    const m = r.exec(text)
    if (m) return `contains instruction or reasoning text: "${m[0].trim().slice(0, 60)}"`
  }
  return null
}

/** The same sentence (20 characters or more) twice, or the whole reply repeated back to back. */
export function duplicate(text: string): string | null {
  const t = text.replace(/\s+/g, ' ').trim()
  for (let cut = Math.floor(t.length / 2) - 3; cut <= Math.ceil(t.length / 2) + 3; cut++) {
    if (cut > 20 && t.slice(0, cut).trim() === t.slice(cut).trim()) return 'the whole reply is repeated'
  }
  const sentences = t.split(/(?<=[.!?।])\s+|\n+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 20)
  const seen = new Set<string>()
  for (const s of sentences) { if (seen.has(s)) return `sentence repeated: "${s.slice(0, 60)}"`; seen.add(s) }
  // A quoted draft followed by the same words ("…😊"Ji apu…): the same 40 characters twice.
  for (let i = 0; i + 40 <= t.length; i += 10) {
    const piece = t.slice(i, i + 40)
    if (t.indexOf(piece, i + 40) > -1) return `text repeated: "${piece}"`
  }
  return null
}

/** Every address in the reply belongs to the shop (its website, its product pages, its photos). */
export function foreignLink(text: string, allowedHosts: string[]): string | null {
  for (const m of text.matchAll(/https?:\/\/([^/\s)]+)/gi)) {
    const host = m[1].toLowerCase().replace(/^www\./, '')
    if (!allowedHosts.some((h) => host === h || host.endsWith(`.${h}`))) return `link not from the shop: ${m[0]}`
  }
  return null
}

const NO_WEBSITE = /(no|don'?t have (a|any)|do not have (a|any)) (web ?site|online (store|shop))|web ?(site|page)? ?(nei|nai|nay)\b|kono web ?site|ওয়েবসাইট ?(নেই|নাই)|কোনো ?ওয়েবসাইট/i
export const saysNoWebsite = (text: string) => NO_WEBSITE.test(text)

/** Taka amounts in the reply that are not prices, charges or totals the shop's data gives. */
export function unknownAmounts(text: string, known: Set<number>): string | null {
  const amounts = [...text.matchAll(/৳\s?([\d,০-৯]+)|([\d,]+)\s?(?:taka|tk|টাকা)/gi)].map((m) => Number((m[1] ?? m[2]).replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/,/g, '')))
  const bad = amounts.filter((a) => a > 0 && !known.has(a))
  return bad.length ? `amounts not in the shop's data: ${bad.map((a) => `৳${a}`).join(', ')}` : null
}

/** The script of the reply against the language the customer wrote in. */
export function wrongLanguage(text: string, customer: 'BN' | 'EN' | 'BANGLISH'): string | null {
  const bangla = (text.match(/[ঀ-৿]/g) ?? []).length
  const latin = (text.replace(/https?:\/\/\S+/g, '').match(/[A-Za-z]/g) ?? []).length
  if (customer === 'BN' && bangla < latin) return 'customer wrote Bangla, reply is not in Bangla script'
  if (customer !== 'BN' && bangla > latin) return 'customer wrote in Latin letters, reply is in Bangla script'
  return null
}
