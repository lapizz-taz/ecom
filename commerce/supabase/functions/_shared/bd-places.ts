// Works out an order's district from its address, so nobody has to choose one (5 Dec 2026): the district named in
// it ("…, Cumilla"), else a well-known city area ("Mirpur 10" → Dhaka), an upazila ("Savar" → Dhaka) or a union
// ("Ashulia" → Dhaka, upazila Savar). English or Bangla. Everything is in this file and bd-places-data.ts (the
// whole country's upazilas and unions, from an open data set): nothing is sent anywhere.
//
// Used when booking a courier for an order without a district, and by the admin to fill the District box.
import { UNIONS, UPAZILAS } from './bd-places-data.ts'

/** The 64 districts as Fullfilio's delivery list names them, with Bangla names and common spellings. */
export const DISTRICT_ALIASES: Readonly<Record<string, readonly string[]>> = {
  Bagerhat: ['বাগেরহাট'], Bandarban: ['বান্দরবান'], Barguna: ['বরগুনা'], Barishal: ['বরিশাল', 'barisal'], Bhola: ['ভোলা'],
  Bogura: ['বগুড়া', 'bogra'], Brahmanbaria: ['ব্রাহ্মণবাড়িয়া', 'bbaria'], Chandpur: ['চাঁদপুর'],
  Chapainawabganj: ['চাঁপাইনবাবগঞ্জ', 'chapai nawabganj', 'chapainababganj'], Chattogram: ['চট্টগ্রাম', 'chittagong', 'ctg'],
  Chuadanga: ['চুয়াডাঙ্গা'], "Cox's Bazar": ['কক্সবাজার', 'coxs bazar', 'cox bazar', 'coxsbazar'], Cumilla: ['কুমিল্লা', 'comilla'],
  Dhaka: ['ঢাকা', 'dacca'], Dinajpur: ['দিনাজপুর'], Faridpur: ['ফরিদপুর'], Feni: ['ফেনী'], Gaibandha: ['গাইবান্ধা'],
  Gazipur: ['গাজীপুর'], Gopalganj: ['গোপালগঞ্জ'], Habiganj: ['হবিগঞ্জ'], Jamalpur: ['জামালপুর'], Jashore: ['যশোর', 'jessore'],
  Jhalokathi: ['ঝালকাঠি', 'jhalakati', 'jhalokati'], Jhenaidah: ['ঝিনাইদহ'], Joypurhat: ['জয়পুরহাট', 'jaipurhat'],
  Khagrachhari: ['খাগড়াছড়ি', 'khagrachari'], Khulna: ['খুলনা'], Kishoreganj: ['কিশোরগঞ্জ', 'kishorganj'], Kurigram: ['কুড়িগ্রাম'],
  Kushtia: ['কুষ্টিয়া'], Lakshmipur: ['লক্ষ্মীপুর', 'laxmipur', 'lakshmipur'], Lalmonirhat: ['লালমনিরহাট'], Madaripur: ['মাদারীপুর'],
  Magura: ['মাগুরা'], Manikganj: ['মানিকগঞ্জ'], Meherpur: ['মেহেরপুর'], Moulvibazar: ['মৌলভীবাজার', 'maulvibazar'],
  Munshiganj: ['মুন্সিগঞ্জ', 'munshigonj'], Mymensingh: ['ময়মনসিংহ', 'mymenshingh'], Naogaon: ['নওগাঁ'], Narail: ['নড়াইল'],
  Narayanganj: ['নারায়ণগঞ্জ', 'narayangonj', 'narayangang'], Narsingdi: ['নরসিংদী', 'narshingdi'], Natore: ['নাটোর'],
  Netrokona: ['নেত্রকোনা', 'netrakona'], Nilphamari: ['নীলফামারী'], Noakhali: ['নোয়াখালী'], Pabna: ['পাবনা'], Panchagarh: ['পঞ্চগড়'],
  Patuakhali: ['পটুয়াখালী'], Pirojpur: ['পিরোজপুর'], Rajbari: ['রাজবাড়ী'], Rajshahi: ['রাজশাহী'], Rangamati: ['রাঙ্গামাটি', 'রাঙামাটি'],
  Rangpur: ['রংপুর'], Satkhira: ['সাতক্ষীরা'], Shariatpur: ['শরীয়তপুর'], Sherpur: ['শেরপুর'], Sirajganj: ['সিরাজগঞ্জ'],
  Sunamganj: ['সুনামগঞ্জ'], Sylhet: ['সিলেট'], Tangail: ['টাঙ্গাইল'], Thakurgaon: ['ঠাকুরগাঁও'],
}

/**
 * City areas and neighbourhoods that are not upazilas but are written in addresses instead of the district. A name
 * found in more than one city (New Market, Chawkbazar, Sadarghat, Kotwali) is left out on purpose. "name:Upazila" names
 * the upazila an area is in (Zirabo is in Savar), which couriers know better than the area.
 */
export const CITY_AREAS: Readonly<Record<string, readonly string[]>> = {
  Dhaka: ['mirpur', 'mirpur dohs', 'pallabi', 'kafrul', 'kazipara', 'shewrapara', 'agargaon', 'sher e bangla nagar', 'shyamoli',
    'adabor', 'mohammadpur', 'lalmatia', 'dhanmondi', 'jigatola', 'kalabagan', 'panthapath', 'hatirpool', 'elephant road', 'nilkhet',
    'azimpur', 'lalbagh', 'hazaribagh', 'kamrangirchar', 'rayer bazar', 'bosila', 'gabtoli', 'kallyanpur', 'darus salam', 'rupnagar',
    'uttara', 'uttarkhan', 'dakshinkhan', 'azampur', 'abdullahpur', 'khilkhet', 'nikunja', 'kuril', 'bashundhara', 'baridhara', 'gulshan',
    'banani', 'mohakhali', 'mohakhali dohs', 'niketan', 'badda', 'merul badda', 'vatara', 'rampura', 'banasree', 'aftabnagar',
    'khilgaon', 'malibagh', 'mogbazar', 'moghbazar', 'maghbazar', 'shantinagar', 'siddheswari', 'kakrail', 'baily road', 'ramna', 'shahbag',
    'segunbagicha', 'paltan', 'purana paltan', 'motijheel', 'arambagh', 'fakirapool', 'kamalapur', 'basabo', 'sabujbagh', 'mugda',     'jatrabari', 'matuail', 'rayerbag', 'jurain', 'dania', 'shonir akhra', 'sayedabad', 'dholaipar', 'postogola', 'shyampur', 'kadamtali', 'gendaria', 'sutrapur', 'wari', 'tikatuli', 'bangshal',
    'gulistan', 'demra', 'konapara', 'tejgaon', 'farmgate', 'karwan bazar', 'kawran bazar', 'tejturi bazar', 'banglamotor', 'turag',
    'hemayetpur:Savar', 'amin bazar:Savar', 'baipail:Savar', 'zirabo:Savar', 'jirabo:Savar', 'shah ali', 'bhashantek', 'kalshi',
    'matikata', 'shahjahanpur', 'hatirjheel', 'aftab nagar',
    'মিরপুর', 'পল্লবী', 'কাফরুল', 'কাজীপাড়া', 'শেওড়াপাড়া', 'আগারগাঁও', 'শ্যামলী', 'আদাবর', 'মোহাম্মদপুর', 'লালমাটিয়া', 'ধানমন্ডি',
    'জিগাতলা', 'কলাবাগান', 'আজিমপুর', 'লালবাগ', 'হাজারীবাগ', 'কামরাঙ্গীরচর', 'উত্তরা', 'উত্তরখান', 'দক্ষিণখান', 'খিলক্ষেত',
    'নিকুঞ্জ', 'বসুন্ধরা', 'বারিধারা', 'গুলশান', 'বনানী', 'মহাখালী', 'বাড্ডা', 'ভাটারা', 'রামপুরা', 'বনশ্রী', 'আফতাবনগর', 'খিলগাঁও',
    'মালিবাগ', 'মগবাজার', 'শান্তিনগর', 'রমনা', 'শাহবাগ', 'পল্টন', 'মতিঝিল', 'কমলাপুর', 'বাসাবো', 'সবুজবাগ', 'মুগদা', 'যাত্রাবাড়ী',
    'সায়েদাবাদ', 'শ্যামপুর', 'কদমতলী', 'গেন্ডারিয়া', 'সূত্রাপুর', 'ওয়ারী', 'গুলিস্তান', 'ডেমরা', 'তেজগাঁও', 'ফার্মগেট', 'কারওয়ান বাজার',
    'তুরাগ', 'হেমায়েতপুর:Savar', 'আমিন বাজার:Savar', 'জিরাবো:Savar', 'বাইপাইল:Savar'],
  Chattogram: ['agrabad', 'halishahar', 'pahartali', 'panchlaish', 'bahaddarhat', 'nasirabad', 'patenga', 'khulshi', 'double mooring',
    'chandgaon', 'bakalia', 'oxygen', 'muradpur', 'gec', 'lalkhan bazar', 'kazir dewri', 'jamalkhan', 'anderkilla', 'andarkilla', 'bayezid',
    'sholoshahar', 'akbar shah', 'chawk bazar ctg', 'ek khan', 'boropool', 'alankar', 'aturar depot', 'kalurghat',
    'আগ্রাবাদ', 'হালিশহর', 'পাহাড়তলী', 'পাঁচলাইশ', 'বহদ্দারহাট', 'নাসিরাবাদ', 'পতেঙ্গা', 'খুলশী', 'চান্দগাঁও', 'বাকলিয়া', 'অক্সিজেন', 'মুরাদপুর'],
  Gazipur: ['tongi', 'board bazar', 'joydebpur', 'gazipura', 'konabari', 'kashimpur', 'salna',
    'টঙ্গী', 'জয়দেবপুর', 'বোর্ড বাজার', 'কোনাবাড়ী', 'কাশিমপুর'],
  Narayanganj: ['fatullah', 'siddhirganj', 'chashara', 'bhuigarh', 'kanchpur', 'shimrail', 'madanpur', 'ফতুল্লা', 'সিদ্ধিরগঞ্জ', 'চাষাড়া'],
  Sylhet: ['zindabazar', 'amberkhana', 'subidbazar', 'uposhohor', 'tilagor', 'bondor bazar', 'chowhatta', 'akhalia', 'mirabazar', 'জিন্দাবাজার', 'আম্বরখানা'],
  Khulna: ['sonadanga', 'khalishpur', 'boyra', 'gollamari', 'shibbari', 'moilapota', 'সোনাডাঙ্গা', 'খালিশপুর'],
  Rajshahi: ['boalia', 'shaheb bazar', 'saheb bazar', 'talaimari', 'motihar', 'বোয়ালিয়া', 'সাহেব বাজার'],
  Cumilla: ['kandirpar', 'tomsom bridge', 'কান্দিরপাড়'],
  Bogura: ['satmatha', 'সাতমাথা'],
}

/** Words that, after a district's name, make it a place in another district ("Dhaka Road", "Comilla Para"). */
const NOT_DISTRICT_AFTER = new Set(['road', 'rd', 'lane', 'para', 'more', 'mor', 'bus', 'stand', 'counter', 'highway', 'market', 'plaza',
  'tower', 'house', 'bhaban', 'colony', 'gate', 'hotel', 'store', 'college', 'school', 'university', 'hospital', 'medical', 'bank', 'mansion',
  'রোড', 'পাড়া', 'মোড়', 'কলেজ', 'স্কুল', 'হাসপাতাল', 'মার্কেট'])

/** Single words that are also place names but say nothing about where an address is. */
const STOP = new Set(['sadar', 'north', 'south', 'east', 'west', 'char', 'bazar', 'para', 'nagar', 'road', 'market', 'station', 'model',
  'city', 'town', 'union', 'school', 'college', 'hospital', 'house', 'mosque', 'masjid', 'bridge', 'more', 'ghat', 'colony', 'block',
  'sector', 'lane', 'area', 'thana', 'police', 'airport', 'port', 'asia', 'master', 'madina', 'medina', 'islam', 'rahman', 'hossain',
  'সদর', 'উত্তর', 'দক্ষিণ', 'পূর্ব', 'পশ্চিম', 'বাজার', 'পাড়া', 'রোড', 'গ্রাম', 'চর', 'হাট', 'ঘাট', 'থানা', 'মসজিদ'])

const fold = (s: string) => s.toLowerCase().normalize('NFC').replace(/[’'`.]/g, '').replace(/[^a-z0-9ঀ-৿]+/g, ' ')
  .replace(/gonj/g, 'ganj').replace(/nogor/g, 'nagar').replace(/bazaar/g, 'bazar').replace(/\s+/g, ' ').trim()

const title = (s: string) => s.replace(/(^|\s)([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())

type Tier = 4 | 3 | 2 | 1 // district, city area, upazila, union
interface Entry { district: string; tier: Tier; place: string | null }

let index: Map<string, Entry> | null = null
let longest = 1

/** Every name → its district. Where a name is in more than one district, the most specific kind wins (a city area over
 * an upazila over a union); a name still shared by two districts of the same kind is left out. */
function buildIndex(): Map<string, Entry> {
  const all = new Map<string, Entry[]>()
  const add = (name: string, e: Entry) => {
    const k = fold(name)
    if (!k || (!k.includes(' ') && STOP.has(k))) return
    const list = all.get(k) ?? all.set(k, []).get(k)!
    list.push(e)
  }
  for (const [district, aliases] of Object.entries(DISTRICT_ALIASES)) for (const a of [district, ...aliases]) add(a, { district, tier: 4, place: null })
  for (const [district, areas] of Object.entries(CITY_AREAS)) {
    for (const a of areas) { const [name, upazila] = a.split(':'); add(name, { district, tier: 3, place: upazila ?? title(name) }) }
  }
  for (const [name, bn, district] of UPAZILAS) { add(name, { district, tier: 2, place: name }); if (bn) add(bn, { district, tier: 2, place: name }) }
  for (const [name, bn, up] of UNIONS) {
    const [upName, , district] = UPAZILAS[up]
    if (name) add(name, { district, tier: 1, place: upName })
    if (bn) add(bn, { district, tier: 1, place: upName })
  }
  const out = new Map<string, Entry>()
  for (const [k, list] of all) {
    const top = Math.max(...list.map((e) => e.tier))
    const best = list.filter((e) => e.tier === top)
    if (new Set(best.map((e) => e.district)).size !== 1) continue
    out.set(k, best[0])
    longest = Math.max(longest, k.split(' ').length)
  }
  return out
}

/** Bangla words often carry a case ending ("সাভারে", "ঢাকার"): the word without it. */
const banglaStem = (w: string) => /[ঀ-৿]/.test(w) ? w.replace(/(তে|ে|র|য়|এ)$/u, '') : w

export interface PlaceGuess {
  /** The district, as Fullfilio's delivery list names it (Dhaka, Chattogram, Cox's Bazar, …). */
  district: string
  /** The upazila or city area the address names (Savar, Mirpur), or null when only the district is written. */
  place: string | null
  /** How it was found. */
  via: 'district' | 'area' | 'upazila' | 'union'
}

const VIA: Record<Tier, PlaceGuess['via']> = { 4: 'district', 3: 'area', 2: 'upazila', 1: 'union' }
const WEIGHT: Record<Tier, number> = { 4: 0, 3: 8, 2: 6, 1: 2 }

/**
 * The district an address is in, or null when it names no place we know. A district written in the address wins
 * (the last one, as addresses end with it); otherwise the places it names vote, a city area or upazila counting more
 * than a union, and a tie goes to the place written last.
 */
export function placeFromAddress(text: string | null | undefined): PlaceGuess | null {
  const words = fold(text ?? '').split(' ').filter(Boolean)
  if (!words.length) return null
  index ??= buildIndex()
  const found: Array<Entry & { at: number }> = []
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(longest, words.length - i); n >= 1; n--) {
      const key = words.slice(i, i + n).join(' ')
      const e = index.get(key) ?? (n === 1 ? index.get(banglaStem(key)) : undefined)
      if (!e) continue
      if (e.tier === 4 && NOT_DISTRICT_AFTER.has(words[i + n] ?? '')) break
      found.push({ ...e, at: i })
      i += n - 1
      break
    }
  }
  if (!found.length) return null

  const named = found.filter((e) => e.tier === 4)
  if (named.length) {
    const district = named[named.length - 1].district
    const place = [...found].reverse().find((e) => e.tier < 4 && e.district === district)
    return { district, place: place?.place ?? null, via: 'district' }
  }
  const score = new Map<string, { points: number; last: number }>()
  for (const e of found) {
    const s = score.get(e.district) ?? { points: 0, last: -1 }
    score.set(e.district, { points: s.points + WEIGHT[e.tier], last: Math.max(s.last, e.at) })
  }
  const [district] = [...score.entries()].sort((a, b) => b[1].points - a[1].points || b[1].last - a[1].last)[0]
  const mine = found.filter((e) => e.district === district)
  const best = mine.reduce((a, b) => (b.tier > a.tier || (b.tier === a.tier && b.at > a.at) ? b : a))
  return { district, place: best.place, via: VIA[best.tier] }
}

/** A district's names for matching a courier's own list (Chattogram ↔ Chittagong): the name first, then its spellings. */
export function districtAliases(district: string): string[] {
  const canon = Object.keys(DISTRICT_ALIASES).find((d) => fold(d) === fold(district)
    || DISTRICT_ALIASES[d].some((a) => fold(a) === fold(district)))
  const names = [district, ...(canon ? [canon, ...DISTRICT_ALIASES[canon].filter((a) => !/[ঀ-৿]/.test(a))] : [])]
  return names.filter((n, i) => names.findIndex((m) => fold(m) === fold(n)) === i)
}

/** The row whose name is written in the text (the longest one, so "Mirpur 10" beats "Mirpur"), or undefined. */
export function findNameInText<T>(rows: readonly T[], name: (row: T) => string, text: string | null | undefined): T | undefined {
  const t = ` ${fold(text ?? '')} `
  if (t.trim() === '') return undefined
  let best: { row: T; len: number } | undefined
  for (const row of rows) {
    const n = fold(name(row))
    if (n.length < 3 || (!n.includes(' ') && STOP.has(n))) continue
    if (t.includes(` ${n} `) && (!best || n.length > best.len)) best = { row, len: n.length }
  }
  return best?.row
}
