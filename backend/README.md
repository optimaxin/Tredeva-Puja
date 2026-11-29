# Tredeva Puja backend

NestJS 12 API (ESM, TypeScript strict) for Tredeva Puja. Phase 1 foundation (config, database
client, common layer, health, OpenAPI, Sentry, metrics) plus Phase 2 identity: Firebase auth,
profiles, addresses, family members, roles and the admin audit log. Other `src/modules/*` are
empty placeholders for later phases.

Stack: Drizzle ORM + postgres.js (Supabase pooler), Redis (ioredis), pino, zod, Helmet,
`@nestjs/throttler`, Swagger, Sentry, prom-client, Vitest, ESLint + Prettier.

## Run it

Requires Node >= 22.12 and npm.

```bash
cd backend
npm install
cp .env.example .env     # APP_ENV=dev boots without a database or Redis
npm run start:dev        # http://localhost:4000
```

| Script                               | What it does                                                         |
| ------------------------------------ | -------------------------------------------------------------------- |
| `npm run build`                      | Compile to `dist/` (`node dist/main.js` runs it)                     |
| `npm start` / `start:dev`            | Build and run / watch mode                                           |
| `npm run lint` / `lint:fix`          | ESLint (type-aware) / autofix                                        |
| `npm run format` / `format:check`    | Prettier                                                             |
| `npm run typecheck`                  | `tsc --noEmit` over src, test and config files                       |
| `npm test`                           | Unit tests (`src/**/*.spec.ts`)                                      |
| `npm run test:e2e`                   | Supertest e2e (`test/*.e2e-spec.ts`), boots the app with no DB/Redis |
| `npm run db:generate` / `db:migrate` | drizzle-kit, migrations folder is `../infra/supabase/migrations`     |

Husky + lint-staged run ESLint and Prettier on staged files. `npm install` runs
`scripts/prepare.mjs`, which installs the hooks only if a git repo exists (no-op otherwise).

## Endpoints and contracts

| Contract      | Value                                                                               |
| ------------- | ----------------------------------------------------------------------------------- |
| Port          | `4000` (`PORT`)                                                                     |
| Liveness      | `GET /health/live` -> `200 {"status":"ok"}` while the process is up                 |
| Readiness     | `GET /health/ready` -> `200` or `503`, see below                                    |
| API prefix    | every business route lives under `/api/v1`                                          |
| OpenAPI       | UI `/api/docs`, JSON `/api/docs-json` (the frontend generates its client from this) |
| Meta          | `GET /api/v1/meta` -> `{ name, version, env }`                                      |
| Metrics       | `GET /metrics` (Prometheus), outside `/api/v1`                                      |
| Image command | `node dist/main.js` (the worker later reuses the image with another command)        |

`/health/*` and `/metrics` are the only routes outside `/api/v1` and are exempt from rate limiting.

### Readiness

Runs `select 1` against Postgres and `PING` against Redis, each with a 1.5 s timeout.
It returns `503` unless both are `up`. A dependency with no URL configured (dev only) reports
`skipped` and also counts as not ready.

```json
{
  "status": "unavailable",
  "checks": {
    "database": { "status": "down", "latencyMs": 3, "error": "connect ECONNREFUSED" },
    "redis": { "status": "up", "latencyMs": 1 }
  }
}
```

Health endpoints return this body, not the error envelope, so probes and humans can read the
per-dependency status on both 200 and 503.

## Environment variables

Validated with zod at startup. A bad config exits with code 1 and lists every problem.
"Required in staging/prod" means `APP_ENV` is `staging` or `prod`; in `dev` they are optional.

| Variable                                                              | Default                                               | Notes                                                                                                                                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                            | `development`                                         | `development` / `test` / `production`. `development` enables pretty logs.                                                                                                          |
| `PORT`                                                                | `4000`                                                |                                                                                                                                                                                    |
| `APP_ENV`                                                             | `dev`                                                 | `dev` / `staging` / `prod`                                                                                                                                                         |
| `APP_DOMAIN`                                                          | -                                                     | Required in staging/prod. Never hardcode the domain elsewhere.                                                                                                                     |
| `APP_VERSION`                                                         | package.json                                          | Overrides the version shown by `/api/v1/meta` and Sentry (e.g. a git sha).                                                                                                         |
| `LOG_LEVEL`                                                           | `info`                                                | `fatal` ... `trace`, `silent`                                                                                                                                                      |
| `DATABASE_URL`                                                        | -                                                     | Required in staging/prod. Supabase pooler (transaction mode, port 6543).                                                                                                           |
| `DB_POOL_MAX`                                                         | `20`                                                  | Pool size per process (plan section 2).                                                                                                                                            |
| `DB_SSL`                                                              | on unless dev                                         | Force TLS on/off.                                                                                                                                                                  |
| `REDIS_URL`                                                           | -                                                     | Required in staging/prod. `redis://` or `rediss://`.                                                                                                                               |
| `SENTRY_DSN`                                                          | -                                                     | Optional. Sentry is a no-op when empty.                                                                                                                                            |
| `SENTRY_TRACES_SAMPLE_RATE`                                           | `0`                                                   | 0 to 1.                                                                                                                                                                            |
| `CORS_ORIGINS`                                                        | -                                                     | Comma-separated origins. Required in staging/prod, `*` is rejected there. Dev falls back to `http://localhost:3000`.                                                               |
| `TRUST_PROXY`                                                         | `1`                                                   | Reverse-proxy hops in front of the API (Caddy = 1), so the rate limiter sees the real client IP.                                                                                   |
| `FIREBASE_PROJECT_ID`                                                 | -                                                     | Optional. Defaults to the service account's `project_id`.                                                                                                                          |
| `FIREBASE_SERVICE_ACCOUNT_JSON`                                       | -                                                     | Service account JSON, raw or base64. Without it protected routes answer `503 AUTH_NOT_CONFIGURED`.                                                                                 |
| `PII_ENCRYPTION_KEY`                                                  | -                                                     | Required in staging/prod. 32 random bytes, base64 (`openssl rand -base64 32`). Ephemeral (with a warning) in dev.                                                                  |
| `PII_HASH_PEPPER`                                                     | -                                                     | Required in staging/prod. >= 32 chars; HMAC pepper for blind indexes and Aadhaar hashes. Ephemeral in dev.                                                                         |
| `RATE_LIMIT_TTL_SECONDS`                                              | `60`                                                  | Rate-limit window.                                                                                                                                                                 |
| `RATE_LIMIT_MAX`                                                      | `120`                                                 | Max requests per client IP per window.                                                                                                                                             |
| `AWS_LOCATION_API_KEY`                                                | -                                                     | Optional. AWS Location (Places v2) key for `POST /geo/geocode` and the PIN lookup fallback. Never logged.                                                                          |
| `AWS_LOCATION_REGION`                                                 | `us-east-1`                                           | Region of the Places endpoint (`places.geo.<region>.amazonaws.com`).                                                                                                               |
| `SUPABASE_URL`                                                        | -                                                     | Required in staging/prod. Project URL, used server-side only for the private KYC bucket.                                                                                           |
| `SUPABASE_SERVICE_ROLE_KEY`                                           | -                                                     | Required in staging/prod. Server only, never sent to a client or logged. Without it uploads answer `503 STORAGE_NOT_CONFIGURED`.                                                   |
| `KYC_BUCKET`                                                          | `kyc-documents`                                       | Private Storage bucket for pandit KYC files (created by migration 0005).                                                                                                           |
| `TURNSTILE_SECRET_KEY`                                                | -                                                     | Optional. Cloudflare Turnstile secret for the public hiring form; without it the bot check is skipped. Never logged.                                                               |
| `FIREBASE_WEB_API_KEY`                                                | -                                                     | DEV ONLY (rejected in staging/prod). Lets admins create pandit logins without a service account via Identity Toolkit sign-up.                                                      |
| `PAYMENTS_PROVIDER`                                                   | razorpay / fake                                       | `fake` is a DEV-ONLY in-process gateway with no money behind it: rejected in staging/prod. Unset: fake in dev without keys, else razorpay.                                         |
| `RAZORPAY_KEY_ID`                                                     | -                                                     | Required in staging/prod. The key id is returned with the order, never put in the web build. With only some of the three keys in dev: 503 `PAYMENTS_NOT_CONFIGURED`.               |
| `RAZORPAY_KEY_SECRET`                                                 | -                                                     | Required in staging/prod. Server only, never logged.                                                                                                                               |
| `RAZORPAY_WEBHOOK_SECRET`                                             | -                                                     | Required in staging/prod. HMAC secret for `POST /webhooks/razorpay`.                                                                                                               |
| `SELLER_LEGAL_NAME`, `SELLER_GSTIN`, `SELLER_ADDRESS`, `SELLER_STATE` | -                                                     | OPTIONAL dev fallback (all four or none; GSTIN shape validated). The seller of record is managed in the admin panel (`GET\|PUT /admin/settings/seller`, `settings.manage`, stored in `seller_profile`); these are used only while that profile is empty. NOT required in staging/prod. |
| `INVOICE_BUCKET`                                                      | `invoices`                                            | Private Storage bucket for invoice PDFs (created by migration 0010). Uses `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`; without them dev skips invoices, staging/prod fail loudly. |
| `ZEPTOMAIL_TOKEN`, `ZEPTOMAIL_FROM_ADDRESS`                           | -                                                     | Required in staging/prod (a dropped invoice email is a compliance gap); optional in dev, where a logging stand-in sends nothing. Server only, never logged.                        |
| `ZEPTOMAIL_FROM_NAME`, `ZEPTOMAIL_API_URL`                            | `Tredeva Puja`, `https://api.zeptomail.in/v1.1/email` | Sender name and your ZeptoMail region endpoint (`.in`, `.com` or `.eu`).                                                                                                           |
| `RECONCILIATION_ENABLED`                                              | on unless dev                                         | Schedules the hourly reconciliation job. In dev the in-process queue would run it against the dev gateway, so it is off unless set to `true`.                                      |
| `BOOKING_PRICING_ALLOW_PLACEHOLDER`                                   | on unless prod                                        | In `APP_ENV=prod`, paid bookings answer `503 CONFIG_PLACEHOLDER` while the pricing config or refund policy is still a placeholder, unless this is `true`.                          |
| `WORKERS_ENABLED`                                                     | `true`                                                | This process also consumes queue jobs and drains the outbox. `false` on API replicas when a separate `npm run start:worker` process does the work.                                 |
| `QUEUE_CONCURRENCY`                                                   | `5`                                                   | Jobs one worker process runs in parallel (BullMQ concurrency).                                                                                                                     |
| `OUTBOX_POLL_INTERVAL_MS`                                             | `5000`                                                | How often the outbox drainer looks for due rows (timer accuracy).                                                                                                                  |
| `METRICS_TOKEN`                                                       | -                                                     | Required in staging/prod (>= 16 chars). Scrapers send `Authorization: Bearer <token>`.                                                                                             |

`.env` is read only outside `NODE_ENV=production` and never overrides variables already set.

## How the common layer works

### Error shape

Every failure, including unknown routes, rate limits and body-parser errors, is:

```json
{ "error": { "code": "NOT_FOUND", "message": "Cannot GET /x", "requestId": "…", "details": {} } }
```

`code` is a stable machine-readable string, `details` is optional. Throw
`new HttpException({ code: 'SLOT_TAKEN', message: '…', details }, 409)` to choose the code.
Plain Nest exceptions get a code from their status (`NOT_FOUND`, `TOO_MANY_REQUESTS`, ...).
Unknown errors become `500 INTERNAL_ERROR` with a generic message (details go to logs and Sentry only).

### Request id and logging

`X-Request-Id` is accepted (if 1-128 safe characters) or generated (UUID), set on `req.id`, echoed
on the response, included in every JSON log line (`req.id`, `requestId`) and in every error body.
Logs are pino JSON; `authorization`, `cookie` and `set-cookie` headers are redacted. Health and
metrics requests are not logged.

### Cursor pagination (`src/common/pagination`)

Opaque base64url cursors. In a service:

```ts
const { after, limit, fetchLimit } = parsePageQuery(query, { validate: isMyCursor });
const rows = await db.select()... /* WHERE (created_at, id) < after … LIMIT fetchLimit */;
return buildPage(rows, limit, (last) => ({ createdAt: last.createdAt, id: last.id }));
// -> { items, nextCursor: string | null }
```

`limit` defaults to 20 and is clamped to 1..100. A bad cursor is `400 INVALID_CURSOR`.

### Idempotency (`src/common/idempotency`)

Opt in per route (required for payments):

```ts
@Post() @Idempotent({ required: true }) createOrder(...) { ... }
```

- Key comes from the `Idempotency-Key` header (1-255 chars of `A-Za-z0-9_.:-`); missing with `required` is `400 IDEMPOTENCY_KEY_REQUIRED`.
- First request claims the key in Redis, runs the handler, then stores `{status, body}` for 24 h.
- Replay with the same payload returns the stored status and body with `Idempotent-Replayed: true`; the handler does not run again.
- Same key while the first request is still running: `409 IDEMPOTENCY_KEY_IN_FLIGHT`. Same key with a different method/URL/body hash: `409 IDEMPOTENCY_KEY_REUSED`.
- Failed handlers (any exception) are not cached: the key is released so the client can retry.
- Keys are scoped per user once `req.user.id` exists (Phase 2), `anon` before that.
- Redis down: fails closed with `503 IDEMPOTENCY_UNAVAILABLE`. No Redis configured (dev only): the header is ignored.
- A claimed key that never completes (crashed process) expires after 60 s.

### Rate limiting

`@nestjs/throttler` globally, `RATE_LIMIT_MAX` per `RATE_LIMIT_TTL_SECONDS` per client IP, stored in
Redis (atomic Lua script, shared across API replicas), in-memory if Redis is not configured.
It fails open on Redis errors (logged). `429` uses the standard error shape plus `Retry-After`.
Add a stricter `@Throttle()` on auth and payment routes in later phases.

### Security headers and CORS

Helmet defaults (Swagger UI gets a relaxed CSP on `/api/docs*` only). CORS allows exactly
`CORS_ORIGINS`, with credentials, and exposes `X-Request-Id`, `Idempotent-Replayed`, `Retry-After`.

### Metrics and Sentry

`GET /metrics` serves default Node/process metrics plus
`http_request_duration_seconds{method,route,status_code}` (route is the matched pattern, `unmatched`
for 404s). In staging/prod it needs `Authorization: Bearer $METRICS_TOKEN`; in dev it is open unless
a token is set. Sentry initialises only when `SENTRY_DSN` is set; 5xx errors are captured.

## Database

`src/db` exposes `DbService` (`sql`, `db`, `client`), a lazy postgres.js pool (`prepare: false` for
the Supabase transaction pooler) wrapped by Drizzle, or `null` in dev without `DATABASE_URL`.
Table definitions will live in `src/db/schema/`.

`../infra/supabase/migrations/0000_extensions.sql` enables `postgis`, `pg_trgm`, `pgcrypto`, `pg_cron`
(pg_cron is Supabase-only). `drizzle.config.ts` points `out` at that folder. For `db:migrate`,
use the direct (non-pooled) connection string.

## Docker

```bash
docker build -t tredeva-puja-api ./backend
docker run --rm -p 4000:4000 -e APP_ENV=dev tredeva-puja-api
```

Multi-stage `node:22-alpine`, runs as the non-root `node` user, production dependencies only,
`HEALTHCHECK` on `/health/live`, default `CMD ["node", "dist/main.js"]`. Builds for amd64 and
arm64 (`docker buildx build --platform linux/arm64,linux/amd64 ...`). Note: Dockerfile and build
context are `backend/`.

## Layout

```
src/
  main.ts, app.module.ts, app.setup.ts   bootstrap and shared HTTP wiring
  config/       zod env validation
  db/           drizzle client + schema
  redis/        ioredis provider
  common/       filters, http (request id), logging, pagination, idempotency, throttler, sentry
  health/ meta/ metrics/
  modules/      empty placeholders (auth, users, pandits, ... admin), Phase 2+
  queue/        JobQueue abstraction: BullMQ (Redis) and the in-process InlineQueue (dev)
  workers/      outbox drainer, expiry jobs, worker bootstrap (workers/main.ts = split-process entry)
test/           e2e
```

## Identity (Phase 2)

Contract: `docs/PHASE2_CONTRACT.md`. Migration: `infra/supabase/migrations/0001_identity.sql`
(hand-written; `src/db/schema/*` mirrors it).

- **Auth**: `AuthGuard` is global and default-deny; opt out with `@Public()`. It verifies the
  Firebase ID token with `checkRevoked=true` and attaches `req.firebaseToken` and, once
  `POST /auth/session` has run, `req.user = { id, firebaseUid, roles, permissions, phoneVerified }` (roles and
  permissions are re-read from the database on every request). `@Roles(...)` + `RolesGuard` check at least one role.
- **Email + password is login only**: Firebase lets anyone create a password user through the public web
  API key, so the API refuses to create an account from one. `VerifiedToken.signInProvider` carries
  `firebase.sign_in_provider`; in `UsersService.createSession`, a `password` token whose uid has no
  `users` row gets 403 `PASSWORD_SIGNUP_DISABLED` and nothing is created (no row, role or claims).
  A password token for an existing row (admin-issued pandit logins have theirs, created by hiring
  account creation before the first sign-in) works exactly as before. Google, phone and email-link
  tokens still create on first call. Only two code paths ever insert into `users`: `createSession`
  (guarded) and the admin-only hiring account creation.
- **PII**: `src/common/crypto`. AES-256-GCM envelope `v1:<iv>:<tag>:<ciphertext>` (the column name
  is bound in as AAD), HMAC blind indexes for email/phone, `aadhaarHash()` for Phase 3. Rotate by
  adding a `v2` key to the key ring; old envelopes keep decrypting.
- **Admin audit**: `AdminAuditInterceptor` writes `admin_audit_log` for every non-GET route on the
  controllers it is attached to; handlers describe the change with `@Audit()`. PII is redacted.
- **Tests**: unit and e2e use in-memory repositories (`modules/users/testing`) and a fake token
  verifier. `test/identity-db.e2e-spec.ts` runs the migration and the real repositories only when
  `TEST_DATABASE_URL` is set (needs PostGIS; it uses a throwaway schema).

## Verified phone: required to book (`src/modules/auth`)

Contract: `docs/PHASE2_CONTRACT.md` (section "Verified phone number: required to book"). Migration:
`infra/supabase/migrations/0004_phone_verified.sql` (apply with `npm run db:apply`).

- `users.phone_verified_at` is the single source of truth. It is set only by the API, from a
  Firebase ID token whose `phone_number` is backed by `firebase.identities.phone`
  (`VerifiedToken.phoneVerified`), via `POST /auth/session` or `POST /me/phone/verify`. It is set
  once (earliest value kept) and no path clears or edits it (`PATCH /me` is strict and ignores it).
- `Me` carries `phoneVerified` and `phoneVerifiedAt`. `req.user.phoneVerified` is re-read from the
  database on every request.
- **Every endpoint that creates a booking MUST use `@RequirePhoneVerified()`** (from
  `modules/auth`, backed by `PhoneVerifiedGuard`): unverified callers get 403 `PHONE_NOT_VERIFIED`.
  Booking services should also call `PhoneVerificationService.assertVerified(userId)`
  (`isVerified(userId)` for a boolean); `AuthModule` exports the service.

```ts
@Post()
@RequirePhoneVerified()
createBooking(@CurrentUser() user: AuthUser, @Body() body: CreateBookingInput) { ... }
```

- Opt-in DB test: `test/phone-verified-db.e2e-spec.ts` (migration 0004 backfill and repository in a
  throwaway schema; needs `TEST_DATABASE_URL`).

## Geo: address dropdowns (`src/modules/geo`)

Contract: `docs/PHASE2_CONTRACT.md` (last section). Migration:
`infra/supabase/migrations/0003_pincode_cache.sql` (apply with `npm run db:apply`).

- `Address.state` must be one of the 36 names in `src/common/geo/india-states.ts` (`INDIA_STATES`;
  `canonicalState()` maps India Post / AWS spellings such as "Orissa" or "Jammu & Kashmir" onto them).
  `city` stays free text.
- `GET /api/v1/geo/pincodes/:pincode` (signed in, 60/min/IP, no-store) returns
  `{ pincode, state, district, places, source }` where `places` feed the City / Village dropdown.
  Errors: 400 `VALIDATION_ERROR`, 404 `PINCODE_NOT_FOUND`, 502 `PINCODE_LOOKUP_UNAVAILABLE`.
- Lookup order: in-memory LRU (500 PINs, 1 h) -> `public.pincode_cache` (90 days, `source: "cache"`)
  -> India Post (`api.postalpincode.in`, 5 s timeout) -> AWS Location geocode of the PIN (only if
  India Post fails technically and `AWS_LOCATION_API_KEY` is set). An India Post "unknown PIN" is a
  final 404. Successful lookups are upserted into `pincode_cache` (best effort; without
  `DATABASE_URL` or on any DB error the cache is skipped). The table has RLS on and no policies.
- Opt-in tests: `test/pincode-live.e2e-spec.ts` (real India Post and AWS; needs
  `AWS_LOCATION_API_KEY`, e.g. `node --env-file=.env node_modules/vitest/vitest.mjs run --config
./vitest.config.e2e.ts test/pincode-live.e2e-spec.ts`) and `test/pincode-db.e2e-spec.ts`
  (migration 0003 in a throwaway schema; needs `TEST_DATABASE_URL`).

## Pandit onboarding (Phase 3, `src/modules/pandits`)

Contract: `docs/PHASE3_CONTRACT.md`. Migration: `infra/supabase/migrations/0005_pandits.sql` (apply
with `npm run db:apply`; it also creates the private `kyc-documents` bucket on Supabase).

- **State machine** (`verification-state-machine.ts`): a pure table of legal transitions. The ONLY code
  that changes `pandit_profiles.status` is `PanditVerificationService` (pandit `submit` and every admin
  action). One repository transaction does `UPDATE ... WHERE status = <from>` (0 rows -> 409
  `STATE_CHANGED`), the `pandit_status_events` row, the interview change, the `pandit` role grant/revoke
  (+ `is_online = false` in the same UPDATE) and the `admin_audit_log` row. Firebase claims are mirrored
  after the commit; a Firebase outage there is logged, not fatal (claims are only a UI hint).
- **Approval prerequisites** (`prerequisites.ts`): every required training module watched (and its quiz
  passed) and the newest version of every required policy acknowledged. Bank `failed` blocks approval;
  `unverified` does not (launch: an admin marks it by hand; `FundAccountValidator` is the seam for
  Razorpay fund-account validation).
- **KYC documents** go through the API as a raw body (`PUT /pandit/application/documents/:kind`,
  5 MB, JPEG/PNG/WebP/PDF). `raw-upload.middleware.ts` is mounted in `app.setup.ts`, skips requests
  without an `Authorization` header and answers 413 `FILE_TOO_LARGE` itself. The service checks the
  magic bytes against the declared type, then writes to the private bucket
  (`<panditId>/<kind>/<uuid>.<ext>`). Admins only ever get a 5-minute signed URL, and the view is audited
  BEFORE the URL is minted. Storage is behind `PrivateFileStorage` (Supabase REST implementation +
  `NotConfiguredFileStorage` for dev without keys).
- **PII**: PAN is AES-GCM encrypted + HMAC blind index (`pan_hash`), only the last 4 are returned. The
  Aadhaar number is hashed (`sha256(pepper + number)`) and discarded. The bank account number is
  encrypted, only `last4` is returned. Free-text admin notes are kept out of the audit log (they live in
  `pandit_status_events`); the audit row only records `hasNote`.
- **Online** is separate from approval: approval leaves `is_online = false`; the view `available_pandits`
  (approved, online, not blocked today in IST) is what Phase 6 matching reads.
- **Every booking-creating endpoint still needs `@RequirePhoneVerified()`.** The `/pandit/*` routes no longer do:
  pandits are created by an admin from a vetted hiring application and have no OTP-verified phone. They use
  `@RequirePasswordChanged()` instead (403 `PASSWORD_CHANGE_REQUIRED` while an admin-issued temporary password is
  still in use). `POST /pandit/application` is retired (403 `HIRING_REQUIRED`); bank details can be saved while the
  profile is `pending`, `trial_puja`, `approved` or `suspended` (saving resets the bank status to `unverified`).
- Tests: `*.spec.ts` (in-memory fakes from `testing/`), `test/pandits.e2e-spec.ts` (full HTTP journey)
  and, opt-in with `TEST_DATABASE_URL`, `test/pandits-db.e2e-spec.ts` (migration) and
  `test/pandits-repos-db.e2e-spec.ts` (the Drizzle repositories on a throwaway schema).
- Admin CRUD for training modules and policy versions lives here too (`admin-content.*`; see "Staff
  and feature permissions" below for who may call it).
- Not built yet: real Razorpay bank validation, notifications to the pandit on status changes.

## Staff and feature permissions (Phase 3 addendum, `src/modules/staff`)

Contract: `docs/PHASE3_CONTRACT.md` ("Phase 3 addendum"). Migration:
`infra/supabase/migrations/0006_staff.sql` (apply with `npm run db:apply`).

- **Model**: the `staff` role plus rows in `staff_permissions (user_id, permission)`. `admin` and
  `super_admin` hold EVERY permission implicitly and never need rows; a permission row only counts
  while the user also holds `staff`. The catalogue (`src/db/schema/permissions.ts`, with plain-language
  descriptions in `modules/staff/permissions.ts`): `pandits.view`, `pandits.documents`,
  `pandits.review`, `pandits.approve`, `pandits.manage`, `training.manage`, `policies.manage`,
  `users.view`. Any other `pandits.*` permission requires `pandits.view` (the API enforces it).
- **Enforcement**: `AuthGuard` loads the caller's EFFECTIVE permissions from the database on every
  request (`req.user.permissions`; claims are never trusted), `@Roles('admin','super_admin','staff')`
  lets staff reach a controller and `@RequirePermissions(...)` + `PermissionsGuard` (all-of) decides
  per route. Revoking a permission takes effect on the very next request. A denial is
  `403 FORBIDDEN` with `details.required: Permission[]`. The permission for a verification ACTION
  (`approve` -> `pandits.approve`, `suspend`/`deactivate` -> `pandits.manage`, the rest ->
  `pandits.review`) is checked in `AdminPanditsService.transition`, before any state rule runs.
- **Default-deny for admin routes**: `src/modules/staff/admin-access.spec.ts` lists EVERY `/admin`
  route with who may call it. A new route that is not in that matrix fails the test.
- **Not delegable**: roles (`/admin/users/:id/roles/*`, the `staff` role itself cannot even be granted
  there), `/admin/staff/*` and the audit log are admin / super_admin only. Staff cannot reach them with
  any permission ticked.
- **Managing staff** (`/admin/staff`): add by the email of someone who has signed in once (blind-index
  lookup), edit the feature set (diffed, so unchanged rows keep their timestamps), remove (role and
  every permission). Every change commits its `admin_audit_log` row in the SAME transaction (the user
  row is locked `FOR UPDATE`, so concurrent changes serialise); the Firebase claims mirror runs after
  the commit and a Firebase outage there is logged, not fatal.
- **Training and policies** (`/admin/training/modules`, `/admin/policies`): `training.manage` /
  `policies.manage`. Quizzes are validated (2..6 options, `correctIndex` in range, unique question ids,
  max 30) and returned WITH answers to admins only. Deleting a module is a soft delete (progress kept).
  Policies are immutable: publishing creates the next version of that kind (serialised with an advisory
  lock, so versions are gapless); pandits must acknowledge the latest version of every required kind.
  Editing a quiz does not reset pandits who already passed it.
- **Tests**: unit specs (`modules/staff`, `admin-content.service.spec.ts`, `permissions.guard.spec.ts`),
  `test/staff.e2e-spec.ts` (HTTP journeys with fakes) and, opt-in with `TEST_DATABASE_URL`,
  `test/staff-db.e2e-spec.ts` (migration 0006 + the real repositories on a throwaway schema).

## Public pandit hiring (Phase 3 addendum 2, `src/modules/hiring`)

Contract: `docs/PHASE3_CONTRACT.md` ("Phase 3 addendum 2"). Migration:
`infra/supabase/migrations/0007_hiring.sql` and `0008_hiring_travel.sql` (apply with `npm run db:apply`; need 0005 and 0006 first; 0008 replaces the hiring map fields with travel preferences).

**Flow.** Anyone (no login) fills the public form -> staff screen it -> an admin creates the pandit's
account (login email + temporary password) -> the pandit logs in, must change the password, finishes
onboarding (bank, training, policies) -> an admin approves through the UNCHANGED pandit verification
machine. The created profile starts at `trial_puja`; the application has its own small status machine
(`hiring-state-machine.ts`: draft, submitted, changes_requested, interview_scheduled, passed, rejected,
account_created).

- **Public routes** (`hiring-public.controller.ts`, `@Public()`, per-IP `@Throttle`): `POST
/hiring/applications` returns `{ id, referenceCode, accessToken }` ONCE. The token is 32 random bytes;
  only its sha256 is stored. Every other call sends it as `X-Hiring-Token` (or `Authorization: Bearer`),
  never in the URL (except `GET /hiring/status`, whose `token` query parameter is redacted from the logs,
  Sentry and error logs). Missing, malformed, unknown and cross-application tokens are the same 401; the
  status check's mismatches are the same 404, so tokens and reference codes cannot be probed.
- **Abuse controls**: 5 drafts / hour / IP, 120 reads, 40 document calls, 10 submits; a honeypot field
  (`website`) answers a fake success and stores nothing; Cloudflare Turnstile is verified server-side only
  when `TURNSTILE_SECRET_KEY` is set (fails closed, 503 `CAPTCHA_UNAVAILABLE` if Cloudflare is down).
  Drafts untouched for 14 days are purge candidates; the purge job is NOT built yet.
- **Documents** reuse the pandit upload path: raw body, 5 MB, magic bytes checked against the declared
  type, private bucket under `applications/<id>/<kind>-<uuid>.<ext>`. `app.setup.ts` mounts a second raw
  parser for `/hiring/applications/me/documents` that only buffers requests carrying a credential header.
- **Identity**: PAN and phone/email are AES-GCM envelopes with blind indexes (same field labels as
  `users` / `pandit_profiles`, so ciphertext is copied verbatim on conversion); the Aadhaar number is
  hashed and dropped. A PAN/Aadhaar already held by another OPEN application (not draft, not rejected) or by
  an existing pandit is 409 `DUPLICATE_APPLICATION`, without saying whose (partial unique indexes are the
  backstop at submit).
- **Account creation** (`hiring-account.service.ts`, `POST /admin/hiring/:id/create-account`, needs
  `hiring.accounts`): the application must be `passed` and its photo, Aadhaar and PAN documents `accepted`.
  Order: (1) refuse if a Trideva user already has that login email (EMAIL_IN_USE, never says whose);
  (2) create the Firebase user; (3) ONE database transaction creates the user (`must_change_password`),
  roles `customer` + `pandit`, the pandit profile at `trial_puja`, copies documents and weekly windows,
  writes both `account_created` events and the audit row; (4) if (3) fails the Firebase user is deleted
  again; a crash between (2) and (3) leaves an orphan that the retry finds by email and reuses ONLY when no
  Trideva user owns its uid. The phone is copied but NOT marked verified (no OTP happened).
- **Firebase access** (`firebase/firebase-account-admin.ts`): the Admin SDK when it is really available
  (service account or the Auth Emulator); in DEV ONLY the Identity Toolkit REST sign-up with
  `FIREBASE_WEB_API_KEY` (cannot look users up, reset passwords or verify password changes); otherwise
  503 `AUTH_NOT_CONFIGURED`. Staging/prod need `FIREBASE_SERVICE_ACCOUNT_JSON`.
- **The temporary password** (typed, or 14 random unambiguous characters) exists in local variables and in
  the one `201` response (`Cache-Control: no-store`). It is never stored, never logged, never in the audit
  row or an error message. `POST /admin/hiring/:id/reset-password` issues a new one.
- **Forced password change**: `users.must_change_password` is set; every `/pandit/*` route answers 403
  `PASSWORD_CHANGE_REQUIRED` until `POST /me/password-changed`. With the Admin SDK the API checks that
  Firebase's `tokensValidAfterTime` moved past the baseline recorded when the password was issued (409
  `PASSWORD_NOT_CHANGED` otherwise) - this relies on Firebase moving that timestamp on a password change and
  has not been exercised against real Firebase. With no baseline, or in the dev REST fallback, the call is
  trusted (it only ever protects the pandit's own account).
- **Secrets in logs**: `x-hiring-token` is redacted in pino, `token`/`password` query parameters are
  redacted from logged URLs (also in the 5xx error log), and Sentry drops request bodies, cookies and query
  strings. `logger.config.spec.ts` proves a real request leaves no token in the log line.
- **Staff**: permissions `hiring.view`, `hiring.documents`, `hiring.review`, `hiring.accounts` (any of the
  last three needs `hiring.view`). `GET /admin/hiring/:id` returns `loginEmailSuggestion` (the applicant's
  real email) only to callers holding `hiring.accounts`; everyone else gets masked phone/email.
- Tests: `*.spec.ts` (in-memory fakes in `testing/`), `test/hiring.e2e-spec.ts` (the whole journey over
  HTTP, no Firebase session for the public side) and, opt-in with `TEST_DATABASE_URL`,
  `test/hiring-db.e2e-spec.ts` (migration + repositories on a throwaway schema).

## Booking module (Phase 5a, `src/modules/bookings`)

Contract: `docs/PHASE5_CONTRACT.md` (see its "Implementation notes (5a)" for every place the code is stricter).
Migration `infra/supabase/migrations/0010_bookings.sql` creates ALL Phase 5 tables (bookings, events, payments, refunds,
webhook events, invoices, outbox, config, reconciliation) and the private `invoices` bucket in one go; it is **not applied
to the live database yet** (stale: it is applied). Seeds: one active placeholder pricing config and refund policy (`is_placeholder = true`, invented
numbers) and a neutral default city band.
Migration `0011_seller_credit_notes.sql` (new, apply with `npm run db:apply` BEFORE deploying this code: the repository now reads
`invoices.seller_snapshot`) adds `seller_profile`, `credit_notes`, `credit_note_counters`, `invoices.seller_snapshot` and the
`settings.manage` permission.

- **Pricing** (`pricing/price-quote.ts`): one pure function, integer paise, half-up rounding once per line, fixed order
  (base, tier / urgency / time-of-day on the base, festival on the subtotal, city band on subtotal + festival, inclusive GST).
  Everything is configuration (`pricing/config.ts` is the one zod schema); a quote is stored on the booking and never re-priced
  except when it expires (15 min) at `POST /bookings/:id/pay` (409 `QUOTE_EXPIRED` with the new quote).
- **State machine** (`state-machine.ts` table + `BookingTransitions.apply`): the only writer of `bookings.status`. One
  transaction per call: row lock, legality check (status x event x role), update, `booking_events` row, outbox rows, optional
  admin audit row. Same `idempotencyKey` = no-op. `bookings_no_pandit_overlap` (btree_gist) makes double booking a pandit
  impossible in the database (409 `PANDIT_UNAVAILABLE`).
- **Slots** (`slots/`): pure `computeSlots`, a boolean per slot (never a pandit count), Redis cache 30 s (works with
  `REDIS_CLIENT = null`), always re-checked at creation (under an advisory lock per slot day) and again when payment lands.
- **Payments**: `payments/payment-provider.ts` is the gateway interface; `FakePaymentProvider` is dev/test only and
  `POST /payments/fake/capture` plays "the customer paid". `PaymentsService.applyCaptured` is the single idempotent place a
  capture becomes `confirmed` (5b adds Razorpay verify + webhook as further callers). Cancelling in 5a computes and queues the
  policy refund (outbox topic `refund.process`) but never calls a gateway; executing refunds is 5c.
- **Admin**: `bookings.manage` (list, detail, assign, cancel), `pricing.manage` (config, refund policy, city bands, festival
  surges) and `settings.manage` (the seller of record); every write commits its audit row in the same transaction (`bookings.*`, `pricing.*`).
- Tests: `*.spec.ts` beside the code (in-memory repository + `testing/kit.ts`), `test/bookings.e2e-spec.ts` (customer and admin
  journeys over HTTP with production wiring), and, opt-in with `TEST_DATABASE_URL`, `test/bookings-db.e2e-spec.ts` (migration
  0010, the exclusion constraint, triggers and the Drizzle repository on a throwaway schema; needs PostGIS and btree_gist).

## Payments, webhooks and background jobs (Phase 5b)

Contract: `docs/PHASE5_CONTRACT.md` ("Implementation notes (5b)" lists deviations and what is unverified).

- **`RazorpayProvider`** (`payments/razorpay.provider.ts`): plain `fetch` + Basic auth against the REST API (no SDK), 10 s timeout,
  2 retries with backoff for GET calls and the refund call (idempotent through `X-Refund-Idempotency` = refund row id) on network
  errors, 429 and 5xx. `createOrder` is never replayed: after an ambiguous failure it looks the order up by `receipt` (the booking id)
  once. 4xx answers become `502 PAYMENT_PROVIDER_ERROR` (or `404 PAYMENT_NOT_FOUND`), an unreachable gateway `503
PAYMENT_PROVIDER_UNAVAILABLE`. Secrets are never logged or echoed. **Turn on auto-capture** in the Razorpay dashboard: the provider
  has no capture call.
- **`POST /payments/verify`**: signature check, owner check, the payment is fetched from Razorpay (status + amount), then the same
  idempotent `applyCaptured` the webhook uses. Optimistic only; the webhook finalises.
- **`POST /webhooks/razorpay`**: a raw-body parser is mounted for that one path (`app.setup.ts`); HMAC-SHA256 over the exact bytes is
  checked before anything is parsed or stored (400 otherwise), a minimised copy (no email/phone/UPI/card) is stored under
  `x-razorpay-event-id` (duplicate = 200 no-op), a `payment.process-webhook` job is enqueued (8 tries, exponential from 15 s, then
  `dead_lettered_at` + Sentry + metric) and 200 is returned. Rate limit 600 per minute per IP instead of the global default.
  Point the Razorpay dashboard webhook at `https://<api>/api/v1/webhooks/razorpay` with events `payment.authorized`, `payment.captured`,
  `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`.
- **Queue** (`src/queue`): `JobQueue` with BullMQ on `REDIS_URL` (its own connections, `maxRetriesPerRequest: null`, prefix
  `bull:<APP_ENV>`) or, in dev without Redis, `InlineQueue` (in-process, timers for delays, lost on restart; refused outside dev).
- **Workers** (`src/workers`): the **outbox drainer** takes due rows (`processed_at is null and available_at <= now()`) of the topics it
  owns with `for update skip locked`, so several processes can drain safely. Owned: `booking.expire-quote` (unpaid and still expired
  -> `quote_expired` -> `failed`; a re-priced booking gets a new timer), `payment.expire-order` (closes the open order row),
  `payment.amount-mismatch` (Sentry); slice 5c adds `refund.process`, `invoice.generate`, `invoice.email`, `booking.confirmed`,
  `refund.processed.email` and `booking.cancelled` (closes the open order). Only `booking.pandit_assigned` is still listed in
  `workers/outbox-topics.ts` as not implemented: it stays unprocessed (never blocks the rest) until Phase 6.
- **Running the workers**: by default the API process runs them (`WORKERS_ENABLED=true`). To split: API replicas get
  `WORKERS_ENABLED=false`; run `npm run start:worker` (`node dist/workers/main.js`, the whole app graph without an HTTP listener, workers
  forced on). Compose: enable the `worker` profile and set `WORKERS_ENABLED=false` for the api. The worker process exposes no `/metrics`.
- **Admin**: `GET /admin/payments/webhooks?status=pending|failed|dead&cursor=` and `POST /admin/payments/webhooks/:id/replay`
  (`bookings.manage`, audited as `payments.webhook.replay`).
- **Metrics** (`/metrics`): `payment_webhook_{received,duplicate,invalid,processed,failed,dead_lettered}_total`,
  `queue_job_failures_total{job}`, `outbox_lag_seconds`, `outbox_due_rows`.
- Tests: `payments/*.spec.ts` (provider over a local HTTP stub of Razorpay and with mocked fetch, webhook intake and processing,
  verify), `queue/*.spec.ts` (BullMQ is mocked: nothing talks to Redis), `workers/workers.spec.ts`, `test/payments.e2e-spec.ts`
  (production wiring over HTTP against the Razorpay stub), and the opt-in `test/bookings-db.e2e-spec.ts` additions.

## Money out and ops (Phase 5c)

Code: `src/modules/bookings/refunds`, `invoices`, `email`, `reconciliation`, `src/workers/ops.handlers.ts`. No new migration (0010 already
holds `refunds`, `invoices`, `invoice_counters`, `reconciliation_runs`). Still **not applied to the live database**.

- **Refunds.** A cancel (customer or admin) writes the state change, the event and the `refunds` row in ONE transaction. The amount is the
  policy decision at that moment, stored in `policy_snapshot` and never recomputed; status `requested`, or `pending_approval` when it is
  above `adminApprovalAbovePaise`. Idempotency keys are per cause: `cancel:<bookingId>`, `slot_lost:<bookingId>`,
  `duplicate:<paymentId>`, `late_capture:<paymentId>`, `manual:<uuid>`. Slot-lost, late-capture and duplicate refunds are system refunds:
  full amount, never held for approval. The `refund.process` job claims the row (`processing`), calls the gateway with the **refund row id**
  as idempotency key, stores the provider id and waits for `refund.processed` / `refund.failed` (or accepts an immediate `processed`).
  Processed: payment -> `partially_refunded` / `refunded`; booking -> `refunded` (event `refund_completed`) only when everything captured
  is refunded and the state machine allows it. Transient gateway errors retry (6 tries, 30 s doubling); a 4xx from the gateway, or the last
  failed try, marks the refund `failed` with the reason in `policy_snapshot.failure` (Sentry + `refunds_failed_total`; a failed refund no
  longer counts against the cap, so a manual refund can follow). A refund `processing` for over 15 minutes is polled at the gateway every
  5 minutes (`refund.poll-stuck`). The cap (refunds <= captured, per payment) is the SQL trigger; its violation is 409
  `REFUND_EXCEEDS_CAPTURED`.
- **Admin.** `GET /admin/refunds?status=&cursor=&limit=` -> `{ items: [{ id, bookingId, bookingCode, amountPaise, reason, status,
policySnapshot, createdAt }], nextCursor }`; `POST /admin/refunds/:id/approve` (`{}`), `POST /admin/refunds/:id/reject` (`{ reason }`; the
  booking keeps its status and gets a `refund_rejected` event); `POST /admin/bookings/:id/refund` (`{ amountPaise, reason }`, 201). All need
  `bookings.refund`, are audited in the same transaction (`refunds.approve|reject|manual_create`) and answer 409 `REFUND_NOT_PENDING` /
  `REFUND_EXCEEDS_CAPTURED` / `NOTHING_TO_REFUND`, 404 `REFUND_NOT_FOUND`. The approver is recorded (`approved_by`) and may be the requester.
- **Customer.** `BookingDetail.refunds[]`, `canCancel`, `invoiceAvailable` and `invoiceUrl` (`/bookings/:id/invoice`, null until it exists).
  `GET /bookings/refund-policy` is public and cacheable: `{ freeCancelHoursBefore, beforeAssignmentBps, afterAssignmentBps,
afterDispatchBps, afterStartBps, isPlaceholder }`.
- **Quote grace.** The `booking.expire-quote` timer fires `QUOTE_EXPIRY_GRACE_MINUTES = 10` after `quote_expires_at` (which the customer sees
  unchanged), and skips a booking whose order is `authorized` or whose gateway payment is authorized/captured, re-checking every 10
  minutes until a 2 hour hard cap.
- **Reconciliation.** Hourly repeatable job (`reconcile.hourly`; BullMQ job scheduler, or an interval on the in-process queue when
  `RECONCILIATION_ENABLED=true`) and `POST /admin/reconciliation/run` / `GET /admin/reconciliation/runs?limit=` (`bookings.manage`). The pure
  comparison is `reconciliation/reconcile.ts`; the six mismatch kinds are listed in the contract. The only auto-repair is replaying
  the idempotent capture for `captured_at_provider_not_in_db` and `booking_not_confirmed_but_paid`; everything else is stored in
  `reconciliation_runs.mismatches` and raised (Sentry error, `reconciliation_mismatches_total{kind}`).
- **GST invoice.** `payment_captured` already queues `invoice.generate`. The job allocates `TP/<FY>/<6 digits>` from `invoice_counters` in the
  same transaction as the `invoices` row (rolled back, so gapless, if rendering or storing fails), renders a PDF with `pdfkit`, stores it in the
  private `INVOICE_BUCKET` and queues `invoice.email`. CGST+SGST when the booking's address state equals the seller's state (from the admin-managed `seller_profile`, else the optional `SELLER_STATE`
  fallback), else IGST (unknown state = IGST). Without a seller nothing is issued and no number is burned (the job is `deferred`, the sweep retries; prod
  also answers 503 `SELLER_NOT_CONFIGURED` to paid bookings). `GET /bookings/:id/invoice` streams it to the owner only (`Cache-Control: private, no-store`, 404 otherwise).
- **Credit notes (migration 0011).** When a refund reaches `processed` on a booking that has an invoice, outbox `credit_note.generate` (dedupe per refund)
  issues a GST credit note `TPCN/<FY>/<6 digits>` (own gapless counter `credit_note_counters`, same advisory-lock pattern as invoices): the tax split is
  proportional to the refund against the invoice total (cumulative half-up, so the notes of one invoice sum exactly to it) and follows the invoice's own
  CGST+SGST / IGST decision; the PDF (pdfkit, "CREDIT NOTE", references the invoice number and date) goes to the private bucket under `credit-notes/`, then
  `credit_note.email`. `GET /bookings/:id/credit-notes/:creditNoteId` streams it to the owner. The `refund.poll-stuck` job sweeps processed refunds with no
  note; reconciliation flags one still missing after 60 min (`credit_note_missing`).
- **Email.** `EmailSender` with a ZeptoMail HTTP implementation and a logging stand-in; topics `booking.confirmed`, `invoice.email` (PDF
  attached) and `refund.processed.email`. English and Hindi lines in every message (the Hindi needs native review).
- **Metrics.** `refunds_processed_total`, `refunds_failed_total`, `reconciliation_runs_total{status}`, `reconciliation_mismatches_total{kind}`,
  `reconciliation_fixed_total{kind}`, `invoices_generated_total`, `emails_sent_total{topic}`.
- Tests: `refunds/refunds.spec.ts`, `invoices/*.spec.ts`, `email/email.spec.ts`, `reconciliation/*.spec.ts`, the grace tests in
  `workers/workers.spec.ts`, `test/refunds.e2e-spec.ts` (cancel -> refund -> webhook -> refunded over HTTP against the Razorpay stub), and the
  opt-in `test/bookings-db.e2e-spec.ts` additions (real cap trigger under concurrency, gapless numbering, row locks).

## Premium subscriptions (Phase 8c, `src/modules/subscriptions`)

Razorpay Subscriptions (₹99/month, ₹799/year; `docs/PHASE8_CONTRACT.md` decisions 11 to 13). No new env var: it uses the existing
`RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` (and `PAYMENTS_PROVIDER`). In dev without keys the in-process
`FakeSubscriptionProvider` is used (`POST /subscriptions/fake/simulate` plays the customer and the billing engine; 404 with any other provider).

- **Plans.** Migration `0018_subscriptions.sql` seeds `premium_monthly` (9900 paise) and `premium_yearly` (79900 paise) with no Razorpay id.
  `POST /admin/subscriptions/plans/sync` (`subscriptions.manage`) creates the missing plans at Razorpay (immutable there; a DB trigger also refuses
  to change the price or period of a synced plan) and only compares the synced ones. `GET /subscriptions/plans` lists synced plans only.
- **Customer flow.** `POST /subscriptions { planCode }` (verified phone, `Idempotency-Key` required) creates the Razorpay subscription
  (`total_count` from the plan, `customer_notify: true`, `expire_by` 24 h) and returns `{ subscriptionId, providerSubscriptionId, keyId }` for
  Checkout in subscription mode. One non-terminal subscription per user (unique partial index): an unfinished checkout of the same plan is
  reused, one of another plan is cancelled first, anything further along is 409 `SUBSCRIPTION_EXISTS`. `POST /subscriptions/:id/verify`
  checks the Checkout callback signature (HMAC-SHA256 over `payment_id|subscription_id`, key secret, OUR subscription id) and then reads the
  gateway: it is a hint, the browser never moves state. `POST /subscriptions/:id/cancel { atCycleEnd = true }` is owner-only (404 otherwise)
  and idempotent. `GET /subscriptions/me`, `GET /subscriptions/me/charges`.
- **State.** Only verified webhooks and the reconcile job move it. `subscription.*` events arrive on the ONE existing endpoint
  (`/webhooks/razorpay`): `PaymentWebhookProcessor` hands them to `SubscriptionEventRegistry`; the handler claims the provider event id in
  `subscription_webhook_events` (a redelivery is a no-op) and applies the snapshot with the pure, order-tolerant rules in
  `subscription-state.ts` (counters and the paid period only move forward, a stale or terminal state is never revived). A captured payment
  in `charged` / `activated` / `completed` becomes one `subscription_charges` row (unique on the provider payment id) and queues a receipt e-mail.
  `subscriptions.reconcile` (hourly, same switch as the other reconcile jobs) fetches open subscriptions not synced for 24 h and re-queues lost receipts.
- **Entitlement.** `ENTITLEMENT_SERVICE` (`library/entitlement.ts`) is provided and exported by `SubscriptionsModule`: premium when a subscription is
  `active`, or has a paid period still running (`current_period_end > now`: cancelled, halted, pending, paused, completed), or an un-revoked admin grant
  with `granted_until > now`. `POST /admin/premium-grants`, `GET /admin/premium-grants`, `DELETE /admin/premium-grants/:id` (revoke, row kept), all audited.
- **No GST invoice.** Receipts say "payment receipt, not a tax invoice" and consume no invoice number (CA decision, decision 13).
- **Razorpay dashboard (manual).** Enable Subscriptions on the account; add the events `subscription.authenticated`, `.activated`, `.charged`,
  `.pending`, `.halted`, `.cancelled`, `.completed`, `.paused`, `.resumed`, `.updated` to the existing webhook (same URL and secret); run the plan sync once.
- Tests: `subscriptions/*.spec.ts` (state machine, entitlement matrix, provider with mocked fetch, services on the in-memory kit) and
  `test/subscriptions-http.e2e-spec.ts` (over HTTP with the fake gateway). Migration 0018 was validated on PGlite (constraints, the one-open-per-user index, plan immutability, RLS), not applied live.

## Live video puja (Phase 8a, `src/modules/live-video`)

Contract: `docs/PHASE8_CONTRACT.md` (decisions 1-5). Live video is `bookings.mode = 'online'`; one `live_sessions` row per online booking
(created lazily), room `booking-<id>` (the same room the audio call uses). Migration `0016_live_video.sql` (NOT applied live; validated on PGlite).

- **Endpoints.** `GET /bookings/:id/live` (either participant), `POST /bookings/:id/live/token` and `POST /pandit/jobs/:bookingId/live/token`
  (`{ audioOnly? }` or `?audioOnly=true`), `POST /bookings/:id/live/network-check`, `PUT /bookings/:id/live/recording-consent` and
  `PUT /pandit/jobs/:bookingId/live/recording-consent`, `GET /bookings/:id/live/recording` (customer only), `POST /webhooks/livekit`,
  admin (`bookings.manage`) `GET /admin/live-sessions`, `GET /admin/live-sessions/:bookingId`, `POST /admin/live-sessions/:bookingId/recording/delete`.
- **Window and token.** 15 min before the slot until 60 min after it ends, status `pandit_assigned | en_route | arrived | in_progress`, else 409
  `LIVE_NOT_OPEN` with `details.opensAt`. 30 min token, microphone + camera (microphone only for `audioOnly`), this room only. Only the two participants.
- **Jobs.** `booking.confirmed` fans out to `live.on-confirmed`, which schedules the delayed outbox row `live.open-room` at `scheduled_for - 15 min`
  (creates the LiveKit room, idempotent; LiveKit also auto-creates on first join). `live.start-recording` runs when both joined and both consented.
  `live.retention` (hourly, same switch as the other scheduled passes) deletes recordings past `LIVE_RECORDING_RETENTION_DAYS` (90).
- **Recording.** Opt-in and dual-consented; Egress writes `recordings/<bookingId>/<recordingId>.mp4` to the PRIVATE `R2_RECORDINGS_BUCKET`
  (never `R2_BUCKET`; the env check refuses equal names), the customer gets a 15 min presigned GET. Use a bucket-scoped R2 token if you can.
- **Env (all optional).** `LIVEKIT_URL/API_KEY/API_SECRET` (Phase 6), `LIVEKIT_WEBHOOK_KEY` / `LIVEKIT_WEBHOOK_SECRET` (default: the API pair),
  `LIVE_RECORDING_ENABLED` (false), `LIVE_RECORDING_RETENTION_DAYS` (90), `R2_RECORDINGS_BUCKET`. Recording on in staging/prod requires the bucket and LiveKit.
- **LiveKit setup (manual).** Point the LiveKit webhook at `https://<api>/api/v1/webhooks/livekit` (signed with the webhook key); deploy the Egress service
  for recording (self-hosted needs a separate egress process).
- **Not verified here:** real LiveKit rooms/Egress/R2 (see the UNVERIFIED notes in `livekit-api.ts` and `livekit-webhook.ts`).

## Temple portal (`src/modules/temple-portal`)

Contract: `docs/TEMPLE_PORTAL_CONTRACT.md` (extends `PHASE7_CONTRACT.md`, which left the portal out). Migration `0019_temple_portal.sql` (NOT applied live; validated on
PGlite; it does not touch `staff_permissions_permission_check`). Drizzle mirror: `src/db/schema/temple-portal.ts`.

- **Identity.** Admins issue the login (nobody self-registers): Firebase email + password with a generated temporary password shown to the admin ONCE (never stored,
  logged, audited, e-mailed or put in an error), a `users` row with `must_change_password`, role `temple_admin` and a `temple_users` membership of exactly ONE temple with a
  portal role `owner | manager | viewer`. Same flow and guards as pandit accounts (`PasswordChangedGuard`, `POST /me/password-changed`); the Firebase user is deleted again if
  the database transaction fails. `HiringAccountService` is the template (the few helpers are duplicated on purpose, hiring is untouched).
- **Scope.** Every `/temple/*` route is `@Roles('temple_admin')` + `PasswordChangedGuard` + `TempleScopeGuard`, which resolves the temple ONLY from the caller's ACTIVE membership
  (read from the database on every request, so disabling a user or suspending a temple bites on the next call). No route, query or body ever carries a temple id (strict zod
  schemas reject a stray `templeId`). Read = viewer+, write / export / receipt = manager+. A suspended temple is read-only (409 `TEMPLE_SUSPENDED` on writes). A row of another
  temple answers 404 exactly like a missing one.
- **Stats** (`/temple/stats/*`) are SQL over the real tables, in IST days, inclusive `from`/`to` (default last 30 days, max 366, `compare=true` = previous period). Chadawa counts
  `paid` offerings captured in range (`refunded` reported apart; the convenience fee is never part of a figure); puja money counts `confirmed` bookings captured in range; seats
  (`seatsSold/seatsOffered/fillRateBps`) are measured on the non-cancelled slots that START in range. A 30 s in-process cache is keyed by temple + range.
  The index `chadawa_transactions_temple_captured_idx` (0019) serves the per-temple range scans.
- **Lists and exports.** Cursor-paginated transactions, bookings, slots, rosters, pujas, offerings, settlements (`/temple/settlements`, at most 92 days, built from the 7b
  settlement rows with the fee removed). CSV exports (`/temple/export/{chadawa,bookings,settlements,roster/:slotId}`): at most 50,000 rows (413 `EXPORT_TOO_LARGE` before
  anything is sent), streamed, UTF-8 + BOM, CRLF, formula-injection guard (`= + - @ \t \r` get a leading `'`), `tredeva-<slug>-<what>-<from>_<to>.csv`, audited.
- **Direct decisions** (manager+, audited as `temple_portal.*` with the temple user as actor): pause / resume an offering or puja, edit offering text, create future slots (no
  overlap with another open slot, capacity at most the puja's), change capacity (never below the seats taken), close / reopen, set / clear the stream and recording links
  (the 7b `stream-url.ts` normaliser). **Requests** (`/temple/requests`, manager+; at most 20 pending, one pending per kind + target) cover money and the catalogue:
  `offering_create`, `offering_change_amount`, `puja_create`, `puja_change_price`, `slot_cancel`, `profile_change`.
- **Approval** (`POST /admin/temple-change-requests/:id/approve`, `temples.manage`): the request row is locked, the payload is validated AGAIN, then applied through the
  existing admin services (`ChadawaOfferingsAdminService`, `TemplePujasAdminService`, `TemplesAdminService`), then marked approved with its audit row. Anything that no longer
  applies is 409 `TEMPLE_REQUEST_NOT_APPLICABLE` and the request stays pending. `slot_cancel` cancels the slot and queues `temple-portal.slot-cancel-refund` (now and 20 min
  later): the EXISTING refund path (reverse the transfer, then refund) for each confirmed booking. The temple can never refund.
- **Jobs / notifications.** Outbox topics `temple-portal.request-filed` (in-app + e-mail to every admin / `temples.manage` holder through `notifyStaff`),
  `temple-portal.request-decided` (plain-text bilingual e-mail to the requester; the Hindi is a first draft), `temple-portal.slot-cancel-refund`. Registered by `WorkersModule`.
- **Admin endpoints.** `POST|GET /admin/temples/:templeId/portal-users`, `POST .../:userId/reset-password | disable | enable`, `PATCH .../:userId`
  (issue / reset are throttled to 10 per hour), `GET /admin/temple-change-requests[?status&templeId]`, `GET .../:id`, `POST .../:id/approve | reject`.
- **Tests.** Unit + e2e use in-memory repositories (`testing/`). `test/temple-portal-db.e2e-spec.ts` runs the real Drizzle repository and the migration against a disposable
  Postgres: `TEST_DATABASE_URL=... npx vitest run --config vitest.config.e2e.ts test/temple-portal-db.e2e-spec.ts` (add `TEST_DATABASE_NO_POSTGIS=1` for PGlite).
- **Not verified here:** real Firebase sign-in / credentials, real Razorpay transfers and refunds, browsers.

## Recorded library (Phase 8b, `src/modules/library`, `src/transcoder`, `infra/cf-worker`)

Contract: `docs/PHASE8_CONTRACT.md` (decisions 6-11, 14-17). Migration `0017_library.sql` (NOT applied live; validated on PGlite, also re-creates the
`staff_permissions` check with every permission in `permissions.ts` plus `library.manage` and `subscriptions.manage`). Premium gating uses the
`ENTITLEMENT_SERVICE` token only (`modules/library/entitlement.ts`); `SubscriptionsModule` (8c) provides the real one and `LibraryModule` imports it.

- **Endpoints.** Public (cached `public, s-maxage=300, swr=3600`, metadata only, never a video URL): `GET /library/videos` (q, deity, puja, festival,
  difficulty, access, cursor, limit <= 24), `GET /library/videos/:slug`, `GET /library/videos/:slug/related` (+ `upsell { bookLive?, samagri? }`).
  Viewer (`no-store`, owner only): `POST /library/videos/:slug/playback` (public route: free video -> `<CDN>/v/<id>/master.m3u8`, anonymous ok; premium -> 401 /
  402 `PREMIUM_REQUIRED` / `<CDN>/p/<id>/<exp>.<sig>/master.m3u8`, 4 h), `GET|PUT .../progress`, `GET|POST|DELETE .../bookmarks[/:id]`, `GET /library/me/continue`,
  `GET /library/me/bookmarks`. Admin (`library.manage`, audited in the same transaction): `GET|POST /admin/library/videos`, `GET|PATCH|DELETE .../:id`,
  `POST .../:id/upload-url | confirm-upload | retry-transcode | poster | publish | unpublish | preview`, `PUT .../:id/markers`.
- **Upload.** The browser PUTs the source straight to R2 with a presigned URL (1 h, `content-type` pinned, `video/mp4|quicktime|webm`, key generated by the server:
  `library-src/<id>/source.<ext>`). R2 cannot cap the size of a presigned PUT, so `LIBRARY_MAX_SOURCE_MB` is checked at the upload-url request AND by the HEAD at
  `confirm-upload` (an oversized or wrong-type object is deleted and the video goes back to draft). `confirm-upload` queues one transcode job.
- **Playback token.** `modules/library/playback-token.ts` (pure) and `infra/cf-worker/src/token.ts` implement the same rules and run the SAME vectors
  (`infra/cf-worker/test/vectors.json`, signed independently with openssl). Rotate the secret by setting `SIGNING_SECRET_PREVIOUS` on the Worker, then change
  `LIBRARY_SIGNING_SECRET` in the API, then drop the previous one after 4 h.
- **Env (all optional; once ANY of the first three is set, all of them and the R2 credentials are required, in every APP_ENV).** `LIBRARY_BUCKET` (R2 bucket
  with `library/` and `library-src/`), `LIBRARY_CDN_BASE_URL` (the Worker's custom domain), `LIBRARY_SIGNING_SECRET` (>= 32 chars = Worker secret `SIGNING_SECRET`),
  `LIBRARY_PLAYBACK_TTL_SECONDS` (14400), `LIBRARY_MAX_SOURCE_MB` (4096, max 4800). Without them the public list works (no poster URLs) and upload/playback answer 503
  `LIBRARY_NOT_CONFIGURED`.
- **Jobs.** `library.reconcile` (hourly, same switch as the other scheduled passes): pushes a transcode job that never reached the queue again, fails a job
  `running` for 8 h (crashed transcoder), and heals the edge marker `library/<id>/.public` (present only for a PUBLISHED FREE video; the Worker serves `/v/<id>/...`
  without a token only while it exists; posters are always public). No outbox topic is used: the queue push happens after the commit and the reconcile is the safety net.

### The transcoder (separate process, needs ffmpeg)

`src/transcoder/main.ts`, image `src/transcoder/Dockerfile` (Alpine + ffmpeg). It consumes the BullMQ queue `library-transcode` (same Redis and `bull:<APP_ENV>`
prefix as the API; concurrency 1, 3 attempts, 60 s exponential backoff set by the API), downloads the source to `TRANSCODER_TMP_DIR`, probes it, encodes the
renditions one after another (480/720/1080 H.264 Main + AAC 128k, 6 s segments, GOP = one segment, never above the source height), uploads
`library/<id>/{master.m3u8,v480|v720|v1080/{index.m3u8,seg_*.ts}}` (master last, `video/mp2t` + `public, max-age=31536000, immutable` for segments,
`application/vnd.apple.mpegurl` + `max-age=60` for playlists), writes `duration_seconds`, `renditions`, `status = 'ready'` (or `failed` + reason), removes the temp
files, and never publishes. Run it on a VM or your machine, not on the Render web service.

```
cd backend && npm ci && npm run build
# needs ffmpeg + ffprobe on PATH (or FFMPEG_PATH / FFPROBE_PATH)
DATABASE_URL=... REDIS_URL=... R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... LIBRARY_BUCKET=... npm run transcoder:start
# or: docker build -f src/transcoder/Dockerfile -t tredeva-transcoder . && docker run --env-file .env.transcoder tredeva-transcoder
```
Optional: `TRANSCODER_CONCURRENCY` (1..4), `TRANSCODER_TMP_DIR`, `TRANSCODER_FFMPEG_TIMEOUT_MINUTES` (240 per rendition), `TRANSCODER_MAX_HOURS` (6), `APP_ENV`
(must match the API's, it names the queue prefix), `DB_SSL`. Keep free disk of about 2x the largest source. The unit tests run the whole pipeline with a fake
runner; no real encode has been run.

### The Cloudflare Worker (`infra/cf-worker`)

TypeScript Worker with an R2 binding (`LIBRARY_BUCKET`): `/p/<videoId>/<exp>.<sig>/<rest>` is verified in constant time (`crypto.subtle.verify`, current and
optional previous secret, signature judged before expiry, one 403 for every failure) and served from `library/<videoId>/<rest>` with Range (206 / 416), HEAD, conditional
GET (304), `private, max-age` for premium; `/v/<videoId>/<rest>` serves free videos (marker required) and posters with `public, max-age=31536000, immutable` and the edge
cache for whole segments. `cd infra/cf-worker && npm ci && npm test` (vitest, incl. the shared token vectors); `npm run typecheck`.

Manual setup (nothing here is code):
1. Cloudflare: create the R2 bucket (`tredeva-library`, private; no public access, no custom domain on the bucket itself) and an R2 API token with Object Read & Write on it.
2. Bucket CORS (R2 > bucket > Settings > CORS), so the admin page can PUT the source: allow origin = the web origin, methods `PUT`, headers `Content-Type`, `Content-Length`, expose `ETag`.
3. `cd infra/cf-worker && npm ci`; edit `wrangler.toml` (`bucket_name`, `ALLOWED_ORIGINS`, uncomment the `[[routes]]` custom domain, e.g. `cdn.tredevapuja.com`); `npx wrangler login`.
4. `npx wrangler secret put SIGNING_SECRET` (the same value as the API's `LIBRARY_SIGNING_SECRET`); `npx wrangler deploy`.
5. API env (Render): `LIBRARY_BUCKET`, `LIBRARY_CDN_BASE_URL` (the Worker's domain), `LIBRARY_SIGNING_SECRET`, plus the existing `R2_*` (the token must reach the library bucket).
6. Apply `0017_library.sql` (after 0016), start the transcoder, then in the admin: create, upload, wait for `ready`, markers + poster, preview, publish.
