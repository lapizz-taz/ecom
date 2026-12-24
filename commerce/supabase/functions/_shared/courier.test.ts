import { describe, expect, it, vi } from 'vitest'
import { mapPathaoStatus, mapRedxStatus, matchByName, PathaoProvider, pathaoCodPercent, pathaoFinalPrice, RedxProvider, SteadfastProvider } from './courier/providers.ts'
import { buildCourierProvider, courierOptions, credentialHint, invalidCredentialFields, itemDescription, missingCredentialFields } from './courier/registry.ts'
import { parse, placeOrderSchema } from './schemas.ts'

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const request = {
  orderNumber: 'ISO-2001', recipientName: 'Karim', recipientPhone: '01811000000', recipientAddress: 'House 4, Road 7',
  district: 'Dhaka', area: 'Mirpur', codAmount: 1249.6, itemCount: 2,
}

describe('courier registry', () => {
  it('lists missing fields and masks credentials', () => {
    expect(missingCredentialFields('steadfast', { api_key: 'abc', secret_key: ' ' })).toEqual(['secret_key'])
    expect(missingCredentialFields('redx', { access_token: 't' })).toEqual([])
    expect(credentialHint('steadfast', { api_key: 'key-1234abcd' })).toBe('••••abcd')
    expect(buildCourierProvider('pathao', { client_id: 'c' }).code).toBe('pathao')
    expect(buildCourierProvider('something-else', {}).code).toBe('manual')
  })

  it('takes an optional account login, both parts or neither, and shows only a masked email', () => {
    expect(missingCredentialFields('steadfast', { api_key: 'a', secret_key: 'b' })).toEqual([])
    expect(missingCredentialFields('steadfast', { api_key: 'a', secret_key: 'b', panel_email: 'shop@x.com' })).toEqual(['panel_password'])
    expect(invalidCredentialFields('redx', { access_token: 't', panel_email: 'not-an-email', panel_password: 'p' })).toEqual(['account email'])
    expect(invalidCredentialFields('pathao', { username: 'owner@shop.com' })).toEqual([])
    const hint = credentialHint('steadfast', { api_key: 'key-1234abcd', panel_email: 'rahim@shop.com', panel_password: 'secret-pass' })
    expect(hint).toBe('••••abcd · ra•••@shop.com')
    expect(hint).not.toContain('secret-pass')
  })

  it('matches cities, zones and areas by name', () => {
    const rows = [{ n: 'Dhaka North' }, { n: 'Mirpur' }, { n: 'Mirpur DOHS' }]
    expect(matchByName(rows, (r) => r.n, 'mirpur')?.n).toBe('Mirpur')
    expect(matchByName(rows, (r) => r.n, 'Dhaka')?.n).toBe('Dhaka North')
    expect(matchByName(rows, (r) => r.n, '')).toBeUndefined()
  })
})

describe('Pathao courier provider', () => {
  it('maps statuses', () => {
    expect(mapPathaoStatus('Pickup Requested')).toBe('BOOKED')
    expect(mapPathaoStatus('Assigned for Delivery')).toBe('OUT_FOR_DELIVERY')
    expect(mapPathaoStatus('Delivered')).toBe('DELIVERED')
    expect(mapPathaoStatus('Paid Return')).toBe('RETURNED')
    expect(mapPathaoStatus('Mystery')).toBeNull()
  })

  it('signs in, resolves city and zone, then books the parcel', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'tok', expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({ data: { data: [{ city_id: 1, city_name: 'Dhaka' }, { city_id: 2, city_name: 'Chattogram' }] } }))
      .mockResolvedValueOnce(jsonResponse({ data: { data: [{ zone_id: 10, zone_name: 'Dhanmondi' }, { zone_id: 11, zone_name: 'Mirpur' }] } }))
      .mockResolvedValueOnce(jsonResponse({ data: { consignment_id: 'DL1234', order_status: 'Pending', delivery_fee: 60 } }))
    const pathao = new PathaoProvider({ clientId: 'cid-unique-1', clientSecret: 's', username: 'u@x.com', password: 'p', storeId: '777' }, fetchFn)
    const created = await pathao.createShipment(request)
    expect(created).toMatchObject({ consignmentId: 'DL1234', trackingNumber: 'DL1234', status: 'BOOKED', cost: 60 })
    expect(fetchFn.mock.calls[0][0]).toBe('https://api-hermes.pathao.com/aladdin/api/v1/issue-token')
    const [url, init] = fetchFn.mock.calls[3]
    expect(url).toBe('https://api-hermes.pathao.com/aladdin/api/v1/orders')
    expect(init.headers.Authorization).toBe('Bearer tok')
    expect(JSON.parse(init.body)).toMatchObject({
      store_id: 777, merchant_order_id: 'ISO-2001', recipient_city: 1, recipient_zone: 11, amount_to_collect: 1250, item_quantity: 2,
    })
  })

  it('explains when no zone matches', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'tok', expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({ data: { data: [{ city_id: 1, city_name: 'Dhaka' }] } }))
      .mockResolvedValueOnce(jsonResponse({ data: { data: [{ zone_id: 10, zone_name: 'Dhanmondi' }] } }))
    const pathao = new PathaoProvider({ clientId: 'cid-unique-2', clientSecret: 's', username: 'u', password: 'p', storeId: '1', sandbox: true }, fetchFn)
    await expect(pathao.createShipment({ ...request, area: 'Uttara' })).rejects.toThrow(/no zone in Dhaka/)
    expect(fetchFn.mock.calls[0][0]).toContain('courier-api-sandbox.pathao.com')
  })

  it('checks the store id when testing the connection', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'tok', expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({ data: { data: [{ store_id: 5, store_name: 'Main' }] } }))
    const result = await new PathaoProvider({ clientId: 'cid-unique-3', clientSecret: 's', username: 'u', password: 'p', storeId: '9' }, fetchFn).testConnection()
    expect(result.ok).toBe(false)
    expect(result.message).toMatch(/store 9 was not found/)
  })
})

describe('Pathao booking options', () => {
  const signIn = () => jsonResponse({ access_token: 'tok', expires_in: 3600 })
  const cities = () => jsonResponse({ data: { data: [{ city_id: 1, city_name: 'Dhaka' }] } })
  const zones = () => jsonResponse({ data: { data: [{ zone_id: 10, zone_name: 'Dhanmondi' }] } })
  const booked = () => jsonResponse({ data: { consignment_id: 'DL9', order_status: 'Pending' } })

  it('lets Pathao read the address when no zone matches, only when allowed', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(cities()).mockResolvedValueOnce(zones()).mockResolvedValueOnce(booked())
    const pathao = new PathaoProvider({ clientId: 'opt-1', clientSecret: 's', username: 'u', password: 'p', storeId: '1', allowWithoutZone: true }, fetchFn)
    await pathao.createShipment({ ...request, area: 'Uttara' })
    const sent = JSON.parse(fetchFn.mock.calls[3][1].body)
    expect(sent).not.toHaveProperty('recipient_city')
    expect(sent).not.toHaveProperty('recipient_zone')
    expect(sent.recipient_address).toContain('Uttara')
  })

  it('never books without a zone when the lookup itself failed', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(jsonResponse({ message: 'server error' }, 500))
    const pathao = new PathaoProvider({ clientId: 'opt-2', clientSecret: 's', username: 'u', password: 'p', storeId: '1', allowWithoutZone: true }, fetchFn)
    await expect(pathao.createShipment(request)).rejects.toThrow(/server error/)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('uses the store picked for the order, the item type, product names, and the weight switch', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(cities()).mockResolvedValueOnce(zones()).mockResolvedValueOnce(booked())
    const pathao = new PathaoProvider({ clientId: 'opt-3', clientSecret: 's', username: 'u', password: 'p', storeId: '1', itemType: 1, sendWeight: false }, fetchFn)
    await pathao.createShipment({ ...request, area: 'Dhanmondi', storeId: '55', weightGrams: 3000, itemDescription: '2× Tote' })
    expect(JSON.parse(fetchFn.mock.calls[3][1].body)).toMatchObject({ store_id: 55, item_type: 1, item_weight: 0.5, item_description: '2× Tote', recipient_zone: 10 })
  })

  it('books an order without a district: the district and zone come from the address', async () => {
    const cityList = () => jsonResponse({ data: { data: [{ city_id: 1, city_name: 'Dhaka' }, { city_id: 2, city_name: 'Chattogram' }] } })
    const dhakaZones = () => jsonResponse({ data: { data: [{ zone_id: 10, zone_name: 'Dhanmondi' }, { zone_id: 31, zone_name: 'Savar' }] } })
    const fetchFn = vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(cityList()).mockResolvedValueOnce(dhakaZones()).mockResolvedValueOnce(booked())
    const pathao = new PathaoProvider({ clientId: 'opt-6', clientSecret: 's', username: 'u', password: 'p', storeId: '1' }, fetchFn)
    await pathao.createShipment({ ...request, recipientAddress: 'Ashulia zirabo bns cng station', district: '', area: null })
    expect(fetchFn.mock.calls[2][0]).toContain('/cities/1/zone-list')
    expect(JSON.parse(fetchFn.mock.calls[3][1].body)).toMatchObject({
      recipient_city: 1, recipient_zone: 31, recipient_address: 'Ashulia zirabo bns cng station, Savar, Dhaka' })
  })

  it('matches a courier city spelled the old way, and the zone written in the address', async () => {
    const cityList = () => jsonResponse({ data: { data: [{ city_id: 2, city_name: 'Chittagong' }] } })
    const ctgZones = () => jsonResponse({ data: { data: [{ zone_id: 40, zone_name: 'Agrabad' }, { zone_id: 41, zone_name: 'Halishahar' }] } })
    const fetchFn = vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(cityList()).mockResolvedValueOnce(ctgZones()).mockResolvedValueOnce(booked())
    const pathao = new PathaoProvider({ clientId: 'opt-7', clientSecret: 's', username: 'u', password: 'p', storeId: '1' }, fetchFn)
    await pathao.createShipment({ ...request, recipientAddress: 'H block, Halishahar housing', district: 'Chattogram', area: null })
    expect(JSON.parse(fetchFn.mock.calls[3][1].body)).toMatchObject({ recipient_city: 2, recipient_zone: 41 })
  })

  it('lets Pathao read the address when the address names no place we know, without asking', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(booked())
    const pathao = new PathaoProvider({ clientId: 'opt-8', clientSecret: 's', username: 'u', password: 'p', storeId: '1' }, fetchFn)
    await pathao.createShipment({ ...request, recipientAddress: 'House 4, near the big mosque', district: '', area: null })
    const sent = JSON.parse(fetchFn.mock.calls[1][1].body)
    expect(sent).not.toHaveProperty('recipient_city')
    expect(sent.recipient_address).toBe('House 4, near the big mosque')
  })

  it('books without a zone when the district came from the address and no zone matches', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(cities()).mockResolvedValueOnce(zones()).mockResolvedValueOnce(booked())
    const pathao = new PathaoProvider({ clientId: 'opt-9', clientSecret: 's', username: 'u', password: 'p', storeId: '1' }, fetchFn)
    await pathao.createShipment({ ...request, recipientAddress: 'Road 3, Uttara sector 4', district: '', area: null })
    const sent = JSON.parse(fetchFn.mock.calls[3][1].body)
    expect(sent).not.toHaveProperty('recipient_zone')
    expect(sent.recipient_address).toBe('Road 3, Uttara sector 4, Dhaka')
  })

  it('asks for a pickup store before booking', async () => {
    const pathao = new PathaoProvider({ clientId: 'opt-4', clientSecret: 's', username: 'u', password: 'p', storeId: '' }, vi.fn())
    await expect(pathao.createShipment(request)).rejects.toThrow(/choose a pickup store/)
  })

  it('lists the pickup stores and connects without one chosen yet', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(signIn())
      .mockResolvedValueOnce(jsonResponse({ data: { data: [{ store_id: 5, store_name: 'Main', store_address: 'Mirpur', is_active: 1 }, { store_id: 6, store_name: 'Old', is_active: 0 }] } }))
    const pathao = new PathaoProvider({ clientId: 'opt-5', clientSecret: 's', username: 'u', password: 'p', storeId: '' }, fetchFn)
    expect(await pathao.listStores()).toEqual([
      { id: '5', name: 'Main', address: 'Mirpur', active: true }, { id: '6', name: 'Old', address: null, active: false }])
  })

  it('reads options from the courier settings and builds the item text', () => {
    expect(missingCredentialFields('pathao', { client_id: 'a', client_secret: 'b', username: 'u@x.com', password: 'p' })).toEqual([])
    expect(courierOptions({ store_id: '5', credential_hint: '••••', default_note: '', send_weight: false })).toEqual({ store_id: '5', send_weight: false })
    expect(itemDescription([{ quantity: 2, product_name: 'Canvas Tote' }, { quantity: 1, product_name: ' Cap ' }])).toBe('2× Canvas Tote, 1× Cap')
    expect(itemDescription([{ quantity: 1, product_name: 'x'.repeat(300) }])!.length).toBe(200)
    expect(itemDescription([])).toBeNull()
  })

  it('sends product names to Steadfast as the item description', () => {
    const body = new SteadfastProvider({ apiKey: 'k', secretKey: 's' }).buildOrder({ ...request, itemDescription: '1× Cap', note: 'Call first' })
    expect(body).toMatchObject({ item_description: '1× Cap', note: 'Call first' })
  })
})

describe('RedX courier provider', () => {
  it('maps statuses', () => {
    expect(mapRedxStatus('delivery-in-progress')).toBe('OUT_FOR_DELIVERY')
    expect(mapRedxStatus('agent-returning')).toBe('RETURNING')
    expect(mapRedxStatus('Delivered')).toBe('DELIVERED')
  })

  it('finds the delivery area and creates the parcel', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ areas: [{ id: 1, name: 'Dhanmondi' }, { id: 2, name: 'Mirpur 10' }] }))
      .mockResolvedValueOnce(jsonResponse({ tracking_id: '21A427TU4BN3R' }))
    const redx = new RedxProvider({ accessToken: 'Bearer abc' }, fetchFn)
    const created = await redx.createShipment(request)
    expect(created).toMatchObject({ trackingNumber: '21A427TU4BN3R', status: 'BOOKED' })
    expect(fetchFn.mock.calls[0][0]).toBe('https://openapi.redx.com.bd/v1.0.0-beta/areas?district_name=Dhaka')
    const [, init] = fetchFn.mock.calls[1]
    expect(init.headers['API-ACCESS-TOKEN']).toBe('Bearer abc')
    expect(JSON.parse(init.body)).toMatchObject({ delivery_area_id: 2, merchant_invoice_id: 'ISO-2001', cash_collection_amount: '1250' })
    expect(JSON.parse(init.body).pickup_store_id).toBeUndefined()
  })

  it('sends the pickup store and product names; stops when no area matches unless allowed', async () => {
    const areas = () => jsonResponse({ areas: [{ id: 1, name: 'Dhanmondi' }, { id: 5, name: 'Gulshan 1' }] })
    const strict = new RedxProvider({ accessToken: 'abc' }, vi.fn().mockResolvedValueOnce(areas()))
    await expect(strict.createShipment({ ...request, area: 'Uttara' })).rejects.toThrow(/Allow parcel creation without area/)

    const fetchFn = vi.fn().mockResolvedValueOnce(areas()).mockResolvedValueOnce(jsonResponse({ tracking_id: 'T1' }))
    const loose = new RedxProvider({ accessToken: 'abc', storeId: '504839', allowWithoutArea: true }, fetchFn)
    await loose.createShipment({ ...request, area: 'Uttara', note: 'Call first', itemDescription: '2× Tote' })
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toMatchObject({ delivery_area_id: 1, pickup_store_id: 504839, instruction: 'Call first · 2× Tote' })
  })

  it('books an order without a district from the area written in the address', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ areas: [{ id: 1, name: 'Dhanmondi' }, { id: 7, name: 'Mirpur 10' }, { id: 8, name: 'Mirpur 1' }] }))
      .mockResolvedValueOnce(jsonResponse({ tracking_id: 'T2' }))
    await new RedxProvider({ accessToken: 'abc' }, fetchFn).createShipment({ ...request, recipientAddress: 'House 9, Mirpur-10', district: '', area: null })
    expect(fetchFn.mock.calls[0][0]).toBe('https://openapi.redx.com.bd/v1.0.0-beta/areas?district_name=Dhaka')
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toMatchObject({ delivery_area_id: 7, customer_address: 'House 9, Mirpur-10, Dhaka' })
  })

  it('searches every RedX area when the address names no district', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ areas: [{ id: 1, name: 'Dhanmondi' }, { id: 90, name: 'Bypass Mor' }] }))
      .mockResolvedValueOnce(jsonResponse({ tracking_id: 'T3' }))
    await new RedxProvider({ accessToken: 'abc' }, fetchFn).createShipment({ ...request, recipientAddress: 'Shop 2, Bypass Mor', district: '', area: null })
    expect(fetchFn.mock.calls[0][0]).toBe('https://openapi.redx.com.bd/v1.0.0-beta/areas')
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toMatchObject({ delivery_area_id: 90 })
  })

  it('lists pickup stores', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(jsonResponse({ pickup_stores: [{ id: 7, name: 'Mirpur hub', address: 'Road 2', area_name: 'Mirpur 10' }] }))
    expect(await new RedxProvider({ accessToken: 'abc' }, fetchFn).listStores()).toEqual([{ id: '7', name: 'Mirpur hub', address: 'Road 2, Mirpur 10', active: true }])
    expect(fetchFn.mock.calls[0][0]).toBe('https://openapi.redx.com.bd/v1.0.0-beta/pickup/stores')
  })
})

describe('checkout advance payment payload', () => {
  const base = {
    action: 'place',
    customer: { full_name: 'Rahim Uddin', phone: '01711000000', email: '' },
    shipping: { address: 'House 1, Road 2', district: 'Dhaka' },
    items: [{ variant_id: '7b4f8d4e-8f1a-4d39-9a1c-2f7a3b9c1d2e', quantity: 1 }],
    idempotency_key: 'abcdef123456',
  }

  it('accepts a bKash / Nagad advance and rejects other channels', () => {
    const ok = parse(placeOrderSchema, { ...base, advance_payment: { channel: 'NAGAD', sender_phone: '01811000000', transaction_id: '8N7A6B5C' } })
    expect(ok.advance_payment?.channel).toBe('NAGAD')
    expect(() => parse(placeOrderSchema, { ...base, advance_payment: { channel: 'CARD', sender_phone: '01811000000', transaction_id: '8N7A6B5C' } })).toThrow()
    expect(() => parse(placeOrderSchema, { ...base, advance_payment: { channel: 'BKASH', sender_phone: '01811000000', transaction_id: '12' } })).toThrow()
  })
})

describe('Pathao price list (the store’s own plan, to fill its charges)', () => {
  // Routed by address and weight, as the two weights are asked for side by side.
  const fake = (prices: Record<string, Record<number, Record<string, unknown>>>) => vi.fn(async (url: string, init?: { body?: string }) => {
    if (url.endsWith('/issue-token')) return jsonResponse({ access_token: 'tok', expires_in: 3600 })
    if (url.endsWith('/city-list')) return jsonResponse({ data: { data: [{ city_id: 1, city_name: 'Dhaka' }, { city_id: 2, city_name: 'Rajshahi' }] } })
    if (url.endsWith('/cities/1/zone-list')) return jsonResponse({ data: { data: [{ zone_id: 10, zone_name: 'Dhanmondi' }, { zone_id: 11, zone_name: 'Mirpur' }] } })
    if (url.endsWith('/cities/2/zone-list')) return jsonResponse({ data: { data: [{ zone_id: 20, zone_name: 'Boalia' }] } })
    if (url.endsWith('/merchant/price-plan')) {
      const b = JSON.parse(init?.body ?? '{}')
      const plan = prices[`${b.recipient_city}:${b.recipient_zone}`]?.[b.item_weight]
      return plan ? jsonResponse({ message: 'price', type: 'success', code: 200, data: plan }) : jsonResponse({ message: 'No price plan' }, 422)
    }
    return jsonResponse({ message: 'not found' }, 404)
  })

  it('gives each place its price after the discount, the extra per kg and the COD %', async () => {
    const fetchFn = fake({
      '1:11': { 1: { price: 70, discount: 10, promo_discount: 0, cod_enabled: 1, cod_percentage: 0.01, additional_charge: 0, final_price: 60 },
                2: { price: 85, discount: 10, promo_discount: 0, cod_enabled: 1, cod_percentage: 0.01, additional_charge: 0, final_price: 75 } },
      '2:20': { 1: { price: 120, discount: 0, promo_discount: 5, cod_enabled: 1, cod_percentage: 0.01, additional_charge: 0 },
                2: { price: 140, discount: 0, promo_discount: 5, cod_enabled: 1, cod_percentage: 0.01, additional_charge: 0 } },
    })
    const pathao = new PathaoProvider({ clientId: 'price-1', clientSecret: 's', username: 'u', password: 'p', storeId: '7' }, fetchFn)
    const list = await pathao.priceList([
      { key: 'inside', district: 'Dhaka', area: 'Mirpur' },
      { key: 'outside', district: 'Rajshahi' },
      { key: 'nowhere', district: 'Atlantis' },
    ], 1)
    expect(list.cod_percent).toBe(1)
    expect(list.zones.inside).toMatchObject({ charge: 60, per_kg: 15, price: 70, discount: 10 })
    // No final price in the answer: the price less both discounts; no zone named Rajshahi: the city's first zone.
    expect(list.zones.outside).toMatchObject({ charge: 115, per_kg: 20, discount: 5 })
    expect(list.zones.nowhere).toMatchObject({ error: expect.stringMatching(/Atlantis/) })
    const sent = fetchFn.mock.calls.filter(([u]) => String(u).endsWith('/merchant/price-plan')).map(([, i]) => JSON.parse(i!.body!))
    expect(sent[0]).toMatchObject({ store_id: 7, item_type: 2, delivery_type: 48 })
  })

  it('needs a pickup store, and reports a refused price per place', async () => {
    await expect(new PathaoProvider({ clientId: 'price-2', clientSecret: 's', username: 'u', password: 'p', storeId: '' }, fake({})).priceList([])).rejects.toThrow(/pickup store/)
    const list = await new PathaoProvider({ clientId: 'price-3', clientSecret: 's', username: 'u', password: 'p', storeId: '7' }, fake({}))
      .priceList([{ key: 'inside', district: 'Dhaka', area: 'Dhanmondi' }])
    expect(list.zones.inside).toMatchObject({ error: expect.stringMatching(/No price plan/) })
    expect(list.cod_percent).toBeNull()
  })

  it('reads the COD % either as a share or as a %', () => {
    expect(pathaoCodPercent(0.01)).toBe(1)
    expect(pathaoCodPercent('1.5')).toBe(1.5)
    expect(pathaoFinalPrice({ price: 60, discount: 5, promo_discount: 5, additional_charge: 10 })).toBe(60)
  })
})
