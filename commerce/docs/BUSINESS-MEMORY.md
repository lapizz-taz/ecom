# Fullfilio: business memory

The one page to read before any product, pricing, marketing or sales decision.
Last updated: 29 Dec 2026.

## What Fullfilio is

**Order management for cash-on-delivery (COD) online sellers in Bangladesh.** One place for
orders, fake-order (fraud) checks, courier booking, returns, stock and real profit. Works on its
own, or with the seller's Shopify or WooCommerce store.

- Website: fullfilio.com. The admin and Super Admin live on the same site.
- The website's look (redesigned 26 Nov 2026 with the unslop skill, `.claude/skills/unslop`): the packing table at dusk, a
  warm near-black (and a warm paper white version), Instrument Sans with Geist Mono, the blue glow buttons kept, and the app
  itself (the dashboard demo) as the hero's picture. The Steadfast parcel label drawn in code was removed from every page on
  6 Dec 2026 (the home hero, sign-in, sign-up and the password pages). Since 5 Dec 2026 every page has that look: contact, blog and
  posts, privacy, terms, data deletion, 404, the store-missing and unreachable pages, and sign-in, sign-up and the password pages
  (light or dark with the admin's theme, the dark panel on the right with the headline and six features); the theme editor demo's products are
  jewellery drawn in code (`src/features/site/product-art.tsx`). Every section, demo, form, price, link and pixel event stayed.
- SEO (16 Dec 2026, the owner's "/seo fullfilio.com" and "fix all, write blogs"; published 17 Dec 2026, live af0400b, its build passed; no SQL; checked live: the home page HTML has Starter ৳1,600, Growth ৳3,100 and Pro ৳5,990 and the structured data lowPrice 1600, highPrice 5990, the sitemap 20 pages, the new guides and their pictures answer 200):
  the crawled home page showed "Plans are being updated." where the prices are (the plans load in the browser; the build's HTML had
  none). Now the build reads the plans once (public_signup_options, `scripts/prerender-site.mjs`) and puts them in the HTML, and in
  dist/_site/offers.json, which the Worker turns into the home page's structured data (SoftwareApplication offers in BDT; the app
  adds them too once the plans load). Without them (no database address) the pricing is left as empty cards, never the note.
  Home h1 "Order management for COD sellers in Bangladesh" (was "The order system for online sellers in Bangladesh"); descriptions
  within 155 characters; sitemap dates for home and contact. Blog: 10 new guides (`src/features/site/blog/`, about 800 to 1,400
  words each, from a look at Nuport's and other Bangladeshi tools' pages: best order management software Bangladesh, Shopify,
  WooCommerce, stock management, courier fraud check, reduce RTS, COD profit, Facebook page orders, AI sales agent for Messenger,
  choosing a courier), each with its own sharing picture (`scripts/make-blog-images.mjs` → public/media/blog/), FAQ structured
  data, tables, links between posts, "Read next" by topic; the footer has a Guides column on every page. "eCom Drive", the owner's
  second competitor, was not found under that name. Prices in the posts are the plans as of December 2026 (Starter ৳1,600 …).
- Open sky (18 Dec 2026, the owner's ask and reference pictures; published 18 Dec 2026, live e2a6541, its build passed; no SQL): the
  home page's hero is the owner's photo of clouds from above (`public/media/site/sky-1800.webp`, `sky-900.webp`), a soft blue
  gradient at the top fading to white into the page, white headline (52 px, phone 32 px) and line (14 px, phone 13 px), small
  buttons (32 px, 7 px corners), small logo chips, and the dashboard demo in a frosted frame on the clouds. The header floats over
  the sky in white and turns solid on scroll (SiteHeader overSky). Below: centred section headings with a small label, white
  cards, pale blue-grey bands between sections, round chips for each feature's list, and one band in the logo's blue at the end.
  The white version is the default now (a cool white #fbfcfe, navy ink, blue buttons); the black version stays on the toggle.
  Every section, word, demo, price, link and pixel event is as before; other website pages take the new colours. Taken from the
  reference: only the light, airy feel, not its layout or text.
  Since live 438441c (18 Dec 2026, build passed; no SQL for these): the headline smaller (phone 28 px, computer 44 px) and the line
  under it 12 / 13 px; no black version at all (the toggle is gone, "there is no black theme for now", the owner: it does not go
  with the sky); Start for free and Watch the tour back in the old 3D button style (36 px, 10 px corners); the courier and store
  logos as one plain line. The installed app (start_url "/") opens the home page when signed out and the business dashboard when
  signed in (`openPlatformAsApp`, `signedInHint` in `src/lib/app-install.ts`).
  Since live f200e59 (20 Dec 2026, the owner: the installed app showed the home page before the dashboard): a small inline
  script at the top of index.html's body leaves "/" for /admin before the home page is drawn when the app runs installed, the
  page is the website's own (#ff-boot says platform for this host) and someone is signed in; its hash is in the CSP lists
  (`public/_headers`, `vercel.json`), tested in `boot-screen.test.ts`. Not tried on a real installed phone app.
  Since live b62cfdc (19 Dec 2026, the owner: the demo looked flat, "perfect rectangle like PC screen", then "small, but
  perfect"; no SQL): the hero's dashboard demo is 820 px wide in a 16:10 frame like a computer screen, with a window bar
  (three dots, fullfilio.com/admin); the Orders chart fills the height; phones unchanged.
- Website header menu (18 Dec 2026, the owner: "the fullfilio.com homepage menu, change the design of that"; published 18 Dec
  2026, live 81fee78, its build passed; no SQL; `SiteHeader` in `src/features/site/site-chrome.tsx`): on a computer the six links sit
  in one frosted capsule in the middle of the bar (white glass over the sky, a quiet grey capsule once scrolled), a soft pill under
  the link the pointer is on, Log in and Sign up on the right. On a phone the menu opens as a full panel under the bar: big links with
  hairlines and an arrow, then Sign up and Log in as two full-width buttons; the page behind does not scroll, Escape, a link or a new
  page closes it. Same links as before.
  Taken back on 19 Dec 2026 (the owner: "make the menu like before … when scrolling the menu should not be seen … plain text, no
  round circle"; live f71e40d, its build passed; no SQL): the links are plain text on the right again, Log in plain text, Sign up the
  blue button, and on a phone a plain list under the bar. The header is no longer sticky: it sits at the top of the page (over the
  sky on the home page) and scrolls away with it.
  Since live f200e59 (20 Dec 2026, the owner: "a nice animation when the home page menu opens"; build passed; no SQL): on a phone
  the list unfolds under the bar on a soft, slowing curve and its links slide in one after another (.site-menu in index.css;
  nothing with reduced motion). The same animation was first put on the admin's phone menu by mistake and taken off it.
- A light website redesign (14 and 15 Dec 2026, from the owner's reference pictures) was built on the work branch and dropped
  at the owner's word ("leave the design, no need"); nothing of it was published. The website is as above.
- The new-order notification ask (14 Dec 2026, the owner's video; published 15 Dec 2026, live b01521b, its build passed): a dark card whose top glows in the logo's blue (the owner
  tried an all-blue card and sky blue on 15 Dec 2026 and kept this), a blue bell drawn in code that swings every few seconds (still with reduced motion), "Never miss an order", Not now / Turn on
  (`src/features/shell/notify-ask.tsx`). Shown once per device in the installed app and now on computers too (not in a phone's
  browser, which gets the install guide first).
- A dashboard top with a greeting and a large Sales card (14 Dec 2026, published 15 Dec 2026, live b01521b) was taken back (live 4c9b6a4, its build passed)
  the same day at the owner's word ("I want the old dashboard design"); the dashboard is as below.
- The admin's look (unslop, since 5 Dec 2026; admin and Super Admin only, `html.admin` in `index.css`; stores keep their own):
  Instrument Sans with Geist Mono for order numbers, counts and figures, a warm graphite grey, the logo's blue (#2142e7, dark
  #8ea0ff) for the main action, selection and links, status tags as small square-cornered labels, table headings and labels in
  sentence case, the open status tab as a raised step on a grey track, selected filter chips in a quiet grey, two weights (regular,
  medium), every group of figures on a page as one strip with hairline dividers (StatGroup in `stat-card.tsx`), empty states with
  a plain icon instead of a framed tile, no gradients, glows or emoji in the interface. The dashboard is titled with the business's name ("Figures
  for today"): one strip of four headline numbers with the change against the period before, "Orders now" (every order's stage in
  one bar, Pending (web) → Pending → Ready (RTS) → Shipped → Delivered, returns, cancelled, preorders and lost below it, each a
  link), "Needs your attention" beside it, the team's help picture, then the same cards as before (Customize still moves and hides them). Since 11 Dec 2026
  (the owner's marked area of the Apple-skill redesign; published 11 Dec 2026, live a2b12c3, its build passed; no SQL): "Orders now" is the widest card
  with 28 px counts, the stage most active orders wait at (of the first four) is drawn in green with a line "Most active orders are at …" linking to it
  (the owner: "keep that green"), and "Needs your attention" sits above a compact help link card in the column beside it. Since live f7bdd0a (11 Dec 2026): Orders now's text is smaller (title 15 px, counts 22 px) and it comes in on an ease-out curve (the bar grows stage by stage, the counts count up, labels fade in; none with reduced motion); the help card keeps its small whole picture beside the text (the owner tried the picture over the whole card and chose this). The rest of that redesign
  (grouped Business overview, View all links, Sales as the main chart) and the audit fixes (44 px touch targets, AA status colours) are not published.
  Since live 81fee78 (18 Dec 2026, the owner's picture: "make number smaller … it looks like more rectangle", like the website's demo;
  build passed; no SQL): Sales, Orders, Average order and Profit are four separate cards with gaps instead of one strip, every dashboard
  card has 16 px corners, a lighter border and one quiet shadow, and the figures are smaller (headline 20 px, phone 18 px; Orders now's
  counts 18 px; Business overview 17 px). A redesigned admin menu (a blue tint for the open page, a phone tab bar) and sign-in, sign-up
  and onboarding pages on the sky were built the same day and not published, at the owner's word (the menu meant was the website's;
  "don't change login, sign up pages and onboard"); they are on the work branch in commit d771c5d. No row of quick-action
  buttons under the figures (since 6 Dec 2026): New order is in the top bar, the rest in the menu.
- The admin menu (since 6 Dec 2026, `src/features/shell/nav-config.tsx`; 15 items since 9 Dec 2026: AI Messaging, built and
  published that day (see "AI Messaging" under Messaging below), and Marketing Messages (SMS, Email and WhatsApp, taken out
  of Messaging the same day at the owner's word; first item under Growth; published 9 Dec 2026, live 10a2d80, its build passed): 13 items
  instead of 19 on 6 Dec, every page kept with the permission it had (visibleNav): Purchase under Inventory, Ads with Marketing (Ads &
  Marketing: Coupons, SMS Automations), Reports in Finance & Reports. Pages from a merged menu sit under a small heading; Settings
  and Support & Logs sit under a hairline. Someone with only one old menu's permission (SMS only) opens that page from the item.
  Each page is listed once (67 menu pages with the AI assistant since Comment replies, AI Trainer and AI Product Map were added on 7 Dec 2026, 98 before; Messaging's first item is Unified Inbox, with Messages and AI Management under it
  while the AI assistant is on, two views of the one page): a page's tabs are not listed on their own (MORE_PAGES keeps them findable by
  name in Find in menu and Ctrl K, and lights up their item); Finance and HR have a tab row on each of their pages (SectionTabs).
- Scan parcels (since 6 Dec 2026): the mode is one switch (RTS, Shipped, Returned, Look up) and each scan's result is one coloured
  panel (green done, amber already done or partly delivered, red a problem) with the order it found. New order's After creating
  is one choice (Approve now, Run the fraud check first, Send to Web Orders) and the button names it ("Create and approve", "Create
  and run the check", "Create and send to Web Orders"). Rows of tabs and chips that swipe sideways hide their scrollbar (no-scrollbar).
- Brand icons (11 Dec 2026, from the owner's pack `brand-icons_1.zip`; published 11 Dec 2026, live 1b1fb97, its build passed; no SQL): the official files in
  `public/brand-icons/` (svg: facebook, instagram, messenger, meta, tiktok, shopify, woocommerce; png, 1024 px: meta-business-suite,
  pathao, steadfast, carrybee, redx, bkash, paystation; README there). One component shows them everywhere,
  `src/components/brand/brand-logo.tsx` (BrandLogo with a brand and a size, BrandLogoFor with the name the app uses: a courier
  provider, a gateway, a channel, an inbox platform). The owner's rule: never draw, generate or hand-code these brands' icons, no
  icon-library stand-ins, emoji or letters in a circle; own colours and shape, never stretched or recoloured, alt text with the name.
  `platform-logos.tsx` (drawn Shopify and WooCommerce) and the drawn Facebook, Instagram, Meta, TikTok and courier marks were
  removed. PayStation's file is a dark mark on a transparent background, so in the dark admin it sits on a small white tile (its
  colours untouched). Added the same day from the owner's second pack (`extra-icons_3.zip`) and pictures: Google Ads (png, every
  Google ad spot: App integrations, Ads hub, ad tracking), SSLCommerz (png) and Fullfilio's own services as blue tiles (svg: sms,
  cloud-calling, website-api, courier-history) on App integrations. WhatsApp since 11 Dec 2026 (live a2b12c3): the owner's WhatsApp Business icon
  (png/whatsapp-business.png, cut from the backdrop it was sent on), brand key whatsapp, shown for WhatsApp chats in the inbox. Since live
  d8d7fd3 (11 Dec 2026, build passed): also on every WhatsApp button and link in place of the green chat-bubble icon (order rows, phone
  menu, search, call centre, abandoned carts, incomplete checkout, store order confirm, sign-up, Super Admin), the WhatsApp tab on
  Channels (the four tabs stay on one row on a phone), the AI Messaging dashboard figure, the Customer messages badge and channel pickers.
  Connect Instagram has the link icon like the other connect buttons (the owner: no Instagram logo on that button). Sales channels (11 Dec 2026, live 481d710, its build passed): the Shopify and WooCommerce logos are smaller in "Where do customers buy?" (20 px, like the Our store mark) and in each card's sync row (16 px, with the Fullfilio mark); the card headings keep theirs. Not in any pack (Nagad, website chat) keep their old marks or text; a courier added by hand keeps a grey letter (CourierDot). The inbox shows Messenger for chats and Facebook for Pages and comments.
  Brand logo audit (11 Dec 2026, step 2 to 5 of the owner's list; published 11 Dec 2026, live c9cccfc, its build passed): every visible string naming a brand
  (1,339 places) read from the code; the logo now sits next to the name wherever it is a label (BrandName and brandIn in
  `brand-logo.tsx`, brandIcon for the Super Admin menu); sentences, popups, tooltips, tab titles, Meta as the approver, and SMS
  as a count stay text. The report with every place before and after was given to the owner as an HTML file.
- Settings → Billing & Payments redesigned (11 Dec 2026; published 11 Dec 2026, live 1b1fb97, its build passed; no SQL): one strip of figures (plan, next
  payment, account balance, SMS credits, courier checks), then tabs Overview (plan with Renew or Pay and "Pay with" bKash,
  PayStation, SSLCommerz; usage; balances with the order fee), Buy credits (SMS, balance and courier check forms, each with its
  packages; packages of other listed credits on their own), History (invoices with Pay, payments with receipts, recharges, credit
  history) and Plan & features (features, close the account; a feature the platform switched off for every store is not listed,
  at the owner's word: "Off for everyone" is the platform's own business). The buy cards are the same height, Pay on one line. `?tab=buy` opens Buy credits (Fraud settings' "Buy check credits";
  the old `#credits` link too). PlanSummary stays for the restricted-account screen.
- The admin's main panel and its top bar have 6px corners (since 6 Dec 2026), and the top bar's wallet, icon buttons and counts
  5–6px like the other small labels; only the profile picture and dots stay round.
- One-line pitch: *"From the first order to a delivered parcel: sync, fraud checks, courier booking and returns."*
- Promise to the seller: fewer fake COD orders, fewer returned parcels (RTS), couriers booked in
  bulk, and the true profit of every order after courier, ad and product costs.

## Pricing (live in the database)

All prices are in BDT, per month. Checked against the live plans on 26 Oct 2026.

| Plan | Price | Limits | Extra features |
|---|---|---|---|
| Starter | ৳1,600 | 3 staff · 1 store · 100 products · 1,100 orders/month | Shopify, WooCommerce, two-way stock sync, SMS, reports, abandoned carts, courier history (fraud check) |
| Growth | ৳3,100 | 5 staff · 1 store · 300 products · 2,600 orders/month | + ad attribution, custom domain |
| Pro | ৳5,990 | 20 staff · 10 stores · 900 products · 6,000 orders/month | + website API, external API, Cloud Calling (phone system) |
| Founder | free, hidden | none | Everything. This is the original business on the platform. |

- **Two products** (27 Dec 2026, the owner's word; SQL 69 `20261231005700_two_products.sql`, safe to run again, run
  after SQL 68, the copy with the add-on prices run on the live database by the owner, 27 Dec 2026, by their word, not
  checked from here; screens published 27 Dec 2026, live 1fd56bd, its build passed): Order Management (Starter, Growth, Pro above, with the normal inbox: Messages, Comments, Auto
  Replies, Channels) and AI Messaging, each priced on its own:
  - AI Messaging alone (like LazyChat): **AI Messaging Starter ৳5,000 / month (6,600 AI replies)**, **AI Messaging Pro
    ৳7,000 / month (10,000 AI replies)** (plans AI_STARTER, AI_PRO, product AI; no trial, no new-business offer).
  - Added to an Order Management plan: cheaper, as add-ons AI_STARTER_ADDON and AI_PRO_ADDON (the owner's choice), at
    **৳4,000 / month (6,600 AI replies)** and **৳5,600 / month (10,000 AI replies)**, 20% less than on their own, on sale
    (27 Dec 2026: the owner left the price to us, "whatever makes us a profit"). Why these: the same replies (the main
    running cost) as on their own, and every bundle costs more than either product alone (the cheapest, Starter ৳1,600
    + ৳4,000 = ৳5,600, against ৳5,000 for AI Messaging Starter alone). In SQL 69 (a first copy of SQL 69 made them hidden
    at ৳0; running the new copy prices them and keeps a price set since). Changed in Super Admin → Plans → Add-ons → Edit.
    The website shows "(20% less)" beside each add-on price and "20% less than on its own" under the plans (published
    27 Dec 2026, live 601e9f1, its build passed; the prices show once SQL 69 is run).
  - Starter, Growth and Pro no longer include AI Messaging. Stores that had started the AI setup keep it (a store
    exception, reason "Kept: …"; the owner's choice) until the platform team moves them; Founder keeps everything.
  - The reply counts are shown, not counted: AI reply charging stays off as before (Super Admin → Credits → AI replies).
- **Free trial** (used when the new-business offer is off): 2 days on Starter and Growth, 14 days on Pro.
- **Product limit**: products added by hand stop at the limit. Products synced from Shopify or
  WooCommerce keep coming in, and the admin then shows an "over the limit" notice with a link to the plans.

- **New-business offer** (switched on): ৳99 for the first month plus 2 days. Then a one-time
  setup fee of ৳1,000 together with the first month at the plan price. After that, the plan price.
- **Per-order fee**: ৳1.5 for each approved order (Super Admin can change it). Switched off for now.
- **Sign-up**: open sign-up is switched off. New businesses send a sign-up request by WhatsApp,
  and the platform team opens the business from it (Super Admin can switch open sign-up back on).
- **Credits**: SMS is sold as credits. Top-ups are paid by bKash, PayStation or SSLCommerz.
- **Courier (fraud) checks**: free for every business since 29 Oct 2026 (0 credits per check, Super Admin usage
  setting), up to 2,000 checks a month per business.

## What we have (features)

**Orders**
- Web Orders and Approved Orders with filters, search and bulk actions. Web Orders → All lists approved orders too,
  marked Approved with their stage now (since 1 Nov 2026). Web Orders has no Duplicate tab (since 4 Dec 2026): orders closed
  with the call status Duplicate show under All only. "Advance payment needed" (call status ADVANCE_NEEDED, sort 45, since
  4 Dec 2026) is a tab right after Follow-up: called, and the customer must pay an advance before approval (a note says how
  much and how); every business and new ones have it, switchable in Settings → Call statuses. Not "Advance due", which lists
  orders the courier check asked an online advance for (status ADVANCE_REQUIRED).
- Order numbers: a web order has none of ours yet. It shows its Shopify or WooCommerce number, or a
  web reference (W10501) for an order made in Fullfilio. On approval it gets the business's own
  number: 1000, 1001, … (since 30 Oct 2026). A prefix is optional ("ATH" gives ATH-1000); none by default.
  Since SQL 60 (`20261231004800_order_numbers_on_arrival.sql`, 21 Dec 2026, the owner: "the order number will start from
  1000 … the approved order and web order list can be the same … can be set in the setting"; safe to run again, run after
  SQL 59, run on the live database by the owner, 21 Dec 2026): by default every new order (made in Fullfilio, Shopify, WooCommerce) gets the business's next
  number as it comes in and keeps it when approved, so Web Orders and Approved Orders show the same number; no new W numbers.
  A cancelled or fake web order keeps its number, so approved numbers can skip. Settings → Advanced → Order numbers: "Give
  the order number" When the order comes in (store.number_orders ARRIVAL, the default) or When it is approved (APPROVAL, the
  old way), First order number (store.first_order_number, 1000 when empty; the count never goes back, a used number is
  skipped) and the prefix. A store order's own number stays (external_order_number, and web_number so a search finds it).
  Orders made before keep their numbers (a waiting W number still gets its number on approval); an exchange stays 1046-E1
  and takes no number of the count (app.order_exchange). Trigger orders_zz_number_on_arrival. Tests:
  `approval-numbers.test.ts`, `order-numbers.test.ts`.
- The Orders Dashboard lists every order with its status now (approved stages, and web orders by call status such as
  "No response"), with counts per status and a filter panel: date (approved, order, shipped or delivered) and time of day,
  product or SKU, source, courier, taken by, courier payment, order or courier invoice number, status, order tags, district
  (since 31 Oct 2026). Its charts are under Report.
- Scan parcels has Reset log: the log on that device starts fresh; scans are never deleted (since 31 Oct 2026).
- Partly delivered parcels (since 8 Nov 2026): scanning one in Scan parcels → Returned opens a popup listing the items with their
  size; staff tick what came back (Restock or Damaged) and only that goes back to stock. "Partial delivery…" on the order fills it in,
  and Pathao's return label finds the order too. A fully delivered parcel is still final.
  Since 10 Nov 2026 each item of a partly delivered order says Delivered / Coming back / Returned / Damaged in Approved Orders
  (computer and phone) and on the order page; "Not recorded yet" when nobody recorded it.
- Approved Orders list on a phone (since 10 Nov 2026): the phone number in full as plain text; tapping it gives Call (Cloud
  Calling or the phone, recorded for call tracking), WhatsApp and Copy number; a compact page top (title and buttons on one
  line; Filters, sort and Actions in one row). On a computer the list keeps its columns (Date, Invoice, Customer, Note,
  Products, Print, Total, Upload, User); the number there also offers Copy number.
  Quieter rows on a computer (19 Dec 2026, the owner's picture: "looks very cluttered … minimal but keeps all the info"; live
  c7d50ca, its build passed; no SQL): the Shopify or WooCommerce logo beside the order number, the store's own number in grey
  under it ("Shopify #1014") when it differs, "Manual" as grey text; no WhatsApp icon in the row (the number's menu has WhatsApp
  and Copy number), a grey line phone icon; no SKU under a product (in its hover text and on the order), "Size 7 · Qty 2"; the
  date without the year and "19m ago"; copy name shows on the row's hover; the tracking code in the text colour. No Tags column
  (the owner: "remove tags"): tags are added with Actions → Add tag and found with Filters → Order tags; Web Orders keeps its
  Tags column. Phone rows unchanged.
  Since live f200e59 (20 Dec 2026, the owner: "make both in one"; no SQL): no Open button in a row; its ⋯ menu's first item,
  Order details, opens the order, and the row itself does too. Web Orders on a computer got the same quiet rows: the order
  number with the Shopify or WooCommerce logo, the time and the store's own number in grey under it, "Manual" in grey; the
  customer like Approved Orders (the number's menu: Call, WhatsApp, Copy; the address); items "Silver / 7 · Qty 2" with no
  SKU; a smaller success ring with "13/14 delivered". Duplicate, Advance due and Fraud review labels, Source, Tags, the call
  status, Total, Call, Status and Approve all stay.
- The order page on a phone (since 10 Nov 2026): the main action full width, the number next to the name (Call / WhatsApp /
  Copy), the Delivery record as one line per courier (no-parcel couriers on one line), then products, address and customer,
  and the activity log last. The computer layout is unchanged.
  Since live c2dfc38 (22 Dec 2026, the owner: "just keep the print label and cancel … I don't want this many capsules";
  build passed; no SQL): beside the order number only Print label, Cancel and ⋯; no capsules (stage, status, payment,
  fraud check, label printed, manual, merged). The stage is one plain word in the grey line under the number ("Pending ·
  22 Dec 2026, 18:11 · …"). The next steps (Start processing, Pre-order, Mark shipped …) and Receive return are at the
  top of the ⋯ menu.
- Back to Pending, one Print sticker and faster filters (23 Dec 2026, the owner: Sonar sent some orders to RTS by mistake;
  "print … a pop-up will come, print by invoice, print by SKU"; "the filter section took long … make it work instantly"):
  - Published 23 Dec 2026, live e3943e4, its build passed; SQL 61 run on the live database by the owner, 23 Dec 2026.
  - Approved Orders → RTS → select → Actions → Update status → Move to Pending (and the order's ⋯ menu): the order goes
    back to Packing, which the Pending tab lists; the database already allowed RTS → Packing, so no SQL. The parcel and its
    courier booking are left as they are (cancel them with Cancel delivery if needed); no customer message.
  - Actions → Print has one "Print sticker"; it asks in a small window: Print by invoice or Print by SKU (`PrintSortDialog`
    in `approved-actions.tsx`). Invoice, Picking and Sheet stay. All orders' Print labels and the Shipping labels page are
    unchanged.
  - Filters: timed on a copy with 8,000 orders, every filter took 10 to 80 ms except Parcel (2.8 s): its stage was worked
    out by a function run once per parcel. SQL 61 `20261231004900_parcel_filter_fast.sql` (safe to run again, run after
    SQL 60) moves the same rules into `_parcel_stage_for`, which the database folds into the search: 0.34 s on the same
    orders (`_parcel_stage` gives the same answers through it; tested in `packing-warehouse.test.ts`). The panel's count
    now loads the first page the list will show, so Apply shows the result at once.
- Approved Orders' top, quieter (23 Dec 2026, the owner's phone picture: "the download icon stays, nothing else";
  published 23 Dec 2026, live 90b5a07, its build passed; no SQL): no Labels to print, Ready to ship or Shipped today chips
  and no New button (New order is in the top bar; Web Orders keeps its New and chips); only the download icon. The search
  hint is small (12 px; what is typed stays 16 px). A select box before Filters selects every order the list shows (all
  pages) in one tap and clears on the next; the "N selected · Clear" pill is gone, the count shows in blue on Actions.
  Actions is a narrow menu of 13 px rows: Print (Sticker, which still asks by invoice or by SKU; Invoice, Picking list,
  Sheet), Move to (Shipped, Pending, Cancel), Courier (Book courier, Change delivery, Cancel delivery, Refresh status),
  More (Add tag, Excel, Duplicates); every action kept.
  Since live 362065a (23 Dec 2026, the owner: "i want this in line"; build passed; no SQL): on a computer Approved Orders'
  status tabs stay on one line (all 12, Exchange included, a little tighter); a narrow window swipes them instead of
  wrapping.
  Since live 3dfa5ac (23 Dec 2026, the owner: "do same for the web order list … don't remove anything … select all … I want it
  faster, instant"; build passed; no SQL): Web Orders keeps its New and download buttons and its chips (made smaller) and gets
  the small search hint, the select box before Filters and the one-line tabs (All orders unchanged). Select all ticks the
  orders on the screen at once, with no spinner; when the filter has more than one page the rest join as they arrive, the
  pages read four at a time instead of one after another (`exportOrders`, also used by Excel), and a second tap during that
  clears for good.
  Since live ea356a2 (24 Dec 2026, the owner's picture: "the logo goes down … no hashtag and no Shopify name"; two versions shown,
  the owner chose A; build passed; no SQL): our order number stands alone on top, and the Shopify or WooCommerce logo with the
  store's own number (no "#", no name; the logo alone when the numbers match) is on the grey line under it, in Approved
  Orders and Web Orders (`InvoiceCell`, `WebOrderCell`). The whole-app pass of the same day (small search hints everywhere,
  one-line tab rows, a Select all line on phone lists; commit 86404f5) is on the work branch, not published, at the owner's word.
- Smoother admin (24 Dec 2026, the owner: "a little laggy when I click … skeleton loading … entries one by one";
  no SQL): a menu click whose page code is still loading shows a page skeleton after 120 ms (`PageSkeleton`, useNavigation
  in admin-layout) instead of the old page waiting then jumping; admin pages' code is fetched before the click (a link
  under the pointer or a finger, and the menu's pages one at a time when idle, not on data saver; `prefetchPage` in
  `router.tsx`); every LoadingState is grey skeleton lines instead of a spinner; DataTable rows (computer and phone) slide
  in one after another (`.row-in`, nothing with reduced motion; rows already on screen stay still). Courier bulk upload
  (Pathao, Steadfast, RedX, Fullfilio Delivery): each parcel's line appears as its turn comes, newest on top, the rest in
  one "N more waiting to upload" line (`book-courier-dialog.tsx`). First open: the workspace loader, then the skeleton,
  then the page.
  Each page its own skeleton (27 Dec 2026, the owner: the same skeleton on every page, all at the top, "design a different
  skeleton for each and every page"; published 27 Dec 2026, live 4293744, its build passed; no SQL): every admin, AI Messaging and Super Admin
  page has a loading screen in its own layout, cut to the real parts (`src/components/common/skeletons.tsx`: the title
  line, the tab rows with the open tab in its place, the figure strips, tables with their columns, cards, forms, settings
  rows), put together per page in `src/features/shell/page-skeletons.tsx` and `src/features/platform/page-skeletons.tsx`
  (computer and phone). The same skeleton shows on the menu click (admin-layout; the Super Admin now too) and while the
  page's first data loads (PageLoading in 30 pages), keyed by the page so it fades in once. Data tables keep their real
  column headings while rows load, and loaders inside tabs and cards take the shape of their place (table, figures,
  cards, form, settings); the dashboard's cards show their own shapes. `page-skeletons.test.ts` fails when a new page has
  no skeleton. Compared side by side with each loaded page on the local copy (AI pages only while set up, Super Admin
  pages from the code).
  Skeleton to page, smoothly (27 Dec 2026, the owner: when the page loads "it comes suddenly … a nice smooth animation";
  published 27 Dec 2026, live ba8c338, its build passed; no SQL): when a skeleton gives way to its content, a copy of the skeleton fades
  out where it stood (280 ms) while the content fades in, the page's sections rising 8 px one after another (340 ms,
  45 ms apart, at most 6 steps); table rows keep their own one-by-one entrance. One MutationObserver on the admin's and
  the Super Admin's main area does it for every page (`src/lib/skeleton-handoff.ts`, useSkeletonHandoff in both
  layouts); skeleton roots carry data-skeleton (PageSkeleton, LoadingState, TableSkeleton, CardsSkeleton, DataTable's
  loading rows, the dashboard's card skeletons), a skeleton inside a plain one-child box counts too, a skeleton followed
  by another skeleton (menu click, then the page's own) is no handoff, a page frame leaving (data-page-frame) is not
  either. Each fading copy is placed where its own skeleton stood (the dashboard swaps several in one box), clipped to
  any scrolling box around it, under the top bar and dialogs; a table's headings are hidden in the copy (the real ones
  come back in place). Reduced motion: the crossfade only. Anything holding a fixed bar only fades (a transform would
  move it). Checked on the local copy at 1440 and 390 px, frame by frame slowed down (products, customers, dashboard,
  settings); tests `skeleton-handoff.test.ts`.
- Faster app (24 Dec 2026, the owner: "find where Rust can be used and make our software fast"; no SQL needed to publish):
  measured first, nowhere did Rust pay (the waits are the network, the AI model and the database, and the slow spots
  were how the code was written). First page load 391 KB → 275 KB gzipped (the chart library no longer loads with every
  first page; chunks by package path in `vite.config.ts`). Bad-word check 5 to 12 ms → about 0.03 ms a comment (the list
  prepared once and looked up; same result on 35,995 test comments; `badwords.ts`). AI knowledge files: the documents
  prepared once per server, keyed by their full text, 83 ms → 7 ms an answer at 30 files; approved answers compare the
  question once (5.3 → 3 ms at 500). Select all in Web Orders and Approved Orders asks for ids only (`selectAllOrders`;
  SQL 63 `20261231005100_select_all_ids.sql`, admin_search_orders with ids_only gives id and stage, up to 5,000 in one
  call; 241 orders: 43 → 5 ms in the database, about 236 KB → 14 KB); before SQL 63 is run it reads page by page as
  before. Courier booking (three at a time), the courier check and loading a page wait on the couriers and the database.
- Search: Approved orders first, Web orders under them; web orders only for a customer's full mobile number (isFullPhone), any
  other search finds approved orders only (since 3 Dec 2026).
- Search (since 3 Dec 2026) lists each order found like the order list (read through admin_search_orders with the `ids` filter):
  invoice with status and date, customer, products with pictures and Delivered / Coming back / Returned per item, note, tracking link with a
  copy button ("Here is the tracking link for your order …: <link>"), total, user, Print and a ⋯ Actions menu (order details, print sticker
  or invoice, copy tracking, next steps, Receive return… / Partial delivery… on the order page via ?action=, cancel, Add note).
- Edit an order from the ⋯ menu (Approved Orders rows, computer and phone, and Search; since 3 Dec 2026): one popup for customer, address,
  products, delivery charge, extra discount and the COD to collect (typing the COD sets the discount). Before it ships everything;
  a booked parcel shows a reminder to change the COD with the courier. After it ships (Delivered too): name, phone, address and note
  for anyone with orders.update; delivery charge, discount and COD for owners and admins (orders.override) with a reason in the
  order's history and audit log; products, delivery and payment method stay (admin_update_order, since 3 Dec 2026).
  Search shows the stage (Pending, RTS, Shipped, Delivered, Partial, Return pending, Returned, Cancelled).
- A product's small picture (Approved Orders on computer and phone, Search, New order, the edit popup) opens large in a popup
  when clicked, without opening the order (since 3 Dec 2026). Web Orders' Items column (every tab, computer) shows each product
  with its picture, name and quantity too, two and then "+ N more items" (since 4 Dec 2026); phone rows already did.
  "+ N more items" (Approved Orders on computer and phone, Web Orders, Search) is a button since 5 Dec 2026: it loads the order's
  other products (orderLines; the list carries only the first four) and shows them in the row like the lines above (same picture size), with Show less; the order
  page is not opened (MoreItems). Since 6 Dec 2026 it is animated (the row grows, the products come in one by one, Show less folds
  them back; they load when the pointer reaches the button) and Approved Orders' rows start every cell at the top (DataTable alignTop). The order's edit page (/admin/orders/:id/edit) shows every line's picture, a product just added
  included, and pictures in its product search; each opens large.
- The district is never asked for (since 5 Dec 2026). New order and an incomplete checkout's Approve fill the District box from
  the address while nobody has chosen one (useDistrictFromAddress; "Found from the address", changeable); an order can also be
  created with none (priced by the default delivery zone). The place list is `_shared/bd-places.ts` + `bd-places-data.ts`: all 64
  districts, 495 upazilas and 3,890 unions in English and Bangla (nuhil/bangladesh-geocode, MIT; `scripts/make-bd-places.mjs`) plus
  city areas (Mirpur, Uttara, Agrabad, Tongi …): the district written in the address wins, else areas, upazilas and unions vote.
  Booking Pathao or RedX without a district works it out from the address (shipmentPlace): Pathao's city by the district's spellings,
  the zone from the area, the address, then the upazila; with no district found Pathao reads the address itself (no city/zone); RedX
  searches its areas in the address (all of RedX's areas when no district). Order lists and the order page show "Dhaka · from the
  address" instead of "District needed". A district filled in from a saved customer, a checkout or a paste becomes the list's name
  (matchDistrict) or is left empty; admin_create_order refuses a district that is given but not on the list.
- Super Edit, merge, duplicate detection and smart auto-merge.
- Incomplete orders and abandoned carts. A Shopify or WooCommerce abandoned checkout has an Order button (since 8 Nov 2026): New order opens
  with the customer, address, district and products (matched by the store's variant link, then SKU); once created, the checkout counts as recovered.
- Adding products to an order (New order, the order and exchange forms) shows each product's picture (its main image; a small copy
  from Shopify's CDN) with the name in full, price and stock; the lines on New order keep it (since 3 Dec 2026).
- Selling on Shopify or WooCommerce (since 3 Dec 2026): Abandoned Carts shows only that store's checkouts (no Our store tab), and Web
  Orders → Incomplete lists the ones nobody has called (open, follow_up NONE) as rows like web orders: date, customer with the number to
  tap (Call, WhatsApp, Copy), products with pictures, success rate, total, and Open. Its count is the ones not called yet (abandoned_counts,
  last 7 days). Since 4 Dec 2026 Open (or the row) opens the checkout on its own page laid out like a web order's
  (/admin/orders/incomplete/:id): the call card (status Incomplete / Incomplete no response / Cancelled with a reason, "What did the
  customer say?", Call through Cloud Calling or the phone, WhatsApp with the cart, Approve), the Delivery record, Products (matched to
  ours; add, remove, quantity, price), Pricing (extra discount, delivery charge, COD), Financial summary (finance.view), Notes (for the
  order, internal), Activity (the calls and notes, when they left), Customer (name, phone, their record with the shop, View), Shipping
  (address, district, area) and Source (the checkout; "Where did this order come from?" saved on approve), with Cancel and ⋯ (WhatsApp
  cart, copy checkout link) at the top; Approve order makes and approves the order (admin_create_order confirm, then linked: recovered), No response moves it to a new
  tab next to Incomplete, "Incomplete no response" (follow_up CONTACTED, count shopify_no_response), and Cancel (not interested) dismisses
  it (Abandoned Carts → Dismissed can reopen it). Views uncalled / no_response in admin_shopify_abandoned. A checkout already in
  Incomplete no response shows only Approve and Cancel. Both tabs look up every number not checked yet with the couriers as the list
  opens and keep trying until there is a result (three at a time; again after 15 s, 30 s, 1 min, 2 min, then every 5 min while open).
  Select all (or rows) → Move to: Incomplete no response (from Incomplete), Incomplete (from Incomplete no response; follow_up back to
  NONE, status UNCALLED, calls kept) or Cancelled, each asked once more with a Move button. A checkout never becomes a web order before it
  is approved: only Approve, one at a time on its page, makes a real order (no bulk approve there). The no-response page also has Move to
  Incomplete. In Web Orders, bulk Approve shows only in the Processing tab (since 4 Dec 2026).
  Since SQL 57 (`20261231004500_incomplete_phone_only.sql`, 20 Dec 2026, the owner: "only who have listed their phone number";
  safe to run again, run after SQL 56, run on the live database by the owner, 20 Dec 2026): Incomplete and Incomplete no response,
  and their counts, leave out checkouts with no phone number (admin_shopify_abandoned uncalled / no_response, abandoned_counts);
  Abandoned Carts still lists every one, and a checkout that gets a phone on a later sync shows up by itself. Nothing deleted.
  Tested in `incomplete-phone-only.test.ts`.
- Abandoned Carts layout (3 Dec 2026): one strip of four figures (to recover, waiting in carts, recovered and recovery rate in 30 days;
  our store: abandoned, value, recovered, carts that ordered) instead of big tiles. Shopify/WooCommerce list in one card: the store's
  sync line with Fetch latest and Import full history, status tabs (Not recovered first, then Recovered, Dismissed, All) and search;
  rows: customer with the tappable number, products with pictures (zoom), when they left with the checkout number, total, status (and
  "Called n×" with the last note), an Order button and a ⋯ menu (WhatsApp cart link, copy checkout link, open in Shopify, log a call,
  dismiss or reopen). The Region column is gone.
- The Auto-pick queue.
- Order Financials (profit and loss per order).
- Call Tracking (since 3 Nov 2026), for the Owner and Admins only (permission calls.view): every tap on Call for an
  order, every call status set and every approval, with who and when. Web Orders → Call Tracking shows per staff
  member taps, call statuses, not reached, approved, cancelled and "closed without a call", the orders approved or
  cancelled without a tap, and web orders waiting over an hour that nobody tapped Call on. Each order has a Call
  history card. Employees see no call counts anywhere, and no "What's new" note was written so they are not told.
  A tap proves the button was used, not that the customer answered; Cloud Calling will record real calls.
- The dashboard's profit counts an order from the day it is approved (since 30 Oct 2026): its sale less product cost
  and courier charge. A returned order costs the courier's delivery and return charges, less what the customer paid
  (an advance, or cash at the door that the courier's webhook reports): a paid return charge is no loss, an unpaid one is. Finance → Profit & loss still counts a sale on delivery.
  Since 2 Dec 2026, receiving the items sent back on a partly delivered order records their value when "Partial delivery…"
  was not used (before, such an order counted at its full price), and the dashboard's Ad spend includes ad costs entered by
  hand in Finance, as its profit does.

**Fake-order protection**
- A courier-history fraud check on every order, with a risk label, reasons and success % per courier. While a new order's own
  check runs, a number checked before shows that earlier result at once (order lists: the phone's latest check; order page: the
  Delivery record with "Updating… last checked …"), since 4 Dec 2026. On the order page the customer card's segment "High risk"
  reads "High risk with your shop" (this shop's own record), so it is not taken for the couriers' label in the Delivery record.
- Steadfast in the check (29 Dec 2026, the owner: "Steadfast fraud checks are not working"; the merge part published 29 Dec
  2026, live 9c1c0fc, its build passed; no SQL): Steadfast gives only its own delivery rate and a range ("50+"), no parcel
  counts (its API's old fraud check answers 0 for every count since 27 Sep 2026, and the figures moved to
  /fraud_check/score/{phone}: delivery_ratio, cancellation_ratio, volume_range, exact counts only for merchants who book
  often). The database takes such a rate only as the provider's overall rate (provider_courier_score). When the courier
  sign-ins answered, alone or with BD Courier, the check recounted parcels only and sent no provider rate, so Steadfast
  never reached the score: a customer whose record is all Steadfast was scored as a new customer, and a poor Steadfast
  record never raised the risk (BD Courier alone was fine: its own rate averages the couriers). Now the rate is blended in,
  each counted courier by its parcels and each rate-only courier by the low end of its range (`blendedRate` in
  `courier-history.ts`, used by `courier-sources.ts` in the Worker and `courier-panel.ts`), and sent as the provider rate;
  the order page shows the counted parcels' own rate and "Overall …%, counting Steadfast by its rate". Steadfast's answer
  reader (`parseSteadfast`) also reads zero counts next to rates as the rates, uses exact counts when given, and takes an
  all-zero answer with only a notice as no answer (Steadfast's notice shown) instead of a clean record; that part runs in
  the courier-relay function on Supabase and takes effect once courier-relay is deployed there (not done from this
  session: the Supabase connector was not loaded). Not seen on a live check yet: the live database, Steadfast's site and
  the Worker's logs were not reachable from here, so whether Steadfast's sign-in itself also fails is not known. Tests:
  `courier-sources.test.ts`, `courier-panel.test.ts`, `delivery-risk.test.ts` (7 new; 6 fail on the old code).
  The real failure (29 Dec 2026, the owner's screenshot of Super Admin → BD Courier → Steadfast: "Last test just now:
  failed — Steadfast sign-in: its firewall asked for a browser check"): Steadfast's merchant panel now answers a
  server's sign-in with its firewall's browser check (Cloudflare), which no server can pass, so every Steadfast line
  failed. Not worked around (it is Steadfast's own protection). Now (published 29 Dec 2026, live 9c4ab5c, its build
  passed; no SQL) the Steadfast account in Super Admin takes the account's API key and secret key (Steadfast merchant
  panel → API; the same keys a store uses in Settings → Couriers), and the check asks Steadfast's merchant API
  (portal.packzy.com GET /fraud_check/score/{phone}, the API Fullfilio books with; `steadfastApi` in `courier-panel.ts`)
  and uses the sign-in only when the API fails (both reasons shown). The Worker asks the API itself beside the relay
  (`relayed`, `steadfastDirect`), and the login test too, so it does not wait on the relay's version; a redirect is never
  followed with the keys; Change keeps the fields left empty (`mergePanelLogin`); an account with only the keys counts as
  connected (its hint "API key …abcd"). Not yet seen live: the owner adds the keys and presses Test. If Steadfast's API
  also refuses Cloudflare Workers, the test says so ("Could not reach" or "a web page instead of data") and the relay
  takes over once courier-relay is deployed on Supabase (its schema now takes the keys). Tests: `courier-panel.test.ts`
  (7 new: the score answer, refusals, keys only, the firewall fallback, through the relay).
  Steadfast's limit (29 Dec 2026, the owner's first test with the keys: "API: Steadfast: too many checks for now";
  live e65d119): our server reaches Steadfast's API (no firewall there), and its first answer was HTTP 429. Change
  tests before saving, so the keys had been dropped (checked in the database: no keys, no save in the audit log). Now
  a 429 saves the keys all the same (the limit as the last test, a warning toast: "Saved. Steadfast recognised the
  keys but takes no more checks for now …"), the message carries Steadfast's own words (phone numbers taken out) and
  the wait, and those keys send nothing until Retry-After (else 10 minutes, at most a day) has passed
  (`steadfastPaused`, `pauseFor`), so a limited account is not asked again and again; after a limit the sign-in behind
  the firewall is not tried. Steadfast says the limit follows how much the account books; which limit it is (per
  minute or per day) shows in its words on the next test. Live order checks ask BD Courier and the sign-in accounts
  together; only 5 checks ran in the 8 hours before (so order checks did not use up the limit). courier-relay on
  Supabase is still the October version (not needed while the Worker reaches the API). Tests: 5 new in
  `courier-panel.test.ts`.
- A risk-based advance (for example ৳55) at checkout, paid by bKash or PayStation.
- Duplicate-order and IP checks.

**Couriers**
- Steadfast, Pathao, RedX and Carrybee: connect, book in bulk with live progress, status webhooks, retries.
  Before a bulk upload, orders a courier already has are found in one check and skipped at once (since 31 Oct 2026);
  the rest go up three at a time.
- A parcel's journey (since 5 Nov 2026): Approved Orders → Journey (and the order page) shows every step from the courier,
  grouped by stage, with hubs, the rider's name and phone, and the time. Pathao's comes from its public tracking page
  (consignment id only; its API has just the status), RedX's from its tracking API; other couriers show the updates
  Fullfilio received. Anyone who can see orders can open it.
- Delivered, RTS and return handling.
- COD wallet (since 1 Dec 2026; top-bar button and Finance → COD wallet, permission finance.view): couriers owe you
  (Steadfast's own balance, read every 30 minutes, else delivered parcels not paid yet less fees), collected today and in
  7 days, on the way, next and last payouts, and every payout checked parcel by parcel as a courier invoice made by itself.
  Steadfast: its payments API (which amount field is the payout is not documented: `total`, else `amount`); Pathao: its
  "order.paid" webhook with invoice_id, one message per parcel, the invoice made 10 minutes after the last. A paid payout
  marks the orders paid; a parcel paid on another statement is a duplicate, not paid twice.
- Exchange (since 1 Dec 2026): ⋯ → Exchange… on a delivered order makes a confirmed order 1046-E1 (linked, priced at the
  difference plus the delivery the customer pays; the returned items are a discount; a refund when cheaper is paid by hand)
  and books it on the chosen courier with a rider note (EXCHANGE for order 1046. Give … Take back … Collect Tk …). Neither
  Steadfast nor Pathao documents an exchange field for apps, so it is a normal parcel with that note. What comes back is
  received on the original order (scanner, either parcel, Returned mode; or Receive what came back): stock back, cost
  reversed, the sale stands. Approved Orders → Exchanges (its own page in the menu, since 1 Dec 2026) lists every exchange
  (To book, On its way, Coming back, Received, Not done) with New exchange, Book, Receive and copy note; in Approved Orders
  an Exchange tab (after Pre-order) lists the exchange parcels and each has an Exchange label. A courier without an API (Carrybee,
  any courier added by hand) gets the exchange with the note to paste into its own panel and its tracking number later.
  Pathao exchange (since 2 Dec 2026): an order Pathao delivered is exchanged on the same consignment, as Pathao's own
  Exchange button does (its merchant API has none): Fullfilio signs in to the merchant panel with the Pathao connection's
  email and password and sends POST merchant.pathao.com/api/v1/order/exchange {consignment_id, collectable_amount,
  special_instruction} (header source: merchant_exchange). Pathao's messages about it reach the exchange order; its
  "Exchange" status counts as delivered. Sent exactly as the panel's button sends it (read from its code, 6 Dec 2026): the amount
  as text ("80", its amount box hands over text), the rider's note in English and Bangla only (its form strips the rest: × as x,
  curly quotes and dashes plain, emoji left out; pathaoExchangeNote). The first live tries (6 Dec 2026, order 1029, delivered
  16 days before) got "Something went wrong! Please try again." from Pathao, with the × note and again without it. A refusal now
  reaches the person in Pathao's words (502 COURIER_REFUSED, "Pathao: … (HTTP n)"), and Pathao's raw answer is in the courier
  function's log ("Pathao exchange refused").
  Atheron's demo exchange orders were deleted for good on 21 Dec 2026 at the owner's word (an SQL page run by the owner, not a
  migration): stock put back with correcting lines, what they brought back taken off again, their money and parcel records
  removed, the originals kept; recorded in store_resets with the order numbers. Tested first on the local copy.
- Pathao in the COD wallet reads Pathao's merchant panel (since 2 Dec 2026), signed in with the Pathao connection's email and
  password, every 30 minutes with Steadfast's payments: its invoices (GET /api/v1/monetary/invoices/receivable) with each parcel's
  figures (/invoices/{id}/breakdown: collected, delivery fee, COD fee, additional charge, discount, compensation, payout; a return's
  delivery fee is recorded as its return charge), and what it has not paid (unpaid invoices, /payment-in-review, finished parcels in
  /preparing-for-invoice). Payouts made earlier from the "paid" webhook (estimated fees) take Pathao's figures: their statement, the
  amount paid, the orders' courier charges, and cash paid at the door on a return. Couriers owe you is Pathao's own count; parcels
  marked delivered here but on none of its lists are listed under "Check these parcels" and not counted.
- COD wallet for RedX, Carrybee and couriers added by hand (since 1 Dec 2026): no payments API, so the statements uploaded
  under Courier invoices are their payouts (transactions with the parcel check, next payout until marked paid, last payout).
- Courier invoice upload and checking, courier charges, labels and invoices with a label builder, a barcode scanner.
  The check matches each parcel to the order and compares the payout with your records; since 30 Oct 2026 it also
  compares the money received (typed at Mark paid), expects cash paid at the door on a returned parcel (kept as income
  when paid out), and a wrong upload can be deleted until it is verified.
- Your charges with each courier (24 Dec 2026, the owner: "every shop has its own deal"; SQL 62
  `20261231005000_courier_rate_card.sql`, safe to run again, run after SQL 61, run on the live database by the owner,
  27 Dec 2026, by their word, not checked from here; published 27 Dec 2026, live a740871, its build passed): Settings → Couriers → edit a courier → "Your charges with this courier": a delivery charge per delivery zone and
  for any other place, each extra kg, the weight it covers, a discount (% or ৳), the return charge (none, same as
  delivery, % or ৳) and the COD %, with a preview line (couriers.config.rates; `src/features/couriers/rate-card*`).
  A parcel booked on that courier gets the card's delivery and return charge as its estimate (trigger
  shipments_rate_card); a courier's invoice (Pathao's, Steadfast's) sets each parcel's exact charges as soon as it is
  read, not only when paid. "Use for parcels already booked" puts the card on the last 180 days' parcels no invoice has
  charged yet (courier_rates_apply). "Fill from Pathao" reads the store's own Pathao price list (its plan after its
  discount, and the COD %) through the courier function (action courier_rates) and the return charge from Pathao's
  invoices (courier_rates_learned); other couriers get "Fill from invoices". Nothing is saved until the person saves.
  Before SQL 62 is run only the old COD % box shows (`rateCardInstalled` in `src/services/courier-rates.ts`); before the
  courier function is redeployed on Supabase, Fill from Pathao says reading prices from Pathao is not ready yet.
  Tests: `rate-card.test.ts`, `rate-card-fill.test.ts`, `courier.test.ts`, `courier-rate-card.test.ts` (8, Postgres).

**Sales channels**
- Shopify, two-way: orders, fulfilment, status, stock, cost, products, collections, returns.
  Every Shopify order imported into Fullfilio gets the tag "Fullfilio" in Shopify (since 30 Oct 2026; a
  switch per store, on by default), so Shopify's "Tagged with: Fullfilio" filter shows what came in.
  A partly delivered order (since 26 Nov 2026): Shopify marks it Delivered, records the items sent back as a Shopify
  return once they are received here (a refund of ৳0 when the app lacks read/write_returns; no money, no e-mail), and
  marks it paid. Shopify restocks them only when Fullfilio does not set its stock (stock sync off, or a line sold before
  stock was counted here), so stock changes once; what was returned by hand in Shopify is not sent again. Switch per
  store, on by default.
- Prices changed here go to the store (since 2 Dec 2026): a price or compare-at price changed in Fullfilio (on the variant, or
  the product's price for variants that use it) is set on Shopify (variant price and compare-at, needs write_products) or
  WooCommerce (regular price, or on sale with regular = compare-at and sale = the price). A PRICE job per linked variant, only
  when it differs from the store's last known price, so a price that came from the store is not sent back; while ours is on its
  way or could not be sent, the store's old price does not overwrite it. Switch per store ("Send price changes to …"), on by default.
- Don't import (24 Dec 2026, the owner's screenshot of Sales channels → Orders received: "option for no need to import"; no
  change until SQL 64 `20261231005200_channel_import_dismiss.sql` is run, safe to run again, run after SQL 63, handed to the
  owner): an order under Need fixing (a wrong phone number …) has "Don't import" beside Fix & import. It moves to Skipped
  ("Not imported by …") and stays there when Shopify or WooCommerce sends it again (channel_order_imports.dismissed_at,
  checked in channel_ingest_order); "Import it after all" puts it back under Need fixing, and Fix & import still works and
  clears the mark. orders.create, audit log channel.import_dismiss; nothing deleted. The button shows only once SQL 64 is
  run. Tested in `channel-import-dismiss.test.ts`.
- Store sync → Settings on a phone (28 Dec 2026, the owner's phone screenshot of the Shopify sync page; published 28 Dec
  2026, live be36d0b, its build passed; no SQL): the
  Settings card was 443 px wide on every phone, so the page slid sideways and the switches stuck out past the card. The
  "When stock is changed by hand" dropdown keeps its long choice ("Two-way — apply it to my stock here too
  (recommended)") on one line, and the Field around it grew its column to fit. The card's columns and both dropdown
  fields now never grow past the card (`grid-cols-1` in `SettingsCard`, `shopify-sync.tsx`); the long choice is cut off
  inside its box. Measured in a browser at 360, 390 and 412 px: page width equals the screen. Shopify and WooCommerce alike.
  The same kind of fault on every page (29 Dec 2026, the owner: "check this kind of issue for all pages, fix and push";
  published 29 Dec 2026, live 9c1c0fc, its build passed; no SQL): a check opens every admin page and each of its tabs at
  360 px on the local copy with sample data and reports anything past the screen's edge (`scripts/audit/phone-width-e2e.cjs`,
  `node … 360`). It found Messaging → Channels (the four tabs), Edit order (a product line's Qty, Price and ×) and Cloud
  Calling (Call groups and Reports); a code scan found ten more grids built the same way (Auto-pick, a customer's page,
  Profit & loss, Chat reports, Orders Dashboard, Super Admin Data and Usage, a store's product and policy pages). Fixed at
  the root: every Field's column (`field.tsx`) and those grids never grow past their space (`grid-cols-1`), the Channels
  tabs shrink and swipe, the order line wraps. After: 108 of 108 pages pass at 360 px (105 before); at 1440 px the 131
  fields measured keep exactly their width. Super Admin pages and stores' own pages were fixed from the code, not opened.
- WooCommerce, through our WordPress plugin "Fullfilio Connect": order sync, stock, a risk-based
  advance at checkout, first-party ad tracking.
- Only one channel can be active at a time.

**Own online store** (for sellers without Shopify or WooCommerce)
- Theme editor like Shopify's: sections, drafts and publish.
- Mobile checkout like Shopify's.
- Cart drawer with upsells, bundles and quantity breaks.
- Search engine features: titles, sitemap, structured data, redirects.
- Custom domain, own favicon.
- Meta, TikTok and Google pixels plus server-side events.
- Only while customers buy on it (Sales channels → Where do customers buy? = Our store; since 3 Dec 2026). A business selling on Shopify or
  WooCommerce, or with No website, has it closed: Theme and SEO leave the menu and search, the product and collection SEO parts are hidden,
  and the pages (and the theme editor) opened from a link fill the screen with where customers buy and where to change it instead
  (Shopify themes / preferences / product listing, WordPress); no way to open them while the website is closed.

**Marketing**
- Meta, TikTok and Google Ads connections.
- An ads hub: spend, profit, campaign quality.
- Attribution of each order to Paid, Organic, Direct or Referral.
- SMS automation.
- Ads that lose money (15 Dec 2026, the owner's pick; SQL 33 `20261231002100_live_selling_ad_warnings.sql`, run on the live
  database by the owner, checked; published 15 Dec 2026, live f52bef1, its build passed): the Ads hub's Dashboard opens with "N ads need a look" when an ad's finished orders (delivered or
  returned) lost money after product cost, courier charges (returns too) and the ad spend for those orders (spend shared by the
  share of its orders that are finished or cancelled, so orders still on the way are not judged), or when 30% or more of them came
  back. Each in one sentence ("40% of its finished orders came back; you lost ৳3,200 on it in the last 7 days."), with its orders,
  how many came back and its profit, for the chosen dates (`report_ads_losing`, marketing.view; Meta ads by ad, other ads by
  campaign; at least 3 finished orders). Hidden when no ad is losing. Pausing stays in Meta Ads Manager.

**Messaging**
- The names under Messaging (9 Dec 2026, at the owner's word; published 9 Dec 2026, live e3469e0, its build passed; no SQL): the row "Unified Inbox" that sat over
  Messages and AI Management is gone. Messaging lists Messages (the team's inbox, `/admin/inbox`; it was the page called Unified
  Inbox), then Unified Inbox (the AI assistant's lists, `/admin/inbox?view=ai`; called AI Management until then; listed only
  while the assistant is on, `NavChild.when`), Comments, Auto Replies and Channels. The inbox's tab row (MessagingTabs) has the
  same two names, the lists' headings too ("Messages"; "Unified Inbox · Unreplied"), and the sentences in the admin that named
  AI Management say Unified Inbox. Find in menu and Ctrl K still find it by "AI Management". Wherever the notes below say "AI
  Management", it is this Unified Inbox; where they say chats "come to Unified Inbox", that is Messages now.
- Profile pictures that broke (22 Dec 2026, the owner's screenshot of Messaging → Channels with two broken pictures; no SQL): Meta's
  picture links (scontent…fbcdn.net …&oe=…) are signed and expire after some days, and Fullfilio kept the link from the moment a
  Page or Instagram account was connected, or a customer first wrote, so after a while the browser showed a broken image. Now a
  picture that fails to load asks the server for a fresh link (inbox action pictures_refresh, inbox.view, only the store's own
  channels and chats, at most 10 channels and 12 chats a call; the Page's picture{url}, the Instagram account's
  profile_picture_url, the customer's profile_pic, saved over the old one) and shows it; with none, the platform mark or the
  initials show instead of a broken image (`src/features/inbox/fresh-picture.ts`, ChatAvatar, Channels' ChannelPicture). Each
  picture is asked for once per page load. Tested in `fresh-picture.test.ts`.
- The message box on a phone (24 Dec 2026, the owner's screenshot: an empty band beside Send; no SQL): the tools (emoji,
  attach, voice, Send a product and Replies as icons) and Send are one line, Send always on the right; the tools swipe if
  they still do not fit; Still checking (Unreplied) and Reply in inbox (comments) sit on their own line above them on a
  phone (`composer.tsx`). The action row above the box and the computer layout are unchanged.
- The inbox on a phone (24 Dec 2026, the owner: "the messaging module is a bit tough on a phone … make it easy"; no SQL):
  a team reply moves the chat to Done ("Moved to Done" with Undo; a customer message already reopens it; on by default,
  per device, the chat's ⋯ menu "Move to Done when I reply"; not after "Still checking"). Status opens Send order
  status (`order-status-finder.tsx`): this chat's orders first, or any order by invoice number or a pasted phone number
  (+880, spaces and dashes read as 01…); Status or Invoice goes into the message box to check and send. On a phone,
  Send a product, Saved replies and the order draft slide up as bottom sheets (`phone-panel.tsx`, the order form 92% of
  the screen) instead of full screen; a chat slides in over the list and out again, swipe from the left edge to go
  back, and the list keeps its place (`inbox.tsx`, .chat-in / .chat-out in index.css). Computers keep their popovers.
  Since live (24 Dec 2026, the owner: back from a chat left the Unified Inbox altogether; no SQL): opening a chat from the
  list is a step in the browser history, so the phone's own back (Android's back gesture, Safari's edge swipe), the ← in
  the chat and the swipe all close the chat and return to the same list and tab; moving from one chat to another does
  not add steps (`open` / `back` in `inbox.tsx`, `push` in `use-url-state.ts`). Not tried on a real phone yet.
- Instant send (25 Dec 2026, the owner: "send like WhatsApp", the reply took a long time with a spinner before it showed;
  no SQL): a team reply shows in the chat the moment Send is pressed (a clock while it goes, a tick once Meta takes it),
  the box is free for the next one at once, and a conversation's messages go out one after another in the order written
  (`src/features/inbox/outbox.ts`, PendingBubble in `thread.tsx`). A network failure stays in the chat as "Not sent" with
  Retry and Delete; a Meta refusal is shown by the server's own copy with its reason, with Retry in the notice. Closing
  the tab while one is still going asks first. The wait itself (our server, then Meta) is unchanged. Tested in a browser
  with a slowed answer; not yet on a live chat. Tests: `outbox.test.ts`.
- Connect WhatsApp with a WhatsApp Business app number (25 Dec 2026, the owner: the BD Business app number showed
  "Ineligible" in Fullfilio while LazyChat connected it; no SQL): Meta serves Embedded Signup as v4 when v5 is not taken
  (an older Login for Business configuration, or v5 not open to the app), and v4 runs the Business app flow
  (coexistence) only when `featureType: whatsapp_business_app_onboarding` asks for it. `loginUrl` in
  `_shared/inbox/oauth.ts` now sends it with v5's extras (v5 accepts it; the API-only opt-out still wins). Not yet seen
  connecting live. If it still says Ineligible: a new Facebook Login for Business configuration for WhatsApp Embedded
  Signup, its ID saved in Super Admin; the dashboard's WhatsApp → Embedded Signup Builder → Check a launch config shows
  the version a launch runs as.
- WhatsApp Business app numbers, the rest (25 Dec 2026, the owner: still Ineligible; no SQL): a check of Meta Business
  Suite (read only, through the Chrome extension) found Fullfilio is a Tech Provider and our link turns the app flow on;
  the blocks are Meta's own: +880 1351-531188 (Isolation.pvt, account 1470363557475165) "has the maximum number of
  assigned partners" with 0 listed (LazyChat's leftover; LazyChat or Meta support must release it), and +880
  1305-645457 (Empty Pocket) is used in Meta Business Suite Inbox. Fullfilio now reads the four webhooks such a
  number sends (`parse.ts` fromWhatsAppApp, parseAccountUpdates): replies typed on the phone app
  (smb_message_echoes) show in the chat as ours ("WhatsApp Business app"); the app's shared history (6 months) is
  stored, never answered and not left unread, and a photo that comes later with the same id fills in its
  placeholder; contact names (smb_app_state_sync) fill chats with none; account_update (PARTNER_REMOVED) goes to the
  log. The owner turns on account_update, history, smb_app_state_sync and smb_message_echoes in the Meta app's
  WhatsApp webhooks. Phone-app replies do not pause the AI assistant yet. Tests: `coexistence.test.ts`.
- WhatsApp sign-up through Meta's JavaScript SDK (28 Dec 2026, the owner: "in LazyChat every BD number connects, in ours
  only Business API numbers show"; no SQL; built, not published): Connect WhatsApp → Prepare connection loads Meta's SDK,
  and Continue with Meta opens Embedded Signup in Meta's own popup (FB.login with the WhatsApp configuration and the same
  v5 extras), as Meta documents it and as LazyChat's sign-up does. Before, Fullfilio opened the plain redirect dialog,
  which has no session logging (Meta requires it for WhatsApp Business app numbers) and reports nothing back. The popup's
  report (the number added or picked, its Messaging account on v5 or account on v4, the step a person left at, Meta's
  error) reaches the page (`src/features/inbox/meta-sdk.ts`: only from facebook.com, ids digits only); the code is
  exchanged without a redirect address (inbox actions `oauth_sdk_start`, `oauth_finish` with sdk and session). The
  number list also looks in the account the popup reported and reads the reported number itself, and an account the
  token cannot list no longer fails the whole list (`grantedNumbers`): under Meta's new account model the Messaging
  account made for Fullfilio may not be in the token's scopes yet, the likely reason only older API numbers showed (not
  proven live). If Meta's SDK cannot load (an ad blocker) or its window does not open, the old redirect sign-up still
  works ("Continue in this tab instead"). The owner's step in the Meta app first: Facebook Login for Business →
  Settings → Login with the JavaScript SDK: Yes, Allowed Domains for the JavaScript SDK: fullfilio.com (empty on
  28 Dec 2026). The report-only CSP allows www.facebook.com and staticxx.facebook.com frames. A number still on
  personal WhatsApp cannot be connected either way: it moves to the WhatsApp Business app first (coexistence), or is
  deleted from WhatsApp and added as a new number (API only, code by SMS or call). Not tried live. Tests:
  `meta-sdk.test.ts` (7), `oauth.test.ts` (13).
- One inbox for Facebook, Instagram and WhatsApp, with comments, auto-replies, moderation and follow-ups. Called Unified Inbox since
  6 Dec 2026 (the menu item, the Messaging tab and the list header; it was "Inbox"; there was never an "All Messages").
- Orders can be created from a chat.
- Bring old chats (since 9 Nov 2026): a button on each connected Facebook Page / Instagram account copies its chats from Meta
  (30 days, 90 days or a year; the last 25 messages of each) into the inbox. Only when pressed; no duplicates; nobody is messaged. Not for WhatsApp.
- Comments: a comment deleted on Facebook or Instagram (Delete on Meta, or by the customer) shows only under Deleted, not in All or the
  other tabs; the counts and each post's total leave it out (since 4 Dec 2026).
- AI assistant (built 6 Dec 2026; published 7 Dec 2026 with its SQL, `supabase/migrations/20261222000100_ai_assistant.sql`; it answers
  once the Gemini key is saved in Super Admin → Other Integrations → Gemini and the store turns it on): Messaging → AI assistant (seen like Auto Replies; changing it needs
  inbox.manage). Answers customers on Messenger, Instagram and WhatsApp in their own thread, per channel. Instagram is turned on like the
  others since 7 Dec 2026 (the owner's word: Meta needs no approval for it; SQL 4 took out the wait for Super Admin's "Meta approved
  Fullfilio for Instagram messages" switch, which is gone). Gemini (gemini-3.5-flash-lite by default since 7 Dec 2026, one platform key,
  platform secret `ai.gemini` in Vault), or OpenAI since 7 Dec 2026 when Super Admin chooses it (gpt-4.1-mini by default, secret
  `ai.openai`; `_shared/ai/openai.ts` puts the same requests through Chat Completions: tool calls answered by id, photos as data
  URLs, JSON; reasoning models (o-series, gpt-5) without temperature; voice notes written down by whisper-1; SQL 5
  `20261223000300_ai_openai.sql` makes "connected" mean the chosen provider's key is saved) with tools on the real database: catalog search; a product's price, variants and stock; photos and
  screenshots matched against the products' own photos (look-alikes: both photos sent, the customer asked which); Bangla voice notes written
  down (kept on the message for the team); the store's own pricing and delivery charge (ai_quote, as New Order). Reply language Auto (the
  customer's latest clear message; a name, number or address changes nothing; "English please" switches) / বাংলা / English / Banglish.
  New orders: product, variant, quantity, name, mobile, address → an itemized summary in taka → the order only after a yes in a NEW customer
  message (the words must be in it), placed once (the summary's id is the order's idempotency key; Meta's retries are deduplicated), the real
  number in the reply; to Web Orders (or approved, a setting), source Messenger / WhatsApp / Instagram DM, linked to the chat. Tracking: only
  the customer's own orders (WhatsApp: the sender's number; Messenger/Instagram: the order number with the mobile on the order, then
  remembered for that chat), the saved tracking link and the latest status. Changes: only while pending and never printed (label_printed_at /
  label_print_count: a printed order is locked even while it shows Pending; booked, packed, shipped and cancelled too), a revised summary,
  a yes, checked again with the order row locked (ai_apply_order_change). The team: Take over / Let AI reply above each chat (inbox.reply); a
  team reply pauses it (1 hour by default); it hands over on request, complaints, refunds, returns, damaged items and the store's own rules
  ("Needs a person" label). Answers start 2.5 s after the webhook (messages sent together get one answer), with a run every minute as the
  fallback (pg_cron `inbox-ai`, the Worker's cron). Test your assistant (inbox.manage; was the Try it tab): the same engine on test messages,
  real catalog and orders, nothing sent, no order made (PREVIEW); it says where the chat would go (Active, Unreplied, Pre-orders, Tickets,
  Order requests). Since 7 Dec 2026, at the owner's word (like another tool's "Test your agent"), it is a chat docked on the right of the AI
  assistant page on screens 1280 px wide or more, beside Setup, Settings, Training and Activity (sticky); on a phone or tablet it is the Test
  tab. Questions to start with (Apnader ki ki product ache?, Delivery charge koto?, Ami order korte chai, Return kora jabe?); the channel,
  WhatsApp number and reply language behind a button; New chat; the chat kept in that browser for that person and store for 7 days after its
  last message (localStorage ai-test-chat:<merchant>:<user>; photos and voice notes not kept). Setup and Settings follow their column's
  width (container queries), so beside the chat Settings is one column and Setup shows its step picker. Not built: "start as a customer who
  clicked your ad" in Test your assistant (real chats from an ad are understood since SQL 6, below). Activity lists every
  answer with what it looked up. Not yet: replies typed in Meta Business Suite do not pause it; invoices are not recorded as printed (labels
  are). Local end-to-end test with stand-in Gemini and Meta: `scripts/audit/ai-assistant-e2e.cjs`.
- AI setup (built 7 Dec 2026, from the owner's own list of questions; shortened the same day at the owner's word to 11 questions, and to
  10 on 8 Dec 2026 when the owner took out Human support (when to hand over, who receives it, support hours): the assistant hands over by
  itself when the store, the setup answers, the documents and the approved answers have no answer, or a customer asks for a person, and the
  chat waits in AI Management → Unreplied; extra hand-over rules stay in Settings → Your team takes over; no store had saved that step;
  `20261223000100_ai_setup.sql` (the long version) was run on 7 Dec, and `20261223000200_ai_setup_shorter.sql` takes out what the owner
  removed and adds pre-orders; the screens published 7 Dec, live commit e116b5d, were the long version): Messaging → AI assistant → Setup
  (the first tab for managers, inbox.manage; `src/features/inbox/ai-setup.tsx`, choices and the prompt text in
  `supabase/functions/_shared/ai/setup.ts`). One question per step, saved on its own (ai_setup_save; ai_setup_view): 1 store name and what
  it sells, 2 delivery charges by area (Inside Dhaka, Around Dhaka, Rest of Bangladesh to start; edits the store's real delivery zones,
  settings.manage, and the free-delivery threshold setting, so New Order, the website and the assistant's quote agree), 3 working days
  per area and places not delivered to, 4 payment methods and when an advance is needed, 5 return days, conditions, who pays delivery
  (damaged, wrong, changed mind), 6 reply language and one example reply in the brand's voice (7, when to hand over, who receives it and
  support hours, was removed on 8 Dec 2026; handoff_assignee still assigns a handed-over chat when set, and none is); then three
  common questions (approved answers, note "From the setup"), opening the parcel before paying, pickup, and pre-orders (the products out
  of stock now are listed, out_of_stock in ai_setup_view; tick some, preorder "SOME" + ai_settings.preorder_products, or Select all,
  preorder "ALL": every product out of stock now or later; the advance, how long it takes, a note). Orders are always taken in the chat.
  Not asked, handled by the COMMON SENSE rules in `prompt.ts`: product details (price, sizes, colours, in stock; size, material, care and
  lengths from the product's own description and variants, get_product; "usually" for what a named material is like; unknown → hand
  over), "price koto?" without a product, sold out (say so; a pre-order when open; else an in-stock size, colour or similar product;
  never order it), bargaining (prices are fixed, mention free delivery, never a discount), several items in one order, the order summary
  (prepare_order lists everything), after place_order (confirmed, or the team confirms, from Settings → order_after), an advance (ask for
  the transaction ID; the team checks), cancelling (hand over), a late parcel (find_orders; a DELIVERY ticket when late), a damaged or
  wrong item (photos, a ticket), look-alike photos (send them and ask), gifts (the wish in the order note, never promised). Answers in
  ai_settings.knowledge (keys checked by _ai_setup_spec); the engine gets them, the live delivery areas and the free-delivery offer
  (_ai_context → SHOP SETUP in the prompt). The assistant can be turned on only once the setup is finished (ai_settings_save:
  SETUP_NEEDED); required: what you sell, delivery charges, payment methods, returns. Before SQL 3 is run the Setup tab is hidden and
  nothing is locked. SQL 4 drops the long version's per-product answers (ai_product_facts, empty on 7 Dec) and their line in the store
  reset only while the table is still empty; with answers in it, both stay, unread, and the SQL says so (nothing is deleted).
- Pre-orders (built 7 Dec 2026, SQL 4): get_product says pre_order for a product the store opened (ai_product); when it, or the size or
  colour asked, is out of stock, the assistant gives the advance and the time, collects the size or colour, quantity, name, mobile and
  address, and calls request_preorder (never prepare_order): the chat goes to AI Management → Pre-orders (queue PREORDER, after Unreplied)
  with the request written down (ai_conversations.preorder_note: the item in the list, the whole note above the chat), label "Pre-order", the assistant
  paused there like Unreplied, no handoff message (its own words; "the team will confirm" added if it left that out). A team member's
  reply moves it on (Resolved, or Order requests while an order waits); the team makes the order (Pre-order status) and confirms the
  advance. Counted in the menu's AI Management badge and in "waiting now"; Find in menu: Pre-order Requests. The run is stored as
  HANDED_OVER (reason "Pre-order: …", so it counts in the settings page's hand-overs); Activity labels it "Pre-order".
- AI Management (built 6 Dec 2026, after a review of LazyChat's walkthrough; published 7 Dec 2026 with `20261222000200_ai_inbox_queues.sql`,
  run after the first AI file): with the assistant on, Unified Inbox has two sections, Messages (the team's inbox as before) and AI Management, listed
  one under the other beneath Unified Inbox in the left menu (Messaging → Unified Inbox → Messages / AI Management, with their counts, like
  LazyChat's left icons; since 7 Dec 2026, a switch inside the inbox before; NavChild.sections, shown while ai_inbox_counts says enabled)
  and found by name in Find in menu / Ctrl K (AI Management, Order Requests, Unreplied Chats, Pre-order Requests, Customer Tickets). AI
  Management has six tabs (Pre-orders since 7 Dec 2026) in one row across the top of the inbox, over the list and the chat, as LazyChat has them (AiQueueTabs; the lists that wait for a
  person count in blue) (ai_inbox_counts / ai_inbox_list; the queue lives on ai_conversations): Active (answering a product question or collecting order details;
  an Active chat nobody wrote in for 24 h counts as Resolved), Order requests (the order the assistant made, one per confirmed summary,
  linked: order_request_id; resolved when the order is approved, cancelled, merged or on its way, trigger orders_ai_order_request; an
  order the store approves at once goes straight to Resolved), Unreplied (it could not answer from the store or approved answers: the
  store's handoff message, exactly as written, sent once as auto_kind AI_HANDOFF, which leaves the customer awaiting; the assistant
  paused in that chat; leaves when a team member replies, then back to Order requests while the order still waits), Tickets (a customer
  reported a damaged, missing or wrong item, a delivery problem or a return: report_problem opens one ticket per conversation, more details
  join it; a problem check in the engine catches plain reports the model missed, English, Banglish and Bangla), Resolved (answered or
  followed up; kept for review and training). Priority: Tickets, then Unreplied, then Order requests, then Active. Above each chat:
  Unreplied with when the handoff went, the ticket with Open / In progress / Resolved, or the order request with Open order, and Resolve
  (ai_resolve: the open ticket too, and the assistant answers the next question again); ⋯ → Teach the assistant, Open a ticket.
- Customer tickets (inbox_tickets, numbered per store from 1001; kind DAMAGED / MISSING_ITEM / WRONG_ITEM / DELIVERY / RETURN_REFUND /
  OTHER; source AI or STAFF; linked to the conversation and, when the customer proved it, the order) live in AI Management → Tickets. They
  are not Support → My Bug Reports (support_tickets), which goes to the Fullfilio team.
- Tickets, a module of its own (1 Jan 2027, the owner: "a Tickets section under Unified (Inbox) and inside Messaging … product
  photos, order number, phone number, what the customer wants … release, on hold, fix"; published 1 Jan 2027, live 15f8216,
  its build passed; SQL 70 `20261231005800_tickets.sql`, safe to run again, run after SQL 69, run on the live database by the
  owner, 1 Jan 2027, checked: the 8 functions, one ai_create_ticket, the history table and the new columns):
  - Where: Messaging → Tickets (`/admin/tickets`, after Messages) and AI Messaging → Tickets (`/admin/ai/tickets`, right under
    Unified Inbox), inbox.view, with the count of open tickets. One page (`src/pages/admin/tickets.tsx`).
  - The list: Active / Open / In progress / On hold / Fixed / All with counts, search by ticket, name, phone (4 digits or more)
    or order number, Mine; each row with the customer's last photo, kind, High or Urgent, customer, order, what they want, who.
  - A ticket: Start working, Put on hold (a reason is required, quick reasons offered), Release, Mark fixed (what was done),
    Reopen; priority (HIGH to start for damaged, wrong or missing items) and who is on it (the store's team); what the
    customer wants (refund, replacement, exchange, return, repair, an answer, other; with a note); the problem and product;
    the customer's photos from the chat (those the AI picked, else the chat's photos from 3 days before the ticket, zoom);
    the order with its products and pictures; the history (who did what) with team comments; the customer with the
    number (Call, WhatsApp, Copy) and Open the chat; the last chat messages; the team note. The inbox's ticket bar has "Open
    ticket"; its status select has no On hold (that needs a reason, on the Tickets page).
  - How the AI opens tickets (the page's second tab, inbox.manage; inbox_settings.tickets): before it opens one the AI asks,
    once and in the customer's language, for what is missing of: photos (damaged, wrong or missing item), the order number
    (unless the chat has the order), the mobile number (WhatsApp has it), what they want; all on to start with. If they don't
    answer, it opens with what there is. Plus the shop's own instructions (up to 1,000 characters), which the AI follows.
    report_problem carries wants, product, phone; the engine adds the chat's photos (`openTicket` in `tools.ts`).
  - SQL 70: inbox_tickets gets ON_HOLD, wants, priority, assigned_to, hold_reason, resolution, product_note, photo_ids;
    inbox_ticket_events (history, older tickets get their CREATED line); ai_create_ticket takes p_details (one function, the
    old 4-argument call still works); inbox_tickets_list, inbox_ticket_counts, inbox_ticket_view, inbox_ticket_update,
    inbox_ticket_comment, ai_ticket_rules, inbox_ticket_settings(_save). Before it is run the page says tickets are not ready
    and the AI opens tickets as before (it asks for nothing).
  - Tested: `tickets.test.ts` (2, Postgres), `ai-inbox.test.ts` (the Cloudflare copy), `engine.test.ts` (asks once, then opens
    with the photo), menu tests, pictures on the local copy with sample tickets (computer and phone). Not yet tried on a live
    chat (no real customer is messaged in tests).
- Handoff message: AI assistant → Settings → General settings, default "Someone from our team will get back to you as soon as possible."
  (1–500 characters, ai_settings.handoff_message).
- Training (AI assistant → Training): Products (the connected Shopify or WooCommerce store: its products, the linked ones, stock from the
  store when the store keeps the stock, settings.inventory_sync false, else Fullfilio's; variant options from the store's catalog mirror;
  Sync now = import_catalog), Suggested by your team, Questions it could not answer (14 days, with the team's reply and Teach), Approved
  answers. Teach from any chat: the cap icon on a reply, or ⋯ → Teach the assistant: pick the customer's question and a reply, edit, save. A
  manager's (inbox.manage) answer is approved at once; anyone else with inbox.reply suggests one for a manager to approve (ai_example_approve).
  Up to 500 approved answers; each answer gets the 15 closest to the customer's words (shared words and letters, any spelling) as facts it
  may use.
- "Ring ache?" (built 7 Dec 2026, at the owner's word: yes, with the names and prices, the same for every business): a customer asking
  whether the shop has a kind of product ("Ring ache?", "angti ase?", "আংটি আছে?", "আংটির দাম কত?", "do you have rings?", "ring er dam
  koto?", "ring koto taka?") is understood by `_shared/ai/availability.ts`: the 57 kinds of Make groups for me (now in
  `_shared/inbox/product-types.ts`) with their English, Banglish and Bangla words and Bangla endings; delivery, payment, size, offers, a
  person or a colour alone are left alone, and "ring ta ache?" means the ring the chat is on. Before the model answers, the engine looks
  them up (ai_product_search, 20) and keeps only that kind: the shop's own map group named by the kind's words, or a name or category that
  names the kind as a whole word and no other kind (an earring is not a ring); in stock first, "silver ring" puts the silver ones first.
  They go in the prompt (PRODUCTS FOR THE CUSTOMER'S QUESTION, up to 8 with product_id and price) with a COMMON SENSE rule: say yes, list
  those in stock one per line with the name and ৳ price (at most 5, then how many more), ask which one; never only "yes". A reply without
  any of their names or a price then gets the lines added ("• Moon Ring: ৳1,250–৳1,450", Bangla digits in Bangla), and no reply at all
  becomes "Ji, ache: … Kon ta nite chan?" instead of a hand-over; nothing is added when it hands over, opens a ticket, takes an order or
  pre-order, sends photos or says the shop has none. Photos it sends carry the name and price. Activity: the availability check's search
  and "Gave the products and their prices". Every store, nothing to set up, no SQL. Tested in `availability.test.ts`, `engine.test.ts`
  and `scripts/audit/ai-assistant-e2e.cjs` (a model that only says yes: the reply sent names Ancient Ring with its price, not the studs).
- Six more inbox features (built 7 Dec 2026, after comparing LazyChat's public features; the owner chose them. All in SQL 6,
  `supabase/migrations/20261224000100_inbox_growth.sql`, safe to run again; run on the live database and published on 7 Dec 2026, live 276b084.
  It patches storefront_config in place, as `20261121001900_storefront_publish.sql` did, so merchant_id and earlier changes stay):
  - The ad a chat came from: Meta's referral (Messenger and Instagram: messaging_referrals, a Get Started postback or message.referral with
    source ADS, ad_id, ads_context_data; WhatsApp: referral with source_url, source_id, headline, body, picture and ctwa_clid) is kept on the
    conversation (ad_referral, ad_referral_at; one that comes before the first message waits in inbox_referral_pending), with the label "From
    ad" and the ad above the chat (AdCard: picture, title, ad id, Open). The assistant gets it (WHERE THIS CHAT STARTED in the prompt: the
    title, the ad's own words from meta_ads, the post's caption), so "price koto?" means the ad's product; match_photo "ad" opens the ad's
    picture only from Meta's own image servers, else it searches with the ad's words. An order linked to that chat within a day of the click
    is credited to the ad (order_attributions paid_social, "Messenger Ads" / "Instagram Ads" / "WhatsApp Ads", campaign, ad set and ad from
    meta_*); a source the storefront tracked to a campaign stays.
  - Coupons in the chat: ai_quote(p_items, p_district, p_area, p_phone, p_coupon) checks a code with the checkout's own rules
    (calculate_order_quote); the summary shows "Coupon EID10: −৳100"; the order carries coupon_code, counted once. A code that fails is
    explained in the checkout's words and the customer is asked whether to order without it. The assistant never makes up a discount.
  - Chat reports (Messaging → Chat reports, owner and managers, inbox.manage; inbox_report): chats, new chats, first reply (median, within
    15 minutes, within an hour; by the team or the assistant, not auto replies), closed, the assistant's answers, first replies, hand-overs
    and orders, orders and sales from chats, chats, orders and sales from ads (top 10 ads), per channel, per team member and per day, with
    the period before to compare and the chats waiting now.
  - Knowledge files (AI assistant → Training → Knowledge files; ai_knowledge_docs; changing them needs inbox.manage): up to 30 documents,
    200,000 characters (100,000 each); Word (.docx, read in the browser), .txt, .md, .csv, or a PDF up to 4 MB (read by the AI model,
    ai_knowledge_read). Cut into passages at their headings (`_shared/ai/knowledge.ts`); the 5 closest to the customer's words (shared
    words weighted by how rare they are, then shared letters, Banglish too) go to the model as facts (FROM THE SHOP'S DOCUMENTS); Activity
    shows which ("knowledge_files" step). Test your assistant uses them too. Prices, stock and delivery charges still come from the store.
  - Website chat (Messaging → Channels → Website chat; setting webchat, channel platform WEB): a chat bubble on the store's own website
    (`src/features/storefront/webchat.tsx`), in place of the WhatsApp button while on (its window links to WhatsApp). The visitor's browser
    keeps a random secret and its hash is the thread, so only that browser reads the chat (POST /functions/v1/inbox?webchat=1, send and
    poll; 20 messages per 10 minutes per chat). Chats come to Unified Inbox as "Website visitor" (or the name given); the team replies as
    usual (nothing goes to Meta, no 24-hour rule, files only as links), and the assistant answers when the Website channel is on in AI
    assistant → Settings → Channels. An order the assistant takes there has the source "Website chat". The card warns when the store's
    website is closed (selling on Shopify or WooCommerce): the bubble then shows nowhere.
  - Automations (Messaging → Automations; seen by managers, or anyone with inbox.view and orders.view; changed with inbox.manage; inbox_flows,
    inbox_flow_runs): up to 30. Start: a new chat (once per chat), words (up to 20; again after 10 minutes), a chat from an ad (any ad or
    one ad id; once per click), or no reply for 5 minutes to 7 days (once per wait). Only on the chosen channels and hours (Bangladesh
    time). Up to 20 steps: send a message ({name} is the first name), wait (stops when the customer writes, by default), add or remove a
    label, assign (one person, or whoever of several has the fewest open chats), set the status, hand to the team (the assistant stops in
    that chat), let the assistant answer again. Templates: Welcome new chats, After-hours message, Nobody replied for 30 minutes, Chats from
    ads, Customer asks for a person. Every run is listed with what each step did. Automations run before the assistant on each customer
    message; a message step is left out while the assistant answers that chat; waits and no-reply checks run every minute
    (inbox_automation_due, the inbox's cron).
  - Tested end to end on the local copy (`scripts/audit/ai-assistant-e2e.cjs`, stand-in Gemini and Meta) and in
    `supabase/tests/db/inbox-growth.test.ts`. REA (github.com/morluto/rea) was downloaded on 7 Dec 2026 but not used on LazyChat: its own
    rules allow it only on software you own or may examine; LazyChat was compared from its public pages and reviews.
- Comment replies, AI Product Map and AI Trainer (built 7 Dec 2026 from LazyChat's Comment Replies, AI Product Map and AI Trainer screens in
  the owner's screen recording, Fullfilio's own code and words; SQL 7, `supabase/migrations/20261225000100_comments_map_trainer.sql`, safe to
  run again, run SQL 6 first; on the live database and published on 7 Dec 2026, live 276b084. It was run before SQL 6 at first, so it was
  run again after SQL 6, which rewrites `_ai_context` and the log kinds SQL 7 changes). Messaging menu: Comment replies (after Comments), AI Trainer and AI Product
  Map (after AI assistant), all MESSAGING_SETUP; Find in menu: Automatic Comment Removal, Bad Word Filter, Post Settings, Full Check.
  - Bad words deleted (the owner's words: "when a customer comments any type of bad words it will be automatically deleted"): every comment
    and every reply in a thread on Facebook and Instagram is checked first, before any reply. The list (`_shared/inbox/badwords.ts`, tests
    in `badwords.test.ts`) is English, Bangla (folded spellings ী/ি, ূ/ু, ষ/স/শ, ণ/ন, endings র/ের/দের/টা/গুলো…), Banglish and Hindi, and
    catches f*ck, f u c k, f.u.c.k, sh1t, $hit, fuuuck, 𝐟𝐮𝐜𝐤, a middle finger emoji; innocent words are kept (বালা, বালিশ, balance, chuti,
    চোদ্দ = fourteen, Scunthorpe, nude lipstick). On by default for every store, even before anything is saved (bad words: Delete); the
    shop can choose Hide or Off. A delete Meta refuses is hidden instead (and says why). A comment edited into a bad word (Facebook's
    "edited" feed event) is checked again; a late comment (webhook retried) is still removed, only replies wait for fresh ones (30 min).
    Also, by the shop's choice: links, phone numbers (Bangla digits too) and words of its own, hidden or deleted; allowed words the list
    leaves alone; and the AI check (on by default when the AI model is connected): the AI says whether a comment the list missed is
    abusive (insults, threats, slurs; complaints and bad reviews stay) and it is removed like a bad word ("Abusive (AI): …"). Deleted
    comments get removed_at and show under Comments → Deleted with the reason (filtered); the log has action DELETE / HIDE.
  - Replies: public (under the comment) and private (one message per comment, Meta's rule, within 7 days; Meta's recipient_id is the
    person, and their DM chat gets the referral {source POST, post_id} so the assistant knows the post), each the AI's (one JSON call:
    abusive, intent, public_reply, private_reply; from the post's caption, note and products, the setup answers, delivery charges, the
    latest 40 approved answers; reply language from AI assistant settings or the comment's own; never a price in public unless "May say
    the price in public"; a public reply with a phone number or price is dropped) or the shop's own text ({name} = first name). In AI mode
    the text is the fallback when the AI cannot answer. Only top-level comments are answered; the same person on the same post within 10
    minutes gets one answer; a keyword auto reply that matches still wins; comment replies stand in for the default first reply. Live
    videos (Facebook live_status, Instagram live_comments) only with "Live videos" on, or when the video has its own replies. Logged
    as COMMENT_REPLY (PUBLIC / PRIVATE, SENT, FAILED or SKIPPED with why); AI-written replies are marked AI (sender "AI assistant").
  - Settings: inbox_settings.comments (public, private, removal, live_videos, channel_ids; null = derived: bad words DELETE, links /
    phones / words from the earlier moderation); saving keeps the old moderation keys in step (an older inbox function hides by them).
    Post settings (inbox_post_settings): Same as the defaults / Its own replies / Turned off (removal still runs), the products a post is
    about (up to 20) and a note for the AI; tabs All, Customized, Turned off, Live videos, Ads (FB: an unpublished or boosted post; IG:
    media_product_type AD); Load latest posts reads the Page's 50 latest (FB /{page}/posts, IG /{ig}/media). Test a comment (inbox.view)
    and Check with practice comments (11 samples + the Page's 8 latest real comments; inbox.manage) run the same decision, nothing posted.
    Auto Replies → Moderation now points to Comment replies.
  - AI Product Map (ai_product_map: one row per store, groups [{name, words, product_ids}], each product in one group; changes logged in
    ai_product_map_changes): Make groups for me (`src/features/inbox/product-map-build.ts`: about 55 kinds of products sold on Facebook
    in Bangladesh with their English, Banglish and Bangla words, e.g. Ring: ring, angti, আংটি; then category, a shared last word, Other),
    rename, move, add words, Save; Download JSON; Recommend (ai_product_recommend). The assistant's product search is ai_product_search:
    the groups the customer's words name (a word, its plural, a longer Bangla word that starts with it, or a group word of two words), in
    stock first, then ai_catalog_search; the prompt lists the groups (WHAT THE SHOP SELLS; `_ai_context` patched in place).
  - AI Trainer: the setup plan by 11 steps of the customer's journey (says hello or comes from an ad, a product, delivery, payment, wants
    to order, after the order, other questions, did not buy, comments, before going live, turning it on), what customers often ask at each
    and checks with Do it here (`src/features/inbox/trainer-plan.ts`; readiness = the needed checks done, optional ones not counted).
    Teach by chatting (trainer_propose): the owner's words → one change (ai_trainer_changes, PENDING): a RULE (a line "- …" in the
    assistant's notes or hand-over notes), an ANSWER (an approved answer, source TRAINER) or a SETTING (reply language, where its orders
    go, takes / tracks / changes orders, the wait after a team reply, the hand-over message); no AI model: the words become a rule. Go
    live applies them oldest first; Undo all drops the waiting ones; Undo takes a live one back (a setting changed since is not undone).
    Full check (trainer_check): 10 practice chats (PRACTICE in `_shared/ai/trainer.ts`) plus up to 4 questions it could not answer
    lately, answered by the engine as in Test your assistant (optionally with the waiting changes), graded by the AI (score 0 to 100,
    verdict, what to teach; Teach this fills the box), saved (ai_trainer_checks, last 20).
  - Tested: `supabase/tests/db/comments-trainer.test.ts`, `_shared/inbox/comments.test.ts`, `_shared/ai/trainer.test.ts`,
    `src/features/inbox/product-map-build.test.ts`, `trainer-plan.test.ts`, and end to end in `scripts/audit/ai-assistant-e2e.cjs`
    (stand-in Meta: a Banglish bad word deleted on the Graph API, an insult deleted by the AI check, a link hidden, an edited comment
    deleted, a question answered in public and privately, a post turned off and a live video left alone; the map; the trainer).
    LazyChat's Dashboard was not in the recording and its app needs a login, so it was not rebuilt.
- Shop flow (built 7 Dec 2026 from the owner's list; SQL 8, `supabase/migrations/20261226000100_ai_shop_flow.sql`, safe to run again, run
  after SQL 7; run on the live database and published on 8 Dec 2026, live 857fa90, together with "Ring ache?" above; the Supabase channels function,
  which saves the Shopify and WooCommerce product links, deployed the same day, version 33). Every store, nothing to set up except the greeting:
  - Prices: the selling price only, never the cost. On sale (a compare-at price above the price, `_ai_compare_at`): "আগের দাম ৳৮৫০, এখন মাত্র
    ৳৬৯০" / "Ager dam ৳850, ekhon matro ৳690" / "Was ৳850, now only ৳690"; otherwise "দাম ৳৬৯০" (priceText in `availability.ts`). The ৳149 the owner
    circled (Snake Wrap Open Ring Silver) was the real selling price in Fullfilio and Shopify on 7 Dec; only its writing ("149৳", "Silver-ti") was wrong.
  - Product links only from the website where customers buy (`_ai_product_link` by storefront_mode): the Fullfilio store on its primary ACTIVE
    or MANUAL domain (https://domain/product/slug), the Shopify page (Product.onlineStoreUrl) or WooCommerce permalink saved by the channels
    function's catalog import (channel_catalog_items.product_url, `channel_catalog_set_urls`; Sync now once after publishing), none with no website.
    Messaging → Channels hides the Website chat card unless the store sells on its Fullfilio website.
  - Greeting: AI assistant → Settings → Greeting (ai_settings.greeting, `ai_greeting_save`, inbox.manage, up to 500 characters): sent first when
    nothing went to the customer before; only hello → the greeting is the whole answer; otherwise the answer follows and the model is told not to
    greet again. Test your assistant uses the saved one.
  - Products as cards (how they are sent changed on 8 Dec 2026: the list first, then one product per message, see "Photos and the order texts"
    below): "Bracelet আছে?" → "জি, আছে।" then every product of that kind in stock as a card (photo, name, selling price, View button to
    its link; Messenger and Instagram: a generic template, up to 10; WhatsApp and the website chat: a photo with the name, price and link under it;
    if Meta refuses the template the same goes as text; `sendCards` in `_shared/inbox/meta.ts`), then "আরও আছে…" when there are more. A colour or
    metal and a budget ("৬০০ টাকার মধ্যে", "600 er moddhe", "under 600", "1000 er upore", "500-800") narrow it (budgetIn); a follow-up within a day
    ("1000 er moddhe?", "gold gula?", "aro dekhan") keeps the earlier choices (memory.browse); nothing fits → "দুঃখিত, ৳৬০০ এর মধ্যে silver ব্রেসলেট
    এখন নেই। অন্য ব্রেসলেট দেখতে চান?" and a yes shows that kind without the limits. A message with an English product name and Bangla words is Bangla.
  - Order totals: prepare_order asks for the area and district when the address has none (the delivery charge depends on it); the summary is
    "• Name (variant) × 2: ৳1,380 / Products: ৳1,380 / Delivery charge (Inside Dhaka): ৳60 / Total: ৳1,440 (cash on delivery)", Free only when the
    store's own pricing made it free; it is sent exactly, never the model's version. `ai_place_order` raises TOTAL_CHANGED (no order) when the
    order would not cost what the summary said, and the assistant prepares a new summary. Each order it places gets an internal order note (order
    page, never a label): "This order was placed by the Fullfilio AI assistant in the Messenger chat. Please review and reconfirm the order details
    before processing. Customer's note: …" (Fullfilio, not LazyChat, in the wording).
  - AI Management tabs, in this order: Active, Order requests, Unreplied, Tickets, Resolved, Pre-orders, Advance payment (PAYMENT), Spam (SPAM).
    Advance payment: submit_payment_proof once the chat has the payment screenshot and the TrxID or last 3 or 4 digits; the note (method, TrxID or
    digits, amount, order) shows above the chat (payment_note); the customer hears the team will check it; it waits like a pre-order and a team reply
    moves it on. Spam: a chat with only abuse (the bad-word list, unless it also reports a problem) goes to Spam with nothing sent and the model not
    asked; the model can mark_spam scams, ads for other businesses and nonsense (never a rude real customer); ⋯ → Mark as spam / Not spam
    (`ai_mark_spam`, inbox.reply). Find in menu: Advance Payments, Spam Chats.
  - Tone: like a person from the shop, short, no robotic phrases, never says it is an AI on its own, but does not lie when asked directly. No dashes
    in its prose (`style.ts` humanize: "Silver-ti" → "Silver ti", "রিং-টি" → "রিংটি", ranges in words, "149৳" → "৳149", dash bullets → •); links,
    order numbers (ATH-1000, 1046-E1), phones and product names keep theirs. "preorder" replaces "pre-order" in its own words.
  - Train AI (Test your assistant, under each reply): write the reply you want (an approved answer, used at once; the bubble shows it and the chat
    continues from it); for the customer's photo it did not recognise, pick the product: the photo (made smaller in the browser) is kept with it
    (ai_photo_links, 3 per product, 300 per store, `ai_photo_link_save`, inbox.manage) and compared with the product's own photo next time
    (`ai_photo_links_for`, its description in the text shortlist). The inbox's ⋯ → Teach the assistant links a customer's photo in a real chat the
    same way (the inbox function's ai_photo_link reads it from Meta; over 450 KB is refused).
  - Tested: `availability.test.ts`, `engine.test.ts`, `shop-flow.test.ts` (greeting → cards → area → summary → yes → the order for the same total,
    payment proof, spam, the writing), `providers.test.ts`, `supabase/tests/db/ai-shop-flow.test.ts`, and end to end in `scripts/audit/ai-assistant-e2e.cjs`.
- Photos and the order texts (8 Dec 2026, from the owner's live Messenger test; no SQL; published 8 Dec 2026, live fa63eda, with the fixes
  below). Live, "Yes akta bracelet chai ami" got a text list with no
  photos, and "Pic of all" got "pic pathiye dilam" with none sent: the assistant had called send_product_photos and Meta refused every photo sent
  by its link ("(#100) Upload attachment failure", Shopify PNGs on cdn.shopify.com), while the text went anyway. Now:
  - Photos go as files: the Worker fetches a JPEG copy at most 1080 px wide (Shopify's `width=1080&format=jpg` on the same link, `photoSource`),
    without the Meta token (`InboxGraph.photoFile`: JPEG, PNG or GIF, at most 8 MB; WebP and AVIF refused), and uploads it (Messenger and
    Instagram: message_attachments; WhatsApp: /media); else the link as before. Also for the team's own product photos (sendMessage). A shop's
    photo on plain http (some WooCommerce shops) is fetched and uploaded too; Meta is only ever given https links (`sendablePhoto`).
  - One product per message (`sendCards`): the photo, then its name, price and link as text; a photo that cannot go at all becomes a card with the
    photo's link (Messenger, Instagram: a one-product generic template), refused too, plain text. send_product_photos (up to 10) sends the same way.
    The photos are fetched and uploaded side by side first (four at a time, `inPool`), then sent by their ids in order. An answer from the webhook
    has about 27 s (the Worker's limit is about 30 s): photos stop 4 s before that, and the products not sent yet go as one text message with their
    names, prices and links, so an answer is never cut off (runner `sendAll` deadline). WhatsApp gets the link once when its upload failed.
  - One product shown (a list of one, or "Pic of all" of one): it becomes the product the chat is about (memory.focus), so "eta nibo" or "ji"
    goes straight to the order.
  - Asking to see products, not only "ache?": want, show and picture words (chai, lagbe, dekhan, pic, chobi, want, show, চাই, লাগবে, দেখান, ছবি)
    with a kind ("akta bracelet chai", "bracelet dekhan", "আংটি চাই"); not "order korte chai", "size 7 lagbe" or "Ancient Ring silver size 7 nibo".
    The answer (the owner's way): the model's own short yes, every product with its name and price ("• Four Leaf Clover Bracelet Black: ৳409",
    on sale "৳690 (ager dam ৳850)"), then each one's photo with its price one by one, then "Kon ta confirm korte chan?" (one product: "Eta …").
  - "Pic of all", "chobi gula den", "ছবি দিন" after a list: the photos of the same kind with the same preferences ("Ei je chobi gulo:", the photos,
    the question). After a list the model wrote itself (no browse memory), the products the last reply names (by name, from the catalog) go, whatever
    the model says (Activity: "the photo request check"). The prompt and the tool forbid saying photos were sent without sending them.
  - Details: once the product is chosen the model calls prepare_order with it; what is missing goes in the owner's words, never the model's
    (`detailsAsk`): "Order korte amader lagbe:\n1. Apnar nam\n2. Mobile number\n3. Delivery address (area o district soho)" (EN "To place your
    order, we need:", BN "অর্ডার করতে আমাদের লাগবে:"), just the area question when the address has no area. The name is asked since the owner's
    word later on 8 Dec 2026 ("ask name to confirm the order"): only a name the customer writes in the chat is used (`writtenByCustomer` in
    `tools.ts`), never the Messenger, Instagram or WhatsApp profile name (it was used before).
  - Confirmation after the yes (`placedConfirmation`, from the confirmed summary's own numbers, stored in the pending summary as totals and days):
    "Your Order has been placed successfully ✅ / Order number / each product x quantity and its price in Taka / Delivery Charge / Total / Delivery
    Details: Phone Number, Address / We hope you will receive your order within 1 to 2 working days. / Thank you for ordering", in the customer's
    language (Banglish "Apnar order successfully place hoyeche ✅", BN "আপনার অর্ডার সফলভাবে হয়েছে ✅"); the model's own words are dropped. It no
    longer says the team will call to confirm (the owner's template has no such line).
  - Tested: `inbox.test.ts` (no token to the shop's server, uploads, WebP refused, one product per message, the card and text fallbacks, four
    uploads at a time in order, the deadline, a hanging photo, an http photo, WhatsApp's link once), `engine.test.ts` (the owner's three messages,
    one product → the chat's product), `availability.test.ts`, `shop-flow.test.ts`, and `scripts/audit/ai-assistant-e2e.cjs` (the stand-in Meta
    takes uploads and says which photo each carried; the owner's own chat: "Yes akta bracelet chai ami" → the bracelet and its price, its photo
    with the price, "Eta confirm korte chan?" → "eta nibo" → "1. Apnar nam 2. Mobile number 3. Delivery address" → the summary with ৳130
    delivery → "ji confirm" → the confirmation).
- Unreplied, order status and the live chats (8 Dec 2026, from the owner's live screenshots; SQL 9, `supabase/migrations/20261227000100_ai_unreplied_tracking.sql`,
  safe to run again, run after SQL 8; run on the live database by the owner and published on 8 Dec 2026, live 03a76a5: the Cloudflare Worker
  serves the inbox and the assistant (`worker/functions.ts`; there is no Supabase inbox function), and its build passed). Live, a customer sent a voice note, her
  mobile number and "order staus ki atat"; the model failed ("Last try failed: G…"), nobody answered, and the chat sat in Resolved. Every store:
  - A try that failed goes to AI Management → Unreplied at once (`ai_finish` FAILED; a ticket stays a ticket), with unreplied_reason "The assistant
    could not answer: …" above the chat (the Unreplied list says "Waiting for a person" where no handoff message went, "Handoff sent … ago" where
    it went; before, every row said "Handoff sent"); the assistant keeps trying (due again after a minute) and, once it answers, the chat moves on (Order
    requests while its order waits, else Active). After three failed tries, or a refused key, the team takes it (the handoff message, as before).
    A run the server stopped (`ai_due_list`) and a message reached after 30 minutes (`ai_claim` TOO_OLD) go to Unreplied too; before, all three
    were silent. With the model down, what the store's own data answers still goes (`engine.ts`): the customer's order status, and the products
    asked about with prices and photos; a voice note that cannot be written down is noted ("voice_note" step) and the rest is answered.
  - Why it failed live (checked 8 Dec 2026, counts and attachment kinds only): in two days 42 answers, 2 hand-overs and 2 failed tries, both
    right after a Messenger voice note (an .mp4 file), both "Gemini: Request contains an invalid argument." Messenger's voice clips are MP4
    files (AAC inside) and went to Gemini as audio/mp4, which is not on the Gemini API's audio list (WAV, MP3, AIFF, AAC, OGG, FLAC; only Vertex
    AI lists audio/mp4); the refusal stopped the whole answer. Now the format is read from the file's first bytes, whatever the file server
    calls it (`sniffAudio` in `media.ts`), and an MP4 voice note goes to Gemini as audio/aac, then video/mp4, then audio/mp4 (`geminiAudioForms`
    in `engine.ts`); OpenAI's and Groq's Whisper take it as .m4a. Which form the live Gemini API takes is not checked yet (no live test was run).
  - Order status (`tracking.ts`, every language and the misspellings seen live: "order staus ki atat", "kobe pabo?", "parcel koi?", "আমার
    অর্ডার কোথায়?"; not "order korle kobe pabo?"): the customer's orders are looked up before the model answers (THE CUSTOMER'S ORDERS in the
    prompt), and a reply without their status gets it. Found in this order (`_ai_find_orders_core`): made or linked in the chat (THREAD), the
    WhatsApp sender's number, the order number with the mobile on it (NUMBER_AND_PHONE), then new: a mobile number they gave, or the one saved on
    the chat (PHONE), the latest 3 within 120 days, for the status only (`_ai_order_status_json`: no name, address or district, status_only).
  - Changing an order (the owner's words): someone who says an order is theirs proves it with the order number and the mobile number on it,
    unless the order was made or linked in the chat or the WhatsApp number is on it. An order found by a mobile number alone is never changed:
    printed or past pending, the customer is told it cannot change (its status); otherwise both are asked (prepare_order_change, `VERIFY_TO_CHANGE`).
    `ai_apply_order_change` already refused orders not proven in the chat.
  - All products of the kind: up to 20 (was 10; `MAX_CARDS`), each photo with its name, price and main feature from the product's own
    description and name (`featureOf`: "Gold plated stainless steel · Tarnish free", "18K gold plated stainless steel · Skin friendly"; nothing
    when the description says nothing). "bracelet nibo" (take words with a kind) shows them like "bracelet ache?".
  - "Ata" sent as a Messenger or WhatsApp reply to the shop's photo of a product (the photo's record keeps its product_id) or to its words that
    name one product: that product is the chat's product (`repliedProduct`, "reply_to" step); the prompt shows "(replying to your message: the
    photo of …)" (`_ai_context` gives each message's reply_to).
  - A customer's photo nothing matches with confidence (below 0.6; live: another shop's earphones got "Leaf Open Ring Gold ache"): no "we do not
    have it" and no other product's photo or price; only the handoff message, and the chat waits in Unreplied.
  - Tested: `tracking.test.ts`, `engine.test.ts` (the owner's live chats, the voice note with the model down, the change proof),
    `availability.test.ts`, `inbox.test.ts`, `supabase/tests/db/ai-unreplied-tracking.test.ts` (Postgres and the Worker's engine), and end to end in
    `scripts/audit/ai-assistant-e2e.cjs` (every model down: the voice note, the number and "order staus ki atat" → the status; a failed try →
    Unreplied, then answered when the model is back; a stranger's change; another shop's earphones; all four bracelets with their features and "Ata").
- A wrong number and the photos (8 Dec 2026, evening, from the owner's live screenshots; no SQL; published on 8 Dec 2026, live ab6f5b7, its build passed). Live, "1002?", "1002 order ?",
  the assistant asked for the mobile number, a wrong number came, and the reply was "Order 1003: cancel hoyeche." (the chat's own order, on
  another number: the status check had dropped the order number and looked up the chat's orders). "Bracelet dekhao" got "Ji, ache." and 11
  bracelets as text with no photo, and "Pic" one long text with links: the model had called send_product_photos with 8 (then 6) of them, which
  skipped the full list, and after three model rounds (about 24 s) the photos ran out of time. Every store:
  - The status check carries the order number from the message their mobile number answers ("1002 order ?", then the number; `orderNumberIn`
    in `tracking.ts` reads "1002 order", "1046 er order", and a bare "1002?" in a message about orders), and with a mobile number given keeps
    only the orders on it (found by it, or its last three digits; `onNumber`). None: the not-found text in the reply language, with the number
    they typed, never another order's status, whatever the model wrote (`notFoundText`; the model gets NO ORDER ON THE MOBILE NUMBER THEY GAVE):
    "01770493943 number e order 1002 pacchi na. Order korar somoy je mobile number diyechilen, seta ekbar check kore janaben?" (BN "… নম্বরে
    অর্ডার 1002 পাচ্ছি না। …", EN "I can't find order 1002 on …"). No "bhaiya" or "apu" in it: the customer may be either.
  - Asking to see products with nothing else to answer ("bracelet dekhao", "ring ache?", "akta bracelet chai", "Pic" after a list, with "hi"
    or "ok" alongside; no photo, voice note or order summary waiting) is answered from the catalog at once, without the AI model (`browseOnly` in
    `engine.ts`, Activity: "Answered from the catalog at once"): the list with prices, every photo with its name, price and feature, then which
    one. "600 er moddhe?" with none fitting gets the none-fits text the same way. With another question in the same messages the model answers
    as before, and its own photos of a few of the kind give way to all of them; photos it chooses itself (look-alikes) get the same shape (its
    words or "Ei je chobi gulo:", the photos, its question or "Kon ta confirm korte chan?"); after send_product_photos no further model round.
  - Photos are sent as each upload finishes (`sendCards`, `startPool` in `meta.ts`: four uploads at a time, each product as soon as its own photo
    is ready, in order), not after every upload; out of time, the rest still go as one text. send_product_photos looks its products up side by side.
  - Tested: `tracking.test.ts`, `engine.test.ts` (both live chats replayed: the wrong number in Banglish, Bangla and English, with no order
    number, and the right number; "Bracelet dekhao" and "Pic" with no model call), `inbox.test.ts` (the first photo goes while the fifth still
    uploads), `shop-flow.test.ts`, and end to end in `scripts/audit/ai-assistant-e2e.cjs` (run 60, 171 of 171 checks).
- Products like the owner's video (8 Dec 2026, evening; published on 8 Dec 2026, live e5abe77, its build passed; the owner's screen recording of another tool's test chat, "Give all product pic
  and price", "SHOW ME ALL BRACELET", "SHOW ME RINH", with "just 2 more features like gold plated etc and product web link if have web").
  Products shown to a customer go each as its photo, then its name, its price (each colour or metal with its own price when there are two or
  more, `colourPrices`: the variant's colour, or a first option named colour, metal, material, plating or finish), its main feature
  (`featureOf`) and its link, then the question naming the kind (`closingFor`: "Kon bracelet ta order korte chan?", "কোন ব্রেসলেটটা অর্ডার
  করতে চান?", "Which bracelet would you like to order?"; one product "Eta order korte chan?"; "confirm" became "order" everywhere). No list
  or opening line before the photos. Out of stock ones come after the others (`outOfStockFor`), marked "Ekhon stock e nei" / "এখন স্টকে নেই" /
  "Currently out of stock" (", preorder kora jabe" when the shop opened pre-orders), when at least one is in stock. Every product of the
  shop: then "Kon product ta order korte chan?" (the search with no words gives the catalog, in stock first, up to 20).
- The AI model decides every conversation (8 Dec 2026, night, the owner's words: "pls dont save any words like pic chai when that comes send
  product pic, i want u to use ai for all conversation, no preset saved"; published on 8 Dec 2026, live e5abe77, its build passed). No saved words decide what a customer gets
  while an AI model works: the engine no longer reads "ring ache?", "pic", "bracelet dekhao" or "order staus ki" itself (the checks
  before the model, the answer "from the catalog at once" and the photo and status checks on the customer's words are gone from the normal
  path). The model reads the messages, in any language, wording or spelling, and decides:
  - Showing products is its tool `send_product_photos` (the only way products are shown): `query` (a kind in English, every one of it
    goes), `all` (the whole shop), `more` (the next ones of what was last shown), `max_price` / `min_price` (a budget it read), `product_ids`
    (the look-alikes of a photo, products they named) and `message` (its answer to anything else they asked, before the photos). Called
    in its first step; after it no further round (one round of the model per answer, then the photos). None fits: it is told what to say
    (`noMatchText`) and that it may show the others. Two kinds in one answer ("ring ar bracelet dekhan") go together. What was shown is
    in the next answer's instructions ("Products you last showed: Bracelet, 5 of them; 6 more …"), kept in memory.browse (shown, left).
  - Their order: `find_orders` at once, with the order number and mobile number it read (now or earlier in the chat). A mobile number the
    customer wrote in the messages being answered is always used for the lookup, even when the model leaves it out; with a number given,
    only the orders on it count, and none on it gives the model the shop's own sentence (`notFoundText`), which goes to the customer
    whatever the model writes (never another order's status). Orders found and a reply without their number or tracking link: the status
    line is added.
  - What the engine still checks, on the model's own output only: a reply that lists two or more products it looked up as text goes as
    photos instead ("the list check"); a reply that says photos were sent with none sent is told so once and sends them ("the photo
    check"); the order summary, the confirmation and the details question as before.
  - When every AI model fails, and only then, the fixed rules read the customer's words (`productQuestion`, `asksOrderStatus`), so the
    store's own data still answers (their order's status, the products they asked to see); with nothing to answer from, the try fails and
    the chat waits in Unreplied. Still not through the model: the bad-word filter (Spam), the store's greeting for a bare hello, and the
    ticket opened when a customer reports damage and the model missed it.
- Showing products, per shop (8 Dec 2026, night, the owner's words: "if ask for product it will show all pic or show some of them … which
  dont want to show link it can turned off … this feature on the every shop"; SQL 10, `supabase/migrations/20261228000100_ai_show_products.sql`,
  safe to run again, run after SQL 9; run on the live database by the owner and published on 8 Dec 2026, live e5abe77, its build passed). AI assistant → Settings → Showing products
  (`src/features/inbox/show-products.tsx`, changing it needs inbox.manage; `ai_settings.products`, `ai_products_save`; the settings view and
  `_ai_context` patched in place): how many at once (All of them, up to 20; or 10, 5 or 3 at a time, then "Aro 6 ta ache. Dekhte chaile
  bolun." and the next ones when the customer asks, in any words), Main feature, Product link, Products out of stock, with a small picture
  of what the customer gets. Nothing saved: all of them, each with its feature and link, those out of stock too. The switches apply to every
  product message (a kind, the whole shop, products the model picks). Before SQL 10 is run the card is hidden and the default applies.
- Photos in batches (8 Dec 2026, night; SQL 10; published on 8 Dec 2026, live e5abe77, its build passed). Why: the live log showed an answer with 4 product photos taking 20 to 29
  seconds, at the server's 30-second limit, and Cloudflare's free plan allows 50 outgoing requests per server call (wrangler.jsonc's
  SUPABASE_FUNCTIONS list says the Worker is on it; one product takes seven: its photo fetched, uploaded and sent, its words sent, both
  recorded, and the database told it went), so "all" could not arrive with photos in one call. Now the first call sends 3 products
  (`FIRST_BATCH`; fewer when the call has made many requests already, `roomFor`, counted per call in `worker/index.ts` →
  `_shared/calls.ts`), saves the ones left with the words after them (`ai_conversations.unsent`, `ai_unsent_save`) and asks the database
  to call the server back at once (`ai_kick`: pg_net, the cron secret, action `ai_continue`); each call after takes up to 5 of them
  (`NEXT_BATCH`, `continueConversation`, `ai_unsent_take`), sends them one by one and ticks each off (`ai_unsent_next`), to the last,
  then the question which one to order (`ai_unsent_finish`, once). The ones not taken yet stay in the database, so a call that dies
  loses nothing: what it took and did not tick off goes first again. Where the database cannot call back (the Cloudflare database, a
  local copy) the same call carries on while there is time; the every-minute run picks up a rest no call touched for 45 seconds
  (`ai_unsent_due`, `ai_due`); dropped 15 minutes after the answer (`unsent_saved_at`), or when a person took the chat over.
  A product that cannot be sent does not hold the others up, and a customer who cannot be reached (they blocked the Page) is not
  tried for ever: the calls in a row that sent nothing are counted (`tries`); the second sends the first product without its photo,
  after two it is left out, after four the rest is dropped.
  When the customer writes again while products are still arriving, they stop: `ai_unsent_next` says no once a customer message waits
  for an answer (at most the product being sent still goes), no call takes more, and the question which one to order is not asked. The
  new answer reads which products did not go (`ai_unsent_peek`; `notShown`: they leave "shown" in the chat's memory) and drops them
  once it has answered (`ai_unsent_stop`), so an answer that fails and is tried again still knows; the AI model decides: they chose one or asked something else → it answers that; otherwise ("ok") it sends the ones that did
  not go (`send_product_photos` with more). A product message that landed after the customer's own message no longer hides it from
  the model: its input ends with "(the customer is still waiting for an answer to what they wrote before your last message:) [m2] ok"
  (`buildHistory`). Product details come in one request (`ai_products`). Before SQL 10 is run: 3 photos, the
  rest as one text. Each message is recorded right after Meta takes it (`onSent`), and when Meta's own echo of it got there first, the
  row still gets the assistant's name and the product its photo shows (so "ata" in reply to it is understood).
  Not checked live: which Cloudflare plan the Worker is on, how long one photo takes on Messenger, and the database's call back
  (`ai_kick` uses the same address, header and Vault secret as the every-minute job; pg_net and the cron secret are on the live
  database, checked 8 Dec 2026). No live chat was run after publishing (no real customer is messaged in tests).
  Tested: `availability.test.ts`, `engine.test.ts`, `shop-flow.test.ts`, `inbox.test.ts`, `supabase/tests/db/ai-show-products.test.ts`
  (Postgres and the Cloudflare copy), and end to end in `scripts/audit/ai-assistant-e2e.cjs` (run 67: a customer choosing a product,
  one saying "ok", and one who can no longer be reached, while the products are still arriving; the test makes the database's call
  back itself, as the local database cannot).
- Where the price goes in comment replies (8 Dec 2026, night, the owner's words: "when customer asks for DM me, inbox price, a
  private message goes to the DM with the price, and in the comment write check your DM, we have sent you the details … shop owners
  want the customer to know the price in comments, or go to inbox, or in the comments as well"; no SQL; published on 8 Dec 2026, live 3548888, its build passed).
  Messaging → Comment replies → "When a customer asks the price" (the Automate all posts card, Edit defaults, and a post's own
  replies): In their inbox (a private message with the price; under the comment "check your inbox"), Under the comment (the price
  in the public reply, no private message) or Both. It is one way of setting what a shop already had (`_shared/inbox/comment-price.ts`:
  public replies, private replies, "May say the price in public"), so nothing new is stored. The AI reads what each comment asks
  (intent PRICE covers "price?", "pp", "inbox", "DM me"); its replies are then made to keep the shop's choice (`decideComment`): a
  private message that left the price out gets the post's products with their prices, a public reply that left it out gets "Dam
  ৳409." (one product) or the names with theirs (two or three), a price in public when the shop keeps it private is not used ("Apnar
  inbox e details pathiyechi, ektu check korun." goes instead). Only from the products the shop named for the post (Post settings)
  or, for a post with none, the ones its caption names in full as whole words (`pricedProducts`: "Moon Ring, silver" names Moon
  Ring; "Moon Ring Set" names the set, not Moon Ring; "earring" does not name Ring), never one only found by the search on the
  caption, and only when the comment asks (price, details, order). The private message is sent first;
  when Meta refuses it, the reply under the comment is "Details er jonno amader page e inbox korun." (with the price when it is
  public), never "check your inbox". The shop's own texts are sent as they are.
  Already there since SQL 7 and on by default in every store: bad words deleted by the list, and the AI check that deletes insults
  the list misses ("The AI also catches insults the list misses", Edit defaults). Find in menu: Price in Comments or Inbox.
  Tested: `comments.test.ts`, and end to end in `scripts/audit/ai-assistant-e2e.cjs` (run 69, 190 of 190 checks: "pp" and "Inbox
  price plz" with the price going to the inbox, the price under the comment, both, Meta refusing the private message, and the
  choice on the card, on a post with no product named in Post settings).
- A number before a price (8 Dec 2026, night, found by a test; published on 8 Dec 2026, live e5abe77, its build passed): the rule that puts the taka sign before the amount
  ("149৳" → "৳149", `style.ts`) also moved it in "size 7 ৳1,250", which went out as "size ৳71,250". It now leaves a sign that already
  stands before the next amount where it is. The slip was live for part of 8 Dec 2026, in the assistant's own words only (not in the
  product messages or the order summary, which the engine writes).
- The AI inbox, from the owner's list of 9 Dec 2026 (three live screenshots: a reply and the team's own "jeu" both refused with "Meta
  refused: You are temporarily restricted from sending messages"; "Amr kichu product lgbe", "Hey", "Hey" answered with every product's
  photo; AI assistant → Settings → Channels: the Page "Off on this channel" and the toast "a chosen channel is not connected to this
  store"). Built 9 Dec 2026, every store; SQL 11, `supabase/migrations/20261229000100_ai_inbox_reliability.sql`, safe to run again, run
  after SQL 10; run on the live database by the owner and published on 9 Dec 2026, live 4e0ab8c, its build passed.
  - What was wrong (checked on the live database, counts, settings and the audit log only):
    - The Page was removed and connected again at 02:19 Dhaka time, which made a new connection (a new id). `ai_settings.channel_ids`
      still held the removed one, and `ai_settings_save` refused every save while any chosen channel was missing or disconnected, so AI
      replies could not be turned on again. Removing the Page had also deleted its one chat and the assistant's record of it (the
      messages are still on Meta: Bring old chats copies them back).
    - "Hey" got photos because the unanswered "Amr kichu product lgbe" and the two "Hey" were answered together, and the model chose to
      show the whole shop for the vague first message.
    - Meta's refusal: the rows went with the removed Page, so its code and subcode are not known. The team's own reply was refused
      too, so the Page (or the account that connected it) was on hold at Meta, right after a run of product photos. That the photos
      caused it is a guess, not checked; the pace of sending was not changed.
  - One chat, read by every model (`_shared/ai/session.ts`, `prompt.ts` READ THE CHAT FIRST): the customer's, the team's and the
    assistant's messages with the photos sent ("(sent the photo of Leaf Bracelet, product_id …)"); the latest message decides; a
    correction wins ("silver ta chai" after the gold one was shown, then "etar pic dao" = the silver one); two things fit → one short
    question naming them. The chat's product is read from the history when the memory has none (`focusFromHistory`). Kept in
    Fullfilio, not in the model, so changing the model or a fallback changes nothing.
  - A 12-hour session: a customer message 12 hours or more after their one before starts a new session (`sessionOf`, from the
    customer's own messages only; a team reply, a retry, a model change or a reconnect never restarts it; `memory.session`). A new
    session starts without the earlier chat, the remembered product, the waiting order summary or the language; the chat's place in
    Unreplied does not change.
  - The greeting goes through the AI (no list of hello words any more): it goes first when nothing reached the customer yet in the
    session, once per session, and the model answers the question in the same reply; it is told to write only NONE when there is
    nothing to add (a bare hello). A question it cannot answer still goes to Unreplied after the greeting.
  - Photos only when the message asks: "Hey" → the greeting, no photo; a vague want ("kichu product lagbe") → the kinds the shop
    sells and a question; `all` only when the customer asks for everything. A colour or metal chosen: `send_product_photos` with
    `variant_id` sends that variant's own photo (`ai_variant_images`, product_images.variant_id) with its price; when that colour has
    no photo of its own the model is told so and says so, never another colour's photo.
  - Unreplied with a reason (`_ai_reason`; label and detail in the list and above the chat, `src/features/inbox/unreplied.ts`): AI
    generation failed, Meta send failed, Needs staff answer, Delivery unconfirmed. The customer's messages still waiting are marked
    "Waiting for an answer" in the chat. A reply sent with Still checking on (inbox_messages.holding; the button reads "Send, keep in
    Unreplied") reaches the customer and leaves the chat in Unreplied; the answer itself clears it. A late success never clears a
    newer question (`ai_finish` keeps Unreplied while a newer customer message waits; `ai_on_message` keeps it too).
  - Meta's refusals (`sendFailure`, `failureText` in `_shared/inbox/meta.ts`): each kept with the HTTP status, code, subcode and
    trace id (no token), sorted as Page on hold, sign-in expired, permission missing, outside the 24 hours, customer cannot be
    reached, too many messages, or no answer in time (Delivery unconfirmed). Ones Meta will not take on a second try are not tried
    again (one FAILED run, the chat in Unreplied as "Meta send failed: …"). Messaging → Channels marks the channel "Needs attention"
    with what the owner does (Page Quality in Meta Business Suite, connect again, wait for the customer) and Meta's numbers; the next
    message that goes through clears it. The team's own refused reply gets the same words (422 META_REJECTED). A reply Meta did not
    confirm in time that did arrive (Meta's echo) is matched to its record and the chat leaves Unreplied.
  - Reconnecting: `ai_settings_save` keeps only the chosen channels that exist (no more refusal), `inbox_channel_remove` takes the
    channel out of the assistant's list, and SQL 11 cleans the lists once. Remove on Messaging → Channels now asks: Keep its chats
    (disconnects, chosen to start with) or Delete its chats too.
  - One reply per message: before each send and between the first photos the server asks `ai_may_send` (the lease still held, no
    newer customer message, no person took the chat over); a queued photo stops when the customer corrects themselves or a person
    takes over. Each run ends with a "trace" step in Activity: the incoming message ids, the model that answered (the fallback when
    one stepped in), the products and variant sent, what was delivered and what waits.
  - A practice chat before a model answers customers (`_shared/ai/provider-check.ts`, Super Admin → AI models, when a key, model or
    address is saved): the team showed a gold bracelet, the customer asked for the silver one and then "etar pic dao"; the model must
    send the silver one's photo, once. A model that cannot is saved but not switched on (the ones answering stay as they are; Use
    switches it on anyway); a model already in use keeps the one it had (422 PRACTICE_FAILED).
  - Tested: `sessions.test.ts` (the owner's table, for Gemini, OpenAI, Groq, OpenRouter, Custom and Claude request formats),
    `runner.test.ts` (a timeout with a fallback and a repeated webhook → one reply; a correction or a takeover stops a queued photo;
    Meta's refusal), `send-failure.test.ts`, `supabase/tests/db/ai-inbox-reliability.test.ts` (Postgres and the Cloudflare copy), and
    end to end in `scripts/audit/ai-assistant-e2e.cjs` (stand-in models and Meta: A's bracelets and B's "hey"; 13 hours later; the
    Page on hold with code 10, subcode 2018300 and a trace id; Still checking; a Page removed and connected again, saved from the
    screen). `tenancy.test.ts` now allows SQL 10's `ai_kick` on the exempt list (it had failed since SQL 10; found by the full run).
  - Not checked on a live Meta connection (no real customer is messaged in tests): Meta's real code and subcode for the hold and
    whether slower sending avoids it; Meta's echo for an unconfirmed delivery; variant photo links from a live Shopify store; how each
    real model follows the NONE instruction and the practice chat (only stand-in models answered them here).
- AI Messaging (built 9 Dec 2026 from the owner's "Final master development prompt"; the prompt arrived twice and both times
  ended at "Training data" in its section 18, so what came after that is not known. SQL 12 to 17, each safe to run again, run in
  order after SQL 11; all six run on the live database by the owner and published on 9 Dec 2026, live 4e0ab8c, its build passed.
  Every store with the assistant got its Version 1 (two stores, checked by count); charging for AI replies is off):
  - The menu, shortened the same day (9 Dec 2026, after the owner saw it live: "too many menus, merge the related ones and create
    submenu"; published 9 Dec 2026, live 10a2d80, its build passed; no SQL): six rows instead of 22. Dashboard, then five groups whose row opens their pages under
    it, one group open at a time, to start with the one the open page is in (`AiWorkspaceNav` in `sidebar.tsx`,
    `currentAiGroup`): AI Sales Agent (AI Trainer, Chat Reply, Comment Reply, Meta Ads, Meta Conversation, AI Knowledge, AI
    Product Map), Sales Funnel (Performance, Lead Center, Orders, Auto Funnel), Growth (Contacts, Segments, Broadcast, Reports),
    My Team (Team Overview, Agent Assignment, Team Performance), Settings (Business Settings, Credits, Billing). A group with
    one page left for a person is a plain link; folded to icons, a group's icon opens its first page. Every page and address
    is kept. In the main menu SMS, Email and WhatsApp are Marketing Messages (first under Growth); Messaging was then Unified Inbox,
    Comments, Auto Replies and Channels; a menu item whose first page is still "Soon" for the business (SMS) opens its next page.
  - The menu like LazyChat's (11 Dec 2026, at the owner's word, from LazyChat's Conversation menu; published 11 Dec 2026, build passed, live
    f7bdd0a): on a computer the AI Messaging menu lists the groups only, and the open group's pages stand in a panel of their own
    beside it, under the group's name (AiPagesPanel in `sidebar.tsx`; a group with one page has none). The panel folds to a thin
    strip (remembered on that device) and slides in when another group opens. On a phone the pages still open under the row.
  - Unified Inbox inside AI Messaging (9 Dec 2026, at the owner's word: "in here I want unified inbox like in the normal one,
    this will full page"; published 11 Dec 2026, live 773ff7d, its build passed; no SQL): the workspace menu has Unified Inbox right under Dashboard (seven
    rows), with the count of chats that wait for a person. It opens `/admin/ai/inbox`: the same inbox page showing the AI
    assistant's lists, without the Messaging tab row and channel chips, so it fills the page under the workspace's own menu
    (`inAi` in `src/pages/admin/inbox.tsx`). With the assistant off it shows the Messages list. The AI Messaging dashboard's
    shortcuts (failed AI replies, chats that need a person, order requests, open tickets) open it there. Messaging → Unified
    Inbox in the main menu is unchanged.
  - The menu as first published (live 4e0ab8c, from the owner's prompt, which asked for no submenus): a new main item AI Messaging
    (`/admin/ai`, `src/features/shell/ai-nav.tsx`) opens a menu of its own, then flat, 22 pages under six plain headings: AI Messaging (Dashboard, Credits); AI Sales Agent (AI Trainer, Chat Reply, Comment
    Reply, Meta Ads, Meta Conversation, AI Knowledge, AI Product Map); Sales Funnel (Performance, Lead Center, Orders, Auto
    Funnel); Growth (Contacts, Segments, Broadcast, Reports); My Team (Team Overview, Agent Assignment, Team Performance);
    Settings (Billing, Business Settings). "Main menu" goes back. The main menu was 14 items then, and Messaging kept Unified
    Inbox (with Messages and AI Management), Comments, Auto Replies, Channels, SMS, Email and WhatsApp. The old AI assistant, Chat reports,
    Automations, Comment replies, AI Trainer and AI Product Map addresses open the new pages (`moved` in `router.tsx`).
  - Training versions (SQL 12, `20261230000100_ai_training_versions.sql`): what is edited in AI Trainer, AI Knowledge and AI
    Product Map is the draft; the server that answers customers reads the published version's snapshot (`is_system_context()`),
    staff and the test chat read the draft. `ai_training_versions` (number, name, note, status, snapshot, changes, based_on, who,
    when; one PUBLISHED per store) and `ai_training_audit`. Publish, save a draft version, rename, compare two (what changed),
    restore (makes a new version from the old one; nothing is deleted). Every store with the assistant got Version 1 "Initial
    training" from what it had, so nothing changes for customers when SQL 12 is run. From then on an edit reaches customers only
    after Publish (the PublishBar on those pages says how many changes wait). Photo references are not versioned (below).
    Behaviour and rules (`ai_settings.config`, `_shared/ai/behaviour.ts`): personality, tone, short or detailed, sales behaviour,
    customer handling, recommendations, order collection, hand-over, things never to say, custom instructions.
  - Chat Reply (`/admin/ai/chat-reply`): the test chat with 11 kinds of starter questions and a choice of version (draft,
    published, any older one); each reply says which version answered; nothing is sent, ordered, booked or charged.
  - Credits and Billing (SQL 13, `20261230000200_ai_credits.sql`): one delivered AI answer is one credit (ledger key
    `ai-reply:<claim lease>`, so a retry is not charged twice; failed answers, failed deliveries and test chats cost nothing).
    Packages "AI Messaging Starter" ৳5,000 for 6,600 credits and "AI Messaging Pro" ৳7,800 for 10,000 (৳7,000 once SQL 19 is run, at the owner's word on 11 Dec 2026), valid 30 days, editable in
    Super Admin → Credits (AI type, "Valid for (days)"). Charging is OFF until Super Admin → Credits → AI replies switches it on
    (`ai_billing.enforce`); with it on, a store with no credits stops answering and its chats wait in Unreplied ("AI reply
    credits ran out"). `merchants.ai_unlimited` (`platform_ai_unlimited`: only a Super Admin, checked on the server; a platform
    employee with the credits permission is refused): no deduction, never stops. Super Admin → Credits → AI replies shows an
    employee only the stores they are allowed to see, and only someone with every store can switch charging on. While charging
    is off, AI credits are not listed in a store's general credit list (`my_credits`). Not charged yet: the AI's comment replies.
  - Dashboard, Performance, Meta Ads, Meta Conversation, Lead Center, Orders (SQL 14, `20261230000300_ai_messaging_pages.sql`):
    every figure is counted from the store's own rows. A chat is a lead once it has a mobile number or an order
    (`inbox_conversations.lead_status` NEW / CONTACTED / QUALIFIED / WON / LOST, set by a trigger; the team sets status, note and
    follow-up). Meta Ads: chats, leads, orders and sales per ad from Meta's referral on the chat (first-party), spend, campaign
    and ad set names from the synced ad account (Meta's figures, shown as "Spend (Meta)"); chats with no ad are counted as "Not
    from an ad"; each chat and order once. "Time saved" on the dashboard is an estimate (1 minute a reply) and says so.
  - Contacts, Segments, Broadcast, the team pages (SQL 15, `20261230000400_ai_growth_team.sql`): a contact is one chat; a segment
    is a saved filter (channel, labels, lead status, has an order, gave a number, from an ad, wrote in or quiet for N days), up
    to 50. Broadcast: one message ({name} = first name) to a segment or everyone, now or at a time; the audience is fixed when
    Send is pressed (up to 5,000, without those who opted out); the every-minute job sends 6 per store per minute
    (`inbox_broadcast_claim`, `inbox_broadcast_sent`), only to chats inside Meta's 24 hours (website chat any time), never to an
    opted-out contact, never twice (a message handed out and not confirmed in 10 minutes is marked failed, not sent again), and
    at most one broadcast per contact in 20 hours; a reply within 72 hours is counted. No WhatsApp templates and no Meta
    message tags are used, so a contact who has been quiet for more than 24 hours cannot be reached by a broadcast. Agent
    Assignment (`inbox_settings.assignment`): Off, In turn, or Fewest open chats, for new chats and for chats the AI hands
    over; chosen members, paused members, only people checked in (HR attendance), a most-open-chats limit; "Share them out
    now"; every change of who has a chat is in `inbox_assignments` (RULE or MANUAL, who). Team Performance: each person's
    replies, chats, first replies and median first reply time, chat orders. Not built: who closed a chat, and response-time
    targets per person.
  - Business Settings (SQL 16, `20261230000500_ai_business_services.sql`): Products, Services or Both (`ai_settings.business`),
    website, phone, e-mail and address (the AI gives them to a customer who asks), opening hours per day (Bangladesh time),
    booking rules (confirm at once or the team confirms, times every 15 / 30 / 60 / 120 minutes, notice to book, days ahead, may
    the AI move or cancel, notice for that), services (`ai_services`: name, what it is, minutes, price, how many at one time)
    and bookings (`ai_bookings`, numbered from 1001, PENDING / CONFIRMED / CANCELLED / COMPLETED / NO_SHOW, source AI or STAFF,
    history in `ai_booking_events`). For Services or Both the AI gets four tools (`_shared/ai/services.ts`): check_availability,
    book_service, my_bookings, change_booking; it books only with a name and number the customer wrote, only after a yes, and
    changes only bookings made in its own chat. The server checks every booking (inside the hours, notice, days ahead, capacity,
    one at a time under a lock), and the same request twice gives the same booking. The chat gets the label "Booking". Currency
    is taka and the time zone Bangladesh for every store (not settings).
  - Train this message and Train this image (SQL 17, `20261230000600_ai_train_message_image.sql`): in a chat, the menu above it
    and the icons beside a message. A trained message (`ai_train_message`): the customer's question, the right answer, why, a
    category (Product, Price, Stock size and colour, Delivery, Payment, Returns, Orders, Services, Other), Draft or Approved (a
    team member who is not a manager suggests); AI Knowledge shows Draft / Approved / Published (Published = in the published
    training). The prompt tells the AI these are guides and that the tools' prices and stock win. A trained image
    (`ai_photo_links` with variant, notes, status, where it came from): a photo the AI could not match (below 0.6) is marked
    `inbox_messages.ai_photo` UNIDENTIFIED ("Unable to identify" under the photo), the AI says nothing about it and the store's
    handoff message goes; the manager picks the product and the size or colour, adds a note, saves a Draft or approves. Approved
    ones are compared at once with new customer photos of the same store (three newest per product go to the model with the
    variant and the note); a Draft is compared with nothing. Up to 6 per product and 500 per store, and at the limit it says so
    (before, the oldest was deleted silently). AI Knowledge → Trained images: approve, stop using, change the product, remove,
    history (`ai_photo_link_events`). No image embeddings: the AI model compares the photos itself.
  - Not built from the prompt: human approval before an AI comment reply goes out; categories, search and preview for knowledge
    documents; bookings per ad on Meta Ads; a WhatsApp-template broadcast; per-person response-time targets.
  - Tested: unit tests (`services.test.ts`, `behaviour.test.ts`, `training-diff.test.ts`, `ai-nav.test.ts`, `runner.test.ts`) and,
    on Postgres and the Cloudflare copy, `ai-training-versions`, `ai-credits`, `ai-messaging-pages`, `ai-growth-team`,
    `ai-business-services`, `ai-train-message-image` in `supabase/tests/db/`, and in a real browser on the local copy
    (`scripts/audit/ai-assistant-e2e.cjs`, run 74, 217 of 217 checks: the 22-page menu with nothing to expand, every page opened,
    versions, Meta Ads, broadcast, bookings, an old address). The whole database suite then found three faults, fixed the same
    day: a platform employee limited to some stores could see and set "unlimited AI replies" on other stores; SQL 15's
    assignment trigger had the name of the setup's `ai_conversations_assign_handover` and replaced it (now
    `ai_conversations_zz_assign_by_rule`, which runs after it); AI credits showed in every store's credit list while free.
    Not checked live: after publishing, no live chat, broadcast, booking or charge was run (no real customer is messaged in
    tests), so nothing here has been seen working with a real Meta connection or a real AI model.

- The owner's live chat and list of 11 Dec 2026 (eight screenshots of one store's Messenger chat, 9 and 10 Dec; built 11 Dec 2026,
  every store; SQL 18, `supabase/migrations/20261231000100_ai_cancel_timer_feature.sql`, safe to run again, run after SQL 17;
  run on the live database by the owner and published on 11 Dec 2026, live 9322da3, its build passed. Checked on the live
  database after SQL 18 (schema and counts only): both stores with the assistant still have AI Messaging, no store has the
  hand-over timer on yet).
  - What went wrong live (read from that store's chat with the owner's leave): eight unanswered messages were answered together
    and the model sent every product ("show all" after "bracelet"); "want to order this" was a reply to a shop photo whose
    record named no product, so the model matched the photo twice and asked "which product" in Bangla script to an English
    message; Meta put the Page on hold about 80 minutes after a burst of 36 messages (HTTP 400, code 10, subcode 1893063; that
    the photos caused it is not proven), so the order summary never arrived and the customer's "Yes" got ring photos; on 10 Dec
    two runs stopped midway (a reply sent with no run recorded, then a quantity change applied with nothing said), each holding
    the chat for the 2-minute lease; "Cancel koren" was handed to the team. Why the runs stopped is not known (no Worker logs
    here); the likeliest cause is Cloudflare's limit of 50 outgoing requests per call on the free plan (a photo match fetches
    up to 24 product photos).
  - "Show all" means the kind: `send_product_photos` with `all: true` first answers "read the chat again" (with the kinds the
    customer named), and sends the whole shop only on `all: true, sure: true` (the model's word that the customer asked for
    every product). Still the model's decision; one extra round only for "all".
  - Replies to a message: a reply to the customer's own message is followed back to the shop's message; a shop photo whose
    record names no product is named by the shop's words within 30 seconds of it (`repliedProduct` in `engine.ts`); the model
    is told "the customer's latest message is a reply to your message about …". In the inbox the quote above a message shows
    the photo replied to, small, with the product it shows, and jumps to it (`src/features/inbox/replied.ts`, RepliedQuote).
  - Orders: the quantity is 1 unless the customer gives a number (never "how many?"); a customer who says they want a product
    is not asked again whether they want it. What is being ordered goes first, in the engine's words ("Ji, apnar jonno confirm
    korchi: • Moon Ring × 1", EN "Sure, confirming this for you:", BN "জি, আপনার জন্য কনফার্ম করছি:"), then the details
    question; not repeated once the details were asked. A "yes" with no summary waiting prepares the order again, never photos.
  - One round where the engine writes the words: after an order summary, the details question, an order placed, a change
    summary, a change applied, a cancel or a hand-over, no further round of the model (`state.done`). A change the customer
    confirmed is said at once ("Ji, order 1003 update hoye geche ✅" with the products, delivery charge and new total).
  - Cancel in chat (`cancel_order`, `ai_cancel_order`): the customer's own words must ask for it; only an order proven theirs
    in the chat, pending and never printed, where "Change orders" is on; cancelled through `_transition_order` with the reason
    on the order ("Cancelled by the AI assistant at the customer's request in the chat"). Printed, booked or on its way: the
    reason is said and the team takes it. A summary still waiting: "nothing was ordered". Found by a mobile number alone: the
    order number and mobile are asked first.
  - Photos: a photo of something the shop does not sell at all (the vision model's `sold_here: false` and no product even
    close) gets "Sorry, eta amader product na. Amra ei dhoroner product sell kori na." with the kinds the shop has, and no
    hand-over; a photo it cannot place among the shop's own kinds still goes to the team. A photo match keeps the call under
    30 outgoing requests when they are counted (fewer candidates compared), and no model round starts after 38.
  - Language: reply language "Banglish + English" (`BANGLISH_EN`: the customer's language, never Bangla script). In every
    setting a reply in the wrong script is written again in the right one before it is sent (`wrongScript`, one extra model
    call only then).
  - Hand over only when it really cannot help: the prompt names what is never handed over (price, sizes, stock, delivery
    charge, how to order, order status, taking, changing or cancelling an order).
  - Hand-over timer (`ai_settings.resume_after_minutes`, off by default; AI Messaging → AI Controls → "When your team has not
    answered": 1, 3, 6, 12 hours or 23 hours 30 minutes): a chat the assistant itself passed to the team (not one a person took
    over), still in Unreplied, with no team reply since, goes back to the assistant (`ai_resume_due`, called by the every-minute
    list, once per store as that store; once per hand-over; only inside Meta's 24 hours). It says sorry for the wait and answers
    the waiting message; with still no answer it says the team is still checking (no second handoff message) and the chat
    stays in Unreplied while the assistant answers what comes next.
  - A run that stopped holds the chat 75 seconds (was 2 minutes).
  - Each store its own assistant: every AI function runs as one store (row-level security by the server's store header), and
    `ai-cancel-timer-feature.test.ts` proves two stores with delivery charges ৳80 and ৳120 and different notes each get only
    their own in the assistant's context, that one store's server call cannot open another store's chat, and that one store's
    timer never brings back another store's chat.
  - On and off, easy to find: AI Messaging → AI Controls (`/admin/ai/controls`, a page of its own right under Unified Inbox in
    the AI Messaging menu, managers only; the menu is eight rows and 24 pages). First built on the dashboard; the owner said
    the same day "I don't want it on dashboard, create a new side tab", so the dashboard is as it was. The page: "Fullfilio
    AI" switches (`src/features/ai-messaging/ai-controls.tsx`: Answer customers in chats, each channel, the hand-over time,
    Reply under comments, Send the answer to their inbox, Remove bad comments; each saved when pressed, with one line saying
    what the AI does now), then How it replies (reply language; Take orders, Track orders, Change and cancel orders) and
    Showing products (all or 3, 5, 10 at a time; feature, link, out of stock). The last two are part of the training
    versions: the page carries the Publish bar. The AI's messages in the inbox are
    signed "Fullfilio AI" (the record still says "AI assistant").
  - Super Admin: AI Messaging is in the feature catalogue (`ai_messaging`; every plan got it, a store with no plan on record
    keeps it), so Features and a store's own page switch it per plan or per store; switched off, the assistant answers no chat
    there (`_ai_channel_block` FEATURE_OFF) and the store's dashboard says so. Credits → AI replies: per store an AI Messaging
    switch, Unlimited, and "Add or remove" credits (the existing Change credits dialog, AI type), and "AI answers that failed"
    across stores in 7 days (`platform_ai_health`: the error only, never a customer's words; chats waiting per store).
  - Tested: `engine.test.ts` (the live chat replayed, 15 new cases), `replied.test.ts`, `ai-controls.test.ts`,
    `supabase/tests/db/ai-cancel-timer-feature.test.ts` (9 cases), and the browser run (`scripts/audit/ai-assistant-e2e.cjs`).
    Not checked live: nothing here was run with a real AI model or a real Meta connection; whether the Worker's request limit
    is what stopped the two runs; whether a slower pace of product photos avoids Meta's hold (the pace was not changed: the
    default is still every product of the kind, up to 20; Settings → Showing products can set 3, 5 or 10 at a time).

- The owner's second list of 11 Dec 2026 (11 points, a picture of the Error Tracker with 14 open errors, and "new tab version
  control … trash … keep there for 14 days, after that deleted"; built 11 Dec 2026, every store; SQL 19,
  `supabase/migrations/20261231000200_ai_version_trash_usage.sql`, safe to run again, run after SQL 18; run on the live
  database by the owner and published on 11 Dec 2026, live 4e3a034, its build passed. Checked on the live database after
  SQL 19 (schema and counts only): the trash columns, the six functions, the daily job, AI Messaging Pro ৳7,000, the
  version-number patch, and no version in the trash yet).
  - Version Control (`/admin/ai/versions`, a page of its own under AI Controls in the AI Messaging menu, managers only; the
    menu is nine rows and 25 pages): the version bar (which version customers get, Publish), every saved version (open,
    compare, test, new version from it, rename) and the trash. ⋯ → Move to trash on any version but the published one
    (`ai_training_trash`); the trash lists each with "Deleted in N days" and Put back (`ai_training_untrash`); 14 days after it
    was trashed a version is deleted for good (`ai_training_versions.trashed_at`; the daily job `ai-training-trash`,
    `_platform_ai_training_purge`, and whenever someone uses the trash, `_ai_training_purge_store`), with a line in "Who did
    what" (TRASHED, UNTRASHED, DELETED). The published version can never be trashed (VERSION_LIVE), a version that is
    published leaves the trash by itself (a trigger), and a version number is never used twice (the next number is above
    every number in the history). The version bar is no longer on AI Controls (a line at the bottom points here; it stays on
    AI Trainer, AI Knowledge and AI Product Map, and AI Trainer → Version history shows the same list).
  - AI Controls: two switches at the top, AI replies and AI comment replies, each with what it is doing now ("On: answering
    chats on 2 channels", "On, but no channel is chosen below", "Off: your team answers comments"; `topSwitches` in
    `ai-controls.tsx`). AI replies turned on with no channel chosen chooses every connected channel. AI comment replies is
    one switch for both kinds (under the comment, in their inbox). The rest is below under Advanced settings (each channel,
    the hand-over time, the two comment switches, bad comments), then How it replies and Showing products.
  - The assistant (`_shared/ai/`):
    - A photo that could be the shop's but matches none with confidence (below 0.6): one question first, in the shop's words
      (`photoAskText`: "Chobi ta dekhe thik bujhte parchi na kon product ta. Apni ki Moon Ring er kotha bolchen?", naming up
      to two products it came close to, 0.45 or more, never showing or pricing them; with none close it asks the product's
      name or the post). Asked once per chat session (`memory.photo_asked`); a second photo nobody can place goes to the
      team as before. A photo of something the shop does not sell at all still gets "not our product".
    - A short answer ("yes", "ji", "জি", "ok thanks", "na") keeps the language the chat is in (`replyLanguage`).
    - "Two Stone Ring" is a name, not two of them: a quantity above 1 needs a number the customer wrote themselves outside
      the product's name (`quantityWritten` in `confirm.ts`); without one the order is for 1, and a change of quantity is
      refused until they say how many.
    - A plain yes ("yes", "confirm", "জি", "হ্যাঁ", "ji", "ok", "thik ache") to the summary they were shown always places the
      order, or applies the change, once: when the model does something else (live, a "Yes" got ring photos) or every model
      is down, the engine calls the same tool itself (`confirmYes` in `engine.ts`; the summary's id is the order's key).
      Not when their message says more than yes, when the shop asked something else after the summary, or when the
      summary never reached them.
    - Right after an order, the same products are not ordered again unless the customer asks to (30 minutes;
      `memory.last_order.key`, prepare_order's `again`): "product er link den" gets the link (get_product).
    - A quantity change, once saved: "Moon Ring er quantity 1 ta theke 2 ta kora hoyeche." (BN "… এর পরিমাণ ১টা থেকে ২টা
      করা হয়েছে।", EN "quantity changed from 1 to 2."), then the products and the new total. No "bhaiya" or "apu" (the
      owner's example had "ভাইয়া"): the customer may be either, as decided on 8 Dec.
    - Already there and tested again for this list: "show all" after a kind means that kind; a reply to the third photo is
      about the third product; cancel in chat by the order's status; each store its own assistant; the hand-over timer; a
      fallback model reads the same chat (the history is kept in Fullfilio, not in the model).
  - Super Admin → Credits → AI replies: the "Unlimited" column is "Owner plan" (free and unlimited, for in-house brands;
    still `merchants.ai_unlimited`, set by a Super Admin only). AI Messaging Pro is ৳7,000 (it was ৳7,800; changed only where
    the price was still ৳7,800). History per store (`platform_ai_usage`): answers, failed tries, hand-overs and credits used
    per day, and every credit added or taken away with who and why. "Slow answers" (20 seconds or more, per store, with the
    usual and the longest time) and "Missing replies" (chats that have waited over 30 minutes for a person, with why) in
    `platform_ai_health`. Counts and the error only, never a customer's words.
  - The Error Tracker's 14 open errors (read on the live database, the entries only): the statement timeouts (57014) and
    "Something went wrong" entries all fall in the same minutes across unrelated pages (9 Dec 10:13 and 21:08 UTC, 10 Dec
    08:23 to 08:34 UTC = 14:23 to 14:34 in Dhaka, when the owner's test chat stalled): the whole database was slow then, not
    one query. The database is a small one (60 connections, 224 MB of shared memory, 22 scheduled jobs, 6 of them every
    minute); what made it stall is not proven. Fixed in code: the line "Meta webhook: 1 event(s), 1 stored" (16,199
    entries) is written to the error log only when something was not stored; an unfinished AI setup, a version that is
    live and a message Meta refused are no longer reported as errors by the admin; a private reply Meta refuses (code 100,
    subcode 2534025) says why (one private reply per comment, within 7 days); "AI assistant run failed" names the error's
    code, status and cause. The Page-on-hold entries are Meta's own (Channels → Needs attention).
  - Tested: unit 1,759 passed (`engine.test.ts`: the owner's 11 points, each with the reply expected and the order or inbox state after it, and a yes to a change on an order printed meanwhile; `ai-controls.test.ts`, `ai-nav.test.ts`, `send-failure.test.ts`, `monitoring.test.ts`); database 1,029 of 1,030 on Postgres, the one failure the old ৳7,800 price in `ai-credits.test.ts`, updated, then that file passed; `supabase/tests/db/ai-version-trash-usage.test.ts` 9 of 9 on Postgres and the Cloudflare copy (the trash, 14 days, the live version never trashed or deleted, numbers never reused, one store's trash untouched by another's, managers only, the ৳7,000 package, usage history, slow and missing replies, and two stores with different catalogs and delivery charges, ৳80 and ৳120, also after a Page is removed and connected again); the browser run (`scripts/audit/ai-assistant-e2e.cjs`, run 81, 230 of 230: the earphones photo asked about once, then the team; the two switches; Version Control's trash; Super Admin's usage).
  - Not checked live: nothing here was run with a real AI model or a real Meta connection; the daily delete job on the live
    database; whether a larger Supabase compute ends the stalls.

- The shop's website and store sync (11 Dec 2026, from the owner's live chat on the Shopify jewellery store; SQL 20
  `20261231000300_ai_store_website.sql` and SQL 21 `20261231000400_channel_sync_title_match.sql`, both run on the live
  database by the owner; published 11 Dec 2026, live 8c066b0, its build passed). Live, "Web link ta dio" got "Amader kono website nei": the
  assistant's context never named the shop's website (only a product's own link, when it looked one up, and the prompt said
  "without a link the shop has no website page"). Now `_ai_store_link` gives it the website from the shop's own connection only
  (own store: its primary domain; Shopify / WooCommerce: the address typed under "Where do customers buy?", else the public
  domain of the products' own pages, else the store's domain; No website: none), as context.website (customers' chats and the
  test chat). The prompt says THE SHOP'S WEBSITE: give it for "website", "link", "where to see all products", a product's own
  link for one product; with none, offer the chat. A reply that still says there is no website while one is connected is
  replaced by the shop's sentence with the address (`_shared/ai/website.ts`). Store sync: a store product with no SKU (or one
  we do not have) is linked to our product of the same name (normalised; only one candidate, not already linked) before one is
  created (`_channel_match_by_title`, patched into `_channel_catalog_adopt`), and the channels-sync job runs every 15 minutes
  (:07, :22, :37, :52) instead of hourly. Webhooks for products and stock, matching by store id and SKU, and two-way stock were
  already in place (checked live: 140 product and 19 stock webhooks, every linked item in step). Also: the chat list has no
  platform badge on the avatar; Orders now's labels are darker and the help card's picture covers the card; the AI Messaging
  dashboard's lead and chat-order figures have no brand logos.
- Only the reply reaches the customer (11 Dec 2026, after a live leak on Sonar's Messenger: Gemini wrote its instructions
  ("THE SHOP'S WEBSITE … never say it has none"), its reasoning ("Wait, … So I must give the link") and the reply twice, and
  all of it was sent; the only such leak in three days of runs; published 11 Dec 2026, live e28c54d; no SQL). Every store, every
  model: the model writes its message between <reply> and </reply> and only that is read (`_shared/ai/output.ts`, readReply);
  what would be sent is checked (unsafeReply: the prompt's section names, reasoning, tool names, code or JSON, leftover tags,
  the same words twice). A reply that fails is not sent: the model is asked once more for the message alone, and if that fails
  too nothing it wrote goes, the handoff message does, and the chat waits in Unreplied ("The AI reply was blocked: …";
  Activity shows the "output" steps). Words written with tool calls that fail the check are dropped (photos, summaries still
  go). The prompt now says earlier messages may be wrong (answer right, without mentioning it) and no longer says "never say
  it has none"; a "no website" reply is replaced by the shop's website sentence even when it has the address in it. The live
  answer is replayed in `output.test.ts` and `engine.test.ts` (live-leak.fixture.ts). Test harness for the agent:
  `scripts/ai-harness` (run.ts: 37 test chats on a store snapshot with a real model, every reply checked; replay.ts: a logged
  answer through the engine). Not yet run with real Gemini before and after: the session's Gemini key was refused (400).
- Menus (11 Dec 2026, live e28c54d): Marketing Messages and Settings open their pages in the side panel beside the menu on a
  computer, like AI Messaging (MenuPagesPanel in `sidebar.tsx`, NavItem.panel). Coupons shows only while customers buy on the
  Fullfilio website; selling on Shopify or WooCommerce it says where to make discounts there (WebsiteGate page "coupons"). No
  gap under the dashboard's help card (it fills the column).
- 12 Dec 2026 (live 98aa31f; SQL 22 `20261231000500_ai_spam_cleared.sql` run on the live database by the owner, checked):
  - Not spam sticks: live, a chat the owner moved from Spam to Active went straight back, because the assistant answered
    its waiting messages (the same abusive words) and its bad-word check marked it spam again. Now "Not spam" (and Let AI
    reply on a spam chat) sets ai_conversations.spam_cleared_at; the assistant then never marks that chat spam by itself
    (no bad-word check, no mark_spam tool, `spamCleared` in tools.ts) and a trigger (ai_conversations_keep_cleared) refuses
    the move as well. Only the team's Mark as spam puts it back (and clears the mark).
  - Gemini's "Request contains an invalid argument." on every AI comment reply (Comment replies → Check with practice
    comments), also behind failed photo matches and voice notes: those calls turn thinking off (thinkingBudget 0); the
    live model refuses that with only "invalid argument", so the old retry (which looked for the word "thinking") never
    ran. `gemini.ts` now asks once more without the thinking setting (remembered per model while the Worker runs), then
    without the JSON answer format. Not yet seen working on the live model (no Gemini key in the build session).
  - Error #1508 ("Meta webhook: 1 event(s), 0 stored", 16,226 times): read receipts, statuses, referrals, edits and Meta's
    repeats store no message and were logged as lost. Now only events for an account or channel no store has are written
    (`_shared/inbox/webhook-log.ts`).
  - AI Sales Agent → Chat Reply is called Fullfilio AI, with the Fullfilio logo (same page, /admin/ai/chat-reply).
  - Dashboard: Needs your attention fills the column beside Orders now (no gap); the stage most active orders wait at is
    drawn in the logo's blue (green means only Delivered; the owner, 12 Dec 2026, replacing "keep that green").
- 12 Dec 2026, second publish (live ad6035b; SQL 23 `20261231000600_realtime_trim.sql` run on the live database by the
  owner, checked: checkout_leads is out of the supabase_realtime publication):
  - Faster AI replies (the owner: an order chat took long, aim 3 to 5 s; live runs were 9.5 to 16 s): the run's setup
    reads (credit gate, model key, unsent products, the channel's token) go side by side, keys and tokens are kept a
    minute (`runner.ts` remember, clearAnswerCaches), where to send is looked up while the model answers, and a plain yes
    to a waiting summary places the order without asking the model (`confirmYes` before the loop). Each run's trace in
    Activity gives its times (ready, AI, answer made, sent). The 3 to 5 s target is not proven: no live timing read yet;
    `ai_place_order` itself takes about 4 s in the database.
  - Error #16103 (statement timeouts): the whole database was saturated, not one query. Every open admin tab refetched
    on each live order or money change, up to twice a second; now at most every 15 s after the first (600 ms), and a
    hidden tab waits until it is shown (`refresher` in `src/lib/batch.ts`, use-realtime, admin-layout). SQL 23 takes
    checkout_leads out of the live feed. A larger Supabase compute is still advised.
  - Comment replies: comments that advertise somewhere else (wa.me, t.me, WhatsApp group links, a link with selling words)
    are removed like bad words ("Spam: …"), and the AI check flags spam too ("Spam (AI): …"). The store's price choice
    holds whatever the AI writes (a phone number or a price the store keeps private is dropped from the public reply;
    "check your inbox" added when the price went privately). A price no longer reads as a phone number. A model key that
    could not be read (database slow) is an error, not "No AI model key". `scripts/ai-harness/comments.ts`: 15 comments
    under 4 price choices (60 of 60 with a careless stand-in writer).
  - Web Orders and Approved Orders: the tab row wraps on a computer, so Cancelled and All (past Advance due) show; on a
    phone it still swipes.
- Error #17765 (live d88f4bd, 12 Dec 2026; no SQL): Meta put Sonar's Page on hold again (HTTP 400, code 10, subcode
  1893063; 9 Dec four times, 11 Dec once). That is Meta's, shown in Channels → Needs attention with the chat in
  Unreplied; the fault was the log: every refusal was an error, so the Error Tracker reopened with each message. Meta
  refusals about the store's Page, connection or customer (RESTRICTED, TOKEN, PERMISSION, WINDOW, UNREACHABLE) are now
  warnings; a model failure, an unknown refusal or an unconfirmed send stays an error (`runner.ts`, test in
  `runner.test.ts`). The owner checks Page Quality in Meta Business Suite; both holds followed bursts of product photos
  (not proven to be the cause).
- Error #17765, the permanent fix (live d15bdc2, 12 Dec 2026; SQL 24 `20261231000700_ai_product_send.sql` run on the live
  database by the owner, checked). The warning above still joined the same Error Tracker entry and reopened it (20:09, after
  it was live). Counts on Sonar: 30 AI messages (16 photos) to one chat in 15 minutes on 9 Dec before the 11:58 hold, 46 (20
  photos) on 11 Dec before the 19:49 hold, a handful at any other time. Every store now:
  - Showing products → "How they are sent on Messenger and Instagram" (ai_settings.products.send, part of the training
    versions): Carousel + safety limit (CAROUSEL_LIMIT, none saved means this), Carousel, or One by one (photo then words
    for the first 5, the rest in one text). Carousel: up to 10 products in one generic-template message (`sendCarousel` in
    `meta.ts`; photo by its link, Shopify as the JPEG copy; refused for its content → one text message); one product alone
    still goes as its photo then its words. Limit: at most 15 assistant (or automation) messages to one customer in 15
    minutes; more products go as one text list. The old way (every product as photo then words, up to 20) is gone, at the
    owner's word. WhatsApp: one by one, at most 5. Website chat: unchanged.
  - While Meta holds the Page (channel FAILED, the hold's words, noted less than 30 minutes ago), no AI answer is made or
    sent there; the chat waits in Unreplied with why, and the next message after 30 minutes tries once (`heldSince`).
  - A refusal about the store's own Page, connection or customer is not written to the error log at all
    (`storeSideRefusal`); a model failure, an unknown refusal or an unconfirmed send is.
  - Automatic messages (AI, automations, broadcasts) are never sent outside Meta's 24 hours (checked); only a person's own
    reply uses the HUMAN_AGENT tag. Offered, not built: a per-Page limit across all customers (about 60 AI messages a
    minute). No developer setting lifts a Page hold; sending around one is policy evasion and would risk the shared Meta app.
  - Not checked live: carousels with real photos on Messenger; the browser run (`ai-assistant-e2e.cjs`) still expects photos
    one by one and was not re-run.
- Sign-in and sign-out (live 1406729, 12 Dec 2026; no SQL). The owner's wish: no new users, new businesses through the
  WhatsApp request, sign-in only. Checked: Super Admin's sign-up is closed (platform_settings signup.enabled false,
  WhatsApp sign-up on), and Clerk's own sign-up mode on the live instance is Restricted with Google sign-in on, so Clerk
  refuses a Google address with no account (the owner tested it: a new Gmail got nothing, an old account signs in).
  Second lock in Fullfilio: clerk-auth refuses a sign-in with no Fullfilio login while sign-up is closed and deletes the
  Clerk account it made (`_shared/signup-gate.ts`, SIGNUP_CLOSED); the sign-in page says there is no account and offers the
  WhatsApp request ("Request an account on WhatsApp"), not reported to the Error Tracker. Staff and owners keep working:
  their logins are made before their first sign-in (admin-users, platform-admin). Not one switch yet: opening sign-up again
  needs Super Admin's switch and Clerk's sign-up mode set to Public in the Clerk dashboard. 10 logins with no business, the
  newest 1 Nov 2026 (likely removed staff), none in the 30 days before.
  Sign out: the account here closes before Clerk (`signOutInOrder`), and nothing re-opens it while leaving; before, Clerk's
  sign-out moved to the sign-in page while the account was still open and that page sent it to the dashboard for a moment.
- Sign-out flash, the real fix, and the phone sign-in (live 0bd5eca, 12 Dec 2026; no SQL). After Sign out the dashboard still
  showed for about 2 s: a global Supabase sign-out that fails keeps the session in the browser, so Clerk's reload to the
  sign-in page found an open account. Now the session here always closes (`endSupabaseSession` falls back to local), and
  from the press of Sign out the admin, Super Admin and sign-in pages show "Signing out…" (`signingOut` in auth-context).
  The sign-in on phones follows the owner's reference picture (the computer is exactly as before, at the owner's word):
  the Fullfilio icon centred, "Welcome to Fullfilio" and one line, Google as a small white button, "or", the e-mail
  field without a label, a flat blue Continue (no glow), controls 36 px with 8 px corners (field text 16 px, or the
  iPhone zooms), the e-mail first and the password on Clerk's next step, "New to Fullfilio? Open your business"
  (/start), the links across the foot; the phone's bars take the page's colour instead of the logo's blue (theme-color
  while an auth page is open). No dark header block on phones on the sign-up and password pages either.
- Sign-out flash, the cause found (live a616959, 12 Dec 2026; no SQL). The owner still saw the dashboard (loading) for 1-2 s
  after Sign out. Signing out closes the account here before Clerk's; in between, another Fullfilio tab or the installed
  app, still signed in to Clerk, saw the account close and opened it again by itself, and the sign-in page that Clerk then
  loaded found it open. Now a "just signed out" mark is shared by every tab for 60 s with the Clerk session being signed out
  (`sign-out-mark.ts`): no tab opens the account again for that session (a new sign-in is never held back and clears it), a
  page that loads closes any account it finds open first, and pages wait (linkReady) instead of going to the dashboard;
  the account closes at once, not after 2 s. Tabs opened before this still run the old code until reloaded.
- Sign-out from the account menu (live f0a564b, 12 Dec 2026; no SQL). The owner's screen recording: Sign out in the menu under
  the profile picture still showed the dashboard for seconds. That menu is Clerk's UserButton, and its own Sign out signed
  out of Clerk alone, so the account here stayed open and none of the steps above ran. Clerk's item is hidden (appearance
  `userButtonPopoverActionButton__signOut` and index.css) and the menu has our Sign out (ClerkAccountMenu in admin-layout).
  When Clerk signs out by itself (its own cookie `__client_uat` says this browser is signed out: another tab, Clerk's own
  screens), the account here closes at once instead of after 2 s, and pages wait instead of showing the dashboard.
- One "Signing out…" screen (live 476ff8e, 12 Dec 2026; no SQL). The owner's recording: after Sign out came "Signing out…",
  then "Loading your workspace…", then the sign-in page's spinner. Now the screen is kept in the tab (sessionStorage
  `fullfilio-signing-out`, 20 s at most; `markLeaving` / `isLeaving` in `sign-out-mark.ts`) so it outlives Clerk's reload, the
  page that signed out keeps it until that reload (4 s at most), and the sign-in page ends it only when its form can show
  (`finishSigningOut`); the next sign-in clears the mark. Turning off the device's new-order notifications is waited on for
  1.5 s at most. A sign-out that fails ends the screen.

- Sign-in and sign-out, one screen each (live 61d627a, 12 Dec 2026; no SQL). "Signing out…" showed when signing in: the tab's
  sign-out mark (20 s) was read on the dashboard after a quick sign-in and never cleared. Now it is read only on the sign-in pages,
  ends when it lapses, and any sign-in ends it. Signing in is one "Signing in…" screen from Clerk's sign-in (or Google's return,
  #/sso-callback) to the dashboard, across Clerk's reload (sessionStorage `fullfilio-signing-in`, `signing-in.tsx`); the "Opening
  your account…" spinner is gone (its errors stay). index.html has a first screen for the admin and sign-in pages (the same
  loader in the admin theme's colours; the sign-in page only its background; nothing on /super-admin for a visitor), its sha256
  in the CSP report-only header (`public/_headers`, `vercel.json`, test `boot-screen.test.ts`), and the app waits for the
  page's code before replacing it, so no blank page. The phone's bars take the loader's colour (`lib/bar-color.ts`).
- The AI, from the owner's live Soñar chats (live 61d627a, 12 Dec 2026; no SQL): an answer that did nothing yet is not sent when
  the customer wrote again meanwhile (two identical answers to "Yee / Yes / Same / E thakbe" and "cenl koren / Cancel"; orders
  placed, changed or cancelled and hand-overs always go); a cancelled order no longer blocks ordering the same again (that loop
  asked for the details three times and ended in Unreplied); "same details" uses the name, mobile and address from the earlier
  order in the chat (memory.customer, kept across sessions; the summary shows them before the yes); Banglish like "Amk kichu
  bracelet dekhan" is Banglish (more words; a sentence in English letters is never answered in Bangla script); the Meta safety
  limit (15 messages in 15 minutes) holds for Carousel and One by one too (the picker: Carousel or One by one).
- Phone bars and the account menu (live 2547574, 12 Dec 2026; no SQL). The phone's status and navigation bars take the
  admin's top bar colour for its theme (white in light, #11100f in dark) instead of the logo's blue; the loading screen its own
  colour from the saved theme (a dark phone had white bars: it read the light colour before the dark class was on). Stores
  and the website keep the blue (`lib/bar-color.ts`, setBarBase in use-admin-theme). The account menu under the profile
  picture follows the owner's reference (`layouts/account-menu.tsx`, Clerk and the built-in sign-in alike): a card with the
  name, e-mail and picture; My account, Subscription (the plan as a small green badge), Settings (both with settings.view),
  Password and sign-in (Clerk's profile), Install the app, View store, Low stock; Help center and Sign out under a hairline.
  On phones it is narrower and quieter (224 px, 13 px text, 15 px icons, 32 px rows). Clerk's UserButton is no longer used.
- AI Trainer's plan as "Getting started" (live c1dc85c, 12 Dec 2026; no SQL), from the owner's reference video: one row per
  step of the customer's journey with its status (a green tick when done, an orange dashed circle when started, a grey one
  when not; n/total on unfinished rows), a hover highlight and an arrow; a row opens what customers ask and the Do it here
  links as before. A progress ring in the logo's blue under the card folds it into a "Getting started: 35%" pill
  (localStorage `ai-trainer-plan-folded`). Teaching by chatting, the Full check and the other tabs are unchanged.
- AI Trainer's progress ring on the title line (live 9065a02, 12 Dec 2026; no SQL), from the owner's sketch: the ring sits alone
  beside "Getting started" (no ring under the card any more); the subtitle still reads "Your AI is n% ready · n of n done". The
  folded pill is unchanged. The Apple-style redesign of the sign-up and motion (Parts 1 to 4) was built on a branch and deleted
  at the owner's word ("no need this update"); nothing of it was published.
- A note the customer asks for (live d96fc26, 12 Dec 2026; SQL 25 `20261231000800_ai_order_note.sql` run on the live database by
  the owner, checked). Live on Sonar's Messenger, "gift box er akta nite die confirm kore din" + "Confirm" got the same summary
  again with no word about the note, and "Note ta die dien" after the order got a second "Change ta korte ji likhun" summary that
  looked like the order. Every store now, in the chat's language: the summary and the order confirmation show "Note: …" and the
  customer is told first ("Ji, apnar note ta add kore dilam: gift box"); a note with the yes to a shown summary places the order with
  it (place_order's note; also when the model prepares the same summary again); a note alone on a placed order is added at once with
  one line ("Ji, order W10556 e apnar note ta add kore diyechi ✅"), no second yes (`ai_add_order_note`: only the customer's own
  order, pending and never printed, where the shop lets the assistant change orders; into the web order's customer note, added to
  what was there, never replacing it). Tests: `engine.test.ts` (the two live chats), `supabase/tests/db/ai-order-note.test.ts`.
  The Page-on-hold message in the same chat is Meta's (code 10, subcode 1893063), as on 9 and 11 Dec.
- Meta's Page hold, waited out by the AI (live 3ad3d42, 12 Dec 2026; SQL 26 `20261231000900_ai_hold_retry.sql` run on the live
  database by the owner, checked). The owner: holds last 15 to 20 minutes, "the reply will not go to human, that will be AI
  managing". While Meta holds a Page (code 10, subcode 1893063) nothing is sent there for 20 minutes after its last refusal (was
  30); the chat stays with the assistant (not Unreplied, not handed over) and is due again then (`ai_hold_wait`: due_at, the try
  not counted, memory.held); a new refusal waits 20 more. The answer after the hold begins with a short sorry for the wait (never
  why). `ai_claim` answers such a chat though its message is older than 30 minutes. Only inside Meta's 24 hours: a hold that
  outlasts them sends the chat to Unreplied. Other refusals (signed out, permission) still go to the team. Not seen on a live hold yet.
- Four redesigns (live 7ee8927, 12 Dec 2026; no SQL), from the owner's reference pictures:
  - The update screen (a new version replaced the page's code): the loading screen itself, the app icon, a thin bar filling in
    the logo's blue and "Updating Fullfilio…", no buttons (the owner: "remove the button"); it reloads by itself after 2.5 s.
    Only when it already reloaded itself in the last minute (never a loop) is the line a quiet "Updated. Tap to reload".
    Page not found and a crash keep their screen in the same quiet look (`src/routes/route-error.tsx`).
  - Settings → General Settings as one panel: on a computer the sections with icons on the left and the open one on the
    right, every setting a row (name left, control right, a hairline under it; SettingRow, SettingsPanel in
    `setting-form.tsx`, `.settings-panel` in index.css); on a phone the list, then the section with a way back. ?tab= still
    opens a section; ?tab=labels opens the Label builder.
  - Users & roles → Staff like a share dialog: an invite row (e-mail and a role, Invite asks the name and an optional
    password), "People with access" (role changed in the row, ⋯ Remove access / Restore access / Delete), and the staff
    sign-in link with Copy link at the foot. Filters, grid view and Roles & permissions kept.
  - Sign-in on a computer: the dark panel inset on the left (headline at the top, what Fullfilio does at the foot), the form
    on the right. Phones unchanged.
- The safety limit after a hold only (live 0e5a2f7, 12 Dec 2026; SQL 27 `20261231001000_ai_limit_after_hold.sql` run on the live
  database by the owner, checked: one Page marked as held). The owner: "after hold only, many pages don't have limit". The 15 AI
  messages to one customer in 15 minutes limit applies only to a Page Meta held in the last 20 days (`limitedPage`,
  LIMIT_AFTER_HOLD_MS in `runner.ts`; inbox_channels.last_hold_at, set by the trigger inbox_channels_note_hold when the hold is
  noted beside the channel, filled from the last 20 days of refusals). Every other Page sends as the store chose, with no limit; a
  new hold starts the 20 days again. The 20-minute wait after a hold is per Page too. 30 days was suggested; the owner kept 20.
- Plain words for a failed message, and All first (live 46bc383, 12 Dec 2026; SQL 28 `20261231001100_ai_inbox_all_tab.sql` run on
  the live database by the owner, checked). The red line under a message that did not go is in words anyone understands
  (`friendlySendError` in `src/features/inbox/send-error.ts`): a Page hold reads "Not sent. Facebook has paused messages from this
  Page for a short while (usually 15 to 20 minutes). The AI will try again by itself. If it keeps happening, check Page Quality in
  Meta Business Suite." (Instagram or WhatsApp named on their chats; a person's own reply: "Send it again in a few minutes."), and
  expired connections, the 24 hours, a blocked customer, unconfirmed delivery, slow down, private replies and permissions likewise;
  Meta's own words and numbers stay behind Details. The AI Unified Inbox has All as its first tab and opens on it: every chat with
  the assistant, newest first, each with its place now (ai_inbox_list queue ALL); links to one tab still open that tab.
- AI Agent Builder and Auto-Train (live 6a049ef, 12 Dec 2026; SQL 29 `20261231001200_ai_auto_train.sql` run on the live database
  by the owner, checked). The owner: set the agent up by chatting, with pre-built questions only for what is not set up, and
  auto train from our chats. AI Messaging → AI Agent Builder (`/admin/ai/builder`, managers, right under Unified Inbox; the menu
  is ten rows, 26 pages): a chat that offers only the unfinished parts of the setup (what you sell, delivery charges and time,
  cash on delivery and advance, returns, reply language and voice, common questions, greeting, hand-over, opening the parcel,
  pickup, pre-orders; `builder-topics.ts`), asks for what it needs, and turns the owner's words into change cards (Save / Not
  now / Save all) saved through the setup's own functions: the store's real delivery zones (by name; "outside Dhaka" updates the
  default), setup answers, reply language, approved answers, rules, greeting, hand-over message (`builder-apply.ts`; inbox action
  builder_chat, `_shared/ai/builder.ts`, never a number the owner did not give). "Your setup" beside it ticks each part. The chat
  is kept in that browser 7 days. Auto-Train (the row at the top of the chat): the team's own replies of the last 90 days (not the
  AI's, not auto replies) with the customer messages before each (`ai_auto_train_pairs`), read by the AI model into up to 25
  general answers (no customer's number, address, order number or tracking link; ones the shop has are skipped), saved as drafts
  (`ai_auto_train_save`) to Approve, Edit or Remove; approved ones are in the draft until Publish. Not built: By Page / By Ad,
  photo or voice input in the builder. Not run with a real AI model yet (the browser check used stand-in replies).
- Website settings on the Theme page (live 81d4784, 12 Dec 2026; no SQL). The owner, selling on Shopify: Settings → Business profile
  showed Storefront home page, Checkout fields and Policies, which only the website Fullfilio builds uses. They are now Store →
  Theme → Website settings (`src/features/settings/website-settings.tsx`: Home page, Checkout fields, Policies; each card saves at
  once as before), under the product page blocks, so they show only while customers buy on Our store (the Theme page is closed by
  WebsiteGate otherwise). Business profile keeps the business details and the invoice details.
- AI onboarding (live 3069f5c, 12 Dec 2026; no SQL), from the owner's design "Set up Fullfilio AI": until a store has finished the
  AI setup or turned the AI on, AI Messaging shows only "Fullfilio AI" in its menu and, on every one of its pages, a small turn-on
  page (the Fullfilio logo, "An AI sales agent for your chats", one line, a small "Turn on Fullfilio AI" button; the owner made the
  text and button smaller and took out the line under it). Only managers (inbox.manage) see the button; others are told a manager
  turns it on. The button opens the setup (`src/features/ai-messaging/onboarding/`): a welcome, then Channels (connected Pages ticked,
  Connect for the missing ones), What you sell, Delivery (the store's real delivery zones, districts and free delivery), Payment,
  Returns, How it talks (reply language and greeting), Learn from chats (optional; Auto-Train's suggestions, ticked ones approved)
  and Try it and go live (a summary and a test chat; Go live finishes the setup and turns the AI on for the chosen Pages), then "Fullfilio
  AI is live". Each step saves on Continue; closing keeps it and the button reads "Continue setup". A window with the steps beside it
  on a computer, full screen with dashes on a phone. Found while testing: the setup's own save refuses "Banglish or English", so the
  reply language is saved through the AI settings. Stores already set up or on see nothing new (checked live: one store set up, one
  started and never answered a customer, 11 with no AI yet).
- Own Delivery (live 49ddc48, 13 Dec 2026; the build passed; SQL `20261231001300_own_delivery.sql` applied to the live database in five
  parts, checked; courier function version 22; feature `own_delivery` switched on for every plan, BETA). The merchant's own riders under
  their own delivery brand: Settings → Couriers turns it on per store (brand name, tracking prefix, attempts, proof photo, approvals,
  fees, cash limit); the Own Delivery tab (Overview, Parcels, Approvals, Dispatch, Runs, Riders, Returns, Cash, Reports, Settings);
  the Delivery man role and the rider app at /rider (Bangla or English, scan, Delivered or another outcome, partial delivery with
  approval, cash with them, works offline and sends when back online); the customer's page /t/<code> (Bangla or English, steps, amount
  to pay, the rider's first name and phone while out). No SMS from this module. Off for a store until its owner turns it on. Details in
  `docs/OWN-DELIVERY.md`. Not tried on the live site yet with a real rider or parcel.
  Since live 93d4fbc (13 Dec 2026, build passed; no SQL): Settings → Courier Integration has a Fullfilio Delivery card (the Fullfilio
  mark, first of four cards, two per row) whose Turn on does the whole setup in one click: the courier named Fullfilio Delivery
  (always that name, at the owner's word), tracking codes starting FF, the default rider fees; then Open and Turn off. The Own
  Delivery pages' off screen has the same button, and the own courier shows the Fullfilio mark wherever couriers are listed.
  Released to every store on 13 Dec 2026 (release_stage GA; it was BETA, so no store saw it: a BETA feature shows only to stores
  enrolled one by one). Stores whose plan includes it see the card (Founder and Pro: 6 of 13 on 13 Dec); the other 7 also lack AI Messaging.
- Own Delivery, the owner's flow (13 Dec 2026; published 13 Dec 2026, live add398a, its build passed; SQL `20261231001500_od_cash_limit_zero.sql` and
  `20261231001600_od_rider_areas.sql` run on the live database by the owner, checked): a rider gets areas (Mirpur, Kazipara…; riders.areas) and/or whole zones (Inside
  Dhaka); booking gives each parcel to the rider whose area the order's area or address names (whole words), else whose zone it is in,
  with no setting (`_od_rider_for_order`). Approved Orders shows "Book N orders with Fullfilio Delivery" for orders not booked yet
  that a rider covers (`own_delivery_bookable`, opens the usual booking window on the own courier). A parcel goes to a rider only once
  its label is printed (Give to, the office's Out scan, the rider app's new "I have it · Start delivery" = `rider_receive`, and
  Shipped); Dispatch marks "Print first". Marking the order Shipped sends the parcel out with its rider (unless no rider covers the area
  or the rider is over the cash limit). Cancelling the order cancels a parcel still at the shop and makes it inactive (as other couriers
  do), so it leaves Dispatch and the order can be booked again; live on 13 Dec one cancelled parcel had stayed active, fixed by the SQL.
  A rider cash limit of ৳0 means no limit (live, a store's ৳0 limit had held back a rider holding ৳0). Dispatch shows, for the chosen
  rider, the cash with them, their unpaid earnings, what they hand over and their parcels. Own Delivery → Overview has "How Fullfilio
  Delivery works" (seven steps; closed to start with, opens with an animation when tapped: published 13 Dec 2026, live 81f2f6b, the Cloudflare build passed).
- Cancel Fullfilio Delivery (18 Dec 2026, the owner: Soñar booked an order on Fullfilio Delivery by mistake and could not book Pathao;
  published 18 Dec 2026, live 438441c, its build passed; SQL 46 `20261231003400_od_cancel_delivery.sql`, safe to run again, run after
  SQL 45, run on the live database by the owner, 18 Dec 2026): the order's ⋯ menu (Approved Orders on computer and phone, Search, the order
  page) has "Cancel Fullfilio Delivery…" while the own parcel is still at the shop (Pending, Booked, Picked up), for orders.update or
  own_delivery.dispatch. A reason is required; `order_cancel_own_delivery` cancels the shipment and makes it inactive, takes it off
  the rider and run, cancels a waiting approval, writes COURIER_CANCELLED in the order's history and order.own_delivery_cancel in the
  audit log; the order keeps its stage and can be booked with Pathao or any courier. Out for delivery or later: refused. Tested in
  `own-delivery-security.test.ts`.
- Change delivery method and bulk Cancel delivery (18 Dec 2026, the owner: "in actions there will be option to change delivery
  method" and "bulk action to cancel the Fullfilio Delivery or any types of delivery, Pathao all"; published 18 Dec 2026, live
  0a014a9, its build passed; SQL 47 `20261231003500_cancel_delivery_any.sql`, safe to run again, run after SQL 46, run on the live
  database by the owner, 18 Dec 2026):
  - The order's ⋯ menu (Approved Orders on computer and phone, Search, the order page) has "Change delivery method…" (orders.fulfill)
    while the order can still be booked (Confirmed, Processing, Packing, RTS): no courier has a tracking code yet → the usual
    booking window for that order; Fullfilio Delivery still at the shop → one question ("Keep Fullfilio Delivery" / "Choose another
    courier"), the own booking cancelled (SQL 46), then the booking window. Not offered once another courier has a tracking code
    (`deliveryChange` in `src/features/own-delivery/cancel-delivery.tsx`, tested in `cancel-delivery.test.ts`). No SQL of its own.
  - Approved Orders → select → "Cancel delivery" (orders.update or own_delivery.dispatch; `BulkCancelDeliveryDialog`): the selected
    orders with their courier, a reason, and each order's result. `order_cancel_delivery(order, reason, cancelled_with_courier)`:
    Fullfilio Delivery at the shop is cancelled in full (as SQL 46); Pathao, Steadfast, RedX, Carrybee and couriers added by hand
    (their connections have no cancel: `cancelShipment` refuses for every one) are cancelled in the courier's own merchant panel
    first, then the person ticks "I already cancelled these … in their own panel" and the booking is removed here (CANCELLED,
    inactive); without the tick a booking with a tracking code is refused (CONFIRM_REQUIRED). Picked up or later, or the order
    shipped: refused ("use Ask courier to cancel"). The order keeps its stage; COURIER_CANCELLED in its history, order.delivery_cancel
    in the audit log. Tested in `own-delivery-security.test.ts` (8).
- Preferred courier, bulk Change delivery method and the product pages (19 Dec 2026, the owner's list; published 19 Dec 2026,
  live 50ac5e0, its build passed; no SQL):
  - Settings → Delivery → Preferred courier (settings.couriers.default_courier_id, which existed unused): Book courier opens on it
    ("· preferred" in the list; `preferredCourier` in `book-courier-dialog.tsx`); "Ask each time" clears it; a courier no longer
    connected falls back to the first connected one.
  - Approved Orders → select (filter by courier first, e.g. Fullfilio Delivery) → Change delivery method (orders.update or
    own_delivery.dispatch, with shipments.manage): `BulkCancelDeliveryDialog` mode "change" cancels each booking as Cancel delivery
    does (Fullfilio Delivery in full; Pathao and the rest after the "already cancelled in their panel" tick), orders with no
    courier go straight through, then "Book N with another courier" opens the booking window for those orders on the preferred
    courier. Not clicked through in a browser: the local Cloudflare copy cannot load Approved Orders (also without this change).
    Both bulk delivery actions (this and 18 Dec's Cancel delivery) had been put in the bar only All orders shows; since live f9d520f
    (19 Dec 2026, the owner's screenshot "in this action there is no change delivery method and cancel delivery"; build passed)
    they are in Approved Orders → Actions → Courier, under Book courier (`ApprovedActionsMenu` in `approved-actions.tsx`).
  - Products list on a phone: one row per product (picture, name, price, stock in words, the on-sale switch), no table; stock
    reads "Low · 3 left" or "Out of stock" on computers too (`StockLabel` in `products.tsx`).
  - A product's page (`product-edit.tsx`): two columns on a computer (left: name, code, descriptions, Pictures, Price with the
    profit, Stock and variants; right: Status with Featured, Organise, Stock rules, Shipping, More details), its picture, variant
    count and stock in the header with View on store, and the save bar says Unsaved changes / All changes saved. Same fields.
  - The dashboard with 7px corners and one 16px gap between every box was built the same day and not published, at the owner's
    word ("don't push the dashboard"); it is on the work branch in commit a87419c.
- One open-and-close animation everywhere (13 Dec 2026, the owner: "make this kind of animation everywhere"; published 13 Dec 2026, live c79c27c, the Cloudflare build passed; no SQL):
  every part of the admin and Super Admin that folds open does it like "How Fullfilio Delivery works": the height grows on an
  ease-out curve and what is inside rises in (lists one item after another), the arrow turns, nothing moves with reduced motion
  (`Expand` in `src/components/ui/expand.tsx`, `.expand-in` / `.expand-stagger` in index.css). Used by Help Center's questions,
  SMS and payment gateway Advanced, domain checks, store theme sections, the theme editor's section groups, AI activity steps,
  AI Trainer's plan rows, AI Product Map groups, comment progress and action history, SEO suggestions, a failed message's
  Details, courier charge history and trained-image history; every <details> in the admin; and the rows that open in the audit
  log, system logs, invoices and COD wallet payouts fade in with a turning arrow. Stores' own pages are unchanged.
- English only on the screens we make for customers and riders (13 Dec 2026, the owner: "no Bangla word by us"; published 13 Dec 2026, live add398a): the
  parcel tracking page (/t/<code>) and the rider app have no Bangla/English switch, and the tracking page shows the Fullfilio logo beside
  "Fullfilio Delivery". Bangla-script labels in the admin read "Bangla". Kept, as they are not our words: the AI's replies in the customer's own
  language, the shop's chosen language for SMS, email, WhatsApp and the order-confirm and unsubscribe pages, examples of what customers write,
  and the taka sign.
- Settings audit (13 Dec 2026; report given to the owner, items 1, 2, 3, 4 and 6 approved; published 13 Dec 2026, live add398a; SQL
  `20261231001400_settings_locked.sql` run on the live database by the owner, checked): Settings no longer shows what is Fullfilio's own, and admin_update_setting keeps it
  whatever a save sends (`_settings_locked`): the 64 districts (always all of them), the delivery methods (Standard always on; the shop only
  turns Express on or off and sets its charge), currency, locale, time zone, phone country code and phone pattern (Advanced keeps only the order
  prefix), and the fraud engine's score bands, unknown-number score, reuse time and the other courier-history API. Pages not ready for a store
  say "Please contact Fullfilio support." (no more "Run the latest SQL in Supabase"). Delivery zones read on a phone ("1 day", no Sort order box).
  Not approved, unchanged: the SSLCommerz sandbox switch (5), courier automation's switch (7), the courier sandbox switch (8), the Own Delivery
  name lock (9). Every store with saved settings was on these values (checked live), so no store's value changes.
- AI Controls work at once, and products never go as a text list (13 Dec 2026; published 13 Dec 2026, live 767aa7b, its build passed; SQL
  `20261231001700_ai_controls_live.sql` run on the live database by the owner, checked: the trigger, and both stores' live version matches). Live on
  Sonar, Bangla chosen in AI Controls got Banglish replies: the server that answers customers reads the published training version,
  and AI Controls only changed the draft, so nothing chosen there reached customers without Publish. Now reply language, Take
  orders, Track orders, Change and cancel orders and Showing products are written into the live version the moment they are
  saved (a trigger on ai_settings; no new version, no Publish; the training itself, notes, answers, documents and the map, is
  still published in Version Control). Every choice was tested to change what the customer gets: Bangla or English or Banglish
  fixed holds (a reply in the other one is written again before it goes); Take orders off places nothing, also on a plain yes;
  Track orders off looks nothing up; Change and cancel off refuses both. Also live on Sonar (set to One by one): the first ring
  went with its photo and the other three as text, because the call ran out of time. On Messenger and Instagram the products
  that do not go one by one (past the first ones, out of time, or over the safety limit) now go in a carousel with their
  photos, never as names without photos; only a carousel Meta refuses falls back to text. WhatsApp and the website chat unchanged.
- One by one means one by one (13 Dec 2026, the owner's live chat on Sonar, set to One by one: the first bracelet with its photo,
  then the others in a carousel, sent by the change of the same day). One by one never sends a carousel or a list of names: every
  product goes as its own photo, then its name, price, feature and link; what does not fit in one server call goes in the next
  calls, one by one too (ai_conversations.unsent), with the question which one to order after the last (the cap of 5 and the
  text list after it are gone). On a Page Meta held in the last 20 days, the safety limit (15 messages to one customer in 15
  minutes) sends as many one by one as fit and offers the rest ("Aro 3 ta ache. Dekhte chaile bolun."); they count as not shown,
  so "aro dekhan" brings them. Carousel stays carousels, also at the limit. AI Controls → Showing products says so. No SQL.
  Published 13 Dec 2026, live 0b9c4dd, its build passed.
- AI Controls → Advanced settings tidier on a phone (13 Dec 2026, the owner: "optimize this section"; published 13 Dec 2026, live f0dac46,
  its build passed; no SQL): each channel shows its own logo before the page name (the website chat, with no logo, keeps "Website: …"),
  "If your team does not answer" has its dropdown under the text at full width on a phone (beside it on a computer), the hints are one
  short line each, the comments heading is "Comments" with the Facebook and Instagram logos, and the status dot sits on the first line.
- The owner's live chat of 14 Dec 2026 on Sonar (One by one; no SQL): "Chain dekhao" got "kono chain nei apu" while the shop sells chains as
  necklaces; "Ring dekhso" got "Aro 10 ta ache" and "Kon ring ta order korte chan?" with no ring photo; "Necklace" got one product as a card
  (looked like a carousel) and Butterfly twice. Found in the log: since 13 Dec 20:32 the photo uploads to Meta fail or hang, so each product
  fell back to a card and the call ran out of time. Now, every store: a product search that finds nothing by the customer's word shows the
  AI model what the shop sells (its product groups and some product names) and the model itself decides whether that is what the customer
  means (chain → necklace) and asks again; no list of words. The AI never writes "apu", "bhaiya", "bhai", "sir" or "madam" (the prompt
  asked for them before; its output is checked too). A photo that cannot be uploaded goes by its JPEG link (still the product's own photo,
  then its words) before any card; photo fetch 8 s, upload 12 s at most; a photo uploaded once to a Page is used again for 6 hours while the
  server runs. On a held Page, One by one sends 3 per call and the rest the limit allows in the next calls; "Aro N ta ache" and the question
  which one to order come only after the last product. Why the uploads started failing is not proven (no Worker logs here).
  Published 14 Dec 2026, live 87cde2f, its build passed.
- Product photos on Messenger and Instagram by their link (14 Dec 2026, the owner: "find the root cause why product photo upload fails";
  no SQL). What the live log shows (inbox_messages, ai_runs): uploads worked until 13 Dec 20:32; on 14 Dec every photo step (the Worker
  downloads the Shopify photo, encodes it and uploads it to Meta's message_attachments) took 25 to 30 seconds and then failed, so each
  product fell back to a card, the rest ran past the call's time, and the first "Necklace" call was cut off by Cloudflare after it had
  sent Butterfly and "Aro 7 ta ache" but before it saved anything, so the retry sent Butterfly again. The Page was not on hold and the Meta
  app's rate limit was 0%. Why that step failed is not known: every part of it threw its error away (catch → null), and the Worker's own
  logs are not reachable from here. Now: Messenger and Instagram get each photo by its JPEG link (Meta fetches it; one request, nothing
  downloaded, encoded or uploaded by the Worker), then by the id Meta keeps it under (is_reusable, 6 hours); only when Meta refuses a link is
  the photo uploaded (bytes sent as they are, no base64; fetch 8 s, upload 12 s), and that Page uploads directly for an hour; then a card,
  then words. Every fallback is recorded with its cause (the photo server's HTTP status or type, Meta's code and words, the seconds it
  took) in the answer's Activity and as a WARN in the error log (source ai-photos), so the next failure names itself. WhatsApp unchanged.
  Published 14 Dec 2026, live 6371b87, its build passed.
- What the shop sells, for every model (14 Dec 2026, evening, the owner's live chat on Sonar: "amk ring dekhao and chain" got "Amader
  kache chain nei" and the rings, while Sonar sells 8 necklaces; no SQL). The log showed the AI never searched for chain: Sonar has no AI
  Product Map, so its instructions had no picture of the catalog and the model decided by itself. Now a shop with no Product Map gives the
  AI every product's name and category (up to 200, read once per 5 minutes; `shopCatalog` in `engine.ts`), and the AI is told that
  customers use other words than the shop (a chain may be a necklace) and never to say the shop does not have something without searching
  for it; two kinds in one message get one search each. The model decides what the word means; no list of words. Published 14 Dec
  2026, live 30d16cb, its build passed.
- The safety limit no longer stops photos (14 Dec 2026, night, the owner's live chat on Sonar, One by one; no SQL). After 30d16cb the AI
  read "chain" as the necklaces by itself (the log shows query "necklace" each time; "Aunty ase?", "Angtu" as rings). What went wrong was
  the safety limit on a Page Meta held (Sonar, 12 Dec): the first 7 necklaces took the 15 messages, and from then on every "Chain ase?",
  "Aro 8 ta chain?" and "Ring er chobi dao" sent no photo, only "Aro 8 ta ache. Dekhte chaile bolun." and the question, again and again.
  Now what the limit has no room for waits (ai_conversations.unsent) and goes one by one as the 15 minutes free room
  (continueConversation checks the limit too and takes nothing without room, so no try is counted; the every-minute run comes back), then
  the question which one to order; with no room at all the customer gets one line, "Chobi gulo kichukkhon er moddhe pathacchi." The
  "Aro N ta ache" offer is gone from the limit. Asking for the very products shown in the last 15 minutes: the AI model is told once
  that they are in the chat above and decides (points to them, or sends them again when the customer wants that). Published 14 Dec
  2026 with the two entries below, live a9c9cfe, its build passed (the waiting rest was then replaced by the carousel below).
- The safety limit taken out (14 Dec 2026, night, the owner: the Page's hold is solved, "remove that module"; no SQL). Checked live: Sonar's
  Page is OK, Meta's last hold refusal was 12 Dec 08:40 and none since. The 15 messages to one customer in 15 minutes on a Page held in the
  last 20 days is gone from the code (`limitedPage`, `SEND_LIMIT`, `recentSent`, the limit in sendAll and continueConversation, and the
  "Chobi gulo kichukkhon er moddhe pathacchi" line built for it), so Carousel and One by one send every product as the store chose; the
  AI Controls hints no longer mention it. Kept: while Meta really holds a Page (code 10, subcode 1893063) nothing is sent there for 20
  minutes after its refusal and the AI tries again by itself; inbox_channels.last_hold_at and its trigger stay in the database, unread.
  Both holds (9 and 11 Dec) came after bursts of product photos to one chat; that they caused them was never proven. Replaced the same
  night by the entry below (limits again, only on a Page held in the last 3 days).
- Smart sending and limits only after a hold (14 Dec 2026, night, the owner: "Smart and carousel option in store, if on hold it will be
  shown on store settings, remove the 20 days hold, never 'aro 10 ta ache' with no photo"; then "pages with no hold send normally, if
  hold, the limits apply"; SQL 30 `20261231001800_ai_smart_send.sql`, safe to run again, run after SQL 29; run on the live database by the owner, checked;
  published 14 Dec 2026, live a9c9cfe, its build passed). AI Controls →
  Showing products → How they are sent has three choices: Smart (new: the first 3 products each as its photo then its words, the rest
  in one carousel with photos), Carousel (up to 10 in one swipeable message; none saved means this) and One by one (every product as its
  photo then its words, the ones a call has no time for in the next calls). Pages Meta never held, or held over 3 days ago, send exactly
  as chosen. A Page Meta held in the last 3 days (`limitedPage`, LIMIT_AFTER_HOLD_MS, was 20 days) gets safe sending whatever is chosen:
  at most 15 assistant messages to one customer in 15 minutes; what fits goes as chosen and every other product goes at once in one
  carousel with its photo (`sendAll` in `runner.ts`), so "Aro N ta ache" never goes without photos and nothing waits. AI Controls shows
  each held Page above the switches (`ai_channel_holds`, refreshed every minute): "Meta paused messages from <Page> on <time>" (or
  "right now", with the 20-minute wait), safe sending until when, and Page Quality. Before SQL 30 is run Smart cannot be saved and no
  notice shows; the rest works. Tested: `runner.test.ts` (Smart, normal Pages, a held Page full and part full, 3 days), SQL 30 applied
  to a local copy and rolled back. Not run with a real Meta connection.
- Safe sending off by hand (14 Dec 2026, night, the owner: "this can be forcefully offed, there will be an option"; SQL 31
  `20261231001900_ai_hold_clear.sql`, safe to run again, run after SQL 30; run on the live database by the owner, checked). Each held Page's notice in AI Controls has
  "Turn off safe sending" for managers (inbox.manage), with a second step ("Send as you chose on Soñar again?", Turn off / Cancel):
  `ai_channel_hold_clear` clears that Page's last_hold_at (the store's own Pages only, written to the audit log as
  ai.safe_sending_off), so it sends as chosen at once and the notice goes. Meta's next hold turns safe sending on again by itself (the
  trigger from SQL 27). The 20-minute wait while Meta is holding the Page right now is Meta's and stays. Published 14 Dec 2026,
  live 45d1f37, its build passed.
- Page holds: the owner hears, Carousel is offered, Super Admin sees them all (14 Dec 2026, night, the owner chose these three from
  my list; SQL 32 `20261231002000_ai_hold_alerts.sql`, safe to run again, run after SQL 31; run on the live database by the owner, checked;
  published 15 Dec 2026, live b01521b, its build passed). Every store:
  - Hold history (`inbox_channel_holds`): a trigger beside SQL 27's (`inbox_channels_hold_log`) opens a hold when Meta's hold words
    are written beside the channel, counts each further refusal, and ends it when a message goes through (SENT); a refusal over 2
    hours after the open hold's last one starts a new hold (the old one ends UNKNOWN). SQL 32 fills it once from the refusals on
    messages in the last 30 days.
  - Push alerts (`push_alerts`, `push_alert_claim`, sent by the push function with the new orders every 15 s): "Meta paused messages
    from Soñar" (usually 15 to 20 minutes, the AI tries again by itself; for One by one or Smart "Tip: Carousel sends fewer
    messages") and "Soñar is sending again" (after a pause of about N minutes; safe sending stays on 3 days), to the devices of the
    owner and managers (inbox.manage) with notifications on (My account → App and notifications); tap opens AI Controls; one tag per
    Page, so the second replaces the first. Once per hold, never per refusal; an alert older than an hour is dropped.
  - AI Controls → the hold notice: a store sending One by one or Smart is told how many messages that is and gets "Switch to
    Carousel" (managers; saves Showing products with every other choice kept; live at once like the rest of AI Controls).
  - Super Admin → Credits & Wallets → AI replies → "Pages Meta paused" (`platform_ai_holds`, credits view, only the stores the
    employee may see): each Page held in 30 days with its store, "Paused now", holds (and in 7 days), messages refused, how the store
    sends products, safe sending until when, and its last 5 holds with how long each lasted. Counts and times only.
  - Tested: `supabase/tests/db/ai-hold-alerts.test.ts` (6, Postgres and the Cloudflare copy), `push/handler.test.ts`,
    `ai-controls.test.ts`, `ai-billing.test.ts`. Not tried with a real phone notification or a real Meta hold.
- Facebook Live selling (15 Dec 2026, the owner's pick; SQL 33 run on the live database by the owner, checked; published 15 Dec 2026, live f52bef1, its build passed): Messaging → Live
  selling (`/admin/inbox/live`, inbox.view; starting, changing and ending a live need inbox.manage, orders orders.create). A manager
  starts a live for a Page before going live (the Page's next live video: the first comment on a live video connects it) or for one
  already on, with product codes ("R12" = a product; optional "Sell up to"), the message customers get ({name}, {items}; English by
  default, the shop's own words) and an optional reply under the comment. A top-level comment on that video naming codes ("R12 7",
  "r-12 size m 2ta", "N5, R12 7", Bangla digits) becomes claims (`_shared/live/claims.ts`: the size or colour matched against the
  product's own, how many from x2, 2pcs, 2 ta, 2টা, qty 2 or a bare 2 to 20 that is not a size); the codes are the shop's own, so this
  is exact reading, not the AI deciding. Each comment gets one private message (Meta allows one per comment) with what was claimed,
  a size question where none was written and what is sold out; the comment replies stand aside for a claim (bad-word removal still
  runs). "Sell up to" and the stock stop claims past them (Sold out), checked one comment at a time. The chat the message starts
  carries "Claimed in the live …", so the team sees it and the AI assistant, when on, takes exactly that order. The page counts
  claims, customers, waiting, orders made and claimed value (every 5 s while live), each code's progress, and lists the claims
  (Waiting, Needs size, Ordered, Sold out, Cancelled) with Choose size, Chat, Make order and Cancel. Make order opens New Order with
  the customer's name and all their open claims in that live as one order; creating it marks them Ordered, links the chat, and the
  order's source is Facebook Live. Tested: `claims.test.ts`, `supabase/tests/db/live-selling.test.ts` (Postgres and the Cloudflare
  copy). Not tried with a real live video or Meta.

- Five screens from the owner's pictures (15 Dec 2026; no SQL; published 15 Dec 2026, live f52bef1, its build passed): Device approvals has its two switches as two rows
  with the switch on the right of each; Team Rhythm's "Block work during breaks" is in line with the other settings (no indent; it says
  to turn on Require check-in first while that is off); Fullfilio AI's test page has "Answer with" and its line under each other (the
  line no longer covered the box); the AI answers "kokhon porjonto order neya hoy?" (orders are taken here in the chat at any time)
  instead of handing it to the team; the picking list shows each product's picture (the line's own, else the variant's or the
  product's photo), then the name and one grey line with size, SKU and orders, the quantity as ×2 and a small tick box at the end
  (made quieter at the owner's word, "more minimal"), also when printed; the chat's action row (Status, Invoice,
  Follow up, order, tags, customer, reminder, 24 hours left) has one height and corner and lines up with the message box, with the
  three named buttons as icons on a phone.
- How to connect your Meta ad account (16 Dec 2026, the owner's ask; no SQL; published 16 Dec 2026, live f122be9, its build passed): Ads hub → Meta Ads accounts and the Add
  account window have a guide that folds open (`src/features/marketing/meta-connect-guide.tsx`; open to start with while no account
  is connected): 1 make a Meta app (App ID, App Secret, optional), 2 add a system user in Business settings, 3 assign it the ad account
  (View performance) and the app, 4 generate a token (expiry Never, ads_read), 5 the ad account ID from Ads Manager without act_,
  6 paste, Test Connection, Create; then what to do for the three common errors.
- Meta Ads accounts card (18 Dec 2026, the owner's phone picture: "improve design of this page"; published 18 Dec 2026, live 3e9f292,
  its build passed; no SQL; `MetaAccounts` in `src/features/marketing/meta-ads.tsx`): a shorter description and "Add" on a phone;
  each account as a card: status dot, name, "Synced 3h ago", icon buttons (sync, edit, disconnect), the last 30 days' spend as the
  figure (beside the name on a computer), then a small table (Ad account, Rate, Paid from or "Not linked (expense only)", Token);
  "Sync spend now" after the accounts as small chips (Today, Yesterday, Last 7 days, Last 30 days, Custom with a calendar icon), one
  row that swipes on a phone, the custom dates in a soft panel; VAT on ad spend on one line (label and hint left, a small % box and
  Save right). Same functions as before.
- Web Orders row actions (16 Dec 2026, the owner's pictures; no SQL; published 16 Dec 2026, live 70b8c08, its build passed): on a phone each
  row has only two small icon buttons, Call (phone) and WhatsApp (a plain chat bubble, not the brand logo, at the owner's word), 28 px,
  no words; Status and Approve are not in the phone row (the order page has them). The phone number's menu shows WhatsApp with the same
  plain icon. On a computer the row keeps Call, Status and Approve (WebRowActions `wide` is the phone).
- Packing mode and the warehouse map (16 Dec 2026, the owner's ask; published 16 Dec 2026, live 833328c, its build passed; SQL 34
  `20261231002200_packing_warehouse.sql`, safe to run again, run after SQL 33; handed to the owner to run, the pages work once it is).
  - Packing (Approved Orders → Packing, `/admin/packing`, orders.fulfill): approved orders not packed yet (Confirmed, Processing, Packing),
    oldest approval first (`packing_queue`); Start packing takes the oldest one nobody else has (`packing_claim`: others see "Rima is
    packing" for 15 minutes). One order at a time on the phone: each product as a big picture (the line's, else the size or colour's, else
    the product's main photo), name, size or colour, SKU, ×quantity (blue when more than one), its place ("Rack 2 · Shelf 3", tap to see
    it on the map) and the customer's note; tap a card to tick it; Ready to ship when all are ticked (`packing_done`: the same checks as
    Scan parcels → RTS, logged as a packing-desk scan and PACKED in the order's history), then the next order opens. Skip goes to the next.
  - Warehouse map (Inventory → Warehouse Map, `/admin/warehouse`, inventory.view; changes inventory.adjust): racks numbered 1, 2, 3 …
    (name, place on a floor grid, length, depth, 1 to 12 shelves), drawn in 3D in code as real open shelving (metal posts, shelf boards,
    cartons, a number sign on each rack; `src/features/warehouse/warehouse-3d.tsx`, plain SVG, light on a phone; or From above). The team
    puts each product, or one size or colour, on a rack and shelf by hand (`product_locations`, shelf 1 = the bottom). Find a product:
    the view moves in to its rack, the rack turns the logo's blue, the shelf is marked and the sign reads "Rack 2 · Shelf 3"; the other
    racks fade. Free: no AI, no photos. AI rack photos and a 3D scan were built and then taken out the same day at the owner's word
    ("remove the costly one"); nothing of them was published.
  - Tested: `supabase/tests/db/packing-warehouse.test.ts` (4, Postgres), menu test (65 pages).
  - SQL 34 run on the live database by the owner (Packing seen working live, 16 Dec 2026). Packing restyled like the dashboard the same
    day at the owner's word (published 16 Dec 2026, live ca78d4e, its build passed; no SQL): one strip of figures (orders to pack, items,
    labels printed, being packed), compact rows, small buttons and text, 52 px pictures; tapping a picture opens it large without ticking
    the item; the bar under the items (progress, Next, Ready to ship) is a card that starts where the pictures start. Since live af85417
    (16 Dec 2026, build passed): each item not ticked yet has "Can't find it?" (the Rack · Shelf chip too), opening one window with the
    picture large, size or colour, SKU, how many, and its rack and shelf on the warehouse map (3D or From above); with no rack set, a
    link to Warehouse Map.
  - Racks set up by tapping (16 Dec 2026, the owner: "click feature, no typing numbers"; published 16 Dec 2026, live 5a477e6, its build
    passed; no SQL): Add / Edit a rack has − and + for shelves, length and depth, the whole floor with the other racks where a tap on a
    square puts the rack there (a dashed outline under the pointer shows where; 3D or From above), arrows to move it a square, Turn
    to swap length and depth, and a warning when it stands on another rack. On the main map a tap on empty floor opens Add a rack
    at that spot (managers with inventory.adjust, while no rack is selected). Since live ac6bcd8 (16 Dec 2026, build passed; no SQL):
    Edit rack also lists the products on each shelf, top shelf first, with "+ Add product" per shelf and × to take one off; tapping a
    shelf marks it on the rack in the picture. A new rack gets its products once it is added.
  - Sides, zoom and the Add product fix (16 Dec 2026, the owner's list; published 16 Dec 2026, live 996cd7e, its build passed; SQL 35
    `20261231002300_warehouse_sides.sql`, safe to run again, run after SQL 34; run on the live database by the owner, 16 Dec 2026). The bug: Save in Add product
    opened from Edit rack also submitted Edit rack (React passes a portal's submit to the outer form), so both closed and the rack was
    saved; FormDialog now stops the submit at its own form (every nested form dialog in the app). New: a place can be Left, Middle or
    Right on its shelf, or anywhere (product_locations.side; left and right as the rack is seen on the map), shown as "Rack 2 · Shelf 3 ·
    Left" everywhere, packing included; tapping a shelf's left, middle or right on the selected rack (main map, Edit rack) opens Add
    product for that spot; Add product has the rack in 3D to pick it, shelf + / − and Left / Middle / Right / Anywhere; the map zooms
    with the mouse wheel or a pinch, moves by dragging (one finger on a phone only once zoomed in) and has + / − / whole-floor buttons;
    each shelf in the rack panel and Edit rack opens into Left, Middle and Right with + and ×.
    Tested: `packing-warehouse.test.ts` (5, Postgres) and a browser run on sample data.
  - Published 16 Dec 2026, live 5d5d829 (its build passed), with SQL 36, 37 and 38 (each safe to run again, in order; run on the live database
    by the owner, 17 Dec 2026):
    Settings → Packing (SQL 36 `20261231002400_packing_settings.sql`, packing_settings_save): switches for Packing mode and the Warehouse
    map; off hides the menu item and the page says where to turn it on; plus Settings fixes (the inactivity row, white section lines,
    payment method rows). Several products to one shelf at once (Add product ticks many) and each shelf's Top view (SQL 37
    `20261231002500_warehouse_shelf_spots.sql`, product_locations.pos_x/pos_y, warehouse_location_place): the shelf seen from above, back at
    the top, front at the bottom, each product's picture dragged to its exact spot (its side follows); packing's Can't find it? shows the
    spot. Print order and scan to pack (SQL 38 `20261231002600_packing_print_order.sql`): Print labels (Approved Orders, Shipping labels
    page) As listed, By SKU or By product (remembered per computer, invoices too); mark_labels_printed keeps each label's place in its run
    (orders.label_batch_at/pos/size/sort) and packing_queue lists printed orders in that serial (oldest run first, "#3/40", "Label 3 of 40 ·
    By SKU"), then the rest by approval; packing's scan box (scanner or camera) opens the order of a scanned label or parcel barcode
    (packing_find) and, inside an order, a product's SKU or barcode ticks its item. Before SQL 38 printing recorded as before (fallback kept).
    Since live 39f48e9 (20 Dec 2026, the owner: "two options: print sticker by invoice, print sticker grouped by SKU"; build passed;
    SQL 58 `20261231004600_print_by_invoice.sql`, safe to run again, run after SQL 57, run on the live database by the owner, 20 Dec 2026): stickers
    print By invoice number (1000, 1001, 1002 …, a prefix or an exchange number by its number) or Grouped by SKU (orders holding the same
    products one after another, single-product orders before mixed ones, each group by invoice number); As listed and By product are
    no longer offered (an old choice saved on a computer becomes the nearer one). Approved Orders → Actions → Print has "Sticker by
    invoice" and "Sticker by SKU" (Invoice, Picking and Sheet below them); All orders' Print labels and the Shipping labels page offer
    the same two (`print-order.ts`). SQL 58 lets mark_labels_printed record INVOICE so packing names the run; before it, such a run
    is recorded as LISTED ("As listed") and packing still follows the printed order. Tested in `print-order.test.ts` and
    `packing-warehouse.test.ts`.
    Grouped by SKU, the owner's order (20 Dec 2026: "most quantity to 1 pcs and same product order will follow, even the colour, so
    packing becomes easy"; no SQL): the product with the most pieces in the run first; inside it the same colour or size together
    (product_id / variant_id, else name and SKU), the one with the most pieces first; inside that, orders of only that item from the
    most pieces down to 1 pc, then orders that also hold other items (the same mix together); ties by invoice number. A mixed order
    sits with its biggest item. Packing follows the printed serial as before.
- Parcel status at a glance and the parcel filters (17 Dec 2026, the owner's pictures; published 17 Dec 2026, live b4a3e58, its build passed;
  SQL 39 `20261231002700_parcel_filters.sql`, safe to run again, run after SQL 38; run on the live database by the owner, 17 Dec 2026).
  Approved Orders' Journey button (Upload column, phone rows) has 6px corners and shows the parcel's stage in a word with a dot (Pending,
  Pickup failed, Picked, In transit, Out for delivery, On hold, Delivered, Partial, Paid, Failed, Returning, Returned, Cancelled); tapping it
  opens the journey as before. `_parcel_stage(shipment)` gives the stage: Paid = delivered and the courier's payout for it settled
  (courier_invoice_lines.settled_at); Pickup failed = the courier said pickup failed, or the parcel was held before it was ever picked up
  (Pathao's pickup_failed maps to ON_HOLD). admin_search_orders (patched in place) gives each shipment its stage and takes two filters:
  parcel (stages) and parcel_age_min / parcel_age_max (days since the parcel was booked). Filters panel (Approved and All orders): Parcel
  (Pickup pending, Pickup failed, Picked, In transit, Out for delivery, On hold, Delivered, Partly delivered, Paid, Delivery failed, Return
  marked, Returned, Cancelled; several at once) and Parcel age (Today, 1–2, 3–5, 6–10, Over 10 days, or any range). Tested:
  `packing-warehouse.test.ts` (Postgres) and the panel in a browser on sample data.
  Since live 946675f (17 Dec 2026, build passed; SQL 40 `20261231002800_parcel_courier_status.sql`, safe to run again, run after SQL 39;
  run on the live database by the owner, 17 Dec 2026): the button shows the courier's own last status in short (Pathao: Pending, Pickup requested, Assigned
  for pickup, Picked, Pickup failed, At sorting hub, In transit, At last mile hub, Out for delivery, Delivered, Partial delivery,
  Delivery failed, On hold, Return, Paid return, Exchange; Steadfast and RedX likewise), from `_parcel_courier_status(shipment)` (the
  latest webhook or status check whose status matches the parcel's; admin_search_orders gives it as courier_status), else our own
  status. A booked parcel had read "Not booked" and a paid one "Paid"; now Pending and Delivered (Paid stays a filter only).
  Lost (live 0671f41, 17 Dec 2026, build passed; SQL 41 `20261231002900_parcel_lost.sql`, run on the live database by the owner, 17 Dec 2026):
  an order marked Lost reads Lost on the button (red, whatever the courier last said) and Filters → Parcel has Lost (`_parcel_stage`
  gives LOST for a Lost order).
  The order wins over a parcel record that fell behind (21 Dec 2026, the owner's screenshot: Atheron's 1030, Returned, read
  "Pending"): a parcel received back at the shop (Scan parcels → Returned, Receive return) makes the order Returned but keeps the
  courier's last status ("Pending" when Pathao sent nothing after booking). Now the button shows the order's outcome when the
  order is Returned, Returning, Delivered or Partly delivered and the parcel is still before delivery (`parcelShown` in
  `courier-journey.tsx`, Approved Orders computer and phone), and SQL 59 `20261231004700_parcel_stage_follows_order.sql` makes
  Filters → Parcel do the same (`_parcel_stage`; run on the live database by the owner, 21 Dec 2026; live 3db80bf, build passed). The parcel's own status is not changed (that would send the customer a status
  SMS). Lost still wins. Tests: `courier-status-short.test.ts`, `packing-warehouse.test.ts`.
- The found rack and its shelf glow (17 Dec 2026, the owner's picture of "Can't find it?": "the rack with the product glows more", then
  "in which specific shelf it will glow"; published 17 Dec 2026, live c4ca7dd, its build passed; no SQL): in the 3D map (packing's
  Can't find it?, Warehouse Map) the shelf the product is on glows brightest in the logo's blue across its two visible faces, the
  rack has a softer halo and a lit patch on the floor under it, and the other racks fade more (0.38); from above the rack glows
  (shelves are not seen there). SVG filters in `warehouse-3d.tsx` (GlowDefs, ShelfGlow), the colour from the theme.
- The Packer role (17 Dec 2026, the owner's ask; published 17 Dec 2026, live 0671f41, its build passed; SQL 42 `20261231003000_packer_role.sql`,
  safe to run again, run after SQL 41; run on the live database by the owner, 17 Dec 2026): a standard Packer role in every store and every new store (code PACKER,
  rank 22): orders.fulfill and the new warehouse.view (the warehouse map without the stock pages; warehouse_view, warehouse_rack_detail and
  warehouse_search take it as well as inventory.view; changing the map still needs inventory.adjust). Their menu: Dashboard (their day:
  check in, breaks, check out), Packing List and Warehouse Map (two items of their own with no submenu since live 77d1602, the owner's
  word; shown only to staff without orders.view), HRM
  (Attendance, Leave & Requests) and Support & Logs. No order lists, customers, prices, costs, sales, stock figures, reports or settings.
  /admin/packing is a work page for "Require check-in to work" (WORK_SECTIONS). Added in HRM → User & Role. Tested in
  `packing-warehouse.test.ts`, `tenancy.test.ts` (12 roles per store) and `nav-config.test.ts`; not tried with a real Packer login yet.
- Messages from the platform team for the owner only (17 Dec 2026, the owner's screenshot: a Packer was shown "Finish setting up your
  store"; published 17 Dec 2026, live 6584cb8, its build passed; no SQL): the megaphone in the top bar, the banner for important
  messages and /admin/announcements are the business owner's (access.role OWNER, `useIsOwner` in `platform-announcements.tsx`); staff
  see none of them, and the page tells them it is for the owner.

**Operations**
- Inventory: low-stock alerts, dead stock, ABC analysis, a forecast, purchases.
- Customers, with a district map.
- Finance: income and expenses.
- Multi-branch.

**On the phone** (since 1 Nov 2026)
- Fullfilio installs as an app (iPhone: Safari → Share → Add to Home Screen; Android: Chrome → Install app) and opens on
  the dashboard. A guide shows how once per phone; account menu → Install the app opens it again.
- New-order push notifications per device (My account → App and notifications): within about 15 seconds, one per order or
  one for a burst, never for an order the person made. Built-in web push, no outside service; its keys sit in Vault and
  were made by the server itself. On iPhone it needs the Home Screen app (iOS 16.4 or later).
- The "New order" popup in the admin (since 4 Dec 2026): never for an order the person made (their own page already says it),
  and orders that keep arriving update one popup for 20 seconds ("5 new orders") instead of one popup each.
- A "ka-ching" for each new order while the admin is open (one per burst, not for the person's own orders, one across tabs;
  on by default, per device in My account → App and notifications). Our own synthesized sound, `public/media/new-order.mp3`
  (`scripts/make-order-sound.mjs`). With the app closed the notification uses the phone's own sound (a website cannot set
  one); on Android the sound can be downloaded and picked as the app's notification sound.

**Team**
- Roles and permissions, including the Call role, which sees no costs or profit, and the Moderator
  role, which only answers messages and comments and creates orders from them.
- HR: attendance, breaks, shifts, an SOP checklist, "must check in to work", the live team.
  "Require check-in to work" (HRM → Team Rhythm) holds every kind of work since 6 Dec 2026 (_hr_gate: every permission except
  *.view / *.export and the hr, support, settings and users modules): replying to messages and comments, orders, stock, customers,
  couriers, payments, SMS, email and WhatsApp, coupons, ads and finance; those pages show "Check in to start work" with a Check in
  button (WORK_SECTIONS in `features/hr/workday.tsx`). Before, a Moderator could answer chats without checking in. Settings, the
  team, HR and help stay open; the owner and exempt staff are never held. That screen is a time card (unslop, 6 Dec 2026): the
  status (Not checked in / Checked out at … / On a break) and the date, the store's clock in mono (or the break's minutes) with
  the person's shift (or "breaks today 12m of 1h"), then Check in (or End break) and My attendance; no icon tile.
  Check in again after a check-out, as often as needed (since 6 Dec 2026; before, one check-in a day locked out anyone who
  had checked out): the day keeps its first check-in and late minutes, the time between the check-out and the new check-in is
  a break (hr_breaks, MANUAL: in the breaks, the limit and off the worked hours), the next check-out works the day out again;
  coming back after the shift's end keeps the day open (keep_open_today). While checked in, a second check-in is refused.
- The Moderator role (inbox.view, inbox.reply, orders.create) finds New Order in the menu under Web Orders (since 6 Dec 2026; the
  order lists under it still need orders.view) and in the top bar; after creating an order it goes back to the inbox.
- Every role has a Dashboard (since 6 Dec 2026; the menu item and /admin need no permission). Without dashboard.view (a Moderator,
  the Call role) it is their day (`features/hr/my-day.tsx`): the time card (check in, start or end a break, check out, check in
  again), today's figures (checked in, worked, breaks of the limit, checked out), Your work (their work pages from the menu) and
  their SOP checklists; signing in lands there instead of Web Orders or the inbox. Staff with dashboard.view other than the owner
  see their day as one line at the top of the business dashboard (DayStrip; not for the owner, the demo or a support session; not
  when HR records attendance). HRM → Attendance shows the same time card. Reloading a work page no longer shows it for a moment
  before the check-in card: the page waits for today's attendance unless the rule let that person work last time on that device
  (WorkGate, a per-person hint in localStorage).
- Device approval.
- Access follows the owner's changes without a reload (since 6 Dec 2026): a staff member's access (get_my_access) is checked
  again every 10 s while they have none yet (just signed in, waiting to be added; the page says "No access to a business yet"
  with Check again, Sign out and, quietly, Open your own business), every minute while they have it, whenever the page comes
  back into view or the network returns, and after the server refuses a request for permission reasons (`lib/access-refresh.ts`).
  A failed first check shows "We couldn't check your access" with Try again (it was "No business on this account yet"). The
  sign-in follows the team (admin-users → `_shared/login-sync.ts`): every change of access (Add staff member, a role change,
  Deactivate, Reactivate, Delete) sets or lifts the Supabase and Clerk bans to match, so someone deactivated or deleted and then
  added again can sign in at once (before, only Reactivate lifted the ban). Clerk's webhook acts on the account as Clerk has it
  now, not the event's copy, so a late "banned" event cannot switch someone off again after a Reactivate. A login that is also
  Fullfilio's own staff (platform_staff, the Super Admin) is never switched off by a business's Deactivate or Delete (since 7 Dec
  2026: a store deleting the platform owner's login from its team on 6 Dec had locked them out of the Super Admin with "This
  sign-in is switched off"; the ban was lifted by hand on 7 Dec).

**Order Management and AI Messaging, two products** (27 Dec 2026, the owner's word; SQL 69; screens published 27 Dec
2026, live 1fd56bd, its build passed; they work before SQL 69 is run, as before; prices under Pricing):
- What a business sees follows its plan's product (`my_products`, `useMyProducts` in `src/features/billing/use-products.ts`):
  - Order Management without AI Messaging: AI Messaging opens "Add AI Messaging to your plan" with the add-ons and "Add
    to my plan" (owner and settings managers; `billing_addon_buy` raises an invoice for the days left in the current
    period, paid by bKash, PayStation or SSLCommerz; once paid the add-on joins the plan and renews with it as its own
    invoice line; one AI add-on at a time, changing it is the platform team's). Settings → Billing has an AI Messaging card.
  - AI Messaging only: the admin is the AI Messaging workspace and nothing else (no main menu, no order buttons or alerts in
    the top bar; any other page sends it to AI Messaging). Its menu has a "Your store" group: Pages and chats, Shopify or
    WooCommerce, Products, Team, Plan and billing. Orders the AI takes open from AI Messaging → Orders. Server functions
    for orders stay available (the AI needs them); courier booking, stock and finance are simply not in its menu.
  - A plan change stays within the product (Billing lists only that product's plans; moving between them is the
    platform team's, except before a new business's first payment).
- Website: the home page's Pricing has a switch, Order Management | AI Messaging, with "Add AI Messaging to any plan" and
  the add-on prices under the Order Management plans; a new page fullfilio.com/ai-messaging (in the menu and footer,
  prerendered, in the sitemap and llms.txt): the sky hero with a chat drawn in code, what it does, three steps, the
  Unified Inbox lists, the AI plans, questions. Sign-up (/start) asks first: Order Management, Order Management + AI, or
  AI Messaging only; the WhatsApp request names the add-on (signup_requests.ai_addon).
- Super Admin → Plans: each plan has a product (Order Management or AI Messaging) and AI replies a month; an add-on can
  switch on AI Messaging and be put on sale.
- Tests: `two-products.test.ts` (7, Postgres), the plan-change and sweep tests updated; pictures taken on the local copy
  with sample add-on prices (৳3,500 and ৳5,000, for the pictures only).
- Search data (27 Dec 2026, after SQL 69 made the AI plans public): the home page's structured data lists Order
  Management's plans only, and fullfilio.com/ai-messaging has its own (SoftwareApplication "Fullfilio AI Messaging" with
  the AI plans, priced at /ai-messaging#pricing). The build keeps each plan's product in offers.json; a file without it
  counts as Order Management (`site-head.ts` AI_PAGE, `worker/storefront.ts`). Tests in `blog-posts.test.ts`. Published
  27 Dec 2026, live d939754, its build passed (built after SQL 69, so the prerendered pages carry the AI plans and add-ons).

**Platform (Super Admin)**
- An authenticator code for the Super Admin (26 Dec 2026, the owner: "an extra step to log in to the Super Admin: set up an
  authenticator … must be required to log in … just for the Super Admin"; the screen published 26 Dec 2026, live 4cbd7a4, its build passed;
  SQL 68 `20261231005600_super_admin_authenticator.sql`, safe to run again, run after SQL 67, run on the live database by the
  owner, 26 Dec 2026, checked from outside: platform_staff_mfa_reset answers permission denied to a visitor):
  - Everyone who opens the Super Admin (every platform employee, not only the Super Admin role) enters the 6-digit code from
    an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password) after each sign-in. Store admins are not
    affected. It is Supabase Auth's own TOTP factor: once the code is entered the sign-in's token says aal2.
  - First sign-in after SQL 68: the panel shows only "Set up your authenticator app" (a QR code, the key in groups of four
    to type in, Copy, then the code); later sign-ins show the code box (`src/features/platform/authenticator.tsx`, shown by
    `super-admin-layout.tsx` when platform_me says mfa_required). The key is shown only on that screen, never sent anywhere
    else; keeping it lets the app be added to a new phone.
  - The database decides: `_platform_session_ok()` (every Super Admin permission check, the Super Admin role check, support
    sessions) needs aal2 (`_platform_mfa_ok`; its old checks are `_platform_session_alive`), `is_platform_staff()` follows,
    `platform_me()` returns only mfa_required and mfa_enrolled until the code is entered, and a refused call says
    MFA_REQUIRED.
  - Lost phone: Security Center → Access review → Reset authenticator (`platform_staff_mfa_reset`, security manage; only a
    Super Admin resets a Super Admin; the person's factors and sign-ins end, audit log security.staff_mfa_reset). The only
    Super Admin: the delete on the SQL 68 copy page (auth.mfa_factors for their e-mail), then set it up again.
  - Found live right after SQL 68 (the owner's screenshot, 26 Dec 2026): a platform employee with no business of their own
    signing in at /admin got "No access to a business yet": the admin sends such a person to the Super Admin when
    is_platform_staff() says yes, and SQL 68 made it say no until the code is entered. The admin now asks platform_me (it
    answers for every employee, with mfa_required before the code; `isPlatformStaff` in `src/services/users.ts`), so they go
    to the Super Admin and its code step as before. No SQL; published 26 Dec 2026, live acd4bc3, its build passed.
  - One screen each way (26 Dec 2026, the owner: after Google "Loading your workspace", then "Loading your Super Admin",
    then the authenticator, then maybe "Loading your workspace" again; "Continue with Google, then the authenticator, then
    Loading your Super Admin, then it loads"; and two screens with a shift when signing out; no SQL; published 27 Dec
    2026, live c9bba53, its build passed):
    - Sign-in: Clerk loaded the whole site again after a sign-in while the sign-in page had already moved on. Clerk now
      opens /admin and /super-admin pages in place (routerPush, `clerkInAppPath` in `clerk.tsx`); sign-in pages and any
      other page still load afresh. The admin and the Super Admin share the platform_me answer (same query key), so
      platform staff sent from /admin to the Super Admin get no second loading screen; the words carry on
      (`useLoaderLabel`, `loaderHandoff` in `signing-in.tsx`); the authenticator gets ready behind that screen (no
      "Getting things ready…" card). So: "Signing in…" (or "Loading your workspace…" when already signed in) → the
      authenticator → "Loading the Super Admin…" → the panel.
    - Sign-out: the Super Admin's sign-out ends on the Super Admin's own sign-in page (Clerk's redirectUrl; it went to the
      businesses' sign-in before), and that page's "Signing in…" / "Signing out…" screens take the admin's light or dark
      colours (`ThemedLoader`; a dark panel flashed a light screen before). Sign-out still loads the sign-in page afresh,
      so nothing of the account stays in memory.
    - Checked on the local copy with a stand-in backend (frame by frame, light and dark): one loading screen each way, the
      first page's screen (index.html) and the app's identical in colour and place. Not tried with Google on the live
      site yet.
  - Tested: `super-admin-authenticator.test.ts` (5), the security database tests, `authenticator.test.ts`, the screens in a
    browser with Supabase's answers faked. Not tried with a real authenticator app on the live site; the Cloudflare
    database (staging) gives no aal2, so its Super Admin stays closed. If the screen says authenticator apps are switched
    off: Supabase → Authentication → Multi-Factor → TOTP on.
- The AI provider is never shown to stores; Super Admin orders the models and reads the chats (18 Dec 2026, the owner's screenshot:
  a store's Unified Inbox said "AI generation failed · Anthropic did not accept t…"; published 18 Dec 2026, live a3bf6d1, its build
  passed; SQL 44 `20261231003200_ai_store_privacy_chats.sql`, safe to run again, run after SQL 43, run on the live database by the owner, 18 Dec 2026):
  - Stores see "AI generation failed: the AI could not answer this time. It tries again by itself; after three tries the chat is yours."
    and, in Activity and the test chat, no model or provider name (`_shared/ai/store-safe.ts`, `_ai_store_steps`, `ai_runs_recent`
    gives model null). The real error stays on the run for Super Admin. SQL 44 rewrites the old lines stores could see once.
  - Super Admin → Other Integrations → AI models: several models per provider (Gemini Flash Lite and Flash, two Claude models …), in
    the order they answer (arrows, 1st, 2nd …; the next answers when one fails), each marked Lower, Mid or Higher cost. Add a model:
    pick the provider, pick a model from the provider's own list (lower cost first, `model-catalog.ts`), Check & add (a real request,
    then the practice chat; one that fails it is added switched off). Provider keys are set once per provider below.
  - A store's own AI models (19 Dec 2026, the owner: "this store will only use Opus 5.5 or Haiku 5.5"; published 19 Dec 2026, live
    0e34283, its build passed; SQL 55 `20261231004300_ai_store_models.sql`, safe to run again, run after SQL 54, run on the live
    database by the owner, 19 Dec 2026): Super Admin → Credits & Wallets → AI replies → Stores → "AI models" column → Change: All models (the list above, in
    its order; the default) or Only these models (tick one or more). A store on Only these is answered by its ticked models alone, in
    the platform's order, even one switched off for the other stores ("off for the other stores"); no other model ever answers it, and
    with none usable (no key, removed from the list) it gets no AI answer (the store-safe failure, chat to Unreplied). Super Admin
    only (like Owner plan), written to the audit log (ai.store_models, with a note). merchants.ai_models (1 to 20 "PROVIDER:model"
    keys, null = all), platform_ai_models, ai_store_models (the server, per store; `storeModels` in `runner.ts`, `storeRows` in
    `providers.ts`). Before SQL 55 is run every store uses all models. Tests: `ai-store-models.test.ts` (2), `providers.test.ts`.
  - Super Admin → AI Chats (`/super-admin/ai-chats`, support view, only the stores the employee may see): a store's chats with the AI,
    each AI reply labelled with the model that wrote it, team and automation replies, and the tries that failed with the real error.
    Opening a chat is written to the audit log (ai.chat_view).
- Security audit run 7 (18 Dec 2026, the Cloudflare security-audit skill, whole repository, read-only, nothing live probed): 182
  findings, 0 critical, 6 high, 48 medium, 128 low; the report and the fix plan were given to the owner as files (not in the
  repository). OSV could not be reached (npm audit used instead). Fixing them in groups at the owner's word, except group A (the AI
  chat order proof), which the owner declined.
  - Group B, Own Delivery (published 18 Dec 2026, live 499eebd, its build passed; SQL 45 `20261231003300_od_security.sql`, safe to
    run again, run after SQL 44, run on the live database by the owner, 18 Dec 2026): a rider's outcome is read one way
    (trimmed, upper case), so "delivered" in lower case no longer skips the office's approval of a lower amount; an approval request
    is the kind its outcome calls for, and Approve checks it again; a request still waiting when the parcel goes to another rider or
    a newer attempt is recorded is cancelled (trigger own_parcels_moved); "I have it · Start delivery" keeps to the rider cash limit;
    riders' cash and a parcel's cash lines need the Cash permission (Riders hides the column without it); proof photos are read only
    by staff with Own Delivery access (riders upload, never read); the rider app's offline queue keeps each entry to the sign-in that
    made it (another rider on the same phone never sees or sends it). Tests: `own-delivery-security.test.ts` (6), `offline-queue.test.ts`.
  - Groups M and H, part (published 18 Dec 2026, live e2a6541, its build passed; no SQL): Cloud Calling's gateway refuses the example
    or a short ARI password and keeps ARI on 127.0.0.1, with an nginx proxy on 8089 passing only /ws; business trunks are matched only
    by IP (identify_by = ip); the local call test passed 34 of 34. File permission checks go to the Cloudflare database once it is in
    use (`worker/files.ts`); the Worker answers only on the fullfilio.com routes (workers_dev and preview_urls off; staging keeps
    its workers.dev address).
  - Group H rest and group C (published 18 Dec 2026, live 83c186a, its build passed; SQL 48
    `20261231003600_security_sessions_staff.sql`, safe to run again, run after SQL 47, handed to the owner as a copy page; run on
    the live database by the owner, 18 Dec 2026; the code works without it): H: the Cloudflare database caps reads (1,000 rows a page, 10,000 a
    request, embeds 6 deep), takes only plain realtime filters, and refuses an upsert on a column that is not a unique key. C:
    Clerk's session.revoked / removed / ended end the Fullfilio sessions made from that Clerk session (clerk-auth records each
    exchange, clerk_session_exchanges; the Clerk webhook endpoint must have those three events ticked, the owner's step), a new
    password or reset ends every older session (Clerk's password_last_updated_at), and a password change in the app signs out
    the other sessions; support sessions and the staff session check follow sign-out (platform_staff.signed_out_at) and
    removal; billing checks device approval; a switched-off, removed or demoted (no settings.manage) person's API keys are
    revoked and stop working, their Cloud Calling extension and phone notifications stop (trigger profiles_access_lost);
    notifications follow device approval (push_subscriptions.device_id); pending Super Admin approvals of someone who lost
    access are cancelled; own HR and support rows need staff access; _device_ok answers only for the caller. Add staff member
    refuses an e-mail that already has its own sign-in outside the business, and a password is set only on a login made just
    then (Super Admin too); a Clerk account is linked only by a verified e-mail. Idle sign-out counts the time a tab was
    closed. Supabase "Secure password change" is the owner's dashboard step (config.toml has it locally). Not done: #90 (a
    device key held in the browser; needs a server signature check) and the idle limit on the server (Cloudflare database
    only).
  - Group D, Super Admin permissions (published 18 Dec 2026, live 99fe493, its build passed; SQL 49
    `20261231003700_security_platform_scope.sql`, safe to run again, run after SQL 48, handed to the owner as a copy page; run
    on the live database by the owner, 18 Dec 2026, updated version): platform-wide settings and secrets (Meta app, AI, e-mail, SMS, courier history, payment
    gateways, Cloud Calling's gateway, TURN secret and settings, billing rules) need a Super Admin or an employee covering
    every store (platform-admin requireGlobal, _platform_require_all_stores); platform_setting_save takes only billing,
    access_rules, credits, security, retention, ai_assistant and email_service (the rest have their own pages); store access
    is changed only by a Super Admin and never for oneself, a Super Admin's record and a new Super Admin's approval only by a
    Super Admin; negative prices refused (and not-valid checks on subscriptions and plans), billing_run skips a subscription
    that fails and goes on; one person's manual credit grants to a store and type add up over 24 hours for the approval
    threshold; a new Custom AI address needs its key again; staff limited to some stores see only those stores in the status
    preview, automations (test, run log; notifying stores needs announcement rights and every store), incidents,
    announcements, the security log and order fees; store health hides billing signals without subscriptions view.
    The owner said on 18 Dec 2026: push each group when done, no need to ask. SQL 49 was updated with group E (live
    1ede440): notices for everyone stay visible to scoped staff (_platform_announcement_visible), and it runs whether or not
    the first SQL 49 was run.
  - Group E, store staff permissions (published 18 Dec 2026, live 1ede440, its build passed; SQL 50
    `20261231003800_security_staff_permissions.sql`, safe to run again, run after SQL 49, run on the live database by the owner, 18 Dec 2026):
    a discount or typed delivery charge on a new order needs orders.price_override (a duplicate keeps its original's prices);
    leaving Advance needed or Fraud review for anything but cancel needs fraud.review; the Packer has the new orders.pack
    (Packing list, tick, Ready to ship) instead of orders.fulfill, so no scanner, no Shipped or Returned, no order lists
    (packing pages accept either; the Packing List menu item and route too); opening stock needs inventory.adjust; a
    purchase order is saved only as a draft or ordered and never totals below what was paid; each report needs its own
    permission (reports.view no longer stands in); the dashboard's recent orders need orders.view; finance account notes
    need finance.view; parcel call logs need shipments.manage; API key scopes stay within the maker's permissions, keys stop
    while the store is blocked or read-only and their approvals keep the order fee's "refuse when empty"; an HR manager
    does not change their own attendance or HR record (settings.manage can); branch stock, transfers and assignments need
    inventory.view; ad spend, impressions, clicks and campaign names in AI Messaging need marketing.view; live claims link
    only to the order just made from them (or with orders.update), audited; a signed-in customer no longer reads staff
    fields on their own customer row (customers_self_read dropped); finance entries name only this store's orders,
    customers and suppliers; the packing label-run columns are readable like the other order columns.
  - Group F, limits on public forms, chat and tracking (published 18 Dec 2026, live 82945f1, its build passed; SQL 51
    `20261231003900_security_public_limits.sql`, safe to run again, run after SQL 50, run on the live database by the owner, 18 Dec 2026; the store's cap of 1,000 new checkout
    leads an hour, missing on the live database, came with it): one
    counter table (rate_limits, _rate_hit, counted atomically) gives limits per visitor address (IPv6 by its /64,
    _request_net), per phone and per store. Website chat: 40 messages per address in 10 minutes, 3 new chats per address
    an hour, 60 new chats per store in 10 minutes. Order tracking: 30 tries per address in 10 minutes, 30 per phone an
    hour ("too many tries"). The store's contact form: 5 per address an hour, 3 per reply address, 60 per store in 10
    minutes. Visits: 300 per visit, 600 per address an hour, only the store's own products. New carts: 20 per address,
    2,000 per store an hour. New checkout leads: 20 per address, 5 per phone an hour (the checkout passes the address).
    The platform contact form: 5 per network an hour before the overall cap (now 300 in 10 minutes). Sign-up requests:
    a phone counts per network, so nobody blocks another person's number. The test chat: 300 answers a store a day.
    Ticket replies 30 an hour per person; one data erasure request a day; the error log 30 a minute and 500 a day per
    person; Cloud Calling telemetry 30 a minute and 3,000 a day per agent. Plan limits, credit purchases, test e-mails
    (and Fullfilio's daily e-mail limit), knowledge files, automations, trained photos and approved answers are counted
    under a lock. The orders dashboard takes at most 370 days, reports three years. Up to 300 saved training versions,
    and saving with no change adds no copy. A live commenter holds at most 10 of a code and 30 open claims; a chat or
    phone at most 3 upcoming bookings; one payment-failed message per order a day. The old storefront event function is
    closed to visitors (nothing in the app used it). Liquid conditions count against the template's work budget.
    Already in place, not changed: cart reminders go once per recipient a day; the best-selling sort reads 90 days on an
    index. Tests: `security-public-limits.test.ts` (5).
  - Group G, requests the server makes to other sites (published 18 Dec 2026, live f1018bc, its build passed; no SQL):
    a redirect never carries keys, cookies or a body to another site and never drops from https to http
    (`safeFetch` in `_shared/net.ts`); answers from other servers are read only up to a limit (`readCapped`: photos
    8 MB, Meta files 25 MB, AI media, WooCommerce 20 MB); the AI's and the inbox's photo fetches go to public addresses
    only, each redirect checked; documentation, multicast and NAT64 addresses count as private; a WooCommerce store on
    https is never followed to http. Pathao sign-in caches are keyed on every sign-in field, so two stores never share
    a session. A store never falls back to the platform's courier keys (local copy only, COURIER_ENV_FALLBACK=on) or
    mixes its payment keys with the platform's (the platform's PayStation and bKash keys go only to their own
    address, and only when the store saved none). A courier history login retries once. Clerk's keys are asked for at
    most once a minute for an unknown key; a cached service key lasts a minute; the visitor's address comes from
    Cloudflare's header or X-Forwarded-For only (X-Real-IP and a forged Vercel header are ignored). A mail server name
    made of numbers is refused. The store webhook and the Cloudflare database gateway refuse large bodies while
    reading them. Not changed: the domain check still trusts its DNS-over-HTTPS answer (a Worker cannot pin the address
    it connects to); the WooCommerce plugin's own check (#55) waits for the plugin release (group L).
  - Group K, AI comment replies and prompts (published 18 Dec 2026, live 4a25733, its build passed; no SQL): the AI staff
    tools that run the platform's model (test chat, AI Agent Builder, trainer, Full check, Auto-Train, reading a PDF)
    follow the store's AI Messaging feature like live replies (403 FEATURE_OFF; a failed check counts as off, in the
    server and the admin's `aiAccess`). Auto-Train gives the model the chats as JSON, so a customer's words cannot pose
    as the shop's reply, and drops an answer with a phone or payment number. An AI reply under a comment with a link,
    an advert (wa.me, t.me, WhatsApp groups) or a bad word is not posted (the usual line goes instead). The comment
    thread goes to the model as data from several people, and abuse and spam are judged on the comment alone. A
    provider's error text never carries the key sent (any format) or a long token.
  - Group J, links, on-screen messages and data left in the browser (published 18 Dec 2026, live 58cce2c, its build
    passed; SQL 52 `20261231004000_security_links_merges.sql`, safe to run again, run after SQL 51, run on the live
    database by the owner, 18 Dec 2026): a sign-in link's error shows only the app's own words (never the
    address's error_description); an ad connection's result shows only when this browser started it, in the app's
    words; the return from Shopify, WooCommerce, Google and TikTok sign-ins goes only to an /admin page on Fullfilio's
    own address (`safeReturnTo` in `_shared/storefront.ts`); recent order searches and the AI test chats are cleared
    at sign-out (`src/lib/device-data.ts`); a CSV cell with ";" or a tab is quoted. SQL 52: a customer's e-mail confirm
    or cancel link follows a merged order only when it is the same customer's phone; a domain another store added and
    never proved is released after 24 hours (was 7 days). Tests: `security-links-merges.test.ts` (2).
  - Group I, couriers, webhooks and ad accounts (published 18 Dec 2026, live 7b2f516, its build passed; SQL 53
    `20261231004100_security_couriers_ads.sql`, safe to run again, run after SQL 52, run on the live database by the owner, 18 Dec 2026): a courier's own webhook address takes only that courier's own secret (never the
    platform's), and the shared address (platform secret) refuses a store that set its own secret for that courier
    kind. SQL 53: a courier event key is kept per courier (one store can no longer use up another's keys and block its
    parcel updates); an ad account is unique per store (two stores can connect the same Google or TikTok account; a
    disconnected one no longer blocks others). Tests: `security-couriers-ads.test.ts` (2).
  - Group N, orders and stock (published 18 Dec 2026, live 0a8a99b, its build passed; SQL 54
    `20261231004200_security_orders_stock.sql`, safe to run again, run after SQL 53, run on the live database by the owner, 18 Dec 2026): an order from the website fills the customer's address, area, city and district only
    when none is saved (an order made in the admin still updates them), so ordering with someone's number cannot change
    their address; receiving a partly delivered parcel never puts back more of an item than went out and has not come
    back yet, however many times it is received (receiving in parts still works); an exchange's returned items take no
    zero or negative quantity and count each item once. Tests: `security-orders-stock.test.ts` (2).
  - Group L, the WooCommerce plugin (published 18 Dec 2026, live c3fdc52, its build passed; no SQL): Fullfilio Connect
    1.7.0 (public/downloads/fullfilio-connect.zip and .json; stores see "a new version is available" in WordPress and
    update there; nothing changes in a store until it does). The visitor's address (`includes/class-ffc-net.php`,
    FFC_Net) believes X-Forwarded-For, X-Real-IP or CF-Connecting-IP only when the request came through Cloudflare (its
    published ranges), a proxy on the server or private network, or one the site lists with the ffc_trusted_proxies
    filter; counters are one SQL statement each, IPv6 counted by /64. The order shield asks Fullfilio again when the
    order is placed (a number, address or visitor blocked meanwhile is refused); its remembered answer includes the
    delivery charge, and the order keeps the answer from its own placement. Cloudflare Turnstile on the block checkout
    too (the widget above Place order, its token as Store API extension data "ffc-protect"); block orders count towards
    the hourly limit per address. Limits: unfinished checkouts 60 sends per address and 2,000 per site an hour; advance
    lookups 30 per address and 250 per site an hour (Fullfilio's own cap is 300); the ad tracking route 60 per address
    in 5 minutes and 600 a minute per site. Fullfilio is called only at a public https address (wp_safe_remote_post);
    only a site administrator pastes a connection code. fbclid is checked before it goes into _fbc; the attribution
    cookie stays under 3,000 bytes. Server (channels function): new WooCommerce keys give the webhooks a new secret,
    and the plugin a new one during pairing, kept only once the plugin took it; the shield's lookup cap counts an
    address by bucket, anything that is not an address in one shared bucket. Tests: `test/net-sim.php` (25),
    `test/advance-sim.php` (47), `woo-plugin.test.ts`; not tried on a real WordPress store (Docker was not running).
    Groups H to N are done. Waiting on the owner: O (the old root app).
  - The steps run 7 skipped (19 Dec 2026, the owner: "give that section audit", then "Fix everything"; Cloudflare's
    security-audit skill added to the repository, `.claude/skills/security-audit`, commit b821487): the entry-point
    pass (16 inventory agents, 36 groups), the dependency check (OSV not reachable here: npm's own advisories, 48, 16
    on live code, one reachable) and a second round on run 7's 39 open questions. 10 new confirmed findings, the
    report given to the owner as a file. Fixed (groups P, Q, R, S; SQL 56 `20261231004400_security_audit_gaps.sql`,
    safe to run again, run after SQL 55, run on the live database by the owner, 19 Dec 2026; the first run stopped at the Cloud Calling part,
    whose live function is worded differently, so that part now anchors on a shorter line and only gives a notice if it
    cannot apply; published 19 Dec 2026, live b62cfdc, its build passed):
    - P: the settings with pages of their own (SMS and courier-check billing, sign-up, the new-business offer,
      support, cost assumptions) only by staff covering every store (`_platform_require_all_stores` in the five save
      functions); staff without cost access no longer read item costs in an order's merge history (order_merge_info
      strips unit_cost, the order_merges table is no longer readable directly); Cloud Calling rings only the business
      whose line delivered the call, or one on the same line host (pbx_gw_inbound_start). Fullfilio Connect 1.7.1:
      the store's Fullfilio API keys are accepted only on /fullfilio/v1/ routes (the path after the REST prefix or
      rest_route, never text in a query string; `test/route-sim.php`).
    - Q: zod 4.6.6 (4.6.5 read every item of a list before its length check, so one large inbox request could run
      the shared server out of memory), in the app and the server functions' lock.
    - R: the visitor address on Supabase is believed only when the Worker vouches for it with FORWARD_SECRET (set the
      same value as a Worker secret and a Supabase function secret; until then it works as before), else the address
      Supabase's gateway added last (`clientIp`); a session in the address is taken only from our e-mailed links
      (confirm, reset, invite) on their own pages and never replaces a browser's own sign-in (`src/lib/auth-url.ts`);
      the address a sign-in page sends people to afterwards is a page of this site only (`src/lib/safe-next.ts`,
      admin and store sign-in).
    - S: the Cloudflare database refuses !inner embeds nested more than 2 deep or more than 4 in one request; the
      Cloud Calling gateway caps softphone connections per address (50 at once, 60 new a minute) and caches
      softphone look-ups for up to a minute (credentials 30 s). Checked with nginx -t; Asterisk not run here.
    Not fixed, the owner's: the old root app (Next.js 15.5.27 with a critical image-optimisation advisory, its login
    redirect and its alert address), whether it is deployed; deleting copies of Worker-run functions (checkout,
    site-api, clerk-auth) from Supabase if any were deployed there.
- Store health (17 Dec 2026, the owner's pick from my feature list; published 17 Dec 2026, live 1952473; SQL 43 `20261231003100_store_health.sql`, safe to run
  again, run after SQL 42; run on the live database by the owner, 17 Dec 2026): Super Admin → Store Health (`/super-admin/store-health`, merchants view; logging a call needs merchants edit). Every
  real store (not demo, not deleted, Active or Onboarding) with why it may leave or upgrade, counted from its own rows (`platform_store_health`):
  At risk = no order in 14 days though it had orders, nobody signed in for 14 days (from the admin's heartbeat, user_presence), plan payment
  past due, or cancelling; Watch = orders down by half against the 30 days before (20 or more before), stopped booking couriers with 10+
  orders since, a Shopify/WooCommerce connection in error, setup not finished after 7 days (no order or no courier), trial ending in 3 days;
  Upgrade chance = 80% of the plan's orders this month or on pace past it, 90% of its products, staff at the limit; Growing = orders up half.
  No score, no estimate. Tabs Needs a call, Upgrade chances, All stores; Call, WhatsApp, Log call (outcome, note, look again in 0/3/7/14/30
  days: the store leaves the two working tabs until then). The call is kept on the merchant (health_contacted_at/by, outcome, snooze_until),
  as a merchant note ("Store health call: Reached. …") and in the audit log. Tested: `store-health.test.ts` (Postgres and the Cloudflare
  copy), `store-health.test.ts` unit, a browser run with sample stores. The local Cloudflare server (staging only) answered the list with
  "out of memory"; the live database is Supabase, where the tests pass.
- Merchants, plans and billing, credits, Fullfilio Payments, domains, support, health, incidents, finance.
- Two-person approval to delete a merchant.
- AI models for the AI assistant (Other Integrations → AI models; Gemini since 6 Dec 2026, OpenAI as well since 7 Dec 2026, and several at once
  since SQL 8, 7 Dec 2026): Gemini, OpenAI, Claude (Anthropic, official SDK @anthropic-ai/sdk 1.12.0; claude-opus-5-5 by default, claude-haiku-5-5
  costs much less; server-side fallback to another Claude model on a refusal, beta server-side-fallback-2026-07-01), Groq (llama-3.3-70b-versatile;
  its Whisper writes voice notes down), OpenRouter (openrouter/auto) and Custom (any OpenAI-style address such as an OmniRoute or LiteLLM router:
  https public host only, a key and a model). platform_settings ai_assistant.providers = [{id, model, base_url, on}] in order: the first one with a
  key answers, and when it fails (refused key, closed model, limit, outage) the next one answers (`generate` in `gemini.ts`, `providers.ts`); the
  older {provider, model} reads as a list of one. Each provider's own key (Vault ai.gemini, ai.openai, ai.anthropic, ai.groq, ai.openrouter,
  ai.custom; checked with that provider before it is saved: a model lookup for Gemini, OpenAI and Claude, a 5-token request for the others; kept
  encrypted, shown only by its first and last four characters), up and down arrows for the order, Use / Don't use, Stores may use it.
  Removing a key lets the next provider answer; with no key left the assistant switches off in every store. The Instagram switch was removed on 7 Dec 2026. The form takes both key shapes (7 Dec 2026): the classic "AIza…" and AI Studio's newer "AQ.…" (with a dot). On 7 Dec
  2026 Google refused every "AQ." key on the Gemini API (401 ACCESS_TOKEN_TYPE_UNSUPPORTED, even a made-up one, even listing models;
  widely reported since June 2026), so use an "AIza…" key: Google Cloud console → APIs & Services → Credentials → Create API key,
  restricted to the Generative Language API.
  Google closed gemini-2.5-flash to new keys in 2026 (404 "no longer available to new users … use models/gemini-3.5-flash-lite"); the
  live setting still had gemini-2.5-flash saved on 7 Dec 2026, and the owner saw that error. Since then: the default model is
  gemini-3.5-flash-lite; Check & save sends one tiny real request (looking the model up had passed for gemini-2.5-flash), and a refused
  model names the one to type; and in use, a model Gemini refuses (404) is swapped once for the model Google names, else the default,
  remembered while the Worker runs (a warning in its log), so customers are still answered; a thinking setting a model refuses (400)
  is dropped once (`_shared/ai/gemini.ts`).
  A model name typed with a slip (8 Dec 2026, the owner's "ilama-3.3-70b-versatile" for Groq; published on 8 Dec 2026, live e5abe77, its build passed): Check & save
  asks with the name typed; when the provider refuses it for its name, the key's own list of models is read and the nearest name is checked
  for real and saved in its place ("Groq has no "ilama-…": saved as llama-3.3-70b-versatile"); nothing near: the refusal with the names the
  key can use (`closestModel`, `nearestModels` in `_shared/ai/openai.ts`). Leaving the Model box empty uses the provider's default.
- Error tracker (since 10 Nov 2026; Super Admin → Error Tracker, permission health): every error from the admin, the panel,
  server functions, webhooks and jobs, one entry per error across businesses. Status New → Investigating → Fixed or Ignored,
  a note and "fixed in"; a fixed error that happens again reopens as "came back" (not when it comes from a tab older than the
  fix). Each entry keeps its last 20 occurrences with the steps the person took before it (pages, buttons, API calls), the
  page and the app version, a count per day, the server side of a browser error (same request id), a likely cause, and a
  "Copy for Claude" report. Uncaught browser errors and "Something went wrong" messages are reported too.

**Coming soon / in progress**
- Cloud Calling (the built-in phone system; called VoiceDrive PBX in the code and database) is shown as "coming soon".
  Built but never run live: no gateway server, no IPTSP line, no calls (checked 4 Dec 2026). Tested end to end on one machine
  the same day with a fake IPTSP and a real browser phone (`pbx-gateway/test/run-local.sh`, 34 checks pass: calls in and out,
  busy, missed, callback, billing, the balance running out). Going live needs a Linux server with a public IP, a subdomain
  with a TLS certificate, and an IPTSP SIP trunk (09xxx number) per business; steps in `pbx-gateway/README.md`.
  The gateway server is live since 26 Dec 2026 (the owner's choice: our own server, not a hosted PBX such as ePBX): a Limda
  BDIX VPS Lite in Dhaka (1 core, 2 GB, Ubuntu 24.04, ৳950/month, bought for one month to try), public IP 103.163.247.107,
  `pbx.fullfilio.com` (A record, DNS only), set up with `pbx-gateway/deploy/setup-server.sh` (Docker, swap, firewall with
  SIP closed until the line company's IP is added, Let's Encrypt with renewal, `/opt/fullfilio-pbx/gateway.env` mode 600).
  Super Admin → Cloud Calling shows it Online (Asterisk 23.5.0). The database login uses the session pooler
  `aws-0-ap-southeast-1.pooler.supabase.com` (not aws-1). The line will come from iHelpBD (৳0.40/min quoted; pbx.bd's
  ৳0.50 order asked for a price match or a refund). No line, no calls yet.
  The first backend check found Asterisk could not reach the database (softphones could not have signed in): it kept
  root's HOME after dropping to its own user, and libpq's client certificate lookup in /root/.postgresql failed with
  Permission denied on every TLS connection (the local test used no TLS). Fixed in `asterisk/entrypoint.sh` (HOME set to
  Asterisk's folder, PGSSLCERTMODE=disable; commit 4b94827), updated on the server: "Connected to postgres@aws-0…".
  Checked from outside the same day: 8089 (wss), 3478 and 5349 (TURN) open, 8088 (ARI), 5060 (SIP) and 5432 closed; the
  browser-phone WebSocket handshake answers 101; the certificate runs to 25 Mar 2027 and a renewal dry run passed.
  Disk (26 Dec 2026, the owner: "6.9 GB already filled"): 6.1 GB of 24 GB was the system (about 2 GB), the 2 GB swap file,
  the Docker images and build cache and my test tools; after removing the test leftovers 5.3 GB (23%).
- Live server health in Super Admin (26 Dec 2026, the owner: "a live update that the server is running perfectly, server
  usage, some issue came or not … and add some feature by yourself"; published 26 Dec 2026, live c521c04; SQL 66
  `20261231005400_pbx_server_health.sql`, safe to run again, run after SQL 65, run on the live database by the owner, 26 Dec 2026): the gateway's 30-second
  check-in also sends the server's CPU (with steal and I/O wait), load, memory, swap, disk, network and uptime, its services
  (Asterisk, the web proxy on 8089 and its certificate's days left, TURN, Asterisk's database link), each phone line's
  registration, recordings waiting and its last warnings (`pbx-gateway/controller/src/health.ts`; Asterisk writes the database
  link and registrations to the shared vd-health folder every 30 s, `asterisk/entrypoint.sh`; only their meaning is sent,
  never the database address, a password or a phone number). SQL 66 keeps 24 hours of figures (one point every 5 minutes)
  and an issue log on the gateway's status row: a problem opens when a check-in shows it and closes after two that do not
  (disk 80/90%, memory 85/93%, swap 50%, load per core 1.5/3, steal 25%, Asterisk, proxy, certificate under 14/3 days, TURN,
  database link down or not checked, a line not registered, line fetch failed, 20 recordings waiting, 5 errors in 10 min);
  restarts, updates and missed check-ins go on the timeline. Super Admin → Cloud Calling → Server (`pbx-server.tsx`,
  refreshes every 15 s): Running well / Needs attention / Offline with the open problems, CPU, memory, disk, 24-hour uptime,
  calls now, network, services, phone lines with the store's name, 24-hour charts, today's calls by hour (staff limited to
  some stores see only theirs), recent gateway errors, history and Copy report; a status pill beside the title on every tab.
  The live gateway runs this code (updated 26 Dec 2026, the version stamped as GATEWAY_COMMIT by `setup-server.sh update`);
  read on the server: CPU 2%, memory 33%, disk 22.6% of 24.9 GB, proxy and TURN up, certificate 89 days, database connected.
- Readiness check before the line (26 Dec 2026, the owner: "recheck complete, is everything set so we just fill in the SIP
  trunk details"; published 26 Dec 2026, live 5024baf's change; the gateway part live on the server the same day; SQL 67
  `20261231005500_pbx_trunk_ip_auth.sql`, safe to run again, run after SQL 66, run on the live database by the owner, 26 Dec 2026):
  - Found live: Asterisk listed no "voicedrive" app, so no call could have reached the controller. Asterisk and the
    controller start together; the controller's first event-socket handshake reached Asterisk while it was still starting,
    got no answer and, with no time limit, waited for ever (no "ARI events connected", no reconnect). Fixed in `ari.ts`: no
    answer in 10 s → drop and try again; every check-in asks Asterisk for /applications/voicedrive and reconnects if it is
    missing (Super Admin shows Asterisk red meanwhile); docker-compose starts the controller only once Asterisk is healthy.
    Checked live after the update: voicedrive listed, and a restart of the controller alone reconnects in about a second.
  - IP-checked lines and more addresses (SQL 67, handler, `trunks.ts`, the Super Admin line form): a line company may check
    our server's IP instead of a password (trunk_auth IP: no auth section, no registration, loaded without a password; the
    password box hides) and may send calls from up to 10 more addresses (trunk_match, added to the trunk's identify; the
    firewall needs them too: `setup-server.sh add-iptsp <IP or range…>`). TLS is no longer offered (the gateway has none;
    it would have gone as UDP).
  - Checked and fine: SIP on 5060 with the public address 103.163.247.107 for signalling and media, RTP 10000–20000 open,
    5060 closed until the line company's IP is added, every module a call needs loaded (pjsip, ARI, pgsql, opus, alaw,
    ulaw, srtp, bridge media), database connected, TURN secret on the server matches Super Admin's (ends b8c), realm
    pbx.fullfilio.com, clock synced (NTP), Docker and every container restart on boot, fail2ban and certificate renewal on,
    no controller errors. A merchant sees Cloud Calling only when its plan includes it (Super Admin's "Cloud Calling in
    plan" column). Not tried: a real call (no line yet).
- Call recording and caller tune for Cloud Calling (24 Dec 2026, the owner: "yes add two", then "Publish recording"; published 24 Dec
  2026, live 8cea3ef, its build passed; SQL 65 `20261231005300_pbx_recording_tune.sql`, safe to run again, run after SQL 64, run on the live database by the owner, 24 Dec 2026; the tab said "not
  ready, contact support" until it is run): Cloud Calling → Recording & Tune
  (owners and admins, pbx.manage): Record calls (off by default), Keep recordings for 7 to 365 days (90 to start; a nightly job deletes
  older ones, voicedrive purge_recordings), a Recording notice (up to 30 s, plays to both sides when a recorded call is joined and is in
  the recording; a warning while recording is on without one) and a Caller tune (up to 5 min, incoming callers hear it on repeat while
  agents ring; the call is answered when it starts). Files are made 8 kHz mono WAV in the browser (`phone-audio.ts`) and kept in the private
  bucket pbx-audio. The gateway records the joined call, makes a 16 kbit/s MP3 (lame) and uploads it through a signed link given only for
  lines that record; Reports → Call log has a play button (owners, admins, calls.view; each play in the audit log). Local end-to-end with a
  real Asterisk: 48 of 48 (tune heard and stopped, notice in the call, MP3s with sound, nothing recorded once off). It also found that the
  gateway's Asterisk had not loaded PJSIP since the 19 Dec look-up cache (res_sorcery_memory_cache) and that recording needs
  chan_bridge_media; both load now (no gateway is live, so nobody was affected). Not tried on a real line.
- The move from Supabase to a Cloudflare-only database runs on staging only.

## Ideal customer

**Primary target: Bangladeshi COD brands that sell through a Facebook page or Instagram and are growing.**

- Sell fashion, cosmetics, gadgets, home goods, food or gifts.
- 30 to 300 orders a day (about 1,000 to 9,000 a month). Up to about 85 a day fits Growth (2,600 a month),
  up to about 200 a day fits Pro (6,000 a month). The top of this range is above every public plan's order limit.
- A small team of 3 to 15: page moderators or call agents who confirm orders, packers, and an owner who watches money.
- Spend real money on Meta ads, and want to know which ads make *profit*, not just orders.
- Ship mainly by Steadfast, Pathao, RedX or Carrybee, almost all COD.
- Their pain:
  - fake or prank orders;
  - high RTS (returned parcels: 15–30% is common);
  - copying orders into courier panels by hand;
  - stock mismatches;
  - not knowing the real profit after courier and ad costs.

**Secondary targets**
1. **Shopify or WooCommerce store owners in Bangladesh.** They already have a website but run COD
   operations in Excel and courier panels. Selling point: "Connect in a minute; everything syncs back to your store."
2. **New sellers starting out.** One person, under 30 orders a day. Hook: the ৳99 first month,
   the Starter plan, and a free own store so they need no Shopify bill.
3. **Multi-brand owners and small agencies running several shops.** This is the Pro plan (10 stores, 20 staff).

**Not a good fit** (don't spend ad money here)
- Sellers paid up front only, with no COD.
- Sellers on marketplaces only (Daraz).
- B2B or wholesale sellers.
- Sellers outside Bangladesh: the couriers, payments and fraud checks are Bangladesh-specific.

## How to reach them

- **Where they are:**
  - Bangladeshi e-commerce Facebook groups (for example e-CAB and Women and e-Commerce Forum (WE) circles);
  - courier merchant communities;
  - YouTube tutorials in Bangla;
  - Shopify and WooCommerce developers and agencies in Dhaka.
- **Meta ads:** Bangladesh, ages 20–40, people who manage Facebook pages or ad accounts, with
  interests in online business, Shopify, WooCommerce and the courier brands. Retarget website visitors.
- **Messages that work** (lead with the pain, in Bangla and English):
  - "Stop fake COD orders before you ship."
  - "Cut your RTS. See each customer's courier success rate first."
  - "Book 100 parcels to Steadfast, Pathao or RedX in one click."
  - "See real profit per order after courier and ad costs."
- **Partners:**
  - courier companies (co-marketing to their merchants);
  - Shopify and WooCommerce agencies (referral share);
  - Facebook-page trainers.
- **Proof to show:**
  - the interactive dashboard demo on the website;
  - the demo account (demo@gmail.com), a look-only admin full of sample data;
  - a before/after RTS rate from the Founder store;
  - a short Bangla video of one order going from Facebook to delivered.

## Facts to keep straight

- Payments to Fullfilio: bKash, PayStation, SSLCommerz. The currency is BDT.
- Messaging (the inbox and "Continue with Facebook") uses the Meta app "Fullfilio", 1733096427752798.
  Do not change the old app, 1653473169830242.
- fullfilio.com has its own Meta pixel, sent from the browser and from our server with one event id:
  PageView, ViewContent (the prices), Lead (contact form, WhatsApp sign-up), CompleteRegistration and
  StartTrial (a new store). Pixel: the "FullFilio" dataset, 1871039407582107 (`SITE_META_PIXEL` in `src/features/site/site-meta.ts`); server
  token: Worker secret `SITE_META_CAPI_TOKEN`. Not on the admin or on stores.
- fullfilio.com must never point at 144.24.232.70.
- Private pages never show in Google (since 6 Dec 2026): the admin, the Super Admin, sign-up (/start), and a customer's order-confirm
  and unsubscribe pages carry a noindex tag (`<meta name="robots" content="noindex, nofollow">`) and the same rule as the
  X-Robots-Tag header, on any address. robots.txt no longer lists /admin, /start or /super-admin: a blocked page cannot show Google
  its noindex, and the list told everyone where the Super Admin is. Every Super Admin page has its own title ("Merchants · Fullfilio
  Super Admin") and description, as do the sign-in, password, sign-up and customer pages; other admin pages say "Fullfilio" until the
  business's name loads (`src/features/site/private-head.ts`, put in the page by the Worker and kept in step by the app).
- The demo account demo@gmail.com opens the business "Demo": look only (view and export, no changes, sign-in
  details locked) and kept out of the Super Admin figures. Since 29 Oct 2026 it holds sample data from
  `supabase/demo-sample-data.sql`: a fashion shop with 12 products and 60 orders (prefix DEMO) over 30 days.
- Security: six audits so far (the last one is `docs/SECURITY-AUDIT-RUN-6.md`). Nothing critical or high was found; run 6's
  four medium and nine low findings are fixed and live (database and functions 28 Oct, website and Worker 29 Oct 2026).
- Security review on pull requests (20 Dec 2026, the owner's ask; commit d9e12ef): Anthropic's claude-code-security-review is
  installed as the /security-review command (`.claude/commands/security-review.md`, MIT, licence beside it) and as a GitHub
  workflow (`.github/workflows/security.yml`, the action and checkout pinned to commits, only pull requests from this
  repository). It runs once the owner adds the CLAUDE_API_KEY repository secret. SECURITY.md says how to report privately
  (the repository's Security tab). A code review of b62cfdc..HEAD the same day fixed three things (live 4a47558): the
  district shown twice or ", null" in Approved Orders' address, the unpinned checkout, the template SECURITY.md.
- Cloudflare Security Center (20 Dec 2026, the owner's screenshot of four insights for fullfilio.com): security.txt is
  answered by the Worker at /.well-known/security.txt on the website only (`siteSecurityTxt` in `worker/site.ts`: Contact
  the contact page, Expires always 180 days ahead, Preferred-Languages en, bn, Canonical; stores get 404). The other three
  are the owner's in the Cloudflare dashboard: AI Labyrinth (safe to turn on); DMARC (p=none to quarantine, then reject,
  once every sender of fullfilio.com mail passes SPF or DKIM); Bot Fight Mode left off on purpose: on the Free plan it cannot
  be skipped for paths, and it would challenge the webhooks and API calls that reach fullfilio.com (Meta, Shopify,
  WooCommerce, couriers, /functions/v1); archive that insight, or on a paid plan use Super Bot Fight Mode with a skip rule.
