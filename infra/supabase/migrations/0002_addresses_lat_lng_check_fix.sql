-- 0002_addresses_lat_lng_check_fix.sql
-- Patch for databases that already applied the first version of 0001_identity.sql.
-- (0001 is now corrected for fresh databases; this brings an existing one in line. Safe to re-run.)
--
-- Bug: the old check was
--   (latitude is null and longitude is null) or (latitude between -90 and 90 and longitude between -180 and 180)
-- A latitude with a NULL longitude made the second branch NULL, and a CHECK treats NULL as a pass,
-- so half-set coordinates were accepted. The new check requires both values for the second branch.
--
-- Rollback: restore the old constraint (not recommended; it allows half-set coordinates).

set search_path = '';

alter table public.addresses drop constraint if exists addresses_lat_lng_check;

alter table public.addresses add constraint addresses_lat_lng_check check (
  (latitude is null and longitude is null)
  or (
    latitude is not null and longitude is not null
    and latitude between -90 and 90 and longitude between -180 and 180
  )
);
