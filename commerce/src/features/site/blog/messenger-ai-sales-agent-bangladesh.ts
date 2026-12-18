import type { Draft } from '../blog-posts'

export const messengerAi: Draft = {
  slug: 'messenger-ai-sales-agent-bangladesh',
  title: 'An AI sales agent for Messenger: taking orders in Banglish',
  excerpt: 'How an AI assistant answers Bangladeshi customers on Messenger, Instagram and WhatsApp, shows products with prices, takes orders and hands over.',
  date: '2026-12-16',
  tag: 'AI',
  body: [
    { p: '“Price koto?”, “ring ache?”, “Delivery charge koto?”, “order korte chai”. A Facebook page that runs ads gets the same questions hundreds of times a day, often at midnight. Customers who wait an hour for an answer buy from the next page. Hiring more moderators helps until the next sale doubles the messages again.' },
    { p: 'An AI sales agent answers these chats in seconds from your own product list, prices and delivery charges, takes the order, and hands the chat to your team when it should. This guide explains what a good one does, what it must never do, and how Fullfilio’s works.' },

    { h: 'What it should do' },
    { list: [
      '**Answer in the customer’s language.** Bangla, English or Banglish, following the customer’s own messages.',
      '**Use your real data.** Prices, sizes, colours and stock from your catalogue, and delivery charges from your own delivery zones, never invented numbers.',
      '**Show products.** When a customer asks for rings, send the rings you have in stock, each with its photo, price and link.',
      '**Understand photos and voice notes.** Match a screenshot to the product, and write down a voice note.',
      '**Take the order properly.** Collect the product, size, quantity, name, mobile and address, show a summary with the total in taka, and place the order only after the customer says yes.',
      '**Track orders.** Tell a customer the status of their own order, and only theirs.',
      '**Hand over.** Pass complaints, refunds, damaged items and anything it cannot answer to a person.',
    ] },

    { h: 'What it must never do' },
    { list: [
      'Make up a price, a discount or a delivery time.',
      'Place an order the customer did not confirm.',
      'Tell one customer about another customer’s order.',
      'Keep arguing with a customer who wants a person.',
      'Change or cancel an order that is already printed or on its way.',
    ] },

    { h: 'How Fullfilio’s AI assistant works' },
    { p: 'Fullfilio AI answers on Facebook Messenger, Instagram and WhatsApp, inside the same inbox your team uses. Its answers come from the store itself: the catalogue, stock, your delivery zones and the setup answers you give it (what you sell, payment, returns, opening the parcel, pre-orders).' },
    { steps: [
      'A customer asks “bracelet ache?”. The assistant sends the bracelets in stock with their photos and prices, then asks which one.',
      'The customer replies to a photo: “eta nibo”. The assistant knows which product that is.',
      'It asks for the name, mobile number and address with area and district.',
      'It shows a summary: products, delivery charge for that area, total, cash on delivery.',
      'The customer says “ji confirm”. The order is placed, with the real order number in the reply.',
      'The order lands in Web Orders (or approved, as you choose), linked to the chat, and goes through your usual fraud check and courier booking.',
    ] },
    { p: 'Your team can take over any chat with one button; a reply from a person pauses the assistant in that chat. Chats it could not answer wait in an **Unreplied** list, and reports of damaged or wrong items become tickets.' },

    { h: 'Training it' },
    { list: [
      'A short setup: what you sell, delivery charges by area, payment, returns, reply language and an example reply in your brand’s voice.',
      'Approved answers for your common questions, and documents such as a size guide.',
      'Teach from real chats: pick a reply your team wrote and save it as the right answer.',
      'Test it in a practice chat that sends nothing and places no order.',
      'Changes reach customers only after you publish a version, and older versions can be restored.',
    ] },

    { h: 'Comments and ads' },
    { p: 'The same assistant can reply under Facebook and Instagram comments, in public or by private message, and remove abusive comments. When a chat starts from a click-to-Messenger ad, it knows which ad, so “price?” means the product in that ad, and orders from that chat are credited to the ad.' },

    { p: 'Orders the assistant takes are checked like any other: see [how a courier fraud check works](/blog/courier-fraud-check-bangladesh).' },
    { h: 'Is it worth it?' },
    { p: 'Count the chats your page gets after 10 pm, on weekends and during sales, and how many of them never became orders. If even a few a day are lost to slow replies, an assistant that answers in seconds pays for itself. Keep your team for what people do best: difficult customers, complaints and checking advances.' },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'Can an AI chatbot reply in Banglish?', a: 'Yes. Fullfilio AI follows the customer’s own language: Bangla script, English or Banglish written in English letters. You can also fix the reply language for your page.' },
      { q: 'Will the AI give wrong prices?', a: 'Prices, stock and delivery charges come from your store’s own data, and the order summary is written from those numbers, not by the AI. If it cannot find an answer, it hands the chat to your team.' },
      { q: 'Does it work with WhatsApp?', a: 'Yes, as well as Facebook Messenger and Instagram, in the same inbox.' },
      { q: 'What happens to orders the AI takes?', a: 'They are normal orders: they go to Web Orders (or approved, as you choose), linked to the chat, and through your usual fraud check, courier booking and returns. See [managing orders from a Facebook page](/blog/facebook-page-order-management).' },
    ] },
  ],
}
