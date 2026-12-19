# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Online sellers (Shopify, WooCommerce, Facebook and other web shops) and marketing agencies who make
reels for several client stores. They paste a product link, pick the reels they like, download them
and post them. The Super Admin (`/admin`) is used only by the Reel Studio team, to manage clients,
payments, plans and settings.

## Product Purpose
Turn one product page into up to 50 ready-to-post short videos (reels) with words on screen, music,
captions and hashtags, without filming or editing. Success: a seller goes from a link to reels they
post the same day, and pays for Pro to keep doing it.

## Positioning
One link is enough: Reel Studio reads the product page itself (name, price, old price, sizes, photos,
selling points, who the shop sells to) and writes 50 different scripts (10 selling angles × 5 hooks,
8 looks) before making the videos.

## Capabilities and Constraints
- Home page (`/`): a pasted link makes a free try of a few reels (6 by default), blurred and marked
  PREVIEW, until the visitor has Pro.
- Client dashboard (`/app`): accounts, products and their reels, Pro at $25 a month for 100 reels,
  download one reel or all as a zip, copy caption, edit the words and make a reel again, "Make all 50"
  from a free try.
- Super Admin (`/admin`): overview, clients, every video, payments, plans, settings (MetaMuse, Claude,
  Stripe keys; free tries and sign-up; brand), link to the video editor at `/editor`.
- Card payment through Stripe once its keys are saved; until then Pro is switched on by hand.
- MetaMuse (AI video clips) is optional and its API details are unverified; without it reels use the
  product's photos.

## Brand Commitments
- Name: Reel Studio (changeable in Settings → Brand).
- The owner asked for the Poppins font only, kept small, and blue as the colour, matching the home page.

## Evidence on Hand
- Example reels: `site/media/reel-01..05.mp4` (a hoodie from a test store).
- No customer testimonials, logos or numbers exist yet; none may be invented.
