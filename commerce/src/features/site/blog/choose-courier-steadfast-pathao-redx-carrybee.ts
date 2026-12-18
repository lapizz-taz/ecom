import type { Draft } from '../blog-posts'

export const chooseCourier: Draft = {
  slug: 'choose-courier-steadfast-pathao-redx-carrybee',
  title: 'Steadfast, Pathao, RedX or Carrybee: which courier for COD?',
  excerpt: 'Choosing between Steadfast, Pathao, RedX and Carrybee for COD parcels: what to compare, how to test with your own orders, and why to use more than one.',
  date: '2026-12-16',
  tag: 'Couriers',
  body: [
    { p: 'Steadfast, Pathao, RedX and Carrybee carry a large share of Bangladesh’s cash-on-delivery parcels. Sellers argue about which is best, but the honest answer is that it depends on your products, your areas and your customers, and it changes over time. Rate cards change too, so check each courier’s current charges in its merchant panel.' },
    { p: 'This guide gives you a way to decide with your own numbers instead of opinions.' },

    { h: 'What to compare' },
    { table: {
      head: ['What', 'Why it matters', 'How to check'],
      rows: [
        ['Delivery success rate', 'Every returned parcel costs delivery and return charges.', 'Your own delivered ÷ shipped, per courier and area'],
        ['Speed', 'Slower delivery means more refusals.', 'Days from booking to delivered, from your parcels'],
        ['Charges', 'Delivery, COD and return charges add up per parcel.', 'The courier’s current rate card and invoices'],
        ['COD payout', 'Cash held by the courier is cash you cannot use.', 'Days from delivered to paid, and payout accuracy'],
        ['Coverage', 'Some couriers are stronger in some districts.', 'Success rate and speed per district'],
        ['Tools', 'Booking, labels, status updates and partial delivery save hours.', 'API booking, webhooks, payment statements'],
        ['Support', 'Lost and stuck parcels need someone to answer.', 'How fast claims and complaints are settled'],
      ],
    } },

    { h: 'Test with your own parcels' },
    { steps: [
      'Connect two or more couriers.',
      'For a month, split similar orders between them by area.',
      'Compare success rate, days to deliver and days to get paid, per district.',
      'Keep the best courier for each area, and review every quarter.',
    ] },
    { tip: 'Compare only finished parcels (delivered or returned). Parcels still on the way make a courier look better than it is.' },

    { h: 'Use the customer’s own history' },
    { p: 'A customer’s delivery record can differ between couriers: some riders call before coming, some do not. Fullfilio’s fraud check shows each customer’s success rate with each courier, so you can send a parcel with the courier that has delivered to that customer before. See [how a courier fraud check works](/blog/courier-fraud-check-bangladesh).' },

    { h: 'Why one courier is not enough' },
    { list: [
      'A courier that is slow during Eid or a rush does not stop your business.',
      'You can send each area with the courier that delivers best there.',
      'Couriers know you can move parcels, which helps when you need a claim settled.',
    ] },
    { p: 'The usual objection is the work: separate panels, separate labels, separate payments. That is what an order management system removes.' },

    { h: 'Running several couriers from one screen' },
    { list: [
      'Connect Steadfast, Pathao, RedX and Carrybee once.',
      'Book many orders at once with any of them, three at a time with live progress; orders a courier already has are skipped ([bulk booking](/blog/bulk-courier-booking)).',
      'Print labels in one layout, whatever the courier.',
      'Status updates arrive by themselves; each parcel’s journey shows hubs, the rider and times where the courier provides them.',
      'The COD wallet shows what each courier owes you and checks every payout parcel by parcel: Steadfast and Pathao from their own systems, RedX and Carrybee from the statements you upload.',
      'Exchanges are booked as a parcel with a note for the rider, on the courier you choose.',
    ] },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'Which courier is best in Bangladesh for COD?', a: 'There is no single best one. Compare delivery success rate, speed and payout time for your own parcels, per area, and use the best courier for each area.' },
      { q: 'Can I use Steadfast and Pathao together?', a: 'Yes. Many sellers use two or more couriers. With an order management system you book, print and track all of them from one list.' },
      { q: 'How do I compare courier charges?', a: 'Use each courier’s current rate card from its merchant panel and your invoices. Add delivery, COD and return charges, then weigh them against the success rate, because returns cost more than a few taka difference in delivery charge.' },
    ] },
  ],
}
