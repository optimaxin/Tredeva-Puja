# Phase 3 — Pandit onboarding & admin foundation: API contract

Single source of truth for backend and frontend. Extends `docs/PHASE2_CONTRACT.md` (same envelope,
auth, ids, timestamps, `Cache-Control: no-store` on every route below, strict zod bodies, non-UUID ids
→ 400 `VALIDATION_ERROR`). All routes are under `/api/v1`.

Scope (from `docs/EXECUTION_PLAN.md` Phase 3): pandit application, KYC documents in a private bucket,
verification state machine, admin queue + document viewer + approve/reject + interview scheduling,
training + policy acknowledgment, availability. **Exit:** a pandit can apply end to end and admin can
approve them; approved pandits appear as available in the DB.

## Decisions made (change here first, then in code)

1. **Applicants are ordinary signed-in users.** Anyone with a verified phone (`PhoneVerifiedGuard`) can
   start an application. The `pandit` role is granted **by the approval transition** (same DB transaction)
   and removed on `suspended`/`deactivated`/`rejected`. Pandit-only endpoints check the DB status, not the claim.
2. **Documents go through the API, not straight to the bucket.** `PUT` with a raw body; the API checks
   size (≤ 5 MB), magic bytes (JPEG/PNG/WebP/PDF) and writes to the **private** Supabase Storage bucket with
   the service role. Nothing is ever public; admins view through a short-lived (5 min) signed URL minted per request.
3. **Aadhaar number is never stored**: `sha256(pepper + number)` only (`aadhaarHash`), used for duplicate
   detection. **PAN** is stored AES-GCM encrypted + HMAC blind index (same helpers as phone/email).
   Bank account number is stored encrypted; only `last4` is ever returned.
4. **Bank validation is behind a `FundAccountValidator` interface.** Launch implementation records the
   account as `unverified` and an admin may mark it `verified` by hand (audited). Razorpay fund-account
   validation is a later drop-in once Razorpay Payouts is confirmed on the account (Phase 0 item 4).
5. **Training:** modules (video + quiz) and policy versions are DB-driven. Approval requires: every required
   module passed AND the current version of every required policy acknowledged (checked at
   `trial_puja → approved`, 409 `APPROVAL_PREREQUISITES_UNMET` listing what is missing).
6. **Online ≠ approved.** Approval sets `is_online = false`. The pandit flips online themselves; the view
   `available_pandits` = approved ∧ online ∧ not blocked today. (Matching in Phase 6 reads this.)
7. **Service area** = centre point `geography(Point)` (GiST-indexed) + `service_radius_km` (1..100).
   Matching uses `ST_DWithin(service_location, customer, radius_km * 1000)`.
8. **Specializations** are a fixed slug list until the Phase 4 catalog exists
   (`backend/src/modules/pandits/constants.ts`, mirrored in `frontend/src/lib/pandit-constants.ts`);
   Phase 4 migrates them to `puja_types` ids. Languages: ISO-639-1 codes from the same constants.

## Verification state machine

```
pending ──submit──▶ documents_submitted ──schedule──▶ interview_scheduled ──pass──▶ trial_puja ──approve──▶ approved
   ▲                     │  │                              │                          │                      │  │
   └──request_changes────┘  └────────reject────────────────┴──────────reject──────────┘                      │  │
   ▲                                      ▼                                                    suspend ◀──────┘  │
   └──────reopen────────────────────── rejected                                   approved ◀──reinstate─ suspended
                                                                                    deactivate (from approved|suspended) ▶ deactivated (terminal)
```

| Action | From → To | Actor | Required input / checks |
|---|---|---|---|
| `submit` | `pending → documents_submitted` | the pandit | Application complete (see "Completeness"), else 409 `APPLICATION_INCOMPLETE` with `details.missing[]` |
| `request_changes` | `documents_submitted → pending` | admin | `note` (1..1000) shown to the pandit |
| `schedule_interview` | `documents_submitted → interview_scheduled` (also re-schedules while already `interview_scheduled`, no state change) | admin | `scheduledAt` (future), `meetUrl` (https), optional `note` |
| `pass_interview` | `interview_scheduled → trial_puja` | admin | optional `note` |
| `approve` | `trial_puja → approved` | admin | prerequisites (decision 5) + bank not `failed`; grants `pandit` role; `is_online=false` |
| `reject` | `documents_submitted\|interview_scheduled\|trial_puja → rejected` | admin | `note` required (1..1000) |
| `reopen` | `rejected → pending` | admin | `note` required |
| `suspend` | `approved → suspended` | admin | `note` required; `is_online=false`; removes `pandit` role |
| `reinstate` | `suspended → approved` | admin | optional `note`; re-grants role |
| `deactivate` | `approved\|suspended → deactivated` | admin | `note` required; terminal |

Illegal transition → 409 `INVALID_TRANSITION` (`details.from`, `details.action`). Every transition runs through
**one** function, writes a `pandit_status_events` row, and (for admin actions) an `admin_audit_log` row, all in
the same DB transaction as the status change. A concurrent change is detected by `update … where status = :from`
(0 rows → 409 `STATE_CHANGED`).

**Completeness** (checked at `submit`): full name, date of birth, photo document, `aadhaar` + `pan` documents with
the Aadhaar hash and PAN set, ≥1 education entry, `experienceYears` set, ≥1 specialization, ≥1 language,
service location + radius, bank account present.

## Types
```ts
type PanditStatus = 'pending' | 'documents_submitted' | 'interview_scheduled' | 'trial_puja'
                  | 'approved' | 'rejected' | 'suspended' | 'deactivated';
type DocumentKind = 'photo' | 'aadhaar' | 'pan' | 'education' | 'experience' | 'other';
type DocumentReview = 'uploaded' | 'accepted' | 'rejected';
type BankStatus = 'unverified' | 'verified' | 'failed';

interface EducationEntry { degree: string /*1..120*/; institution: string /*1..160*/; year: number /*1950..current*/ ; }

interface PanditApplication {            // GET/PATCH /pandit/application — the pandit's own view
  id: string;
  status: PanditStatus;
  fullName: string | null;               // 1..100
  dateOfBirth: string | null;            // YYYY-MM-DD, age 18..90
  gender: 'male' | 'female' | 'other' | null;
  bio: string | null;                    // 0..1000
  education: EducationEntry[];           // max 10
  experienceYears: number | null;        // 0..80
  specializations: string[];             // slugs from constants, max 30
  languages: string[];                   // codes from constants, max 10
  serviceLocation: { latitude: number; longitude: number } | null;
  serviceRadiusKm: number | null;        // 1..100 (both or neither with serviceLocation)
  serviceAddressText: string | null;     // 0..300, display only
  panLast4: string | null;               // never the full PAN
  aadhaarProvided: boolean;              // true once a hash is stored; the number is never returned
  isOnline: boolean;
  reviewNote: string | null;             // latest admin note on request_changes/reject (shown to the pandit)
  interview: { scheduledAt: string; meetUrl: string } | null;
  documents: DocumentSummary[];
  bank: BankSummary | null;
  checklist: { complete: boolean; missing: string[] };   // same rules as `submit`
  submittedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
}
interface DocumentSummary { id: string; kind: DocumentKind; mimeType: string; sizeBytes: number;
  review: DocumentReview; reviewNote: string | null; uploadedAt: string; }
interface BankSummary { accountHolder: string; bankName: string | null; ifsc: string; last4: string;
  status: BankStatus; statusNote: string | null; updatedAt: string; }
```

## Pandit endpoints (signed in + phone verified; the caller's own application only)

| Method + path | Body → Response |
|---|---|
| `GET /pandit/application` | → `PanditApplication`. 404 `APPLICATION_NOT_FOUND` if none yet (frontend shows "Start application"). |
| `POST /pandit/application` | none → `PanditApplication` (201). Creates a `pending` application. Idempotent: 200 with the existing one. 409 `ALREADY_PANDIT_OR_CLOSED` if status is `deactivated`. |
| `PATCH /pandit/application` | partial of the editable fields above + `panNumber?` (`/^[A-Z]{5}[0-9]{4}[A-Z]$/`) + `aadhaarNumber?` (12 digits; hashed, never echoed) → `PanditApplication`. Only while status = `pending` (admin `request_changes`/`reopen` returns it there). Edits in any other state → 409 `APPLICATION_LOCKED`; after approval only `bio`, `languages`, `serviceLocation`, `serviceRadiusKm`, `serviceAddressText` stay editable. |
| `PUT /pandit/application/documents/:kind` | **raw body** (`Content-Type` image/jpeg, image/png, image/webp or application/pdf, ≤ 5 MB) → `DocumentSummary` (201). One current document per kind (`photo`, `aadhaar`, `pan`); `education`/`experience`/`other` allow up to 5 each (query `?replace=<docId>` replaces one). 400 `UNSUPPORTED_FILE_TYPE` (magic bytes), 413 `FILE_TOO_LARGE`, 503 `STORAGE_NOT_CONFIGURED`. Locked states as above. |
| `DELETE /pandit/application/documents/:id` | → 204. Locked states as above. |
| `PUT /pandit/application/bank` | `{ accountHolder (1..100), accountNumber (9..18 digits), ifsc (/^[A-Z]{4}0[A-Z0-9]{6}$/), bankName? }` → `BankSummary`. Sets status `unverified`. |
| `POST /pandit/application/submit` | none → `PanditApplication` (status `documents_submitted`). 409 `APPLICATION_INCOMPLETE`. |
| `GET /pandit/availability` | → `{ isOnline, weekly: WeeklyWindow[], blockedDates: BlockedDate[] }` (needs an application row) |
| `PUT /pandit/availability/weekly` | `{ windows: { weekday: 0..6 /*0=Sun*/, start: "HH:MM", end: "HH:MM" }[] }` (max 3 per day, end > start, no overlaps, 30-min granularity) → `{ weekly }`. Replaces the whole schedule. |
| `PUT /pandit/availability/blocked-dates` | `{ dates: { date: "YYYY-MM-DD", reason?: string(0..120) }[] }` (max 120, today or later) → `{ blockedDates }`. Replaces the whole list. |
| `PUT /pandit/availability/online` | `{ online: boolean }` → `{ isOnline }`. Only when status = `approved`, else 409 `NOT_APPROVED`. Going online also needs ≥1 weekly window, else 409 `NO_SCHEDULE`. |
| `GET /pandit/training` | → `{ modules: TrainingModuleView[], policies: PolicyView[], prerequisitesMet: boolean }` |
| `GET /pandit/training/modules/:id/quiz` | → `{ questions: { id, text, options: string[] }[] }` — correct answers are never sent. |
| `POST /pandit/training/modules/:id/video-complete` | none → `TrainingModuleView` |
| `POST /pandit/training/modules/:id/quiz` | `{ answers: { questionId: string, optionIndex: number }[] }` → `{ scorePercent, passed, attempts, correctByQuestion?: never }`. Max 10 attempts per module → 429 `QUIZ_ATTEMPTS_EXHAUSTED`. |
| `POST /pandit/policies/:id/acknowledge` | none → `PolicyView`. Stores `acked_at`, caller IP, user agent. Idempotent per (pandit, policy version). |

```ts
interface TrainingModuleView { id: string; slug: string; title: string; description: string | null;
  videoUrl: string; required: boolean; position: number; videoCompleted: boolean;
  quiz: { questionCount: number; passPercent: number; attempts: number; passed: boolean; bestScorePercent: number | null } | null; }
interface PolicyView { id: string; kind: 'pandit_agreement' | 'code_of_conduct' | 'privacy'; version: number;
  title: string; bodyMarkdown: string; required: boolean; acknowledgedAt: string | null; }
```
Titles/bodies are returned in the caller's `Accept-Language`/`users.locale` (`en` or `hi`, falling back to `en`).
`WeeklyWindow = { weekday, start, end }`, `BlockedDate = { date, reason: string | null }`.

## Admin endpoints (`admin` / `super_admin`; every non-GET writes the audit row in the same transaction)

| Method + path | Body → Response |
|---|---|
| `GET /admin/pandits?status=&q=&cursor=&limit=` | → `{ items: AdminPanditRow[], nextCursor }` — oldest `submittedAt` first for the queue (`status=documents_submitted`), else newest first. `q` matches name (case-insensitive prefix). Max `limit` 50. |
| `GET /admin/pandits/counts` | → `{ counts: Record<PanditStatus, number> }` (queue badges) |
| `GET /admin/pandits/:id` | → `AdminPanditDetail` = `PanditApplication` + `{ user: { id, displayName, email (masked), phone (masked) }, panLast4, aadhaarDuplicateOf: string \| null, events: StatusEvent[], interviews: Interview[], training: {...}, policies: {...}, bank: BankSummary & { accountNumberLast4 } }` |
| `GET /admin/pandits/:id/documents/:docId/url` | → `{ url, expiresAt }` (signed, 5 min; audited as a read of KYC data: one `admin_audit_log` row per mint) |
| `PATCH /admin/pandits/:id/documents/:docId` | `{ review: 'accepted' \| 'rejected', note?: string(≤300) }` → `DocumentSummary` |
| `PUT /admin/pandits/:id/bank/status` | `{ status: 'verified' \| 'failed', note?: string(≤300) }` → `BankSummary` |
| `POST /admin/pandits/:id/transitions` | `{ action: 'request_changes'\|'schedule_interview'\|'pass_interview'\|'approve'\|'reject'\|'reopen'\|'suspend'\|'reinstate'\|'deactivate', note?: string, scheduledAt?: ISO, meetUrl?: https-url }` → `AdminPanditDetail` |

`AdminPanditRow = { id, userId, fullName, status, city/state of service address text, specializations, languages, submittedAt, createdAt, documentsAccepted: number, documentsTotal: number }`.
`StatusEvent = { id, fromStatus, toStatus, action, note, actorUserId | null (null = the pandit), createdAt }`.
`Interview = { id, scheduledAt, meetUrl, outcome: 'scheduled'|'passed'|'failed'|'no_show', note, createdAt }`.

Error codes added: `APPLICATION_NOT_FOUND` 404, `APPLICATION_INCOMPLETE` 409, `APPLICATION_LOCKED` 409,
`INVALID_TRANSITION` 409, `STATE_CHANGED` 409, `APPROVAL_PREREQUISITES_UNMET` 409, `NOT_APPROVED` 409,
`NO_SCHEDULE` 409, `ALREADY_PANDIT_OR_CLOSED` 409, `DOCUMENT_NOT_FOUND` 404, `DOCUMENT_LIMIT` 409,
`UNSUPPORTED_FILE_TYPE` 400, `FILE_TOO_LARGE` 413, `STORAGE_NOT_CONFIGURED` 503, `QUIZ_ATTEMPTS_EXHAUSTED` 429,
`MODULE_NOT_FOUND`/`POLICY_NOT_FOUND` 404, `DUPLICATE_IDENTITY` 409 (Aadhaar hash or PAN already on another
application; the response never says whose).

## Implementation notes (backend is authoritative, added 2026-11-23)
- `checklist.missing` and `APPLICATION_INCOMPLETE.details.missing` use exactly these keys:
  `fullName, dateOfBirth, photo, aadhaar, pan, education, experience, specializations, languages, serviceArea, bank`.
  `aadhaar`/`pan` stay missing until both the document and the number are on file.
- Admin detail `bank` returns `last4` (not `accountNumberLast4`). `aadhaarDuplicateOf` is always `null`:
  duplicates are rejected at save with 409 `DUPLICATE_IDENTITY`.
- Audit rows record `hasNote` instead of the note text (the full note is in `pandit_status_events`).
- A missing required note returns 400 `VALIDATION_ERROR` before any state check.
- Extra error code `STORAGE_UNAVAILABLE` (502) when Supabase Storage is down.
- Quiz response `passed` is for that attempt; the module's overall state is in `GET /pandit/training`.
- Not built yet: admin CRUD for training modules/policies (rows are inserted by SQL), Razorpay fund-account
  validation, status-change notifications.

## Data (migration `0005_pandits.sql`; `backend/src/db/schema/pandits.ts` mirrors it)

`pandit_profiles`, `pandit_status_events`, `pandit_documents`, `pandit_bank_accounts`, `pandit_interviews`,
`pandit_weekly_availability`, `pandit_blocked_dates`, `training_modules`, `pandit_training_progress`,
`policies`, `pandit_policy_acks`, view `available_pandits`, private Storage bucket `kyc-documents`.
UUID pks, `created_at`/`updated_at` (shared `set_updated_at` trigger), **RLS enabled with no policies**.
Unique: one profile per `user_id`; `aadhaar_hash` unique where not null; `pan_hash` unique where not null.
GiST index on `service_location`. Env: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (server only),
`KYC_BUCKET` (default `kyc-documents`). Missing in dev → document endpoints 503 `STORAGE_NOT_CONFIGURED`;
required in staging/prod.

## Frontend routes
`/[locale]/pandit` (dashboard: status stepper, review note, next action), `/pandit/apply` (multi-step wizard,
each step saves on "Next"; resumable), `/pandit/training`, `/pandit/availability`; PWA: `manifest.webmanifest`
scoped to `/pandit`, a minimal service worker (app-shell cache only, **never** caches API responses or KYC).
`/[locale]/admin` sidebar layout (Dashboard, Pandit onboarding, Users), `/admin/pandits` (queue with status tabs
and counts), `/admin/pandits/[id]` (document viewer, checklist, timeline, action panel with note + interview
scheduler). Gated by role in the layout; real enforcement is the API. All copy in `en.json` and `hi.json`.

---

# Phase 3 addendum — Staff panel with feature-based access, and completion items

## Decisions
1. New role `staff` (added to `ROLES`, to the `user_roles` check constraint, to the claims mirror and to the frontend `Role` type).
   A staff member can use only the features an admin ticked for them. `admin` and `super_admin` implicitly hold every permission.
2. Permissions are explicit strings stored in `staff_permissions (user_id, permission, granted_by, created_at)`, PK `(user_id, permission)`,
   check constraint on the list, RLS on / no policies, `on delete cascade` from `users`. Source of truth is the DB, read on every request
   (never trusted from claims), exactly like roles.
3. Staff are created from existing users only (they must have signed in once): an admin looks the user up by email (blind index) and adds them.
   Removing staff removes the role and every permission in one transaction. Staff can never grant roles or permissions to anyone.
4. Every staff/permission change is written to `admin_audit_log` in the same transaction as the change. Every admin-area mutation done by
   staff is audited too (the interceptor keys on the `/admin` route prefix, not on the actor's role).

## Permission catalogue (`backend/src/modules/staff/permissions.ts`, mirrored in `frontend/src/lib/permissions.ts`)
| Permission | Allows |
|---|---|
| `pandits.view` | Pandit queue, counts, detail (masked PII), status timeline |
| `pandits.documents` | Mint signed URLs for KYC documents, accept/reject documents |
| `pandits.review` | `request_changes`, `schedule_interview`, `pass_interview`, `reject`, `reopen`, bank status verified/failed |
| `pandits.approve` | `approve`, `reinstate` |
| `pandits.manage` | `suspend`, `deactivate` |
| `training.manage` | Training modules and quizzes CRUD |
| `policies.manage` | Policy versions create/list |
| `users.view` | `GET /admin/users` (masked list, read only) |

Not delegable (admin / super_admin only): granting roles, `/admin/staff/*`, audit log viewing. `pandits.*` write permissions do NOT imply
`pandits.view`; the UI forces `pandits.view` on whenever any other `pandits.*` permission is ticked, and the API rejects a set that has one
without `pandits.view` (400 `VALIDATION_ERROR`, message explains).

## Types and endpoints
```ts
type Permission = 'pandits.view' | 'pandits.documents' | 'pandits.review' | 'pandits.approve'
                | 'pandits.manage' | 'training.manage' | 'policies.manage' | 'users.view';
// Me (Phase 2) gains:  permissions: Permission[]   // [] for customers; ALL for admin/super_admin; ticked ones for staff
interface StaffMember { userId: string; displayName: string | null; email: string | null /*masked*/; permissions: Permission[]; createdAt: string; updatedAt: string; }
```
| Method + path | Auth | Body → Response |
|---|---|---|
| `GET /admin/staff?cursor=&limit=` | admin/super_admin | → `{ items: StaffMember[], nextCursor }` |
| `POST /admin/staff` | admin/super_admin | `{ email: string, permissions: Permission[] }` → `StaffMember` (201). 404 `USER_NOT_FOUND` (no account with that email: "ask them to sign in once"), 409 `ALREADY_STAFF`, 409 `ALREADY_ADMIN` (admins/super_admins cannot be made staff) |
| `PUT /admin/staff/:userId/permissions` | admin/super_admin | `{ permissions: Permission[] }` (replaces the set; may be empty) → `StaffMember`. 404 `STAFF_NOT_FOUND` |
| `DELETE /admin/staff/:userId` | admin/super_admin | → 204. Removes the `staff` role and all permissions |
| `GET /admin/permissions` | any signed-in staff/admin | → `{ permissions: Permission[] }` for the caller (same as `Me.permissions`) |

Existing admin endpoints switch from `@Roles('admin','super_admin')` to permission checks (admin/super_admin always pass):
`GET /admin/pandits`, `/counts`, `/:id` → `pandits.view`; document URL + document review → `pandits.documents` (+ view);
transitions → by action per the table above (`approve`/`reinstate` → `pandits.approve`; `suspend`/`deactivate` → `pandits.manage`; the rest →
`pandits.review`); bank status → `pandits.review`; `GET /admin/users` → `users.view`. Missing permission → 403 `FORBIDDEN` with
`details.required: Permission[]`. Role grant/revoke endpoints stay admin-only.
Implementation: `@RequirePermissions(...perms)` decorator + `PermissionsGuard` (all-of; admin/super_admin bypass), loading permissions from the DB
alongside roles in the auth guard (`req.user.permissions`). The transition endpoint checks the permission for the *requested action* inside the service.

## Completion items (also in scope)
- **Admin CRUD for training and policies** (so real content needs no SQL):
  | Method + path | Permission | Body → Response |
  |---|---|---|
  | `GET /admin/training/modules` | `training.manage` | → `{ items: AdminTrainingModule[] }` (includes the quiz WITH correct answers) |
  | `POST /admin/training/modules` | `training.manage` | `{ slug (/^[a-z0-9-]{3,60}$/), titleEn, titleHi?, descriptionEn?, descriptionHi?, videoUrl (https), required, position, passPercent (1..100), quiz: {id, text:{en,hi?}, options:{en,hi?}[] (2..6), correctIndex}[] \| null (max 30 questions) }` → module (201). 409 `SLUG_TAKEN` |
  | `PATCH /admin/training/modules/:id` | `training.manage` | partial of the above → module |
  | `DELETE /admin/training/modules/:id` | `training.manage` | soft delete (`active=false`) → 204. Progress rows are kept. |
  | `GET /admin/policies` | `policies.manage` | → `{ items: AdminPolicy[] }` (all versions) |
  | `POST /admin/policies` | `policies.manage` | `{ kind, titleEn, titleHi?, bodyEn, bodyHi?, required }` → policy (201). Version = max(version for kind)+1; policies are immutable once created (a change is a new version). Pandits must acknowledge the latest version of each required kind. |
- **Users page**: `/admin/users` (read-only masked list with role filter, uses existing `GET /admin/users`, needs `users.view`).
- **Deploy config**: `infra/docker-compose.yml` passes `PII_ENCRYPTION_KEY`, `PII_HASH_PEPPER`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `KYC_BUCKET`; `express` added to backend `package.json`.
- **Frontend polish**: radius circle on the service-area map, 192/512 PNG PWA icons (generated from the existing SVG), sidebar built from `Me.permissions`.
- Still out of scope (later phases): Razorpay fund-account validation (needs Payouts confirmation), email/push notifications on status changes.

## Frontend (staff panel)
`/[locale]/admin` shell is open to `admin`, `super_admin`, and `staff` with at least one permission. The sidebar shows only the sections the caller may use
(Dashboard always; Pandit onboarding needs `pandits.view`; Training content `training.manage`; Policies `policies.manage`; Users `users.view`; Staff
and access only for admin/super_admin). Within pages, action buttons the caller may not use are hidden (the API still enforces). `/admin/staff`:
list staff with their feature chips; "Add staff" dialog (email + feature checklist grouped as in the catalogue, with plain-language descriptions);
edit permissions; remove staff with confirmation. A staff member who opens a section they lack sees a clear "no access" state, not an error.

---

# Phase 3 addendum 2 — Public pandit hiring form (the first step) and admin-issued accounts

**Supersedes** the self-service, logged-in application flow. New order of events:

1. **Anyone** (no login) fills the public hiring form at `/become-a-pandit`, uploads documents and a weekly schedule, and submits.
2. Admin/staff review it, schedule the interview, and mark it **passed** (or reject / request changes).
3. For a passed application an admin with the right permission **creates the pandit's account**: a login email + a temporary password
   (Firebase user), the `users` row, the `pandit` role, and a `pandit_profiles` row pre-filled from the application (documents and
   schedule carried over). The credentials are shown to the admin **once** and handed to the pandit.
4. The pandit logs in, **must change the password**, then finishes onboarding in the portal (bank details, training, policies,
   confirm schedule). Admin then runs the existing `approve` transition (prerequisites unchanged).

The created profile starts at status **`trial_puja`** (screening is done on the application; the existing state machine continues from there).
`POST /pandit/application` (self-service profile creation) is retired: it returns 403 `HIRING_REQUIRED`. The other `/pandit/application*`
endpoints keep working for profiles that exist. `/pandit/apply` in the web app redirects to `/become-a-pandit` for people without a profile.

## Decisions
1. **Separate entity.** `hiring_applications` is a lead with no `user_id` until conversion. Public routes are `@Public()`, rate limited per IP,
   honeypot field, optional Cloudflare Turnstile (verified server-side only when `TURNSTILE_SECRET_KEY` is set; frontend uses
   `NEXT_PUBLIC_TURNSTILE_SITE_KEY`).
2. **Draft + tracking token.** `POST /hiring/applications` creates a `draft` and returns `{ id, referenceCode, accessToken }` once. `accessToken`
   (32 random bytes, base64url) is stored only as `sha256`; the applicant keeps it in `localStorage` and sends `Authorization: Bearer <accessToken>`
   (or `X-Hiring-Token`) for every later call. It lets them resume, upload, submit, and later check status / answer "changes requested". Lost token =
   they re-apply (duplicate PAN/Aadhaar detection reports `DUPLICATE_APPLICATION` for the open application, never whose).
3. **Same safety rules as before:** Aadhaar number never stored (`aadhaarHash`), PAN + phone + email encrypted with blind indexes, documents only via the API into the
   private `kyc-documents` bucket (path `applications/<applicationId>/<kind>-<uuid>`), 5 MB, magic-byte check, admin views by 5-minute signed URL (audited).
4. **Statuses:** `draft → submitted → (changes_requested ↔ submitted) → interview_scheduled → passed → account_created`, plus `rejected` (from
   `submitted|interview_scheduled|passed`; `reopen` returns it to `submitted`). `account_created` is terminal.
5. **Account creation** needs a Firebase user. Order of implementations: Firebase Admin SDK (`createUser`, when a service account is configured), else in dev only
   the Identity Toolkit REST `accounts:signUp` with the web API key (`NEXT_PUBLIC_FIREBASE_API_KEY` equivalent `FIREBASE_WEB_API_KEY` in the backend env); staging/prod require the
   service account. The Firebase phone identity is NOT set (the phone was not OTP-verified), so `users.phone_verified_at` stays null.
   DB work + Firebase user are made so a failure cannot leave a half-created pandit: create the DB rows in one transaction first with a
   `pending_firebase_uid`-free design is not possible, so: (a) create the Firebase user, (b) run the transaction, (c) if the transaction fails, delete the
   Firebase user (compensation) and return 500; (d) a retry after a crash finds the existing Firebase user by email and reuses it only if no `users` row has its uid.
6. **Temporary password:** admin may type one or let the server generate 14 chars (letters+digits, no ambiguous chars). It is returned once in the response (`Cache-Control: no-store`),
   never stored or logged, and redacted from the audit row. `users.must_change_password = true` until the pandit changes it.
   Until then every `/pandit/*` endpoint returns 403 `PASSWORD_CHANGE_REQUIRED`; `/auth/session`, `/me`, `POST /me/password-changed` stay open.
   `POST /me/password-changed` clears the flag after verifying the Firebase password really changed (admin SDK: `tokensValidAfterTime` newer than the value recorded at creation;
   dev REST fallback: trusts the call). `Me` gains `mustChangePassword: boolean`.
7. **Credential delivery** is manual at launch (copy buttons + a share text with login URL, email, temporary password). Email via ZeptoMail comes with the notifications work.

## Types
```ts
type HiringStatus = 'draft' | 'submitted' | 'changes_requested' | 'interview_scheduled' | 'passed'
                  | 'rejected' | 'account_created';
type HiringDocKind = 'photo' | 'aadhaar' | 'pan' | 'education' | 'experience' | 'other';   // same limits as pandit documents

interface HiringApplication {            // what the applicant sees (needs access token)
  id: string; referenceCode: string;     // e.g. "TP-7KQ2M9" (unambiguous charset)
  status: HiringStatus;
  fullName: string | null;               // 1..100
  phone: string | null;                  // E.164, required to submit
  email: string | null;                  // REQUIRED to submit (cannot be cleared once set); becomes the login-email suggestion
  city: string | null; state: string | null;   // state from the 36-state list
  dateOfBirth: string | null; gender: 'male'|'female'|'other' | null; bio: string | null;
  education: EducationEntry[]; experienceYears: number | null;
  specializations: string[]; languages: string[];
  serviceLocation: { latitude: number; longitude: number } | null; serviceRadiusKm: number | null; serviceAddressText: string | null;
  weeklyAvailability: { weekday: number; start: string; end: string }[];     // same rules as pandit weekly windows
  panLast4: string | null; aadhaarProvided: boolean;
  consentAcceptedAt: string | null;      // DPDP consent, required to submit
  documents: DocumentSummary[];
  reviewNote: string | null;             // latest admin note (changes_requested / rejected)
  interview: { scheduledAt: string; meetUrl: string } | null;
  checklist: { complete: boolean; missing: string[] };   // keys (see addendum 3): fullName, phone, email, dateOfBirth, gender, photo, aadhaar, pan, education, experience, specializations, languages, travel, schedule, consent
  submittedAt: string | null; createdAt: string;
}
```

## Public endpoints (`@Public()`, no-store, per-IP limits)
| Method + path | Limit | Body → Response |
|---|---|---|
| `POST /hiring/applications` | 5/hour | `{ turnstileToken?, website?: "" /*honeypot, must be empty*/ }` → `{ id, referenceCode, accessToken }` (201). 400 `CAPTCHA_FAILED`. |
| `GET /hiring/applications/me` | 120/hour | token → `HiringApplication` |
| `PATCH /hiring/applications/me` | 120/hour | partial editable fields + `panNumber?`, `aadhaarNumber?`, `consent?: true` → `HiringApplication`. Only in `draft` or `changes_requested`, else 409 `APPLICATION_LOCKED`. 409 `DUPLICATE_APPLICATION` for an existing PAN/Aadhaar hash on an open application. |
| `PUT /hiring/applications/me/documents/:kind` | 40/hour | raw body, same rules/limits/errors as pandit documents → `DocumentSummary` |
| `DELETE /hiring/applications/me/documents/:id` | 40/hour | → 204 (locked states as above) |
| `POST /hiring/applications/me/submit` | 10/hour | → `HiringApplication` (`submitted`). 409 `APPLICATION_INCOMPLETE` with `details.missing`. |
| `GET /hiring/status?reference=&token=` | 60/hour | → `{ status, reviewNote, interview }` only (tiny public view; same data as `/me`) — 404 `APPLICATION_NOT_FOUND` for any mismatch |

## Admin endpoints (new permissions below; admin/super_admin always)
| Method + path | Permission | Body → Response |
|---|---|---|
| `GET /admin/hiring?status=&q=&cursor=&limit=` | `hiring.view` | → `{ items: HiringRow[], nextCursor }` (queue: oldest `submittedAt` first for `submitted`). `q` = name prefix or reference code |
| `GET /admin/hiring/counts` | `hiring.view` | → `{ counts: Record<HiringStatus, number> }` (drafts excluded from the badge total) |
| `GET /admin/hiring/:id` | `hiring.view` | → `HiringApplication` + `{ phone (masked), email (masked), events, interviews, aadhaarDuplicate: false }` |
| `GET /admin/hiring/:id/documents/:docId/url` | `hiring.documents` | → `{ url, expiresAt }` (5 min, audited) |
| `PATCH /admin/hiring/:id/documents/:docId` | `hiring.documents` | `{ review: 'accepted'\|'rejected', note? }` |
| `POST /admin/hiring/:id/transitions` | `hiring.review` | `{ action: 'request_changes'\|'schedule_interview'\|'pass'\|'reject'\|'reopen', note?, scheduledAt?, meetUrl? }` (`request_changes`, `reject`, `reopen` need a note) |
| `POST /admin/hiring/:id/create-account` | `hiring.accounts` | `{ loginEmail: email, temporaryPassword?: string(10..64) }` → `{ userId, panditId, loginEmail, temporaryPassword, loginUrl }` (201, shown once). 409 `INVALID_TRANSITION` unless `passed`; 409 `EMAIL_IN_USE` (login email already has a Firebase/Trideva account: the response does NOT say whose); 409 `DOCUMENTS_NOT_ACCEPTED` (photo, aadhaar, pan must be `accepted`); 503 `AUTH_NOT_CONFIGURED` |
| `POST /admin/hiring/:id/reset-password` | `hiring.accounts` | after conversion: `{ temporaryPassword? }` → `{ temporaryPassword }` once; sets `must_change_password` again |

New permissions (catalogue additions): `hiring.view`, `hiring.documents`, `hiring.review`, `hiring.accounts`. Rule: any other `hiring.*` requires `hiring.view`.
`POST /admin/hiring/:id/create-account` and `reset-password` hand out credentials, so they are audited with the password redacted and never delegated by default.

Error codes added: `HIRING_REQUIRED` 403, `CAPTCHA_FAILED` 400, `DUPLICATE_APPLICATION` 409, `EMAIL_IN_USE` 409, `DOCUMENTS_NOT_ACCEPTED` 409,
`PASSWORD_CHANGE_REQUIRED` 403.

## Data (migration `0007_hiring.sql` + `backend/src/db/schema/hiring.ts`)
`hiring_applications` (all fields above; `phone_enc/phone_hash`, `email_enc/email_hash`, `pan_enc/pan_hash/pan_last4`, `aadhaar_hash`, `access_token_hash` unique,
`reference_code` unique, `service_location geography(Point)` + GiST, `weekly_availability jsonb`, `status`, `user_id` nullable FK set on conversion, `consent_accepted_at`, `consent_ip`, `submitted_at`),
`hiring_documents` (like `pandit_documents`, FK to application), `hiring_status_events`, `hiring_interviews`; `users.must_change_password boolean not null default false`;
unique partial indexes on `aadhaar_hash` / `pan_hash` where status not in (`draft`, `rejected`). RLS on, no policies. On conversion the application's
documents are copied into `pandit_documents` (same storage path, review `accepted`), weekly windows into `pandit_weekly_availability`.
Drafts untouched for 14 days are purge candidates (a purge job is NOT built yet; documented as an open item).

## Frontend
Public (no login, locale-aware, SEO-light, mobile first):
`/[locale]/become-a-pandit` (why join, steps, requirements, "Start application" and "Resume / check status"),
`/become-a-pandit/apply` (steps: contact + consent-free basics → personal → documents (photo, Aadhaar + number, PAN + number, certificates) → professional (education, experience, specializations, languages)
→ service area (map + radius circle) → weekly schedule → consent + review & submit; autosave per step; resumes from the token in `localStorage`; Turnstile widget when the site key is set; honeypot),
success screen with the reference code and a link/QR-free "save this" notice, `/become-a-pandit/status` (reference + token, or auto from `localStorage`; shows the review note, interview link, and an "Edit your application" button in `changes_requested`).
Admin: `/admin/hiring` queue (status tabs + counts) and `/admin/hiring/[id]` (documents with signed-URL viewer, checklist, timeline, action panel incl. interview scheduler, and for `passed`: **Create pandit account** dialog (login email prefilled from the application, optional temporary password, result card with copy buttons + share text, shown once)).
Pandit portal after first login: forced `/pandit/change-password` while `Me.mustChangePassword`; dashboard shows the onboarding checklist (change password, bank, training, policies, schedule confirmed, awaiting admin approval).
The sidebar section "Pandit onboarding" becomes **Hiring** (applications) and **Pandits** (accounts in training/active), gated by the new permissions.
All copy in `en.json` + `hi.json`.

## Addendum 2 clarification: the verification state machine does not change
`backend/src/modules/pandits/verification-state-machine.ts` (actions, transitions, side effects, `approve` prerequisites, suspend/reinstate/deactivate) stays exactly as it is.
The public hiring application only covers the intake and early screening; it has its own small status set (`draft … passed`) that mirrors the
first stages (`pending` → `documents_submitted` → `interview_scheduled`). When an admin creates the account for a `passed` application,
the `pandit_profiles` row is inserted directly at `trial_puja` with a `pandit_status_events` row (`action: 'account_created'`, `from_status: null`), and from there
`approve` / `reject` / `suspend` / `reinstate` / `deactivate` work through the same single transition function as today. No new transition is added to the machine.

## Addendum implementation notes (backend is authoritative, added 2026-11-23)
- Migration `0006_staff.sql` (adds `staff` to the `user_roles` check in one `ALTER TABLE`, creates `staff_permissions`) is validated in a
  throwaway schema (`test/staff-db.e2e-spec.ts`) but NOT applied to the live `public` schema.
- `Me.permissions` is returned by `GET /me`, `PATCH /me` and `POST /auth/session` (all 8 for admin/super_admin, the ticked set for staff, `[]` otherwise).
- 403 for a missing feature is `{ code: 'FORBIDDEN', details: { required: Permission[] } }`. On a route the list is everything the route needs
  (document URL / review: `['pandits.view','pandits.documents']`; bank status: `['pandits.view','pandits.review']`); on `POST .../transitions` it is
  the single permission of the requested action, and it is checked before any validation or state rule.
- `PUT|DELETE /admin/users/:id/roles/staff` is always 403 (the message points to `/admin/staff`): the `staff` role only exists together with its audited
  permission set. Granting/revoking `pandit` / `temple_admin` / `admin` / `super_admin` is unchanged and stays admin-only (staff get 403 even with `users.view`).
- `GET /admin/staff` returns `StaffMember.email` masked; `userId` is the `users.id`. `POST /admin/staff` matches the email case-insensitively.
  `StaffMember.updatedAt` is the latest of the role grant and the newest permission row (unchanged permissions keep their timestamp on a replace).
- `DELETE /admin/staff/:userId` and `PUT .../permissions` on a user who is not staff (or does not exist) are 404 `STAFF_NOT_FOUND`.
- Firebase claims mirroring after a staff add/remove is best-effort (logged on failure): authorization reads the DB, claims are only a UI hint.
- Training admin: `GET /admin/training/modules` lists ACTIVE modules ordered by `position`; `DELETE` is a soft delete and the slug stays reserved
  (a retired module's slug still returns 409 `SLUG_TAKEN`). `PATCH` accepts `quiz: null` (video-only) and nullable `titleHi` / `descriptionEn` / `descriptionHi`
  (empty string -> null). Quiz questions: `{ id, text:{en,hi?}, options:{en,hi?}[2..6], correctIndex }`, 1..30 questions, unique ids.
- Policy admin: `POST /admin/policies` assigns `version = max(kind) + 1` under an advisory lock; there is no update or delete.
- Audit actions written: `staff.add`, `staff.permissions.set`, `staff.remove`, `training.module.create|update|delete`, `policy.create`
  (module/policy audit rows hold a summary only, never the quiz answers or policy body).

## Addendum 2: implementation notes (backend is authoritative, added 2026-11-24)
- **`/pandit/*` is no longer phone-gated.** Admin-created pandits have no OTP-verified phone. Those routes use
  `@RequirePasswordChanged()` only (403 `PASSWORD_CHANGE_REQUIRED` while `users.must_change_password`). Booking-creating
  endpoints keep `@RequirePhoneVerified()`. `POST /pandit/application` is 403 `HIRING_REQUIRED` for everyone.
- **Bank details work at `trial_puja`** (and `pending`, `approved`, `suspended`); saving resets the bank status to `unverified`.
  Training, policy acknowledgment and availability were never status-gated (only `online` needs `approved`).
- **`GET /admin/hiring/:id`** = `HiringApplication` (phone/email masked) + `{ events, interviews, aadhaarDuplicate: false, userId,
  availableActions, loginEmailSuggestion }`. `loginEmailSuggestion` is the applicant's real email, full, only for callers holding
  `hiring.accounts` (admins hold every permission); `null` otherwise or when no email was given. `availableActions` comes from the state
  machine and includes `create_account` for `passed` applications (the UI still has to check `hiring.accounts`).
- **Public client sends ONLY `X-Hiring-Token`** (a `Bearer` header works too). The token is never read from the URL, except
  `GET /hiring/status` which also accepts `?token=` (redacted from every log and from Sentry). The raw upload parser for
  `/hiring/applications/me/documents` only buffers requests that carry a credential header.
- **`Me.mustChangePassword`**, `POST /me/password-changed` (409 `PASSWORD_NOT_CHANGED` when Firebase shows no change; with the
  Admin SDK this compares `tokensValidAfterTime` with the baseline stored at issue time, otherwise the call is trusted).
- New error codes in use: `HIRING_REQUIRED` 403, `CAPTCHA_FAILED` 400, `CAPTCHA_UNAVAILABLE` 503, `DUPLICATE_APPLICATION` 409,
  `EMAIL_IN_USE` 409, `DOCUMENTS_NOT_ACCEPTED` 409 (`details.missing` = the kinds), `PASSWORD_CHANGE_REQUIRED` 403,
  `PASSWORD_NOT_CHANGED` 409, `AUTH_NOT_CONFIGURED` 503 (account creation / reset without Firebase admin access),
  `AUTH_UNAVAILABLE` 502 (identity provider failure; never carries the password).
- Admin list: drafts are hidden unless `status=draft` is requested; `q` matches a reference code (exact) or a name prefix.
- `hiring_applications.user_id` is set only while `status = 'account_created'`; deleting that user sets it to null and the
  application keeps its history (the check constraint allows it).
- **Deploy order:** the API reads `users.must_change_password` for EVERY authenticated request, so migrations 0005, 0006 and 0007
  must be applied before this backend runs against a database.
- Not built: the draft purge job (drafts untouched for 14 days), email delivery of credentials.

---

# Addendum 3 — Hiring form: mandatory gender, Aadhaar upload visibly required, travel preferences instead of the map

Decided 2026-11-24 (user request). Applies to the PUBLIC hiring application only.

1. **Gender is mandatory** (`male|female|other`). New checklist key `gender`.
2. **Aadhaar document is mandatory** (it already was at submit: number + document). The Documents step must show photo, Aadhaar and PAN uploads as visibly required (marker + "Required" text, error `uploadRequired` under the uploader) and block Next until each has a usable (not rejected) file.
3. **The "Service area" map step is removed** from the hiring form (no pin, no radius circle, no `serviceLocation`, no `serviceRadiusKm`, no `serviceAddressText` in the hiring API). It becomes the **"Travel"** step:
   - Q1 `travelOutsideCity` (yes/no, required): "Are you available to travel outside your city?"
   - Q2 `travelOutsideIndia` (yes/no, required): "Are you available to go outside India if needed?"
   - A visible line: "All travel expenses will be covered by the company."
   - Q3 `travelRadiusKm` (integer km, **required when Q1 = yes**, 1..3000): "How far are you willing to travel from your city?" Hidden when Q1 = no; the server then stores null (a client sending a radius with Q1 = false gets it ignored/cleared, never an error).
   - The applicant's base location is simply the `city` + `state` from the Contact step.
4. **Checklist keys** (exact, in this order): `fullName, phone, email, dateOfBirth, gender, photo, aadhaar, pan, education, experience, specializations, languages, travel, schedule, consent`. `serviceArea` is gone; `travel` is missing until Q1 and Q2 are answered and (Q1 = no OR radius set).
5. **`HiringApplication`** loses `serviceLocation`, `serviceRadiusKm`, `serviceAddressText` and gains `travelOutsideCity: boolean | null`, `travelOutsideIndia: boolean | null`, `travelRadiusKm: number | null`. PATCH accepts the same three (booleans/int); unknown old keys are rejected as today (strict).
6. **Data (migration `0008_hiring_travel.sql`)**: `hiring_applications` gains `travel_outside_city boolean`, `travel_outside_india boolean`, `travel_radius_km integer` (check 1..3000; `travel_radius_km is null or travel_outside_city`); the old `service_*` columns on `hiring_applications` are dropped (the table only holds drafts/tests; guard with `if exists`; it is empty of real data — verify before dropping). `pandit_profiles` gains the same three columns (same checks, nullable).
7. **Account creation** copies the three travel fields to the new `pandit_profiles`, sets `service_address_text` to "<city>, <state>" and leaves `service_location` / `service_radius_km` null (the DB allows both null). The pandit sets an exact base location + radius later in the portal (existing `PATCH /pandit/application`; must be allowed at `trial_puja` as well as after approval; the checklist item for it is NOT an approval prerequisite yet, noted as a Phase 6 prerequisite).
8. **Admin detail** shows gender and the three travel answers instead of the service area.
9. The logged-in pandit wizard (map + radius circle) is unchanged.

### Addendum 3: implementation notes (backend, 2026-11-24)
- `0008_hiring_travel.sql` also refuses (all-or-nothing) to drop the old `service_*` columns if a NON-draft application still holds service data; drafts are disposable.
- A radius sent while `travelOutsideCity` is not `true` (answered no, or not answered yet) is stored as null and never an error.
- `pandit_profiles` has the three travel columns (copied at account creation) but the pandit API does not expose them yet.
- The pandit portal's own `checklist` still has `serviceArea`: an admin-created account lists `serviceArea` and `bank` as missing until the pandit sets a base location (PATCH `/pandit/application` is allowed at `trial_puja`) and a bank account. It is not an approval prerequisite.
- `PATCH /pandit/application` at `trial_puja` accepts only `bio, languages, serviceLocation, serviceRadiusKm, serviceAddressText` (error text now says "At this stage"). `verification-state-machine.ts` is unchanged; the service adds `trial_puja` to its own limited-edit list.
