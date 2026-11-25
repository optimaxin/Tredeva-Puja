-- 0008_hiring_travel.sql
-- Phase 3 addendum 3 (docs/PHASE3_CONTRACT.md): the public hiring form no longer asks for a map pin and a
-- radius. It asks whether the pandit will travel outside their city, whether they will go outside India,
-- and (only if they travel) how far. src/db/schema/hiring.ts and pandits.ts mirror it. Safe to re-run.
-- Requires 0005 (pandit_profiles) and 0007 (hiring_applications).
--
-- hiring_applications:
--   + travel_outside_city boolean, travel_outside_india boolean, travel_radius_km integer (1..3000, only
--     meaningful when travel_outside_city is true)
--   - service_location / service_radius_km / service_address_text (and their GiST index and checks)
--     The live table only holds empty test drafts, so dropping them loses nothing real. As a safety net
--     the migration REFUSES to drop them if any non-draft application still holds service data.
-- pandit_profiles:
--   + the same three travel columns (copied from the application when the account is created).
--   service_location / service_radius_km stay: the pandit sets an exact base location later in the portal.
--
-- Table names are unqualified on purpose (like 0001): they resolve through the connection's search_path.
--
-- Rollback (loses the travel answers; the old service_* columns come back empty):
--   alter table pandit_profiles drop column if exists travel_radius_km,
--     drop column if exists travel_outside_india, drop column if exists travel_outside_city;
--   alter table hiring_applications drop column if exists travel_radius_km,
--     drop column if exists travel_outside_india, drop column if exists travel_outside_city,
--     add column if not exists service_location geography(Point, 4326),
--     add column if not exists service_radius_km integer,
--     add column if not exists service_address_text text;

-- ---------------------------------------------------------------------------
-- hiring_applications: travel preferences
-- ---------------------------------------------------------------------------
alter table hiring_applications add column if not exists travel_outside_city boolean;
alter table hiring_applications add column if not exists travel_outside_india boolean;
alter table hiring_applications add column if not exists travel_radius_km integer;

alter table hiring_applications drop constraint if exists hiring_applications_travel_radius_check;
alter table hiring_applications add constraint hiring_applications_travel_radius_check
  check (travel_radius_km is null or travel_radius_km between 1 and 3000);

-- a radius only makes sense for someone who travels outside their city
alter table hiring_applications drop constraint if exists hiring_applications_travel_consistency_check;
alter table hiring_applications add constraint hiring_applications_travel_consistency_check
  check (travel_radius_km is null or travel_outside_city is true);

-- ---------------------------------------------------------------------------
-- drop the old service area columns, but never silently lose submitted data
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = current_schema()
       and table_name = 'hiring_applications' and column_name = 'service_location'
  ) then
    if exists (
      select 1 from hiring_applications
       where status <> 'draft'
         and (service_location is not null or service_radius_km is not null)
    ) then
      raise exception
        '0008 refused: non-draft hiring applications still hold service area data (service_location / service_radius_km). Review them before dropping the columns.';
    end if;
  end if;
end
$$;

drop index if exists hiring_applications_service_location_gist_idx;
alter table hiring_applications drop constraint if exists hiring_applications_radius_check;
alter table hiring_applications drop constraint if exists hiring_applications_service_area_check;
alter table hiring_applications drop column if exists service_location;
alter table hiring_applications drop column if exists service_radius_km;
alter table hiring_applications drop column if exists service_address_text;

-- ---------------------------------------------------------------------------
-- pandit_profiles: the same travel answers
-- ---------------------------------------------------------------------------
alter table pandit_profiles add column if not exists travel_outside_city boolean;
alter table pandit_profiles add column if not exists travel_outside_india boolean;
alter table pandit_profiles add column if not exists travel_radius_km integer;

alter table pandit_profiles drop constraint if exists pandit_profiles_travel_radius_check;
alter table pandit_profiles add constraint pandit_profiles_travel_radius_check
  check (travel_radius_km is null or travel_radius_km between 1 and 3000);

alter table pandit_profiles drop constraint if exists pandit_profiles_travel_consistency_check;
alter table pandit_profiles add constraint pandit_profiles_travel_consistency_check
  check (travel_radius_km is null or travel_outside_city is true);
