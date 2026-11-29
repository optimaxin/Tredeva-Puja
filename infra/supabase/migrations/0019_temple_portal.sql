-- 0019_temple_portal.sql
-- Temple portal: credentials issued by Trideva, stats for chadawa + temple pujas, decisions taken at the temple
-- (docs/TEMPLE_PORTAL_CONTRACT.md). src/db/schema/temple-portal.ts mirrors it. NOT applied live: the user applies it.
-- Requires 0001 (users, set_updated_at), 0014 (temples, chadawa_transactions), 0015 (temple pujas).
-- Safe to re-run.
--
-- 1. temple_users: links a user (role `temple_admin`) to exactly ONE temple (pk on user_id) with a portal role
--    owner | manager | viewer and a status active | disabled. Every /temple/* request resolves the temple ONLY from this row.
-- 2. temple_change_requests: what a temple asks an admin to do (offering / puja / slot / profile changes). The payload is a
--    size-capped JSON object; ONE pending request per (temple, kind, target) is a partial unique index; once decided a
--    request is immutable (trigger below). The 20-pending-per-temple cap is enforced by the API under an advisory lock.
--    The payload cap is 32 KB of UTF-8: the largest legal payload (a profile change with a 5,000 character Hindi
--    description, 3 bytes per character, plus an English one and eight image links) is about 24 KB.
-- 3. chadawa_transactions_temple_captured_idx: the stats and the transaction list filter a temple's paid offerings by
--    `captured_at` (IST day ranges). 0014 only indexes (temple_id, created_at), so a month of stats would scan every
--    transaction of the temple. temple_puja_bookings already has (temple_id, captured_at) in 0015: no new index there.
--
-- NOT touched here: staff_permissions_permission_check (the portal uses a role + membership, not staff permissions).
-- The only new function pins its search_path (the Supabase advisor flags functions that do not).
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (loses portal accounts and requests; the users / Firebase logins stay and must be removed by hand):
--   drop table if exists temple_change_requests, temple_users;
--   drop function if exists temple_change_requests_guard();
--   drop index if exists chadawa_transactions_temple_captured_idx;

-- ---------------------------------------------------------------------------
-- temple_users
-- ---------------------------------------------------------------------------
create table if not exists temple_users (
  user_id      uuid primary key references users (id) on delete restrict,
  temple_id    uuid not null references temples (id) on delete restrict,
  portal_role  text not null,
  status       text not null default 'active',
  display_name text not null,
  created_by   uuid references users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  disabled_at  timestamptz,
  last_seen_at timestamptz,
  constraint temple_users_role_check check (portal_role in ('owner', 'manager', 'viewer')),
  constraint temple_users_status_check check (status in ('active', 'disabled')),
  constraint temple_users_name_check check (length(btrim(display_name)) between 1 and 120),
  -- A disabled member says when; an active one never carries a disabled_at.
  constraint temple_users_disabled_check check ((status = 'disabled') = (disabled_at is not null))
);
create index if not exists temple_users_temple_idx on temple_users (temple_id, status);

drop trigger if exists temple_users_set_updated_at on temple_users;
create trigger temple_users_set_updated_at before update on temple_users
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- temple_change_requests
-- ---------------------------------------------------------------------------
create table if not exists temple_change_requests (
  id            uuid primary key default gen_random_uuid(),
  temple_id     uuid not null references temples (id) on delete restrict,
  requested_by  uuid not null references users (id) on delete restrict,
  kind          text not null,
  -- The thing the request is about: an offering, a temple puja or a slot of THIS temple (checked by the API; no FK because
  -- it is polymorphic). Null for the kinds that create something or change the temple profile.
  target_type   text,
  target_id     uuid,
  payload       jsonb not null,
  reason        text not null,
  status        text not null default 'pending',
  decided_by    uuid references users (id) on delete set null,
  decided_at    timestamptz,
  decision_note text,
  applied_at    timestamptz,
  created_at    timestamptz not null default now(),
  constraint temple_change_requests_kind_check check (kind in (
    'offering_create', 'offering_change_amount', 'puja_create', 'puja_change_price', 'slot_cancel', 'profile_change')),
  constraint temple_change_requests_status_check check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  constraint temple_change_requests_target_type_check check (
    target_type is null or target_type in ('offering', 'temple_puja', 'slot')),
  -- The target shape follows the kind.
  constraint temple_change_requests_target_check check (
    (kind in ('offering_create', 'puja_create', 'profile_change') and target_type is null and target_id is null)
    or (kind = 'offering_change_amount' and target_type = 'offering' and target_id is not null)
    or (kind = 'puja_change_price' and target_type = 'temple_puja' and target_id is not null)
    or (kind = 'slot_cancel' and target_type = 'slot' and target_id is not null)),
  constraint temple_change_requests_payload_check check (
    jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 32768),
  constraint temple_change_requests_reason_check check (length(btrim(reason)) between 3 and 1000),
  constraint temple_change_requests_note_check check (
    decision_note is null or length(btrim(decision_note)) between 1 and 1000),
  -- A rejection always says why.
  constraint temple_change_requests_reject_note_check check (status <> 'rejected' or decision_note is not null),
  -- Pending = undecided; anything else is decided (withdrawn: by the requester).
  constraint temple_change_requests_decided_check check ((status = 'pending') = (decided_at is null)),
  -- Only an approved request has been applied.
  constraint temple_change_requests_applied_check check (applied_at is null or status = 'approved')
);

-- ONE pending request per (temple, kind, target). Create-kinds have no target: they collapse on the zero uuid, so a temple
-- can have one pending offering_create, one puja_create and one profile_change at a time.
create unique index if not exists temple_change_requests_one_pending_key
  on temple_change_requests (temple_id, kind, coalesce(target_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'pending';
-- The admin inbox: oldest pending first / newest decided first, optionally per temple.
create index if not exists temple_change_requests_inbox_idx on temple_change_requests (status, created_at);
create index if not exists temple_change_requests_temple_idx on temple_change_requests (temple_id, created_at desc);
-- "Pending requests on this offering / puja / slot" next to each row of the portal lists.
create index if not exists temple_change_requests_target_idx on temple_change_requests (target_id)
  where status = 'pending' and target_id is not null;

-- A request never changes what it asks for, and once decided it never changes at all. Only built-in functions are used, so
-- the empty search_path is safe (no table is referenced).
create or replace function temple_change_requests_guard() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.temple_id is distinct from old.temple_id
     or new.requested_by is distinct from old.requested_by
     or new.kind is distinct from old.kind
     or new.target_type is distinct from old.target_type
     or new.target_id is distinct from old.target_id
     or new.payload is distinct from old.payload
     or new.reason is distinct from old.reason
     or new.created_at is distinct from old.created_at then
    raise exception 'a temple change request cannot be edited' using errcode = '23514';
  end if;
  if old.status <> 'pending' then
    raise exception 'a decided temple change request is immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists temple_change_requests_guard_trg on temple_change_requests;
create trigger temple_change_requests_guard_trg before update on temple_change_requests
  for each row execute function temple_change_requests_guard();

-- ---------------------------------------------------------------------------
-- Stats index (see header, point 3)
-- ---------------------------------------------------------------------------
create index if not exists chadawa_transactions_temple_captured_idx
  on chadawa_transactions (temple_id, captured_at desc)
  where captured_at is not null;

-- ---------------------------------------------------------------------------
-- RLS: deny-all (no policies) on both tables.
-- ---------------------------------------------------------------------------
alter table temple_users enable row level security;
alter table temple_change_requests enable row level security;
