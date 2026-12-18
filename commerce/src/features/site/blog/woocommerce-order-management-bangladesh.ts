import type { Draft } from '../blog-posts'

export const wooOrderManagement: Draft = {
  slug: 'woocommerce-order-management-bangladesh',
  title: 'WooCommerce order management in Bangladesh: COD guide',
  excerpt: 'Run WooCommerce COD orders in Bangladesh without five plugins: calls, fraud checks, bulk courier booking, returns and stock, synced to your site.',
  date: '2026-12-16',
  tag: 'Integrations',
  body: [
    { p: 'WooCommerce is popular with Bangladeshi sellers because it is flexible and you own the site. The usual price of that freedom is a pile of plugins: one for Steadfast, one for Pathao, one for a fraud check, one for invoices, one for SMS. Each has its own settings and updates, none of them share data, and a plugin update on a busy day can break checkout.' },
    { p: 'This guide covers what a WooCommerce COD seller needs after the order is placed, and how to run it from one place while WooCommerce keeps doing what it is good at: your products, your pages and your checkout.' },

    { h: 'What WooCommerce does and does not do for COD' },
    { table: {
      head: ['Job', 'WooCommerce on its own', 'With an order management system'],
      rows: [
        ['Take the order', 'Yes, with Cash on delivery as a payment method', 'Same, the order comes in within seconds'],
        ['Confirmation call', 'Only an order note', 'Call statuses per order, call history and follow-ups'],
        ['Fake order check', 'Needs a plugin per courier, or none', 'Delivery history across couriers on every order'],
        ['Courier booking', 'A plugin per courier', 'Steadfast, Pathao, RedX and Carrybee in bulk from one list'],
        ['Returned parcels', 'Find, restock and change status by hand', 'Return pending from the courier, scan to restock, site updated'],
        ['Courier payments', 'Not tracked', 'Expected cash per parcel checked against the courier’s payout'],
        ['Profit', 'Sales only', 'After product cost, courier and return charges and ads'],
      ],
    } },

    { h: 'How Fullfilio connects to WooCommerce' },
    { p: 'You install one WordPress plugin, **Fullfilio Connect**, and approve the connection on your own site. There are no API keys to copy between screens. From then on:' },
    { list: [
      'New orders reach Fullfilio within seconds, with the customer, address, items and the ad or source they came from.',
      'Products and variants come across so stock and costs line up; new products keep syncing.',
      'Status, fulfilment, delivery and returns go back to the order on your site.',
      'Stock changes go both ways, so the site never sells what the warehouse does not have.',
      'A price changed in Fullfilio is set on the WooCommerce product (regular price, or a sale price when there is a compare-at price).',
      'The plugin can ask a risky customer for a small advance at checkout, paid by bKash or PayStation, before the order is placed.',
      'First-party ad tracking records which ad brought each order, for the [real profit per ad](/blog/cod-profit-calculation).',
    ] },
    { tip: 'Turn plugins off one at a time as Fullfilio takes over their job, starting with courier plugins. Fewer plugins means a faster site and fewer broken updates.' },

    { h: 'Booking couriers for WooCommerce orders' },
    { p: 'Approved orders wait in **Approved Orders**. Select them, pick the courier, and Fullfilio books them three at a time with live progress, skipping any order the courier already has. Labels print in your own layout from the label builder. You do not need to choose a district: it is read from the address, and Pathao or RedX get their zone from it too. See [how bulk booking works](/blog/bulk-courier-booking).' },

    { h: 'Stopping fake orders at checkout' },
    { p: 'The cheapest fake order is the one that never gets placed. With the plugin, a number with a poor delivery record can be asked for an advance (for example ৳55) at checkout. Genuine customers pay it and the order goes through; most pranksters leave. Orders that still get through are checked again in Fullfilio with the full courier history. Read [how a courier fraud check works](/blog/courier-fraud-check-bangladesh).' },

    { p: 'Comparing tools before you choose? Start with the [order management software buyer’s guide](/blog/best-order-management-software-bangladesh).' },
    { h: 'Setting it up' },
    { steps: [
      'In Fullfilio, open Sales channels, choose WooCommerce and download the Fullfilio Connect plugin.',
      'Install it in WordPress (Plugins → Add new → Upload) and approve the connection.',
      'Import products and match the ones you already have.',
      'Connect your couriers and set your call statuses.',
      'Turn on stock sync and, if you want it, the advance at checkout.',
    ] },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'Do I still need a Steadfast or Pathao plugin on WooCommerce?', a: 'No. Courier booking, labels and status updates happen in Fullfilio and the order on your site is updated. You can remove courier plugins once you have moved over.' },
      { q: 'Will the plugin slow my site down?', a: 'The plugin sends orders and receives updates in the background. It replaces several plugins, so most sites get lighter, not heavier.' },
      { q: 'Can I still edit orders in WooCommerce?', a: 'You can, but it is easier to work in one place. Fullfilio keeps WooCommerce up to date with status, fulfilment, stock and prices.' },
      { q: 'Does it work with Shopify too?', a: 'Yes, see [Shopify order management in Bangladesh](/blog/shopify-order-management-bangladesh). One sales channel is active at a time.' },
    ] },
  ],
}
