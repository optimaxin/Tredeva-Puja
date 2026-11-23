-- 0001_identity.sql
-- Phase 2: identity, profiles, roles. Tables: users, user_roles, addresses, family_members,
-- admin_audit_log. Requires 0000_extensions.sql (postgis for geography, pgcrypto for
-- gen_random_uuid on older Postgres). Hand-reviewed; src/db/schema/*.ts mirrors it.
--
-- PII: users.email_enc/phone_enc and addresses.line1_enc/line2_enc/landmark_enc hold
-- AES-256-GCM envelopes (v1:<iv>:<tag>:<ciphertext>) written by the API. The database never
-- sees plaintext or keys. *_hash columns are HMAC-SHA256 blind indexes (hex) for lookups.
--
-- RLS: enabled on every table with NO policies, i.e. deny-all for the anon/authenticated roles
-- (defence in depth against a leaked anon key). The API connects as the table owner / service
-- role, which bypasses RLS. Do not add permissive policies without a design review.
--
-- Rollback (destroys all identity data; only before real users exist):
--   drop table if exists admin_audit_log;
--   drop table if exists family_members;
--   drop table if exists addresses;
--   drop table if exists user_roles;
--   drop table if exists users;
--   drop function if exists set_updated_at();

-- Shared trigger function: keeps updated_at honest even for writes that bypass the API.
create or replace function set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- users (keyed by Firebase uid)
-- ---------------------------------------------------------------------------
create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  firebase_uid  text not null,
  display_name  text,
  email_enc     text,
  email_hash    text,
  phone_enc     text,
  phone_hash    text,
  photo_url     text,
  locale        text not null default 'en',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint users_locale_check check (locale in ('en', 'hi'))
);

create unique index if not exists users_firebase_uid_key on users (firebase_uid);
create index if not exists users_email_hash_idx on users (email_hash);
create index if not exists users_phone_hash_idx on users (phone_hash);
-- Keyset pagination for the admin user list: order by (created_at desc, id desc).
create index if not exists users_created_at_id_idx on users (created_at desc, id desc);

drop trigger if exists users_set_updated_at on users;
create trigger users_set_updated_at before update on users
  for each row execute function set_updated_at();

alter table users enable row level security;

-- ---------------------------------------------------------------------------
-- user_roles (source of truth for authorization; Firebase claims only mirror it)
-- ---------------------------------------------------------------------------
create table if not exists user_roles (
  user_id     uuid not null references users (id) on delete cascade,
  role        text not null,
  granted_by  uuid references users (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint user_roles_pkey primary key (user_id, role),
  constraint user_roles_role_check
    check (role in ('customer', 'pandit', 'admin', 'super_admin', 'temple_admin'))
);

create index if not exists user_roles_role_idx on user_roles (role);

alter table user_roles enable row level security;

-- ---------------------------------------------------------------------------
-- addresses
-- ---------------------------------------------------------------------------
create table if not exists addresses (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users (id) on delete cascade,
  label         text not null,
  line1_enc     text not null,
  line2_enc     text,
  landmark_enc  text,
  city          text not null,
  state         text not null,
  pincode       text not null,
  latitude      double precision,
  longitude     double precision,
  -- Built by the API from latitude/longitude: ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
  location      geography(Point, 4326),
  is_default    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint addresses_lat_lng_check check (
    (latitude is null and longitude is null)
    or (
      latitude is not null and longitude is not null
      and latitude between -90 and 90 and longitude between -180 and 180
    )
  )
);

create index if not exists addresses_user_id_idx on addresses (user_id, created_at);
-- At most one default address per user (the API clears the old default first, in one transaction).
create unique index if not exists addresses_one_default_per_user_idx
  on addresses (user_id) where is_default;
-- Radius / nearest-pandit matching.
create index if not exists addresses_location_gist_idx on addresses using gist (location);

drop trigger if exists addresses_set_updated_at on addresses;
create trigger addresses_set_updated_at before update on addresses
  for each row execute function set_updated_at();

alter table addresses enable row level security;

-- ---------------------------------------------------------------------------
-- family_members (puja sankalp details)
-- ---------------------------------------------------------------------------
create table if not exists family_members (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users (id) on delete cascade,
  name           text not null,
  relation       text not null,
  gotra          text,
  date_of_birth  date,
  nakshatra      text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint family_members_relation_check check (
    relation in (
      'self', 'spouse', 'father', 'mother', 'son', 'daughter',
      'brother', 'sister', 'grandparent', 'other'
    )
  )
);

create index if not exists family_members_user_id_idx on family_members (user_id, created_at);

drop trigger if exists family_members_set_updated_at on family_members;
create trigger family_members_set_updated_at before update on family_members
  for each row execute function set_updated_at();

alter table family_members enable row level security;

-- ---------------------------------------------------------------------------
-- admin_audit_log (written by the API on every non-GET admin route; PII redacted before insert)
-- ---------------------------------------------------------------------------
create table if not exists admin_audit_log (
  id             uuid primary key default gen_random_uuid(),
  actor_user_id  uuid references users (id) on delete set null,
  action         text not null,
  target_type    text not null,
  target_id      text,
  before         jsonb,
  after          jsonb,
  request_id     text,
  ip             text,
  created_at     timestamptz not null default now()
);

create index if not exists admin_audit_log_created_at_idx on admin_audit_log (created_at desc);
create index if not exists admin_audit_log_actor_idx on admin_audit_log (actor_user_id, created_at desc);
create index if not exists admin_audit_log_target_idx on admin_audit_log (target_type, target_id);

alter table admin_audit_log enable row level security;
