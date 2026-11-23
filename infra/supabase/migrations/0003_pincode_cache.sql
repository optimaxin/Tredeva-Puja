-- 0003_pincode_cache.sql
-- Cache for GET /api/v1/geo/pincodes/:pincode (India Post / AWS Location answers, 90 day TTL
-- enforced by the API). Contains public postal data only, no PII. Hand-reviewed;
-- src/db/schema/pincode-cache.ts mirrors it. Safe to re-run.
--
-- RLS: enabled with NO policies, i.e. deny-all for the anon/authenticated roles (same stance as
-- 0001_identity.sql). The API connects as the table owner / service role, which bypasses RLS.
-- No trigger or function is needed, so nothing here depends on search_path.
--
-- Rollback (the cache is rebuilt on demand, nothing is lost):
--   drop table if exists pincode_cache;

create table if not exists pincode_cache (
  pincode     text primary key,
  -- One of the 36 canonical names in src/common/geo/india-states.ts, or null when unrecognised.
  state       text,
  district    text,
  places      jsonb not null default '[]'::jsonb,
  source      text not null,
  fetched_at  timestamptz not null default now(),
  constraint pincode_cache_pincode_check check (pincode ~ '^[1-9][0-9]{5}$'),
  constraint pincode_cache_source_check check (source in ('indiapost', 'aws'))
);

alter table pincode_cache enable row level security;
