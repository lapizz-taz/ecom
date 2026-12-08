import { describe, expect, it } from 'vitest'
import { asksOrderStatus, mentionsOrders, orderNumberIn, phonesIn, statusText } from './tracking.ts'
import type { OrderJson } from './types.ts'

// "Order er ki obostha?": which messages ask about an order the customer placed (the owner's live chat on 8 Dec 2026:
// "01805721839" then "order staus ki atat" got no answer).

describe('asksOrderStatus: a customer asking about their own order', () => {
  it.each([
    'order staus ki atat',
    'order er ki obostha?',
    'amar order ta kothay?',
    'Amar order kobe pabo',
    'parcel koi?',
    'order update din',
    'where is my order?',
    'track my order please',
    'product ekhono pai ni',
    'delivery kobe hobe amar order er?',
    'আমার অর্ডার কোথায়?',
    'অর্ডারের কি অবস্থা',
    'পার্সেল কবে আসবে?',
    'kobe pabo?',
    'update ki?',
    'কবে পাবো?',
  ])('asks: %s', (text) => {
    expect(asksOrderStatus(text)).toBe(true)
  })

  it.each([
    'order korte chai',
    'order korle kobe pabo?',
    'delivery koto din lage?',
    'delivery charge koto?',
    'bracelet ache?',
    'Ancient Ring nibo',
    'ami 2ta nibo, kobe pabo?',
    'অর্ডার করতে চাই',
    'ok thanks',
    'amar order ta cancel korte chai',
  ])('does not ask: %s', (text) => {
    expect(asksOrderStatus(text)).toBe(false)
  })
})

describe('the mobile number and the order number in their messages', () => {
  it('Bangladeshi mobile numbers, written any way, newest message first', () => {
    expect(phonesIn(['01805721839', 'order staus ki atat'])).toEqual(['01805721839'])
    expect(phonesIn(['amar number +880 1711-000701', 'ar eta ০১৮০৫৭২১৮৩৯'])).toEqual(['01805721839', '01711000701'])
    expect(phonesIn(['8801711000701'])).toEqual(['01711000701'])
    expect(phonesIn(['01711', 'price 1250', '021234567'])).toEqual([])
  })

  it('an order number only when they name it so (not a mobile number or an amount)', () => {
    expect(orderNumberIn(['order 1003 er ki obostha'])).toBe('1003')
    expect(orderNumberIn(['#ATH-1000 kothay'])).toBe('ATH-1000')
    expect(orderNumberIn(['order no: W10501'])).toBe('W10501')
    expect(orderNumberIn(['W10007 er update?'])).toBe('W10007')
    expect(orderNumberIn(['অর্ডার নম্বর ১০৪৬'])).toBe('1046')
    expect(orderNumberIn(['01805721839', 'order staus ki atat'])).toBeNull()
    expect(orderNumberIn(['500 takar moddhe ring ache?'])).toBeNull()
  })
})

describe('the status lines', () => {
  const order = (over: Partial<OrderJson>): OrderJson => ({
    id: 'o1', number: '1003', web_number: null, store_number: null, placed_at: '2026-12-06T10:00:00Z', stage: 'SHIPPED', status: 'SHIPPED',
    items: [], subtotal: 799, discount: 0, delivery_charge: 120, total: 919, paid: 0, cod_amount: 919,
    shipment: { courier: 'Steadfast', tracking_number: 'SF123', tracking_url: 'https://steadfast.com.bd/t/SF123', status: 'in_transit' },
    last_update: null, delivered_at: null, cancelled_at: null, lock: 'SHIPPED', ...over,
  } as OrderJson)

  it('one order: its line; several: a lead and one line each', () => {
    expect(statusText([order({})], 'BANGLISH')).toBe('Order 1003: courier e ache (Steadfast). Tracking: https://steadfast.com.bd/t/SF123')
    expect(statusText([order({}), order({ number: '1001', stage: 'DELIVERED', status: 'DELIVERED', shipment: null })], 'BN'))
      .toBe('আপনার অর্ডারগুলো:\n• অর্ডার 1003: কুরিয়ারে আছে (Steadfast). ট্র্যাকিং: https://steadfast.com.bd/t/SF123\n• অর্ডার 1001: ডেলিভারি হয়েছে.')
  })

  it('a reply that already gives every order number needs nothing added', () => {
    expect(mentionsOrders('Apnar order 1003 courier e ache', [order({})])).toBe(true)
    expect(mentionsOrders('Ji, bolun kivabe help korte pari?', [order({})])).toBe(false)
  })
})
