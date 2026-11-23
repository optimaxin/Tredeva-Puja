# Trideva Puja — Step-by-Step Execution Plan

**Order of work:** Website (backend + web frontend) → Customer mobile app → Pandit mobile app (Android + iOS each).
**Target at launch:** production-grade, 1,000–2,000 concurrent users.
**Budget rule:** free tiers wherever they are safe for production. Pay only where free would cost us data, uptime or legal standing.
**Database:** Supabase (Postgres + PostGIS + Storage). **Auth:** Firebase Authentication (the shared Trideva ID, decided 2026-11-22).

> Free-tier limits below are what was published as of mid-2026. Check each one when you sign up, because providers change them often.

---

## 0. How this plan differs from the Blueprint

The Blueprint assumes a funded team: AWS, MongoDB, Elasticsearch, Kafka, Exotel, Mux and four native apps. The table below swaps in cheaper pieces with the same function. Every change is behind an interface, so the original component can come back later without a rewrite.

| Blueprint | This plan (launch) | Why | Swap back when |
|---|---|---|---|
| AWS RDS PostgreSQL | **Supabase Postgres + PostGIS** | Managed, free tier, and Auth + Storage come with it | Never needed. Supabase scales to large Pro/Team plans |
| MongoDB (catalog, chat, events) | **Postgres JSONB tables** | One fewer database to run. Plenty at this scale | Chat goes past ~50M rows |
| Elasticsearch | **Postgres full-text search + `pg_trgm`** | Handles Hindi/English fuzzy search over a few thousand pujas, temples and pandits | Catalog search gets slow or needs advanced ranking |
| Redis on ElastiCache | **Self-hosted Redis on our VM** | Free. Upstash free (10K commands/day) is too small for GPS pings | Need HA Redis |
| Kafka / RabbitMQ | **BullMQ (Redis) + Postgres outbox** | Durable jobs and retries with no extra infrastructure | Event volume over ~1K/sec |
| AWS ECS Fargate | **Oracle Cloud Always-Free ARM VM** (Docker) | 4 vCPU / 24 GB RAM / 10 TB egress per month, free | Add a 2nd VM or move to Hetzner/AWS |
| Exotel VoIP masking | **In-app calling over WebRTC** (LiveKit) | No phone numbers are exchanged at all. Costs ₹0 | Exotel for users who need PSTN fallback |
| Mux video | **ffmpeg → HLS on Cloudflare R2** | R2 has zero egress fees and 10 GB free | Need DRM for premium content |
| Google Maps (all) | **MapLibre + OpenFreeMap tiles** for maps. Google/Ola only for geocoding/ETA within free caps | Map tile views are the expensive part | High-volume routing |
| Python ML sidecar | **Rule-based detection inside NestJS** (regex + SQL patterns) | Not enough data to train on at launch | ~6 months of booking data |
| Native Swift + Kotlin (4 codebases) | **React Native (Expo)**: 2 apps, each builds for iOS and Android | Half the code, reuses TypeScript types and API client from the web | Only if a measured performance problem shows up |
| Digilocker / IDfy KYC | **Manual review** in the admin panel + video interview | Paid per check | Onboarding volume over ~50 pandits/week |

---

## 1. Final launch stack

| Layer | Choice | Cost at launch |
|---|---|---|
| Web frontend | **Next.js 15 (App Router) + TypeScript + Tailwind + shadcn/ui**, TanStack Query, Zustand | Free |
| Backend API | **NestJS + TypeScript**, Drizzle ORM (has PostGIS support, unlike Prisma), Zod/class-validator | Free |
| Realtime (tracking, chat, booking status) | **Socket.IO** on our server + Redis adapter | Free |
| Background jobs | **BullMQ** (payout holds, review calls, reminders, expiry timers) | Free |
| Database | **Supabase Postgres** with PostGIS, pg_trgm, pg_cron | Free → **Pro $25/mo at go-live** |
| Auth | **Firebase Authentication** (existing Trideva project): phone OTP, Google, Apple, email. Project is on **Blaze** and already runs phone OTP on all Trideva platforms, so no new OTP work. Phone SMS is metered per message | Free for email/Google/Apple; phone SMS metered |
| File storage | Supabase Storage (pandit KYC docs, private) + **Cloudflare R2** (videos, public images) | Free |
| Hosting | **Oracle Cloud Always-Free ARM VM** running Docker Compose: API, web, Redis, LiveKit, Caddy | Free |
| CDN / DNS / SSL / WAF | **Cloudflare Free** | Free |
| Video calls + in-app voice | **LiveKit** (self-hosted on the VM, or LiveKit Cloud free tier first) | Free |
| Payments | **Razorpay** primary (Orders, Route for chadawa splits, Payouts, Subscriptions). **Cashfree** is already an account too, so it goes behind the same `PaymentProvider` interface as a fallback/second gateway | ~2% per transaction, no fixed fee |
| Email | **ZeptoMail** (already in use for Trideva notifications) | Existing account |
| Push | Firebase Cloud Messaging (web push now, mobile later) | Free |
| SMS | Login OTP goes through Firebase (no DLT needed from us). Our own transactional SMS (booking updates) is **deferred**: use email, web/app push and later WhatsApp instead. MSG91 + DLT only if we decide we need it | none at launch |
| Errors | Sentry Developer (free) | Free |
| Metrics / logs | Grafana Cloud Free (Prometheus + Loki) | Free |
| Uptime | UptimeRobot / Better Stack free | Free |
| Product analytics | PostHog Cloud free (1M events/month) | Free |
| CI/CD | GitHub Actions → GHCR → SSH deploy to VM | Free |
| Mobile (later) | Expo + EAS Build free tier | Free (store fees below) |

### Costs we cannot avoid

| Item | Cost | When |
|---|---|---|
| Domain (e.g. `.com` / `.in`) | ~₹800–1,200/yr | Week 1 |
| **Supabase Pro** | $25/mo (~₹2,100) | **Before real users.** Free projects pause after 7 days of inactivity and have **no backups**. That is not acceptable for payment data |
| Firebase phone OTP | Per-SMS Firebase pricing × logins | From launch (keep it low with Google login + long sessions) |
| Razorpay fees | ~2% of GMV (paid out of revenue) | From launch |
| DLT registration (TRAI, only if we send our own SMS) | ~₹5,900 one-time on most operators | Deferred; not on the launch critical path |
| Google Play developer | $25 one-time | Mobile phase |
| Apple Developer Program | $99/yr | Mobile phase |
| WhatsApp Business API | Per-message for utility templates | Optional, after launch |

**Realistic monthly running cost at launch: about ₹2,500–4,000 + SMS + Razorpay %.**

---

## 2. Will this handle 1,000–2,000 concurrent users?

Yes, if these rules are followed. Most concurrent users are browsing the catalog, temples and the video library. Only a small fraction hold an active booking with live tracking.

1. **The CDN serves the browsing traffic.** Catalog, temple and puja detail pages are statically generated / ISR in Next.js and cached at Cloudflare. They never touch the API.
2. **Use the Supabase pooler (Supavisor, transaction mode, port 6543).** The NestJS pool is capped at about 20 connections. Supabase free/Pro micro allows ~200 pooled clients.
3. **Do not use Supabase Realtime for tracking.** It is capped at 200 concurrent connections on Free and 500 on Pro. Socket.IO on our own VM handles tens of thousands of idle sockets on 24 GB RAM.
4. **GPS pings go to Redis, not Postgres.** The pandit sends a location every 5 s → Redis → broadcast. Only the final route summary is written to Postgres.
5. **Hot reads go to Redis:** pandit availability (30 s TTL), catalog (1 h), profiles (5 min).
6. **Every list endpoint is paginated.** Every query has an index. `EXPLAIN ANALYZE` is checked in code review.
7. **Prove it before launch:** run k6 load tests at **3,000 virtual users** (1.5× target) against staging. The exit criteria are in Phase 9.

**Single-VM risk:** one VM is a single point of failure. Mitigations:
- Docker `restart: always`.
- Health checks.
- Uptime alerts.
- An infrastructure-as-code script that rebuilds the VM in under 30 min.
- All state lives in Supabase, never on the VM (Redis holds only data that can be rebuilt).

Phase 12 covers adding a second VM.

---

## 3. Repository layout

```
Tredeva_pooja/
├── backend/                  # NestJS API + workers
│   ├── src/
│   │   ├── main.ts
│   │   ├── app.module.ts
│   │   ├── config/           # env validation (zod)
│   │   ├── common/           # guards, interceptors, filters, pagination, idempotency
│   │   ├── db/               # drizzle schema, client, migrations
│   │   ├── modules/
│   │   │   ├── auth/         # verifies Firebase ID token, roles
│   │   │   ├── users/
│   │   │   ├── pandits/      # onboarding, KYC, availability, geo
│   │   │   ├── catalog/      # puja types, categories, deities, search
│   │   │   ├── bookings/     # state machine, matching, OTP
│   │   │   ├── dispatch/     # assignment, re-assignment, SLA timers
│   │   │   ├── tracking/     # socket gateway, redis geo
│   │   │   ├── chat/         # socket gateway, contact-sharing detector
│   │   │   ├── calls/        # LiveKit tokens for voice/video
│   │   │   ├── payments/     # razorpay orders, webhooks, refunds
│   │   │   ├── payouts/      # pandit payouts, holds
│   │   │   ├── temples/      # temples, chadawa, temple pujas
│   │   │   ├── library/      # recorded pujas, subscriptions, signed URLs
│   │   │   ├── samagri/      # kits, inventory, signed QR (Ed25519)
│   │   │   ├── reviews/      # ratings, review-call queue
│   │   │   ├── trust/        # anti-cheating flags, penalties, mystery shop
│   │   │   ├── rewards/      # pandit tiers, customer loyalty
│   │   │   ├── notifications/# email, web push, SMS, (whatsapp later)
│   │   │   └── admin/        # admin-only endpoints, audit log
│   │   └── workers/          # BullMQ processors
│   ├── test/
│   └── Dockerfile
├── frontend/                 # Next.js web
│   ├── src/app/
│   │   ├── (public)/         # home, pujas, temples, library — SSG/ISR, SEO
│   │   ├── (customer)/       # account, bookings, tracking, video room
│   │   ├── pandit/           # pandit web portal (PWA) — onboarding, jobs, earnings
│   │   ├── admin/            # operations dashboard
│   │   └── temple-portal/    # temple self-service (later)
│   ├── src/lib/api/          # generated typed API client (from OpenAPI)
│   └── Dockerfile
├── mobile/                   # (Phase 11) Expo monorepo
│   ├── customer/
│   └── pandit/
├── infra/
│   ├── docker-compose.yml    # api, worker, web, redis, livekit, caddy
│   ├── Caddyfile
│   ├── supabase/             # SQL migrations, RLS policies, seed
│   └── scripts/              # vm bootstrap, backup, restore
├── docs/
└── .github/workflows/
```

The frontend never writes business data to Supabase directly. **All writes go through the NestJS API.** The frontend uses Firebase Auth to sign in and hold the session. The API verifies the Firebase ID token (Admin SDK). Supabase is used only as Postgres and Storage behind the API. **RLS is on for every table with deny-all for `anon`/`authenticated`**, as defence-in-depth against a leaked anon key.

The **typed API client** is generated from NestJS's OpenAPI spec (`openapi-typescript`). Web and both mobile apps share it.

---

## 4. Step-by-step phases

Durations assume **2–3 developers using Claude Code**. With one developer, multiply by ~2. Each phase ends with something deployed to staging.

### Phase 0 — Decisions, accounts and legal groundwork (Week 0–1)

1. Confirm the three open decisions in §6 (Trideva ID, mobile tech, launch scope).
2. Buy the domain. Put DNS on Cloudflare.
3. Create accounts: GitHub org, Supabase (2 projects: `staging`, `prod`), Oracle Cloud (Always Free ARM, 12 GB), Sentry, Grafana Cloud, PostHog. **Already have:** Cloudflare, Razorpay, Cashfree, ZeptoMail, Firebase (Blaze). In Firebase, add a **Tredeva Puja web app** to the existing Trideva project (later two Android apps for customer and pandit).
4. Check that **Razorpay Route** (chadawa splits) and **Razorpay Payouts** are activated on the existing account. Both need separate approval. If Razorpay refuses, Cashfree Easy Split + Payouts is the fallback.
5. Draft legal pages with a lawyer: Terms (customer, pandit, temple), Privacy Policy (DPDP Act 2023), Refund & Cancellation Policy, Pandit Agreement (non-solicit clause). **Razorpay will not go live without these on the site.**
6. Confirm the GST approach with a CA: GST on commission and convenience fee, chadawa treated as a pass-through donation.

**Exit:** all accounts exist, Route/Payouts confirmed, decisions recorded.

### Phase 1 — Foundation (Weeks 1–3)

Backend:
1. `nest new backend` with strict TS, ESLint, Prettier, Husky pre-commit.
2. Config module with zod-validated env, separate for staging and prod.
3. Drizzle set up against the Supabase pooler. Migration workflow in `infra/supabase/migrations`.
4. Enable extensions: `postgis`, `pg_trgm`, `pgcrypto`, `pg_cron`.
5. Common layer:
   - global exception filter with consistent error shape
   - request ID and structured JSON logging (pino)
   - cursor pagination helper
   - **idempotency-key middleware** (required for payments)
   - rate limiting (`@nestjs/throttler` + Redis)
   - Helmet and CORS
6. Health endpoints `/health/live` and `/health/ready` (checks DB + Redis).
7. OpenAPI/Swagger generation.
8. Sentry + Prometheus metrics endpoint.

Frontend:

9. `create-next-app frontend` with TS, Tailwind, shadcn/ui, i18n (`next-intl`, **Hindi + English from day 1**), design tokens and brand fonts.
10. Layout shell, header/footer, language switch, Firebase auth client, API client generation script.

Infrastructure:

11. Provision the Oracle ARM VM (Ubuntu 24.04).
    - Harden it: SSH keys only, ufw, fail2ban, unattended-upgrades.
    - Install Docker.
12. `docker-compose.yml`: `api`, `worker`, `web`, `redis` (AOF on), `caddy` (TLS) on Cloudflare **Full (strict)** SSL.
13. GitHub Actions on every PR: lint → typecheck → test → build images.
14. GitHub Actions on merge to `main`: push images to GHCR → deploy to staging over SSH. A manual approval step deploys to prod.
15. Bootstrap script in `infra/scripts` so the VM can be rebuilt from scratch.

**Exit:** `staging.<domain>` serves the web shell. The API health check is green. Deploys are one click.

### Phase 2 — Identity, profiles, roles (Weeks 3–5)

1. Firebase Auth (existing Trideva project, add a Tredeva Puja web app and Android apps to it):
   - phone OTP, Google sign-in, Apple sign-in (needed later for iOS), email link/OTP as a fallback
   - custom claims carry roles; the API is the only writer of claims
2. `users` table (keyed by Firebase `uid`), `user_roles` (customer, pandit, admin, super_admin, temple_admin), `addresses` (PostGIS `geography(Point)`), `family_members`.
3. NestJS `AuthGuard` that verifies the Firebase ID token (`firebase-admin`, checks revoked) and loads roles. `@Roles()` decorator.
4. Admin audit log table, written by an interceptor on every admin mutation.
5. PII encryption: phone, email and address lines encrypted at the application level with AES-256-GCM. Aadhaar is **never stored**, only a SHA-256 hash with a pepper.
6. Web: sign-in/up, profile, address book with a map pin (MapLibre), family members.
7. **Trideva ID:** implement whatever §6 decides. **Decided: Firebase Auth is the Trideva ID.** Astro, Store and Puja share one Firebase project, so one account works across all three. Confirm Puja stays in that same project, not a new one.

**Exit:** a user can sign up with phone or Google, manage profile and addresses, and admin routes are role-protected.

### Phase 3 — Pandit onboarding & admin foundation (Weeks 5–7)

1. Pandit web portal (`/pandit`, installable PWA):
   - Multi-step application: personal details, photo, Aadhaar/PAN upload (to **private** Supabase Storage bucket, signed URLs only), education, experience, specializations, languages, service area (map + radius).
   - Bank details: validate with Razorpay's fund-account validation.
2. Verification state machine:
   - `pending → documents_submitted → interview_scheduled → trial_puja → approved | rejected → suspended → deactivated`
3. Admin panel (`/admin`): sidebar layout, onboarding queue, document viewer, approve/reject with notes, interview scheduling (Google Meet link at launch).
4. Training module: simple video + quiz pages, and policy acknowledgment (stored with timestamp and IP).
5. Availability:
   - online/offline toggle
   - weekly schedule
   - blocked dates
   - service area stored as `geography`, with a GiST index

**Exit:** a pandit can apply end to end and admin can approve them. Approved pandits appear as "available" in the DB.

### Phase 4 — Puja catalog, search, SEO (Weeks 6–8, overlaps Phase 3)

1. Tables:
   - `puja_categories`
   - `deities`
   - `puja_types` (Hindi/English fields, modes, durations, base prices per mode, `samagri_kit_id`, `attributes jsonb`)
   - `puja_type_aliases` (transliterations, e.g. "satyanarayan", "सत्यनारायण", "satya narayan")
2. Search: `tsvector` column (simple config) + `pg_trgm` GIN index on names and aliases. Endpoint `/pujas/search` with typo tolerance and autocomplete.
3. Admin CRUD for the catalog, with image upload to R2.
4. Public pages, all SSG/ISR and cached at Cloudflare:
   - `/pujas`, `/pujas/[slug]`, category and deity pages, festival landing pages
5. SEO:
   - `sitemap.xml`, `robots.txt`
   - JSON-LD (Service, FAQ, BreadcrumbList)
   - Hindi + English `hreflang`
   - OpenGraph images
6. Seed the top 20 puja types (Blueprint Phase 0 list).

**Exit:** the catalog is browsable and searchable in Hindi and English. Lighthouse score ≥ 90 on mobile.

### Phase 5 — Booking engine + payments (Weeks 8–12) — most important phase

1. `bookings` table and an **explicit state machine** in code. Every transition goes through one service method and is written to `booking_events` (audit trail):
   - `created → payment_pending → confirmed → pandit_assigned → pandit_en_route → pandit_arrived → in_progress → completed → reviewed`
   - plus `cancelled`, `refunded`, `failed`
2. Pricing engine. One function, unit-tested, returns an itemised quote that is stored on the booking:
   - base price per mode
   - urgency ("within 2 hours") premium
   - time-of-day premium
   - festival surge multiplier (admin-configured calendar)
   - city band
   - pandit tier premium
3. Slot availability: what is bookable comes from pandit schedules + current assignments + travel buffer.
4. Razorpay:
   - create Order (with idempotency key) → Checkout on web → verify signature → **webhook as source of truth** (`payment.captured`, `payment.failed`, `refund.processed`)
   - webhook HMAC verification
   - dedupe by event ID
   - processed through BullMQ with retries
5. Reconciliation job, hourly: compare Razorpay payments with DB state and alert on mismatches.
6. Cancellation and refund rules from the Blueprint:
   - full refund before dispatch
   - partial refund after dispatch
   - none after start unless there is a quality issue
   - admin approval above ₹5,000
7. GST invoice PDF generation, stored in private storage and emailed.
8. Customer booking pages: booking flow, my bookings, booking detail with live status.

**Exit:** real test-mode payments end to end. A refund round-trip works. Reconciliation shows zero drift.

### Phase 6 — Dispatch, pandit jobs, live tracking, chat, calls (Weeks 12–16)

1. **Matching.** A PostGIS query finds approved, online pandits who:
   - have the puja specialization
   - have the language
   - are within radius and free in the slot
   
   Rank them by distance, rating and fairness (recent job count). Offer to the top N **sequentially, each with a 60 s accept timer** (a BullMQ delayed job), then fall back to admin manual assignment.
2. Pandit portal "Jobs" screen:
   - incoming offers in real time (Socket.IO + web push)
   - accept/reject with a reason
   - today's schedule
3. **Door OTP:** a 4-digit OTP is generated at confirmation. The pandit cannot move to `in_progress` until the customer's OTP is verified. Brute force is rate-limited.
4. **Live tracking:**
   - the pandit's PWA sends GPS through Socket.IO every 5 s while the job screen is open
   - stored in Redis `GEO` with a TTL
   - broadcast to the customer's room
   - ETA = road distance / city speed factor, refreshed from Google/Ola only every 2–3 min to stay within free caps
   - geofence auto-marks "arrived" within 100 m
   
   > **Known limit:** a browser cannot send GPS when the screen is off. This is the main reason the **native Pandit app (Phase 11b)** matters. Until then, pandits keep the job screen open, and the UI asks for a screen wake-lock.
5. **Chat:**
   - Socket.IO room per booking, persisted in Postgres
   - **contact-sharing detector**: regex for Indian mobile numbers (including digits written as words in Hindi/English), emails, UPI IDs, social handles, and phrases like "call me directly" / "whatsapp"
   - flagged messages are **masked** in the UI and create a `trust_flags` row
   - chat closes 2 h after completion and is purged after 24 h (resolves the Blueprint's 2 h vs 24 h inconsistency: closes at 2 h, deleted at 24 h)
6. **In-app voice call** (the number-masking substitute): a LiveKit audio room per booking. Tokens are issued only to the two participants and only during the booking window.
7. Notifications service: one `notify(userId, template, data)` that picks web push, email or SMS by priority and records delivery.

**Exit:** a full offline-puja flow on staging with real phones: book → pay → pandit accepts → tracking → OTP → complete.

### Phase 7 — Temples: chadawa + temple puja booking (Weeks 15–18)

1. Temple onboarding in admin:
   - trust registration document
   - bank account verified against the trust name
   - video verification notes
   - Razorpay **Route linked account** created per temple
2. Chadawa:
   - choose temple → offering type/amount
   - quote shows **offering + convenience fee separately**
   - Razorpay Order with a **transfer to the temple's linked account for 100% of the offering**
   - the fee stays with Trideva
3. Receipt: PDF generated in the temple's name with a Trideva reference, emailed instantly (WhatsApp later). It is accessible from "My Offerings".
4. Temple puja booking:
   - temple puja calendar and slots
   - viewing mode: live / in person / recording
   - live stream: the temple streams to an **unlisted YouTube Live** or LiveKit at launch, embedded only on the booking page
5. Settlement reports per temple in admin. Temple portal is deferred unless needed.

**Exit:** test chadawa splits money correctly (checked in the Razorpay dashboard). Receipts are delivered.

### Phase 8 — Live video puja + recorded library (Weeks 17–21)

1. Live video puja:
   - booking type `live_video`
   - LiveKit room created 15 min before the slot
   - join page with a pre-call network test
   - automatic fallback to audio-only
   - optional recording (consent checkbox stored) to R2 through LiveKit Egress
2. Recorded library pipeline:
   - admin uploads the source video
   - a worker runs **ffmpeg** → HLS at 480p/720p/1080p
   - output goes to **R2**, served through Cloudflare
3. Metadata: mantra timestamps (hi/en), step markers, difficulty, deity, occasion, free vs premium.
4. Player: hls.js, mantra overlay synced to timestamps, step navigation, bookmarks, resume (`library_progress`).
5. Premium gating:
   - Razorpay Subscriptions (₹99/mo, ₹799/yr)
   - premium segments served through **short-lived signed URLs** (Cloudflare Worker token check, free tier)
   - no DRM at launch
6. Upsell hooks after a video ends: "Book a live session" / "Order samagri".

**Exit:** 10+ recorded pujas live, subscriptions working, a live video puja done on staging between two cities.

### Phase 9 — Trust, reviews, rewards, samagri (Weeks 20–23)

1. Reviews: rating + tags + text after completion. A review request at T+2 h. Customer credit for completed reviews.
2. Review-call queue: an admin screen listing bookings for call-back within 24 h, with a script and outcome form. Callers do this manually at launch, and IVR comes later.
3. Trust v1, all rule-based:
   - chat flags
   - review-call flags
   - SQL anomaly jobs (pandit with high rejections but marked online; customer/pandit repeat-then-drop pattern)
   - mystery-shop assignments
   - penalty ladder (warning/₹2,000 → suspension/₹5,000 → deactivation), applied through payout deductions with admin approval
4. Payouts:
   - completed bookings move to `payable` after a **48 h hold** (BullMQ delayed job)
   - weekly batch through Razorpay Payouts
   - pandit earnings page with pending vs paid
5. Rewards: pandit milestone tiers (25/100/250/500), customer loyalty points ledger (append-only, never a mutable balance), referral codes.
6. Samagri:
   - kits per puja type
   - stock per pickup point
   - **Ed25519-signed QR** on each kit (Node `crypto`, key shared with Trideva Store)
   - public `/verify/[code]` page
   - pandit scans the kit at pickup

**Exit:** a full lifecycle including payout to a test bank account, and a flag → penalty flow.

### Phase 10 — Hardening & launch readiness (Weeks 23–26)

1. **Load test (k6)** on staging, with prod-sized data:
   - 3,000 VUs browsing for 15 min
   - 300 concurrent bookings
   - 500 concurrent tracking sockets
   - **Pass criteria:**
     - p95 API < 300 ms
     - error rate < 0.5%
     - DB CPU < 70%
     - no pool exhaustion
2. Security:
   - OWASP ZAP baseline scan
   - dependency audit (`npm audit`, Dependabot)
   - RLS verified (anon key cannot read any table)
   - secrets only in env (never in git)
   - Cloudflare WAF rules + rate limits on `/auth/*` and `/payments/*`
   - CSP headers
3. Backups (Supabase Pro daily backups enabled):
   - **plus** a nightly `pg_dump` to R2 (encrypted) as an independent copy
   - **one restore test is done and recorded**
4. Observability:
   - Grafana dashboards (latency, errors, sockets, queue depth, payment success rate)
   - alerts to Slack/email: error rate > 1%, payment failure > 5%, VM down, queue backlog
5. Runbooks in `docs/runbooks/`: VM rebuild, DB restore, Razorpay outage (pause bookings), festival surge (pre-scale checklist).
6. Accessibility pass (WCAG AA basics) and a full Hindi-language QA pass.
7. Upgrade Supabase prod to **Pro**. Switch Razorpay to live keys. Final legal review.

**Exit:** all pass criteria met. Go/no-go sign-off.

### Phase 10b — Soft launch (Weeks 26–30)

- Delhi-NCR + one more city, top 20 pujas, **50+ verified pandits per city** (over-recruit by 30%), 10 temples.
- Offline puja **scheduled + "within 2 hours" only where pandit density allows**. Show an honest "next available" time otherwise.
- Daily ops review: SLA hit rate, cancellations, flags, NPS. Ship fixes weekly.
- Target: 500 bookings in month 1, ≥ 80% positive reviews.

### Phase 11 — Mobile apps (start design in Week 20, build after web soft launch)

Both apps use **Expo (React Native) + TypeScript**. They reuse the generated API client, zod schemas, i18n strings and design tokens from the web. EAS Build produces iOS and Android binaries from one codebase per app.

**11a — Customer app (≈ 8–10 weeks):**
- auth (phone, Google, Apple)
- catalog, booking + Razorpay native SDK
- live tracking (MapLibre RN)
- chat, in-app call (LiveKit RN), video puja
- library player, chadawa, push (FCM/APNs through Expo)
- deep links from WhatsApp/email

**11b — Pandit app (≈ 6–8 weeks):**
- Hindi-first, large-tap-target UI for low tech literacy
- **background location** while on a job (`expo-location` + task manager, foreground service on Android)
- job offers with a full-screen alert sound
- navigation hand-off to Google Maps
- QR kit scan, OTP display, earnings, offline-tolerant queue for poor networks

Store readiness:
- privacy nutrition labels
- background-location justification video (Google Play requires it)
- Apple sign-in (required when Google login exists)
- in-app account deletion (required by both stores)

Build the **Pandit app first if** tracking reliability becomes the top complaint in soft launch. It probably will.

### Phase 12 — Scale-up path (when metrics say so, not before)

| Trigger | Action |
|---|---|
| VM CPU > 60% sustained or uptime needs > 99.9% | Add a 2nd VM + Cloudflare Load Balancing (~$5/mo) or move to Hetzner/AWS with 2+ instances |
| Supabase DB CPU > 70% | Upgrade compute add-on, add a read replica for analytics |
| > 10K concurrent sockets | Split tracking/chat into its own service |
| Premium library piracy | Add DRM (Cloudflare Stream / Mux) |
| Many complaints from users without data/app | Add Exotel masked PSTN calls |
| 6+ months of data | Python ML service for anti-cheating + recommendations |
| WhatsApp-heavy user base | WhatsApp Business API for receipts and reminders |
| Tier 2/3 expansion | Regional languages (Telugu, Tamil, Bengali, Marathi, Gujarati) |

---

## 5. Core database tables (Supabase / Postgres)

`users`, `user_roles`, `addresses (geography)`, `family_members`,
`pandits`, `pandit_documents`, `pandit_specializations`, `pandit_availability`, `pandit_service_areas (geography)`,
`puja_categories`, `deities`, `puja_types`, `puja_type_aliases`, `festival_calendar`,
`bookings`, `booking_events`, `booking_quotes`, `booking_otps`,
`payments`, `refunds`, `webhook_events`, `invoices`,
`pandit_payouts`, `payout_batches`, `ledger_entries` (double-entry, for all money movement),
`temples`, `temple_linked_accounts`, `chadawa_transactions`, `temple_pujas`, `temple_puja_bookings`,
`recorded_pujas`, `library_progress`, `subscriptions`,
`samagri_kits`, `kit_units (signed QR)`, `pickup_points`, `inventory`,
`chat_messages`, `call_sessions`, `video_sessions`,
`reviews`, `review_calls`, `trust_flags`, `penalties`, `mystery_shops`,
`reward_tiers`, `loyalty_ledger`, `referrals`,
`notifications`, `admin_audit_log`.

Rules:
- UUID primary keys
- `created_at`/`updated_at` on every table
- money stored as **integer paise**
- soft deletes only where legally needed
- every migration reviewed before merge

---

## 6. Decisions (recorded 2026-11-22)

1. **Trideva ID:** Firebase Authentication, in the existing Trideva Firebase project (three web apps and two Android apps already registered).
2. **Mobile tech:** Expo / React Native (two codebases, iOS + Android). Chosen by Claude on the user's delegation.
3. **Launch scope:** as recommended: Offline Puja + Temple Chadawa + Recorded Library, Live Video Puja in beta, Temple Puja Booking in Phase 2.
4. **Team:** two people, the user and Claude. Claude runs parallel agents (ruflo agents or custom subagents) for independent work. Plan durations assume this, so treat the week estimates as optimistic until measured.
5. **Domain:** not bought yet. Brand name is **Tredeva Puja** (spelling as given). Code uses `APP_DOMAIN` env vars, so nothing is hardcoded. Check availability of `tredevapuja.com` / `.in` before buying.

**Existing infrastructure (user, 2026-11-22):** Firebase project on **Blaze** with Store, Astro and Learn web apps plus Learn and Astro Android apps, phone OTP already live. Razorpay and Cashfree both active. ZeptoMail for email. Cloudflare in use. Oracle Always Free (12 GB) planned. **No DLT**, which is fine because login OTP goes through Firebase.

**Still open:** add the Tredeva Puja web app in Firebase; confirm Razorpay Route and Payouts are enabled; Oracle account created and VM provisioned.

---

## 7. Definition of "production-ready" for this project

A feature is done only when it has:
- **Code:** typed, linted, reviewed. No secrets in code.
- **Tests:** unit tests for pricing, the state machine, refunds, payouts and the contact detector. Integration tests for every payment/webhook path. A Playwright E2E for each core journey.
- **Data:** migration plus rollback note, indexes, RLS deny policy.
- **Ops:** logs with request ID, metrics, Sentry, an alert where money or SLA is involved.
- **Security:** input validation, authorization check, rate limit on sensitive endpoints.
- **i18n:** Hindi and English strings.
- **Docs:** API in OpenAPI, and a runbook entry if it can page someone.
