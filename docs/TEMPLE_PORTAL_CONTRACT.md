# Temple portal: credentials issued by us, stats for chadawa + temple pujas, temple-side decisions: API contract

Single source of truth for backend and frontend. Extends `docs/PHASE7_CONTRACT.md` (which left the portal out of scope and gave the
`temple_admin` role no permissions) and everything before it (envelope, Firebase auth, ids, timestamps, strict zod bodies, non-UUID ids
→ 400 `VALIDATION_ERROR`, integer paise, outbox + `JobQueue` + `notify()`, `EmailSender`, audit in the same transaction). Routes are
under `/api/v1`. Migration `0019_temple_portal.sql` (written, **not applied**: the user applies it, same as before; never edit applied
migrations 0000–0018). `staff_permissions_permission_check` is NOT touched (the portal uses a role + membership, not staff permissions).

Scope: (1) **admin issues portal credentials** to a temple (nobody can self-register); (2) a signed-in temple user sees **all stats**
for their own temple: chadawa (offerings received, transfers, refunds), temple puja bookings (seats, fill rate, revenue, commission,
net), settlement statements, receipts, devotee/sankalp rosters; (3) the temple takes the **operational decisions** listed in decision 6
and files **requests** for the ones that touch money or the catalogue, which an admin approves or rejects. Out of scope: payouts
initiated by the temple, bank/KYC editing, commission/fee changes, refunds, anything on other temples.

## Decisions made (change here first, then in code)

1. **Identity.** Firebase email + password, exactly like pandit accounts issued by hiring (`HiringAccountService` is the template:
   Firebase user created with a generated temporary password shown to the admin ONCE, `users` row, role `temple_admin`,
   `must_change_password = true`, `PasswordChangedGuard` / `RequirePasswordChanged` until the user sets their own password, rollback of the
   Firebase user if the DB transaction fails, email-in-use never reveals whose it is, the password is never logged, stored, audited or
   put in an error). Reuse `generateTemporaryPassword`, `FIREBASE_ACCOUNT_ADMIN`, `ClaimsService`, `PII_CRYPTO` email encryption/hash.
   Do not copy-paste the hiring code: extract the shared parts into a small common helper only if it is a clean, low-risk refactor
   that leaves the hiring tests green; otherwise duplicate minimally and note it.
2. **Membership, not just a role.** `temple_users` links a user to exactly ONE temple with a portal role `owner | manager | viewer`
   and `status active | disabled`. Every `/temple/*` request resolves the temple **only from the caller's active membership**
   (`TempleScopeGuard` sets `req.templeScope = { templeId, portalRole, userId }`); a temple id is never accepted from the client for any
   `/temple/*` route. A user with the role but no active membership, a disabled membership or a temple whose `status = 'suspended'`
   gets 403 `TEMPLE_ACCESS_DENIED` (suspended temple: read-only stats still allowed, writes refused with 409 `TEMPLE_SUSPENDED`).
   Cross-temple access is impossible by construction; add tests that prove two temples never see each other's rows on every endpoint.
3. **Portal roles.** `viewer`: all read endpoints. `manager`: viewer + the direct decisions + filing requests. `owner`: manager +
   deciding on requests the temple itself withdraws, and downloading settlement statements/receipts (managers may too; viewers may not
   see settlement money? **No: viewers see stats including money but cannot download CSV/PDF exports**). Credentials are issued only by
   admins (`temples.manage`); temples cannot create users. One temple may have several users.
4. **Privacy of devotees.** A temple sees devotee **name and sankalp names** (needed to perform the puja), city is not shown, and never
   phone, email, address, user id, payment ids, provider order ids or card/UPI details. Receipt numbers and Trideva references (`TC-`,
   `TB-`) are shown. Money shown to the temple: offering, commission (puja bookings), net transferred, transfer status. The convenience fee
   Trideva keeps on chadawa is NOT part of the temple's view (it is Trideva's, not the temple's money).
5. **Stats are computed server-side from the real tables** (no client-side aggregation of raw rows), in **IST** days, with an
   inclusive `from`/`to` (`YYYY-MM-DD`, max span 366 days, default last 30 days) and a `compare=true` option that returns the previous
   period of the same length. Only `paid` chadawa transactions count as received; `refunded` are reported separately; `failed`/`created`
   never count. Puja bookings count as sold when `confirmed` (or completed/attended if such a status exists; read
   `TEMPLE_BOOKING_STATUSES`). Money is integer paise everywhere; ratios are integers in basis points or a documented rounded percent.
   Queries must use the existing indexes or add new ones in 0019 (explain why in a comment); no unbounded scans per request. A short
   (30 s) in-process cache keyed by temple + range is allowed, never shared across temples.
6. **Decisions the temple takes DIRECTLY (manager/owner, audited, `409 TEMPLE_SUSPENDED` when suspended):**
   a. pause / resume a **chadawa offering** (`is_active`), and edit its display text (name, description, en + hi);
   b. pause / resume a **temple puja** (`is_active`; stops new bookings, never touches existing ones);
   c. **create future slots** for an existing temple puja (starts in the future, capacity 1..puja capacity, no overlap with the same
      puja's other open slots), change a slot's capacity (never below `booked`), **close** a slot (stop new bookings, existing stay
      valid) and **reopen** it (only if still in the future);
   d. set / replace / clear the **live stream URL and recording URL** of its own slots (normalised by the existing `stream-url.ts` rules,
      never returned by any public route).
7. **Decisions that need ADMIN APPROVAL (temple files a request, admin approves/rejects, approval applies it atomically):**
   `offering_create`, `offering_change_amount` (amount/min/max), `puja_create` (new temple puja type + price + viewing modes + capacity),
   `puja_change_price`, `slot_cancel` (a slot that already has confirmed bookings: approval cancels the slot and **queues the existing
   refund path for each booking**; the temple itself can never refund), `profile_change` (description / images text). A request has a
   free-text `reason` (3..1000), a validated `payload` per kind (strict zod, same validations as the admin endpoints that already
   exist), states `pending | approved | rejected | withdrawn`, `decided_by`, `decided_at`, `decision_note` (required on reject).
   A temple may have at most 20 pending requests and one pending request per `(kind, target)`. Applying an approved request re-runs
   the target's current validation (the world may have changed): if it no longer applies the approval answers 409 and the request
   stays `pending`. Reuse the existing admin services to apply (do not duplicate business rules).
8. **Never available to the portal:** commission, convenience-fee config, linked-account/bank data, onboarding data, refunds, other
   temples, staff data, anything under `/admin/*`. Responses never include internal fields (`providerOrderId`, `linkedAccountId`, ...).
9. **Notifications.** Admins are notified (existing `notify()` / outbox pattern) when a request is filed; the requesting temple user is
   emailed when it is decided (reuse `EmailSender`; plain, bilingual en/hi text, no HTML tracking). Credentials are NEVER sent by
   email or notification: the admin hands them over (shown once on screen).
10. **Audit.** Every portal write and every admin credential/request action is written to the existing audit log in the same
    transaction (actor, temple, target, before/after for text and capacity changes, never secrets). The audit log must show the actor
    as the temple user (so admins can tell portal changes from admin changes): use a distinct action prefix `temple_portal.*`.
11. **Rate limits and safety.** Portal routes use the existing throttler defaults; credential issuance/reset are throttled harder
    (10/hour per admin). Exports are limited to 50,000 rows and stream as CSV with a formula-injection guard (cells starting with
    `= + - @ \t \r` are prefixed with `'`), UTF-8 with BOM for Excel, filename `tredeva-<temple-slug>-<what>-<from>_<to>.csv`.
12. **Sign-in surface.** `/temple-portal/sign-in` is a public page; `/temple-portal/*` is gated by role `temple_admin` + active
    membership, with the forced password change first (same flow as `/pandit/change-password`). Admin and customer roles never reach
    portal pages and vice versa. Indexed `noindex`. Bilingual en + hi like everything else.

## Data model (`0019_temple_portal.sql`, mirrored in `backend/src/db/schema/temple-portal.ts`; RLS on, no policies, like every table)

- `temple_users`: `user_id` pk → `users(id)` on delete restrict, `temple_id` → `temples(id)` on delete restrict, `portal_role`
  (`owner|manager|viewer`), `status` (`active|disabled`), `display_name`, `created_by` → users, `created_at`, `updated_at`,
  `disabled_at?`, `last_seen_at?`. Index on `(temple_id, status)`. A user belongs to exactly one temple (pk on `user_id`).
- `temple_change_requests`: `id` uuid pk, `temple_id`, `requested_by` → users, `kind` (the 6 kinds above), `target_type?`,
  `target_id?` (uuid of the offering / puja / slot), `payload` jsonb (object, size-capped by a check), `reason`, `status`,
  `decided_by?`, `decided_at?`, `decision_note?`, `applied_at?`, `created_at`. Partial unique index: one pending request per
  `(temple_id, kind, coalesce(target_id, zero-uuid))`. Index for the admin inbox `(status, created_at)` and per temple.
- Checks for every enum/range/length; `updated_at` triggers where tables have one. Any new function sets `search_path` (the earlier
  trigger functions lack it and the Supabase advisor flags them; do not repeat that).
- Add any extra indexes the stats queries need (document why).

## Endpoints

All `/temple/*` routes: Firebase auth, role `temple_admin`, active membership (`TempleScopeGuard`), `RequirePasswordChanged`.
Read = viewer+, write = manager+, export/download = manager+. Errors use the shared envelope.

**Identity / profile**
- `GET /temple/me` → `{ user: { id, displayName, portalRole }, temple: { id, slug, name, nameHi, city, state, status, bookable, commissionBps }, linkedAccountStatus }`
  (`commissionBps` is shown because it is the temple's own settlement term; no other money config).

**Stats (read)**
- `GET /temple/stats/overview?from&to&compare` → `{ range, chadawa: { receivedCount, offeringPaise, transferredPaise, pendingTransferPaise, failedTransferCount, reversedPaise, refundedCount, refundedPaise, avgOfferingPaise, uniqueDevotees }, pujas: { bookingsConfirmed, grossPaise, commissionPaise, netPaise, seatsSold, seatsOffered, fillRateBps, cancelledCount, refundedPaise }, upcoming: { slots, seatsBooked }, previous?: <same shape> }`
- `GET /temple/stats/timeseries?from&to&metric=chadawa_offering|chadawa_count|puja_bookings|puja_gross&bucket=day|week|month` → `{ points: [{ bucket, value }] }` (zero-filled, IST).
- `GET /temple/stats/offerings?from&to` → per offering `{ offeringId, name, nameHi, count, offeringPaise, shareBps, avgPaise, isActive }`; `GET /temple/stats/pujas?from&to` → per temple puja `{ templePujaId, name, bookings, grossPaise, seatsSold, seatsOffered, fillRateBps, isActive }`.
- `GET /temple/stats/festival-days?from&to` is **not** built (note in report if skipped).

**Lists (read, cursor pagination, filters, newest first)**
- `GET /temple/chadawa/transactions` (filters: status, transferStatus, offeringId, from, to, q = reference/devotee name) → `{ items: [{ id, reference, createdAt, paidAt?, offeringName, offeringPaise, devoteeName?, sankalpNames?, status, transferStatus, refundedPaise, receiptNumber? }], nextCursor }`; detail `GET /temple/chadawa/transactions/:id`.
- `GET /temple/chadawa/receipts/:transactionId` → PDF stream (manager+; the receipt exists only for paid transactions of this temple).
- `GET /temple/bookings` (filters: status, pujaId, slotId, from, to, q) → `{ items: [{ id, reference, createdAt, pujaName, slotStartsAt, viewingMode, devoteeName?, sankalpNames?, pricePaise, commissionPaise, netPaise, status, transferStatus }], nextCursor }`.
- `GET /temple/pujas` → temple pujas with price, capacity, modes, `isActive`, upcoming slot count, pending requests on them.
- `GET /temple/slots?from&to&pujaId&status` → slots `{ id, pujaName, startsAt, endsAt, capacity, booked, status, hasStream, hasRecording }`; `GET /temple/slots/:id/roster` → `{ slot, attendees: [{ reference, devoteeName, sankalpNames, viewingMode, status }] }` (confirmed only; names for the puja).
- `GET /temple/offerings` → offerings incl. `isActive`, pending requests.
- `GET /temple/settlements?from&to` → `{ totals: { grossPaise, commissionPaise, netPaise, processedPaise, pendingPaise, failedPaise }, lines: [...] }` reusing the Phase 7b settlement service scoped to the temple.

**Exports (manager+; CSV; decision 11):** `GET /temple/export/chadawa`, `/temple/export/bookings`, `/temple/export/settlements`, `/temple/export/roster/:slotId`.

**Direct decisions (manager+, decision 6; each returns the updated resource)**
- `PATCH /temple/offerings/:id` `{ isActive?, name?, nameHi?, description?, descriptionHi? }`
- `PATCH /temple/pujas/:id` `{ isActive? }`
- `POST  /temple/pujas/:id/slots` `{ startsAt, endsAt, capacity }` · `PATCH /temple/slots/:id` `{ capacity?, status?: 'open'|'closed', streamUrl?: string|null, recordingUrl?: string|null }`
  (`cancelled` is not settable here: use a `slot_cancel` request).

**Requests (manager+)**
- `POST /temple/requests` `{ kind, targetId?, payload, reason }` → 201; `GET /temple/requests?status` ; `GET /temple/requests/:id` ; `POST /temple/requests/:id/withdraw`.

**Admin (permission `temples.manage`, audited, `no-store`)**
- `POST /admin/temples/:templeId/portal-users` `{ loginEmail, displayName, portalRole, temporaryPassword? }` → `{ userId, loginEmail, temporaryPassword, loginUrl }` (password in this one response only).
- `GET /admin/temples/:templeId/portal-users` → `[{ userId, displayName, loginEmail (masked like other admin PII views), portalRole, status, lastSeenAt, mustChangePassword, createdAt }]`.
- `POST /admin/temples/:templeId/portal-users/:userId/reset-password` (new one-time temporary password, forces change, revokes refresh tokens via the existing mechanism) · `POST …/disable` · `POST …/enable` · `PATCH …/:userId` `{ portalRole?, displayName? }`.
- `GET /admin/temple-change-requests?status&templeId` · `GET /admin/temple-change-requests/:id` · `POST …/:id/approve` `{ note? }` · `POST …/:id/reject` `{ note }`.

## Error codes (new)

`TEMPLE_ACCESS_DENIED` 403, `TEMPLE_SUSPENDED` 409, `PORTAL_USER_EXISTS` 409, `PORTAL_USER_NOT_FOUND` 404, `TEMPLE_REQUEST_NOT_FOUND` 404,
`TEMPLE_REQUEST_LIMIT` 409, `TEMPLE_REQUEST_DUPLICATE` 409, `TEMPLE_REQUEST_NOT_PENDING` 409, `TEMPLE_REQUEST_NOT_APPLICABLE` 409,
`SLOT_NOT_EDITABLE` 409 (past or cancelled slot), `SLOT_OVERLAP` 409, `SLOT_CAPACITY_BELOW_BOOKED` 409, `EXPORT_TOO_LARGE` 413,
`RANGE_TOO_LARGE` 422. Reuse existing codes (`EMAIL_IN_USE`, `PASSWORD_CHANGE_REQUIRED`, `VALIDATION_ERROR`) where they fit.

## Build order and ownership

- **TP-A Backend:** `backend/src/modules/temple-portal/` (guard, stats, lists, exports, direct decisions, requests, credentials, admin
  endpoints), `0019_temple_portal.sql`, `backend/src/db/schema/temple-portal.ts`, tests (unit + e2e incl. the cross-temple isolation
  matrix on every endpoint, role matrix viewer/manager/owner, suspended temple, credential lifecycle, request lifecycle incl. approval
  re-validation). Shared files (`app.module.ts`, `workers.module.ts`, `outbox-topics.ts`, README, `db/schema/index.ts`): small surgical
  Edits, re-read first.
- **TP-B Frontend:** `/temple-portal/sign-in`, gated `/temple-portal/(portal)/…` pages: dashboard (stat cards, comparison deltas,
  time series and per-offering/per-puja breakdowns as accessible charts with a table fallback), chadawa transactions, puja bookings,
  slots + roster, offerings/pujas with the direct decisions, settlements, requests (file/withdraw/track), account + change password;
  admin: a "Portal access" section on the admin temple page (issue/reset/disable, one-time password display with copy button and a
  clear "shown once" warning) and an admin "Temple requests" inbox page. Replace the `ComingSoon` temple-portal page. en + hi for every
  string (Hindi is model-drafted; say so), phone widths 320–768 with no horizontal overflow and tap targets ≥ 44 px, `noindex`.
  Charts follow the `dataviz` skill guidance (accessible colours, light/dark, labelled axes, no chart-junk).

## Test requirements (unit + e2e only in this build session; no real Firebase)

Backend: typecheck + lint clean on new files, existing suites green (3125 unit / 318 e2e baseline; do not regress), new unit + e2e for
everything above, migration validated on PGlite and **not applied**. Frontend: typecheck + eslint + vitest green (1790 baseline),
pure logic (range presets, delta formatting, request payload builders, CSV link building, role-gating) as unit-tested modules.
**Not testable here (list honestly):** real Firebase sign-in/credentials, real Razorpay transfer data, browsers/devices.
