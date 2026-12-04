# Phase 11 — Mobile apps: build contract

Scope = `docs/EXECUTION_PLAN.md` Phase 11. Two Expo (React Native + TypeScript, expo-router, SDK 58) apps in `mobile/`.
Same `/api/v1` contract as the web: success bodies unwrapped, errors `{ error: { code, message, requestId, details? } }`,
Firebase ID token as `Authorization: Bearer`, `POST /auth/session` after every sign-in, `Idempotency-Key` on
`POST /bookings` and `POST /bookings/:id/pay`, integer paise, UUID ids, cursor pagination.

## Slices

| Slice | Owns | State |
|---|---|---|
| 11-foundation | `mobile/` monorepo, `packages/shared`, `packages/app-kit`, empty `apps/customer` + `apps/pandit`, EAS profiles | built |
| 11a Customer app | `apps/customer` screens | not started |
| 11b Pandit app | `apps/pandit` screens | not started |

Plan guidance: build the **Pandit app first if tracking reliability is the top soft-launch complaint** (it probably will be).

## What the foundation provides

- `@tredeva/shared`: `createSender` (prefix, X-Request-Id, Bearer, Accept-Language, X-Client-App, Idempotency-Key, one retry with a
  force-refreshed token on 401, `NETWORK_ERROR` status 0, 204 handling), `ApiError`, `exchangeSession`/`fetchMe`/`canUseApp`,
  ICU translator over the web catalogues (en fallback, then key), design tokens + light/dark themes, typed schema (`paths`).
- `@tredeva/app-kit`: `AppProviders` (theme, i18n with saved choice, Firebase auth + sender), `useAuth` (status
  `loading|anonymous|authenticated|forbidden|error`, `send`), `useI18n`, `useTheme`, config from `expo.extra`.
- Reuse rules: strings and schema are copied from `frontend/` by script, never forked; tokens are mirrored by hand.
- Pandit app defaults to Hindi and ignores the device language; customer defaults to English then device language.

## 11a Customer app: screens and endpoints

| Screen | Endpoints |
|---|---|
| Sign-in (phone OTP, Google, Apple), profile | `POST /auth/session`, `GET/PATCH /me`, `POST /me/phone/verify`, `GET/POST/PATCH/DELETE /me/addresses`, `/me/family-members` |
| Catalog, search, puja detail, festivals | `GET /catalog/categories|deities|festivals(/:slug)`, `/pujas`, `/pujas/search`, `/pujas/:slug` |
| Booking (slots, quote, create, pay) | `GET /bookings/slots`, `POST /bookings/quote`, `POST /bookings` (Idempotency-Key), `POST /bookings/:id/pay`, `POST /payments/verify`, `GET /bookings/refund-policy`, `GET /geo/pincodes/:pincode`, `POST /geo/geocode` |
| My bookings, cancel, invoice | `GET /bookings`, `/bookings/:id`, `/bookings/:id/cancel-preview`, `POST /bookings/:id/cancel`, `GET /bookings/:id/invoice`, `/credit-notes/:id` |
| Live tracking (MapLibre RN) | socket.io `/socket.io`: `booking.join`, events `booking.status`, `tracking.location|eta|stale` |
| Chat, in-app call (LiveKit RN) | `GET/POST /bookings/:id/chat/messages`, `POST /bookings/:id/call/token`, socket `chat.message|chat.closed|call.incoming` |
| Chadawa (temples) | `GET /temples/:slug/offerings`, `POST /temples/chadawa/quotes(/:id/pay)`, `POST /temples/chadawa/verify`, `GET /temples/me/offerings(/:id(/receipt))` |
| Recorded library player | `GET /library/videos(/:slug(/related))`, `POST /library/videos/:slug/playback`, progress + bookmarks, `GET /library/me/continue|bookmarks` |
| Subscriptions | `GET /subscriptions/plans`, `/me`, `/me/charges`, `POST /subscriptions/plans`, `/:id/verify|cancel` |
| Reviews, rewards, referral | `POST/GET /bookings/:id/review`, `GET /reviews/tags`, `GET /me/loyalty`, `/me/referral`, `POST /me/referral/apply` |
| Kit verify | `GET /verify/:code`, `POST /pandit/kits/scan` |
| Notifications, push | `GET /me/notifications`, `POST /me/notifications/read-all|:id/read`, `POST|DELETE /me/push-tokens` |

## 11b Pandit app: screens and endpoints

| Screen | Endpoints |
|---|---|
| Sign-in (admin-created email+temp password, then password change), Hindi-first | `POST /auth/session` (403 `PASSWORD_CHANGE_REQUIRED` on `/pandit/*` until changed) |
| Job offers (full-screen alert), accept/reject | `GET /pandit/jobs/offers`, `POST /pandit/jobs/offers/:id/accept|reject`, push + socket |
| My jobs, job detail, navigation hand-off | `GET /pandit/jobs`, `GET /pandit/jobs/:bookingId` |
| Job lifecycle (depart, arrive, start OTP, complete) | `POST /pandit/jobs/:bookingId/depart|arrive|start|complete` |
| Background location while on a job | socket `tracking.ping` `{bookingId, lat, lng, accuracy?, ts}` only (see gaps) |
| Kit scan at pickup | `POST /pandit/kits/scan` `{bookingId,payload}`, `GET /verify/:code` |
| Availability, online toggle | `GET /pandit/availability`, `PUT /pandit/availability/weekly|blocked-dates|online` |
| Earnings, payouts, penalties | `GET /pandit/earnings`, `/pandit/earnings/payouts`, `GET /pandit/penalties` |
| Rewards/tiers | `GET /me/loyalty`, pandit tier endpoints in `rewards.controller` |
| Training, policies, application status | `GET /pandit/training`, `/training/modules/:id/quiz`, `POST …/video-complete|quiz`, `POST /pandit/policies/:id/acknowledge`, `/pandit/application*` |
| Chat/call with customer | as customer |
| Notifications | as customer |

## Push-token registration

Today: `POST /me/push-tokens` body is `{ token (20..4096), platform: "web" }` (strict, `platform` is the literal `"web"`),
`DELETE /me/push-tokens {token}`; `FcmPushSender` sends through firebase-admin to those tokens and deletes tokens FCM reports dead.
The mobile apps need `expo-notifications` (`getDevicePushTokenAsync` returns the native FCM token on Android and the APNs token on
iOS unless FCM is configured for iOS) and a registration call at sign-in, on token change, and removal at sign-out.

## Backend gaps found (not changed by the foundation; separate backend slice needed)

1. **Push tokens are web-only.** `pushTokenBodySchema.platform` must accept `android | ios` (and the table needs the platform column plus
   per-platform payload options: Android channel + high priority for job offers/incoming calls, APNs headers and
   `content-available` for iOS). iOS needs the APNs key uploaded to Firebase.
2. **Background location has no HTTP path.** Pings are accepted only over the socket (`tracking.ping`). A background task with the screen
   off cannot rely on a live socket; add `POST /pandit/jobs/:bookingId/locations` (batched, idempotent by `ts`, same validation as `pingSchema`)
   so the app can queue offline and flush.
3. **No account-deletion endpoint** (`DELETE /me` or equivalent). Required by both stores; must anonymise per the append-only
   ledger/booking retention rules.
4. **Native phone OTP.** The Firebase JS SDK cannot do phone auth on native (needs a reCAPTCHA DOM). The customer phone flow needs
   `@react-native-firebase/auth` in a development build, `google-services.json` / `GoogleService-Info.plist`, SHA fingerprints and
   an APNs key. Until then the apps support email+password (enough for admin-created pandit accounts). Confirm `POST /me/phone/verify`
   accepts the ID token produced by the native SDK (same Firebase project, so it should).
5. **Apple sign-in** is required when Google login exists; enable the provider in Firebase and add the Apple capability.
6. **Razorpay native SDK** (`react-native-razorpay`) needs a development build; `POST /bookings/:id/pay` already returns the order data,
   `POST /payments/verify` completes it. Confirm the order payload carries the key id needed by the native checkout.
7. **Deep links.** Universal Links / App Links need `apple-app-site-association` and `assetlinks.json` served from the web domain
   (not bought yet) plus the app identifiers.
8. **Version gate.** No minimum-supported-app-version signal exists (`GET /meta` could carry it) for forcing an update after a breaking API change.
9. `X-Client-App` and `Accept-Language` request headers are sent by the apps; the backend ignores them today (harmless, useful for analytics).

## Not verified by the foundation

No simulator or device run; no EAS build; no sign-in against a real Firebase project (no web app config in this environment);
`/auth/session` exchange is unit-tested against a mocked fetch only; fonts, real icons and splash are placeholders.
