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

| Variable                        | Default         | Notes                                                                                                                            |
| ------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                      | `development`   | `development` / `test` / `production`. `development` enables pretty logs.                                                        |
| `PORT`                          | `4000`          |                                                                                                                                  |
| `APP_ENV`                       | `dev`           | `dev` / `staging` / `prod`                                                                                                       |
| `APP_DOMAIN`                    | -               | Required in staging/prod. Never hardcode the domain elsewhere.                                                                   |
| `APP_VERSION`                   | package.json    | Overrides the version shown by `/api/v1/meta` and Sentry (e.g. a git sha).                                                       |
| `LOG_LEVEL`                     | `info`          | `fatal` ... `trace`, `silent`                                                                                                    |
| `DATABASE_URL`                  | -               | Required in staging/prod. Supabase pooler (transaction mode, port 6543).                                                         |
| `DB_POOL_MAX`                   | `20`            | Pool size per process (plan section 2).                                                                                          |
| `DB_SSL`                        | on unless dev   | Force TLS on/off.                                                                                                                |
| `REDIS_URL`                     | -               | Required in staging/prod. `redis://` or `rediss://`.                                                                             |
| `SENTRY_DSN`                    | -               | Optional. Sentry is a no-op when empty.                                                                                          |
| `SENTRY_TRACES_SAMPLE_RATE`     | `0`             | 0 to 1.                                                                                                                          |
| `CORS_ORIGINS`                  | -               | Comma-separated origins. Required in staging/prod, `*` is rejected there. Dev falls back to `http://localhost:3000`.             |
| `TRUST_PROXY`                   | `1`             | Reverse-proxy hops in front of the API (Caddy = 1), so the rate limiter sees the real client IP.                                 |
| `FIREBASE_PROJECT_ID`           | -               | Optional. Defaults to the service account's `project_id`.                                                                        |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | -               | Service account JSON, raw or base64. Without it protected routes answer `503 AUTH_NOT_CONFIGURED`.                               |
| `PII_ENCRYPTION_KEY`            | -               | Required in staging/prod. 32 random bytes, base64 (`openssl rand -base64 32`). Ephemeral (with a warning) in dev.                |
| `PII_HASH_PEPPER`               | -               | Required in staging/prod. >= 32 chars; HMAC pepper for blind indexes and Aadhaar hashes. Ephemeral in dev.                       |
| `RATE_LIMIT_TTL_SECONDS`        | `60`            | Rate-limit window.                                                                                                               |
| `RATE_LIMIT_MAX`                | `120`           | Max requests per client IP per window.                                                                                           |
| `AWS_LOCATION_API_KEY`          | -               | Optional. AWS Location (Places v2) key for `POST /geo/geocode` and the PIN lookup fallback. Never logged.                        |
| `AWS_LOCATION_REGION`           | `us-east-1`     | Region of the Places endpoint (`places.geo.<region>.amazonaws.com`).                                                             |
| `SUPABASE_URL`                  | -               | Required in staging/prod. Project URL, used server-side only for the private KYC bucket.                                         |
| `SUPABASE_SERVICE_ROLE_KEY`     | -               | Required in staging/prod. Server only, never sent to a client or logged. Without it uploads answer `503 STORAGE_NOT_CONFIGURED`. |
| `KYC_BUCKET`                    | `kyc-documents` | Private Storage bucket for pandit KYC files (created by migration 0005).                                                         |
| `TURNSTILE_SECRET_KEY`          | -               | Optional. Cloudflare Turnstile secret for the public hiring form; without it the bot check is skipped. Never logged.            |
| `FIREBASE_WEB_API_KEY`          | -               | DEV ONLY (rejected in staging/prod). Lets admins create pandit logins without a service account via Identity Toolkit sign-up.     |
| `METRICS_TOKEN`                 | -               | Required in staging/prod (>= 16 chars). Scrapers send `Authorization: Bearer <token>`.                                           |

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
  workers/      empty placeholder for BullMQ processors
test/           e2e
```

## Identity (Phase 2)

Contract: `docs/PHASE2_CONTRACT.md`. Migration: `infra/supabase/migrations/0001_identity.sql`
(hand-written; `src/db/schema/*` mirrors it).

- **Auth**: `AuthGuard` is global and default-deny; opt out with `@Public()`. It verifies the
  Firebase ID token with `checkRevoked=true` and attaches `req.firebaseToken` and, once
  `POST /auth/session` has run, `req.user = { id, firebaseUid, roles, permissions, phoneVerified }` (roles and
  permissions are re-read from the database on every request). `@Roles(...)` + `RolesGuard` check at least one role.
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
