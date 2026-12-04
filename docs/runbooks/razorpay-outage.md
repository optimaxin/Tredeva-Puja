# Runbook: Razorpay outage (pause bookings)

## Detect
Alerts (10A): payment failure rate > 5%; `payment_webhook_failed_total` / `payment_webhook_dead_lettered_total` rising; users report checkout errors.
Confirm on https://status.razorpay.com and with a test-mode order. Check our side first (API logs, `/health/ready`, expired `RAZORPAY_*` keys) so you do not blame Razorpay for our bug.

## Is there a kill switch? NO (gap)
The backend has **no** feature flag or env var that pauses booking creation or payment. Searched `backend/src/config/env.schema.ts`: there is none
(`RECONCILIATION_ENABLED` and `WORKERS_ENABLED` only pause jobs). Fix before launch: add an admin-togglable `bookings_paused` setting checked in
`BookingsService.create` and `PaymentsService` order creation, returning 503 `BOOKINGS_PAUSED` with a "back shortly" message, plus a banner in the web app.
Until then use the manual mechanisms below.

## Manual pause (in order of preference)
1. **Cloudflare WAF custom rule** (instant, no deploy): block `POST` to `/api/v1/bookings` and `/api/v1/payments/*` (except `/api/v1/payments/webhooks/*`
   if Razorpay can still call us) with a custom response (JSON, 503) and the text "Bookings are paused for a few minutes". Customers keep browsing. The web
   client will show a generic error: put a banner on the web app via a hotfix if the outage is long.
2. **Mark pujas non-bookable** in the admin catalog (answers 409 `PUJA_NOT_BOOKABLE`). Slower for many pujas and must be reverted one by one: only for a partial pause.
3. **Maintenance page** (last resort, whole site).

## While paused
- Do **not** stop `api`/`worker`: webhooks for in-flight payments must still be accepted (Razorpay retries for ~24 h; signature-verified and idempotent).
- Bookings stuck in `payment_pending` expire automatically (quote/order expiry job). Do not manually cancel or refund paid-at-Razorpay-but-unconfirmed ones.
- Payouts: Razorpay (X) outage also blocks weekly payouts. Do not approve a batch while it is down; failed payouts return the earning to `payable` and retry.
- Communicate: status line on the web app, WhatsApp/email to pandits with jobs in the next 24 h (jobs on already-confirmed bookings are unaffected).

## Recover
1. Remove the Cloudflare rule. Place a real test order in live mode with a small amount; refund it.
2. Run reconciliation (admin) and watch `reconciliation_mismatches_total`. Payments captured at Razorpay during the incident are repaired through the idempotent capture path.
3. Replay dead-lettered webhooks from the admin panel; confirm `payment_webhook_dead_lettered_total` stops growing.
4. Write a short incident note (timeline, bookings affected, refunds issued).
