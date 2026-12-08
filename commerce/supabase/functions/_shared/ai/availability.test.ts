import { describe, expect, it } from 'vitest'
import {
  browseCard, browseMemory, browsePage, budgetIn, closingFor, closingText, DEFAULT_SHOW, featureOf, inStockFor, leftText, listPrice, matchingHits,
  moreText, namedIn, narrowed, noMatchText, notShown, outOfStockFor, priceOf, priceText, productQuestion, questionOf, showProducts, styled, withoutListedProducts,
} from './availability.ts'
import type { CatalogHit } from './types.ts'

// Which products answer a question about a kind of product, and how they are written. What the customer wants is the AI
// model's to understand; the fixed reading of their words here ("ring ache?", "600 er moddhe") is used on the kind the
// model names ("silver ring") and, by itself, only when every AI model is down.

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

  it('a line when there are more than one answer shows', () => {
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
  })

  it('a price in a colour line (on sale, the old price too), and which one to order', () => {
    expect(listPrice({ price_min: 690, price_max: 690, compare_at: 850 }, 'BN')).toBe('৳৬৯০ (আগের দাম ৳৮৫০)')
    expect(listPrice({ price_min: 690, price_max: 690, compare_at: 850 }, 'EN')).toBe('৳690 (was ৳850)')
    expect(closingText('EN', 3)).toBe('Which one would you like to order?')
    expect(closingText('BANGLISH', 1)).toBe('Eta order korte chan?')
  })

  it('the closing names the kind, as in the owner\'s video: "Which bracelet would you like to order?"', () => {
    const bracelet = productQuestion(['bracelet dekhao'])!
    expect(closingFor(bracelet, 'EN', 4)).toBe('Which bracelet would you like to order?')
    expect(closingFor(bracelet, 'BANGLISH', 4)).toBe('Kon bracelet ta order korte chan?')
    expect(closingFor(productQuestion(['আংটি আছে?'])!, 'BN', 3)).toBe('কোন আংটিটা অর্ডার করতে চান?')
    expect(closingFor(bracelet, 'BANGLISH', 1)).toBe('Eta order korte chan?')
    expect(closingFor(productQuestion(['all product pic and price'])!, 'EN', 9)).toBe('Which product would you like to order?')
  })

  it('"all product pic and price", "ki ki product ache?", "সব প্রোডাক্ট দেখান", "collection ta dekhan": every product of the shop', () => {
    for (const text of ['all product pic and price', 'Apnader ki ki product ache?', 'সব প্রোডাক্ট দেখান', 'collection ta dekhan', 'sob item er dam koto', 'product list din']) {
      expect(productQuestion([text]), text).toMatchObject({ all: true, kind: null, query: '' })
    }
    // A kind named: that kind, not every product; another topic or one product: not this.
    expect(productQuestion(['sob bracelet dekhan'])).toMatchObject({ kind: 'Bracelet' })
    expect(productQuestion(['ei product ta ache?'])).toBeNull()
    expect(productQuestion(['sob product e ki free delivery?'])).toBeNull()
    // Every product: all the hits, in stock first; "1000 er moddhe?" next keeps to every product.
    const all = productQuestion(['all product pic and price'])!
    expect(matchingHits([hit('Old Ring', 500, { in_stock: false }), hit('Moon Ring', 1250), hit('Silk Saree', 2200)], all).map((h) => h.name)).toEqual(['Moon Ring', 'Silk Saree', 'Old Ring'])
    const memory = browseMemory(all, new Date('2026-12-08T10:00:00Z'))
    expect(productQuestion(['1000 er moddhe?'], memory, new Date('2026-12-08T10:05:00Z'))).toMatchObject({ all: true, max: 1000, followUp: true })
  })

  it('a product as the video shows it: its name, its price (each colour with its price), its main feature, its link; out of stock marked', () => {
    const ring = { ...hit('Ancient Ring', [1250, 1450]), image_url: 'https://cdn.shopify.com/ring.png', link: 'https://sonar.example/product/ancient-ring' }
    const detail = { product_id: ring.product_id, name: 'Ancient Ring', description: '925 sterling silver, tarnish free.', images: ['https://cdn.shopify.com/ring.png'], variants: [
      { variant_id: 'v1', title: 'Silver / 7', color: 'Silver', size: '7', price: 1250, in_stock: true },
      { variant_id: 'v2', title: 'Silver / 8', color: 'Silver', size: '8', price: 1250, in_stock: true },
      { variant_id: 'v3', title: 'Gold / 7', color: 'Gold', size: '7', price: 1450, in_stock: false },
    ] }
    expect(browseCard(ring, detail, 'BANGLISH')).toEqual({ product_id: ring.product_id, title: 'Ancient Ring', subtitle: '• Silver: ৳1,250\n• Gold: ৳1,450 (ekhon stock e nei)',
      image_url: 'https://cdn.shopify.com/ring.png', url: 'https://sonar.example/product/ancient-ring', feature: '925 sterling silver · Tarnish free' })
    // One colour: the price as before; out of stock: said instead of the price (with a preorder when the shop opened it).
    expect(browseCard(hit('Moon Ring', 990), null, 'EN').subtitle).toBe('Price ৳990')
    expect(browseCard(hit('Old Ring', 500, { in_stock: false }), null, 'BANGLISH').subtitle).toBe('Ekhon stock e nei')
    expect(browseCard(hit('Old Ring', 500, { in_stock: false }), { ...detail, variants: [], pre_order: true }, 'BN').subtitle).toBe('এখন স্টকে নেই, প্রিঅর্ডার করা যাবে')
    expect(outOfStockFor([hit('Old Ring', 500, { in_stock: false }), hit('Moon Ring', 1250)], productQuestion(['ring ache?'])!).map((h) => h.name)).toEqual(['Old Ring'])
  })

  it('the products a reply named, in its order', () => {
    const brief = [{ product_id: 'p1', name: 'Moon Ring', image_url: null }, { product_id: 'p2', name: 'Four Leaf Clover Bracelet Black', image_url: null }, { product_id: 'p3', name: 'Star Ring', image_url: null }]
    expect(namedIn('• Four Leaf Clover Bracelet Black, ৳409\n• Moon Ring, ৳1,250', brief).map((p) => p.product_id)).toEqual(['p2', 'p1'])
  })
})

describe('how a shop shows its products (AI assistant → Settings → Showing products)', () => {
  const kind = productQuestion(['bracelet ache?'])!
  const nine = [...Array.from({ length: 7 }, (_, i) => hit(`Bracelet ${i + 1}`, 300 + i)), hit('Old Bracelet A', 200, { in_stock: false }), hit('Old Bracelet B', 210, { in_stock: false })]

  it('nothing saved: all of them, each with its feature and link, those out of stock too; a saved choice is read back safely', () => {
    expect(showProducts(null)).toEqual(DEFAULT_SHOW)
    expect(showProducts(undefined)).toEqual({ show: 0, link: true, feature: true, out_of_stock: true })
    expect(showProducts({ show: 5, link: false })).toEqual({ show: 5, link: false, feature: true, out_of_stock: true })
    // A number that is not one of the choices means all.
    expect(showProducts({ show: 7, feature: false, out_of_stock: false })).toEqual({ show: 0, link: true, feature: false, out_of_stock: false })
    expect(showProducts('junk')).toEqual(DEFAULT_SHOW)
  })

  it('all of them: in stock first, then those out of stock; nothing left', () => {
    const page = browsePage(kind, nine, false, DEFAULT_SHOW)
    expect(page.shown.map((h) => h.name)).toEqual([...nine.slice(0, 7).map((h) => h.name), 'Old Bracelet A', 'Old Bracelet B'])
    expect(page).toMatchObject({ left: 0, total: 9, seen: 9, capped: false })
    // Those out of stock stay out when the shop says so, and when none is in stock at all.
    expect(browsePage(kind, nine, false, { ...DEFAULT_SHOW, out_of_stock: false }).shown).toHaveLength(7)
    expect(browsePage(kind, nine.slice(7), false, DEFAULT_SHOW).shown).toEqual([])
  })

  it('a few at a time: the first ones and how many are left; the next call leaves out the ones already shown', () => {
    const opts = { ...DEFAULT_SHOW, show: 5 }
    const first = browsePage(kind, nine, false, opts)
    expect(first.shown.map((h) => h.name)).toEqual(['Bracelet 1', 'Bracelet 2', 'Bracelet 3', 'Bracelet 4', 'Bracelet 5'])
    expect(first).toMatchObject({ left: 4, total: 9, seen: 5 })
    const memory = browseMemory(kind, new Date('2026-12-08T10:00:00Z'), false, { shown: first.shown.map((h) => h.product_id), left: first.left })
    expect(memory).toMatchObject({ kind: 'Bracelet', left: 4 })
    expect(memory.shown).toHaveLength(5)
    // The remembered question gives the next ones, to the last.
    const next = browsePage(questionOf(memory), nine, false, opts, memory.shown)
    expect(next.shown.map((h) => h.name)).toEqual(['Bracelet 6', 'Bracelet 7', 'Old Bracelet A', 'Old Bracelet B'])
    expect(next).toMatchObject({ left: 0, seen: 9 })
    expect(browsePage(kind, nine, false, opts, nine.map((h) => h.product_id)).shown).toEqual([])
  })

  it('the customer wrote while products were still on their way: those count as not shown, and "more" brings them', () => {
    const all = browsePage(kind, nine, false, DEFAULT_SHOW)
    const memory = { browse: browseMemory(kind, new Date('2026-12-08T10:00:00Z'), false, { shown: all.shown.map((h) => h.product_id), left: 0 }) }
    // Three had gone when the customer wrote; the six after them were not sent.
    const waiting = all.shown.slice(3).map((h) => h.product_id)
    const cut = notShown(memory, waiting)
    expect(cut.browse).toMatchObject({ kind: 'Bracelet', left: 6, cut: true })
    expect(cut.browse!.shown).toEqual(all.shown.slice(0, 3).map((h) => h.product_id))
    // "More" of the remembered question: exactly the ones that did not go, in their order.
    const next = browsePage(questionOf(cut.browse!), nine, false, DEFAULT_SHOW, cut.browse!.shown)
    expect(next.shown.map((h) => h.product_id)).toEqual(waiting)
    expect(next.left).toBe(0)
    // Nothing waiting, products of another list, or no list at all: nothing changes.
    expect(notShown(memory, [])).toBe(memory)
    expect(notShown(memory, ['p-something-else'])).toBe(memory)
    expect(notShown({}, waiting)).toEqual({})
    // The memory handed in is not changed.
    expect(memory.browse.shown).toHaveLength(9)
  })

  it('how many are left, in the customer\'s language', () => {
    expect(leftText(6, 'BANGLISH')).toBe('Aro 6 ta ache. Dekhte chaile bolun.')
    expect(leftText(12, 'BN')).toBe('আরও ১২টি আছে। দেখতে চাইলে বলুন।')
    expect(leftText(6, 'EN')).toBe('There are 6 more. Just say if you would like to see them.')
    expect(leftText(1, 'EN')).toBe('There is 1 more. Just say if you would like to see it.')
  })

  it('a product message without its link or its feature when the shop turned them off', () => {
    const card = { product_id: 'p1', title: 'Moon Ring', subtitle: 'Dam ৳1,250', image_url: 'https://cdn.example/moon.jpg', url: 'https://shop.example/moon', feature: 'Sterling silver' }
    expect(styled(card, DEFAULT_SHOW)).toEqual(card)
    expect(styled(card, { ...DEFAULT_SHOW, link: false })).toEqual({ ...card, url: null })
    expect(styled(card, { ...DEFAULT_SHOW, feature: false })).toEqual({ ...card, feature: null })
  })
})
