import type { Draft } from '../blog-posts'

export const facebookPageOrders: Draft = {
  slug: 'facebook-page-order-management',
  title: 'Facebook page order management: Messenger to delivered',
  excerpt: 'For f-commerce sellers in Bangladesh: turn Messenger, Instagram and WhatsApp chats into orders, confirm them, book couriers and follow every parcel.',
  date: '2026-12-16',
  tag: 'Guide',
  body: [
    { p: 'Most online businesses in Bangladesh sell through a Facebook page. Customers comment “price?”, message the page, send a screenshot of the product, and type their address in three messages. A moderator copies it into a notebook or a spreadsheet, someone calls, someone else books the courier. Every hand-over is a place where an order gets lost, a number is typed wrong, or the same customer is booked twice.' },
    { p: 'This guide shows how to run a Facebook page business on one list, from the first message to the delivered parcel.' },

    { h: 'Where Facebook orders get lost' },
    { list: [
      'Messages answered late, so the customer buys elsewhere.',
      'Comments asking the price that nobody replies to.',
      'Orders written down but never entered, or entered twice.',
      'Addresses copied wrongly into the courier panel.',
      'No record of who called, what the customer said, or which orders were cancelled.',
      'No idea which ad or post brought the order.',
    ] },

    { h: 'One inbox for every chat' },
    { p: 'Put Facebook Messenger, Instagram and WhatsApp in one inbox, with comments beside them. Fullfilio’s inbox does this: the team sees every conversation, who is answering it, labels and follow-ups, and can create an order without leaving the chat. The order is linked to the conversation, so anyone can see the chat behind it.' },

    { h: 'Turning a chat into an order' },
    { steps: [
      'Start a new order from the chat; it stays linked to the conversation.',
      'Add the products with their pictures, sizes and prices.',
      'Paste the address; the district is found from it.',
      'Choose what happens next: approve now, run the fraud check first, or send to Web Orders for a call.',
    ] },

    { h: 'Confirming and calling' },
    { p: 'Orders that need a call wait in **Web Orders**, in tabs by call status: new, follow-up, no response, advance needed, and so on. Each order shows the customer’s delivery history with the couriers, so callers know which orders need care. Read [how a courier fraud check works](/blog/courier-fraud-check-bangladesh).' },
    { tip: 'Give moderators the Moderator role: they answer chats and comments and create orders, without seeing costs, profit or settings.' },

    { h: 'Answering faster with an AI assistant' },
    { p: 'At night, during sales or after a live video, chats arrive faster than a team can answer. An AI assistant can answer product questions, send product photos with prices, collect the name, number and address, and place the order after the customer says yes, in Bangla, English or Banglish. It hands the chat to your team whenever it cannot help. See [an AI sales agent for Messenger](/blog/messenger-ai-sales-agent-bangladesh).' },

    { h: 'Comments and live videos' },
    { p: 'Comment replies can answer “price?” under a post or send the details to the customer’s inbox, and remove comments with abusive words automatically. In a Facebook Live, customers can comment a product code (such as “R12 7”) to claim it; each claim gets a private message, and the team turns a customer’s claims into one order.' },

    { h: 'After the order' },
    { list: [
      'Book Steadfast, Pathao, RedX or Carrybee for many orders at once ([how](/blog/bulk-courier-booking)).',
      'Scan parcels as they are packed and when they leave.',
      'Follow each parcel from the courier’s updates; returns go back into stock when scanned.',
      'See which ad or post brought each order, and the [real profit](/blog/cod-profit-calculation) after courier and ad costs.',
    ] },

    { h: 'Do I need a website?' },
    { p: 'Not to start. Many pages sell only through chats. A simple website helps with ads, trust and customers who prefer to order themselves. Fullfilio includes its own online store with checkout, your own domain and pixels, or you can connect [Shopify](/blog/shopify-order-management-bangladesh) or [WooCommerce](/blog/woocommerce-order-management-bangladesh).' },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'How do I manage orders from my Facebook page?', a: 'Use one inbox for Messenger, Instagram and WhatsApp, create the order from the chat, confirm it by phone with a recorded call status, check the number’s courier history, and book the courier from the same list.' },
      { q: 'Can my moderators create orders without seeing profit?', a: 'Yes. The Moderator role can answer messages and comments and create orders, and nothing else.' },
      { q: 'Can the AI take orders in Banglish?', a: 'Yes. It replies in the customer’s language (Bangla, English or Banglish), shows a summary with the total in taka, and places the order only after the customer confirms.' },
    ] },
  ],
}
