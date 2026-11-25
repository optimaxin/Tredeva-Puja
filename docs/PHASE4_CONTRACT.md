# Phase 4 — Puja catalog, search, SEO: API contract

Single source of truth for backend and frontend. Extends `docs/PHASE2_CONTRACT.md` and
`docs/PHASE3_CONTRACT.md` (same envelope, auth, ids, timestamps, strict zod bodies, non-UUID ids → 400
`VALIDATION_ERROR`). All routes are under `/api/v1`.

Scope (from `docs/EXECUTION_PLAN.md` Phase 4): catalog tables, search with typo tolerance and autocomplete,
admin CRUD with image upload to R2, public SSG/ISR pages, SEO, a seed of 20 puja types.
**Exit:** the catalog is browsable and searchable in Hindi and English; Lighthouse ≥ 90 on mobile.

## Decisions made (change here first, then in code)

1. **Money is integer paise** (`base_price_paise`). `null` means "no price set yet". A puja type cannot be
   published until it has at least one mode with a price, so the public site never shows an empty price.
2. **The seed is a draft.** `0009_catalog.sql` creates the schema only. The 20 seed puja types are inserted by
   `backend/scripts/seed-catalog.mjs` (idempotent, by slug) as `status = 'draft'` with **no prices**. Names,
   aliases and short descriptions come from the code; prices and the final copy are the business team's call, so
   an admin sets them and publishes. This keeps invented prices off the public site (same rule as
   `NEXT_PUBLIC_SHOW_SAMPLE_CONTENT`).
3. **Status** is `draft | published | archived`. Public endpoints return `published` only. Publishing checks:
   English + Hindi name, English + Hindi short description, a category, ≥ 1 priced mode. 409
   `PUBLISH_REQUIREMENTS_UNMET` with `details.missing[]`.
4. **Modes** are `offline` (pandit visits) and `online` (live video). Per mode: `duration_minutes`,
   `base_price_paise`. Temple pujas are a separate Phase 7 product, not a mode here.
5. **Search without Elasticsearch.** `pg_trgm` similarity over `name_en`, `name_hi` and every alias, plus a
   prefix match, plus a `simple` tsvector over names and descriptions. Query and aliases are normalised the same
   way (lower-case, punctuation → space, collapsed; the compact form without spaces is compared too) so
   "satya narayan", "satyanarayan" and "सत्यनारायण" all find the same puja. Hindi is covered by aliases entered
   in Devanagari, not by transliteration code.
6. **Public reads are cacheable.** `Cache-Control: public, s-maxage=300, stale-while-revalidate=3600` on
   every public catalog GET; the Next.js pages are ISR (revalidate 300 s) and call the API at build/revalidate
   time. Admin routes stay `no-store`.
7. **Slugs are permanent identifiers** in URLs (`/pujas/satyanarayan-katha`). Changing a slug of a published
   puja is allowed but writes the old one to `puja_type_slug_history`, and the public API 301-style answers
   (`GET /pujas/:slug` returns `{ redirectTo }` with 200 for a retired slug) so links and SEO survive.
   The 25 Phase 3 specialization slugs are reused for the matching puja types, so Phase 6 can map
   `pandit_specializations` (text slugs today) to `puja_types.slug` without a data migration of meaning.
8. **Images** go to Cloudflare R2 (S3-compatible API) behind an `ImageStorage` interface. The API checks size
   (≤ 2 MB), magic bytes (JPEG/PNG/WebP) and stores under `catalog/<kind>/<id>/<sha256-8>.<ext>`; the public URL
   is `R2_PUBLIC_BASE_URL + key`. Without R2 env vars the upload endpoint answers 503 `STORAGE_NOT_CONFIGURED`
   (dev only; staging/prod fail env validation), same as KYC storage.
9. **Permission `catalog.manage`** gates every admin catalog route (admin/super_admin hold it implicitly;
   staff need it ticked). Every write is audited in the same transaction as the change.
10. **Festival landing pages** use `festivals` + `festival_pujas`. `festival_calendar` surge pricing is Phase 5;
    Phase 4 only needs name, dates, copy and the pujas linked to it.

## Data model (`infra/supabase/migrations/0009_catalog.sql`, mirrored in `backend/src/db/schema/catalog.ts`)

| Table | Key columns |
|---|---|
| `puja_categories` | `slug` (unique), `name_en`, `name_hi`, `description_en/hi`, `image_key`, `position`, `active` |
| `deities` | `slug` (unique), `name_en`, `name_hi`, `description_en/hi`, `image_key`, `position`, `active` |
| `puja_types` | `slug` (unique), `status`, `category_id`, `deity_id` (nullable), `name_en/hi`, `short_description_en/hi`, `description_en/hi`, `benefits_en/hi` (text[] as jsonb), `faqs` (jsonb `[{qEn,qHi,aEn,aHi}]`), `image_key`, `samagri_kit_id` (uuid, nullable, no FK until Phase 9), `attributes` (jsonb), `search_tsv` (generated), `published_at` |
| `puja_type_modes` | `puja_type_id`, `mode`, `duration_minutes`, `base_price_paise` (nullable); unique `(puja_type_id, mode)` |
| `puja_type_aliases` | `puja_type_id`, `alias`, `alias_norm`, `alias_compact`; unique `(puja_type_id, alias_norm)` |
| `puja_type_slug_history` | `slug` (unique), `puja_type_id` |
| `festivals` | `slug`, `name_en/hi`, `description_en/hi`, `starts_on`, `ends_on`, `image_key`, `published` |
| `festival_pujas` | `(festival_id, puja_type_id)`, `position` |

RLS enabled with no policies on every table (deny-all for anon/authenticated), as everywhere else.
Indexes: GIN trigram on `puja_types.name_en/name_hi` and `puja_type_aliases.alias_norm/alias_compact`; GIN on
`search_tsv`; btree on `(status, category_id)`, `(status, deity_id)`.

## Public endpoints (no auth, throttled, cacheable)

| Method + path | Response |
|---|---|
| `GET /catalog/categories` | `{ items: CategorySummary[] }` (active, with `pujaCount` of published) |
| `GET /catalog/deities` | `{ items: DeitySummary[] }` |
| `GET /catalog/festivals` | `{ items: FestivalSummary[] }` (published, upcoming first) |
| `GET /catalog/festivals/:slug` | `Festival` (with its published pujas) |
| `GET /pujas?category=&deity=&mode=&cursor=&limit=` | `{ items: PujaSummary[], nextCursor }` (published, stable order by `position`, `slug`) |
| `GET /pujas/search?q=&limit=` | `{ items: PujaHit[] }`: q 1..80 chars, limit 1..20 (default 8), ranked, includes `matchedAlias` when an alias matched |
| `GET /pujas/slugs` | `{ items: { slug, updatedAt }[] }` for sitemap and `generateStaticParams` |
| `GET /pujas/:slug` | `PujaDetail`, or `{ redirectTo: slug }` for a retired slug; 404 `PUJA_NOT_FOUND` |

`GET /pujas/search` is under the stricter throttle (autocomplete fires per keystroke) and answers `[]` for a
q shorter than 2 chars after normalisation.

## Admin endpoints (`catalog.manage`, `no-store`, audited)

`GET|POST /admin/catalog/categories`, `PATCH|DELETE /admin/catalog/categories/:id` (same for `deities`,
`festivals`); `GET|POST /admin/catalog/pujas`, `GET|PATCH /admin/catalog/pujas/:id`,
`POST /admin/catalog/pujas/:id/publish|unpublish|archive`, `PUT /admin/catalog/pujas/:id/modes`,
`PUT /admin/catalog/pujas/:id/aliases`, `PUT /admin/catalog/pujas/:id/image` (raw body, `Content-Type` image).
Delete of a category/deity in use → 409 `IN_USE`; it is otherwise a soft delete (`active = false`).

## SEO (frontend)

`sitemap.xml` lists the home/static pages plus every published puja, category, deity and festival in both
locales with `hreflang` alternates; `robots.txt` unchanged. JSON-LD per puja: `Service` (+ `offers` when a price
exists) and `FAQPage` when FAQs exist; `BreadcrumbList` on every catalog page. OpenGraph image = the puja image,
falling back to the generated brand card. `/pujas` becomes indexable once the API returns ≥ 1 published puja.

## Types (both languages are always returned; the client picks by locale, so one cached response serves both)

```ts
type PujaMode = 'offline' | 'online';
type PujaStatus = 'draft' | 'published' | 'archived';
interface Ref { slug: string; nameEn: string; nameHi: string }
interface ModeInfo { mode: PujaMode; durationMinutes: number; basePricePaise: number | null }

interface CategorySummary { id: string; slug: string; nameEn: string; nameHi: string;
  descriptionEn: string | null; descriptionHi: string | null; imageUrl: string | null; pujaCount: number }
type DeitySummary = CategorySummary;

interface PujaSummary { id: string; slug: string; nameEn: string; nameHi: string;
  shortDescriptionEn: string | null; shortDescriptionHi: string | null; imageUrl: string | null;
  category: Ref | null; deity: Ref | null; modes: ModeInfo[]; fromPricePaise: number | null }  // min priced mode
interface PujaHit extends PujaSummary { matchedAlias: string | null }

interface PujaDetail extends PujaSummary { descriptionEn: string | null; descriptionHi: string | null;
  benefitsEn: string[]; benefitsHi: string[]; faqs: { qEn: string; qHi: string; aEn: string; aHi: string }[];
  aliases: string[]; related: PujaSummary[];   // up to 4 published, same category, else same deity
  publishedAt: string; updatedAt: string }

interface FestivalSummary { id: string; slug: string; nameEn: string; nameHi: string;
  descriptionEn: string | null; descriptionHi: string | null; startsOn: string; endsOn: string; imageUrl: string | null }
interface Festival extends FestivalSummary { pujas: PujaSummary[] }

// Admin
interface AdminPuja { id: string; slug: string; status: PujaStatus; categoryId: string | null; deityId: string | null;
  nameEn: string; nameHi: string; shortDescriptionEn: string | null; shortDescriptionHi: string | null;
  descriptionEn: string | null; descriptionHi: string | null; benefitsEn: string[]; benefitsHi: string[];
  faqs: Faq[]; imageKey: string | null; imageUrl: string | null; samagriKitId: string | null;
  attributes: Record<string, unknown>; position: number; modes: ModeInfo[]; aliases: string[];
  publishedAt: string | null; createdAt: string; updatedAt: string }
interface AdminPujaListItem { id: string; slug: string; status: PujaStatus; nameEn: string; nameHi: string;
  categoryId: string | null; deityId: string | null; priced: boolean; updatedAt: string }
// Create/Patch body = AdminPuja without id/status/imageKey/imageUrl/modes/aliases/publishedAt/createdAt/updatedAt
// (create requires slug, nameEn, nameHi; patch is partial). Modes and aliases have their own PUT (replace whole list):
//   PUT .../modes   { modes: ModeInfo[] }   (≤ 2, unique per mode; duration 15..1440; price 0..10_000_000 paise or null)
//   PUT .../aliases { aliases: string[] }   (≤ 30, each 1..80 chars, de-duplicated by normalised form)
// Category/deity admin: { id, slug, nameEn, nameHi, descriptionEn, descriptionHi, imageKey, imageUrl, position, active }
// Festival admin: Festival fields + { published, imageKey, pujaIds: string[] (ordered) }
// GET /admin/catalog/pujas?status=&q=&cursor=&limit= -> { items: AdminPujaListItem[], nextCursor }
```

`PUT .../image` returns `{ imageKey, imageUrl }` and sets it on the record; the same raw-body endpoint exists for
categories, deities and festivals (`PUT /admin/catalog/{categories|deities|festivals}/:id/image`).
Public `imageUrl` = `R2_PUBLIC_BASE_URL + '/' + imageKey` (null when there is no image or no base URL configured).

## Implementation notes (backend, 2026-11-24)

Code: `backend/src/modules/catalog/` (public + admin controllers/services, `CatalogRepository` with Drizzle and in-memory
implementations, `storage/` R2 + fakes, `text.ts` normalisation), `backend/src/db/schema/catalog.ts`,
`infra/supabase/migrations/0009_catalog.sql`, `backend/scripts/seed-catalog.mjs` (+ `catalog-seed-data.mjs`).

**Not applied to the live database.** Pending in order: 0006, 0007, 0008, 0009. The seed (`npm run db:seed:catalog`,
`-- --dry-run` to preview) needs 0009 and inserts only what is missing by slug.

Choices that go beyond or tighten the contract:

1. **R2 client** is a hand-written SigV4 (`storage/sigv4.ts`, one PUT, one DELETE), unit-tested against the worked
   example in the AWS S3 docs. No AWS SDK dependency. Objects get `Cache-Control: public, max-age=31536000, immutable`
   (keys are content-addressed). The upload route is `PUT /admin/catalog/:kind/:id/image` with `kind` in
   `pujas | categories | deities | festivals`; a raw-body parser (JPEG/PNG/WebP, 2 MB, only when an Authorization header is present)
   is mounted in `app.setup.ts` like the KYC one. 413 `FILE_TOO_LARGE`, 400 `UNSUPPORTED_FILE_TYPE` (the declared type must match
   the magic bytes). The old object is deleted only after the record points at the new one.
2. **Env**: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL` are required in staging/prod
   (and passed through `infra/docker-compose.yml`); optional in dev (uploads then answer 503 `STORAGE_NOT_CONFIGURED`, `imageUrl` is null).
3. **Status transitions**: `publish` from draft|archived; `unpublish` from published (a draft is a no-op); `archive` from draft|published.
   Setting the status a puja already has is an idempotent no-op that writes no audit row. Anything else is 409 `INVALID_TRANSITION`.
   The publish check runs inside the same transaction as the status change (row locked `for update`).
4. **A published puja cannot lose its last priced mode** (`PUT .../modes` would leave none) → 409 `PUBLISH_REQUIREMENTS_UNMET`,
   `details.missing = ['pricedMode']`. Publish requirements are exactly `nameEn, nameHi, shortDescriptionEn, shortDescriptionHi, category, pricedMode`.
5. **Slug history** is written only when a PUBLISHED puja's slug changes. A retired slug cannot be reused by another puja; the
   owner can go back to it (the history row is removed). `GET /pujas/:slug` answers `{ redirectTo }` (200) only while the puja is published.
6. **Delete** of a category/deity is a soft delete and is refused (409 `IN_USE`) while ANY puja, in any status, references it. Festivals are hard-deleted
   (their puja links go with them). `PATCH` with `active: true` brings a soft-deleted category/deity back.
7. **Listing**: `GET /pujas` default `limit` 24 (max 100), opaque cursor over `(position, slug)`. Admin puja list is ordered by slug with a slug cursor.
   `GET /catalog/festivals` returns running/upcoming festivals first (by start date), then past ones, newest first.
8. **Search ranking** (SQL in `DrizzleCatalogRepository.searchPublishedPujas`, modelled in `testing/ranking.ts`): score = best of name and
   best-alias scores, each = trigram similarity (`extensions.similarity` on the normalised and the compact forms) + 0.6 for a prefix or word-prefix match
   + 0.2 for a contains match; + 0.3 when the query is a whole word of a name or short description (tsvector). Hits below 0.25 are dropped.
   `matchedAlias` is set only when the alias scored higher than the names. The trigram GIN indexes serve the `LIKE '%q%'` alias paths; the similarity
   scan is sequential, which is fine at a few thousand pujas. Verified against real `pg_trgm` (Hindi names/aliases, typos, spacing, prefixes).
9. **Audit rows** use `titleEn/titleHi` instead of `nameEn/nameHi`, because the audit redactor blanks any key starting with `name`.
10. **Drizzle gotcha** (fixed, commented in the repo): inside a single-table select list Drizzle drops the table qualifier of column
    references in `sql` fragments, which silently broke correlated subqueries (`pujaCount`, `priced`). Those use raw qualified names.
11. The admin audit action names are `catalog.{category|deity|puja|festival}.{create|update|delete|image}` and
    `catalog.puja.{modes|aliases|publish|unpublish|archive}`.

Seed: 7 categories, 7 deities, 20 puja types (the first 20 Phase 3 specialization slugs), all `draft`, no prices, modes with a default duration and
no price, 7 to 9 aliases each (Latin transliterations and Devanagari). **The Hindi copy is first-draft and needs review by a Hindi speaker
before anything is published; so do the English descriptions and the default durations.** A spec guards the data (slugs, aliases, limits).

Tests: unit specs for text, SigV4, R2 client, DTO schemas, publish rules, ranking model, both services, seed data; `test/catalog.e2e-spec.ts`
(public + admin over HTTP with production wiring); `test/catalog-db.e2e-spec.ts` (opt-in via `TEST_DATABASE_URL`: migration 0009, constraints,
triggers, RLS, SQL vs TS normalisation, the Drizzle repository and real search ranking in a throwaway schema).

Not verified: a real R2 upload (no credentials; signer verified against AWS's published example and a mocked `fetch` only), the seed script against a
live database, the generated OpenAPI types for the frontend.
