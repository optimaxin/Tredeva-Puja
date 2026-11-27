# Phase 2 — Identity API contract

Single source of truth for backend and frontend while Phase 2 is built in parallel.
All routes are under `/api/v1`. Auth = `Authorization: Bearer <Firebase ID token>`.
Errors use the existing envelope `{ error: { code, message, requestId, details? } }`.
Money/ids: ids are UUIDs, timestamps ISO-8601 UTC strings.

## Roles
`customer` (default on first sign-in), `pandit`, `admin`, `super_admin`, `temple_admin`.
Roles live in `user_roles` (source of truth). The API mirrors them into Firebase custom claims
(`{ roles: string[] }`) after every change; the API is the only writer of claims.
Authorization always re-reads roles from the DB (claims are only a hint for the UI).

## Types
```ts
type Role = 'customer' | 'pandit' | 'admin' | 'super_admin' | 'temple_admin';
type Locale = 'en' | 'hi';

interface Me {
  id: string;                 // users.id (uuid)
  firebaseUid: string;
  displayName: string | null;
  email: string | null;       // decrypted for the owner only
  phone: string | null;       // E.164, decrypted for the owner only
  photoUrl: string | null;
  locale: Locale;
  roles: Role[];
  createdAt: string;
}

interface Address {
  id: string;
  label: string;              // "Home", "Office" (1..40 chars)
  line1: string;              // 1..200
  line2: string | null;       // 0..200
  landmark: string | null;    // 0..120
  city: string;               // 1..80
  state: string;              // 1..80
  pincode: string;            // /^[1-9][0-9]{5}$/
  latitude: number | null;    // -90..90   (both or neither)
  longitude: number | null;   // -180..180
  isDefault: boolean;
  createdAt: string;
}
type AddressInput = Omit<Address, 'id' | 'createdAt'>;  // isDefault optional, default false

interface FamilyMember {
  id: string;
  name: string;               // 1..100
  relation: 'self' | 'spouse' | 'father' | 'mother' | 'son' | 'daughter'
          | 'brother' | 'sister' | 'grandparent' | 'other';
  gotra: string | null;       // 0..60
  dateOfBirth: string | null; // YYYY-MM-DD
  nakshatra: string | null;   // 0..40
  createdAt: string;
}
type FamilyMemberInput = Omit<FamilyMember, 'id' | 'createdAt'>;
```

## Endpoints

| Method + path | Auth | Body → Response |
|---|---|---|
| `POST /auth/session` | any signed-in | none → `Me`. Idempotent. Creates the `users` row + `customer` role on first call, refreshes email/phone/photo from the token, mirrors claims. Call right after every sign-in. |
| `GET /me` | signed-in | → `Me` (404 `USER_NOT_FOUND` if `/auth/session` was never called) |
| `PATCH /me` | signed-in | `{ displayName?: string(1..80), locale?: Locale }` → `Me` |
| `GET /me/addresses` | signed-in | → `{ items: Address[] }` (max 20 per user) |
| `POST /me/addresses` | signed-in | `AddressInput` → `Address` (201). First address becomes default. 409 `ADDRESS_LIMIT` at 20. |
| `PATCH /me/addresses/:id` | owner | `Partial<AddressInput>` → `Address`. Setting `isDefault: true` unsets the others in one transaction. |
| `DELETE /me/addresses/:id` | owner | → 204. If default deleted, the oldest remaining becomes default. |
| `GET /me/family-members` | signed-in | → `{ items: FamilyMember[] }` (max 30) |
| `POST /me/family-members` | signed-in | `FamilyMemberInput` → `FamilyMember` (201) |
| `PATCH /me/family-members/:id` | owner | `Partial<FamilyMemberInput>` → `FamilyMember` |
| `DELETE /me/family-members/:id` | owner | → 204 |
| `GET /admin/users?cursor=&limit=&role=` | `admin`/`super_admin` | → `{ items: AdminUserRow[], nextCursor: string \| null }` (no decrypted PII; masked phone/email) |
| `PUT /admin/users/:id/roles/:role` | `super_admin` only to grant `admin`/`super_admin`; `admin` may grant `pandit`/`temple_admin` | → `{ roles: Role[] }` |
| `DELETE /admin/users/:id/roles/:role` | same rule; `customer` cannot be removed; cannot remove own `super_admin` | → `{ roles: Role[] }` |

Error codes: `UNAUTHENTICATED` (401), `TOKEN_REVOKED` (401), `FORBIDDEN` (403),
`USER_NOT_FOUND` (404), `ADDRESS_NOT_FOUND`/`FAMILY_MEMBER_NOT_FOUND` (404; also returned for
another user's id, never 403, so ids cannot be probed), `VALIDATION_ERROR` (400),
`ADDRESS_LIMIT` (409), `AUTH_NOT_CONFIGURED` (503, Firebase Admin credentials missing).

Added during implementation (backend is authoritative):
`PASSWORD_SIGNUP_DISABLED` (403, `POST /auth/session` only: an email+password Firebase token whose uid has no `users` row. Email+password is LOGIN ONLY and never creates an account; a password token only resumes an existing row, e.g. an admin-issued pandit login. Google, phone and email-link tokens still create on first call. The `firebase.sign_in_provider` claim is exposed as `VerifiedToken.signInProvider`), `FAMILY_MEMBER_LIMIT` (409, at 30), `AUTH_UNAVAILABLE` (503, Firebase unreachable),
`AUDIT_WRITE_FAILED` (500, only for an admin mutation audited by the interceptor safety net: the
change applied but its audit row did not; retry is safe because admin mutations are idempotent. Role
grant/revoke never return it: the role change and its audit row commit in ONE database transaction,
so if the audit insert fails the change rolls back and the request fails with a generic 500), `INVALID_CURSOR` (400). Role-rule violations (removing `customer`,
removing your own `super_admin`, an `admin` granting `admin`/`super_admin`) return 403 `FORBIDDEN`
with an explanatory message. Non-UUID ids return 400 `VALIDATION_ERROR`. Request bodies are strict
(unknown keys and empty PATCH bodies are 400). `/auth/session` returns 200 for both create and refresh.
`AdminUserRow` = `{ id, displayName, email (masked), phone (masked), locale, roles, createdAt }`.
A user with addresses always keeps a default (PATCH `isDefault:false` on the default is ignored).

Every `/me/*` and `/auth/session` response sets `Cache-Control: no-store`.
`/auth/session` is rate limited tighter than the global limit (10/min per IP).

## Data and security rules (backend)
- Tables: `users`, `user_roles`, `addresses`, `family_members`, `admin_audit_log`. UUID pks,
  `created_at`/`updated_at`, RLS enabled with **no policies** (deny-all for anon/authenticated).
- `addresses.location geography(Point,4326)` (nullable) + GiST index, built from lat/lng.
- Encrypted with AES-256-GCM (key `PII_ENCRYPTION_KEY`, 32 bytes base64, versioned
  envelope `v1:<iv>:<tag>:<ciphertext>` so keys can rotate): `users.email`, `users.phone`,
  `addresses.line1/line2/landmark`. Lookup by phone/email uses HMAC-SHA256 blind indexes
  (`phone_hash`, `email_hash`, key `PII_HASH_PEPPER`), never the plaintext.
- Aadhaar is never stored (only `sha256(pepper + number)` when Phase 3 needs it; provide the helper).
- `admin_audit_log`: actor id, action, target type/id, before/after (PII redacted), request id, ip.
  One row per non-GET admin mutation, in the same request. Role grant/revoke write it inside the
  same DB transaction as the change (atomic, all or nothing); the Firebase claims mirror runs after
  the commit. `AdminAuditInterceptor` is the safety net for any admin mutation that did not record a
  transactional row (it skips requests whose handler already committed one).
- `AuthGuard` (global, default-deny; routes opt out with `@Public()`): verifies with
  `firebase-admin` `verifyIdToken(token, checkRevoked=true)`, loads roles, attaches
  `req.user = { id, firebaseUid, roles }`. `@Roles(...)` + `RolesGuard`.
- Env additions: `FIREBASE_SERVICE_ACCOUNT_JSON` (optional, JSON string or base64),
  `PII_ENCRYPTION_KEY`, `PII_HASH_PEPPER` (both required when APP_ENV is staging/prod; in dev an
  ephemeral key is generated with a loud warning).

## Frontend routes (Phase 2)
`/[locale]/sign-in`, `/[locale]/account` (profile), `/[locale]/account/addresses`,
`/[locale]/account/family`. `(customer)` group is gated client-side (redirect to `/sign-in?next=`),
`/admin` and `/pandit` gated by role. Real enforcement is always the API.

## Address dropdowns: states and PIN code lookup (added 2026-11-23)

State and City/Village are dropdowns in the web form (no free typing).

- `Address.state` must be one of the 36 names in `backend/src/common/geo/india-states.ts`
  (mirrored in `frontend/src/lib/india-states.ts`). The API rejects anything else with
  400 `VALIDATION_ERROR` on `POST/PATCH /me/addresses`. `city` stays free text in the API (1..80);
  the web form only offers places returned for the PIN code.
- `GET /geo/pincodes/:pincode` (signed in, 60/min per IP, no-store):
  `{ pincode, state: IndiaState | null, district: string | null, places: string[], source: 'cache' | 'indiapost' | 'aws' }`.
  `places` are unique, sorted post-office/locality names (the "City / Village" options), plus the
  district when it is not already among them. Errors: 400 `VALIDATION_ERROR` (not a 6-digit PIN),
  404 `PINCODE_NOT_FOUND`, 502 `PINCODE_LOOKUP_UNAVAILABLE` (India Post and the AWS fallback both failed).
- Source order: database cache (`pincode_cache`, 90 days) -> India Post public API -> AWS geocode of the PIN.

## Verified phone number: required to book (added 2026-11-23)

**Policy.** A user cannot book a puja without an OTP-verified phone number. Users who signed up with
Google or email verify a phone at the time of their first booking; users who signed up with phone OTP
are already verified. The check is a single stored fact, so it runs only until it passes: once a user is
verified, nothing prompts again and the profile shows a "Phone verified" label.

**Source of truth.** `users.phone_verified_at timestamptz` (null = not verified). It is set ONLY by the API,
from a verified Firebase ID token whose `phone_number` claim is backed by `firebase.identities.phone`
(that claim exists only after Firebase verified the number by OTP, at sign-in or by linking a phone to
the account). The browser can never assert "verified". Nothing clears it once set.

**Types.** `Me` gains `phoneVerified: boolean` and `phoneVerifiedAt: string | null`.

| Method + path | Auth | Behaviour |
|---|---|---|
| `POST /auth/session` | signed in | Existing. Also: if the token's phone is OTP-backed, store it (encrypted + blind index) and set `phone_verified_at` if still null. Phone sign-in users are therefore verified immediately. |
| `POST /me/phone/verify` | signed in, 10/min per IP | Call right after the client linked a phone to the Firebase account and refreshed its ID token. Requires the (fresh) token to carry an OTP-backed phone; stores the phone, sets `phone_verified_at` if null (keeps the earliest time). Idempotent. Returns `Me`. Errors: 400 `PHONE_TOKEN_MISSING` (token has no OTP-backed phone: "finish verifying your phone and try again"). |

**Gate for booking.** `@RequirePhoneVerified()` (route decorator, opt-in) + `PhoneVerifiedGuard`; also
`PhoneVerificationService.isVerified(userId)` / `assertVerified(userId)` for service code. Failure: 403
`PHONE_NOT_VERIFIED`. EVERY endpoint that creates a booking (Phase 5) MUST use it.

**Frontend.** The booking page requires sign-in, then, if `me.phoneVerified` is false, shows the phone
verification step (phone -> OTP code, linking the phone to the signed-in Firebase user, then
`POST /me/phone/verify`) before the booking content. Verified users never see it. The profile shows a
"Phone verified" label, or a "Verify phone number" action when not verified.

Firebase phone link errors to handle in the UI: `auth/credential-already-in-use`, `auth/provider-already-linked`
(this number belongs to another account / is already linked), `auth/invalid-verification-code`,
`auth/code-expired`, `auth/too-many-requests`, `auth/invalid-phone-number`.
