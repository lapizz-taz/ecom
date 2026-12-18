import type { Draft } from '../blog-posts'

export const codProfit: Draft = {
  slug: 'cod-profit-calculation',
  title: 'How to calculate the real profit of a COD order',
  excerpt: 'Sales are not profit. A worked example for Bangladeshi COD sellers: product cost, courier and COD charges, returns and ad spend, per order and per ad.',
  date: '2026-12-16',
  tag: 'Profit',
  body: [
    { p: 'Many online sellers in Bangladesh know their sales to the taka and their profit only roughly. The gap is in the costs that arrive later: the courier’s delivery and COD charges, the parcels that come back, and the ad spend behind each order. This guide shows how to count real profit per order and per ad, with a worked example.' },

    { h: 'The formula' },
    { p: '**Profit per delivered order** = what the customer paid − product cost − delivery charge − COD charge − packing − its share of ad spend.' },
    { p: 'And for each **returned order**: − delivery charge − return charge − any damaged items − its share of ad spend. A return earns nothing and still costs money, so returns must be counted against the orders that were delivered.' },

    { h: 'A worked example' },
    { p: 'Example numbers for one product over a month (replace them with your own):' },
    { table: {
      head: ['Item', 'Per order', 'Notes'],
      rows: [
        ['Selling price', '৳1,200', 'Paid by the customer at the door'],
        ['Product cost', '−৳520', 'From your purchase price'],
        ['Delivery charge', '−৳70', 'Paid to the courier'],
        ['COD charge', '−৳12', 'The courier’s fee for collecting cash, often 1%'],
        ['Packing', '−৳15', 'Box, poly, label'],
        ['Profit before ads and returns', '৳583', ''],
      ],
    } },
    { p: 'Now the month: 300 orders shipped, 60 returned (a 20% RTS rate), ৳45,000 spent on ads.' },
    { table: {
      head: ['Line', 'Amount'],
      rows: [
        ['240 delivered × ৳583', '৳1,39,920'],
        ['60 returned × (৳70 delivery + ৳35 return)', '−৳6,300'],
        ['Ad spend', '−৳45,000'],
        ['**Real profit**', '**৳88,620**'],
        ['Real profit per delivered order', '৳369'],
      ],
    } },
    { p: 'The order looked like ৳583 profit. The real number is ৳369, and every extra percent of returns or taka of ad cost comes straight out of it. With a 30% RTS rate (210 delivered, 90 returned) the same month falls to about ৳68,000.' },

    { h: 'Profit per ad, not per campaign' },
    { p: 'Ads Manager reports purchases when an order is placed. In COD, a placed order is not money. An ad can show a great cost per purchase and still lose money if its orders come back. Count each ad’s delivered orders, its returns and its spend, and judge it by profit.' },
    { tip: 'Only judge an ad on finished orders (delivered or returned). Orders still on the way are not yet profit or loss.' },

    { h: 'Common mistakes' },
    { list: [
      'Counting sales on the day of the order instead of when the cash arrives.',
      'Forgetting the return charge, or the damaged items in returned parcels.',
      'Using the selling price as stock value, so profit looks higher.',
      'Leaving out discounts, free delivery and advances already paid.',
      'Not checking that the courier actually paid for every delivered parcel.',
    ] },

    { h: 'How Fullfilio counts it' },
    { list: [
      'The dashboard counts each order’s profit from the day it is approved: its sale less product cost and courier charge.',
      'A returned order costs its delivery and return charges, less anything the customer paid (an advance or cash at the door).',
      'Ad spend from Meta, TikTok and Google, and ad costs entered by hand, is included.',
      'Each order is attributed to Paid, Organic, Direct or Referral, so profit can be split by ad.',
      'The Ads hub lists ads that lost money on their finished orders, in one sentence each.',
      'Courier invoices are checked parcel by parcel against what you expected, and the COD wallet shows what couriers still owe you.',
    ] },
    { p: 'For the habits that bring returns down, read [how to reduce RTS](/blog/reduce-rts-bangladesh).' },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'How do I calculate profit on a cash-on-delivery order?', a: 'Take the amount the customer paid and subtract product cost, delivery and COD charges, packing and its share of ad spend. Then subtract the delivery and return charges of returned orders across the same period.' },
      { q: 'Why is my bank balance lower than my sales?', a: 'Couriers pay in batches, take their fees first, and returned parcels earn nothing but still cost delivery and return charges. Check each payout parcel by parcel.' },
      { q: 'How do I know which Facebook ad is profitable?', a: 'Link each order to the ad it came from, wait until the orders are delivered or returned, and compare the profit of those orders with the ad’s spend.' },
    ] },
  ],
}
