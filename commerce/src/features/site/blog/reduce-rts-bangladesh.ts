import type { Draft } from '../blog-posts'

export const reduceRts: Draft = {
  slug: 'reduce-rts-bangladesh',
  title: 'How to reduce RTS (returned parcels) in Bangladesh',
  excerpt: '15 to 30 out of 100 COD parcels coming back is common. Ten practical ways to bring your RTS rate down, and how to measure it so you know it worked.',
  date: '2026-12-16',
  tag: 'Guide',
  body: [
    { p: '**RTS** (return to sender) is the parcel the customer does not accept. In cash-on-delivery commerce it is the largest hidden cost: you pay the delivery charge, then the return charge, your stock is stuck with the courier for days, and a product may come back damaged. Return rates of 15% to 30% are common for Bangladeshi Facebook and website sellers.' },
    { p: 'The good news: RTS is not luck. Most returns come from a few causes you can fix before the parcel leaves.' },

    { h: 'First, measure it properly' },
    { p: 'RTS rate = parcels returned ÷ parcels shipped, over the same period. Count only parcels that have finished their journey (delivered or returned); parcels still on the way make the rate look better than it is. Measure it per product, per courier, per area and per ad, because the average hides where the problem is.' },
    { table: {
      head: ['Split by', 'What it tells you'],
      rows: [
        ['Product', 'Photos, sizes or quality that do not match the parcel'],
        ['Courier and area', 'Where a courier is slow, or riders do not call'],
        ['Ad or campaign', 'Ads that bring impulse buyers who refuse at the door'],
        ['Caller', 'Confirmation calls that are too short or skipped'],
        ['Days to deliver', 'How much each extra day costs you in refusals'],
      ],
    } },

    { h: 'Ten ways to cut returns' },
    { h3: '1. Check courier history before shipping' },
    { p: 'A number that refused most of its past parcels will probably refuse yours. Check every order and ask risky ones for an advance. See [how a courier fraud check works](/blog/courier-fraud-check-bangladesh).' },
    { h3: '2. Make the confirmation call count' },
    { p: 'Confirm the product, size, colour, total price including delivery, and the delivery address. Ask when they will be available. A call that only asks “did you order?” confirms nothing.' },
    { h3: '3. Ask for an advance where it matters' },
    { p: 'For risky numbers, large orders or far areas, ask for the delivery charge in advance by bKash. A customer who has paid something rarely refuses.' },
    { h3: '4. Ship fast' },
    { p: 'Every day between order and delivery gives the customer time to change their mind or buy elsewhere. Book couriers the same day; [bulk booking](/blog/bulk-courier-booking) makes that possible on busy days.' },
    { h3: '5. Choose the courier per area' },
    { p: 'Couriers are not equally good everywhere. Compare each courier’s success rate for your own parcels by area and use the one that delivers best there. See [choosing a courier](/blog/choose-courier-steadfast-pathao-redx-carrybee).' },
    { h3: '6. Merge duplicate orders' },
    { p: 'Customers often order twice by mistake. Two parcels to one person means one comes back. Merge orders from the same phone or address placed close together.' },
    { h3: '7. Keep photos and descriptions honest' },
    { p: 'If returns cluster on one product, look at its photos and size chart first. “Looks different from the picture” is the most common reason customers give.' },
    { h3: '8. Watch which ads bring returns' },
    { p: 'Some ads bring curious clickers, not buyers. Judge ads by delivered orders and profit, not by orders placed. See [real profit per COD order](/blog/cod-profit-calculation).' },
    { h3: '9. Allow partial delivery' },
    { p: 'When a customer wants one item of three, let the rider deliver that one and bring the rest back. A partly delivered parcel is better than a full return, provided you record what came back.' },
    { h3: '10. Follow up parcels that stop moving' },
    { p: 'A parcel stuck at a hub for days usually becomes a return. Find stuck parcels early and chase the courier.' },

    { h: 'How Fullfilio helps' },
    { list: [
      'A fraud check with courier history on every order, and an advance at checkout for risky numbers.',
      'Call statuses and call history, so every order gets a proper call.',
      'Bulk booking with Steadfast, Pathao, RedX and Carrybee, and each customer’s success rate with each courier.',
      'Duplicate detection and merging.',
      'Partly delivered parcels recorded item by item, with Restock or Damaged.',
      'Each parcel’s journey from the courier, and the cost of every return in its profit.',
      'An Ads hub that flags ads whose finished orders lost money or came back 30% of the time or more.',
    ] },

    { h: 'Questions sellers ask' },
    { faq: [
      { q: 'What does RTS mean in courier service?', a: 'Return to sender: a parcel that was not delivered, usually because the customer refused it or could not be reached, and goes back to the seller.' },
      { q: 'What is a normal RTS rate in Bangladesh?', a: 'Many COD sellers see 15% to 30%. It varies a lot by product, area and how orders are confirmed, so compare your own months rather than other shops.' },
      { q: 'Who pays the return charge?', a: 'Usually the seller, on top of the delivery charge. That is why each return costs more than a lost sale. See [how returns (RTS) work](/blog/how-returns-rts-work).' },
    ] },
  ],
}
