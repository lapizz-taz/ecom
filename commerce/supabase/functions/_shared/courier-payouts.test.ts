import { describe, expect, it, vi } from 'vitest'
import { normalizePathaoInvoice, normalizePayment, panelRows, pathaoInvoiceParcels, pathaoPending, paymentList, payoutParcels } from './courier/payouts.ts'
import { exchangeConsignment, mapPathaoStatus, PathaoProvider, pathaoExchangeNote, SteadfastProvider } from './courier/providers.ts'
import { mapPathaoEvent } from './courier/webhooks.ts'

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// The shapes below are the ones Steadfast's own package and an SDK show (their README examples); the parts
// Steadfast does not document (which amount is paid, how parcels are listed) are read defensively.
describe('COD wallet: Steadfast payments', () => {
  it('finds the list of payments in the usual shapes', () => {
    const p = { payment_id: 'SFC-1', amount: 10 }
    expect(paymentList({ status: 1, payments: [p] })).toEqual([p])
    expect(paymentList([p])).toEqual([p])
    expect(paymentList({ data: [p] })).toEqual([p])
    expect(paymentList({ data: { data: [p] } })).toEqual([p])
    expect(paymentList({ payments: { data: [p] } })).toEqual([p])
    expect(paymentList({ payments: [] })).toEqual([])
    expect(paymentList(null)).toEqual([])
  })

  it('reads a ready payment (Dhaka time) and a paid one; the amount is total, else amount', () => {
    expect(normalizePayment({ payment_id: 'SFC-23618228', amount: 1, method: 'Cash', due_bills: 0, paid_bills: 0, charges: 0, total: 1,
      status_label: 'ready', created_at: '2026-02-27 16:08:24', ready_at: '2026-02-27 16:27:20', paid_at: null })).toEqual({
      external_id: 'SFC-23618228', status: 'READY', amount: 1, method: 'Cash', ready_at: '2026-02-27T10:27:20.000Z', paid_at: null,
      payload: { payment_id: 'SFC-23618228', amount: 1, method: 'Cash', due_bills: 0, paid_bills: 0, charges: 0, total: 1,
        status_label: 'ready', created_at: '2026-02-27 16:08:24', ready_at: '2026-02-27 16:27:20', paid_at: null },
    })
    const paid = normalizePayment({ payment: { payment_id: 'SFC-88213', amount: 12450, method: 'bKash', charges: 124, total: 12450, status_label: 'Paid' } })
    expect(paid).toMatchObject({ external_id: 'SFC-88213', status: 'PAID', amount: 12450, method: 'bKash', paid_at: null })
    expect(normalizePayment({ payment_id: 'X', amount: '1,520.50', paid_at: '2026-12-03 15:00:00' })).toMatchObject({
      status: 'PAID', amount: 1520.5, paid_at: '2026-12-03T09:00:00.000Z' })
    expect(normalizePayment({ payment_id: 'Y', total: 5, status_label: 'Unpaid' })?.status).toBe('READY')
    expect(normalizePayment({ amount: 5 })).toBeNull()
  })

  it('lists the parcels of a payment: its consignments, or any list naming parcels; duplicates once', () => {
    expect(payoutParcels({ payment_id: 'SFC-1', consignments: [
      { consignment_id: 1424107, invoice: '1046', cod_amount: '1,750', delivery_charge: 70, cod_charge: 17.5, status: 'delivered' },
      { consignment_id: 1424107, invoice: '1046' },
      { tracking_code: 'DA24A1290', invoice: '1051' },
    ] })).toEqual([
      { consignment_id: '1424107', order_ref: '1046', courier_status: 'delivered', cod_collected: 1750, delivery_fee: 70, return_fee: null, cod_fee: 17.5, other_fee: null, payout: null },
      { consignment_id: 'DA24A1290', order_ref: '1051', courier_status: null, cod_collected: null, delivery_fee: null, return_fee: null, cod_fee: null, other_fee: null, payout: null },
    ])
    expect(payoutParcels({ status: 200, payment: { payment_id: 'SFC-2', paid_bills: [{ cid: 'C9', invoice: '1100', collected_amount: 990 }] } }))
      .toEqual([expect.objectContaining({ consignment_id: 'C9', order_ref: '1100', cod_collected: 990 })])
    expect(payoutParcels({ payment_id: 'SFC-3', total: 9 })).toEqual([])
  })

  it('the provider reads the balance, a page of payments and one payment with its parcels', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ status: 200, current_balance: 4820 }))
      .mockResolvedValueOnce(jsonResponse({ status: 1, message: 'Fetched successfully!', payments: [{ payment_id: 'SFC-88213', total: 12450, status_label: 'Paid' }] }))
      .mockResolvedValueOnce(jsonResponse({ status: 200, payment: { payment_id: 'SFC-88213', total: 12450, status_label: 'Paid' },
        consignments: [{ consignment_id: 77, invoice: '1046', cod_amount: 1750 }] }))
    const sf = new SteadfastProvider({ apiKey: 'k', secretKey: 's' }, fetchFn)
    expect(await sf.getBalance()).toBe(4820)
    expect(await sf.listPayments(2)).toEqual([expect.objectContaining({ external_id: 'SFC-88213', status: 'PAID', amount: 12450 })])
    const one = await sf.getPayment('SFC-88213')
    expect(one).toMatchObject({ external_id: 'SFC-88213', status: 'PAID', parcels: [{ consignment_id: '77', order_ref: '1046', cod_collected: 1750 }] })
    expect(fetchFn.mock.calls.map((c) => c[0])).toEqual([
      'https://portal.packzy.com/api/v1/get_balance',
      'https://portal.packzy.com/api/v1/payments?page=2',
      'https://portal.packzy.com/api/v1/payments/SFC-88213',
    ])
    expect(fetchFn.mock.calls[0][1].headers).toMatchObject({ 'Api-Key': 'k', 'Secret-Key': 's' })
  })

  it('a refused call says so, with Steadfast named', async () => {
    const sf = new SteadfastProvider({ apiKey: 'k', secretKey: 's' }, vi.fn().mockResolvedValue(jsonResponse({ message: 'Unauthorized' }, 401)))
    await expect(sf.listPayments()).rejects.toThrow('Steadfast: Unauthorized')
  })
})

// Pathao's own exchange (1 Dec 2026): its merchant panel's "Exchange" button on a delivered parcel sends
// POST merchant.pathao.com/api/v1/order/exchange {consignment_id, collectable_amount, special_instruction} with the
// header source: merchant_exchange, signed in to the panel (read from the panel's own code).
describe('Pathao exchange on the delivered consignment', () => {
  const cfg = { clientId: 'c', clientSecret: 's', username: 'shop@example.com', password: 'pw', storeId: '1' }

  it('signs in to the merchant panel and sends what its Exchange button sends', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'panel-token', token_type: 'Bearer' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Exchange order created', type: 'success', data: { consignment_id: 'DX021226ABC123' } }))
    const p = new PathaoProvider({ ...cfg, username: 'one@example.com' }, fetchFn)
    const made = await p.createExchange({ consignmentId: 'DI301126Z73DZ9', collectAmount: 120.4, note: 'EXCHANGE for order 1046. Collect Tk 120.' })
    expect(made.consignmentId).toBe('DX021226ABC123')
    expect(fetchFn.mock.calls[0][0]).toBe('https://merchant.pathao.com/api/v1/login')
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({ username: 'one@example.com', password: 'pw' })
    const [url, init] = fetchFn.mock.calls[1]
    expect(url).toBe('https://merchant.pathao.com/api/v1/order/exchange')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer panel-token', source: 'merchant_exchange', 'Content-Type': 'application/json' })
    // The amount goes as text, as the panel's amount box hands it over.
    expect(JSON.parse(init.body)).toEqual({ consignment_id: 'DI301126Z73DZ9', collectable_amount: '120', special_instruction: 'EXCHANGE for order 1046. Collect Tk 120.' })
  })

  it('no instruction is left out; an answer naming only the original gives no new id; Pathao\'s refusal is said', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 't2' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'ok', data: { consignment_id: 'DI301126Z73DZ9' } }))
    const p = new PathaoProvider({ ...cfg, username: 'two@example.com' }, fetchFn)
    expect((await p.createExchange({ consignmentId: 'DI301126Z73DZ9', collectAmount: 0 })).consignmentId).toBeNull()
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toEqual({ consignment_id: 'DI301126Z73DZ9', collectable_amount: '0' })

    const refused = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 't3' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'The given data was invalid.', errors: { consignment_id: ['This order is not exchangeable'] } }, 422))
    await expect(new PathaoProvider({ ...cfg, username: 'three@example.com' }, refused).createExchange({ consignmentId: 'X1', collectAmount: 10 }))
      .rejects.toThrow('Pathao: This order is not exchangeable (HTTP 422)')
    // Pathao's bare "Something went wrong!" keeps its status, so the log tells a crash from a refusal.
    const crashed = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 't3b' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Something went wrong! Please try again.', type: 'error' }, 500))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(new PathaoProvider({ ...cfg, username: 'three-b@example.com' }, crashed).createExchange({ consignmentId: 'X1', collectAmount: 10 }))
      .rejects.toThrow('Pathao: Something went wrong! Please try again. (HTTP 500)')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('HTTP 500 {"message":"Something went wrong! Please try again."'))
    warn.mockRestore()
    const badLogin = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'Invalid credentials' }, 422))
    await expect(new PathaoProvider({ ...cfg, username: 'four@example.com' }, badLogin).createExchange({ consignmentId: 'X1', collectAmount: 10 }))
      .rejects.toThrow(/did not accept the email or password/)
    await expect(new PathaoProvider({ ...cfg, sandbox: true }, vi.fn()).createExchange({ consignmentId: 'X1', collectAmount: 10 }))
      .rejects.toThrow(/live Pathao account/)
  })

  // Pathao answered "Something went wrong! Please try again." to the note "… Give 1 × Hoodie …" (6 Dec 2026): its own
  // Exchange form keeps only English and Bangla in the special instruction, so the note is sent the same way.
  it('sends the rider note in English and Bangla only, as Pathao\'s own form does', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 't6' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'ok', data: { consignment_id: 'DX6' } }))
    const p = new PathaoProvider({ ...cfg, username: 'six@example.com' }, fetchFn)
    await p.createExchange({
      consignmentId: 'DI201126ABC123', collectAmount: 80,
      note: 'EXCHANGE for order 1029. Give 1 × Zip Hoodie L. Take back 1 × Zip Hoodie M. Collect Tk 80.',
    })
    expect(JSON.parse(fetchFn.mock.calls[1][1].body).special_instruction)
      .toBe('EXCHANGE for order 1029. Give 1 x Zip Hoodie L. Take back 1 x Zip Hoodie M. Collect Tk 80.')
  })

  it('keeps Bangla and plain English, turns symbols into plain ones and leaves out the rest', () => {
    expect(pathaoExchangeNote('Give 2 × শাড়ি · লাল — Collect ৳১২০ “fast” it’s… 😀 Café')).toBe('Give 2 x শাড়ি - লাল - Collect ৳১২০ "fast" it\'s... Cafe')
    expect(pathaoExchangeNote('Size\u00a0L\u2009–\u2009blue 中文')).toBe('Size L - blue')
    expect(pathaoExchangeNote('  ×  ')).toBe('x')
    expect(pathaoExchangeNote('😀')).toBe('')
    expect(pathaoExchangeNote(null)).toBe('')
  })

  it('a note with nothing Pathao can take is left out', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 't7' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'ok', data: { consignment_id: 'DX7' } }))
    await new PathaoProvider({ ...cfg, username: 'seven@example.com' }, fetchFn).createExchange({ consignmentId: 'DI7', collectAmount: 5, note: '🎁' })
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toEqual({ consignment_id: 'DI7', collectable_amount: '5' })
  })

  it('a stale panel sign-in is renewed once', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'old' }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Unauthenticated.' }, 401))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'new' }))
      .mockResolvedValueOnce(jsonResponse({ data: { exchange_consignment_id: 'DX9' } }))
    const p = new PathaoProvider({ ...cfg, username: 'five@example.com' }, fetchFn)
    expect((await p.createExchange({ consignmentId: 'DI1', collectAmount: 5 })).consignmentId).toBe('DX9')
    expect(fetchFn.mock.calls[3][1].headers.Authorization).toBe('Bearer new')
  })

  it('Pathao\'s "Exchange" status and event count as delivered (not returning)', () => {
    expect(mapPathaoStatus('Exchange')).toBe('DELIVERED')
    expect(mapPathaoEvent('order.exchanged')).toBe('DELIVERED')
    expect(exchangeConsignment({ data: { order: { consignment_id: 'DI1' }, new_consignment_id: 'DX2' } }, 'DI1')).toBe('DX2')
    expect(exchangeConsignment({ message: 'done' }, 'DI1')).toBeNull()
  })
})

// Pathao's merchant panel, in the shapes its own Invoices pages read (its store and invoice pages).
describe("COD wallet: Pathao's invoices from its merchant panel", () => {
  const cfg = { clientId: 'c', clientSecret: 's', username: 'wallet@example.com', password: 'pw', storeId: '1' }
  const invoice = { invoice_id: '231126APFQKHK', invoice_created_at: '2026-11-23 12:49:00', status: 'paid', collected_amount: 70,
    delivery_fee: 60, cod_fee: 0.4, additional_charge: 0, discount: 0, receivable_amount: 9.6 }

  it('reads an invoice: its number, paid or not, the day it was made (Dhaka time); the amount comes from its parcels', () => {
    expect(normalizePathaoInvoice(invoice)).toMatchObject({ external_id: '231126APFQKHK', status: 'PAID', amount: null,
      ready_at: '2026-11-23T06:49:00.000Z', paid_at: '2026-11-23T06:49:00.000Z' })
    expect(normalizePathaoInvoice({ ...invoice, status: 'unpaid' })).toMatchObject({ status: 'READY', paid_at: null })
    expect(normalizePathaoInvoice({ status: 'paid' })).toBeNull()
    expect(panelRows({ data: { data: [invoice], total: 1 } })).toEqual([invoice])
    expect(panelRows({ data: [invoice] })).toEqual([invoice])
    expect(panelRows({ data: { orders: [invoice] } })).toEqual([invoice])
    expect(panelRows(null)).toEqual([])
  })

  it('reads an invoice in the shape Pathao\'s list really has (order_invoice_id; seen on Atheron\'s account, 2 Dec 2026)', () => {
    const row = { additional_charge: 0, cod_fee: 8.57, collected_amount: 1714, compensation_cost: 0, delivery_fee: 60, discount: 0,
      invoice_created_at: '2026-12-02 12:36:55', is_payable: false, order_invoice_id: '021226ARAWSHW', receivable_amount: 1645.43, status: 'paid', total_fee: 68.57 }
    expect(normalizePathaoInvoice(row)).toMatchObject({ external_id: '021226ARAWSHW', status: 'PAID', ready_at: '2026-12-02T06:36:55.000Z' })
    expect(panelRows({ data: { data: [row], total: 1 } }).map(normalizePathaoInvoice)[0]?.external_id).toBe('021226ARAWSHW')
  })

  it("reads an invoice's parcels with Pathao's figures: delivery, return, partial delivery, exchange, discounts", () => {
    const parcels = pathaoInvoiceParcels({ data: [
      { consignment_id: 'DA1', merchant_order_id: '1031', invoice_type: 'Delivery', collectable_amount: 1714, collected_amount: 1714,
        delivery_fee: 60, cash_on_delivery_fee: 8.57, additional_charge: 0, discount: 0, compensation_cost: 0 },
      { consignment_id: 'DA2', merchant_order_id: '1029', invoice_type: 'Return', collectable_amount: 1980, collected_amount: 70,
        delivery_fee: 60, cash_on_delivery_fee: 0, additional_charge: 0, discount: 0, compensation_cost: 0 },
      { consignment_id: 'DA3', merchant_order_id: '1016', invoice_type: 'Partial Delivery', collected_amount: 1980,
        delivery_fee: 60, cash_on_delivery_fee: 9.9, additional_charge: 10, discount: 5, compensation_cost: 0, payout: 1905.1 },
      { consignment_id: 'DA4', merchant_order_id: '1046', invoice_type: 'Exchange', collected_amount: 120, delivery_fee: 60,
        cash_on_delivery_fee: 0.6, additional_charge: 0, discount: 0, compensation_cost: 20 },
      { invoice_type: 'Delivery', collected_amount: 5 },
    ] })
    expect(parcels).toHaveLength(4)
    expect(parcels[0]).toEqual({ consignment_id: 'DA1', order_ref: '1031', courier_status: 'Delivery', cod_collected: 1714,
      delivery_fee: 60, return_fee: 0, cod_fee: 8.57, other_fee: 0, payout: 1645.43 })
    // A return: its delivery fee is the return charge; the cash the customer paid at the door is collected.
    expect(parcels[1]).toMatchObject({ courier_status: 'Return', cod_collected: 70, delivery_fee: 0, return_fee: 60, payout: 10 })
    // Pathao's own payout figure when it gives one; additional charge less discount is the other fee.
    expect(parcels[2]).toMatchObject({ courier_status: 'Partial Delivery', delivery_fee: 60, return_fee: 0, other_fee: 5, payout: 1905.1 })
    // Compensation is money Pathao pays, not a cut in its charges: no fee is lowered by it; the payout still counts it.
    expect(parcels[3]).toMatchObject({ courier_status: 'Exchange', delivery_fee: 60, other_fee: 0, payout: 79.4 })
  })

  it('what Pathao has not paid: unpaid invoices, payments in review and finished parcels on no invoice; once each', () => {
    const owed = pathaoPending({
      invoiced: [{ consignment_id: 'DA9', order_ref: '1040', courier_status: 'Delivery', cod_collected: 500, delivery_fee: 60,
        return_fee: 0, cod_fee: 2.5, other_fee: 0, payout: 437.5 }],
      review: { data: [{ consignment_id: 'DA8', merchant_order_id: '1039', collected_amount: 900, final_fee: 64.5, payout: 835.5 },
        { consignment_id: 'DA9', payout: 437.5 }] },
      preparing: { data: [
        { consignment_id: 'DA1', merchant_order_id: '1031', transfer_status_id: 13, collectable_amount: 1714, collected_amount: 1714, final_fee: 68.57 },
        { consignment_id: 'DA5', transfer_status_id: 25, collectable_amount: 1500, collected_amount: 0, final_fee: 60 },
        { consignment_id: 'DA6', transfer_status_id: 26, collected_amount: 1980, delivery_fee: 60, cash_on_delivery_fee: 9.9 },
        // On hold / on the way: not owed yet.
        { consignment_id: 'DA7', transfer_status_id: 12, collectable_amount: 2000, collected_amount: 0, final_fee: 70 },
      ] },
    })
    expect(owed.parcels.map((p) => [p.consignment_id, p.stage, p.amount])).toEqual([
      ['DA9', 'INVOICED', 437.5], ['DA8', 'IN_REVIEW', 835.5], ['DA1', 'PREPARING', 1645.43], ['DA5', 'PREPARING', -60], ['DA6', 'PREPARING', 1910.1]])
    expect(owed.amount).toBe(4768.53)
  })

  it('the provider signs in to the panel and reads the invoices, one invoice and the parcels not paid yet', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/api/v1/login')) return jsonResponse({ access_token: 'panel-token' })
      if (url.includes('/invoices/receivable')) return jsonResponse({ data: { data: [invoice], total: 1 } })
      if (url.includes('/breakdown')) return jsonResponse({ data: [{ consignment_id: 'DA1', invoice_type: 'Return', collected_amount: 70, delivery_fee: 60, cash_on_delivery_fee: 0.4 }] })
      if (url.includes('preparing-for-invoice')) return jsonResponse({ data: [{ consignment_id: 'DA2', transfer_status_id: 13, collected_amount: 100, final_fee: 60 }] })
      return jsonResponse({ message: 'Not found' }, 404)
    })
    const p = new PathaoProvider(cfg, fetchFn as unknown as typeof fetch)
    expect((await p.listInvoices(2)).map((x) => x.external_id)).toEqual(['231126APFQKHK'])
    expect(fetchFn.mock.calls.find((c) => String(c[0]).includes('receivable'))![0]).toBe('https://merchant.pathao.com/api/v1/monetary/invoices/receivable?type=all&page=2&limit=20')
    const parcels = await p.getInvoiceParcels('231126APFQKHK')
    expect(parcels[0]).toMatchObject({ consignment_id: 'DA1', return_fee: 60, payout: 9.6 })
    // Payments in review could not be read (404): the rest still counts.
    const owed = await p.pendingPayout(parcels)
    expect(owed).toEqual({ amount: 49.6, parcels: [
      { consignment_id: 'DA1', order_ref: null, stage: 'INVOICED', amount: 9.6 }, { consignment_id: 'DA2', order_ref: null, stage: 'PREPARING', amount: 40 }] })
    const reads = fetchFn.mock.calls.filter((c) => !String(c[0]).endsWith('/login'))
    for (const [, init] of reads) expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer panel-token' })
    expect(fetchFn.mock.calls.filter((c) => String(c[0]).endsWith('/login'))).toHaveLength(1)
  })

  it('never silently empty: a web page or an unknown shape is an error naming the fields; an empty list is fine', async () => {
    const answer = (body: string, type = 'application/json') => vi.fn(async (url: string) => url.endsWith('/api/v1/login')
      ? jsonResponse({ access_token: 'panel-token' }) : new Response(body, { status: 200, headers: { 'Content-Type': type } }))
    const page = new PathaoProvider({ ...cfg, username: 'web@example.com' }, answer('<!doctype html><html></html>', 'text/html') as unknown as typeof fetch)
    await expect(page.listInvoices()).rejects.toThrow(/web page instead of data \(HTTP 200\)/)
    const odd = new PathaoProvider({ ...cfg, username: 'odd@example.com' }, answer(JSON.stringify({ data: { invoices: [{ id: 1 }], meta: { total: 1 } } })) as unknown as typeof fetch)
    await expect(odd.listInvoices()).rejects.toThrow('shape Fullfilio does not know (data: {invoices, meta})')
    const nameless = new PathaoProvider({ ...cfg, username: 'nameless@example.com' }, answer(JSON.stringify({ data: { data: [{ code: 'X1', amount: 5 }], total: 1 } })) as unknown as typeof fetch)
    await expect(nameless.listInvoices()).rejects.toThrow('invoices without a number (fields: code, amount)')
    const none = new PathaoProvider({ ...cfg, username: 'none@example.com' }, answer(JSON.stringify({ data: { data: [], total: 0 } })) as unknown as typeof fetch)
    expect(await none.listInvoices()).toEqual([])
  })

  it('a sandbox account has no merchant panel', async () => {
    const p = new PathaoProvider({ ...cfg, sandbox: true }, vi.fn())
    await expect(p.listInvoices()).rejects.toThrow(/sandbox/)
  })
})
