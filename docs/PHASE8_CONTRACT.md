# Phase 8 — Live video puja + recorded library + premium subscriptions: API contract

Single source of truth for backend and frontend. Extends `docs/PHASE2_CONTRACT.md` … `PHASE7_CONTRACT.md` (same envelope, auth,
ids, timestamps, strict zod bodies, non-UUID ids → 400 `VALIDATION_ERROR`, owner-only 404s, integer paise, outbox + `JobQueue` +
workers, `notify()`, Phase 5 `PaymentProvider` + webhook endpoint, Phase 6 LiveKit token signer, Phase 4 R2 `ImageStorage`/`sigv4.ts`).
Routes are under `/api/v1`.

Scope (from `docs/EXECUTION_PLAN.md` Phase 8): live video puja (booking `mode = 'online'`; LiveKit room opened 15 min before the slot,
pre-call network test, automatic audio-only fallback, optional recording with a stored consent), recorded library (admin uploads a source
video, an ffmpeg worker produces HLS 480p/720p/1080p into R2, served through Cloudflare), metadata (mantra timestamps hi/en, step markers,
difficulty, deity, occasion, free vs premium), hls.js player (mantra overlay, step navigation, bookmarks, resume), premium gating with
Razorpay Subscriptions (₹99/mo, ₹799/yr) and short-lived signed playback URLs verified by a Cloudflare Worker, upsell hooks after a video.
**No DRM at launch.** **Exit (not part of this build session):** 10+ recorded pujas live, subscriptions working, a live video puja
between two cities on staging.

## Build order and ownership (each slice owns its modules and its migration)

- **8a Live video (backend):** `modules/live-video`, migration `0016_live_video.sql`. Reuses `calls/livekit-token.ts` helpers (extend, do
  not break the audio-only callers and their tests).
- **8b Library (backend + transcoder + edge):** `modules/library`, `backend/src/transcoder/` (ffmpeg worker, own entrypoint + Docker
  image), `infra/cf-worker/` (Cloudflare Worker), migration `0017_library.sql`. Consumes `EntitlementService` from 8c through an
  interface only (decision 9).
- **8c Subscriptions (backend):** `modules/subscriptions`, migration `0018_subscriptions.sql`. Extends the Phase 5 provider/webhook
  (decision 8). Exposes `EntitlementService`.
- **8d Frontend:** public `/library`, `/library/[slug]` (player), `/premium`, account subscription page, live join pages (customer and
  pandit), admin library/plans/subscriptions pages, upsell hooks.

Migrations 0000–0015 are applied live. **Do not apply 0016/0017/0018 live** (the user applies them) and never edit an applied migration.
`staff_permissions_permission_check` must be re-created with **every permission currently in `backend/src/db/schema/permissions.ts`
plus the new ones** (0011 once regressed this; copy the list from that file at the time of writing the migration). New permissions:
`library.manage`, `subscriptions.manage`. Shared files (`app.module.ts`, `env.schema.ts`, README, render.yaml, `outbox-topics.ts`,
`permissions.ts`, `payment-provider.ts`, the webhook processor): small surgical `Edit`s, re-read right before editing, other agents edit
them too. RLS enabled with no policies on every new table (deny-all), as everywhere else. ffmpeg is **not installed** on the dev machine:
the transcoder is tested through its pure command builder, playlist/rendition planner and a fake runner, not a real encode.

## Decisions made (change here first, then in code)

1. **Live video is `bookings.mode = 'online'`.** No new booking type or enum. `live_sessions` (one row per online booking, created lazily)
   holds the room name (`booking-<id>`, same as the audio call room so a booking never has two rooms), state
   `scheduled | open | live | ended | failed`, recording consent and recording state. The Phase 6 audio-only call endpoints stay as they are.
2. **Join window and tokens.** Customer and assigned pandit may obtain a video token only while booking status is in
   `pandit_assigned | pandit_en_route | pandit_arrived | in_progress` AND now ∈ `[scheduled_for − 15 min, scheduled_for + duration + 60 min]`
   (outside → 409 `LIVE_NOT_OPEN` with `details.opensAt`). Token TTL 30 min, grants: join THIS room only; publish `microphone` and
   `camera`; subscribe; no data publish, no room admin/record. Audio-only: the client asks for `?audioOnly=true` and receives a token without
   the `camera` source. Only the two participants ever get a token (others 404). Room "creation 15 min before" = a delayed job at
   `scheduled_for − 15 min` that creates the room through the LiveKit server API with `emptyTimeout` and metadata, idempotent (LiveKit also
   auto-creates on first join, so a lost job never blocks a session) and moves the session to `open`.
3. **Pre-call network test is client-side** (bandwidth/latency probe against LiveKit, results posted). `POST …/live/network-check` stores
   `{downKbps, upKbps, rttMs, verdict: 'good'|'audio_only'|'poor'}` in `live_network_checks` (append-only, ≤ 20/booking) and answers the
   recommended mode: `video` when `verdict = good`, `audio` otherwise. The server never trusts it for access, only as a hint and for support.
4. **Recording is opt-in and dual-consented.** The customer's consent is a checkbox stored as `recording_consent_at` + `recording_consent_by`
   (immutable once set; it can be withdrawn before the session starts, which clears it and writes an event). The pandit's consent is stored
   the same way (`pandit_recording_consent_at`). Recording starts (LiveKit Egress, room composite, S3 output to R2 under
   `recordings/<bookingId>/<egressId>.mp4`, **private**) only when BOTH consented and the session is live. If either withdraws or is absent,
   no egress starts. A recording is visible to the customer from the booking page through a short-lived signed GET (15 min); never public.
   Retention: 90 days then deleted by a scheduled job (configurable `LIVE_RECORDING_RETENTION_DAYS`).
5. **LiveKit server API and webhooks.** Egress/room calls use the Twirp HTTP API with a server-signed JWT (`roomCreate`/`roomRecord`
   grants). LiveKit webhooks (`room_finished`, `egress_ended`, `participant_joined/left`) hit `POST /webhooks/livekit`, verified with the
   `Authorization` JWT + body sha256 per LiveKit docs. **The agent must read LiveKit's current docs (Egress S3 output with a custom endpoint
   for R2, webhook verification, RoomService paths) before coding; anything not verified is marked `UNVERIFIED` in code and the final report.**
6. **Library storage layout (R2).** Two prefixes in the same bucket family but different visibility: `library-src/<videoId>/source.<ext>`
   (private, never served) and `library/<videoId>/…` (HLS output, served only through the Cloudflare Worker / custom domain
   `LIBRARY_CDN_BASE_URL`). Posters and mantra-overlay data are small and live under `library/<videoId>/poster.jpg`. Output layout:
   `master.m3u8`, `v480/index.m3u8`, `v720/index.m3u8`, `v1080/index.m3u8`, `*/seg_00000.ts` (6 s segments). Renditions above the source
   height are skipped (never upscale). Audio AAC 128k, video H.264 main, `-g` aligned to the segment length so switching is clean.
7. **Admin upload is direct-to-R2.** `POST /admin/library/videos/:id/upload-url` returns a presigned PUT (SigV4 helper from Phase 4, 1 h
   expiry, `content-type` pinned, `video/mp4|video/quicktime|video/webm`, size cap `LIBRARY_MAX_SOURCE_MB`, default 4096); the browser
   uploads straight to R2 (API never proxies video). `POST …/confirm-upload` verifies the object exists (HEAD), enqueues a transcode job.
   R2 bucket CORS for the web origin is a documented manual step (README), not code.
8. **Transcoding** is a separate process: `backend/src/transcoder/main.ts` (own Docker image with ffmpeg), consuming a BullMQ queue
   `library-transcode` (concurrency 1, attempts 3, backoff) populated by the API through `JobQueue`. It downloads the source to a temp dir,
   probes (ffprobe: duration, height, audio present), encodes the renditions sequentially, uploads output to R2, writes `duration_seconds`,
   `renditions`, `status = 'ready'` (or `failed` + `failure_reason`), deletes temp files, and **never** publishes by itself. It runs on a
   VM/dev machine, not on the free Render web service (RAM/CPU/sleep). A video is `published` only by an admin after previewing.
9. **Premium gating.** Playback is authorised by `POST /library/videos/:slug/playback` (below). `free` videos return the public CDN URL
   of `master.m3u8` directly (no token, anonymous allowed). `premium` videos require `EntitlementService.hasPremium(userId)` (decision 11);
   otherwise 402 `PREMIUM_REQUIRED` with `details.plans`. A premium response is a **path-token URL**:
   `LIBRARY_CDN_BASE_URL/p/<videoId>/<expEpochSec>.<sig>/master.m3u8` where `sig = base64url(HMAC_SHA256(secret, "<videoId>.<exp>"))`.
   Because every HLS URL inside the playlists is relative, segments resolve under the same token prefix and **no playlist rewriting is
   needed**. Token TTL 4 h (`LIBRARY_PLAYBACK_TTL_SECONDS`); the player re-requests a token when it gets 403 mid-play. The Cloudflare
   Worker (`infra/cf-worker`) verifies the signature in constant time and the expiry, then serves `library/<videoId>/<rest>` from R2 (bucket
   binding), with `Cache-Control: private, max-age=…` for premium and `public, immutable` for segments of free videos. Secret =
   `LIBRARY_SIGNING_SECRET` (API) = Worker secret `SIGNING_SECRET`. Rotation: Worker accepts `SIGNING_SECRET` and an optional
   `SIGNING_SECRET_PREVIOUS`. The signer/verifier is one pure function pair with shared test vectors in both packages.
10. **Metadata.** Per video: `title_en/hi`, `description_en/hi`, `deity_id?`, `puja_type_id?`, `festival_id?` (occasion), `difficulty`
    (`beginner|intermediate|advanced`), `access` (`free|premium`), `duration_seconds`, `poster_key`, `status`
    (`draft|uploading|processing|ready|published|failed|archived`), `published_at`. Markers (`library_video_markers`): `kind`
    (`mantra|step`), `start_ms`, `end_ms?`, `text_hi`, `text_en?`, `transliteration?` (mantra) or `title_hi/title_en` (step). Validated:
    non-overlapping per kind where `end_ms` is given, `start_ms` within the duration, ≤ 500 markers/video. Publishing requires
    `status = 'ready'`, both-language title and description, ≥ 1 step marker, a poster. 409 `PUBLISH_REQUIREMENTS_UNMET` with `details.missing[]`.
11. **Entitlement.** `EntitlementService` (owned by 8c): `hasPremium(userId): Promise<boolean>` true when the user has a subscription in
    `active`, or in `cancelled`/`halted` with `current_period_end > now` (paid period honoured), or an admin-granted complimentary
    entitlement (`granted_until > now`). The library module depends on the interface token `ENTITLEMENT_SERVICE` only; 8b ships a
    `NoopEntitlementService` (returns false) for tests so the slices build independently.
12. **Subscriptions via Razorpay Subscriptions.** Plans are created in Razorpay (immutable) by an admin action
    (`POST /admin/subscriptions/plans/sync`) from `subscription_plans` rows (`code` `premium_monthly`/`premium_yearly`, period
    `monthly|yearly`, `amount_paise` 9900 / 79900, `razorpay_plan_id` null until synced). Customer flow: `POST /subscriptions` (plan code)
    creates a Razorpay subscription (`total_count` per plan, `customer_notify`), returns `{ subscriptionId, providerSubscriptionId, keyId }`
    for Razorpay checkout in subscription mode; the browser callback is only a hint; **state moves only from verified webhooks**
    (`subscription.authenticated|activated|charged|pending|halted|cancelled|completed|paused|resumed`, `payment.failed` for recurring
    charges) plus a reconcile job (`subscriptions.reconcile`, hourly: fetch subscriptions not updated for 24 h). Webhook dedupe on the
    provider event id; handlers idempotent and order-tolerant (a `charged` before `activated` is fine). Cancel: `POST
    /subscriptions/:id/cancel` with `atCycleEnd: true` default. Authoritative API details (create body, `total_count`, status names,
    event payload shapes, signature header) **must be read from Razorpay's current docs before coding; unverified parts marked `UNVERIFIED`.**
    Extends the existing webhook endpoint through a small registry (same shape as `TempleOrderEventRegistry`), no second endpoint.
13. **GST / invoices for subscriptions are a CA decision, not built.** The subscription charge is stored (`subscription_charges`:
    provider payment id, amount, status, period) and the receipt e-mail says "payment receipt, not a tax invoice" until a CA decision
    sets otherwise (same pattern as Phase 7 `receiptTaxNote`). No invoice numbering is consumed.
14. **Progress, resume, bookmarks.** `library_progress` is one row per `(user, video)` upserted at most every 10 s by the client:
    `{ positionMs, durationMs, completed, updatedAt }` (`completed` once position ≥ 95 % of the duration; never un-completes). Bookmarks:
    `library_bookmarks` per user, ≤ 100/user, `{ positionMs, label? }`. Both require auth; premium videos still require entitlement to
    store progress (so progress cannot be used to probe).
15. **Upsell hooks.** `GET /library/videos/:slug/related` returns the next videos plus an `upsell` block computed server-side:
    `{ bookLive?: { pujaTypeSlug }, samagri?: { pujaTypeSlug } }` (only when the video has a `puja_type_id` whose `online` mode is
    published; samagri only when `samagri_kit_id` is set, which is Phase 9, so it is usually absent). The frontend renders these after a
    video ends. No tracking pixel; an `ended` event is just the client navigating.
16. **Caching.** Public library list/detail answer `Cache-Control: public, s-maxage=300, stale-while-revalidate=3600` (metadata only; the
    playback endpoint and everything user-specific is `no-store`). Next pages ISR (revalidate 300 s).
17. **Moderation/safety of uploads.** Source object keys are server-generated only (never client-chosen); filename never reaches a path;
    admin-only; `library.manage` permission; every write is audited in the same transaction.

## Data model (mirrored in `backend/src/db/schema/*.ts`)

`0016_live_video.sql`: `live_sessions` (`booking_id` pk/fk unique, `room`, `state`, `opened_at`, `started_at`, `ended_at`,
`recording_consent_at`, `recording_consent_by`, `pandit_recording_consent_at`, `recording_state`
`none|starting|recording|processing|ready|failed|deleted`, `egress_id`, `recording_key`, `recording_duration_seconds`,
`recording_expires_at`), `live_network_checks` (`id`, `booking_id`, `user_id`, `down_kbps`, `up_kbps`, `rtt_ms`, `verdict`, `created_at`),
`live_session_events` (append-only log: `kind`, `actor_id?`, `data` jsonb, `created_at`). Check constraints for every enum/range.

`0017_library.sql`: `library_videos`, `library_video_markers`, `library_progress` (pk `(user_id, video_id)`), `library_bookmarks`,
`library_transcode_jobs` (`video_id`, `state`, `attempts`, `last_error`, `started_at`, `finished_at`). Indexes for the public list
(`status, access, published_at desc`, deity/puja/festival filters) and a trigram/`simple` tsvector index over titles for search.

`0018_subscriptions.sql`: `subscription_plans`, `subscriptions` (unique partial index: one non-terminal subscription per user),
`subscription_charges`, `subscription_webhook_events` (dedupe on provider event id), `premium_grants` (admin complimentary, with reason + who).

## Endpoints (HTTP)

All user routes need Firebase auth unless marked public. Errors use the shared envelope.

**Live video (8a)**
- `GET  /bookings/:id/live` → `{ state, opensAt, closesAt, canJoin, room, recording: { customerConsent, panditConsent, state } }` (participant only).
- `POST /bookings/:id/live/token` body `{ audioOnly?: boolean }` → `{ url, token, room, expiresAt, audioOnly }`; also `POST /pandit/jobs/:bookingId/live/token` (same body/response).
- `POST /bookings/:id/live/network-check` `{ downKbps, upKbps, rttMs }` → `{ verdict, recommendedMode: 'video'|'audio' }` (verdict computed server-side from fixed thresholds: good ≥ 1500 kbps both ways and rtt ≤ 300 ms; audio_only ≥ 150 kbps; else poor).
- `PUT  /bookings/:id/live/recording-consent` `{ consent: boolean }` customer; `PUT /pandit/jobs/:bookingId/live/recording-consent` pandit. 409 `LIVE_ALREADY_STARTED` after `live`.
- `GET  /bookings/:id/live/recording` → `{ url, expiresAt }` (customer, only when `recording_state = ready`).
- `POST /webhooks/livekit` (raw body; signature verified; idempotent).
- Admin: `GET /admin/live-sessions` (filters: state, date), `GET /admin/live-sessions/:bookingId` (events, network checks, recording state), `POST /admin/live-sessions/:bookingId/recording/delete` (reason; audited) — `bookings.manage`.

**Library (8b)**
- Public: `GET /library/videos` (query: `q`, `deity`, `puja`, `festival`, `difficulty`, `access`, `cursor`, `limit ≤ 24`) → `{ items: VideoCard[], nextCursor }`; `GET /library/videos/:slug` → `VideoDetail` (metadata + markers, never URLs); `GET /library/videos/:slug/related`.
- Auth: `POST /library/videos/:slug/playback` → `{ hlsUrl, expiresAt, access, startPositionMs }` (402 `PREMIUM_REQUIRED` | 401); `GET/PUT /library/videos/:slug/progress` (`{ positionMs, durationMs }`); `GET/POST/DELETE /library/videos/:slug/bookmarks[/:bookmarkId]`; `GET /library/me/continue` (in-progress videos, newest first, ≤ 12); `GET /library/me/bookmarks`.
- Admin (`library.manage`): `POST /admin/library/videos` (draft: metadata only), `GET/PATCH/DELETE`, `POST …/:id/upload-url`, `POST …/:id/confirm-upload`, `POST …/:id/retry-transcode`, `PUT …/:id/markers` (replace the full set, validated), `POST …/:id/poster` (image upload like catalog images), `POST …/:id/publish`, `POST …/:id/unpublish`, `GET /admin/library/videos` (all statuses + transcode state).

**Subscriptions (8c)**
- Public: `GET /subscriptions/plans` → `[{ code, period, amountPaise, currency, perks[] }]` (only plans with a synced Razorpay plan).
- Auth: `GET /subscriptions/me` → `{ premium: boolean, subscription?: {...}, source: 'subscription'|'grant'|null, currentPeriodEnd? }`; `POST /subscriptions` `{ planCode }`; `POST /subscriptions/:id/cancel` `{ atCycleEnd? }`; `GET /subscriptions/me/charges`.
- Admin (`subscriptions.manage`): `POST /admin/subscriptions/plans/sync`, `GET /admin/subscriptions` (filters), `GET /admin/subscriptions/:id`, `POST /admin/subscriptions/:id/cancel`, `POST /admin/premium-grants` `{ userId, until, reason }`, `DELETE /admin/premium-grants/:id`.

## Types (frontend `src/lib/library/types.ts`, `src/lib/live/types.ts`, `src/lib/subscriptions/types.ts` mirror the above)

`VideoCard { slug, titleEn, titleHi, posterUrl, durationSeconds, difficulty, access, deity?: {slug,nameEn,nameHi}, pujaTypeSlug?, festival?: {slug,nameEn,nameHi}, progress?: { positionMs, completed } }`
`VideoDetail extends VideoCard { descriptionEn, descriptionHi, markers: { steps: StepMarker[]; mantras: MantraMarker[] } }`
`StepMarker { id, startMs, endMs?, titleEn, titleHi }` · `MantraMarker { id, startMs, endMs, textHi, textEn?, transliteration? }`.

## Error codes (new)

`LIVE_NOT_OPEN` 409, `LIVE_NOT_ONLINE_BOOKING` 409, `LIVE_ALREADY_STARTED` 409, `LIVE_NOT_CONFIGURED` 503, `RECORDING_NOT_AVAILABLE` 404,
`VIDEO_NOT_FOUND` 404, `VIDEO_NOT_READY` 409, `PREMIUM_REQUIRED` 402, `UPLOAD_TOO_LARGE` 413, `UPLOAD_TYPE_UNSUPPORTED` 415,
`PUBLISH_REQUIREMENTS_UNMET` 409, `MARKERS_INVALID` 422, `BOOKMARK_LIMIT` 409, `LIBRARY_NOT_CONFIGURED` 503,
`PLAN_NOT_AVAILABLE` 409, `SUBSCRIPTION_EXISTS` 409, `SUBSCRIPTION_NOT_FOUND` 404, `SUBSCRIPTIONS_NOT_CONFIGURED` 503.

## Env (all optional in dev; document in README; render.yaml pass-through with `sync: false`, **never required** so deploys don't break; staging/prod validation only where a feature is switched on)

`LIVEKIT_WEBHOOK_KEY` (defaults to `LIVEKIT_API_KEY`), `LIVE_RECORDING_ENABLED` (`true|false`, default false), `LIVE_RECORDING_RETENTION_DAYS` (90),
`R2_RECORDINGS_BUCKET` (private; falls back to a `recordings/` prefix in `R2_BUCKET` is **not allowed**: recordings must never sit in the
public bucket),
`LIBRARY_BUCKET` (R2 bucket for source + HLS), `LIBRARY_CDN_BASE_URL`, `LIBRARY_SIGNING_SECRET` (≥ 32 chars), `LIBRARY_PLAYBACK_TTL_SECONDS`
(14400), `LIBRARY_MAX_SOURCE_MB` (4096), `TRANSCODER_CONCURRENCY` (1), `TRANSCODER_TMP_DIR`, `FFMPEG_PATH`/`FFPROBE_PATH`.
Razorpay keys are the existing ones; subscription webhook events use the existing webhook secret (confirm in docs whether Razorpay
signs subscription events with the same account webhook secret: yes if configured on the same webhook, otherwise `UNVERIFIED`).

## Test requirements (unit + e2e only in this build session)

Backend: typecheck and lint clean, unit + e2e suites green (no regressions in the existing 2779 unit / 283 e2e). Per slice: window and
consent rules (8a), token sign/verify vectors incl. tampered/expired/wrong-video (8b, both packages), planner/command builder for HLS
(8b), marker validation, publish rules, entitlement matrix (8c), webhook idempotency and out-of-order events (8c), owner-only 404s,
strict bodies, permission gating, audit rows. Migrations are validated on PGlite like 0014/0015 and **not applied live**.
Frontend: typecheck + lint + vitest green; player logic (marker lookup, active mantra, resume, token refresh) as pure unit-tested
modules; en + hi strings for every new key; phone widths 320–768 without horizontal overflow.
**Not testable here (list honestly in the final report):** a real encode, real LiveKit rooms/Egress, real Razorpay subscriptions/checkout,
the Worker on Cloudflare, real devices.
