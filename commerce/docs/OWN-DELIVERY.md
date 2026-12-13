# Own Delivery

A merchant's in-house courier under its own brand name ("Deluxe Delivery"): riders with their own app, scan to
update, approvals in the app, delivery attempts, returns, the riders' cash, a parcel tracking page for the merchant
and a public one for customers. Every merchant on Fullfilio can use it; each business turns it on or off in its own
settings. Isolation is the first user.

Built on branch `claude/own-delivery`, in phases. Nothing here is on the live database or the live site until the
owner says "live it".

## How it fits what exists

Own Delivery is one more courier, so everything that already follows a courier keeps working:

| Existing piece | How Own Delivery uses it |
|---|---|
| `couriers` | One row per business with `provider = 'own'`, `name` = the brand name, `api_enabled = true`, `tracking_url_template` = the public tracking link. The old seeded "Own delivery" courier (`provider = 'manual'`) is left untouched. |
| `shipments` | A parcel is a normal shipment of that courier. `tracking_number` holds the tracking code. `shipping_cost` holds the rider's DELIVERED fee for the zone plus `extra_cost_per_parcel`, so profit per order stays right. |
| `shipment_events` | Every rider and dispatch action writes one event through `apply_shipment_status`; `event_key` makes a repeated tap record once. |
| `apply_shipment_status` | Split into `_apply_shipment_status` (no permission check, same body) and the public one (`require_permission('shipments.manage')`, then the internal one). Behaviour of the public one is unchanged. Rider and dispatch functions check their own permission and call the internal one, so the order's status, stock, finance, profit and the store sync follow on their own. |
| `scan_parcel` | Finds a parcel by its tracking code already (it reads `shipments.tracking_number`). RETURNED mode, the partial-return popup and `process_order_return` restock returns as today. |
| Courier booking (`courier/handler.ts` → `bookOrder` → `assign_courier`) | `OwnDeliveryProvider.createShipment` returns no tracking number; a `BEFORE INSERT` trigger on `shipments` issues the code, sets BOOKED and the cost, and an `AFTER INSERT` trigger creates the `own_parcels` row. So booking from the Book courier dialog, bulk booking, automation, and `assign_courier` called directly all work the same, with no special case in the handler. |
| Store sync (`_shared/channels/sync.ts`) | Reads the shipment's courier name, tracking number and tracking link like any courier: company = brand name, number = code, URL = the public link. |
| SMS | None for this courier: `_shipment_status_notifications` and the order-level delivery messages skip parcels of an `own` courier. Other couriers are unchanged. |

## The switch (every merchant)

- Feature `own_delivery` in `public.features` (category `couriers`, not core, `release_stage = 'BETA'`,
  `globally_enabled = false`), in every plan.
- **Conflict, and what is chosen:** in `merchant_entitlements` a BETA feature is ENABLED only for a business Super
  Admin enrolled (`merchant_features.enabled = true`), even with `globally_enabled = true`; and with
  `globally_enabled = false` nobody can use it, enrolled or not. So:
  - preview: keep it as the brief says (`globally_enabled = false`). To try it with Isolation, Super Admin sets
    `globally_enabled = true` and enrols Isolation; BETA keeps every other business out.
  - launch ("every merchant sees the switch"): set `globally_enabled = true` **and** `release_stage = 'GA'`.
    `globally_enabled = true` alone would still hide it from everyone not enrolled.
- The business's own switch: `settings` key `own_delivery` (jsonb, below). Every own_delivery function requires both
  `require_feature('own_delivery')` and `enabled = true`, except finishing parcels already out and settling cash
  (allowed while switched off, so nothing is stranded).
- Turning it on asks for the brand name first (no default; placeholder "Deluxe Delivery"). It creates the courier
  row; changing the brand name renames it. Turning it off hides the tab and refuses new bookings.

### Settings (`settings.own_delivery`)

`enabled`, `brand_name`, `brand_logo`, `show_store_name_on_tracking` (false), `tracking_prefix` (2 to 4 letters),
`max_attempts` (3), `proof_required` (NONE | PHOTO), `approvals_enabled` (true), `approval_types` (PARTIAL,
AMOUNT_CHANGE, CHARGE_CHANGE), `dispatch_phone`, `refusal_charge_source` (ZONE_CHARGE | FIXED, with
`refusal_charge_amount`), `fee_mode` (KEEP_FROM_CASH | PAY_SEPARATELY), `show_rider_earnings` (false),
`show_rider_on_tracking` (true), `rider_cash_limit` (null), `extra_cost_per_parcel` (0), `auto_assign_by_zone` (false).

## Permissions and the Delivery man role

Module "Own delivery": `own_delivery.view`, `own_delivery.dispatch`, `own_delivery.manage`, `own_delivery.cash`,
and `rider.app`.

| Role | Gets |
|---|---|
| OWNER, ADMIN | all five (OWNER has every permission already) |
| MANAGER | view, dispatch, cash |
| ORDER_MANAGER | view, dispatch |
| FINANCE_MANAGER | view, cash |
| DELIVERY_MAN (new, rank 20) | `rider.app` only |

DELIVERY_MAN is seeded like MODERATOR: a seed function, a trigger when a new store's VIEWER role is inserted, and a
backfill of every existing store. It shows in the Users page role picker because that lists `roles`.
`_can_see_costs()` is false for it (it holds none of the permissions that function looks for). Riders read nothing
from tables: every rider screen comes from `rider_*` functions that check the caller is the rider of that parcel.

## Data model

Every table has `merchant_id` with the RESTRICTIVE `tenant_isolation` policy (added by the same loop the tenancy
migration uses), and the migration ends with `select public._tenancy_own_functions();`.

| Table | Purpose |
|---|---|
| `riders` | id, profile_id (nullable, unique per store), name, phone, vehicle (BIKE, CYCLE, FOOT, VAN), zone_ids uuid[], is_active, cash_limit, fee_overrides jsonb, note. Pickup men are riders. |
| `rider_fee_rules` | outcome (DELIVERED, PARTIAL, PAID_RETURN, UNPAID_RETURN, FAILED_ATTEMPT, PICKUP), zone_id (null = all zones), amount. Seeded 40/40/20/0/0/0 when the store turns the feature on. |
| `own_parcels` | 1:1 with a shipment of the own courier: shipment_id (pk), tracking_code (unique across all stores), rider_id, run_id, attempt_count, max_attempts, next_attempt_on, collect_amount, collected_amount, return_type (PAID, UNPAID), last_reason, pending_approval_id, proof_photo_path, lat, lng. |
| `delivery_runs` | rider_id, run_date, kind (PICKUP, DELIVERY), status (OPEN, CLOSED), opened_by, closed_at. |
| `delivery_attempts` | permanent: shipment_id, rider_id, attempt_no, outcome, reason, note, amount_collected, proof (PHOTO, NONE), approval_id, occurred_at, recorded_by, event_key unique. |
| `own_delivery_approvals` | shipment_id, rider_id, kind (PARTIAL, AMOUNT_CHANGE, CHARGE_CHANGE, REFUSAL_RETURN, RESCHEDULE), requested jsonb, status (PENDING, APPROVED, REJECTED, CANCELLED), decided_by, decided_at, decision_note, event_key unique. |
| `rider_cash_ledger` | permanent: rider_id, shipment_id, kind (COLLECTED, HANDED_OVER, FEE_KEPT, ADJUSTMENT), amount (signed), handover_id, note, created_by. Balance (cash the rider owes) = sum. |
| `rider_earnings` | permanent: rider_id, shipment_id, outcome, amount, paid_in (handover id). |
| `rider_handovers` | rider_id, expected_cash, received_cash, difference, returns_expected, returns_received, received_by, note. |

Names follow the brief. The tracking code is a column on `own_parcels` (copied into `shipments.tracking_number`) rather
than a separate table: it is 1:1 with the parcel. Permanent tables refuse update and delete with the existing
`prevent_mutation()` trigger, so the Cloudflare converter makes them permanent there too. `riders`,
`rider_fee_rules`, `own_delivery_approvals` and the settings change are written to the audit log
(`audit_row_change`).

### Cash, in one place

- DELIVERED / PARTIAL: `COLLECTED +collected_amount`.
- fee_mode KEEP_FROM_CASH: `FEE_KEPT −fee` at the same time (the rider keeps the fee out of the cash).
  PAY_SEPARATELY: only `rider_earnings` gets the fee.
- Handover: `HANDED_OVER −received_cash`; `difference = received_cash − expected_cash` (expected = balance before).
- Adjustment (needs `own_delivery.cash` and `finance.manage`): `ADJUSTMENT ±amount` with a reason.
- PAID_RETURN: the refusal charge collected is `COLLECTED +charge`.

## Status machine (reusing `shipment_status`)

| From | To |
|---|---|
| BOOKED | PICKED_UP, IN_TRANSIT, OUT_FOR_DELIVERY, CANCELLED |
| PICKED_UP | IN_TRANSIT, OUT_FOR_DELIVERY, CANCELLED |
| IN_TRANSIT | OUT_FOR_DELIVERY |
| OUT_FOR_DELIVERY | DELIVERED, PARTIALLY_DELIVERED, FAILED, ON_HOLD, RETURNING |
| FAILED, ON_HOLD | OUT_FOR_DELIVERY, RETURNING |
| RETURNING | RETURNED |

Kept in `_own_delivery_can_move(from, to)`. A DELIVERED parcel changes only with `own_delivery.manage` and a reason
(logged). `_shipment_status_regresses` already lets FAILED and ON_HOLD go back to OUT_FOR_DELIVERY (only DELIVERED,
PARTIALLY_DELIVERED, RETURNING, RETURNED, CANCELLED count as final there), so it needs no change. Reasons:
CUSTOMER_REFUSED, NOT_REACHABLE, PHONE_OFF, WRONG_ADDRESS, ASKED_LATER_DATE, NO_MONEY, DAMAGED, OTHER (note required).
After `max_attempts` the next failure moves the parcel to RETURNING by itself.

## Approvals

With approvals on and the kind switched on, the rider's action becomes a PENDING approval
(`rider_request_approval`); the parcel can't be finished until it is decided. Approve applies the outcome with the
amount the server computes; reject keeps it OUT_FOR_DELIVERY and the rider sees the note. With approvals off, or the
kind off, the action applies at once. The dispatcher can record an outcome for the rider (`own_parcel_record_outcome`).

## Functions

- Merchant: `own_delivery_settings`, `own_delivery_set_enabled`, `own_delivery_save_settings`, `rider_save`,
  `rider_deactivate`, `riders_list`, `rider_fee_rules_save`, `dispatch_assign`, `dispatch_scan`, `dispatch_unassign`,
  `own_parcel_reschedule`, `own_parcel_record_outcome`, `own_delivery_approvals_list`, `own_delivery_approval_decide`,
  `own_parcels_list`, `own_parcel_timeline`, `receive_handover`, `rider_cash_adjust`, `own_delivery_overview`,
  `rider_balances`, `own_delivery_report`.
- Rider: `rider_my_day`, `rider_parcel`, `rider_record_outcome`, `rider_request_approval`, `rider_cancel_approval`,
  `rider_log_call`, `rider_my_cash`.
- Public: `track_parcel(code)` for anyone. It finds a parcel in any store by its code, so it runs outside the
  per-store isolation (on the tenancy exempt list, like the other cross-store lookups) and returns only what the
  public page shows: brand name and logo, the store name only if allowed, the stages in plain words, the expected
  day, the amount to pay, and while out for delivery the rider's first name and phone if allowed. Never the address,
  never other orders. On a store's own domain it answers only for that store's parcels. Lookups are limited like the
  storefront's own order lookup (`track_order`), which has no limit of its own beyond the platform's; the code is 8
  characters from 32 symbols (about 10^12 codes), so guessing one is not practical.
- Also built in Phase 1: `own_parcel_correct(shipment, status, reason)` for a manager to change a parcel after it
  was delivered (reason in the timeline and the audit log).

## Screens

- Settings → Couriers: an "Own Delivery" card (brand name first, then the switch).
- Top-level "Own Delivery" (feature + switch on, `own_delivery.view`): Overview, Parcels (filters by stage, rider,
  zone, date; search), a parcel page with one timeline, Dispatch, Approvals (badge), Riders, Cash, Reports, Settings.
- `/rider`: the rider app. Someone with `rider.app` and no other admin permission lands there and has no admin menu;
  any `/admin` page says "You don't have access to this page".
- `/t/<code>` on the platform address and on a store's own domain: the public tracking page, Bangla and English.

## Phase 1 as built

`supabase/migrations/20261231001300_own_delivery.sql`, tested in `supabase/tests/db/own-delivery.test.ts` (15 cases,
on Postgres and the Cloudflare copy). Notes from building it:

- The internal copies are made from the live definitions when the migration runs: `_apply_shipment_status` from
  `apply_shipment_status`, and `_record_partial_delivery` from `_raw_record_partial_delivery` (the public
  `record_partial_delivery` is now a wrapper that hides costs). The migration stops with a clear message if either
  has changed shape, so a later change is noticed instead of copied wrongly. The public functions are untouched.
- The status rules sit in a trigger on `shipments` for the own courier only, so they hold for every path (the
  rider, the office, `apply_shipment_status` by staff, webhooks). Other couriers are not affected.
- Booking while the business's switch is off is refused twice over: the courier row is inactive (`assign_courier`
  refuses it) and the booking trigger checks the switch.
- No SMS: `_shipment_status_notifications` returns early for the own courier, and `_enqueue_order_notification`
  skips the delivery messages for an order whose parcel is with the own courier. Tested with SMS switched on, with a
  Pathao parcel in the same test still queueing its message.

## Phases 2 to 4 as built (12 Dec 2026)

- Booking: `OwnDeliveryProvider` (provider `own`, `supabase/functions/_shared/courier/providers.ts`) books without an
  outside call; the database trigger issues the code (`DE` + 8 characters), sets BOOKED and the cost (the DELIVERED fee
  for the zone plus `extra_cost_per_parcel`). The Book courier dialog, bulk booking and automation use it like any
  courier; auto-assign by zone is a setting. Store fulfilment sends the brand name, the code and the public link
  (`tracking_url_template` = `https://fullfilio.com/t/{tracking}`).
- Labels: the brand, a barcode of the code and a QR to the public page (`shipping-label.tsx`).
- Admin pages (`src/pages/admin/own-delivery/`, services in `src/services/own-delivery.ts`): Overview, Parcels and the
  parcel page (one timeline: order, parcel, attempts, approvals, scans, calls, cash; reschedule and correct), Approvals,
  Dispatch (by zone, bulk assign, scan mode, cash-limit override with a reason, run sheet), Runs, Riders, Returns,
  Cash (handover with the preview, returns scanned, the difference; history, adjust, pay fees), Reports (CSV) and
  Settings. The menu item shows only while the feature and the business switch are on; its badge counts approvals.
  Settings → Couriers has the Own Delivery card; the order page links to the parcel page.
- Public page `/t/<code>` (`src/pages/customer/track-parcel.tsx`): Bangla first with an English switch, the brand,
  the stage, expected days or the next try, the amount to pay, the rider's first name and a call button while out.
  Kept out of search engines (`private-head.ts`).
- Rider app `/rider/` (`src/layouts/rider-layout.tsx`, `src/pages/rider/`, `src/features/rider/`): Today, the parcel
  screen, Scan (camera or typed code; reads the QR link too) and My cash. Bangla first. What is recorded without a
  signal waits in IndexedDB with a client event key and is sent when the signal is back (a resend is a DUPLICATE, not
  a second record). Photo proof is made smaller on the phone and uploaded to the private `delivery-proof` bucket.
  Location is added only when the phone already allows it (never a prompt). `public/rider.webmanifest` and
  `public/rider-sw.js` (scope `/rider/` only; caches the app's page and built files, never data). A rider-only login
  that opens `/admin` goes to `/rider/`; other admin pages show "You don't have access to this page" with no menu.
- Checked in a browser on the local copy: `scripts/audit/own-delivery-e2e.cjs` (37 checks: enrol, switch on, rider, the Book courier dialog with the brand,
  three bookings, dispatch, every admin page, the rider at 360 px with no sideways scroll, delivered, a partial that
  waits and is approved, cash, scan, the refused admin page, the public page in Bangla and English, an unknown code,
  noindex). Pictures in `docs/own-delivery-screens/`.

## Phases

0. This plan. 1. Database. 2. Booking, labels, tracking pages, store fulfilment. 3. The Own Delivery tab. 4. The
rider app. 5. Cash rules (in the Phase 1 migration: fees kept at the handover, COD posted through the existing path,
the worked example as a test, the cash limit with an override). 6. Checks, pictures and this note. Nothing is live
until the owner says "live it".
