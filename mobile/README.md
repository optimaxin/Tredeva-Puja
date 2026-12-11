# Tredeva mobile (Phase 11)

Three Expo (React Native, TypeScript, expo-router, SDK 58) apps in one npm-workspaces monorepo. Contract and
slice plan: [`docs/PHASE11_CONTRACT.md`](../docs/PHASE11_CONTRACT.md).

```
mobile/
  packages/shared    platform-neutral TS: API sender + error envelope, auth/session exchange, i18n, design tokens
  packages/app-kit   React Native glue: theme/i18n/auth providers, Firebase init, shared foundation screens
  apps/customer      Tredeva Puja (customer app, English default)   -> slice 11a
  apps/pandit        Tredeva Pandit (Hindi default, large targets)  -> slice 11b
  apps/temple        Tredeva Temple (temple portal users, English default) -> mirrors web /temple-portal
  scripts/           sync-messages.mjs, sync-api-schema.mjs
```

## Setup

```bash
cd mobile
npm install            # postinstall copies the web message catalogues and API schema
cp apps/customer/.env.example apps/customer/.env   # fill the Firebase web app values
npm run customer       # or: npm run pandit / npm run temple   (expo start)
```

- `EXPO_PUBLIC_API_URL` defaults to `http://localhost:4000`. A phone cannot reach your laptop's `localhost`:
  use the LAN IP (or the staging URL) on a device.
- Without `EXPO_PUBLIC_FIREBASE_*` the apps run signed-out ("Firebase: not configured").
- Expo Go is enough for the foundation. The later slices need a **development build** (`eas build --profile development`):
  background location, Razorpay SDK, LiveKit, native phone auth and push are not in Expo Go.

## Reuse from the web app (single source of truth stays in `frontend/`)

| What | How |
|---|---|
| Strings (en/hi, ICU) | `npm run sync:messages` copies `frontend/messages/*.json` into `packages/shared/src/i18n/generated/` (gitignored). Never edit the copies. |
| Typed API schema | `npm run api:sync` copies `frontend/src/lib/api/schema.d.ts`; `API_URL=http://localhost:4000 npm run api:sync` regenerates from `/api/docs-json` with openapi-typescript. |
| Design tokens | `packages/shared/src/theme/tokens.ts` mirrors `frontend/src/styles/tokens.css` (by hand). |
| API behaviour | `packages/shared/src/api/sender.ts` ports `frontend/src/lib/api/send.ts` (same envelope and error mapping). Per-domain clients are written per slice. |

## Checks

```bash
npm run typecheck   # tsc in every workspace
npm test            # vitest for packages/shared
npx expo-doctor     # inside an app folder
npx expo export --platform android   # Metro/Hermes bundle smoke
```

## Placeholders to replace before store submission

App icons/splash are the Expo template defaults; bundle id / package are `com.example.tredeva.*`
(`IOS_BUNDLE_ID`, `ANDROID_PACKAGE`); EAS project ids and submit credentials are not set; fonts
(Cormorant Garamond, DM Sans, Tiro Devanagari) are not loaded yet.

## Temple app (`apps/temple`)

Mirrors the web temple portal (`docs/TEMPLE_PORTAL_CONTRACT.md`): email + password sign-in for `temple_admin` accounts issued by
an admin, forced first-login password change, dashboard with period comparison and breakdowns, chadawa and puja bookings with
filters, slots (add / close / reopen / capacity / stream + recording links) and rosters, offerings and pujas (pause/resume,
text edits), change requests (file / track / withdraw), settlements, CSV export through the system share sheet, role gating
(viewer / manager / owner) and the suspended-temple read-only mode. Strings come from the web `templePortal.*` catalogue.
Scheme `tredevatemple`, slug `tredeva-temple`, package `com.example.tredeva.temple` (`ANDROID_PACKAGE`), `EAS_PROJECT_ID` unset.
`google-services.json` is supplied by the user (set `GOOGLE_SERVICES_JSON` to its path for builds). Not in the app: receipt PDF
download (needs a file-system/sharing module that is not installed; use the website).
