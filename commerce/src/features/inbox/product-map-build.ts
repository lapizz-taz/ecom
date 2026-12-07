// AI Product Map → Make groups for me: the shop's products in groups by what they are (Ring, Saree, Lipstick…),
// from their names, categories and tags, each with the words Bangladeshi customers use for it in English, Banglish and
// Bangla. The owner can rename, move and add words afterwards; nothing is saved until they press Save.
import type { MapGroup, MapProduct } from '@/services/ai-trainer'

/** Kinds of products sold through Facebook pages in Bangladesh, with the words customers write for them. */
export const PRODUCT_TYPES: Array<{ name: string; keys: string[]; words: string[] }> = [
  // Jewellery and accessories
  { name: 'Earring', keys: ['earring', 'earrings', 'ear ring', 'jhumka', 'stud', 'studs', 'dul'], words: ['earring', 'dul', 'kaner dul', 'jhumka', 'দুল', 'কানের দুল', 'ঝুমকা'] },
  { name: 'Nose pin', keys: ['nose pin', 'nosepin', 'nose ring', 'nakful', 'nakphul'], words: ['nose pin', 'nakful', 'nakphul', 'নাকফুল'] },
  { name: 'Ring', keys: ['ring', 'rings', 'angti'], words: ['ring', 'angti', 'আংটি'] },
  { name: 'Necklace', keys: ['necklace', 'necklaces', 'pendant', 'locket', 'choker', 'mala', 'haar'], words: ['necklace', 'mala', 'haar', 'locket', 'pendant', 'মালা', 'হার', 'লকেট'] },
  { name: 'Chain', keys: ['chain', 'chains'], words: ['chain', 'চেইন'] },
  { name: 'Bracelet', keys: ['bracelet', 'bracelets', 'kada', 'kara'], words: ['bracelet', 'brecelet', 'ব্রেসলেট'] },
  { name: 'Bangle', keys: ['bangle', 'bangles', 'churi', 'bala'], words: ['bangle', 'churi', 'bala', 'চুড়ি', 'বালা'] },
  { name: 'Anklet', keys: ['anklet', 'anklets', 'payel', 'nupur'], words: ['anklet', 'payel', 'nupur', 'পায়েল', 'নূপুর'] },
  { name: 'Jewellery set', keys: ['jewellery set', 'jewelry set', 'bridal set', 'necklace set'], words: ['jewellery set', 'set', 'bridal set', 'গহনা সেট'] },
  { name: 'Hair accessory', keys: ['hair clip', 'clip', 'clips', 'hair band', 'hairband', 'scrunchie', 'tiara', 'crown'], words: ['hair clip', 'clip', 'hair band', 'ক্লিপ'] },
  { name: 'Watch', keys: ['watch', 'watches', 'ghori'], words: ['watch', 'ghori', 'ঘড়ি'] },
  { name: 'Smart watch', keys: ['smart watch', 'smartwatch'], words: ['smart watch', 'smartwatch', 'স্মার্ট ওয়াচ'] },
  { name: 'Sunglasses', keys: ['sunglass', 'sunglasses', 'glasses', 'goggles', 'chosma', 'chashma'], words: ['sunglass', 'chosma', 'চশমা', 'সানগ্লাস'] },
  { name: 'Belt', keys: ['belt', 'belts'], words: ['belt', 'বেল্ট'] },
  { name: 'Wallet', keys: ['wallet', 'wallets', 'manibag', 'money bag'], words: ['wallet', 'manibag', 'মানিব্যাগ', 'ওয়ালেট'] },
  { name: 'Bag', keys: ['bag', 'bags', 'handbag', 'purse', 'tote', 'backpack', 'clutch', 'vanity'], words: ['bag', 'purse', 'handbag', 'ব্যাগ', 'পার্স'] },
  // Clothes
  { name: 'Saree', keys: ['saree', 'sarees', 'sari', 'shari'], words: ['saree', 'sari', 'shari', 'শাড়ি'] },
  { name: 'Three-piece', keys: ['three piece', 'three-piece', '3 piece', '3-piece', 'threepiece', 'salwar', 'kameez'], words: ['three piece', '3 piece', 'salwar kameez', 'থ্রি পিস', 'থ্রিপিস'] },
  { name: 'Two-piece', keys: ['two piece', 'two-piece', '2 piece', '2-piece'], words: ['two piece', '2 piece', 'টু পিস'] },
  { name: 'Kurti', keys: ['kurti', 'kurtis', 'tunic', 'tops'], words: ['kurti', 'tops', 'কুর্তি', 'টপস'] },
  { name: 'Borka and abaya', keys: ['borka', 'borkha', 'burqa', 'burka', 'abaya'], words: ['borka', 'burqa', 'abaya', 'বোরকা', 'আবায়া'] },
  { name: 'Hijab', keys: ['hijab', 'hijabs', 'niqab', 'scarf', 'orna', 'dupatta'], words: ['hijab', 'scarf', 'orna', 'dupatta', 'হিজাব', 'ওড়না'] },
  { name: 'Panjabi', keys: ['panjabi', 'punjabi'], words: ['panjabi', 'punjabi', 'পাঞ্জাবি'] },
  { name: 'Shirt', keys: ['shirt', 'shirts'], words: ['shirt', 'শার্ট'] },
  { name: 'T-shirt', keys: ['t-shirt', 'tshirt', 't shirt', 'tee', 'polo', 'genji'], words: ['t-shirt', 'tshirt', 'genji', 'টি শার্ট', 'গেঞ্জি'] },
  { name: 'Pant', keys: ['pant', 'pants', 'jeans', 'trouser', 'trousers', 'joggers', 'palazzo', 'leggings'], words: ['pant', 'jeans', 'trouser', 'প্যান্ট', 'জিন্স'] },
  { name: 'Lungi', keys: ['lungi', 'lungis'], words: ['lungi', 'লুঙ্গি'] },
  { name: 'Baby clothes', keys: ['baby dress', 'baby set', 'romper', 'kids dress', 'frock'], words: ['baby dress', 'kids dress', 'frock', 'বাচ্চাদের জামা', 'ফ্রক'] },
  { name: 'Shoe', keys: ['shoe', 'shoes', 'sneaker', 'sneakers', 'loafer', 'loafers', 'boot', 'boots', 'juta'], words: ['shoe', 'juta', 'sneaker', 'জুতা', 'জুতো'] },
  { name: 'Sandal', keys: ['sandal', 'sandals', 'slipper', 'slippers', 'heel', 'heels', 'flip flop'], words: ['sandal', 'slipper', 'heel', 'স্যান্ডেল', 'চপ্পল'] },
  { name: 'Cap and tupi', keys: ['cap', 'caps', 'hat', 'tupi', 'topi'], words: ['cap', 'tupi', 'hat', 'টুপি', 'ক্যাপ'] },
  // Beauty
  { name: 'Lipstick', keys: ['lipstick', 'lipsticks', 'lip gloss', 'lip tint', 'lip liner'], words: ['lipstick', 'lip', 'লিপস্টিক'] },
  { name: 'Face cream', keys: ['cream', 'creams', 'moisturizer', 'moisturiser', 'lotion', 'sunscreen', 'sunblock'], words: ['cream', 'lotion', 'sunscreen', 'ক্রিম', 'লোশন'] },
  { name: 'Serum', keys: ['serum', 'serums', 'essence', 'toner'], words: ['serum', 'toner', 'সিরাম'] },
  { name: 'Face wash', keys: ['face wash', 'facewash', 'cleanser', 'scrub', 'soap'], words: ['face wash', 'cleanser', 'soap', 'ফেসওয়াশ', 'সাবান'] },
  { name: 'Makeup', keys: ['foundation', 'compact', 'powder', 'kajal', 'eyeliner', 'mascara', 'blush', 'concealer', 'primer', 'nail polish'], words: ['makeup', 'kajal', 'foundation', 'মেকআপ', 'কাজল'] },
  { name: 'Hair care', keys: ['shampoo', 'conditioner', 'hair oil', 'hair mask', 'hair serum'], words: ['shampoo', 'hair oil', 'চুলের তেল', 'শ্যাম্পু'] },
  { name: 'Perfume', keys: ['perfume', 'perfumes', 'attar', 'itr', 'body spray', 'fragrance', 'deodorant'], words: ['perfume', 'attar', 'body spray', 'আতর', 'পারফিউম'] },
  // Gadgets
  { name: 'Phone cover', keys: ['phone case', 'phone cover', 'back cover', 'mobile cover', 'case', 'cover'], words: ['cover', 'case', 'back cover', 'কভার'] },
  { name: 'Charger and cable', keys: ['charger', 'chargers', 'adapter', 'cable', 'cables'], words: ['charger', 'cable', 'চার্জার', 'ক্যাবল'] },
  { name: 'Earphone', keys: ['earphone', 'earphones', 'earbuds', 'earbud', 'headphone', 'headphones', 'headset', 'airpods', 'tws'], words: ['earphone', 'headphone', 'earbuds', 'হেডফোন', 'ইয়ারফোন'] },
  { name: 'Power bank', keys: ['power bank', 'powerbank'], words: ['power bank', 'পাওয়ার ব্যাংক'] },
  { name: 'Speaker', keys: ['speaker', 'speakers'], words: ['speaker', 'স্পিকার'] },
  { name: 'Light', keys: ['light', 'lights', 'lamp', 'led', 'bulb'], words: ['light', 'lamp', 'লাইট', 'বাতি'] },
  { name: 'Fan', keys: ['fan', 'fans'], words: ['fan', 'ফ্যান'] },
  // Home
  { name: 'Bedsheet', keys: ['bedsheet', 'bed sheet', 'bedsheets', 'bed cover', 'comforter', 'kantha'], words: ['bedsheet', 'chador', 'চাদর', 'বেডশিট'] },
  { name: 'Pillow', keys: ['pillow', 'pillows', 'cushion', 'cushions', 'pillow cover'], words: ['pillow', 'balish', 'cushion', 'বালিশ', 'কুশন'] },
  { name: 'Curtain', keys: ['curtain', 'curtains', 'porda'], words: ['curtain', 'porda', 'পর্দা'] },
  { name: 'Kitchen', keys: ['pan', 'pot', 'blender', 'knife', 'spoon', 'plate', 'bowl', 'jar', 'bottle', 'flask', 'tiffin', 'container'], words: ['kitchen', 'blender', 'bottle', 'রান্নাঘর', 'বোতল'] },
  { name: 'Toy', keys: ['toy', 'toys', 'doll', 'dolls', 'puzzle', 'lego', 'khelna'], words: ['toy', 'khelna', 'খেলনা', 'পুতুল'] },
  // Food
  { name: 'Honey', keys: ['honey', 'modhu', 'madhu'], words: ['honey', 'modhu', 'মধু'] },
  { name: 'Ghee', keys: ['ghee', 'ghi'], words: ['ghee', 'ghi', 'ঘি'] },
  { name: 'Dates', keys: ['dates', 'khejur', 'ajwa', 'medjool'], words: ['dates', 'khejur', 'খেজুর'] },
  { name: 'Tea', keys: ['tea', 'cha'], words: ['tea', 'cha', 'চা'] },
  { name: 'Oil', keys: ['oil', 'mustard oil', 'coconut oil'], words: ['oil', 'tel', 'তেল'] },
  { name: 'Spice', keys: ['spice', 'spices', 'masala', 'moshla', 'chili', 'turmeric'], words: ['masala', 'moshla', 'মসলা'] },
]

const norm = (s: string | null | undefined) => ` ${(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

/** The kind of product a text names, the longest key first ("smart watch" before "watch", "earring" never "ring"). */
export function productType(text: string): (typeof PRODUCT_TYPES)[number] | null {
  const t = norm(text)
  let best: { type: (typeof PRODUCT_TYPES)[number]; len: number } | null = null
  for (const type of PRODUCT_TYPES) {
    for (const k of type.keys) {
      if (t.includes(` ${k} `) && (!best || k.length > best.len)) best = { type, len: k.length }
    }
  }
  return best?.type ?? null
}

const singular = (w: string) => (w.length > 4 && /(ses|xes|zes|hes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)
const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1)

/**
 * The groups: a product goes to the kind its name names, else its category's, else its tags'; the rest by their
 * category, or by a last word of the name two products or more share, or under Other.
 */
export function buildGroups(products: MapProduct[]): MapGroup[] {
  const groups = new Map<string, MapGroup>()
  const add = (name: string, words: string[], id: string) => {
    const key = name.toLowerCase()
    const g = groups.get(key) ?? { name, words: [...new Set(words.map((w) => w.toLowerCase()))], product_ids: [] }
    g.product_ids.push(id)
    groups.set(key, g)
  }
  const rest: MapProduct[] = []
  for (const p of products) {
    const type = productType(p.name) ?? productType(p.category ?? '') ?? productType(p.tags.join(' '))
    if (type) add(type.name, type.words, p.id)
    else rest.push(p)
  }
  // Last words shared by two products or more ("Silk Scarf", "Cotton Scarf" → Scarf).
  const lastWord = (p: MapProduct) => singular(norm(p.name).trim().split(' ').filter((w) => w.length >= 3 && !/^\d+$/.test(w)).at(-1) ?? '')
  const shared = new Map<string, number>()
  for (const p of rest) { const w = lastWord(p); if (w) shared.set(w, (shared.get(w) ?? 0) + 1) }
  for (const p of rest) {
    if (p.category?.trim()) { add(p.category.trim(), [p.category.trim().toLowerCase()], p.id); continue }
    const w = lastWord(p)
    if (w && (shared.get(w) ?? 0) >= 2) add(title(w), [w], p.id)
    else add('Other', [], p.id)
  }
  return [...groups.values()].sort((a, b) => (a.name === 'Other' ? 1 : b.name === 'Other' ? -1 : b.product_ids.length - a.product_ids.length || a.name.localeCompare(b.name)))
}

/** What changed between two maps, in a line for Recent changes. */
export function describeMapChange(before: MapGroup[], after: MapGroup[]): string {
  if (!before.length && after.length) return `Made ${after.length} group${after.length === 1 ? '' : 's'}`
  const parts: string[] = []
  const b = new Map(before.map((g) => [g.name.toLowerCase(), g]))
  const a = new Map(after.map((g) => [g.name.toLowerCase(), g]))
  const added = after.filter((g) => !b.has(g.name.toLowerCase()))
  const removed = before.filter((g) => !a.has(g.name.toLowerCase()))
  if (added.length) parts.push(`added ${added.map((g) => g.name).slice(0, 3).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''}`)
  if (removed.length) parts.push(`removed ${removed.map((g) => g.name).slice(0, 3).join(', ')}${removed.length > 3 ? ` and ${removed.length - 3} more` : ''}`)
  const where = (m: MapGroup[]) => new Map(m.flatMap((g) => g.product_ids.map((id) => [id, g.name.toLowerCase()] as const)))
  const wb = where(before)
  const wa = where(after)
  const moved = [...wa].filter(([id, g]) => wb.has(id) && wb.get(id) !== g).length + [...wa.keys()].filter((id) => !wb.has(id)).length
  if (moved) parts.push(`placed ${moved} product${moved === 1 ? '' : 's'}`)
  const words = after.reduce((n, g) => { const old = b.get(g.name.toLowerCase()); return n + (old ? g.words.filter((w) => !old.words.includes(w)).length : 0) }, 0)
  if (words) parts.push(`added ${words} word${words === 1 ? '' : 's'}`)
  const s = parts.join('; ') || 'Saved the product map'
  return s.charAt(0).toUpperCase() + s.slice(1)
}
