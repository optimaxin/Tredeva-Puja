# Phase 5 — Booking engine + payments: API contract

Single source of truth for backend and frontend. Extends `docs/PHASE2_CONTRACT.md`, `PHASE3_CONTRACT.md` and
`PHASE4_CONTRACT.md` (same envelope, auth, ids, timestamps, strict zod bodies, non-UUID ids → 400
`VALIDATION_ERROR`). All routes are under `/api/v1`.

Scope (from `docs/EXECUTION_PLAN.md` Phase 5): bookings + explicit state machine with audit trail, pricing engine,
slot availability, Razorpay (order → checkout → signature verify → webhook as source of truth), reconciliation,
cancellation/refund rules, GST invoice PDF, customer booking pages.
**Exit:** test-mode payments end to end, a refund round-trip, reconciliation shows zero drift.

**Out of scope here (Phase 6):** matching/dispatch, pandit job offers, door OTP, live tracking, chat, calls. Phase 5
stops at `confirmed`; the later states exist in the state machine so Phase 6 only adds callers, but in Phase 5 an
admin assigns a pandit by hand (`POST /admin/bookings/:id/assign`).

## Build order (each slice is shippable and tested before the next)

- **5a Core:** migration `0010_bookings.sql`, schema, pricing engine, slot availability, state machine + events,
  customer booking API, admin config/list. No gateway: a `FakePaymentProvider` (dev/test only) drives `payment_pending → confirmed`.
- **5b Payments:** `PaymentProvider` interface, `RazorpayProvider`, order creation, verify, webhook, queue, dedupe.
- **5c Money out + ops:** refunds, cancellation policy, admin refund approval, reconciliation job, GST invoice PDF + email.
- **5d Frontend:** booking flow, my bookings, booking detail with live status (polling now, Socket.IO in Phase 6), admin pages.

## Decisions made (change here first, then in code)

1. **Money is integer paise** everywhere, as in Phase 4. No floats cross a module boundary. Percentages are basis points
   (`bps`, 10000 = 100 %); rounding is **half-up to the nearest paisa, once, at the end of each line**, never accumulated.
2. **Business numbers are configuration, not code.** Every premium, band, tier uplift, refund percentage and the GST rate
   lives in `pricing_config` / `refund_policy` rows (admin-editable, versioned, audited). Migration seeds **placeholder
   defaults marked `is_placeholder = true`**; the admin UI shows a banner until each is confirmed, and the API refuses to
   create paid bookings in `APP_ENV=prod` while any active config row is still a placeholder. I will not present
   invented prices as final (same rule as the catalog seed).
3. **The quote is stored on the booking** (`quote` jsonb, plus `total_paise`, `config_version`). The price a customer saw
   is the price they pay; later config edits never change an existing booking. A quote expires after 15 minutes
   (`quote_expires_at`); paying an expired quote re-prices and returns 409 `QUOTE_EXPIRED` with the new quote.
4. **Booking state machine** is one pure table in `bookings/state-machine.ts` plus one service method
   `BookingTransitions.apply(bookingId, event, actor, meta)`. Nothing else writes `bookings.status`. Each call, in one
   transaction: lock the row `for update`, check the transition is legal for the current status and actor role, update
   status + timestamps, insert a `booking_events` row, enqueue side effects through the outbox. Re-applying an event
   that already took effect (same `idempotency_key`) is a no-op returning the current booking.
   - States: `created, payment_pending, confirmed, pandit_assigned, pandit_en_route, pandit_arrived, in_progress,
     completed, reviewed, cancelled, refunded, failed`.
   - `refunded` is reached from `cancelled` or `completed` when a refund finishes in full; partial refunds keep the
     booking status and are tracked on `refunds` rows plus `booking_events`.
   - `failed` = payment never succeeded (order expired or `payment.failed` and the user abandoned); no money held.
5. **Webhook is the source of truth for payment.** The browser callback (`POST /payments/verify`) only does an early,
   signature-checked, optimistic confirmation; the webhook (or reconciliation) is what finalises. Both call the same
   idempotent `PaymentsService.applyCaptured(paymentId)` so whichever arrives first wins and the other is a no-op.
6. **Razorpay is behind `PaymentProvider`** (`createOrder`, `fetchPayment`, `verifySignature`, `verifyWebhook`, `refund`,
   `fetchRefund`, `listPayments`). Cashfree can implement it later. Without keys in dev, `FakePaymentProvider` is used
   (guarded: never in staging/prod, env validation fails instead).
7. **Idempotency:** `POST /bookings` and `POST /bookings/:id/pay` require `Idempotency-Key` (existing interceptor,
   `required: true`). The Razorpay order is created with `receipt = booking.id` and the booking row holds at most one
   open order; a retry returns the same order.
8. **Webhooks:** raw body kept for HMAC-SHA256 with `RAZORPAY_WEBHOOK_SECRET`, compared in constant time. Dedupe on
   `x-razorpay-event-id` in `payment_webhook_events` (unique). The handler only verifies, stores and enqueues, then
   returns 200 fast; processing runs in the worker with retries (exponential backoff, 8 attempts, then a dead-letter row an admin can replay).
9. **Queues:** BullMQ on the existing Redis. Where Redis is absent (dev), the same job interface runs in-process
   (`InlineQueue`) so local development still works; staging/prod require `REDIS_URL` (already enforced).
   Jobs: `payment.process-webhook`, `payment.expire-order`, `booking.expire-quote`, `reconcile.hourly`,
   `invoice.generate`, `refund.process`. Timers are delayed BullMQ jobs, never `setTimeout`.
10. **Outbox:** side effects that must not be lost (invoice, emails, refund calls) are rows in `outbox` written in the
    same transaction as the state change, drained by a worker. This is how the state machine stays atomic with side effects.
11. **Pandit tier premium** needs a pandit, which is only known after assignment. Phase 5 therefore prices **by tier
    requested**, not by pandit: the customer may pick `standard` (default) or `senior`; `standard` costs 0 extra.
    Tiers are `pandit_tiers` config rows. Auto-matching to a tier is Phase 6.
12. **City band** comes from the address city/pincode → `city_bands` (admin table: pincode prefix or city → band
    `A|B|C` with a multiplier). Unknown city → default band, flagged on the quote.
13. **Time of day** uses IST wall clock of `scheduled_for`; windows are config rows (e.g. early morning, late night).
14. **Festival surge** reads `festival_surges` (`starts_on`, `ends_on`, `multiplier_bps`, optional `puja_type_id`
    or `category_id` scope). This is the "admin-configured calendar"; it is separate from the Phase 4 `festivals` content table.
15. **Urgency** = lead time from now to `scheduled_for`; tiers are config (`urgency_rules`: `max_lead_minutes`,
    `premium_bps`). The minimum lead time is 120 min (config), below which the slot is not offered.
16. **Premium stacking:** all premiums are added to the base as separate quote lines computed on the **base** (not
    compounded), except festival surge and city band which are multipliers applied to (base + other premiums)
    in a fixed documented order (below). The order is part of the contract and covered by golden tests.
17. **GST:** rate in config (default 18 % placeholder, SAC `999799` placeholder). Prices shown to customers are
    **inclusive of GST**; the invoice splits taxable value and GST (CGST+SGST within the seller's state, IGST otherwise,
    by customer address state vs `SELLER_STATE`). The seller GSTIN/legal name/address come from env; the invoice PDF refuses to
    generate without them in prod. Who the seller of record is (platform vs pandit, which changes the GST treatment) is a **business/CA decision, still open**.
18. **Phone verified is required** on every booking-creating endpoint: `@RequirePhoneVerified()` (Phase 2 rule).
19. **PII:** booking rows reference an `address_id` and also **snapshot** the address (encrypted envelope, same crypto as
    Phase 2) so later address edits or deletion never change a past booking. Lat/lng and city/pincode are stored in clear
    for matching and pricing.
20. **Audit:** every booking transition is a `booking_events` row (actor user id + role, from/to, reason, meta jsonb,
    request id). Admin writes also go to `admin_audit_log` like Phase 4.

## Pricing engine

One pure function, no I/O, in `bookings/pricing/price-quote.ts`:

```ts
priceQuote(input: PricingInput, config: PricingConfigSnapshot): Quote
```

`PricingInput`: `{ pujaTypeId, categoryId, mode: 'offline'|'online', basePricePaise, scheduledFor: Date, now: Date,
cityKey: { city, state, pincode }, tier: 'standard'|'senior', quantity: 1 }`. The caller (service) loads `basePricePaise`
from `puja_type_modes` (must be non-null and the puja `published`) and the config snapshot in one read; the function
itself touches nothing.

Computation, in this order (all integer paise, half-up rounding per line):

1. `base` = mode base price.
2. `tier` = `round(base × tier.premiumBps / 10000)` (offline only; online has no tier).
3. `urgency` = `round(base × rule.premiumBps / 10000)` for the first rule whose `maxLeadMinutes ≥ lead`; none beyond the largest.
4. `timeOfDay` = `round(base × window.premiumBps / 10000)` (IST hour window).
5. `subtotal` = base + tier + urgency + timeOfDay.
6. `festival` = `round(subtotal × (maxMultiplierBps − 10000) / 10000)`, using the **single highest** applicable surge (no stacking of surges).
7. `cityBand` = `round((subtotal + festival) × (band.multiplierBps − 10000) / 10000)` (online: 0).
8. `total` = subtotal + festival + cityBand. Online bookings skip tier and cityBand.
9. GST breakdown from `total` (inclusive): `taxable = round(total × 10000 / (10000 + gstBps))`, `gst = total − taxable`.

`Quote`: `{ currency: 'INR', lines: { code, labelEn, labelHi, amountPaise, meta? }[], totalPaise, taxablePaise, gstPaise,
gstBps, configVersion, flags: string[], expiresAt }`. Negative lines are not allowed (every multiplier ≥ 1.0, enforced in
config validation). `total` is the sum of the lines; a golden test asserts that for 200 generated inputs.

## Slot availability

`GET /bookings/slots?pujaTypeId=&mode=&date=&addressId=` → `{ date, slots: { startsAt, endsAt, available: boolean }[] }`.

Rules (offline): the date is an IST calendar day; candidate starts every `slot_step_minutes` (30, config) between
`day_start`/`day_end` (config 05:00–21:00); a slot is `available` when **at least one approved pandit** (a) has a weekly
availability window covering `[start − travelBuffer, end]`, (b) is not blocked that date, (c) lists the puja type's
specialization slug, (d) has the address inside `service_radius_km` (PostGIS `ST_DWithin`), and (e) has no confirmed/assigned
booking overlapping `[start − buffer, end + buffer]`. `travelBuffer` = 45 min default (config). The count of pandits is
**never exposed**, only the boolean (no inventory leak). `is_online` is **not** required for a future slot (it only matters for
immediate dispatch in Phase 6); a minimum lead time applies. Online mode: same without the radius.
Results are cached in Redis for 30 s per `(pujaTypeId, mode, date, geohash-ish cell)`. A booking is only created if the
slot is available at creation time **and** re-checked when payment is applied (race: `confirmed` is refused with a refund if the
last pandit was taken meanwhile; this edge is explicit in tests).

## Data model (`infra/supabase/migrations/0010_bookings.sql`, mirrored in `backend/src/db/schema/bookings.ts`)

| Table | Key columns |
|---|---|
| `bookings` | `id`, `code` (human, unique, e.g. `TP-7K3Q9X`), `customer_id`, `puja_type_id`, `mode`, `status`, `scheduled_for`, `duration_minutes`, `address_id` (nullable, set null on delete), `address_snapshot_enc`, `city`, `state`, `pincode`, `latitude`, `longitude`, `location` (geography), `family_member_id` (nullable), `sankalp_name`, `gotra`, `language`, `tier`, `notes`, `quote` (jsonb), `total_paise`, `config_version`, `quote_expires_at`, `pandit_id` (nullable), `cancelled_by`, `cancel_reason`, `confirmed_at`, `completed_at`, `cancelled_at`, timestamps |
| `booking_events` | `id` (bigserial), `booking_id`, `from_status`, `to_status`, `event`, `actor_user_id`, `actor_role`, `reason`, `meta` jsonb, `idempotency_key`, `request_id`, `created_at`; unique `(booking_id, idempotency_key)` where not null |
| `payments` | `id`, `booking_id`, `provider`, `provider_order_id` (unique), `provider_payment_id` (unique, nullable), `amount_paise`, `currency`, `status` (`created, authorized, captured, failed, refunded, partially_refunded`), `method`, `failure_code`, `failure_reason`, `captured_at`, `raw` jsonb (minimal, no card data), timestamps |
| `refunds` | `id`, `payment_id`, `booking_id`, `amount_paise`, `reason`, `status` (`requested, pending_approval, approved, processing, processed, failed, rejected`), `provider_refund_id` (unique, nullable), `policy_snapshot` jsonb, `requested_by`, `approved_by`, `idempotency_key` (unique), timestamps |
| `payment_webhook_events` | `event_id` (pk, text), `provider`, `event_type`, `payload` jsonb, `signature_ok`, `received_at`, `processed_at`, `attempts`, `last_error`, `dead_lettered_at` |
| `pricing_config` | `version` (int, pk), `is_active`, `is_placeholder`, `data` (jsonb validated by one zod schema), `created_by`, `created_at`, `note`. Exactly one active row (partial unique index) |
| `refund_policy` | `version`, `is_active`, `is_placeholder`, `data` jsonb (`beforeAssignmentBps`, `afterAssignmentBps`, `afterDispatchBps`, `afterStartBps: 0`, `adminApprovalAbovePaise: 500000`), same activation rules |
| `city_bands` | `id`, `match_type` (`pincode_prefix`,`city`), `match_value`, `band`, `multiplier_bps`, `active` |
| `festival_surges` | `id`, `name`, `starts_on`, `ends_on`, `multiplier_bps`, `puja_type_id` null, `category_id` null, `active` |
| `invoices` | `id`, `booking_id` (unique), `number` (unique, `TP/2026-27/000123`, gapless per FY via a counter row), `storage_key`, `taxable_paise`, `gst_paise`, `cgst/sgst/igst`, `issued_at`, `emailed_at` |
| `outbox` | `id`, `topic`, `payload` jsonb, `created_at`, `available_at`, `processed_at`, `attempts`, `last_error` |
| `reconciliation_runs` | `id`, `started_at`, `finished_at`, `window_from`, `window_to`, `checked`, `mismatches` jsonb, `status` |

RLS enabled with no policies everywhere (deny-all for anon/authenticated). Indexes: `bookings (customer_id, created_at desc)`,
`bookings (status, scheduled_for)`, `bookings (pandit_id, scheduled_for) where pandit_id is not null and status in (...)`,
GiST on `location`, `payments (booking_id)`, `refunds (booking_id)`, `payment_webhook_events (processed_at) where processed_at is null`.
An **exclusion constraint** `bookings_no_pandit_overlap` (`pandit_id =` and `tstzrange(scheduled_for, scheduled_for + duration + buffer) &&`
for active statuses, via `btree_gist`) makes double-booking a pandit impossible at the database level, not just in code.

## Customer endpoints (auth required, `@RequirePhoneVerified()` where it creates a booking)

| Method + path | Notes |
|---|---|
| `GET /bookings/slots` | see above |
| `POST /bookings/quote` | body `{ pujaTypeId, mode, scheduledFor, addressId?, tier? }` → `Quote` (not stored). Cheap, throttled |
| `POST /bookings` | `Idempotency-Key` required. Body adds `{ familyMemberId?, sankalpName?, gotra?, language, notes? }`. Re-checks slot, stores quote, status `created` → `payment_pending`. Returns `BookingDetail` |
| `POST /bookings/:id/pay` | `Idempotency-Key` required. Creates/returns the Razorpay order → `{ orderId, keyId, amountPaise, currency, bookingCode, prefill }` |
| `POST /payments/verify` | `{ bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature }` → `BookingDetail` (optimistic confirm) |
| `GET /bookings?status=&cursor=&limit=` | own bookings, newest first |
| `GET /bookings/:id` | own booking (404 for anyone else, never 403) incl. `events[]` timeline, `payment`, `refunds[]`, `invoiceUrl` |
| `POST /bookings/:id/cancel` | `{ reason }` → `{ booking, refundPreview }`; applies the refund policy |
| `GET /bookings/:id/cancel-preview` | what a cancel would refund right now, without doing it |
| `GET /bookings/:id/invoice` | streams the PDF (owner only, private storage, short-lived) |

## Webhook (no auth, signature only)

`POST /webhooks/razorpay`: raw body, `x-razorpay-signature`, `x-razorpay-event-id`. 400 on a bad signature (nothing stored),
200 on accept or duplicate. Handles `payment.authorized`, `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`,
`order.paid`; unknown events are stored and acknowledged.

## Admin endpoints (`bookings.manage` permission; refunds above the threshold need `bookings.refund`; audited)

`GET /admin/bookings?status=&q=&from=&to=&cursor=`, `GET /admin/bookings/:id`, `POST /admin/bookings/:id/assign` `{ panditId }`
(only `confirmed`; checks the exclusion constraint, answers 409 `PANDIT_UNAVAILABLE`), `POST /admin/bookings/:id/cancel`,
`GET /admin/refunds?status=pending_approval`, `POST /admin/refunds/:id/approve|reject`, `POST /admin/bookings/:id/refund` (manual,
quality issue), `GET|PUT /admin/pricing/config` (new version on every save; activating clears `is_placeholder` only when the admin ticks
"confirmed by business"), `GET|PUT /admin/pricing/refund-policy`, CRUD for `city-bands` and `festival-surges`,
`GET /admin/payments/webhooks?status=failed`, `POST /admin/payments/webhooks/:id/replay`, `GET /admin/reconciliation/runs`,
`POST /admin/reconciliation/run`. New permissions `bookings.manage`, `bookings.refund`, `pricing.manage`.

## Cancellation and refund rules (policy values are config, defaults are placeholders)

| When cancelled | Refund (of amount captured) |
|---|---|
| `payment_pending` | none to refund; order is cancelled/expired |
| `confirmed` (no pandit yet), or > `freeCancelHoursBefore` before the slot | `beforeAssignmentBps` (default 10000 = full) |
| `pandit_assigned` | `afterAssignmentBps` (default placeholder) |
| `pandit_en_route` / `pandit_arrived` (after dispatch) | `afterDispatchBps` (default placeholder) |
| `in_progress` and later | `afterStartBps` = 0, unless an admin issues a quality refund |

Any refund > `adminApprovalAbovePaise` (₹5,000) lands in `pending_approval` and needs `bookings.refund`. Refund amount is
computed once and stored with `policy_snapshot`, so a later policy edit never changes it. Refunds never exceed
`amount_captured − already_refunded` (checked in SQL, not only in code). A refund call to Razorpay uses the refund row id as
idempotency key; `refund.processed` webhook flips it to `processed` and the booking to `refunded` when fully refunded.
A pandit-initiated cancellation after assignment is a Phase 6 concern (re-dispatch) and is not exposed here.

## Reconciliation (hourly BullMQ repeatable job + manual run)

Window = last 48 h. Compares provider payments/refunds (`listPayments`, `fetchRefund`) against `payments`/`refunds`/`bookings`.
Mismatch kinds: `captured_at_provider_not_in_db`, `db_captured_not_at_provider`, `amount_mismatch`, `booking_not_confirmed_but_paid`,
`refund_state_mismatch`, `webhook_unprocessed_over_10m`. Auto-fix only the safe one (apply a captured payment through
`applyCaptured`); everything else is stored in `reconciliation_runs.mismatches` and raised as a Sentry error + metric
`reconciliation_mismatches_total`. **Exit criterion = a run with `mismatches: []` after the test flows.**

## Types

```ts
type BookingStatus = 'created' | 'payment_pending' | 'confirmed' | 'pandit_assigned' | 'pandit_en_route'
  | 'pandit_arrived' | 'in_progress' | 'completed' | 'reviewed' | 'cancelled' | 'refunded' | 'failed';
interface QuoteLine { code: 'base'|'tier'|'urgency'|'time_of_day'|'festival'|'city_band'; labelEn: string; labelHi: string;
  amountPaise: number; meta?: Record<string, unknown> }
interface Quote { currency: 'INR'; lines: QuoteLine[]; totalPaise: number; taxablePaise: number; gstPaise: number; gstBps: number;
  configVersion: number; flags: string[]; expiresAt: string }
interface BookingSummary { id: string; code: string; status: BookingStatus; pujaType: { slug: string; nameEn: string; nameHi: string; imageUrl: string | null };
  mode: 'offline'|'online'; scheduledFor: string; durationMinutes: number; city: string; totalPaise: number; createdAt: string }
interface BookingDetail extends BookingSummary { address: { label: string; line1: string; line2: string | null; city: string; state: string; pincode: string } | null;
  familyMember: { id: string; name: string; relation: string } | null; sankalpName: string | null; gotra: string | null; language: string; tier: 'standard'|'senior';
  notes: string | null; quote: Quote; payment: { status: string; method: string | null; capturedAt: string | null } | null;
  refunds: { id: string; amountPaise: number; status: string; createdAt: string }[]; pandit: { firstName: string } | null;
  events: { event: string; fromStatus: string | null; toStatus: string; at: string; reason: string | null }[];
  canCancel: boolean; invoiceAvailable: boolean }
```
(The customer sees the pandit's first name only, and only from `pandit_assigned`; no phone, no surname: contact is Phase 6 in-app calling.)

## Error codes (all `{ error: { code, message, details? } }`)

`SLOT_UNAVAILABLE` 409, `QUOTE_EXPIRED` 409, `PUJA_NOT_BOOKABLE` 409 (draft or unpriced), `ADDRESS_NOT_SERVICEABLE` 422,
`LEAD_TIME_TOO_SHORT` 422, `INVALID_TRANSITION` 409, `PAYMENT_SIGNATURE_INVALID` 400, `PAYMENT_AMOUNT_MISMATCH` 409,
`ALREADY_PAID` 409, `NOT_CANCELLABLE` 409, `REFUND_EXCEEDS_CAPTURED` 409, `PANDIT_UNAVAILABLE` 409, `CONFIG_PLACEHOLDER` 503 (prod only),
`PAYMENTS_NOT_CONFIGURED` 503, `PHONE_NOT_VERIFIED` 403 (existing).

## Env (added in `env.schema.ts`; required in staging/prod, passed through `infra/docker-compose.yml`)

`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SELLER_LEGAL_NAME`, `SELLER_GSTIN`, `SELLER_ADDRESS`,
`SELLER_STATE`, `INVOICE_BUCKET` (private Supabase Storage bucket, created by the migration), `PAYMENTS_PROVIDER`
(`razorpay|fake`, `fake` only in dev), `BOOKING_PRICING_ALLOW_PLACEHOLDER` (dev/staging escape hatch, default true outside prod).
Frontend: `NEXT_PUBLIC_RAZORPAY_KEY_ID` is **not** needed (the key id comes in the order response).

## Test requirements (the exit criteria are tests, not hopes)

- Pricing: golden table cases per rule, rounding edges (₹0.5 boundaries), 200 generated inputs asserting `sum(lines) = total` and
  `taxable + gst = total`, monotonicity (a later config premium never lowers the price).
- State machine: exhaustive table test of every (status × event × role) → legal/illegal; no path reaches a state not in the diagram.
- Transitions: concurrency test (two simultaneous cancels / pay+cancel) leaves exactly one winner and one event; replay with same key is a no-op.
- Payments: signature vectors (valid/invalid/replayed), webhook dedupe, webhook before verify, verify before webhook, out-of-order
  (`captured` after `failed`), amount mismatch, duplicate delivery ×5 → one capture, dead-letter after retries.
- Refunds: matrix of policy × timing, cap enforced under concurrent refunds, approval threshold, double `refund.processed`.
- Overlap: DB exclusion constraint test on a throwaway schema (as the Phase 3/4 DB tests do).
- Reconciliation: seeded drifts of each kind are detected; a clean run is empty.
- Real-DB repository tests via `TEST_DATABASE_URL` in a throwaway schema, like earlier phases. Live migration is **not applied without the user's OK**.

## Frontend notes (5d)

Slice 5d (customer flow, my bookings, admin pages) was first built against this contract with the assumptions below. After 5a
landed, the frontend was aligned to the real backend (`dto/schemas.ts`, `pricing/config.ts`, `payments/`). Each assumption is
marked **matched backend** or **changed** (the frontend changed; the backend is authoritative).
`frontend/src/lib/api/bookings.ts` and `admin-bookings.ts` remain the single places to adjust.

1. **List envelopes:** **matched backend** for `GET /bookings`, `GET /admin/bookings` (`{ items, nextCursor }`), city bands and
   surges (`{ items }`) and the paths `/admin/pricing/city-bands`, `/admin/pricing/festival-surges` (`POST`, `PATCH /:id`,
   `DELETE /:id`, 204). **Changed:** admin list rows carry `customerId, panditId, cancelledBy, cancelReason` and no
   `customerName` / `panditName` (the UI shows a short id and the cancel reason). `GET /admin/refunds` is 5c and untouched.
2. **Fake provider:** **changed.** The fake `keyId` is `rzp_fake_dev_key` (not `fake`). `POST /payments/fake/capture` takes exactly
   one of `{ bookingId }` / `{ orderId }` (the frontend sends `{ bookingId }`) and returns `{ outcome, booking }`; there are no
   razorpay signature fields and no `/payments/verify` call in fake mode. `outcome` `confirmed` / `already_applied` is paid;
   `refund_queued` is shown as an error and the booking is dropped. `POST /payments/verify` is 5b (real Razorpay only).
3. **`QUOTE_EXPIRED`:** **changed.** It comes from `POST /bookings/:id/pay` with `details.quote`, and the backend stores the new
   price on the same booking. The frontend now keeps that booking (updating its quote and total), re-prices, returns to the
   review step and pays the same booking again with a fresh pay key (no second `POST /bookings`).
4. **Idempotency keys:** **matched backend** (one per create body, one per booking for `pay`, stable across retries; a failed request
   releases its key). `pay` is sent with body `{}`. The `IDEMPOTENCY_*` codes now have copy.
5. **Cancel preview:** **changed.** `GET /bookings/:id/cancel-preview` is `{ canCancel, refundPreview }` and `POST .../cancel` (customer
   and admin) is `{ booking, refundPreview }`, with `refundPreview = { amountPaise, percentBps, rule, capturedPaise,
   alreadyRefundedPaise, requiresApproval, policyVersion }`. The dialog uses these names, blocks confirming when `canCancel` is
   false, and still shows "you have not been charged" for `capturedPaise = 0`. The admin cancel shows the queued refund amount.
6. **Public refund-policy endpoint:** **changed (5c).** `GET /bookings/refund-policy` now exists; the review step's cancellation summary shows the
   percentages only when `isPlaceholder` is false (hours, before/after assignment, after dispatch, after start) and stays numberless while loading,
   on any error, or for a placeholder (`use-refund-policy.ts`, fails soft).
7. **Admin pricing:** **changed.** `GET|PUT /admin/pricing/config` and `/refund-policy` answer `{ active, history[] }` (`active` has
   `version, isActive, isPlaceholder, data, note, createdAt`; `history` rows have the same without `data`). `PUT` is `{ data,
   confirmedByBusiness, note? }` (**matched**) and every save is a new version that is a placeholder unless that save ticks
   `confirmedByBusiness`, so the tick is now offered on every save, with a warning when a confirmed version is edited without it.
   The generic editor stays, with backend-aware rules: `tiers` is fixed (tier name read-only, no add/remove), new urgency rules get
   a larger `maxLeadMinutes`, new time-of-day windows get a unique code and a free IST hour, plain numbers are whole numbers,
   window `startHour`/`endHour` are hours (not bps), refund policy includes `freeCancelHoursBefore`, and the backend's
   `{ path, message }` validation issues are listed. Multipliers are x1.00 to x3.00. City band create body is
   `{ matchType, matchValue, band, multiplierBps }` (no `active`), PATCH is `{ band?, multiplierBps?, active? }` (the match cannot
   change). Surge create body has no `active`; PATCH accepts all fields.
8. **Admin refunds:** **matched backend (5c).** `/admin/refunds` lists `GET /admin/refunds?status=&cursor=` (default `pending_approval`, a status filter
   with all seven statuses, "Load more" by `nextCursor`); approve sends `{}`, reject a non-empty `reason`; only `pending_approval` rows have buttons.
   The admin booking detail has a manual-refund form (`POST /admin/bookings/:id/refund`, `{ amountPaise, reason }`, 201, `Idempotency-Key` per
   body) for `bookings.refund` holders only, shown while captured minus live refunds is above zero (a hint from `payments[]` and `refunds[]`; the
   backend's `REFUND_EXCEEDS_CAPTURED` is authoritative), plus a refunds list. A 404/501 still shows the calm "not available on this server" note.
   Customer detail: `refunds[]` rows with en/hi status labels; the invoice is downloaded from `invoiceUrl` with the bearer token through the blob
   helper (falls back to `/bookings/<id>/invoice`); timeline labels for `refund_rejected` (status unchanged) and `refund_completed`.
9. **Admin assign:** **matched backend.** `panditId` is a `pandit_profiles.id`, which is `AdminPanditRow.id` from `GET /admin/pandits`
   (ID field fallback without `pandits.view`); bookings `from` / `to` are `YYYY-MM-DD`. `PANDIT_UNAVAILABLE` (409: overlap or not
   approved) and `PANDIT_NOT_FOUND` (404) have en + hi copy. **Changed:** admin detail adds `customerId, panditId, cancelledBy,
   cancelReason, payments[], adminEvents[]` (all shown) and the street lines come back as `[hidden]`, which the UI never renders.
10. **Error codes:** **changed.** Added (with en + hi copy): `PANDIT_NOT_FOUND`, `PAYMENT_NOT_FOUND`, `CITY_BAND_NOT_FOUND`,
    `CITY_BAND_EXISTS`, `FESTIVAL_SURGE_NOT_FOUND`, `BAD_REFERENCE`, `CONFIG_MISSING`, `IDEMPOTENCY_KEY_REQUIRED|INVALID|UNAVAILABLE|
    IN_FLIGHT|REUSED`. `BOOKING_NOT_FOUND` **matched**. `REFUND_NOT_FOUND`, `INVOICE_NOT_AVAILABLE`, `REFUND_EXCEEDS_CAPTURED`,
    `PAYMENT_SIGNATURE_INVALID` are 5b/5c and still assumed.
11. **Permissions:** **matched backend** (`bookings.manage`, `bookings.refund`, `pricing.manage` in both catalogues).
12. **Quote flags:** **changed.** The flag is `city_band_default` (set for the `default` or built-in band), not
    `unknown_city_default_band`; other flags are ignored. City bands have a third match type `default` (value `*`) that can be
    created, shown ("Default (any other place)") and edited. Festival surges are scoped to every puja, one puja or one category
    (never both) with a scope selector; the unused id is sent as `null`.
13. **Live status:** polling every 10 s while the booking is non-terminal and the tab is visible (**unchanged**); the Socket.IO
    upgrade is a TODO in `frontend/src/components/bookings/use-booking-poll.ts`.
14. **Hindi copy** for all new screens is AI-written and needs native review (**unchanged**), including the new error, pricing-field,
    city-band and surge strings.

- **Review fixes (frontend):** a capture that cannot confirm the booking (`/payments/verify` or fake capture `refund_queued`, 200 with a `payment_pending`/cancelled/failed booking) shows a calm refund notice (en + hi) in the pay step and on the booking page (`refund-notice.tsx`, never success); the manual refund sends one `Idempotency-Key` per attempt; `PUJA_NOT_BOOKABLE` has copy plus a way back to the puja; reconciliation kinds are not shown in the UI.

## Implementation notes (5a, backend, 2026-11-25)

Code: `backend/src/modules/bookings/` (pricing, state machine, slots, services, controllers, `BookingsRepository` with Drizzle and
in-memory implementations, `payments/` with the `PaymentProvider` interface and the dev-only `FakePaymentProvider`),
`backend/src/db/schema/bookings.ts`, `infra/supabase/migrations/0010_bookings.sql`.

**Not applied to the live database.** Pending in order: 0006, 0007, 0008, 0009, 0010. Everything below that goes beyond or
tightens the contract:

### Migration and schema
1. **One migration for all of Phase 5**: `0010_bookings.sql` also creates the 5b/5c tables (payments, refunds,
   payment_webhook_events, invoices, reconciliation_runs) and the private `invoices` bucket, plus `invoice_counters` (the gapless
   per-FY counter row) so later slices need no second migration. `staff_permissions` check widened with `bookings.manage`,
   `bookings.refund`, `pricing.manage`.
2. **Exclusion constraint** `bookings_no_pandit_overlap` applies while the status is one of the four pandit-active ones
   (`pandit_assigned`, `pandit_en_route`, `pandit_arrived`, `in_progress`). Its range is `[scheduled_for, scheduled_for + duration +
   buffer_minutes)`; `buffer_minutes` is a new column frozen at booking time (config `travelBufferMinutes`, default 45).
   `timestamptz + interval` is only STABLE, so the range comes from `booking_busy_range()`, declared IMMUTABLE (minutes only, no DST).
3. Extra integrity beyond the table in the contract: status/mode/tier/code/coordinate/duration checks; an offline booking needs
   coordinates; an active status needs a pandit and `created/payment_pending/confirmed/failed` must not have one;
   `booking_events` is **append-only** (trigger); a booking has **at most one open payment** (partial unique index); a refund trigger
   enforces `sum(refunds) <= captured` under a row lock on the payment (the cap is in SQL, as required); `outbox` has an optional
   `dedupe_key` (unique with the topic) so re-enqueuing an effect is a no-op; `pricing_config` / `refund_policy` allow only one
   active row (partial unique index) and bookings reference the config version that priced them.
4. `bookings.city/state/pincode` are **nullable** (an online booking may have no address); `customer_id` and `config_version` are
   `on delete restrict`; the address snapshot uses a new PII label `bookings.address_snapshot` (same AES-GCM envelope).
5. **`city_bands` has a third `match_type`, `default`** (value `*`, at most one active): this is the "unknown city" row, seeded
   neutral (band B, x1.00, so no invented uplift). Lookup order: longest pincode prefix, then exact city (case-insensitive), then the
   default row, then a built-in neutral band; the last two flag the quote `city_band_default`.
6. **Seeds are placeholders**: pricing config (GST 18 %, SAC 999799, min lead 120, quote TTL 15, slot step 30, 05:00-21:00, buffer 45,
   senior +20 %, urgency <= 6 h +15 % and <= 24 h +5 %, early morning +5 %, late night +15 %) and refund policy (free > 24 h before,
   100 / 75 / 25 / 0 %, approval above 5000.00) are all `is_placeholder = true`. **Every number except the contract's own defaults
   (18 %, 120 min, 15 min, 30 min, 05:00-21:00, 45 min, 100 %, 0 %, 5000.00) is invented** and must be replaced by the business.

### Pricing and config
7. `pricing_config.data` shape (zod, `pricing/config.ts`, strict): `gstBps, sacCode, minLeadMinutes, quoteTtlMinutes,
   slotStepMinutes, dayStart, dayEnd, travelBufferMinutes, tiers[{tier, premiumBps}] (standard must be 0), urgencyRules[{maxLeadMinutes,
   premiumBps}] (strictly increasing), timeOfDayWindows[{code, startHour, endHour, premiumBps}]` (hours are IST, `endHour <= startHour`
   wraps midnight, no overlaps). Refund policy data adds `freeCancelHoursBefore` to the contract's fields and requires
   `afterStart <= afterDispatch <= afterAssignment <= beforeAssignment`. Multipliers are 1.00-3.00, premiums 0-100 %.
8. A quote lists `tier`, `urgency`, `time_of_day`, `festival`, `city_band` lines **only when the amount is above zero** (`base` always).
   Line `meta` carries the reason (tier, window code, surge id, band and how it matched). Labels are static in code; **the Hindi
   labels are first-draft and need review**. Online skips tier and city band; the tier requested for an online booking is stored as `standard`.
9. Each festival surge is scoped to all pujas, one puja type or one category (never both); the highest applicable surge by IST date wins.

### Slots and creation
10. `GET /bookings/slots` needs `addressId` for `mode=offline` (400 otherwise). Candidate starts run from `dayStart` up to but not
    including `dayEnd`; the pandit's weekly window (covering `[start - buffer, end]`) decides whether the puja fits. The busy test uses
    the same range as the DB constraint, so "available" never contradicts the constraint at assign time.
11. **Capacity tightening** (the contract only checks pandit-specific bookings): bookings with **no pandit yet** that hold capacity
    (`confirmed`, plus unexpired `payment_pending`) for the same puja and the same city (online: other online bookings) overlapping the
    slot also consume a free pandit. Without it two customers could both buy the last pandit's slot. It is a heuristic (an unassigned
    booking may in the end go to a different pandit), refined by Phase 6 matching. When payment is applied only `confirmed` bookings compete.
12. `POST /bookings` inserts the booking **directly in `payment_pending`** with its two events (`create`, `request_payment`) and the
    `booking.expire-quote` timer row in the outbox, in one transaction taken under an advisory lock per IST slot day; the capacity check
    runs inside that lock. 422 `ADDRESS_NOT_SERVICEABLE` has `details.reason` = `no_coordinates` (address has no map pin) or
    `no_pandit_in_area` (no approved pandit lists the puja and covers the address at any time); otherwise a taken slot is 409 `SLOT_UNAVAILABLE`.
    `sankalpName` / `gotra` default from the chosen family member. `scheduledFor` may be at most 180 days ahead.
13. `CONFIG_PLACEHOLDER` (503) is enforced **only when `APP_ENV=prod` and `BOOKING_PRICING_ALLOW_PLACEHOLDER` is not true**, at
    booking creation and at `pay`; quotes are never refused. It looks at both the active pricing config and the active refund policy.
14. `BookingSummary.city` is `''` for an online booking without an address.

### State machine and payments
15. Events (`state-machine.ts`): `create, request_payment, payment_captured, payment_failed, quote_expired, slot_lost, cancel,
    assign_pandit, unassign_pandit, pandit_depart, pandit_arrive, start, complete, review, refund_completed`. New relative to the
    diagram: `slot_lost` (payment_pending -> cancelled, system: money arrived but the slot was gone; a full refund is queued) and
    `unassign_pandit` (pandit_assigned -> confirmed, admin; Phase 6 re-dispatch). Cancel is possible from `payment_pending`,
    `confirmed` and the three pre-start pandit states, for customers and admins; **nobody can cancel once `in_progress`** (409
    `NOT_CANCELLABLE`, refund preview rule `after_start`).
16. `PaymentsService.applyCaptured` (built in 5a for the fake provider, reused by 5b) is idempotent: capture marking, then (a) amount
    differing from the booking total confirms nothing (409 `PAYMENT_AMOUNT_MISMATCH`, outbox `payment.amount-mismatch`); (b) booking
    already cancelled/failed -> outbox `refund.process` and outcome `refund_queued`; (c) the slot recheck fails -> `slot_lost` + queued
    full refund + 409 `SLOT_UNAVAILABLE`; (d) otherwise `payment_captured` (key `payment-captured:<paymentId>`). Five duplicate deliveries
    give one capture and one event.
17. `POST /bookings/:id/pay` (idempotency key required) returns `{ orderId, keyId, amountPaise, currency, bookingCode, prefill:
    { name, email, contact } }`; a retry returns the same order. An expired quote is re-priced **and stored on the booking** (stale open
    order marked failed) before the 409 `QUOTE_EXPIRED` (`details.quote`), so the next `pay` uses the new price. Paid bookings: 409
    `ALREADY_PAID`; other non-payable statuses: 409 `INVALID_TRANSITION`.
18. `POST /payments/fake/capture` body `{ bookingId }` or `{ orderId }` (exactly one) -> `{ outcome, booking }`; owner only; **404 with
    any provider other than fake**. `PAYMENTS_PROVIDER=fake` is rejected by env validation unless `APP_ENV=dev` and `NODE_ENV` is not
    production, and `createPaymentProvider` throws as a second lock. With `PAYMENTS_PROVIDER=razorpay` the 5a build uses
    `NotConfiguredPaymentProvider` (503 `PAYMENTS_NOT_CONFIGURED`); `POST /payments/verify` and the webhook are **5b, not built**.
19. Cancel (5a): `POST /bookings/:id/cancel` -> `{ booking: BookingDetail, refundPreview }`; `GET /bookings/:id/cancel-preview` ->
    `{ canCancel, refundPreview }`. `refundPreview = { amountPaise, percentBps, rule: none | before_assignment | after_assignment |
    after_dispatch | after_start, capturedPaise, alreadyRefundedPaise, requiresApproval, policyVersion }`. It is computed from the booking row
    as locked, stored in the cancel event's `meta`, and queued as outbox topic `refund.process` (dedupe `refund:cancel:<bookingId>`)
    when above zero. **No gateway call, no `refunds` row**: execution, approval and `REFUND_EXCEEDS_CAPTURED` are 5c.
    `invoiceAvailable` is always false and `refunds` is empty until 5c. **Superseded by 5c (items 41-48): the refund row is now created with the
    cancellation and executed by a worker; `refunds`, `invoiceAvailable` and `invoiceUrl` are filled.**

### Admin
20. Routes built: `GET /admin/bookings` (status, code prefix `q`, slot-date `from`/`to` inclusive, cursor), `GET /admin/bookings/:id`,
    `POST /admin/bookings/:id/assign`, `POST /admin/bookings/:id/cancel`, `GET|PUT /admin/pricing/config`, `GET|PUT /admin/pricing/refund-policy`,
    `GET|POST|PATCH|DELETE /admin/pricing/city-bands[/:id]`, `.../festival-surges[/:id]`. Not built (5c): refunds, webhooks admin, reconciliation.
    Admin bookings need `bookings.manage`, pricing needs `pricing.manage`; `bookings.refund` is registered but unused until 5c.
21. Admin list items add `customerId, panditId, cancelledBy, cancelReason`; admin detail adds `payments[]` and `adminEvents[]` (actor role
    and id, meta). **The street address lines are replaced by `[hidden]` in admin views** (city, state, pincode stay): least privilege until a pandit needs them.
22. PUT bodies are `{ data, confirmedByBusiness: boolean, note? }` and answer `{ active, history[] }`. **Every save is a new version**, a
    placeholder unless that save ticks `confirmedByBusiness` (even if the previous version was confirmed). Admin writes commit their audit row in
    the same transaction as the change (`bookings.assign`, `bookings.cancel`, `pricing.config.update`, `pricing.refund_policy.update`,
    `pricing.city_band.*`, `pricing.festival_surge.*`); surge audit rows use `title`, not `name` (the redactor blanks `name*` keys).
    A pandit who is not `approved` is 409 `PANDIT_UNAVAILABLE`; an unknown one 404 `PANDIT_NOT_FOUND`.

### Env (see backend/README.md)
23. New: `PAYMENTS_PROVIDER`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SELLER_LEGAL_NAME`, `SELLER_GSTIN` (shape
    validated), `SELLER_ADDRESS`, `SELLER_STATE`, `INVOICE_BUCKET` (default `invoices`), `BOOKING_PRICING_ALLOW_PLACEHOLDER`. The Razorpay and
    seller variables are **required in staging/prod** (and use `${VAR:?...}` in `infra/docker-compose.yml`, so a staging/prod stack does not start until
    they are set); optional in dev.

### Tests and what is not verified
24. Unit specs for pricing (golden cases, 0.5 paisa edges, 200 generated inputs, monotonicity), config schema, refund matrix, the exhaustive
    status x event x role table, transitions (idempotent replay, concurrent cancels, rollback), slots (pure + Redis cache), every service,
    the payment provider and env guards; `test/bookings.e2e-spec.ts` (customer and admin journeys over HTTP, production wiring);
    `test/bookings-db.e2e-spec.ts` (opt-in, `TEST_DATABASE_URL`, throwaway schema).
25. **Not verified against a real Postgres + PostGIS**: no `TEST_DATABASE_URL` was available, so `bookings-db.e2e-spec.ts` was never run as
    shipped. The migration and the Drizzle repository were exercised once against an in-process Postgres (PGlite, with stub PostGIS functions and
    a single connection): all constraints, the exclusion constraint (including the buffer edges), triggers, seeds, re-run safety and the repository
    queries passed. Still unproven: the real `ST_DWithin` radius query, true multi-connection concurrency (row locks, advisory locks, the cap
    trigger under parallel inserts) and the Supabase `invoices` bucket insert.

## Implementation notes (5b, backend, 2026-11-27)

Code: `backend/src/modules/bookings/payments/` (`razorpay.provider.ts`, `payment-webhook.service.ts` = intake,
`payment-webhook.processor.ts` = processing, `payments.controller.ts` = verify, `webhooks.controller.ts`,
`admin-payments.*`, `refund-event-handler.ts`), `backend/src/queue/` (JobQueue, BullMQ, InlineQueue), `backend/src/workers/`
(outbox drainer, expiry handlers, `WorkerRunner`, split-process `main.ts`). **No new migration**: `payment_webhook_events`, `outbox`,
`payments`, `refunds` from 0010 were enough. Still not applied to the live database.

### Routes and behaviour
26. `POST /payments/verify` (auth, owner, 20/min): checkout signature (400 `PAYMENT_SIGNATURE_INVALID`), booking owned (404
    `BOOKING_NOT_FOUND`), order belongs to that booking (404 `PAYMENT_NOT_FOUND`), payment fetched from the gateway and its order id
    compared (502 `PAYMENT_PROVIDER_ERROR` if foreign), then `PaymentsService.applyProviderCapture` -> `applyCaptured`. Gateway status
    `authorized` only marks the row authorized and returns the booking still `payment_pending`; `created`/`failed` change nothing.
    Returns `BookingDetail`. Works with the fake provider too (its `fetchPayment` exists).
27. `applyProviderCapture` compares the amount the GATEWAY reports with the amount we asked for: a difference confirms nothing, writes
    outbox `payment.amount-mismatch` (raised to Sentry by the drainer) and answers 409 `PAYMENT_AMOUNT_MISMATCH`.
28. `POST /webhooks/razorpay`: raw `Buffer` body from a parser mounted for that path only (`webhook.middleware.ts`, 256 KB, any content
    type, 413 `WEBHOOK_TOO_LARGE`). Order: HMAC over the raw bytes (400 `WEBHOOK_SIGNATURE_INVALID`, nothing stored) -> envelope parse (400
    `WEBHOOK_PAYLOAD_INVALID`) -> insert by event id -> enqueue -> 200 `{ status: 'accepted' | 'duplicate' }`. No event id header: the id
    is `sha256-<hex of body>`. A duplicate of an event that is still unprocessed (not dead) is **re-enqueued** (job id dedupes), so a first
    delivery whose enqueue failed (we answered 500) recovers on Razorpay's retry. Throttle: `@Throttle` 600 per minute per IP replaces
    the global default for this route (exempt from the small default, still bounded; tested).
29. **The stored payload is minimised** before insert (whitelisted scalar fields of the payment/refund/order entities; no email, phone,
    UPI id, card summary or notes): `{ event, createdAt?, payment?, refund?, order? }`. `payments.raw` holds
    `{ provider, source: verify|webhook|reconcile, method }` only.
30. Admin: `GET /admin/payments/webhooks?status=pending|failed|dead&cursor=&limit=` -> `{ items[{ eventId, eventType, status
    (pending|failed|dead|processed), receivedAt, processedAt, attempts, lastError, deadLetteredAt }], nextCursor }` (no payload) and
    `POST /admin/payments/webhooks/:id/replay` -> `{ before, after }` (resets the row, enqueues with a fresh job id). `bookings.manage`;
    audited by the interceptor as `payments.webhook.replay` (`targetType` `payment_webhook_event`, `targetId` = event id). `:id` is the
    Razorpay event id (not a UUID), validated as `[A-Za-z0-9_.-]{1,100}`; unknown -> 404 `WEBHOOK_EVENT_NOT_FOUND`.
31. New error codes: `PAYMENT_PROVIDER_ERROR` 502, `PAYMENT_PROVIDER_UNAVAILABLE` 503, `WEBHOOK_SIGNATURE_INVALID` 400,
    `WEBHOOK_PAYLOAD_INVALID` 400, `WEBHOOK_TOO_LARGE` 413, `WEBHOOK_EVENT_NOT_FOUND` 404 (plus the contract's `PAYMENT_SIGNATURE_INVALID`).

### Event handling (processor: `PaymentWebhookProcessor`)

| Event | Effect |
|---|---|
| `payment.authorized` | `created -> authorized`; never revives a `failed` row (it would collide with the one-open-payment index), never undoes a capture |
| `payment.failed` | `created/authorized/failed -> failed` + code/reason; ignored after capture (note `ignored_after_capture`). **The booking is NOT failed**: a failed attempt can be retried inside the same Razorpay order |
| `payment.captured`, `order.paid` | `applyProviderCapture` (idempotent). If the payment entity does not say `captured`, the payment is fetched from the API. Works after `failed` (the row may be captured from `failed`) |
| `refund.processed` | `refunds` row with that provider id -> `processed` (also from `failed`), then `RefundEventRegistry.dispatch` |
| `refund.failed` | row -> `failed` only from approved/processing (never downgrades `processed`), then dispatch |
| anything else | stored, acknowledged, marked processed with note `unhandled_event_type` |

Unknown order/refund -> processed with note `unknown_order` / `unknown_refund` (acknowledged, no retry). `PAYMENT_AMOUNT_MISMATCH` and
`SLOT_UNAVAILABLE` are **final business outcomes** (the effect is already recorded in the outbox / booking state): the event is marked
processed with the code in `last_error`, not retried. Every other error retries (8 tries, exponential from 15 s); the 8th failure stamps
`dead_lettered_at`, increments `payment_webhook_dead_lettered_total` and captures to Sentry.

### Decisions and deviations
32. **Repository changes** (both implementations): `markPaymentCaptured` now also accepts a `failed` payment (out-of-order); new
    `markPaymentAuthorized`, `markPaymentFailed`, `findPaymentByProviderPaymentId`, `applyProviderRefundOutcome`, `drainOutbox`,
    `outboxStats`, webhook-event methods; `OutboxRecord` gained `attempts`, `lastError`.
33. **Duplicate payment**: if a booking is already confirmed and a *different* payment of it is freshly captured (customer paid the old and
    the new order), `applyCaptured` queues a full refund (`refund.process`, rule `duplicate_payment`, dedupe `refund:duplicate:<paymentId>`)
    and answers `refund_queued`. This is new behaviour beyond 5a's "already_applied".
34. **`booking.expire-quote` really fails the booking** (`quote_expired`, state-machine event, system actor) when the timer fires and the
    quote is still expired, then queues outbox `payment.expire-order` which closes the open order row (`failed`, `ORDER_EXPIRED`). Consequence
    to decide on: 5a's "pay after expiry re-prices and answers 409 `QUOTE_EXPIRED`" is now only reachable in the few seconds before the drainer
    runs; afterwards `pay` answers 409 `INVALID_TRANSITION` and the customer must book again. If the business wants a grace period, add it
    to the timer (`availableAt`) in `createBooking`, not in the handler. A repriced booking gets a **new** timer at its new expiry (the
    original 5a row would otherwise have failed it early). A capture arriving after expiry is not lost: `applyCaptured` queues the full refund.
    **Superseded in 5c (item 45):** the timer now has a 10 minute grace period and skips a booking with a payment in flight, so the
    "few seconds" window above is now ten minutes and a mid-payment customer is no longer failed.
35. **Outbox drainer owns only some topics** and selects only those (`workers/outbox-topics.ts`): `booking.expire-quote`, `payment.expire-order`,
    `payment.amount-mismatch`. Not implemented, left unprocessed on purpose (and logged at start): `refund.process`, `invoice.generate`,
    `booking.confirmed`, `booking.cancelled`, `booking.pandit_assigned`. *(5c now owns all of them except `booking.pandit_assigned`.)* They never block owned topics. Retry of a failing row: `attempts`,
    `last_error`, `available_at` pushed out by 30 s doubling to 1 h. Timer rows become queue jobs with job id `outbox-<row id>`.
36. **`WORKERS_ENABLED` defaults to `true` in every environment** (not only dev): a single-process deployment must process payments without
    extra setup. Split: API replicas `WORKERS_ENABLED=false` + `npm run start:worker`. Added `QUEUE_CONCURRENCY` (5) and
    `OUTBOX_POLL_INTERVAL_MS` (5000). The interval drainer is skipped when `DATABASE_URL` is unset (dev).
37. **No SDK**: `fetch` + Basic auth; 10 s timeout, 2 retries (GET and refund only; refund carries `X-Refund-Idempotency` = refund row id and
    `receipt`). `createOrder` never retries; after an ambiguous failure it looks up `GET /orders?receipt=` once and reuses an unpaid order with the
    same amount. `ProviderPayment.status` gained `created`; a refunded payment reports `captured`. `fetchOrder` exists on `RazorpayProvider` only.
    `POST /orders` now also sends `notes: { bookingCode }`. **Razorpay auto-capture must be enabled in the dashboard** (no capture call exists).
38. **Queue**: `JobQueue.add/process/start/close` (`queue/job-queue.ts`); `JobContext.isFinalAttempt` is how a handler dead-letters. BullMQ uses
    its own connections built from `REDIS_URL` (`maxRetriesPerRequest: null`), prefix `bull:<APP_ENV>`, job ids with `:` replaced by `-`,
    completed jobs kept 1 h, failed 7 days. `InlineQueue` is dev-only (factory throws outside `APP_ENV=dev`).

### Tests and what is not verified
39. Counts at the end of 5b: 85 unit files / 1953 tests; `npm run test:e2e` 9 files run (167 tests), 11 opt-in files skipped (live/DB).
    New: `razorpay.provider.spec.ts` (signature vectors incl. tampered/swapped/replayed, webhook HMAC, mocked fetch for retry/4xx/timeout/ambiguous
    create, local HTTP stub for the happy paths), `razorpay-flow.spec.ts` (verify, intake, dedupe x5, webhook before/after verify, out-of-order,
    amount mismatch, refund events, retries to dead letter, replay), `workers.spec.ts` (drainer, expiry, skip-locked semantics in memory, runner),
    `queue/*.spec.ts`, `admin-payments.service.spec.ts`, `test/payments.e2e-spec.ts` (production wiring over HTTP with the stub), env specs.
40. **NOT verified, be explicit**: nothing touched the real Razorpay API (no keys), so the real request/response shapes (order, payment list,
    refund, the `X-Refund-Idempotency` header, webhook envelope field names, whether `payment.created_at` is acceptable as `capturedAt`) are from
    Razorpay's documentation, not observed. **Nothing ran against a real Redis**: BullMQ is mocked in unit tests; delays, retries, job-id
    de-duplication and the worker loop are BullMQ's behaviour taken on trust, and the in-process `InlineQueue` is what the e2e exercised.
    The Drizzle queries for 5b (status filters, cursor, `drainOutbox`, `outboxStats`, refund outcome, captured-after-failed) were run once on an
    in-process Postgres (PGlite, hand-made tables without FKs/triggers, then removed); `for update skip locked` under two real connections and the
    triggers are covered only by the new opt-in blocks in `test/bookings-db.e2e-spec.ts`, **which were not run** (no `TEST_DATABASE_URL`).
    The standalone worker entry (`dist/workers/main.js`) was started once in dev and reached "workers started", but never against Redis.

### For slice 5c
- Implement `RefundEventHandler` (`payments/refund-event-handler.ts`) and provide it under `REFUND_EVENT_HANDLERS`; it receives
  `{ kind, eventId, providerRefundId, providerPaymentId, amountPaise, refundId|null, changed }` after the row was updated.
- Add `refund.process` (and `invoice.generate`, notifications) to `HANDLED_OUTBOX_TOPICS` with a dispatcher in `OutboxDrainer.dispatch` and a job
  registered in `WorkerRunner.register()`; the queue (`JOB_QUEUE`) and `RazorpayProvider.refund/fetchRefund/listPayments` are ready and tested.
  `refund.process` payloads already carry `{ bookingId, paymentId, amountPaise, percentBps, rule, requiresApproval, trigger }`; rules in use:
  `before_assignment|after_assignment|after_dispatch|late_capture|slot_lost|duplicate_payment`.
- Reconciliation can call `PaymentsService.applyProviderCapture(payment, observed, 'reconcile')` for the one safe auto-fix; `RazorpayProvider.listPayments`
  returns payments by creation time in `[from, to)`. `payments.status` refunded/partially_refunded and booking `refunded` are NOT updated by 5b.
- Cancelling a `payment_pending` booking does not close its Razorpay order row yet (`booking.cancelled` is unhandled); `expireOrder` can be reused.

## Implementation notes (5c, backend, 2026-11-27)

Code: `backend/src/modules/bookings/refunds/` (`refund-processor`, `refund-completion` = the `RefundEventHandler`, `admin-refunds`, controllers),
`invoices/` (`gst.ts`, `invoice-pdf.ts`, `invoice-storage.ts`, `invoice.service.ts`), `email/` (`EmailSender`, ZeptoMail, `BookingMailer`),
`reconciliation/` (`reconcile.ts` pure, `reconciliation.service.ts`, controller), `backend/src/workers/ops.handlers.ts`. **No new migration**
(everything needed is in 0010). Still not applied to the live database. New dependency: `pdfkit` (+ `@types/pdfkit`).

### Refunds
41. **Created with the state change.** `BookingTransitions.apply` got an `afterApply(tx, before, after, event)` hook that runs inside the same
    transaction; cancel inserts the `refunds` row there (`BookingTx.insertRefund`), so a cancel and its refund commit or roll back together. The
    `refund.process` outbox row (payload `{ refundId, bookingId }`, dedupe `refund:<idempotency key>`, so `refund:cancel:<bookingId>` as in 5a)
    is written with the row when it is `requested`; on approval the same key is enqueued. A refund of 0 creates no row. Keys: `cancel:<bookingId>`,
    `slot_lost:<bookingId>` (created in the `slot_lost` transaction), `duplicate:<paymentId>`, `late_capture:<paymentId>`, `manual:<uuid>`.
    Creating a refund selects by key first (the cap trigger runs before the unique check and would count an idempotent retry twice); two
    identical requests racing return the winner's row.
42. **System refunds skip approval** (late capture, duplicate payment, slot lost): they return money that bought nothing, so they are full amount
    and `requested` whatever the threshold. The contract's "any refund > threshold needs approval" applies to cancellation and manual refunds.
    `applyCaptured` changed accordingly: the 5b "queue an outbox intent" became "create the refund row". Two corrections: a late capture is only
    refunded when the booking was never confirmed and has no refund of that payment yet (a replayed capture of a confirmed-then-cancelled booking
    would otherwise refund it twice); a duplicate payment is the one that did NOT confirm the booking (read from the `payment_captured` event), not
    "the later timestamp" (the gateway's timestamps are whole seconds and tie).
43. **Execution** (`RefundProcessor`, job `refund.process`, 6 tries, 30 s doubling): claim -> `processing`, gateway call with the refund row id
    as idempotency key (`X-Refund-Idempotency` + `receipt`), provider id stored. Gateway answer `processed` is finalised at once (the webhook
    then finds nothing to change); `pending` waits for the webhook; `failed` marks the row failed. A gateway 4xx (except `AUTH_FAILED`, which is
    our keys and retries) or the last failed try ends as `failed` with `policy_snapshot.failure = { code, message, at }`, Sentry and
    `refunds_failed_total`. `refund.processed` / `refund.failed` webhooks reach `RefundCompletion` through `REFUND_EVENT_HANDLERS`. A
    `refund.processed` that arrives before we stored the provider id is acknowledged as `unknown_refund` (5b) and healed by the poll below.
    `refund.poll-stuck` (repeatable, every 5 min): refunds `processing` for over 15 minutes are fetched from the gateway (id known) or executed
    again (id unknown; the gateway de-duplicates).
44. **Completion** (`RefundCompletion`, idempotent): the payment becomes `partially_refunded` / `refunded` from the sum of processed refunds of
    that payment; the booking gets `refund_completed` (system, key `refund-completed:<bookingId>`) only when the sum of processed refunds equals
    everything captured on the booking AND the state machine allows it from the current status (a fully refunded `confirmed` booking stays
    `confirmed`). `refund.processed.email` is queued once per refund (dedupe). `refunds_processed_total` moves only when the row changed.
    `paymentSummary` now picks the payment that still holds money and counts refunds **per payment** (a fully refunded duplicate no longer hides the
    one still captured, and the cap is per payment like the trigger).
45. **Quote grace** (`QUOTE_EXPIRY_GRACE_MINUTES = 10`, `constants.ts`): the timer is `quote_expires_at + 10 min` (creation and re-price); the
    user-facing `quote_expires_at` is unchanged. At the timer: before `expires + grace` -> reschedule; an order `authorized`, or an open order
    whose gateway payment is `authorized`/`captured` (a gateway error counts as in flight, "unknown payment" does not) -> look again in 10 min
    (dedupe `expire-quote:<id>:recheck:<time>`), until a hard cap of 2 h after expiry (`QUOTE_EXPIRY_HARD_CAP_MINUTES`); otherwise fail as in 5b.
    Consequence: `POST /bookings/:id/pay` after expiry now answers 409 `QUOTE_EXPIRED` (re-priced) for ten more minutes instead of a few seconds.
    `BookingExpiryHandlers` now takes the `PaymentProvider`.
    Also new: `booking.cancelled` is handled (closes the booking's open order row), closing the 5b gap.
46. **Admin routes** (`bookings.refund`): `GET /admin/refunds?status=&cursor=&limit=` -> `{ items[{ id, bookingId, bookingCode, amountPaise, reason,
    status, policySnapshot, createdAt }], nextCursor }`; `POST /admin/refunds/:id/approve` (`{}`), `.../reject` (`{ reason }`) -> the same item shape;
    `POST /admin/bookings/:id/refund` (`{ amountPaise, reason }`, 201, `@Idempotent()` optional key). Errors: 404 `REFUND_NOT_FOUND`, 409
    `REFUND_NOT_PENDING`, 409 `REFUND_EXCEEDS_CAPTURED` (checked up front against captured minus refunded, and by the SQL trigger under
    concurrency, mapped from its `refunds_cap_check` violation), 409 `NOTHING_TO_REFUND`. The approver is recorded in `approved_by`; the requester may
    approve their own manual refund (no separation of duties yet: a product decision). Rejecting appends `refund_rejected` (from = to = current status) to
    the booking events, so the customer's timeline shows it. All audited in the same transaction (`refunds.approve|reject|manual_create`).
47. **Public policy**: `GET /bookings/refund-policy` (`@Public`, `Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=600`)
    -> `{ freeCancelHoursBefore, beforeAssignmentBps, afterAssignmentBps, afterDispatchBps, afterStartBps, isPlaceholder }`. Its controller is
    registered before `BookingsController` so `:id` does not capture it.
48. **View**: `BookingDetail.refunds[]` (id, amountPaise, status, createdAt) is filled, `invoiceAvailable` = an invoice row exists, **new field
    `invoiceUrl`** = `/bookings/<id>/invoice` (relative to the API base) or null; `canCancel` is unchanged (`isCancellable(status)`).

### Reconciliation
49. `reconcile.ts` is pure (`compare(input) -> { checked, findings[{ mismatch, fix }] }`). Rules: provider `captured` payment with no row for its order ->
    `captured_at_provider_not_in_db` (not fixable: it may be another product on the same account, but it is raised every run); with a not-yet-captured
    row of equal amount -> same kind, fixable (`applyProviderCapture(..., 'reconcile')`); differing amount -> `amount_mismatch`; our captured payment
    (captured in the window, same provider) missing or not `captured` at the gateway -> `db_captured_not_at_provider`; money held and booking
    `payment_pending`, or `failed` with no refund of that payment -> `booking_not_confirmed_but_paid` (fixable via `applyCaptured`, which also queues the
    late-capture refund); a cancelled booking with no refund row is NOT drift (0 % policy); refund state vs the gateway's (`fetchRefund`, at most 200
    per run), `processing` for over 1 h with no gateway id, and payment status vs settled refunds (ignoring refunds settled in the last 10 min) ->
    `refund_state_mismatch`; unprocessed webhooks older than 10 min (dead ones too) -> `webhook_unprocessed_over_10m`.
50. Only the two fixable kinds are repaired, by replaying the idempotent capture, never by writing rows. Repaired drift is **not** stored in
    `mismatches` (that holds the unresolved only, so `mismatches: []` stays the exit criterion); it is logged, counted
    (`reconciliation_fixed_total{kind}`), returned as `autoFixed` by the manual run (null in the list) and visible in the payment's `raw.source = reconcile`.
    A refused repair stays unresolved with `detail.fixError`. A gateway outage marks the run `failed`, Sentry-captures and rethrows.
    Unresolved drift: `reconciliation_mismatches_total{kind}` + one Sentry error per run.
51. Schedule: `reconcile.hourly` and `refund.poll-stuck` through the new `JobQueue.repeat(name, everyMs)` (BullMQ `upsertJobScheduler`, idempotent across
    replicas; an interval on `InlineQueue`). Reconciliation is on by default outside dev and off in dev unless `RECONCILIATION_ENABLED=true`.
    `POST /admin/reconciliation/run` (3 per minute) and `GET /admin/reconciliation/runs?limit=` -> `{ items[run] }` need `bookings.manage`; the run is audited.
    The window is the last 48 h; the gateway's list is paged by `listPayments` (a window over its page limit throws and fails the run).

### Invoices and email
52. **Invoice** (`invoice.generate` job, 6 tries): only for a confirmed booking. `BookingsRepository.issueInvoice` does everything in ONE transaction:
    return the existing invoice, else take the per-fiscal-year counter (an advisory lock + upsert), call `produce(number)` (render + upload) and insert the
    row; if `produce` throws the counter bump rolls back, so numbers stay gapless (the PDF upload happens while the transaction, and the numbering lock,
    is open: fine at this volume, a bottleneck at hundreds per second). Number `TP/<FY>/<6 digits>`, FY April-March on the IST date of issue. Upload
    uses `x-upsert: true` so a retry overwrites its own orphan. Idempotent: regenerating returns `exists`.
53. **GST split**: uses the stored quote's `taxablePaise`/`gstPaise` (the price the customer saw). CGST = floor(GST / 2), SGST = the rest (the odd paisa),
    when the booking's address state equals `SELLER_STATE` (case and spacing ignored); IGST otherwise. An online booking with no address uses the
    customer's default (else first) address state; if none exists the supply is IGST. SAC and the line items come from the active pricing config /
    the stored quote (the SAC of the **current** config, not the booking's config version). Staging/prod refuse to issue without `SELLER_*`
    (503 `INVOICE_SELLER_NOT_CONFIGURED`, the job retries); dev prints a clearly marked placeholder seller. Without invoice storage dev logs and skips,
    staging/prod throw 503 `STORAGE_NOT_CONFIGURED`. PDF: English only, `pdfkit` with Helvetica (no rupee glyph, so "INR 1,000.00", Indian grouping,
    paise precision), the invoice number also in the PDF Info title.
54. `GET /bookings/:id/invoice` streams the PDF (`application/pdf`, `Content-Disposition: attachment`, `Cache-Control: private, no-store`); someone else's
    booking is 404 `BOOKING_NOT_FOUND`, no invoice (or a missing object) is 404 `INVOICE_NOT_AVAILABLE`. Storage read is `GET
    /storage/v1/object/authenticated/<bucket>/<key>` with the service role key (`SupabaseInvoiceStorage`).
55. **Email**: `EmailSender` (`send({ to, subject, text, html?, attachments? })`), `ZeptoMailEmailSender` (POST `ZEPTOMAIL_API_URL`, `Authorization:
    Zoho-enczapikey <token>`, base64 attachments; errors carry the status only, never the address or token) and `LoggingEmailSender` (dev, logs the subject
    only). **`ZEPTOMAIL_TOKEN` and `ZEPTOMAIL_FROM_ADDRESS` are required in staging/prod** (my judgement: a silently dropped GST invoice email is worse than a
    stack that refuses to start; compose uses `${VAR:?}`), optional in dev; `ZEPTOMAIL_FROM_NAME` (default `Tredeva Puja`), `ZEPTOMAIL_API_URL` (default the India
    endpoint), `RECONCILIATION_ENABLED` are new env too. Topics: `booking.confirmed`, `invoice.email` (PDF attached, `emailed_at` stamped, re-run is a
    no-op), `refund.processed.email`. Every message is English + Hindi (Hindi is a first draft, needs native review) and holds only the booking code,
    puja, date, amount or invoice number. A customer with no email on file is skipped.
56. **Outbox**: `HANDLED_OUTBOX_TOPICS` now also holds `refund.process`, `invoice.generate`, `invoice.email`, `booking.confirmed`, `refund.processed.email`,
    `booking.cancelled`; only `booking.pandit_assigned` remains unimplemented (Phase 6). Each becomes a queue job with the row id as job id and the
    topic's retry policy (`QUEUED_TOPIC_OPTIONS`). A pre-5c `refund.process` row without a `refundId` is skipped with a warning.
57. New metrics: `refunds_processed_total`, `refunds_failed_total`, `reconciliation_runs_total{status}`, `reconciliation_mismatches_total{kind}`,
    `reconciliation_fixed_total{kind}`, `invoices_generated_total`, `emails_sent_total{topic}`.

### For the frontend
- `BookingDetail` gains `invoiceUrl: string | null` (API-relative; fetch it with the bearer token, it is not a public link).
- `GET /admin/refunds` and its approve/reject answers match the shape the frontend already assumed; reject needs a non-empty `reason`; a refund also
  has the statuses `approved`, `processing`, `processed`, `failed`, `rejected` (the list filter accepts any).
- `POST /admin/bookings/:id/refund` (new) answers 201 with the same refund item.
- `GET /bookings/refund-policy` (public) returns the numbers in basis points; show them only when `isPlaceholder` is false.
- A booking can now carry the timeline event `refund_rejected` (from and to status equal) and `refund_completed` (to `refunded`).
- New error codes (en + hi copy needed): `REFUND_NOT_FOUND`, `REFUND_NOT_PENDING`, `REFUND_EXCEEDS_CAPTURED`, `NOTHING_TO_REFUND`, `INVOICE_NOT_AVAILABLE`.

### Follow-ups (out of scope here)
- ~~**Credit note on refund** is NOT built~~ **DONE (migration 0011, see "Implementation notes (seller profile + credit notes)").** The numbering, split and wording
  still need the CA's sign-off before a real launch.
- Separation of duties for refund approval (approver must differ from the requester) is not enforced. **Still open.**
- Seller-of-record (platform vs pandit) is still open (decision 17). **Still open** (the profile now makes it a data change, not a deploy; the GST treatment is the CA's call).
- ~~Seller details from env~~ **DONE:** admin-managed `seller_profile` (`settings.manage`).

### Tests and what is NOT verified
58. Counts at the end of 5c: see the final report of the slice (unit files / tests, e2e files / tests). New: `refunds/refunds.spec.ts` (refund matrix over
    five stages, approval threshold, double `refund.processed`, gateway failure and retry, poll fallback, concurrent cap 3-of-5, manual refunds),
    `invoices/{gst,invoice-pdf,invoice.service}.spec.ts` (golden GST cases, PDF text read back from an uncompressed document, numbering gapless under
    concurrency, rollback, FY boundary, idempotency, owner-only), `email/email.spec.ts`, `reconciliation/{reconcile,reconciliation.service}.spec.ts` (every
    kind seeded, clean run empty), grace tests in `workers/workers.spec.ts`, queue `repeat` tests, `test/refunds.e2e-spec.ts` (HTTP, production wiring,
    Razorpay stub: cancel -> refund -> webhook -> refunded, approval, manual, invoice download, reconciliation repair), and new opt-in blocks in
    `test/bookings-db.e2e-spec.ts`.
59. **NOT verified, be explicit**: (a) **no real Postgres**: `TEST_DATABASE_URL` was not available, so the new opt-in DB blocks (real cap trigger under 6
    concurrent connections, `decideRefund` row lock, advisory-locked invoice numbering, the jsonb `||` merge, the snapshot queries, `issueInvoice` rollback) were
    written but **never run**; the new Drizzle SQL is untested against any database (the in-memory repository, which is what the unit and e2e tests use, mirrors it
    by hand). (b) Nothing touched the real Razorpay (refund response shapes, whether `X-Refund-Idempotency` is honoured as 5b assumed, that the refund
    webhook carries `payment_id`), ZeptoMail (the request shape and the `Zoho-enczapikey` header are from its documentation) or Supabase Storage (the
    `object/authenticated/...` read and the `x-upsert` upload). (c) BullMQ `upsertJobScheduler` is mocked; nothing ran against Redis. (d) The PDF was only
    checked structurally and by reading its text back, never opened in a viewer or printed. (e) A `refund.processed` webhook that races ahead of the
    stored provider id relies on the 15 minute poll (acknowledged as `unknown_refund` first). (f) Reviving a `failed` refund through a late
    `refund.processed` can hit the cap trigger if a replacement refund was issued meanwhile (the event then retries and dead-letters for an admin).
    (g) The Hindi email copy is unreviewed.

## Review fixes (backend, 2026-11-27)

Independent review of the Phase 5 backend; each item was re-verified in code, reproduced by a failing test (`backend/src/modules/bookings/review-fixes.spec.ts`
plus updated specs), then fixed. **No SQL change** (0010 is untouched). Nothing ran against a real Postgres, Redis or gateway.

### Changed behaviour and response shapes (read this first)
- **Amount mismatch is no longer a 409.** `applyCaptured` (webhook, `POST /payments/verify`, reconciliation, fake capture) used to throw
  `PAYMENT_AMOUNT_MISMATCH` when the captured payment's amount differed from the booking total (a re-priced quote paid on the old order) and only wrote an
  alert, leaving the money unrefunded. Now it queues a **full refund** (`mismatch:<paymentId>`, rule `amount_mismatch`, no approval), keeps the outbox alert
  `payment.amount-mismatch`, leaves the booking `payment_pending` and returns outcome `refund_queued`. `/payments/verify` answers 200 with the still-pending
  booking (its `refunds[]` shows the refund); the customer can start a new order at the new price. `PAYMENT_AMOUNT_MISMATCH` (409) now only comes from
  `applyProviderCapture` when the gateway reports an amount different from our order (nothing is marked captured there). **Frontend: treat a verify that
  returns a `payment_pending` booking with a refund as "paid the old price, refunded, pay again".**
- **Re-price still closes the old open order** (`failed`, `QUOTE_EXPIRED`): the one-open-payment unique index forces that, so keeping it payable would need a
  second open order. A capture arriving on it is accepted from `failed` and handled by the rule above. Chosen as the safest minimal design.
- **Rule for any captured payment that does not confirm the booking** (decided from the booking's `payment_captured` event, never from timestamps):
  booking `payment_pending` + amount differs -> refund `mismatch:<id>`; cancelled/failed and never confirmed -> `late_capture:<id>`; confirmed (even if cancelled
  since) by a DIFFERENT payment -> `duplicate:<id>`; the confirming payment replayed -> `already_applied`. All are `refund_queued`, which webhook and reconciliation
  treat as resolved. Reconciliation also treats `SLOT_UNAVAILABLE` from a repair as resolved (the cancel + refund already committed) and no longer reports a
  `payment_pending` booking whose payment already has a refund.
- **Customer timeline**: `BookingDetail.events[].reason` is `null` for events whose actor is `admin` (cancel and `refund_rejected` reasons typed by staff). The customer's
  own reason and the system's fixed codes (`SLOT_UNAVAILABLE`, `FULLY_REFUNDED`) are still returned. Staff keep the full text in `adminEvents`.
- **Manual refund idempotency** (`POST /admin/bookings/:id/refund`): the `Idempotency-Key` header stays **optional** (no frontend break), but **the frontend should send
  one per click**. With a key the refund key is derived from admin + key; without one it is derived from admin + booking + amount + reason inside a
  `MANUAL_REFUND_DEDUPE_SECONDS` (120 s) window, so a double click returns the SAME refund (201) instead of a second one. The same request after the window is a new refund.
- **Refund status between retries**: after a transient gateway error the refund goes back to `requested` / `approved` (it used to stay `processing`) so the queue's
  retry can claim it; `processing` now always means "one caller is at the gateway".
- `refund.poll-stuck` (every 5 min) now also re-enqueues stale `requested` / `approved` refunds and, in the same job, stale invoices; `pollStuck()` returns `{ checked, failed, requeued }`.
- New reconciliation kind `cancelled_paid_no_refund`; `refund_state_mismatch` also covers a refund still `requested`/`approved` after 60 min (`providerStatus: not_started`).
- A quote total below `MIN_GATEWAY_AMOUNT_PAISE` (100) answers 409 `PUJA_NOT_BOOKABLE` at quote and create time (and on a re-price).

### Per finding
| # | Status | What was done |
|---|---|---|
| H1 | fixed | `applyCaptured` restructured (`settlePending` / `settleClosed`), mismatch + superseded-order + cancelled/failed/duplicate all refund in full, see above. |
| H2 | fixed | `createBooking(input, guard(reads))`: the repository passes the guard slot reads bound to ITS transaction (`SlotReads`, `slotReadsOn(tx)`); `SlotAvailabilityService.verdict` takes `options.reads`. No pool query while the advisory lock is held. Tests: in-memory repo counts shared-path reads under the lock (must be 0) and a Drizzle test with a fake client proves the reads hit the transaction, never the pool. |
| M3 | fixed | `VerdictOptions.ignoreLeadTime` / `SlotInput.ignoreLeadTime`; capture re-check skips the lead time (a slot that already started is still lost). |
| M4 | fixed | `BookingTx.paymentSummary()` + `ApplyMeta.prepare`: cancel reads the money inside the row lock. Reconciliation flags `cancelled_paid_no_refund` using the cancel event's `refundPreview` (a 0 % policy is not drift), via `ReconSnapshot.cancelRefundDue`. A cancelled, never-confirmed booking that holds money with no refund is now also repaired (late-capture refund). |
| M5 | fixed | `RefundProcessor.requeueStaleOpen` (20 min, `REFUND_OPEN_STALE_MINUTES`), `InvoiceService.sweepMissing` (30 min, last 7 days, skips cancelled/failed/refunded; no-op without invoice storage), both via fresh outbox rows (`...:sweep:<bucket>`), run from `refund.poll-stuck`; reconciliation flags a refund still open after 60 min. |
| M6 | fixed | `MIN_GATEWAY_AMOUNT_PAISE = 100` checked in `BookingQuoteService.build` (so quote, create and re-price). |
| L7 | fixed | `claimRefund(id, staleBefore)` is one conditional UPDATE (requested/approved, or `processing` older than the 15 min stuck window); transient errors release the claim; manual refund key as above. |
| L8 | fixed | same code path as H1 (decided by the confirming payment id). |
| L9 | deferred (documented) | The capture-time capacity check is still not serialised with the slot-day lock. Doing it correctly means the verdict AND the `payment_captured` transition inside one lock/transaction (the transition runs on its own connection, so holding the lock around it re-creates the H2 starvation). Accepted: two simultaneous captures of the last free pandit can both confirm; the assign-time DB exclusion constraint `bookings_no_pandit_overlap` still prevents a double assignment and the admin sees the unassignable booking. |
| L10 | fixed | `InvoiceService.generate` skips when captured > 0 and refunded >= captured. |
| L11 | fixed | see above. |
| L12 | not changed | Known limitation: the append-only trigger on `booking_events` also blocks the `ON DELETE SET NULL` update, so hard-deleting a user who acted on a booking fails with SQLSTATE 55000. Nothing deletes users today; revisit before any account-deletion feature. |
| L13 | not changed | Known limitation: the `x-razorpay-event-id` header is not covered by the webhook HMAC, so a replayed signed body with a new event id re-runs processing. Processing is idempotent, so no exploit found; keep it that way. |

### Not verified
New Drizzle SQL (`claimRefund`, `listStaleOpenRefunds`, `listConfirmedWithoutInvoice`, the cancel-event query in `reconciliationSnapshot`, the transaction-bound slot
reads) was never run against Postgres; the in-memory repository mirrors it. `claimRefund` relies on READ COMMITTED re-checking the WHERE after a concurrent
update (the `set_updated_at` trigger refreshes `updated_at`), which is standard Postgres behaviour but untested here.

## Implementation notes (seller profile + credit notes, backend, 2026-11-27)

Code: `backend/src/modules/bookings/seller/` (`seller-profile.service|controller`, `seller.dto`, `seller.ts` = the pure resolver),
`credit-notes/` (`credit-note.service`, `credit-note-outbox`), `invoices/gst.ts` (`splitCredit`), `invoices/invoice-pdf.ts` (one renderer, `kind: 'invoice' | 'credit_note'`),
`invoices/place-of-supply.ts`, `backend/src/db/schema/seller.ts`, `infra/supabase/migrations/0011_seller_credit_notes.sql`. **0010 is untouched; 0011 is NOT applied
to the live database** (the user applies it with `npm run db:apply`). **Apply it BEFORE deploying this code**: the repository now reads `invoices.seller_snapshot` and
`seller_profile` / `credit_notes`. The opt-in DB spec ran green against a throwaway schema (dropped afterwards), see "Tests" below.

### Migration 0011
60. `staff_permissions` check widened with `settings.manage`. New tables, all RLS-on with no policies: `seller_profile` (singleton `id = 1`; `legal_name`, `gstin`
    (regex), `address`, `state` (one of the 36 in `common/geo/india-states.ts`), `updated_by`, `updated_at` with the `set_updated_at` trigger; no row = not configured),
    `credit_note_counters` (`fiscal_year` pk, `last_number`; own sequence, NOT a `kind` column on `invoice_counters`, because changing the primary key of a live table for
    a second kind is the riskier choice), `credit_notes` (below). New column `invoices.seller_snapshot jsonb` (null for invoices issued before 0011).
61. `credit_notes`: `id, invoice_id (fk invoices, restrict), refund_id (fk refunds, restrict, UNIQUE), number (UNIQUE, ^TPCN/YYYY-YY/NNNNNN$), amount_paise, taxable_paise,
    gst_paise, cgst_paise, sgst_paise, igst_paise, supply ('intra'|'inter'), storage_key, seller_snapshot jsonb, issued_at, emailed_at, created_at`. Checks:
    `taxable + gst = amount`, `cgst + sgst + igst = gst`, all >= 0, amount > 0, intra => `igst = 0`, inter => `cgst = sgst = 0`. A trigger (`credit_notes_enforce_cap`)
    locks the invoice row and refuses (SQLSTATE 23514) a note whose refund is not a `processed` refund of the invoiced booking (`credit_notes_refund_check`) or that would take the
    sum of the invoice's notes above `invoice.taxable + invoice.gst` (`credit_notes_cap_check`).

### Seller profile (admin)
62. `GET /admin/settings/seller` and `PUT /admin/settings/seller`, permission `settings.manage` (admin / super_admin implicit; registered next to `pricing.manage` in
    `db/schema/permissions.ts`, `staff/permissions.ts` incl. its description, the SQL check). Both `Cache-Control: no-store`. The write is audited in the SAME
    transaction as `settings.seller.update` (`targetType` `seller_profile`, `targetId` `'1'`); the audit rows use `legalName`, `gstin`, `registeredAddress`, `state`
    (the redactor blanks keys that start with `name`, and `address`).
63. **API shapes**
    ```ts
    // GET and PUT (200) answer the same shape
    interface SellerSettings {
      seller: { legalName: string; gstin: string; address: string; state: string } | null; // the DB profile; null until first save
      updatedAt: string | null;      // ISO
      updatedBy: string | null;      // user id (uuid), never a name
      sellerConfigured: boolean;     // true when invoices/credit notes can be issued: complete DB profile, else complete env fallback
      source: 'database' | 'env' | 'none'; // where documents take the seller from right now
    }
    // PUT body (strict: unknown keys are 400)
    interface PutSellerBody { legalName: string /*2-200, trimmed*/; gstin: string /*trimmed, upper-cased, ^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$*/;
      address: string /*5-500*/; state: string /*one of the 36 states; aliases such as "Orissa" are canonicalised*/ }
    ```
    Errors: 400 `VALIDATION_ERROR` (`details` lists the fields), 401, 403. A second PUT replaces the singleton. While `sellerConfigured` is false the admin UI should say that
    no invoice or credit note is issued (and, in prod, that paid bookings answer 503 `SELLER_NOT_CONFIGURED`). With `source: 'env'` the form is empty (`seller: null`) but documents
    still work from the fallback; saving takes over.
64. **Resolution**: the DB profile, else the four `SELLER_*` env vars (only when ALL are set; the state is canonicalised), else nobody (`seller/seller.ts`). The seller state decides
    CGST+SGST vs IGST for NEW invoices (read from the DB profile). `SELLER_*` are optional in every environment now: removed from the staging/prod `required` list in
    `env.schema.ts` (+ `env.spec.ts`), made optional (`${VAR:-}`) in `infra/docker-compose.yml`, dropped from `render.yaml`, documented as a dev fallback in `backend/README.md` and `.env.example`.
65. **No seller, no invoice**: `InvoiceService.generate` returns `deferred` (new outcome) BEFORE taking a number: nothing is rendered, uploaded or counted, the job ends normally and the
    existing `refund.poll-stuck` sweep (`sweepMissing`, every 30 min per confirmed booking without an invoice) re-enqueues it until a seller exists. A warning ("seller details are not
    configured ... Set them in the admin panel") is logged at most once per 15 minutes (`SELLER_WARN_INTERVAL_MINUTES`) however many jobs retry. The dev placeholder seller is gone
    (dev also defers). `INVOICE_SELLER_NOT_CONFIGURED` no longer exists.
66. **Booking gate**: in `APP_ENV=prod`, `POST /bookings` and `POST /bookings/:id/pay` answer **503 `SELLER_NOT_CONFIGURED`** when neither the DB profile nor a complete env fallback exists.
    It sits in `assertConfigConfirmed()` next to `CONFIG_PLACEHOLDER` (checked after it) and honours `BOOKING_PRICING_ALLOW_PLACEHOLDER=true` as the same escape hatch. Quotes are never refused;
    dev and staging never refuse.
67. **Invoice seller snapshot**: a new invoice stores the seller it printed (`invoices.seller_snapshot`), so a credit note shows the same supplier even if the profile is edited later.

### Credit notes
68. **Trigger**: `RefundCompletion.onProcessed` (refund reached `processed`, idempotent) enqueues outbox `credit_note.generate` `{ refundId, bookingId }` (dedupe `credit-note:<refundId>`) **only
    when the booking has an invoice**. A refund processed before the invoice existed is queued when the invoice is created (`InvoiceService.generate`) or by the sweep (item 72). Refunds on
    bookings with no invoice produce nothing. Partial and full refunds each produce exactly one credit note.
69. **Which refunds qualify**: only a refund of the payment that CONFIRMED the booking (the `payment_captured` event's `paymentId`, the payment the invoice covers). A duplicate-payment refund
    returns money that bought nothing, the invoice stays valid, so it gets no credit note (and the sweep and reconciliation do not chase it).
70. **Numbering**: `TPCN/<FY>/<6 digits>`, FY April-March on the IST issue date, own gapless counter, same pattern as invoices: `BookingsRepository.issueCreditNote` does everything in ONE transaction
    (invoice row `for update`, then `pg_advisory_xact_lock(hashtext('credit-note-number:<FY>'))`, existing note of that refund returned with no number consumed, counter upsert, `produce` renders and uploads the PDF,
    insert). If `produce` throws the counter bump rolls back. A refused note (cap / not processed / wrong booking: `CreditNoteCapError`, `CreditNoteRefundError`) is logged, Sentry-captured and the job ends without retrying forever.
71. **GST split** (`invoices/gst.ts`, `splitCredit`): the intra/inter decision is read from what the invoice STORED (`cgst + sgst > 0` = intra), never recomputed from today's seller or address; it is stored on the note
    (`supply`). The tax of a refund is proportional to the refund against the invoice total with **cumulative half-up rounding**: the tax credited up to and including this note is `round(invoiceGst x creditedAfter / invoiceTotal)`
    and the note carries the difference to what was credited before (BigInt, no float error); `taxable = amount - gst`; intra halves the cumulative tax the same way as the invoice (CGST = floor, SGST = the rest). So each note is
    within one paisa of its exact share and **the notes of one invoice always sum exactly to the invoice's taxable / GST / CGST / SGST / IGST** when credited in full, however the refund was cut (property-tested over 300 random invoices).
    Consequence: a single note can differ by a paisa from `round(G x R / T)`. The note's seller is the invoice's snapshot (an invoice from before 0011 has none: the configured seller at issue time is used, and `deferred` applies if there is none).
72. **Sweep and reconciliation**: `refund.poll-stuck` (every 5 min) also calls `CreditNoteService.sweepMissing` (processed refunds of the last 7 days, an invoice, the confirming payment, no note after 30 min; dedupe
    `credit-note-sweep:<refundId>:<30-min bucket>`). Reconciliation adds kind **`credit_note_missing`** (processed refund with an invoice and no note after 60 min; not auto-fixable; detail `{ processedMinutesAgo }`).
73. **Documents**: PDF through the same pdfkit renderer (`kind: 'credit_note'`): title "CREDIT NOTE", "Credit note number", "Against invoice: <number> dated <YYYY-MM-DD>", one line "Refund against invoice <number>", taxable value, CGST+SGST or IGST,
    "Total credited (inclusive of GST)". For an intra-state note the place of supply is the seller's state; otherwise the customer's state. Stored in the private invoices bucket as `credit-notes/<FY>/TPCN-<FY>-<n>.pdf`.
    Email: outbox `credit_note.email` `{ creditNoteId }` (dedupe `credit-note-email:<id>`), English + Hindi (Hindi is a first draft), PDF attached, `emailed_at` stamped once. New outbox topics `credit_note.generate`, `credit_note.email` are in
    `HANDLED_OUTBOX_TOPICS` (job retry 6 x 30 s doubling). New metric `credit_notes_generated_total`; `emails_sent_total{topic="credit_note.email"}`.
74. **Customer API** (owner only; someone else's booking is 404 `BOOKING_NOT_FOUND`, never 403)
    ```ts
    // BookingDetail (and AdminBookingDetail, which extends it) gains an ADDITIVE field, oldest first, [] when none
    creditNotes: { id: string /*uuid*/; number: string /*TPCN/2026-27/000001*/; amountPaise: number /*the refund, GST inclusive*/;
                   issuedAt: string /*ISO*/; available: boolean /*true: the PDF can be downloaded*/ }[]
    ```
    `GET /bookings/:id/credit-notes/:creditNoteId` streams the PDF (`application/pdf`, `Content-Disposition: attachment; filename="TPCN-2026-27-000001.pdf"`, `Cache-Control: private, no-store`, bearer token like the invoice).
    Errors: 400 `VALIDATION_ERROR` (non-uuid id), 401, 404 `BOOKING_NOT_FOUND` (not yours), 404 **`CREDIT_NOTE_NOT_AVAILABLE`** (unknown id, a credit note of another booking, or the object is missing from storage).
    There is no new timeline event: show the credit notes as a list under the refunds. **There is no admin download route** (admins see `creditNotes` in the admin booking detail but cannot fetch the PDF through the API yet).
75. **New error codes** (en + hi copy needed): `SELLER_NOT_CONFIGURED` (503, prod only), `CREDIT_NOTE_NOT_AVAILABLE` (404). Removed: `INVOICE_SELLER_NOT_CONFIGURED`.
76. **Frontend list** (everything the next agent needs): the seller settings page (`settings.manage`, nav entry like pricing), a state `<select>` with the 36 states (same list as `india-states`), GSTIN input (upper-case, regex above),
    `sellerConfigured: false` banner, `permission` catalogue entry `settings.manage`; the booking detail's credit note list + download (blob helper, same as the invoice); error copy for the two codes; booking flow handling of 503 `SELLER_NOT_CONFIGURED` like `CONFIG_PLACEHOLDER`.

### Tests
77. New or extended: `invoices/gst.spec.ts` (`splitCredit` golden cases, rounding at .5, three uneven partials summing exactly, a 300-round property test, refusals), `invoices/invoice-pdf.spec.ts` (credit note PDF text),
    `invoices/invoice.service.spec.ts` (no seller: deferred, no number burned, warning once per interval, DB beats env, seller state from the DB, snapshot), `credit-notes/credit-note.service.spec.ts` (26: full and partial refunds,
    inter-state following the invoice, idempotency, no invoice, refund before invoice, duplicate-payment refund, gapless numbering under concurrency, rollback, fiscal year boundary, cap, seller deferral, sweep, reconciliation, delivery),
    `seller/seller-profile.service.spec.ts` (21: schema, resolver, service, audit keys and rollback, `SELLER_NOT_CONFIGURED` gating and the escape hatch), `reconciliation/reconcile.spec.ts`, `staff/permissions.spec.ts`, `config/env.spec.ts`,
    `test/bookings.e2e-spec.ts` (seller settings over HTTP: permission, no-store, audit, validation), `test/refunds.e2e-spec.ts` (refund processed -> credit note -> download; two partials) and the opt-in `test/bookings-db.e2e-spec.ts`
    (migration 0011: singleton, GSTIN and state checks for all 36 states, upsert + audit rollback, invoice snapshot, numbering under 12 concurrent connections, counter rollback, exact sums, the cap trigger, refund-must-be-processed, table constraints, the sweep query).
78. **Verified against a real Postgres**: the opt-in DB spec was run on a throwaway schema of the project's Postgres (PostGIS, btree_gist available), `public` untouched, schema dropped afterwards.
    **NOT verified**: the PDFs were only read back as text (never opened in a viewer or printed); the credit note email (ZeptoMail request) and the Supabase Storage upload under the `credit-notes/` prefix were exercised against in-memory fakes only;
    the cumulative rounding rule, the "no credit note for a duplicate payment" rule and the layout of the credit note are engineering choices that a CA must confirm; the Hindi email copy is unreviewed.

