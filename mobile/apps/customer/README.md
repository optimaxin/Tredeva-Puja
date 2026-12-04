# Customer app (11a)

Expo + expo-router, English default (Hindi switch in Account). Contract: `docs/PHASE11_CONTRACT.md` (11a).

## Built
- Catalog browse (category chips), debounced search, puja detail (benefits, FAQ, per-mode price)
- Booking wizard: mode/tier, address (list + add with best-effort geocode), IST day + slot, sankalp details, live quote with expiry countdown, pay
- Razorpay via `src/lib/razorpay.ts` (react-native-razorpay, lazy `require`), `src/lib/pay-flow.ts` handles QUOTE_EXPIRED, closed sheet, verify, refund-started, idempotent retry
- My bookings (cursor paging), booking detail (progress rail, door OTP, price, timeline, cancel with refund preview), socket refresh + 10 s polling fallback
- Live tracking (socket `tracking.*`, polling fallback, stale detection, "Open in Maps"), chat (socket + HTTP fallback with clientId), notifications list
- Push registration (`expo-notifications`, no prompt at sign-in; prompt from Account), notification tap routing, deep-link config (`tredevacustomer://`, optional `APP_LINK_HOST` for universal/app links)
- Account: language, push, sign out, delete account (`DELETE /me`)

## Not built (secondary, per the slice brief)
Recorded library player (`expo-video`), chadawa/temples, subscriptions, reviews form, rewards/referral, kit verify scan, family members, invoice download, in-app voice call (LiveKit RN), embedded map (MapLibre RN).

## Shared changes
`packages/app-kit`: new `realtime.ts`, `realtime-provider.tsx` (exported from index), and `socket.io-client` dependency. No existing file was rewritten.

## UNVERIFIED (no device/simulator run, no EAS build)
Razorpay native checkout; push token + delivery; socket against the real backend; account deletion (backend slice); real Firebase sign-in; all screens visually. Sign-in screen copy is the foundation's English-only `SignInScreen`.

## Commands
`npm run typecheck`, `npm test` (vitest, `src/lib/*.test.ts`), `npx expo export --platform android --platform ios`.
