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
