import type { Draft } from '../blog-posts'

export const shopifyOrderManagement: Draft = {
  slug: 'shopify-order-management-bangladesh',
  title: 'Shopify order management in Bangladesh: COD, couriers, stock',
  excerpt: 'Shopify was not built for COD in Bangladesh. How to confirm, book, track and return Shopify COD orders with local couriers, and keep stock right.',
  date: '2026-12-16',
  tag: 'Integrations',
  body: [
    { p: 'Shopify is a good shop front: themes, checkout, product pages and apps. But its order screen assumes the customer has already paid and a global carrier will deliver. A Bangladeshi Shopify seller lives in a different world: almost every order is **cash on delivery**, every order needs a confirmation call, and parcels go with Steadfast, Pathao, RedX or Carrybee, whose panels Shopify does not know.' },
    { p: 'This guide shows where Shopify stops for a COD seller, what people usually add on top, and how to run the whole road in one place while you keep your Shopify store.' },

    { h: 'Where Shopify stops for a COD seller' },
    { list: [
      '**No confirmation step.** Shopify marks a COD order as pending payment. There is no place for “called, customer said yes”, “no answer” or “call back at 6”.',
      '**No fraud check from courier history.** Shopify’s fraud analysis looks at cards and IP addresses, not whether this phone number refused five parcels with Pathao last month.',
      '**No local courier booking.** Each courier is a separate app or panel, and their statuses do not come back to the order on their own.',
      '**Returns are manual.** A refused parcel has to be found, received, restocked and recorded by hand, in Shopify and in the courier panel.',
      '**No COD reconciliation.** Shopify cannot tell you which delivered parcels the courier has not paid for yet.',
      '**Profit without courier and return costs.** Shopify’s reports show sales, not what is left after delivery charges, return charges and ads.',
    ] },

    { h: 'Three ways sellers fill the gap' },
    { table: {
      head: ['Way', 'Good for', 'Watch out for'],
      rows: [
        ['Spreadsheet plus courier panels', 'The first months, under 20 orders a day', 'Typing every order twice, missed returns, no history per customer'],
        ['One Shopify app per job', 'Adding a single courier or a fraud check quickly', 'Several apps that do not talk to each other; calls, returns and profit still outside'],
        ['An order management system connected to Shopify', 'Teams with callers and packers, 30 or more orders a day', 'Check which way each thing syncs before you connect'],
      ],
    } },

    { h: 'How Fullfilio works with Shopify' },
    { p: 'Fullfilio connects to your Shopify store and takes over the work after the customer clicks “Complete order”. Your theme, checkout and products stay on Shopify.' },
    { h3: 'What comes in from Shopify' },
    { list: [
      'New orders within seconds, with the customer, address, products and where the order came from. Each imported order gets the tag “Fullfilio” in Shopify, so the filter “Tagged with: Fullfilio” shows what came in.',
      'Products, variants, collections and costs, so stock and profit line up.',
      'Abandoned checkouts. Your team sees who did not finish, calls them from an **Incomplete** list, and turns a checkout into a real order with one button.',
    ] },
    { h3: 'What goes back to Shopify' },
    { list: [
      'Fulfilment with the courier’s tracking number when the parcel is booked.',
      'Delivered and paid when the courier delivers, and a return when the parcel comes back.',
      'A partly delivered order: the items the customer kept are delivered, and the items sent back are recorded as a Shopify return once they are received.',
      'Stock changes, so you never sell what is promised elsewhere.',
      'Price changes made in Fullfilio, sent to the variant on Shopify.',
    ] },
    { tip: 'Each sync can be switched off per store. Many sellers keep stock sync off until their product list is matched, then turn it on.' },
    { p: 'The short version of the list is in [what syncs, and which way](/blog/connect-shopify-and-woocommerce).' },

    { h: 'A day with Shopify and Fullfilio' },
    { steps: [
      'Orders arrive from Shopify in **Web Orders**. Each shows the customer’s delivery history with the couriers and a risk label.',
      'Callers confirm orders and set a call status. Risky numbers can be asked for a small advance first.',
      'Confirmed orders are approved and get your own order number (1000, 1001 …).',
      'You book Steadfast, Pathao, RedX or Carrybee for all of them at once and print labels.',
      'Packers scan each parcel; the order moves to Ready to ship, and Shipped when it leaves.',
      'Courier updates move orders to Delivered or Return pending, and Shopify follows.',
      'Returned parcels are scanned back in; stock goes back up in Fullfilio and on Shopify.',
    ] },

    { h: 'Setting it up' },
    { steps: [
      'Connect your Shopify store from Sales channels and approve the app in your Shopify admin.',
      'Import your products and match any that already exist in Fullfilio (by SKU or by the store’s variant).',
      'Connect your couriers with their API details.',
      'Agree your call statuses with the team, and decide which orders need a call and which can be approved at once.',
      'Turn on stock sync once the products match.',
    ] },
    { p: 'If you do not have a Shopify store yet and only sell on Facebook, you may not need one: Fullfilio includes its own online store with checkout, your domain and pixels. Read the [buyer’s guide](/blog/best-order-management-software-bangladesh) to see what fits.' },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'Does Fullfilio replace my Shopify store?', a: 'No. Your store, theme and checkout stay on Shopify. Fullfilio runs the work after the order: calls, fraud checks, couriers, returns, stock and profit, and keeps Shopify up to date.' },
      { q: 'Which couriers can I book for Shopify orders?', a: 'Steadfast, Pathao, RedX and Carrybee, in bulk, with labels and status updates. See [how bulk booking works](/blog/bulk-courier-booking).' },
      { q: 'Will stock change twice when a parcel is returned?', a: 'No. When Fullfilio keeps the stock, it sets Shopify’s stock itself and Shopify does not restock again. Stock changes once.' },
      { q: 'Can I use Fullfilio with Shopify and WooCommerce at the same time?', a: 'One sales channel is active at a time. If you are moving from one to the other, switch when you are ready.' },
    ] },
  ],
}
