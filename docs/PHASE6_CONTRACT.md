# Phase 6 — Dispatch, pandit jobs, live tracking, chat, calls: API contract

Single source of truth for backend and frontend. Extends `docs/PHASE2_CONTRACT.md` … `PHASE5_CONTRACT.md` (same envelope,
auth, ids, timestamps, strict zod bodies, non-UUID ids → 400 `VALIDATION_ERROR`, owner-only 404s, integer paise, outbox +
`JobQueue` + workers from Phase 5). All HTTP routes are under `/api/v1`; sockets are on the same origin at `/socket.io`.

Scope (from `docs/EXECUTION_PLAN.md` Phase 6): matching and sequential offers with a 60 s accept timer, pandit Jobs screen
(realtime offers, accept/reject, today's schedule), door OTP, live tracking, chat with a contact-sharing detector, in-app voice
calls (LiveKit), one `notify()` service. **Exit (later, not part of this build session):** a full offline-puja flow on staging with
real phones.

## Build order and ownership (each slice owns its modules and its migration)

- **6a Dispatch core (backend):** `modules/dispatch`, `modules/notifications`, pandit job lifecycle + door OTP; migration
  `0012_dispatch.sql`.
- **6b Realtime (backend):** `modules/realtime` (Socket.IO gateway + Redis adapter), `modules/tracking`, `modules/chat`,
  `modules/trust`, `modules/calls`; migration `0013_realtime.sql`. 6b may rely on 6a only through the interfaces named below
  (`NotificationsService.notify`, the bookings state machine events); agree on nothing else.
- **6c Frontend:** pandit jobs/portal screens, customer live booking page additions, admin dispatch + trust pages.
Migrations 0000–0010 are applied live; **0011 is Phase 5's seller/credit-note migration (other agent)**. Never edit an applied
migration; do **not** apply 0012/0013 live (the user does that). Shared files (`app.module.ts`, `env.schema.ts`, README,
docker-compose, render.yaml): make small surgical `Edit`s and re-read right before editing, another agent edits them too.

## Decisions made (change here first, then in code)

1. **Matching is a pure ranking over an SQL candidate set.** Candidate SQL (PostGIS) returns eligible pandits with
   `distanceKm`, `jobsLast7d`, `rating`; a pure `rankCandidates()` scores them. Eligible = `status = 'approved'`, not blocked on the
   booking's IST date, specialization slug equals the puja type's slug, booking language ∈ pandit languages, booking location within
   `service_radius_km` of `service_location` (or within `travel_radius_km` when `travel_outside_city`), weekly availability window
   covers `[start − buffer, end]` (same rule and buffer as Phase 5 slots), no overlapping active booking (same busy range as the DB
   exclusion constraint), and `is_online` **only** when the slot starts within 120 min. Online-mode bookings skip the radius.
2. **Ranking** (weights are named constants, golden-tested): `score = 0.5·(1 − distance/maxDistance) + 0.3·(rating/5) + 0.2·(1 −
   jobsLast7d/maxJobs)`; ties broken by lowest `jobsLast7d`, then pandit id. `rating` defaults to 4.0 until reviews exist (reviews are
   a later phase), so it is neutral and constant today. The top **N = 5** are offered.
3. **Sequential offers, one at a time.** Offer to rank 1; its `expires_at = now + 60 s`; a delayed BullMQ job
   `dispatch.offer-timeout` (job id `offer-timeout:<offerId>`) expires it and offers the next. Accept → apply the existing
   state-machine event `assign_pandit` (system actor, `meta.offerId`), which already sets `pandit_id`; if the DB exclusion constraint
   rejects it (pandit got busy), mark the offer `failed` and move on. After N offers or no candidates → run status `manual` and the
   booking lands in the admin queue + admins are notified. The Phase 5 admin `POST /admin/bookings/:id/assign` stays the manual
   fallback and **cancels any active run** (offers → `cancelled`).
4. **When dispatch starts:** from the existing outbox topic `booking.confirmed`. If the slot is within `DISPATCH_WINDOW_HOURS` (24,
   constant) it starts immediately; otherwise a delayed job `dispatch.start` runs at `scheduled_for − 24 h`. Admin can force-start
   (`POST /admin/dispatch/bookings/:id/start`). A cancelled booking cancels its run (hook into the cancel transition). A pandit
   un-assign (`unassign_pandit`) starts a **new run** excluding the previous pandit.
5. **Pandit lifecycle events** use the existing state machine: `pandit_depart` (assigned → en_route), `pandit_arrive` (en_route →
   arrived, also automatic by geofence), `start` (arrived → in_progress, **requires the door OTP**), `complete` (in_progress →
   completed). Every call goes through `BookingTransitions.apply` with actor role `pandit` (or `system` for the geofence).
6. **Door OTP:** 4 digits generated when the booking becomes `pandit_assigned`, **never earlier**; stored as AES-GCM envelope
   (`otp_enc`, the customer must be able to read it) plus an HMAC (`otp_hash`, with the PII pepper) for verification; shown to the
   customer only while the booking is `pandit_assigned | pandit_en_route | pandit_arrived`. Verification is constant-time; **5 wrong
   attempts per booking lock it for 15 min** (state in the table, so it survives restarts; an additional Redis rate limit of 10 tries
   per pandit per hour across bookings). `POST /pandit/jobs/:id/start { otp }` → 409 `OTP_INVALID` (with `attemptsLeft`), 423
   `OTP_LOCKED` (with `retryAfterSeconds`). Admin can unlock/regenerate (`POST /admin/bookings/:id/otp/reset`, audited).
7. **Pandit sees customer details only after assignment:** first name, address (decrypted), phone is **never** shown (contact goes
   through in-app chat/call). Offers show puja, mode, time, city/area, distance and the pandit's earning hint **only if** the data
   exists (no payout model yet: omit the field; Phase 8 adds payouts). The exact address is withheld from an offer.
8. **`notify(userId, template, data, opts?)`** is the only way to message a user. Channels: `inapp` (always, table row), `push`
   (FCM web via `firebase-admin` messaging, to the user's registered tokens), `email` (ZeptoMail sender from Phase 5). Priority:
   `urgent` (offer, assigned, OTP ready, pandit arrived/en route, call) → push first, email fallback when no token or push fails;
   `normal` → inapp + email; `low` → inapp only. SMS is deferred (no DLT). Every send records one `notification_deliveries` row per
   channel attempt. Templates are code (en + hi, typed data), unknown templates are a compile error. Delivery is queued
   (`notify.deliver` job), never inline in a request.
9. **Realtime = Socket.IO inside the API process** with the Redis adapter (`@socket.io/redis-adapter`), so API replicas can scale
   later. Handshake auth = Firebase ID token (same verification as HTTP, including role claims; revocation checked like HTTP in
   staging/prod). Rooms: `user:<userId>` (everyone, joined automatically) and `booking:<bookingId>` (joined by explicit
   `booking.join` after the server checks: customer owner, assigned pandit, or admin). Server → client events are listed below; the
   client never sends events other than the ones listed. Every inbound event is zod-validated and rate-limited; unknown events are
   dropped. If Redis is absent (dev only) the in-memory adapter is used.
10. **Tracking:** the pandit PWA emits `tracking.ping { bookingId, lat, lng, accuracy?, ts }` about every 5 s **only** while the
    booking is `pandit_en_route | pandit_arrived` (server-enforced, and only from the assigned pandit). Server rate limit: drop pings
    closer than 2 s apart; reject lat/lng out of range, accuracy > 500 m, `ts` skew > 60 s. Latest point stored in Redis
    (`track:<bookingId>` hash with `lat,lng,acc,ts`, TTL 120 s, plus `GEOADD` into `track:geo` for admin maps) and broadcast as
    `tracking.location` to `booking:<id>`. **No GPS ever touches Postgres** except one summary row at completion
    (`booking_tracking_summary`: distance_m, duration_s, ping_count, started_at, ended_at). ETA: `EtaProvider` interface;
    `HaversineEtaProvider` default (`distance × 1.35 / 22 km/h`, floor 1 min) computed every ping; `AwsRoutesEtaProvider`
    (AWS Location Routes `CalculateRoutes`, reuse `AWS_LOCATION_API_KEY`/region) used when configured, refreshed **at most every 150 s
    per booking** (cache in Redis), falling back to haversine on any error. `tracking.eta { bookingId, etaMinutes, distanceKm, source }`
    is broadcast with each refresh. **Geofence:** two consecutive pings within 100 m of the booking location while `pandit_en_route` →
    system `pandit_arrive`. Late/stale (> 90 s without ping while en route) raises a `tracking.stale` event to the customer room
    (informational) and one admin-visible log line, nothing automatic.
11. **Chat:** one room per booking, persisted in Postgres, **open from `pandit_assigned`** through 2 h after `completed_at`
    (read-only afterwards; `chat.closed` event), **message bodies purged 24 h after completion** (a delayed job sets
    `body_enc = null`, `masked_body = null`, `purged_at`; rows stay for audit counts). Sending needs the sender to be the booking's
    customer or assigned pandit. Body 1..1000 chars, max 20 messages / minute / user. Text only.
12. **Contact-sharing detector** (pure, `chat/contact-detector.ts`, golden-tested with ≥ 80 cases in en/hi/Hinglish, including false
    positives such as prices, pincodes, dates, booking codes, "9 baje"): flags Indian mobile numbers (10 digits starting 6-9; spaces,
    dashes, dots, `+91`/`0091`/`91` prefixes, digits split across words), digits **written as words** (English and Hindi, in Latin and
    Devanagari: "nine eight seven…", "नौ आठ सात…", ≥ 8 digit-words in sequence), emails, UPI ids (`name@bank`), social handles and links
    (`@handle`, instagram/insta/telegram/t.me/facebook/fb.me, wa.me), and phrases ("call me directly", "whatsapp", "WhatsApp pe", "number de do",
    "mere number pe", "direct baat", "bahar milo", "off the app"). A flagged message is stored with `flagged = true`, **masked for the
    recipient** (matched spans replaced by `••••`), the original kept encrypted (`body_enc`) for admin review, and a `trust_flags` row
    created (`kind`, `evidence` jsonb with matched categories only, no raw text). The sender sees their own message unmasked with a
    gentle "contact sharing isn't allowed" notice. 3 flags by one user in a booking → `trust_flags.severity = 'high'` + admin
    notification. The detector must be fail-open for delivery (a detector bug never blocks chat) but fail-loud (Sentry).
13. **Calls (LiveKit):** `POST /bookings/:id/call/token` → `{ url, token, room, expiresAt }`. Only the booking's customer and assigned
    pandit; only while status ∈ `pandit_assigned | pandit_en_route | pandit_arrived | in_progress` and now ∈ `[scheduled_for − 30 min,
    scheduled_for + duration + 120 min]`; token TTL 15 min; room `booking-<bookingId>`; grants: join that room only, audio publish +
    subscribe, **no video, no data publish, no room admin**. JWT (HS256) is signed by hand with `LIVEKIT_API_SECRET` (no SDK dependency
    on the server). Without `LIVEKIT_URL/API_KEY/API_SECRET` → 503 `CALLS_NOT_CONFIGURED`. Each issuance writes a `call_sessions`
    row (who, when) and, for the first call of a booking, a `booking_events` row (`call_started`). The other party receives a
    `call.incoming` socket event + an `urgent` notification.
14. **Permissions:** `dispatch.manage` (admin dispatch queue, force start, candidates, OTP reset) and `trust.review` (trust flags). Both
    registered like `pricing.manage` (staff check constraint widened in the slice's migration, backend list, frontend catalogue).
15. **Privacy and audit:** chat originals and OTPs are encrypted at rest with the existing PII envelope; logs never contain bodies,
    OTPs, coordinates or tokens; every admin write is audited in the same transaction (`dispatch.*`, `trust.*`, `bookings.otp.reset`).
16. **Idempotency:** accept/reject/depart/arrive/start/complete are idempotent by state (repeating after success returns the current
    job, never an error that confuses a retrying client); offers accept is guarded by `for update` on the offer row and the booking row.

## Data model

### `0012_dispatch.sql` (6a)
| Table | Key columns |
|---|---|
| `dispatch_runs` | `id`, `booking_id`, `status` (`active, assigned, manual, cancelled, exhausted`), `excluded_pandit_ids` uuid[], `started_at`, `finished_at`, `candidate_snapshot` jsonb (ranked ids + scores, no PII), unique partial index: one `active` run per booking |
| `dispatch_offers` | `id`, `run_id`, `booking_id`, `pandit_id`, `rank`, `status` (`offered, accepted, rejected, expired, cancelled, failed`), `offered_at`, `expires_at`, `responded_at`, `reject_reason`; unique `(run_id, pandit_id)`; at most one `offered` per run (partial unique) |
| `booking_otps` | `booking_id` pk, `otp_enc`, `otp_hash`, `attempts`, `locked_until`, `verified_at`, `created_at`, `regenerated_at` |
| `notifications` | `id`, `user_id`, `template`, `data` jsonb, `priority`, `read_at`, `created_at` |
| `notification_deliveries` | `id`, `notification_id`, `channel` (`inapp,push,email`), `status` (`queued,sent,failed,skipped`), `error`, `attempted_at` |
| `push_tokens` | `id`, `user_id`, `token` unique, `platform` (`web`), `user_agent`, `created_at`, `last_seen_at` |
Also widens `staff_permissions` check with `dispatch.manage` and `trust.review`; RLS on, no policies; indexes for every FK and for
`dispatch_offers (pandit_id, status, expires_at)`, `notifications (user_id, created_at desc)`.

### `0013_realtime.sql` (6b)
| Table | Key columns |
|---|---|
| `chat_messages` | `id`, `booking_id`, `sender_id`, `sender_role` (`customer,pandit`), `body_enc`, `masked_body`, `flagged`, `created_at`, `purged_at`; index `(booking_id, created_at, id)` |
| `trust_flags` | `id`, `booking_id`, `user_id`, `message_id`, `kind` (`contact_sharing`), `severity` (`normal,high`), `evidence` jsonb, `status` (`open,reviewed,dismissed`), `reviewed_by`, `reviewed_at`, `created_at` |
| `booking_tracking_summary` | `booking_id` pk, `distance_m`, `duration_s`, `ping_count`, `started_at`, `ended_at` |
| `call_sessions` | `id`, `booking_id`, `user_id`, `issued_at`, `expires_at` |
`chat_closes_at` is derived (`completed_at + 2 h`), not stored. RLS on, no policies.

## Endpoints (HTTP)

### Pandit (`pandit` role, approved pandit only; owner-scoped; `no-store`)
| Method + path | Notes |
|---|---|
| `GET /pandit/jobs/offers` | live offers: `{ items: Offer[] }` (`status = offered`, not expired) |
| `POST /pandit/jobs/offers/:id/accept` | → `JobDetail`; 409 `OFFER_EXPIRED`, `OFFER_TAKEN`, `PANDIT_UNAVAILABLE` |
| `POST /pandit/jobs/offers/:id/reject` | `{ reason }` (enum: `busy, too_far, personal, other` + optional text ≤ 200) → 204 |
| `GET /pandit/jobs?scope=today\|upcoming\|past&cursor=&limit=` | `{ items: JobSummary[], nextCursor }` |
| `GET /pandit/jobs/:bookingId` | `JobDetail` (404 unless assigned to this pandit) |
| `POST /pandit/jobs/:bookingId/depart` · `/arrive` · `/start { otp }` · `/complete` | → `JobDetail` |

### Customer additions
`BookingDetail` gains (additive, from the Phase 5 type): `pandit: { firstName } | null` (already), `doorOtp: string | null` (only in the
three pre-start states), `chatOpen: boolean`, `callAvailable: boolean`, `tracking: { enabled: boolean; lastPoint: { lat, lng, ts } |
null; etaMinutes: number | null } | null`.
`GET /bookings/:id/chat/messages?cursor=&limit=` → `{ items: ChatMessage[], nextCursor, open: boolean, closesAt: string | null }`
(recipient view: masked), `POST /bookings/:id/chat/messages { body }` → `ChatMessage` (same limits as sockets; this is the HTTP fallback),
`POST /bookings/:id/call/token`. Pandits use the same chat/call routes under `/pandit/jobs/:bookingId/chat/messages` and
`/pandit/jobs/:bookingId/call/token`.

### Me
`POST /me/push-tokens { token, platform: 'web' }` (upsert), `DELETE /me/push-tokens { token }`, `GET /me/notifications?cursor=&limit=`
→ `{ items: Notification[], nextCursor, unread }`, `POST /me/notifications/:id/read`, `POST /me/notifications/read-all`.

### Admin
`dispatch.manage`: `GET /admin/dispatch/queue` (bookings in `manual` runs or confirmed/unassigned within the dispatch window),
`GET /admin/dispatch/bookings/:id` (run, offers timeline, ranked candidates with scores), `POST /admin/dispatch/bookings/:id/start`,
`POST /admin/bookings/:id/otp/reset` (audited). `trust.review`: `GET /admin/trust/flags?status=&cursor=`,
`GET /admin/trust/flags/:id` (includes the decrypted original message, audited as a read), `POST /admin/trust/flags/:id/resolve
{ status: 'reviewed'|'dismissed', note? }`.

## Socket.IO events

Server → client: `offer.new` (Offer) / `offer.expired { offerId }` → `user:<panditUserId>`; `booking.status { bookingId, status, at }` →
`booking:<id>` and both users' rooms; `tracking.location { bookingId, lat, lng, ts }`, `tracking.eta { bookingId, etaMinutes,
distanceKm, source }`, `tracking.stale { bookingId }` → `booking:<id>`; `chat.message (ChatMessage, per-recipient masking)`,
`chat.closed { bookingId }`; `call.incoming { bookingId, from: 'customer'|'pandit' }`; `notification.new (Notification)` → `user:<id>`.
Client → server: `booking.join { bookingId }` (ack `{ ok } | { error }`), `booking.leave`, `tracking.ping`, `chat.send { bookingId, body,
clientId }` (ack with the stored message; `clientId` dedupes retries). Anything else is ignored.

## Types

```ts
interface Offer { id: string; bookingId: string; status: 'offered'|'accepted'|'rejected'|'expired'|'cancelled'|'failed';
  expiresAt: string; puja: { slug: string; nameEn: string; nameHi: string }; mode: 'offline'|'online'; scheduledFor: string;
  durationMinutes: number; area: { city: string; pincode: string | null }; distanceKm: number | null }
interface JobSummary { bookingId: string; code: string; status: BookingStatus; puja: Offer['puja']; mode: 'offline'|'online';
  scheduledFor: string; durationMinutes: number; city: string; customerFirstName: string }
interface JobDetail extends JobSummary { address: { line1: string; line2: string | null; landmark: string | null; city: string;
  state: string; pincode: string; latitude: number | null; longitude: number | null } | null; sankalpName: string | null;
  gotra: string | null; language: string; notes: string | null; canDepart: boolean; canArrive: boolean; canStart: boolean;
  canComplete: boolean; chatOpen: boolean; callAvailable: boolean; otp: { locked: boolean; attemptsLeft: number } | null }
interface ChatMessage { id: string; bookingId: string; senderRole: 'customer'|'pandit'; body: string | null; flagged: boolean;
  masked: boolean; createdAt: string; mine: boolean; purged: boolean }
interface Notification { id: string; template: string; title: string; body: string; data: Record<string, unknown>;
  priority: 'urgent'|'normal'|'low'; readAt: string | null; createdAt: string }   // title/body rendered server-side in the user's locale
```

## Error codes
`OFFER_NOT_FOUND` 404, `OFFER_EXPIRED` 409, `OFFER_TAKEN` 409, `JOB_NOT_FOUND` 404, `OTP_INVALID` 409, `OTP_LOCKED` 423,
`TRACKING_NOT_ACTIVE` 409 (socket ack), `CHAT_CLOSED` 409, `CHAT_RATE_LIMITED` 429, `CALL_NOT_ALLOWED` 403 (outside window/status),
`CALLS_NOT_CONFIGURED` 503, `FLAG_NOT_FOUND` 404, `DISPATCH_NOT_AVAILABLE` 409, plus existing `INVALID_TRANSITION`, `PANDIT_UNAVAILABLE`.

## Env (all optional in dev; document in README; docker-compose + render.yaml pass-through, **never required** so deploys don't break)
`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`; `AWS_LOCATION_API_KEY` is reused for ETA; `SOCKET_CORS_ORIGINS` defaults to
`CORS_ORIGINS`; `DISPATCH_ENABLED` (default true); `TRACKING_ETA_REFRESH_SECONDS` (150). Web push needs no server key (firebase-admin
service account already exists); the web client needs `NEXT_PUBLIC_FIREBASE_VAPID_KEY`.

## Test requirements (unit + e2e only in this build session; real-phone staging test comes later)
- Ranking: golden cases per weight, ties, empty set, single candidate. Candidate SQL in the DB-gated spec (throwaway schema only).
- Dispatch: sequential offers with fake clock/queue, timeout → next, accept → assign, accept race (two accepts), exclusion-constraint
  conflict → next, exhausted → manual + admin notification, admin assign cancels run, cancel booking cancels run, unassign → new run.
- OTP: generate only at assignment, constant-time verify, attempt counting, lock/unlock, never visible outside the three states,
  restart-safe lock, per-pandit rate limit.
- Notifications: priority routing (push → email fallback), no-token fallback, delivery rows, locale rendering, idempotent deliver job.
- Tracking: state gating, rate limit, bad payloads, TTL keys, geofence two-ping rule, stale event, summary at completion, ETA provider
  fallback + 150 s cache.
- Chat: open/close/purge timing with fake clock, authorization, rate limit, detector golden suite (≥ 80 cases incl. false positives),
  masking per recipient, trust flag creation and severity escalation, fail-open on detector error.
- Calls: token window/status/participant checks, JWT claims/expiry (verify signature in the test), 503 without config.
- Socket auth + room authorization (a stranger cannot join `booking:<id>`), inbound validation, e2e over a real socket.io-client against
  the production wiring with the in-memory adapter.
