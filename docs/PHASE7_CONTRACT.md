# Phase 7 — Temples: onboarding, chadawa, receipts, temple puja booking, settlement: API contract

Single source of truth for backend and frontend. Extends `docs/PHASE2_CONTRACT.md` … `PHASE6_CONTRACT.md` (same envelope, auth,
ids, timestamps, strict zod bodies, non-UUID ids → 400 `VALIDATION_ERROR`, owner-only 404s, integer paise, outbox + `JobQueue` +
workers, `notify()`, Phase 5 `PaymentProvider`, webhook, invoice storage and `EmailSender`). Routes are under `/api/v1`.

Scope (from `docs/EXECUTION_PLAN.md` Phase 7): temple onboarding in admin (trust document, bank verified against the trust name,
video-verification notes, Razorpay **Route linked account**), chadawa (offering + convenience fee shown separately, **100% of the
offering transferred to the temple**, fee stays with Trideva), PDF receipt in the temple's name e-mailed instantly and listed in
"My Offerings", temple puja calendar/slots with viewing mode, embedded unlisted live stream, per-temple settlement reports in admin.
Temple self-service portal is **out of scope** (stays `ComingSoon`). WhatsApp delivery is out of scope.
**Exit (not part of this build session):** a test chadawa splits correctly, checked in the Razorpay dashboard; receipts delivered.

## Build order and ownership (each slice owns its modules and its migration)

- **7a Temples + chadawa (backend):** `modules/temples` (onboarding, linked accounts), `modules/chadawa` (offerings, quote, order,
  transfer webhooks, admin refund/reversal), receipts; migration `0014_temples.sql`. Extends the Phase 5 provider (see decision 2).
- **7b Temple puja + settlement (backend):** `modules/temple-pujas` (calendar, slots, booking, viewing mode, stream), settlement
  reports; migration `0015_temple_pujas.sql`. Uses 7a only through `SplitPaymentService` and `TempleOrderEventRegistry` (decision 3).
- **7c Frontend:** public `/temples`, `/temples/[slug]`, `/chadava`, chadawa checkout, "My Offerings", temple puja booking +
  booking page with the embedded stream, admin temples/onboarding/chadawa/settlement pages.
Migrations 0000–0013 are applied live. **Do not apply 0014/0015 live** (the user applies them) and never edit an applied migration.
`staff_permissions_permission_check` must be re-created with **all 19 existing permissions + the new ones** (0011 once regressed this;
copy the list from `backend/src/db/schema/permissions.ts`). Shared files (`app.module.ts`, `env.schema.ts`, README, render.yaml,
`outbox-topics.ts`, `permissions.ts`): small surgical `Edit`s, re-read right before editing, another agent edits them too.

## Decisions made (change here first, then in code)

1. **Money model.** All amounts integer paise. For a chadawa: `offering_paise` (chosen by the customer from the temple's offering
   types, or a custom amount inside the type's min/max), `fee_paise` (convenience fee, computed once at quote time), `total_paise =
   offering + fee`. The Razorpay order amount is `total`; the order carries **one transfer** of exactly `offering_paise` to the
   temple's linked account. The remainder (`fee`, plus nothing else) stays on Trideva's balance. A transfer amount can never be
   anything but `offering_paise` (asserted in code **and** a DB check `transfer_paise = offering_paise` on `chadawa_transactions`).
2. **Provider.** `PaymentProvider.createOrder` gains an optional `transfers?: { account: string; amountPaise: number; notes?:
   Record<string,string>; onHold?: boolean }[]` (Razorpay `transfers[]`; account = linked-account id `acc_…`). Existing callers are
   untouched. A **separate** `RouteProvider` interface (`createLinkedAccount`, `addStakeholder`, `requestRouteProduct`, `updateSettlement`,
   `fetchLinkedAccount`, `fetchTransfers(paymentId)`, `reverseTransfer(transferId, amountPaise, idempotencyKey)`) with `RazorpayRouteProvider`
   (plain `fetch`, Basic auth, same retry/timeout/secret-hygiene rules as `RazorpayProvider`; verify endpoint paths and field names against
   Razorpay's current Route docs before coding, they are not guessed here) and `FakeRouteProvider` (dev/test only). `ROUTE_PROVIDER` token,
   chosen like `PAYMENT_PROVIDER`. Without keys in dev the fake is used; staging/prod refuses to boot without Razorpay keys (already true).
   Cashfree Easy Split is the documented fallback, not built.
3. **Shared split-payment path.** `SplitPaymentService` (7a) creates the order with the transfer, records the payment row, verifies the
   checkout signature, and finalises a capture idempotently. Chadawa and temple-puja bookings both use it. The existing Phase 5 webhook
   endpoint stays the only endpoint: `PaymentWebhookProcessor` looks the order up in `payments`; when it is not found it asks
   `TempleOrderEventRegistry` (a small registry, same shape as `RefundEventRegistry`) which owner (`chadawa` | `temple_puja`) owns the
   `provider_order_id`. New events handled: `transfer.processed`, `transfer.failed`, `transfer.reversed` (updates the transaction's
   `transfer_status`). Capture before transfer is normal: the transaction is `paid` on capture and `transfer_status` follows.
4. **Linked account lifecycle** (`temple_linked_accounts`): `not_started → created → needs_clarification | under_review → activated |
   rejected | suspended`, mirrored from Razorpay (webhook `account.*` / admin "Refresh" button). **A temple is publicly bookable only
   when `temples.status = 'active'` AND its linked account is `activated`**; a DB-level view `bookable_temples` encodes this and every
   public query and every order creation goes through it (a deactivated account mid-flow answers `TEMPLE_NOT_BOOKABLE` 409).
5. **Onboarding is admin-driven and audited.** Steps recorded on `temple_onboarding` (one row per temple): `trust_document` (private
   upload, kind + registration number), `bank_verified` (admin attests the account holder name matches the trust name, with who/when;
   the bank number is **AES-GCM encrypted** with the existing PII envelope helper, only `last4` + IFSC + holder name are readable;
   never returned by any API, never logged), `video_verified` (admin free-text notes + date + who), `linked_account` (created through
   `RouteProvider`). A temple can be set `active` only when all four are done and a super_admin/`temples.manage` holder confirms.
   Documents live in the private storage already used for invoices/pandit docs (new key prefix `temples/<templeId>/…`), served through
   short-lived URLs to admins only.
6. **Convenience fee is configuration.** `chadawa_config` (versioned, `is_placeholder`, audited like `pricing_config`):
   `feeBps`, `feeMinPaise`, `feeMaxPaise`, `gstOnFeeBps`, `minOfferingPaise`, `maxOfferingPaise`. Seed is placeholder and refused in prod
   by the same `CONFIG_PLACEHOLDER` 503 rule as Phase 5. The fee GST is shown inside the fee (inclusive), never added to the offering.
   **Open business decision (CA, not code):** whether the fee gets a GST tax invoice and how the offering is classified; the receipt
   below is explicitly **not** a GST invoice for the offering and says so.
7. **Receipt.** Generated by the `chadawa.receipt` outbox job after capture: PDF titled "Offering receipt", **temple legal name and
   registration number at the top**, Trideva as the facilitator ("Collected via Trideva Puja on behalf of <temple>"), receipt number
   `TR/2026-27/000123` (gapless per FY via a counter row, same approach as invoices), the Trideva booking reference, offering and
   convenience fee on separate lines, devotee name, offering type, date (IST), payment reference. Stored privately, e-mailed through
   `EmailSender` (queued, retried, `emailed_at` set), downloadable by the owner only. English only, like the invoice. The sankalp name
   (devotee/family names for the offering) is on the receipt only when the customer entered it.
8. **Chadawa is not refundable by the customer.** Admin-only `POST /admin/chadawa/:id/refund` (permission `chadawa.manage`, audited,
   reason required): reverses the transfer first (`RouteProvider.reverseTransfer`, idempotent), then refunds the payment through
   `PaymentProvider.refund`; if the reversal fails the refund is **not** issued and the row says why. Amounts never exceed what was
   captured/transferred (checked in SQL).
9. **Temple puja booking (7b).** A temple publishes `temple_pujas` (puja type reference, `price_paise`, `viewing_modes[]`:
   `live | in_person | recording`, capacity, description) and dated `temple_puja_slots` (`starts_at`, `ends_at`, `capacity`, `booked` counter
   maintained with a guarded UPDATE so it can never exceed capacity, `stream_url`, `status`). Customers book a slot + viewing mode + sankalp
   names; pay through `SplitPaymentService` with a transfer of `price − commission` to the temple (`commission_bps` per temple, placeholder
   default 0, editable by `temples.manage`). **Seats are held for 15 min while `payment_pending`** (delayed job releases them, same pattern
   as `booking.expire-quote`). Cancel/refund is admin-only at launch, with the same reversal-then-refund order as decision 8.
10. **Live stream.** The temple (via admin) pastes an **unlisted YouTube Live** or LiveKit URL per slot. Only `youtube.com/embed/<id>`,
    `youtube.com/live/<id>`, `youtu.be/<id>` and the configured LiveKit host are accepted; it is normalised server-side to an embed URL
    (strict allowlist, no arbitrary iframes, no query-string passthrough). It is returned **only** to the booker of a `live`-mode,
    `confirmed` booking and only from 30 min before `starts_at` until 3 h after `ends_at`; every other caller gets `null`. Never in public
    temple/slot listings, never in a search index. Recording mode exposes `recording_url` the same way (booker only, after the slot).
11. **Settlement report** (admin, `temples.settlement` permission): per temple and period (IST date range, max 92 days): chadawa
    count, total offerings captured, transferred, refunded/reversed, fees kept by Trideva, temple-puja gross, commission, net transferred,
    plus a line list and a **CSV export**. Numbers come from the transaction tables only (never recomputed from the provider); a separate
    "provider drift" check lists transactions whose `transfer_status` is not `processed` after 48 h. Read-only, audited on export.
12. **Reconciliation.** The hourly Phase 5 job gets one extra pass: chadawa/temple-puja payments captured at the provider but not
    `paid` locally, and transfers not `processed` after 48 h, are reported (auto-fix only the safe one: apply a captured payment).
13. **Public content comes from the DB, not sample data.** `/temples` and `/chadava` stop using `SHOW_SAMPLE_CONTENT` fixtures once the
    API answers; with no active temples they show an honest empty state, never invented temples (`sample-content.ts` is kept for dev only).
    Lists are cached (ISR, 5 min) and carry no private data; the public temple payload has **no** bank, registration-document or
    linked-account fields.
14. **Permissions added:** `temples.manage`, `temples.settlement`, `chadawa.manage` (admin/super_admin by default; `temple_admin` role
    gets nothing in this phase because there is no portal).

## Tables (new)

0014 (7a): `temples` (`id`, `slug` unique, `name`, `name_hi`, `legal_name`, `registration_no`, `city`, `state`, `deity_slugs text[]`,
`description`, `description_hi`, `images` jsonb, `location` geography(Point) nullable, `commission_bps` int default 0, `status`
(`draft, onboarding, active, suspended`), timestamps), `temple_onboarding` (per temple: document key/kind, `bank_holder_name`,
`bank_ifsc`, `bank_account_enc`, `bank_last4`, `bank_verified_at/by`, `video_notes`, `video_verified_at/by`, `activated_at/by`),
`temple_linked_accounts` (`temple_id` unique, `provider_account_id` unique, `status`, `status_detail`, `last_synced_at`),
`chadawa_offerings` (`id`, `temple_id`, `slug`, `name`, `name_hi`, `description`, `amount_paise` nullable for custom, `min_paise`,
`max_paise`, `is_active`, `sort`), `chadawa_config` (versioned), `chadawa_quotes` (`id`, `user_id`, `temple_id`, `offering_id`,
`offering_paise`, `fee_paise`, `total_paise`, `config_version`, `expires_at`; 15 min), `chadawa_transactions` (`id`, `reference`
`TC-XXXXXX` unique, `user_id`, `temple_id`, `offering_id`, names snapshotted, `offering_paise`, `fee_paise`, `total_paise`, `status`
(`created, paid, failed, refunded`), `provider_order_id` unique, `provider_payment_id` unique nullable, `transfer_id` nullable,
`transfer_paise`, `transfer_status` (`pending, processed, failed, reversed`), `sankalp_names`, `captured_at`, `refund_*`, check
`transfer_paise = offering_paise`), `chadawa_receipts` (`transaction_id` unique, `number` unique, `storage_key`, `issued_at`,
`emailed_at`), `chadawa_receipt_counters`. Append-only audit through the existing `admin_audit_log`. RLS on, no direct client access.

0015 (7b): `temple_pujas`, `temple_puja_slots`, `temple_puja_bookings` (`reference TP…` distinct prefix `TB-XXXXXX`, `slot_id`,
`viewing_mode`, `price_paise`, `commission_paise`, `transfer_paise`, same payment/transfer columns as chadawa, `status` (`held,
confirmed, cancelled, refunded, expired`), `hold_expires_at`).

## Endpoints (shapes are authoritative; `Idempotency-Key` required on every money-creating POST)

Public (no auth, cacheable): `GET /temples?city=&deity=&q=&cursor=`, `GET /temples/:slug`, `GET /temples/:slug/offerings`,
`GET /temples/:slug/pujas` (7b), `GET /temple-pujas/:id/slots?from=&to=` (7b).
Customer (Firebase auth): `POST /chadawa/quotes { templeId, offeringId, amountPaise?, sankalpNames? }` → `{ quoteId, offeringPaise,
feePaise, totalPaise, expiresAt }`; `POST /chadawa/quotes/:id/pay` → `{ orderId, keyId, amountPaise, currency, reference, prefill }`;
`POST /chadawa/verify { quoteId, razorpayOrderId, razorpayPaymentId, razorpaySignature }` → `ChadawaView`; `GET /me/offerings`
(cursor list), `GET /me/offerings/:id`, `GET /me/offerings/:id/receipt` (PDF, owner only). 7b: `POST /temple-pujas/slots/:id/book {
viewingMode, sankalpNames? }`, `POST /temple-bookings/:id/pay`, `POST /temple-bookings/verify`, `GET /me/temple-bookings`,
`GET /me/temple-bookings/:id` (includes `streamUrl | null`, `recordingUrl | null`).
Admin (`temples.manage` unless noted; every write audited): `GET|POST /admin/temples`, `GET|PATCH /admin/temples/:id`,
`POST /admin/temples/:id/documents` (multipart, private), `PUT /admin/temples/:id/bank` (encrypted), `POST /admin/temples/:id/bank/verify`,
`PUT /admin/temples/:id/video-verification`, `POST /admin/temples/:id/linked-account` (create via Route), `POST
/admin/temples/:id/linked-account/refresh`, `POST /admin/temples/:id/activate | suspend`, CRUD `/admin/temples/:id/offerings`,
`GET|PUT /admin/chadawa/config`; `chadawa.manage`: `GET /admin/chadawa?temple=&status=`, `POST /admin/chadawa/:id/refund`, `POST
/admin/chadawa/:id/receipt/resend`; 7b: CRUD `/admin/temples/:id/pujas`, `/admin/temple-pujas/:id/slots` (incl. `stream_url`),
`temples.settlement`: `GET /admin/settlements?temple=&from=&to=`, `GET /admin/settlements/export.csv`.

## Errors (new codes)

`TEMPLE_NOT_BOOKABLE` 409, `TEMPLE_NOT_READY` 409 (activate with steps missing; body lists them), `OFFERING_AMOUNT_INVALID` 422,
`QUOTE_EXPIRED` 409, `TRANSFER_REVERSAL_FAILED` 502, `SLOT_FULL` 409, `SLOT_CLOSED` 409, `STREAM_URL_REJECTED` 422,
`LINKED_ACCOUNT_ERROR` 502 (provider text sanitised), plus the Phase 5 ones.

## Test expectations (what "done" means for the backend)

- Pure functions golden-tested: fee computation (min/max clamps, rounding), receipt numbering FY rollover, stream-URL normaliser
  (allowlist + evasion cases), settlement totals.
- A Route provider mocked-fetch suite (request bodies incl. `transfers[]`, retry rules, secret never in errors).
- e2e over the in-memory kit: quote → pay → verify → webhook capture → transfer.processed → receipt generated and emailed; replayed
  webhook is a no-op; amount mismatch is rejected; transfer always equals the offering; non-bookable temple refused; refund reverses first.
- A DB-level test of the migration SQL is not possible offline: reviewers read 0014/0015 line by line instead (RLS, checks, indexes).
