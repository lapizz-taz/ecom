import { describe, expect, it } from 'vitest'
import {
  asksForPhotos, browseMemory, budgetIn, closingText, featureOf, inStockFor, leadFrom, leadText, listPrice, listText, matchingHits, mentionsProducts, moreText, namedIn, narrowed,
  noMatchText, priceOf, priceText, productCards, productQuestion, saysNone, withoutListedProducts,
} from './availability.ts'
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
    'Ancient Ring nibo',
    'silver ta nibo',
    'eta nibo',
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

  it('"bracelet nibo" (a kind they want, no product named yet) shows them all, the owner\'s way (8 Dec 2026)', () => {
    expect(productQuestion(['bracelet nibo'])).toMatchObject({ kind: 'Bracelet', specific: false })
    expect(productQuestion(['ami ekta ring nibo'])).toMatchObject({ kind: 'Ring' })
    expect(productQuestion(['ekta silver bracelet kinbo'])).toMatchObject({ kind: 'Bracelet', extra: ['silver'] })
    expect(productQuestion(['ব্রেসলেট নিবো'])).toMatchObject({ kind: 'Bracelet' })
    expect(productQuestion(['bracelet nebo 1000 er moddhe'])).toMatchObject({ kind: 'Bracelet', max: 1000 })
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

describe('a product\'s main feature, from its own words (the owner: "gold plated stainless steel", a must)', () => {
  it('the material first, then what customers ask about, at most three; nothing made up', () => {
    expect(featureOf({ name: 'Four Leaf Clover Bracelet White', description: '<p>18K gold plated stainless steel. Tarnish free and waterproof.</p>' }))
      .toBe('18K gold plated stainless steel · Tarnish free · Waterproof')
    expect(featureOf({ name: 'Moon Ring', description: 'Made of 925 sterling silver, adjustable size' })).toBe('925 sterling silver · Adjustable')
    expect(featureOf({ name: 'Leaf Studs', description: 'Gold-plated brass with cubic zirconia stones' })).toBe('Gold plated brass · Zirconia stones')
    expect(featureOf({ name: 'Chain', description: 'স্টেইনলেস স্টিলের চেইন, গোল্ড প্লেটেড, রং যাবে না' })).toBe('Gold plated stainless steel · Tarnish free')
    expect(featureOf({ name: 'Silk Scarf', description: 'Soft and light, for every day' })).toBe('')
    expect(featureOf(null)).toBe('')
  })
})

describe('the products as cards, with the selling price', () => {
  it('each card has the photo, the name, the price the customer pays and the store\'s page; every one of the kind, up to twenty', () => {
    const list = Array.from({ length: 24 }, (_, n) => hit(`Bracelet ${n + 1}`, 500 + n * 10, { image_url: `https://cdn.example.com/b${n}.jpg`, link: `https://shop.example.com/b${n}` }))
    const cards = productCards(list, 'BN')
    expect(cards).toHaveLength(20)
    expect(cards[0]).toEqual({ product_id: 'p-bracelet-1', title: 'Bracelet 1', subtitle: 'দাম ৳৫০০', image_url: 'https://cdn.example.com/b0.jpg', url: 'https://shop.example.com/b0' })
    // No website: no page to open.
    expect(productCards([hit('Moon Ring', 1250)], 'EN')[0]).toMatchObject({ subtitle: 'Price ৳1,250', image_url: null, url: null })
  })

  it('on sale: the old selling price and the price now; otherwise the price alone', () => {
    expect(priceText(hit('Moon Ring', 690, { compare_at: 850 }), 'BN')).toBe('আগের দাম ৳৮৫০, এখন মাত্র ৳৬৯০')
    expect(priceText(hit('Moon Ring', 690, { compare_at: 850 }), 'BANGLISH')).toBe('Ager dam ৳850, ekhon matro ৳690')
    expect(priceText(hit('Moon Ring', 690, { compare_at: 850 }), 'EN')).toBe('Was ৳850, now only ৳690')
    expect(priceText(hit('Moon Ring', 690), 'BN')).toBe('দাম ৳৬৯০')
    // An old price at or under the price is no sale.
    expect(priceText(hit('Moon Ring', 690, { compare_at: 690 }), 'EN')).toBe('Price ৳690')
    // Sizes at different prices: the range in words (no dash).
    expect(priceText(hit('Moon Ring', [1250, 1450]), 'BANGLISH')).toBe('Dam ৳1,250 theke ৳1,450')
  })

  it('a price range in words when its sizes or colours cost differently', () => {
    expect(priceOf(hit('Moon Ring', [1250, 1450]))).toBe('৳1,250 to ৳1,450')
    expect(priceOf(hit('Moon Ring', [1250, 1450]), 'BN')).toBe('৳১,২৫০ থেকে ৳১,৪৫০')
    expect(priceOf(hit('Moon Ring', 1250), 'BN')).toBe('৳১,২৫০')
  })

  it('"জি, আছে।" before the cards, and a line when there are more than the cards show', () => {
    expect(leadText('BN')).toBe('জি, আছে।')
    expect(leadText('BANGLISH')).toBe('Ji, ache.')
    expect(leadText('EN')).toBe('Yes, we have them.')
    expect(moreText('BN')).toContain('আরও আছে')
  })

  it('the model\'s own list of them leaves the reply (they go as cards); the rest of what it wrote stays', () => {
    const list = [hit('Moon Ring', 1250), hit('Clover Ring', 990)]
    expect(withoutListedProducts('Ji apu, ache!\n• Moon Ring: ৳1,250\n• Clover Ring: ৳990\nKon ta nite chan?', list)).toBe('Ji apu, ache!\nKon ta nite chan?')
    expect(withoutListedProducts('1. Moon Ring ৳1250\n2. Clover Ring ৳990', list)).toBe('')
    expect(withoutListedProducts('Ji ache. Delivery Dhakar moddhe ৳60.', list)).toBe('Ji ache. Delivery Dhakar moddhe ৳60.')
  })
})

describe('what the customer wants: a colour, a budget, and what they asked before', () => {
  it.each([
    ['Silver bracelet আছে ৬০০ টাকার মধ্যে?', null, 600],
    ['600 er moddhe ache?', null, 600],
    ['600 takar moddhe', null, 600],
    ['under 600', null, 600],
    ['budget 1500', null, 1500],
    ['1000 er upore', 1000, null],
    ['500-800 er moddhe', 500, 800],
    ['৫০০ থেকে ৮০০', 500, 800],
  ])('%s → from %s up to %s', (text, min, max) => {
    expect(budgetIn(text)).toEqual({ min, max })
  })

  it('no budget in an order quantity, a phone number or a size', () => {
    expect(budgetIn('2 ta nibo')).toBeNull()
    expect(budgetIn('01711000701')).toBeNull()
    expect(budgetIn('size 7')).toBeNull()
  })

  it('"Silver bracelet আছে ৬০০ টাকার মধ্যে?": silver bracelets within ৳600 only', () => {
    const q = productQuestion(['Silver bracelet আছে ৬০০ টাকার মধ্যে?'])!
    expect(q.kind).toBe('Bracelet')
    expect(q.extra).toEqual(['silver'])
    expect(q.max).toBe(600)
    const hits = [
      hit('Silver Chain Bracelet', 550), hit('Silver Cuff Bracelet', 750), hit('Gold Bracelet', 450), hit('Silver Bead Bracelet', [400, 650]),
      hit('Silver Charm Bracelet', 300, { in_stock: false }),
    ]
    expect(inStockFor(matchingHits(hits, q), q).map((h) => h.name)).toEqual(['Silver Chain Bracelet', 'Silver Bead Bracelet'])
  })

  it('a follow-up keeps what they asked before: "600 er moddhe?" after silver bracelets', () => {
    const now = new Date('2026-12-07T08:00:00Z')
    const first = productQuestion(['silver bracelet ache?'], null, now)!
    const memory = browseMemory(first, now)
    const next = productQuestion(['600 er moddhe?'], memory, new Date('2026-12-07T08:05:00Z'))!
    expect(next).toMatchObject({ kind: 'Bracelet', extra: ['silver'], max: 600, followUp: true })
    // A colour changes the colour and keeps the budget.
    const gold = productQuestion(['gold gula?'], browseMemory(next, now), new Date('2026-12-07T08:06:00Z'))!
    expect(gold).toMatchObject({ kind: 'Bracelet', extra: ['gold'], max: 600 })
    // A day later it is a new chat.
    expect(productQuestion(['600 er moddhe?'], memory, new Date('2026-12-08T09:00:00Z'))).toBeNull()
    // Not a follow-up: an order, an address, a thank you.
    expect(productQuestion(['ok thanks'], memory, now)).toBeNull()
    expect(productQuestion(['House 12, Road 5, Mirpur'], memory, now)).toBeNull()
  })

  it('no match: says so in the customer\'s language and asks whether to show others; yes shows the kind without the limits', () => {
    const now = new Date('2026-12-07T08:00:00Z')
    const q = productQuestion(['Silver bracelet আছে ৬০০ টাকার মধ্যে?'], null, now)!
    expect(narrowed(q, [hit('Silver Cuff Bracelet', 750)])).toBe(true)
    expect(noMatchText(q, 'BN')).toBe('দুঃখিত, ৳৬০০ এর মধ্যে silver ব্রেসলেট এখন নেই। অন্য ব্রেসলেট দেখতে চান?')
    expect(noMatchText(q, 'EN')).toBe('Sorry, we do not have silver bracelets under ৳600 right now. Would you like to see other bracelets?')
    const yes = productQuestion(['জি, দেখান'], browseMemory(q, now, true), new Date('2026-12-07T08:01:00Z'))!
    expect(yes).toMatchObject({ kind: 'Bracelet', extra: [], min: null, max: null })
  })
})

describe('reading the reply', () => {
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

describe('asking to see them (8 Dec 2026): "akta bracelet chai", "dekhan", "pic of all"', () => {
  const at = new Date('2026-12-08T09:20:00Z')
  const browse = { query: 'bracelet', kind: 'Bracelet', words: ['bracelet'], extra: [], min: null, max: null, at: '2026-12-08T09:18:00Z' }

  it('want, show and picture words ask about the kind, like "ache?"', () => {
    for (const t of ['Yes akta bracelet chai ami', 'bracelet dekhan', 'show me bracelets', 'bracelet er pic den', 'ব্রেসলেট চাই', 'i want a bracelet', 'bracelet lagbe']) {
      expect(productQuestion([t])?.kind, t).toBe('Bracelet')
    }
    expect(productQuestion(['bracelet er pic den'])?.photos).toBe(true)
    expect(productQuestion(['Yes akta bracelet chai ami'])).toMatchObject({ query: 'bracelet', extra: [] })
  })

  it('not about a kind: ordering, sizes, the delivery charge, a number', () => {
    for (const t of ['ami order korte chai', 'amar size 7 lagbe', 'delivery charge koto lagbe?', 'ami 2 ta chai', 'ata ase?', 'Ancient Ring silver size 7 nibo']) {
      expect(productQuestion([t]), t).toBeNull()
    }
  })

  it('"Pic of all" after a list: the photos of the same kind with the same preferences; "eta r pic den" is about one product', () => {
    expect(productQuestion(['Pic of all'], browse, at)).toMatchObject({ kind: 'Bracelet', followUp: true, photos: true })
    expect(productQuestion(['chobi gula den'], { ...browse, extra: ['silver'], max: 600 }, at)).toMatchObject({ extra: ['silver'], max: 600, photos: true })
    expect(productQuestion(['ছবি দিন'], browse, at)?.photos).toBe(true)
    expect(productQuestion(['eta r pic den'], browse, at)).toBeNull()
    expect(productQuestion(['Pic of all'], { ...browse, at: '2026-12-06T09:00:00Z' }, at)).toBeNull()
    expect(asksForPhotos('Pic of all')).toBe(true)
    expect(asksForPhotos('price koto?')).toBe(false)
  })

  it('the list: each name with its price (on sale, the old price too), then which one to confirm', () => {
    expect(listText([hit('Four Leaf Clover Bracelet Black', 409), hit('Moon Ring', [1250, 1450])], 'BANGLISH')).toBe('• Four Leaf Clover Bracelet Black: ৳409\n• Moon Ring: ৳1,250 theke ৳1,450')
    expect(listPrice({ price_min: 690, price_max: 690, compare_at: 850 }, 'BN')).toBe('৳৬৯০ (আগের দাম ৳৮৫০)')
    expect(listPrice({ price_min: 690, price_max: 690, compare_at: 850 }, 'EN')).toBe('৳690 (was ৳850)')
    expect(closingText('EN', 3)).toBe('Which one would you like to confirm?')
    expect(closingText('BANGLISH', 1)).toBe('Eta confirm korte chan?')
    expect(leadFrom('Ji, amader kachhe kichu sundor bracelet ache!\n• Moon Ring, ৳1,250\nKonta pochondo?', [hit('Moon Ring', 1250)], 'BANGLISH')).toBe('Ji, amader kachhe kichu sundor bracelet ache!')
    expect(leadFrom('Konta pochondo hoyeche?', [], 'BN')).toBe('জি, আছে।')
  })

  it('the products a reply named, in its order', () => {
    const brief = [{ product_id: 'p1', name: 'Moon Ring', image_url: null }, { product_id: 'p2', name: 'Four Leaf Clover Bracelet Black', image_url: null }, { product_id: 'p3', name: 'Star Ring', image_url: null }]
    expect(namedIn('• Four Leaf Clover Bracelet Black, ৳409\n• Moon Ring, ৳1,250', brief).map((p) => p.product_id)).toEqual(['p2', 'p1'])
  })
})
