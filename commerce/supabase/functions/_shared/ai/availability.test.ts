import { describe, expect, it } from 'vitest'
import { availableText, inStockFor, matchingHits, mentionsProducts, priceOf, productLines, productQuestion, saysNone } from './availability.ts'
import type { CatalogHit } from './types.ts'

// "Ring ache?": which messages ask whether the shop has a kind of product, which products answer it, and the lines
// with their names and prices.

const hit = (name: string, price: number | [number, number], over: Partial<CatalogHit> = {}): CatalogHit => ({
  product_id: `p-${name.toLowerCase().replace(/\W+/g, '-')}`, name, category: null,
  price_min: Array.isArray(price) ? price[0] : price, price_max: Array.isArray(price) ? price[1] : price, in_stock: true, variants: 1, image_url: null, ...over,
})

describe('productQuestion: asking whether the shop has a kind of product', () => {
  it.each([
    ['ring ache?', 'Ring', 'ring'],
    ['Ring ase apu?', 'Ring', 'ring'],
    ['angti ase?', 'Ring', 'ring angti'],
    ['আংটি আছে?', 'Ring', 'ring আংটি'],
    ['আংটির দাম কত?', 'Ring', 'ring আংটি'],
    ['do you have rings?', 'Ring', 'ring rings'],
    ['ring er dam koto?', 'Ring', 'ring'],
    ['ring koto taka?', 'Ring', 'ring'],
    ['আংটি কত টাকা?', 'Ring', 'ring আংটি'],
    ['Ring er price koto vai', 'Ring', 'ring'],
    ['earring ache?', 'Earring', 'earring'],
    ['ear ring available?', 'Earring', 'earring ear ring'],
    ['kaner dul ache?', 'Earring', 'earring kaner dul'],
    ['smart watch ache?', 'Smart watch', 'smart watch'],
    // "light" is a kind of its own (lights), so it does not narrow the rings.
    ['light weight ring ache?', 'Ring', 'ring weight'],
    ['silver ring ache?', 'Ring', 'ring silver'],
    ['apnader kache kono saree ache?', 'Saree', 'saree'],
    ['red color er saree ache?', 'Saree', 'saree red'],
    ['জুতা পাওয়া যাবে?', 'Shoe', 'shoe জুতা'],
    ['payel ache apu?', 'Anklet', 'anklet payel'],
  ])('%s → %s (search "%s")', (text, kind, query) => {
    const q = productQuestion([text])
    expect(q?.kind).toBe(kind)
    expect(q?.query).toBe(query)
    expect(q?.specific).toBe(false)
  })

  it('a kind it does not know is searched with the customer\'s own words', () => {
    expect(productQuestion(['tasbih ache?'])).toMatchObject({ kind: null, query: 'tasbih' })
    expect(productQuestion(['তসবিহ আছে?'])).toMatchObject({ kind: null, query: 'তসবিহ' })
  })

  it('"ring ta ache?" points at the ring of the chat', () => {
    expect(productQuestion(['ring ta ache?'])).toMatchObject({ kind: 'Ring', specific: true })
    expect(productQuestion(['আংটিটা আছে?'])).toMatchObject({ kind: 'Ring', specific: true })
    expect(productQuestion(['ring gula ache?'])).toMatchObject({ kind: 'Ring', specific: false })
  })

  it.each([
    'delivery charge koto?',
    'cash on delivery ache?',
    'size 7 ache?',
    'ring er size 7 ache?',
    'etar dam koto?',
    'eta ache?',
    'kobe pabo?',
    'order korte chai',
    'ami ekta ring nibo',
    'ki ki ache?',
    'keu ache?',
    'black ache?',
    'silver ta ache?',
    'XL ache?',
    'offer ache?',
    'ring er sathe box ase?',
    'apnader showroom kothay ache?',
    'bkash e payment kora jabe?',
    'আপনাদের দোকান কোথায় আছে?',
    'হ্যালো',
    'ji thik ache',
    'accha thik ache apu',
    'onek sundor ache',
    'ঠিক আছে',
    'admin ache?',
    'last price koto?',
    'kono manush ache?',
    'eta koto taka?',
    'Payel apu ache?',
    'নূপুর আপু আছেন?',
  ])('not a question about a kind of product: %s', (text) => {
    expect(productQuestion([text])).toBeNull()
  })

  it('the newest message that asks wins', () => {
    expect(productQuestion(['earring ache?', 'ok', 'ring ache?'])?.kind).toBe('Ring')
    expect(productQuestion(['ring ache?', 'delivery charge koto?'])?.kind).toBe('Ring')
  })
})

describe('matchingHits: only products of that kind', () => {
  const q = productQuestion(['ring ache?'])!

  it('drops earrings, nose rings and a ring box found by "ring" inside their names', () => {
    const hits = [hit('Pearl Earring', 650), hit('Moon Ring', [1250, 1450]), hit('Gold Nose Ring', 300), hit('Ear Ring Drop', 500), hit('Clover Ring', 990, { in_stock: false }), hit('Starring Bracelet', 700)]
    expect(matchingHits(hits, q).map((h) => h.name)).toEqual(['Moon Ring', 'Clover Ring'])
  })

  it('in stock first, keeping the search\'s order otherwise', () => {
    const hits = [hit('A Ring', 100, { in_stock: false }), hit('B Ring', 200), hit('C Ring', 300)]
    expect(matchingHits(hits, q).map((h) => h.name)).toEqual(['B Ring', 'C Ring', 'A Ring'])
  })

  it('a product of the shop\'s own Ring group counts, whatever its name; another group named by "silver" does not', () => {
    const map = [{ name: 'Ring', words: ['ring', 'angti', 'আংটি'] }, { name: 'Silver', words: ['silver'] }]
    const hits = [hit('Rose Gold Band', 1500, { group: 'Ring' }), hit('Silver Studs', 400, { group: 'Silver' })]
    expect(matchingHits(hits, productQuestion(['silver ring ache?'])!, map).map((h) => h.name)).toEqual(['Rose Gold Band'])
  })

  it('a category names the kind when the name does not', () => {
    expect(matchingHits([hit('Classic Gold', 2200, { category: 'Rings' })], q).map((h) => h.name)).toEqual(['Classic Gold'])
    expect(matchingHits([hit('Gold Ring', 2200, { category: 'Earrings & Rings' })], q).map((h) => h.name)).toEqual(['Gold Ring'])
  })

  it('"silver ring ache?": the silver ones first; only they are named in the answer', () => {
    const sq = productQuestion(['silver ring ache?'])!
    const m = matchingHits([hit('Gold Ring', 2200), hit('Silver Moon Ring', 1250), hit('Silver Leaf Ring', 1100, { in_stock: false })], sq)
    expect(m.map((h) => h.name)).toEqual(['Silver Moon Ring', 'Silver Leaf Ring', 'Gold Ring'])
    expect(inStockFor(m, sq).map((h) => h.name)).toEqual(['Silver Moon Ring'])
  })

  it('a word that narrows nothing is ignored: "ring ache naki?" names every ring in stock', () => {
    const nq = productQuestion(['ring ache naki?'])!
    const m = matchingHits([hit('Moon Ring', 1250), hit('Clover Ring', 990)], nq)
    expect(inStockFor(m, nq).map((h) => h.name)).toEqual(['Moon Ring', 'Clover Ring'])
    // "ring ace?" (a common spelling) asks too.
    expect(productQuestion(['ring ace?'])?.kind).toBe('Ring')
  })

  it('Bangla product names count for a Bangla question', () => {
    expect(matchingHits([hit('রুপার আংটি', 900)], productQuestion(['আংটি আছে?'])!).map((h) => h.name)).toEqual(['রুপার আংটি'])
  })
})

describe('the lines with names and prices', () => {
  it('one per line, at most five, then how many more', () => {
    const list = [1, 2, 3, 4, 5, 6, 7].map((n) => hit(`Ring ${n}`, 1000 + n * 100))
    expect(productLines(list, 'EN')).toBe('• Ring 1: ৳1,100\n• Ring 2: ৳1,200\n• Ring 3: ৳1,300\n• Ring 4: ৳1,400\n• Ring 5: ৳1,500\nand 2 more')
    expect(productLines(list, 'BANGLISH').split('\n').at(-1)).toBe('aro 2 ta ache')
    expect(productLines(list, 'BN').split('\n')[0]).toBe('• Ring 1: ৳১,১০০')
    expect(productLines(list, 'BN').split('\n').at(-1)).toBe('আরও ২টি আছে')
    // The search stopped at its limit: the true number is not known.
    expect(productLines(list, 'EN', { capped: true }).split('\n').at(-1)).toBe('and more')
    expect(productLines(list.slice(0, 2), 'EN')).toBe('• Ring 1: ৳1,100\n• Ring 2: ৳1,200')
  })

  it('a price range when its sizes or colours cost differently', () => {
    expect(priceOf(hit('Moon Ring', [1250, 1450]))).toBe('৳1,250–৳1,450')
    expect(priceOf(hit('Moon Ring', 1250), 'BN')).toBe('৳১,২৫০')
  })

  it('the whole answer when the model wrote none', () => {
    expect(availableText([hit('Moon Ring', 1250)], 'BANGLISH')).toBe('Ji, ache:\n• Moon Ring: ৳1,250\nKon ta nite chan?')
    expect(availableText([hit('Moon Ring', 1250)], 'EN')).toBe('Yes, we have these:\n• Moon Ring: ৳1,250\nWhich one would you like?')
  })

  it('a reply that already names them or gives a price is left alone', () => {
    const list = [hit('Moon Ring', 1250), hit('Clover Ring', 990)]
    expect(mentionsProducts('Ji apu, ache!', list)).toBe(false)
    expect(mentionsProducts('Ji, Moon Ring ache.', list)).toBe(true)
    expect(mentionsProducts('Ji ache, dam 1250 taka.', list)).toBe(true)
    expect(mentionsProducts('জি আছে, দাম ১,২৫০ টাকা', list)).toBe(true)
    expect(mentionsProducts('Ji ache: ৳990 theke shuru', list)).toBe(true)
  })

  it('a reply that says the shop has none', () => {
    expect(saysNone('Sorry apu, ring nai ekhon')).toBe(true)
    expect(saysNone('দুঃখিত, এখন আংটি নেই')).toBe(true)
    expect(saysNone('It is out of stock right now')).toBe(true)
    expect(saysNone('Ji apu, ache!')).toBe(false)
  })
})
