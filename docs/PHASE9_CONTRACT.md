# Phase 9 — Trust, reviews, payouts, rewards, samagri: build contract

Single source of truth for all Phase 9 slices. Extends `docs/PHASE2_CONTRACT.md` … `PHASE8_CONTRACT.md` and `TEMPLE_PORTAL_CONTRACT.md`
(same `/api/v1` envelope, auth, UUID ids, ISO timestamps, strict zod bodies, non-UUID ids → 400 `VALIDATION_ERROR`, owner-only 404s,
integer paise, outbox + `JobQueue` + workers, `notify()`, Phase 5 `PaymentProvider`, Phase 6 `TrustService`, cursor pagination on every
list). Scope = `docs/EXECUTION_PLAN.md` Phase 9. **Exit (not part of this build):** a full lifecycle incl. a payout to a test bank
account, and a flag → penalty flow.

## Slices, ownership, migrations

| Slice | Owns | Migration |
|---|---|---|
| foundation (done) | permissions `reviews.manage payouts.manage rewards.manage samagri.manage` in `db/schema/permissions.ts` + `staff/permissions.ts`; `0020_phase9_permissions.sql`; port files `rewards/loyalty.port.ts`, `payouts/payout-ports.ts`, `trust/trust-flag.port.ts` | 0020 |
| 9a Reviews | `modules/reviews` (reviews, review request job, review-call queue, call script) | `0021_reviews.sql` |
| 9b Payouts | `modules/payouts` (earnings, ledger, hold, batches, Razorpay Payouts, deductions, pandit earnings) | `0022_payouts.sql` |
| 9c Trust v1 | `modules/trust` extensions (flag kinds, anomaly jobs, mystery shops, penalty ladder) | `0023_trust_v1.sql` |
| 9d Rewards | `modules/rewards` (pandit milestones, loyalty ledger, referrals) | `0024_rewards.sql` |
| 9e Samagri | `modules/samagri` (kits, pickup points, stock, Ed25519 QR units, public verify) | `0025_samagri.sql` |
| 9f Frontend | all pages, messages (en + hi), nav, permissions mirror | none |

Rules for everyone: **do not apply migrations live** (the user applies them) and never edit an applied migration (0000–0019 are applied).
Do NOT touch `staff_permissions_permission_check` (0020 did). RLS enabled with no policies on every new table (deny-all), as everywhere.
Shared files (`app.module.ts`, `env.schema.ts`, `outbox-topics.ts`, `worker-registrar.ts`, `workers.module.ts`, README, render.yaml, the
webhook processor, `messages/*.json`): small surgical `Edit`s, re-read immediately before editing, other agents edit them concurrently.
Each slice has a repository interface with a Drizzle implementation and an in-memory implementation (the pattern of Phases 5–8); specs use
the in-memory one, plus an opt-in DB-backed spec skipped without a DB, as before. Hindi copy is model-drafted (say so in the report).
Never log or return PII beyond what the endpoint's audience already sees. Anything not verifiable here (real Razorpay Payouts calls, real
Cloudflare) is marked `UNVERIFIED` in code and in the final report.

## Cross-slice ports (already in the tree; consume through the token, never import another slice's service)

- `LOYALTY_PORT` (`rewards/loyalty.port.ts`): 9d implements and provides; 9a/9d referrals credit points. Consumers inject with `@Optional()`
  and treat absence as "points disabled" (so a slice's tests run without the other slice).
- `DEDUCTION_PORT`, `BONUS_PORT` (`payouts/payout-ports.ts`): 9b implements and provides; 9c penalties and 9d milestone bonuses consume.
- `TRUST_FLAG_PORT` (`trust/trust-flag.port.ts`): 9c implements and provides; 9a review-call outcomes and 9c's own jobs raise flags.
A module that provides a port exports its token. `app.module.ts` imports every slice module.

## Decisions

### 9b Payouts (money: be conservative)
1. **Earning basis.** No pandit share existed before. New versioned `payout_config` (like `pricing_config`: append-only versions, one
   active, `is_placeholder`): `pandit_share_bps` of the booking's **taxable (pre-GST) amount** (`quote.taxablePaise`), placeholder
   **7500**, `hold_hours` 48, `min_payout_paise` 10000 (₹100, smaller balances carry forward), `bonus` none. Each earning **snapshots**
   `config_version`, `taxable_paise`, `share_bps`, `amount_paise` so later config edits never rewrite history. Rounding half-up once.
   Admin edits the config (permission `payouts.manage`); an admin banner shows while `is_placeholder`.
2. **Earning lifecycle** (`pandit_earnings`, one per booking, unique `booking_id`; bonuses are extra rows with `kind='bonus'`):
   `held → payable → batched → paid`, plus `failed` (payout bounced, goes back to payable on retry) and `cancelled` (booking refunded
   before payout). Created when a booking becomes `completed` (post-commit observer + outbox topic `earning.create` as the durable path
   + a scheduled reconcile that creates any missing earning for completed bookings). `payable_at = completed_at + hold_hours`. A delayed
   BullMQ job `payout.release-hold` (jobId `earning:<id>`, available at `payable_at`) flips `held → payable`; the reconcile job also
   flips any held earning past `payable_at`, so a lost job never blocks money. A booking that is `refunded`/cancelled-with-full-refund
   before `batched` → `cancelled`; a refund after `paid` creates a `clawback` deduction.
3. **Ledger.** `ledger_entries` is double-entry and append-only (DB trigger blocks update/delete): `entry_group` uuid, `account` text
   (`platform_revenue`, `pandit_payable:<panditId>`, `pandit_paid:<panditId>`, `deductions_recovered`, …), `debit_paise` xor `credit_paise`,
   `ref_type`/`ref_id`. Every group sums to zero (checked in service and by a deferred SQL constraint trigger). Earning release, batch
   payout, deduction and clawback each write one group. Provide a `ledger_balance` admin read for reconciliation.
4. **Weekly batch** (`payout_batches`, `payouts`): a scheduled job (repeatable; handler acts only on IST Monday ≥ 10:00 and is idempotent
   per ISO week via a unique `batch_key`) builds a **draft** batch of every pandit whose payable earnings minus open deductions ≥
   `min_payout_paise`, with an **approved verified bank account** (`pandit_bank_accounts.status` verified). Admin reviews and
   **approves** (`payouts.manage`, audit row), only then are payouts sent. Admin can also build a draft on demand. Net =
   payable − deductions applied (oldest first); if deductions exceed payable, net is 0 and the rest stays open (carried forward).
5. **`PayoutProvider` interface** (own file, like `PaymentProvider`): `createPayout({ idempotencyKey, amountPaise, account: { holder,
   accountNumber, ifsc }, reference, narration })`, `fetchPayout(id)`, `verifyWebhook`. `FakePayoutProvider` (dev/test) and
   `RazorpayXPayoutProvider` (Razorpay Payouts / RazorpayX: contact + fund account + payout, `X-Payout-Idempotency`; **read Razorpay's
   current Payouts docs first; mark every unverified detail `UNVERIFIED`**). Bank account number is decrypted only inside the provider
   call, never logged. Idempotency key = `payouts.id`. Status `queued | processing | processed | failed | reversed` from the API and
   from `payout.*` webhook events (extend the existing webhook endpoint/processor surgically; signature verified; events deduplicated).
   Env: `RAZORPAYX_ACCOUNT_NUMBER`, `PAYOUTS_PROVIDER=fake|razorpay` (staging/prod validation refuses `razorpay` without keys, like Phase 5).
6. **Deductions** (`payout_deductions`: `panditId`, `amount_paise`, `recovered_paise`, `reason`, `ref_type/ref_id` unique, `status open |
   recovered | waived`). `DEDUCTION_PORT.createDeduction` inserts; the batch consumes them; admin can waive with a reason (audited).
   `BONUS_PORT.creditBonus` inserts a `kind='bonus'` earning directly `payable`.
7. **Pandit earnings** (`GET /pandit/earnings`: `{ pendingPaise (held+payable+batched), paidPaise, deductionsOpenPaise, nextBatchAt,
   items (cursor) }`, `GET /pandit/earnings/payouts`). Pandit sees booking code, puja, amount, status, `payableAt`, never customer PII.
   Admin: `/admin/payouts/config`, `/admin/payouts/batches` (+ `:id`, `POST :id/approve`, `POST :id/cancel`), `/admin/payouts/payouts`
   (+ `:id/retry`), `/admin/payouts/earnings`, `/admin/payouts/deductions` (+ waive), `/admin/payouts/ledger`.
8. Payout money moves only via an approved batch; a failed payout never auto-retries more than once (idempotent), then waits for an admin.

### 9a Reviews and review calls
1. One review per completed booking (unique `booking_id`), written by the booking's customer: `rating` 1–5, `tags` from a fixed catalogue
   (`punctual`, `knowledgeable`, `respectful`, `clean_rituals`, `clear_explanation`, `good_communication`, `late`, `unprofessional`,
   `asked_extra_money`, `shared_contact`) en+hi labels served by `GET /reviews/tags`, optional `text` ≤ 1000. Allowed when booking status
   is `completed` and within 14 days of `completed_at`; sets booking `completed → reviewed` through the existing transitions service
   (add the event if missing; do not change other transitions). Status `published | hidden` (admin hide/restore, audited). Pandit
   aggregates live in `pandit_rating_stats` (count, sum, per-star counts), updated in the same transaction. Public pandit/puja pages read
   stats only (`GET /pandits/:id/reviews` published ones, text shown, customer first name only).
2. **Review request at T+2 h:** a delayed job (jobId `review-request:<bookingId>`) on completion → `notify(customer, 'review_request')`
   (add the notification type with en/hi copy through the Phase 6 notification path; dedupeKey), plus a reconcile for lost jobs.
   Reminder once at T+3 days if no review.
3. **Credit:** on a published review, `LOYALTY_PORT.credit({ reason: 'review', refType: 'review' })` with points from `reviews_config`
   (placeholder 50, `is_placeholder`). A review with a text of ≥ 20 chars gets the same credit (no extra); hidden-for-abuse reviews
   credit is not clawed back (documented).
4. **Review-call queue** (`review_calls`, one per completed booking, created with the earning's observer path + reconcile): `due_by =
   completed_at + 24 h`, `status pending | in_progress | done | unreachable | skipped`, `assigned_to` (staff) claimed with a
   compare-and-set, attempts ≤ 3 (`unreachable` after 3). Script is a versioned singleton row `review_call_script` (en/hi text,
   `reviews.manage` edits, versioned; each call stores the version used). **Outcome form** (`POST /admin/review-calls/:id/outcome`):
   `reached`, `satisfaction` 1–5, `onTime` bool, `contactSharedOffPlatform` bool, `askedExtraMoney` bool, `qualityConcerns` text ≤ 1000,
   `notes` text ≤ 1000. `contactSharedOffPlatform` or `askedExtraMoney` ⇒ `TRUST_FLAG_PORT.raise({ kind: 'review_call', severity:
   'high' for the first, 'normal' for the second, dedupeKey: 'review-call:<id>:<which>' })` against the pandit's user id. Queue view:
   filters status/overdue/assignee, sorted by `due_by`, shows booking code, customer first name + masked phone only to the assigned
   caller after claim, puja, pandit name. Permission `reviews.manage` (the queue) and `trust.review` is NOT needed.
5. Customer endpoints: `POST /bookings/:id/review`, `GET /bookings/:id/review`, `GET /reviews/tags`. Admin: `GET /admin/reviews`
   (filters rating/status/pandit), `POST /admin/reviews/:id/hide|restore`, `/admin/review-calls*`, `/admin/review-script`,
   `/admin/reviews/config`.

### 9c Trust v1 (all rule-based, no ML)
1. **Flag kinds** extended to `contact_sharing | review_call | anomaly | mystery_shop` in `0023_trust_v1.sql` (replace the check; make
   `trust_flags.booking_id` nullable because anomalies are about a pandit, not a booking; adjust the `(booking,user)` index usage and the
   existing detail view, keep Phase 6 behaviour and tests green). Add `subject_pandit_id` nullable and `dedupe_key` unique-when-not-null.
   Implements `TRUST_FLAG_PORT`. Existing `trust.review` permission governs the queue and resolution.
2. **Anomaly SQL jobs** (nightly scheduled job `trust.anomalies`, idempotent per day through `dedupe_key`; thresholds in an editable
   versioned `trust_rules` singleton, placeholders marked): (a) *online but rejecting*: pandit `is_online` and ≥ 70 % of ≥ 10 offers in
   the last 7 days rejected or expired; (b) *repeat-then-drop*: a customer–pandit pair with ≥ 3 completed bookings in 90 days that then has
   no booking together in 45 days while both stayed active (customer booked others or the pandit completed others) — flagged `normal`.
   Evidence is counts and ids only. Queries must be indexed and tested with `EXPLAIN` notes in comments.
3. **Mystery shops** (`mystery_shops`): admin creates an assignment (pandit, optional booking, shopper = staff user, due date, checklist
   text), shopper records outcome `pass | fail | inconclusive` + notes; `fail` raises a `mystery_shop` flag `high`. Status
   `assigned | done | cancelled`. Permission `trust.review`.
4. **Penalty ladder** (`penalties`): ladder step is computed from the pandit's approved penalties in the last 180 days:
   step 1 = **warning + ₹2,000 deduction**, step 2 = **suspension + ₹5,000 deduction**, step 3 = **deactivation** (no deduction, remaining
   open deductions stay). An admin with `trust.review` **proposes** from a reviewed flag (`POST /admin/trust/flags/:id/penalty`, reason
   required); a **different** admin holding `payouts.manage` **approves or rejects** (four-eyes; same person → 403 `SELF_APPROVAL`);
   approval applies in one transaction: pandit status via the existing pandit verification state machine (`approved → suspended`,
   `→ deactivated`; reuse its transition API, do not write the column directly), deduction through `DEDUCTION_PORT`, audit row, and a
   notification to the pandit. Amounts in `trust_rules` (placeholders 200000 / 500000 paise). Suspension auto-lifts only by an existing
   admin reinstate action (not built here). Pandit sees warnings/penalties on their account (`GET /pandit/penalties`) with the reason text.
5. Admin endpoints under `/admin/trust/*` extend the existing controller (flags list gains `kind` filter, `subject`), plus
   `/admin/trust/mystery-shops*`, `/admin/trust/penalties*`, `/admin/trust/rules`, `/admin/trust/anomalies/run` (manual run, idempotent).

### 9d Rewards
1. **Pandit milestones**: tiers at **25 / 100 / 250 / 500** completed bookings (lifetime, counted from completed bookings). `reward_tiers`
   (editable: `threshold`, names en/hi, `bonus_paise` placeholder 0, `perks_text` en/hi). `pandit_milestones` (unique pandit+tier,
   `achieved_at`) written by the booking-completed observer + a nightly reconcile (never double-awards). Achieving a tier notifies the
   pandit and, if `bonus_paise > 0`, calls `BONUS_PORT.creditBonus` (refType `milestone`). `GET /pandit/rewards` → current tier, count,
   next threshold, progress, achieved list. Tier is **display + bonus only**; do not change dispatch ranking here.
2. **Loyalty ledger**: `loyalty_ledger` append-only (trigger blocks update/delete), `user_id`, `points` signed int, `reason`, `ref_type`,
   `ref_id`, unique `(reason, ref_type, ref_id)`; **balance = sum, never stored**. Implements `LOYALTY_PORT`. Earn on completed booking:
   `floor(taxablePaise / 100 / 10)` points (1 point per ₹10, `loyalty_config` placeholder, versioned). Redemption at checkout is **out of
   scope** (documented, so no change to the payment flow); admin may add a signed adjustment (reason mandatory, audited, `rewards.manage`).
   `GET /me/loyalty` (balance + cursor history), no mutable balance column anywhere.
3. **Referrals**: each user gets a unique 8-char code lazily (`GET /me/referral` → code, share text, stats). `POST /me/referral/apply
   { code }` allowed once, only before the user's first booking; blocks self-referral, an already-referred user, and a referrer of the
   same verified phone. `referrals` row `pending → rewarded` when the referee's **first booking completes**; both get points
   (`loyalty_config` placeholder 200 each) through the ledger, idempotent. Admin: `/admin/rewards/tiers`, `/admin/rewards/config`,
   `/admin/rewards/referrals`, `/admin/rewards/loyalty/adjust`, `/admin/rewards/loyalty/:userId`.

### 9e Samagri
1. Tables: `samagri_kits` (per puja type, name en/hi, `sku`, items jsonb `[{nameEn,nameHi,qty,unit}]`, `price_paise` nullable, status
   `draft | active | retired`), `pickup_points` (name, city, state, pincode, address, active), `kit_stock` (kit × pickup point, `on_hand`
   ≥ 0 check), `kit_stock_movements` (append-only: `delta`, `reason receive|issue|adjust|void`, actor), `kit_units` (one per physical
   kit: `code` unique, `signature`, `kit_id`, `pickup_point_id`, `status issued | picked_up | used | void`, `booking_id`,
   `picked_up_by_pandit_id`, `picked_up_at`). Add the missing FK `puja_types.samagri_kit_id → samagri_kits(id) on delete set null`
   (the column exists since 0009 with no FK; validate existing rows are null first, in the migration comment).
2. **Ed25519 QR.** Payload `TK1.<code>.<sig>`, `code` = 12 chars from `[A-HJ-NP-Z2-9]` (crypto random, no ambiguous characters), `sig` =
   base64url Ed25519 signature (Node `crypto`) over the UTF-8 string `tredeva-kit:v1:<code>:<kitId>`. Env `KIT_SIGNING_PRIVATE_KEY`
   (PKCS8 PEM, base64-wrapped, optional; absent → generation disabled with a clear 503 `KIT_SIGNING_NOT_CONFIGURED`) and
   `KIT_SIGNING_PUBLIC_KEY` (SPKI PEM base64; verification works with the public key alone, which is what the Trideva Store receives or
   the Store signs and we only verify; support both). Provide `scripts/generate-kit-keypair.ts` that prints a keypair to stdout only
   (never writes the private key into the repo). Verification is constant-time on the code lookup path, never leaks which part failed
   beyond `VALID | INVALID | VOID | UNKNOWN`.
3. **Public** `GET /verify/:code` (no auth, rate-limited, no PII): `{ status, kit: { name, nameEn/nameHi, items }, pickupPoint city,
   issuedAt }` only for a valid unit; anything else is the same 404-shaped `{ status: 'INVALID' }` without detail. QR image rendered
   client-side from the payload; backend returns the payload string and a printable label endpoint (`GET /admin/samagri/units/:id/label`
   → JSON the frontend prints).
4. **Pandit scan**: `POST /pandit/kits/scan { payload, bookingId }` — only the booking's assigned pandit, booking `pandit_assigned |
   pandit_en_route`, unit `issued` at a pickup point in the pandit's service area (just require the pickup point to exist; no geo check),
   signature verified; marks `picked_up`, decrements nothing further (stock was decremented when the unit was issued), links the booking,
   writes a booking event note, notifies the customer ("samagri kit collected"). Re-scan of the same unit by the same pandit is
   idempotent; another pandit's scan of a taken unit → 409 `KIT_ALREADY_TAKEN`. Customer booking detail gains `samagriKit: { name, items,
   status }` when the puja type has a kit (extend the existing booking-detail-extras surgically). Admin: kits CRUD, pickup points,
   stock receive/adjust, `POST /admin/samagri/units` (issue N units for a kit at a pickup point, decrementing stock atomically; fails if
   insufficient), unit list/void. Permission `samagri.manage`.

### 9f Frontend (after backend slices land; reads the real controllers, not guesses)
Customer: review prompt + `/bookings/[id]/review`, review tags in en/hi, `/account/loyalty` (balance, history) and `/account/referral`,
samagri kit card on booking detail. Pandit: `/pandit/earnings` (pending vs paid, items, payouts), `/pandit/rewards` (tier progress),
`/pandit/penalties`, kit scan (camera via `BarcodeDetector` with a manual-entry fallback). Public: `/verify/[code]`. Admin: reviews,
review-calls queue (+ script editor + outcome form), payouts (config banner for placeholder, batches with approve, payouts retry,
deductions, ledger), trust extensions (kind filter, mystery shops, penalties with propose/approve, rules, anomaly run), rewards
(tiers, config, referrals, adjust), samagri (kits, pickup points, stock, units + print label). Mirror the 4 new permissions in
`frontend/src/lib/permissions.ts`, admin nav, and messages (en + hi). Same test bar as Phase 8 frontend.

## Verification bar (every slice)
Backend: `npx tsc --noEmit`, `npx eslint` on the slice's files, unit specs for all pure logic and services (in-memory repos), HTTP e2e for
the controllers in `backend/test/` following existing e2e specs, migration SQL reviewed against the Drizzle schema by hand (they must
agree: column names, checks, indexes), money math with golden tests. Do not run the whole repo's lint (58 known pre-existing errors).
Report: what is built, what is `UNVERIFIED`, every env var added, every shared file touched, open business numbers.
