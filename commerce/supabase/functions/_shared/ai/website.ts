/**
 * The shop's website, as the assistant tells it to customers (11 Dec 2026).
 *
 * Live, "Web link ta dio" on a store that sells on Shopify got "Amader kono website nei": the assistant's context never
 * named the shop's website. Now it does (context.website, from the shop's own connection: SQL 20 `_ai_store_link`),
 * the prompt says what to do with it, and a reply that still says the shop has no website while one is connected is
 * replaced by the shop's own sentence with its address (`deniesWebsite`, `websiteText`).
 */
import type { Lang } from './language.ts'
import type { AiContext } from './types.ts'

const WHERE: Record<string, string> = { OWN: 'its own online store', SHOPIFY: 'its Shopify store', WOOCOMMERCE: 'its WooCommerce store' }

/** The prompt's section on the website: the address when the shop has one, else what to offer instead. */
export function websitePrompt(w: AiContext['website']): string {
  if (w?.url) {
    return `THE SHOP'S WEBSITE
${w.url} (${WHERE[w.platform] ?? 'its online store'}, where customers see every product and can order).
When a customer asks for the website, the shop's link or page, or where to see all the products ("web link ta dio", "website ache?", "web nai?", "sob product kothay dekhbo?"), give this address. For one product they asked about, give that product's own link (link, from get_product or search_products) when it has one, else this address. Give only this address or a product's own link, never another one. They can also order here in the chat.`
  }
  return `THE SHOP'S WEBSITE
The shop has no website. When a customer asks for one, say so kindly in one sentence and offer to show the products here in the chat (send_product_photos) and take the order here. Never make up a link.`
}

// "Amader kono website nei", "We don't have a website", "ওয়েবসাইট নেই": a reply that says the shop has no website.
const DENIES = new RegExp([
  String.raw`\b(no|not\s+have\s+a|don'?t\s+have\s+(a|any)|do\s+not\s+have\s+(a|any)|haven'?t\s+got\s+a|without\s+a)\s+(web\s?site|online\s+(store|shop)|web\s?page)`,
  String.raw`\bweb\s?(site|page)?\s*(nei|nai|nay|nah|nei\s+amader)\b`,
  String.raw`\bkono\s+web\s?(site|page)?\b`,
  'ওয়েবসাইট\\s*(নেই|নাই)', 'কোনো\\s*ওয়েবসাইট', 'কোন\\s*ওয়েবসাইট',
].join('|'), 'i')

/** True when a reply says the shop has no website. */
export function deniesWebsite(text: string, url?: string | null): boolean {
  if (!text || !DENIES.test(text)) return false
  // Even with the address in it ("Amader website nei … https://shop.com"): the sentence contradicts itself, so the
  // shop's own sentence goes instead (the leak of 11 Dec 2026 carried both). `url` is kept for the callers.
  void url
  return true
}

/** The shop's sentence with its address, in the customer's language. */
export function websiteText(lang: Lang, url: string): string {
  if (lang === 'BN') return `জি, আমাদের ওয়েবসাইট: ${url}\nএখানে সব প্রোডাক্ট দেখতে পারবেন। চাইলে এখানেই অর্ডার করতে পারবেন।`
  if (lang === 'EN') return `Yes, here is our website: ${url}\nYou can see all our products there, or order right here in the chat.`
  return `Ji, amader website: ${url}\nEkhane shob product dekhte parben. Chaile ekhanei order korte parben.`
}
