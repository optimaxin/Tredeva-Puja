-- 0030_regional_locales.sql
-- Phase 13: users.locale accepts the Phase 12c regional languages. src/db/schema/enums.ts (LOCALES) mirrors it.
-- NOT applied live: the user applies it. Safe to re-run.
alter table users drop constraint if exists users_locale_check;
alter table users
  add constraint users_locale_check check (locale in ('en', 'hi', 'te', 'ta', 'bn', 'mr', 'gu'));

-- Rollback (only if no user has picked a regional language, otherwise move them to 'en' first):
--   update users set locale = 'en' where locale not in ('en', 'hi');
--   alter table users drop constraint users_locale_check;
--   alter table users add constraint users_locale_check check (locale in ('en', 'hi'));
