# Tredeva Puja: web frontend

Next.js (App Router) + TypeScript (strict) + Tailwind CSS v4 + shadcn/ui, with
Hindi and English from day 1 (`next-intl`) and Firebase Authentication on the client.
Phase 1 scope: layout shell + design system foundation, placeholder pages/portals, auth and API plumbing.
See `../docs/EXECUTION_PLAN.md`.

## Requirements

- Node 22 or newer (developed on Node 24), npm.

## Run locally

```bash
cp .env.example .env.local     # fill in values; Firebase vars may stay empty
npm install
npm run dev                    # http://localhost:3000 -> redirects to /en
```

Without `NEXT_PUBLIC_FIREBASE_*` the app still builds and runs; auth is disabled
and a one-time warning is logged in the browser console (development only).

## Scripts

| Command                  | What it does                                                              |
| ------------------------ | ------------------------------------------------------------------------- |
| `npm run dev`            | Dev server                                                                |
| `npm run build`          | Production build (`output: 'standalone'`)                                 |
| `npm run start`          | Start the built app (see "Production" for the standalone server)          |
| `npm run lint`           | ESLint                                                                    |
| `npm run typecheck`      | `next typegen` + `tsc --noEmit`                                           |
| `npm test`               | Vitest unit tests (jsdom, Testing Library)                                |
| `npm run e2e`            | Playwright smoke tests (run `npm run e2e:install` once for Chromium)      |
| `npm run format`         | Prettier (write); `format:check` verifies                                 |
| `npm run api:generate`   | Regenerate `src/lib/api/schema.d.ts` from the backend OpenAPI spec        |
| `npm run check:contrast` | WCAG AA check of the real colour pairings (reads `src/styles/tokens.css`) |

## Environment variables

`NEXT_PUBLIC_*` values are inlined into the browser bundle at **build time**. Changing
them requires a rebuild (in Docker, pass them as `--build-arg`).

| Variable                                                                                                            | Purpose                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_APP_URL`                                                                                               | Public site URL: canonical links, sitemap, robots, Open Graph. Never hardcode a domain.    |
| `NEXT_PUBLIC_API_URL`                                                                                               | Browser-facing backend URL (default `http://localhost:4000`; routes live under `/api/v1`). |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_APP_ID`, `_MESSAGING_SENDER_ID`, `_STORAGE_BUCKET` | Firebase web app config. Optional; empty disables auth.                                    |
| `CSP_REPORT_URI`                                                                                                    | Optional build-time endpoint for CSP violation reports.                                    |
| `API_URL`                                                                                                           | Used only by `npm run api:generate` (default `http://localhost:4000`).                     |

No secrets belong in this app: Firebase web config values are public by design.

## Structure

```
src/app/[locale]/
  (public)/        home, pujas, pujas/[slug] (+ /book), temples, about. Sample catalogue only when
                   NEXT_PUBLIC_SHOW_SAMPLE_CONTENT=true; production shows honest "launching soon" states
  (customer)/      account, account/bookings (placeholders, noindex)
  pandit/          placeholder, noindex
  admin/           placeholder, noindex
  temple-portal/   placeholder, noindex
  dev/design/      component gallery (dev only, see "Design system")
src/app/api/health route handler -> {"status":"ok"} (container healthcheck)
src/styles/        tokens.css, typography.css, motion.css, components.css (imported by app/globals.css)
src/components/ui/     design-system primitives (Button, Section, Card, ...)
src/components/art/    SVG art: Mandala, Yantra, Lotus, Om, Diya, Logo, Particles, GrainTexture, plus the motion art (Starfield, Chakra, FlickerDiya, ShimmerText, AmbientGate)
src/components/pages/  section components for pujas / puja detail / temples / about, custom SVG scenes
src/content/sample/    SAMPLE data (en + hi), rendered only in sample mode and always tagged "Sample content"
src/components/layout/ header, mobile menu, bottom nav, footer, ComingSoon
src/hooks/         usePrefersReducedMotion
src/i18n/          locales + pure helpers, routing, request config
src/lib/brand.ts   BRAND_NAME (single source of the brand spelling)
src/lib/firebase/  lazy Firebase auth, AuthProvider + useAuth()
src/lib/api/       openapi-fetch client + generated schema types
messages/          en.json, hi.json  (all UI strings; no hardcoded text)
```

### i18n

Locales: `en` (default) and `hi`, always prefixed (`/en`, `/hi`). `src/proxy.ts`
(Next 16's renamed middleware) redirects `/` using the cookie or `Accept-Language`.
Add strings to **both** `messages/en.json` and `messages/hi.json`; a unit test fails
if the key sets differ. Message keys are type-checked (`src/global.d.ts`).

## Design system

Source of truth: `../design.md` (indigo + gold, "sacred, not transactional"). This is the
foundation (wave 1); pages are built on it. Open the **component gallery** to see everything:

```bash
npm run dev            # http://localhost:3000/en/dev/design  (and /hi/dev/design)
```

It is a `404` in production builds and `noindex`. To review a production build locally, run
it with `ENABLE_DESIGN_GALLERY=1 npm run start` (never set that on a public deployment).
Gallery copy lives in `src/app/[locale]/dev/design/_content.ts` (not in `messages/`) so no
dev strings ship to production.

### Tokens (`src/styles/tokens.css`)

Every token in design.md §15 is a CSS variable **and** a Tailwind v4 utility (`@theme`).
Three layers: **primitives** (palette, radii, shadows, easings, gradients), a **semantic**
layer (`--background`, `--primary` ... the only thing a future dark mode overrides; a
`[data-theme="dark"]` block shows how), and **surface context** variables (`--ctx-*`).

| Need           | Use                                                                                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colour         | `bg-indigo-deep`, `bg-indigo`, `bg-ivory`, `bg-cream`, `bg-warm-white`, `text-gold`, `text-ink` (primary), `text-ink-soft`, `text-ink-muted`, `text-on-dark`, `text-on-dark-muted` |
| Context colour | `text-ctx-heading`, `text-ctx-body`, `text-ctx-muted`, `text-ctx-eyebrow`, `text-ctx-accent`, `border-ctx-line`: they flip automatically inside a dark or light `<Section>`        |
| Radius         | `rounded-sm/md/lg/xl` (8/12/16/24), `rounded-pill`                                                                                                                                 |
| Shadow         | `shadow-sm/md/lg`, `shadow-gold`, `shadow-gold-lg`, `shadow-card`, `shadow-card-hover`                                                                                             |
| Motion         | `ease-out` (.16,1,.3,1), `ease-in-out`, `--duration-fast/normal/slow`                                                                                                              |
| Gradient       | `bg-grad-hero`, `bg-grad-gold`, `bg-grad-dark-to-light`, `bg-grad-saffron`, `bg-grad-scrim`                                                                                        |
| Layout         | `container-page` (max 1200, margins 20/40/120), `py-section` (80/96/120), `py-subsection`, `p-card`, `h-nav`/`pt-nav` (64/72), `measure` (680px)                                   |
| Spacing scale  | `--space-2 ... --space-160` variables (plus Tailwind's own numeric scale)                                                                                                          |

Never write `#fff`/`#000` (Tailwind's default palette is cleared, so `bg-white` does not exist).
Colours that fail contrast on light surfaces have `-ink` twins: `text-gold-ink`, `text-saffron-ink`,
`text-success-ink`, `text-warning-ink`, `text-error-ink`, `text-info-ink`.
`npm run check:contrast` reads the tokens and checks 60+ real pairings against WCAG AA.

### Fonts and type scale

`next/font/google`, wired in `src/app/[locale]/layout.tsx`: **Cormorant Garamond** (display,
500-700), **DM Sans** (body), **Tiro Devanagari Sanskrit** (Hindi, weight 400 only),
**Noto Sans Devanagari** (Hindi fallback and the weight-capable UI face), **JetBrains Mono**
(OTP/codes: `font-mono`).

Type utilities (colour-free): `type-display` (hero only), `type-h1`, `type-h2`, `type-h3`,
`type-lead`, `type-body`, `type-body-sm`, `type-label`, `type-eyebrow`, `type-numeral`
(big Cormorant numbers). Also `font-ui` (buttons/labels/nav), `font-brand`, `measure`.
Headings are always the display serif. In Hindi (`html:lang(hi)`): headings and body use
Tiro at weight 400 with `font-synthesis: none` (no fake bold), UI text uses Noto Sans
Devanagari, nothing is below 16px, uppercase/tracking are off, line-heights are taller.
Never set `font-bold` on Hindi display text.

### Components

Import from `@/components/ui` and `@/components/art`. Each file has JSDoc with its props.

| Component                                                                                                                                   | Purpose / key props                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Section`                                                                                                                                   | Page section. `variant` dark / indigo / ivory / cream, `noise`, `pattern` mandala/yantra/lotus/om (+ `patternPosition`, `patternOpacity`), `glow`, `gradient` (always forces grain), `size` default/compact/expansive/hero/none, `underNav`, `contained`, `background` slot. Sets the surface context. |
| `Container`                                                                                                                                 | 1200px content width with 20/40/120 margins                                                                                                                                                                                                                                                            |
| `SectionHeading` / `Accent`                                                                                                                 | `eyebrow`, `title`, `lead`, `align`, `as`, `size`; `<Accent>` = one gold word                                                                                                                                                                                                                          |
| `Eyebrow`                                                                                                                                   | Uppercase saffron label (`rule` adds a short line)                                                                                                                                                                                                                                                     |
| `Button` / `buttonVariants`                                                                                                                 | `variant` primary (gold, shimmer) / secondary (gold outline) / primary-light / secondary-light / ghost / link; `size` sm 44 / md 48 / lg 56 / icon; `fullWidthMobile`; `loading`; `arrow`; `asChild`                                                                                                   |
| `Card`, `FeatureCard`, `ServiceCard`                                                                                                        | `Card` variant plain/cream/dark, `interactive`, `tilt`; `FeatureCard` (dark glass, icon + body); `ServiceCard` (image or geometric placeholder, `badge`, `meta`, `price`, `action`, `href`)                                                                                                            |
| `TrustBar` / `TrustBadge`                                                                                                                   | `items: {icon, label, detail?}[]`, `tone` glass or cream; scrolls sideways on mobile                                                                                                                                                                                                                   |
| `StatCounter`                                                                                                                               | `value`, `label`, `prefix`, `suffix`, `decimals`, `locale`, `note`. Final value is in the HTML; counts up on scroll unless reduced motion                                                                                                                                                              |
| `Reveal` / `RevealStagger`                                                                                                                  | Fade-up on scroll. Visible with no JS / reduced motion / already on screen. `delay`, `step`                                                                                                                                                                                                            |
| `Field`, `Input`, `Select`, `Textarea`, `Label`                                                                                             | Gold focus border + halo; `invalid`; `Input mono` for OTP; `Field` wires label/hint/error/aria                                                                                                                                                                                                         |
| `Badge`, `Pill`                                                                                                                             | Badge gold/saffron/success/warning/error/neutral/glass; Pill = selectable chip (`selected`, `static`)                                                                                                                                                                                                  |
| `Divider`, `WaveDivider`                                                                                                                    | Hand-drawn lotus/yantra/wave rule; organic section transition `from` -> `to`, `shape` 1-3, `flip`                                                                                                                                                                                                      |
| `Skeleton`, `SkeletonText`                                                                                                                  | Shimmer placeholders                                                                                                                                                                                                                                                                                   |
| art: `Mandala`, `Yantra`, `Lotus`, `OmWatermark`, `DiyaFlame`, `Logo`/`BrandMark`/`Wordmark`, `MandalaSpinner`, `GrainTexture`, `Particles` | SVG via `currentColor`. `Particles` is **hero only** (15-25 CSS dots, opacity <= .3, off under reduced motion)                                                                                                                                                                                         |
| layout: `SiteHeader`, `MobileNav`, `BottomNav`, `SiteFooter`, `ComingSoon`                                                                  | Nav is fixed (72/64px), solid after 100px; `BottomNav` shows on `<768px` for the routes in `BOTTOM_NAV_SHOW_ON` (pujas, temples, account)                                                                                                                                                              |

Brand name: change `BRAND_NAME` in `src/lib/brand.ts`, then fix the strings in `messages/*.json`
that `src/lib/brand.test.ts` reports. (design.md writes "Trideva"; the product spelling is
"Tredeva Puja".)

### Rules wave 2 MUST follow (from design.md)

1. **Alternate dark and light sections.** Never two light or two dark back to back (§8.1).
2. **At least 40% of sections are asymmetric/unexpected** (split layouts, one big + two small, a card 2x wide, bleed-off visuals) (§12 #1).
3. **The hero needs one unexpected element** (mini booking widget, live counter, embedded video, rotating testimonial; not just centred text + buttons) (§12 #5). Use `Particles` in the hero only.
4. **2-3 craft touches per page**: `WaveDivider`/`Divider` instead of straight lines, one tilted `Card tilt`, a handwritten note by a stat, mixed photo-frame radii, a lotus/rangoli at an unexpected spot (§12 #6).
5. **Vary section heights**: every page has a tall hero, at least one compact (`size="compact"`, under 300px) and one expansive (`size="expansive"`) section; neighbours differ by 30%+ (§12 #8).
6. **No bare gradients.** Layer gradients with grain, a pattern, a photo + scrim, or a `glow` (`Section gradient` enforces grain).
7. **No marketing popups, modals or sticky banners** (§13 #10). Trust is earned, not demanded.
8. **Never invent data**: no made-up stats, testimonials, bookings, ratings or live tickers. Components take props; supply real, sourced values or omit the element.
9. Top 3 features get custom SVG illustrations, not generic icons (§12 #7). Images: cinematic, never stock, always with a scrim under text.
10. Headings are always the display serif; nothing under 14px (16px in Hindi); typographic punctuation (curly quotes, em dash, ellipsis) in all copy; every string in both `messages/en.json` and `messages/hi.json`.
11. Motion: only `transform`/`opacity` keyframes, only under `prefers-reduced-motion: no-preference`; use `Reveal`/`RevealStagger`. Text on light surfaces uses `text-ink` / `text-ink-soft` / `-ink` colours, never `text-gold`.
12. Tap targets >= 44px (primary actions 48-56px); one `<h1>` per page; first section uses `size="hero"` or `underNav` to clear the fixed nav.

### Deviations from design.md (deliberate)

- **`text-muted` is `#6B667A`** (spec `#8A8599`: 3.3:1 on ivory, fails AA). Added `-ink` twins (gold, saffron, success, warning, error, info) for text on light surfaces; design.md itself says gold on ivory fails.
- **Label and Eyebrow are 14px on mobile** (table says 12px) to honour the "nothing under 14px" rule; **H3 uses the display serif** (table says Body) per "headings are always Cormorant".
- **Focus ring** is gold on dark and gold-ink on light (gold on ivory is 2.1:1).
- Hover transitions on colour/shadow/border are paint-only (as specified); keyframe motion is transform/opacity only. The CTA shimmer is a sweeping highlight on `::after` (transform) over the specified gold gradient, instead of animating `background-position`.
- The language toggle is an `EN | HI` segmented pill (two real links) rather than a one-button toggle, so it works without JS and is unambiguous.
- Footer: no social icons or store badges (no real URLs yet); "App coming soon" panel instead. Services links point to `/pujas` and `/temples`.
- Om is rendered from the Tiro Devanagari glyph (not hand-traced) so the letterform is authentic.
- Hindi font preloading is off (English visitors never need it); Devanagari faces load via `unicode-range` on demand.

### Motion (product-owner override of design.md §7)

The owner asked for white moving stars on the blue backgrounds, a turning chakra in the hero and
subtle motion across the whole site. **This overrides design.md**, which says particles are gold
and hero-only. The rest of the brand holds: slow, breathing, never bouncy or flashy. Source:
`src/styles/motion.css` (+ `motion-ambient.css`, `hero.css`), `src/components/art/*`,
`src/components/home/*`.

| Piece                          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Starfield` (art)              | Warm-white (`#fffef8`, never pure white) stars, a few faintly gold. Pure CSS/HTML (server component, no JS, no canvas), seeded PRNG so SSR = browser (`generateStars`, unit-tested). 3 depth layers (far/mid/near, 3 sizes) drift on different paths; stars twinkle in groups through 3 shared opacity keyframes with staggered negative delays; a rare shooting star (hero only, every ~15s). `density`: `hero` 84 stars, `section` 36, `sparse` 20                                                                                                                                                                |
| `Section` props                | `stars` (default: on for dark/indigo at `section` density, `hero` density for `size="expansive"`; `stars={false}` opts out; any density can be forced), `patternMotion` (mandala/yantra watermarks turn at 260s, direction alternates by side; lotus/om float; default on), `ambient` (pause-off-screen without stars). Watermarks also get a scroll-linked parallax                                                                                                                                                                                                                                                |
| `Chakra` (art) + `HeroChakra`  | The owner-supplied PNG (`public/art/chakra.png`; the square crop `chakra-square.png`, centred on the mandala so it turns about its true centre, is what is shown, served as is via `unoptimized` so the gold gradients are not re-quantised). A COMPLETE circle in its own hero cell, sized by container query `min(column width, row height, 600px)`: mandala 110s/turn clockwise, a faint 1.12x copy behind it counter-clockwise (75s), breathing gold glow, faint vignette ring, a hairline orbit ring with a diya + lotus (clockwise, 100s, kept upright) and a star + spark (counter-clockwise, 70s) riding it |
| `FlickerDiya`, `DiyaLamp`      | Flame flickers (scale/rotate/opacity), halo breathes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ShimmerText`                  | Slow highlight sweep across gold text, transform only (a window and its text copy slide in opposition; the copy is CSS generated content, so it is not part of the page text)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Hero entrance                  | Headline words rise through masks (CSS, content is in the HTML), trust items rise in turn, squiggle draws itself, quick-booking lotus bobs, petals drift along the left margin                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PointerParallax` (home)       | The one tiny client island: sets `--px/--py` on its element; layers move by CSS `translate` (<= 12px, 2 star layers + the emblem's art and orbit groups). Fine pointers >= 1024px only                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AmbientGate` (art)            | Tiny island that sets `data-offscreen` on its host section; CSS then pauses every animation inside it (scroll-linked ones excepted)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Reveal` / `RevealStagger`     | New `direction`: `up` (default) / `left` / `right` / `scale` / `fade`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Divider`, rail, hero squiggle | Strokes draw themselves in (`stroke-dashoffset`, the one allowed non-transform/opacity animation); the how-it-works rail draws as you scroll (`animation-timeline`)                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Card interactive`             | Lift + gold glow trace along the top edge on hover/focus (`.card-trace`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SacredMarquee` (home)         | Slim band of sacred words (`motion.marquee.*`) under the temples section, 80s loop, one transform animation, decorative                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Page load                      | `<main>` fades in once (`motion-ambient.css`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

**Hero composition (desktop):** statement left (7/12), chakra emblem right (5/12), then a wide
quick-booking bar (labelled 56px controls; 2 rows on tablets, stacked on phones), then a one-line
trust row. Short screens compress via `hero.css` (<= 840px tall: one headline step down, no
secondary link; <= 760px: lead hidden). Tablet: a ~300px emblem top right; phone: a 164px emblem
above the headline.

**Budgets (measured by `e2e/motion.spec.ts`, Chromium):** `document.getAnimations()` at the top of
the home page after entrance: desktop 120 total / 56 running / 51 infinite, phone 105 / 43 / 39;
142 after scrolling the whole page (one-shot reveals included). Hero DOM: 84 stars (<= 90), 3 + 12
animated star groups, emblem 6 animations, 3 petals, 15 gold sparks, 1 shooting star. Phones hide
every second star, petal and spark. Off-screen sections pause. Only `transform`, `opacity` (and
`stroke-dashoffset`) are animated (asserted over all running animations). `will-change` is not
used. Stars never sit behind text at high opacity: the hero "calm zone" scrim keeps them to
<= 0.38 (desktop) / 0.48 (phones) of their strength under the text column (`npm run check:contrast` measures heading text
over such a star pixel). CLS stays < 0.02 (fixed image size, reserved emblem cell).

**Reduced motion:** every running animation is inside `@media (prefers-reduced-motion:
no-preference)`, so with the preference set nothing runs (asserted: no running animations): stars
and the chakra are drawn but still, the marquee is one static line, nothing is hidden waiting to
animate. **To switch the whole layer off:** delete the `@import "./motion-ambient.css"` and
`@import "./hero.css"` lines in `motion.css`, or pass `stars={false} patternMotion={false}` to a
`Section`.

**Image quality:** the supplied chakra PNG is 440px square once cropped, so it is shown at most
about 1.0x (about 400 CSS px) and will look soft on retina; a larger PNG or an SVG would be
crisper (swap the file in `public/art/` and keep the width/height props in `art/chakra-image.tsx`).

## Auth

`useAuth()` returns `{ user, loading, enabled, signOut, getIdToken }`. Firebase is
initialised lazily in the browser only; the sign-in button is disabled ("coming
soon") until the Phase 2 phone OTP / Google flows exist.

## API client

```ts
import { api } from "@/lib/api/client";
const { data, error } = await api.GET("/api/v1/meta");
```

It sends `X-Request-Id` on every call and `Authorization: Bearer <Firebase ID token>`
when a user is signed in. `schema.d.ts` is currently a hand-written placeholder
(`GET /api/v1/meta`); run `npm run api:generate` with the backend up
(OpenAPI at `${API_URL}/api/docs-json`) to replace it. The backend must allow the web
origin in CORS.

## Production

```bash
npm run build
# standalone server (what the Docker image runs):
cp -R .next/static .next/standalone/.next/static && cp -R public .next/standalone/public
PORT=3000 HOSTNAME=0.0.0.0 node .next/standalone/server.js
curl localhost:3000/api/health     # {"status":"ok"}
```

Docker (build needs internet because `next/font` downloads Google fonts):

```bash
docker build \
  --build-arg NEXT_PUBLIC_APP_URL=https://staging.example.com \
  --build-arg NEXT_PUBLIC_API_URL=https://api.staging.example.com \
  --build-arg NEXT_PUBLIC_FIREBASE_API_KEY=... \
  -t tredeva-web .
docker run -p 3000:3000 tredeva-web
```

The image is multi-stage (`node:22-alpine`), runs as a non-root user and has a
`HEALTHCHECK` on `/api/health`.

### Security headers

Set in `next.config.ts`: HSTS, `X-Content-Type-Options`, `Referrer-Policy`,
`Permissions-Policy`, `X-Frame-Options`, and a **report-only** CSP (it logs but does
not block). Tighten it (nonces, drop `'unsafe-inline'`) and switch to enforcing
before launch.

## Tests

- Unit: `npm test` (locale helpers, message parity + placeholder/punctuation checks, brand
  centralisation, Button variants, Section layers, Reveal/StatCounter reduced-motion and final
  value, Firebase-env-missing path, AuthProvider, API middleware, language switcher).
- E2E: `e2e/pages.spec.ts` has production-mode and sample-mode assertions; run the suite once with
  `NEXT_PUBLIC_SHOW_SAMPLE_CONTENT=true` and once without (each test skips itself in the other mode).
- E2E: `npm run e2e:install` once, then `npm run e2e`. It starts the dev server on
  port 3100 (or `npm run start` when `CI` is set). Set `PLAYWRIGHT_BASE_URL` to test an
  already running instance.

## Launch-readiness checks (Phase 10)

- **`npm run i18n:check`**: en/hi key parity, ICU placeholder parity, empty and untranslated strings. Also checks the partial regional catalogues (mr, gu, bn, ta, te): no extra keys, placeholders, own script, plural categories, and prints coverage.
- **Languages:** `src/i18n/locales.config.json` lists every language; `NEXT_PUBLIC_ENABLED_LOCALES` (build time, default `en,hi`) decides which are live. Regional languages are AI-drafted and gated until `docs/i18n-review.md` says `Approved`.
  Legitimate identical strings (brand, acronyms, numerals) live in `scripts/i18n-allowlist.json`.
  Hindi copy is model-drafted and still needs a native-speaker review. **Add to CI.**
- **`npm run e2e:a11y`**: axe-core WCAG 2.x A/AA scan of home, catalogue, puja detail, sign-in and kit
  verify, in en and hi, light and dark. Run against a production build:
  `npm run build && npm run start -- --port 3100`, then `PLAYWRIGHT_BASE_URL=http://localhost:3100 npm run e2e:a11y`
  (set `NEXT_PUBLIC_SHOW_SAMPLE_CONTENT=true` at build time to scan the real puja page). **Add to CI.**
- **`npm run check:contrast`**: design token contrast.
- **CSP**: report-only by default. Build with `CSP_ENFORCE=true` to enforce (and `CSP_REPORT_URI` to collect
  reports). `script-src`/`style-src` keep `'unsafe-inline'` because Next.js injects inline bootstrap scripts;
  removing it needs per-request nonces, which makes every page dynamic. Builder: `src/lib/security/csp.ts`.
