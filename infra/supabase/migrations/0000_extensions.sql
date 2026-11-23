-- 0000_extensions.sql
-- Extensions required by Tredeva Puja. Safe to re-run.
--
-- Rollback note: dropping an extension cascades to every object that uses it
-- (geography columns, trigram indexes, scheduled jobs). Do not roll back after
-- business tables exist.

-- Supabase keeps extensions out of `public` (advisor: extension_in_public; PostGIS would also
-- expose spatial_ref_sys without RLS). The default search_path of Supabase roles includes
-- `extensions`, so `geography` and trigram operators still resolve unqualified.
create schema if not exists extensions;

-- Geospatial: pandit service areas, address points, radius matching.
create extension if not exists postgis with schema extensions;

-- Fuzzy / typo-tolerant search over puja, temple and pandit names.
create extension if not exists pg_trgm with schema extensions;

-- gen_random_uuid(), digest(), hmac() helpers.
create extension if not exists pgcrypto with schema extensions;

-- Scheduled jobs inside the database.
-- NOTE: pg_cron is Supabase-only here. It is not available on a plain local
-- Postgres/PostGIS container; remove or skip this line for local-only databases.
create extension if not exists pg_cron;
