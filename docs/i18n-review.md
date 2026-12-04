# Language review status

Hindi and every regional language below were **drafted by an AI model** (Claude). None has been reviewed by a native speaker yet.
A language only goes live when its code is listed in `NEXT_PUBLIC_ENABLED_LOCALES` (build-time, default `en,hi`). **Do not add a
code to that variable until its row below says `Approved`.**

| Code | Language | Script / font | Catalogue coverage | Review | Reviewer / date | Live? |
|---|---|---|---|---|---|---|
| en | English | Latin | 100% | n/a (source) | n/a | yes |
| hi | हिन्दी | Devanagari (Tiro / Noto) | 100% | Model-drafted, **not reviewed** (existing item, see Phase 2 notes) | none | yes |
| mr | मराठी | Devanagari (shared with hi) | 75 of 5569 keys (1.3%) | Model-drafted, **not reviewed** | none | no |
| gu | ગુજરાતી | Noto Sans Gujarati | 75 of 5569 keys (1.3%) | Model-drafted, **not reviewed** | none | no |
| bn | বাংলা | Noto Sans Bengali | 75 of 5569 keys (1.3%) | Model-drafted, **not reviewed** | none | no |
| ta | தமிழ் | Noto Sans Tamil | 75 of 5569 keys (1.3%) | Model-drafted, **not reviewed** | none | no |
| te | తెలుగు | Noto Sans Telugu | 75 of 5569 keys (1.3%) | Model-drafted, **not reviewed** | none | no |

## What a regional language contains today

The five catalogues are **partial**: navigation, footer, 404 and "coming soon" pages (75 keys: `common`, `nav`, `footer`,
`notFound`, `comingSoon`). Every other key falls back at runtime (`src/i18n/messages.ts`): English for gu/bn/ta/te, Hindi then English
for mr. So an enabled regional language today shows a translated shell around English (or Hindi) content. Booking, account, pandit
and admin screens are untranslated. **Do not enable one for customers before the booking flow (`booking`, `catalog`, `auth`,
`account`, `home`, `pages`, `identityErrors`, `notifications`) is translated and reviewed.** `npm run i18n:check` prints coverage.

Catalogue content (puja names, descriptions, benefits) lives in the database as English and Hindi columns only
(`name_en`/`name_hi`, ...). Regional locales read it through `contentFallback` in `src/i18n/locales.config.json`: Hindi first for
mr, English first for gu/bn/ta/te. Adding real regional puja text would need new columns or a translations table and a migration;
nothing was added to the database.

## Sign-off checklist per language

1. A native speaker reads the catalogue in context (`/<code>` pages) and edits `frontend/messages/<code>.json` (religious terms:
   chadava, puja, sankalp, pandit, aarti: confirm the term people actually use, not a literal translation).
2. Translate the remaining namespaces in priority order, then run `npm run i18n:check` (placeholders, script, plural categories).
3. Run `npm run e2e:a11y` with the language enabled (`NEXT_PUBLIC_ENABLED_LOCALES=en,hi,<code>`), and check the font renders
   conjuncts correctly on a real Android phone.
4. Backend: the user `locale` column is limited to `en`/`hi` (`backend/src/db/schema/enums.ts` `LOCALES`, constraint
   `users_locale_check`). Before the account page can save a regional language, extend `LOCALES`, add a migration for the check
   constraint, and extend `API_LOCALES` in `frontend/src/lib/api/identity.ts` (the profile form lists only those two on purpose).
   Notification templates and emails are also en/hi only.
5. Update this table, then add the code to `NEXT_PUBLIC_ENABLED_LOCALES` in the deployment environment and redeploy.

## Adding another language

Add an entry to `frontend/src/i18n/locales.config.json`, a `messages/<code>.json`, a font loader in `frontend/src/i18n/fonts.ts`
if its script is not covered, and a row here.
