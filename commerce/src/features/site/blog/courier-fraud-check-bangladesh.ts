import type { Draft } from '../blog-posts'

export const courierFraudCheck: Draft = {
  slug: 'courier-fraud-check-bangladesh',
  title: 'Courier fraud check in Bangladesh: how a success rate works',
  excerpt: 'A customer’s delivery history with Steadfast, Pathao, RedX and other couriers is the best fake-order signal you have. How to read it and act on it.',
  date: '2026-12-16',
  tag: 'Fraud',
  body: [
    { p: 'Every COD seller in Bangladesh knows the order that looks fine and is not: a real-looking name, a full address, a working phone number, and a parcel that comes back unopened after you paid for delivery and return. A **courier fraud check** (also called a courier success-rate check or delivery ratio check) is the quickest way to spot those orders before you ship.' },

    { h: 'What a courier fraud check looks at' },
    { p: 'Couriers keep a record of every parcel sent to a phone number: how many were delivered and how many were returned. A fraud check asks the couriers for that record and adds it up. The result is a **success rate**: delivered parcels out of all parcels sent to that number.' },
    { table: {
      head: ['Number', 'Parcels', 'Delivered', 'Returned', 'Success rate'],
      rows: [
        ['Customer A', '14', '13', '1', '93%'],
        ['Customer B', '6', '2', '4', '33%'],
        ['Customer C', '0', '0', '0', 'No history'],
      ],
    } },
    { p: 'These are example numbers. Customer A is safe to approve. Customer B has refused most parcels and deserves a call and an advance. Customer C is new: no history is not bad history, it just means you learn more from the call.' },

    { h: 'Why it beats guessing' },
    { list: [
      'It is based on what the customer did, not how the order looks.',
      'It covers every seller that number ordered from, not only your shop.',
      'It is checked in seconds, before the call, so callers know what to ask.',
      'It is the same for every caller, so decisions do not depend on who picked up the order.',
    ] },

    { h: 'Rules that work' },
    { p: 'A success rate is only useful if it leads to the same decision every time. A simple starting set:' },
    { table: {
      head: ['What the check shows', 'What to do'],
      rows: [
        ['High success rate, several parcels', 'Approve without delay, or after a short call.'],
        ['No history', 'Call and confirm the address and the product.'],
        ['Middle success rate', 'Call; ask for the delivery charge in advance if the order is large.'],
        ['Low success rate or many refusals', 'Ask for an advance by bKash before shipping, or cancel.'],
        ['Same number, several orders in a short time', 'Treat as a duplicate and merge, or call.'],
      ],
    } },
    { tip: 'Change the thresholds by product. A ৳3,000 order deserves more care than a ৳300 one, and some categories (gadgets, cosmetics) attract more pranks.' },

    { h: 'How Fullfilio does it' },
    { p: 'Fullfilio runs a courier-history check on every new order, from your website, Shopify, WooCommerce or a chat. Each order shows a risk label, the reasons, and the success rate with each courier, so you can also see which courier delivers best to that customer. A number checked before shows its earlier result at once while the new check runs.' },
    { list: [
      'Courier checks are free for every business, up to 2,000 a month (at the time of writing, December 2026).',
      'Risky customers can be asked for an advance (for example ৳55) at checkout on your own store or WooCommerce, paid by bKash or PayStation.',
      'Duplicate orders from the same phone or address are flagged and merged in one click.',
      'IP checks catch many orders from one device.',
      'Orders that need an advance wait in their own tab until it is paid.',
    ] },

    { p: 'For the short version of these rules, read [stop fake COD orders before they ship](/blog/stop-fake-cod-orders).' },
    { h: 'What a fraud check cannot do' },
    { p: 'It cannot read minds. A customer with a perfect record can still refuse a parcel because it arrived late or looked different from the photo. Keep photos honest, confirm sizes on the call, and ship quickly: a parcel delivered in two days is refused far less often than one delivered in six. See [how to reduce RTS](/blog/reduce-rts-bangladesh) for the rest of the list.' },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'How do I check a customer’s courier history in Bangladesh?', a: 'Use a tool that asks the couriers for the phone number’s record and adds up delivered and returned parcels. In Fullfilio this happens on every order by itself; you do not need to look numbers up one by one.' },
      { q: 'What is a good courier success rate?', a: 'It depends on your products and area, but most sellers approve numbers that delivered most of their past parcels and ask for an advance when more than half came back.' },
      { q: 'Is a courier fraud check fair to customers?', a: 'It is used for one decision: whether to ship on cash on delivery or ask for an advance first. Keep the result private, use it only for that decision, and explain your advance rules to customers so a genuine buyer knows why you asked.' },
      { q: 'Does it work for orders from Facebook Messenger?', a: 'Yes. An order created from a chat is checked like any other, and the AI assistant can take orders in the chat too. See [managing orders from a Facebook page](/blog/facebook-page-order-management).' },
    ] },
  ],
}
