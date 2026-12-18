import type { Draft } from '../blog-posts'

export const inventoryManagement: Draft = {
  slug: 'inventory-management-online-sellers-bangladesh',
  title: 'Stock management for online sellers in Bangladesh',
  excerpt: 'Why stock goes wrong for COD sellers, and a simple system that fixes it: stock per size and colour, returns counted back, alerts, racks and two-way sync.',
  date: '2026-12-16',
  tag: 'Inventory',
  body: [
    { p: 'Ask a growing Facebook or Shopify seller what goes wrong with stock and you hear the same stories. A customer orders a size that sold out yesterday. A returned parcel sits in a corner for a month and the dress in it is never sold again. The website says 12 in stock and the shelf has 4. Ads keep running for a product that has run out.' },
    { p: 'None of this needs an expensive warehouse system. It needs stock to change at the right moments, by itself, and a few habits at the packing table. This guide sets them out.' },

    { h: 'Why stock goes wrong in a COD business' },
    { list: [
      '**Stock is counted per product, not per variant.** “Kurti: 30” says nothing about how many are size M in blue.',
      '**Stock moves in more than one place.** A sale on Facebook, a sale on the website and an exchange are typed into different places, or not at all.',
      '**Returns are not counted back.** In COD, 15 to 30 out of 100 parcels can come back. If returned items are not put back into stock, every month your count drifts further from the shelf.',
      '**Partly delivered parcels.** The customer keeps one item and sends two back. Without a record, nobody knows which two.',
      '**Nobody knows where things are.** New packers waste time hunting, and mistakes go out in the parcel.',
    ] },

    { h: 'The moments stock should change' },
    { table: {
      head: ['Moment', 'What should happen to stock'],
      rows: [
        ['Order approved', 'The items are held for that order, so nobody else sells them.'],
        ['Order cancelled before shipping', 'The hold is released.'],
        ['Parcel returned and scanned in', 'The items go back into stock, once.'],
        ['Partly delivered', 'Only the items that came back go back, marked as restock or damaged.'],
        ['Exchange', 'The new item goes out, the old one comes back on the original order.'],
        ['Purchase received', 'Stock goes up and the cost price is recorded for profit.'],
        ['Sold on Shopify or WooCommerce', 'The same stock is used, in both directions.'],
      ],
    } },
    { p: 'In Fullfilio each of these happens by itself from the order’s status and from scanning, so the count stays close to the shelf without a weekly recount.' },

    { h: 'Stock per size and colour' },
    { p: 'Keep stock at the level customers choose: the variant. A product with three sizes and two colours has six stock numbers. Fullfilio stores stock per variant, shows it with a picture when you add products to an order, and warns when a line would sell more than you have.' },

    { h: 'Returns and damaged items' },
    { p: 'When a refused parcel comes back, scan its label in **Scan parcels → Returned**. The order becomes Returned and its items go back into stock. If only part of the parcel came back, a popup lists the items with their size and you tick what arrived, as Restock or Damaged, so damaged items are not sold again. Read more in [how returns (RTS) work](/blog/how-returns-rts-work).' },

    { h: 'Racks, shelves and packing' },
    { p: 'Once you have more than a few dozen products, the time goes into finding them. Fullfilio’s **Warehouse Map** lets you set out your racks and shelves on a floor plan by tapping, and put each product (or one size or colour) on a rack and shelf. In **Packing**, each order shows every product as a picture with its rack and shelf; a packer ticks each item and marks the parcel Ready to ship. “Can’t find it?” shows the shelf on the map.' },

    { h: 'Reports that help you buy' },
    { list: [
      '**Low-stock alerts** before a best seller runs out.',
      '**Dead stock**: what has not sold for weeks and is tying up cash.',
      '**ABC analysis**: the few products that make most of your sales, so you never run out of them.',
      '**A forecast** of how long current stock will last at today’s pace.',
      '**Purchases** from suppliers, with cost prices that feed [real profit per order](/blog/cod-profit-calculation).',
    ] },

    { h: 'Two-way sync with your website' },
    { p: 'If you sell on Shopify or WooCommerce, the same stock should be used everywhere. With stock sync on, a sale anywhere lowers stock everywhere, and a return raises it once. See the guides for [Shopify](/blog/shopify-order-management-bangladesh) and [WooCommerce](/blog/woocommerce-order-management-bangladesh).' },

    { p: 'Stock is one part of order management; the [buyer’s guide](/blog/best-order-management-software-bangladesh) covers the rest of the road from order to collected cash.' },
    { h: 'A weekly routine that keeps it right' },
    { steps: [
      'Scan every returned parcel the day it arrives.',
      'Check the low-stock list before ordering from suppliers.',
      'Count one rack a week and correct any difference with a reason.',
      'Look at dead stock once a month and decide: discount, bundle or stop.',
    ] },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'What is the best way to manage stock for a Facebook page business?', a: 'Keep stock per size and colour in one system that takes every order, so each sale and each return changes the same number. Scanning returned parcels back in is the habit that matters most in a COD business.' },
      { q: 'Do I need a separate inventory software?', a: 'Not if your order system keeps stock per variant, counts returns back and syncs with your website. Separate tools for orders and stock drift apart.' },
      { q: 'Can I manage stock across more than one branch?', a: 'Yes. Fullfilio supports more than one branch, each with its own stock.' },
    ] },
  ],
}
