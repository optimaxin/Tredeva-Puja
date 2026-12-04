-- 0025_samagri.sql
-- Phase 9e Samagri (docs/PHASE9_CONTRACT.md): kits, pickup points, stock, signed QR units. src/db/schema/samagri.ts mirrors it.
-- NOT applied live: the user applies it. Requires 0001 (users, set_updated_at), 0009 (puja_types), 0010 (bookings),
-- 0004/0005 (pandit_profiles). Safe to re-run.
--
-- 1. samagri_kits: one row per kit (sku unique), items jsonb [{nameEn,nameHi,qty,unit}], status draft | active | retired.
-- 2. pickup_points: where pandits collect kits.
-- 3. kit_stock: on_hand per (kit, pickup point); the CHECK on_hand >= 0 is the last line of defence, the API decrements with
--    a single guarded UPDATE (never read-then-write).
-- 4. kit_stock_movements: append-only ledger of every change (trigger blocks update/delete).
-- 5. kit_units: one per physical kit, code unique, Ed25519 signature over 'tredeva-kit:v1:<code>:<kit_id>'.
--    A booking holds at most ONE unit (partial unique index).
-- 6. The FK puja_types.samagri_kit_id -> samagri_kits(id) on delete set null. The column exists since 0009 without an FK.
--    BEFORE applying, confirm no row holds a value (the FK would fail otherwise):
--      select count(*) from puja_types where samagri_kit_id is not null;   -- must be 0
--
-- NOT touched here: staff_permissions_permission_check (0020 added samagri.manage).
-- RLS: enabled on every table with NO policies (deny-all), as everywhere else.
--
-- Rollback (loses kits, stock and units):
--   alter table puja_types drop constraint if exists puja_types_samagri_kit_fk;
--   drop table if exists kit_units, kit_stock_movements, kit_stock, pickup_points, samagri_kits;
--   drop function if exists kit_stock_movements_immutable();

create table if not exists samagri_kits (
  id          uuid primary key default gen_random_uuid(),
  sku         text not null,
  name_en     text not null,
  name_hi     text not null,
  items       jsonb not null default '[]'::jsonb,
  price_paise integer,
  status      text not null default 'draft',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint samagri_kits_sku_key unique (sku),
  constraint samagri_kits_sku_check check (length(btrim(sku)) between 1 and 40),
  constraint samagri_kits_name_check check (length(btrim(name_en)) between 1 and 120 and length(btrim(name_hi)) between 1 and 120),
  constraint samagri_kits_items_check check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  constraint samagri_kits_price_check check (price_paise is null or price_paise >= 0),
  constraint samagri_kits_status_check check (status in ('draft', 'active', 'retired'))
);
drop trigger if exists samagri_kits_set_updated_at on samagri_kits;
create trigger samagri_kits_set_updated_at before update on samagri_kits
  for each row execute function set_updated_at();

create table if not exists pickup_points (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  city       text not null,
  state      text not null,
  pincode    text not null,
  address    text not null,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pickup_points_name_check check (length(btrim(name)) between 1 and 120),
  constraint pickup_points_pincode_check check (pincode ~ '^[1-9][0-9]{5}$'),
  constraint pickup_points_address_check check (length(btrim(address)) between 1 and 500)
);
create index if not exists pickup_points_city_idx on pickup_points (city, name);
drop trigger if exists pickup_points_set_updated_at on pickup_points;
create trigger pickup_points_set_updated_at before update on pickup_points
  for each row execute function set_updated_at();

create table if not exists kit_stock (
  kit_id          uuid not null references samagri_kits (id) on delete restrict,
  pickup_point_id uuid not null references pickup_points (id) on delete restrict,
  on_hand         integer not null default 0,
  updated_at      timestamptz not null default now(),
  primary key (kit_id, pickup_point_id),
  constraint kit_stock_on_hand_check check (on_hand >= 0)
);
create index if not exists kit_stock_point_idx on kit_stock (pickup_point_id);

create table if not exists kit_stock_movements (
  id              bigint generated always as identity primary key,
  kit_id          uuid not null references samagri_kits (id) on delete restrict,
  pickup_point_id uuid not null references pickup_points (id) on delete restrict,
  delta           integer not null,
  reason          text not null,
  unit_id         uuid,
  actor_user_id   uuid references users (id) on delete set null,
  note            text,
  created_at      timestamptz not null default now(),
  constraint kit_stock_movements_reason_check check (reason in ('receive', 'issue', 'adjust', 'void')),
  constraint kit_stock_movements_delta_check check (delta <> 0),
  constraint kit_stock_movements_note_check check (note is null or length(note) <= 500)
);
create index if not exists kit_stock_movements_kit_idx on kit_stock_movements (kit_id, pickup_point_id, id desc);

create or replace function kit_stock_movements_immutable() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  raise exception 'kit_stock_movements is append-only' using errcode = '55000';
end;
$$;
drop trigger if exists kit_stock_movements_no_change on kit_stock_movements;
create trigger kit_stock_movements_no_change before update or delete on kit_stock_movements
  for each row execute function kit_stock_movements_immutable();

create table if not exists kit_units (
  id                     uuid primary key default gen_random_uuid(),
  code                   text not null,
  signature              text not null,
  kit_id                 uuid not null references samagri_kits (id) on delete restrict,
  pickup_point_id        uuid not null references pickup_points (id) on delete restrict,
  status                 text not null default 'issued',
  booking_id             uuid references bookings (id) on delete set null,
  picked_up_by_pandit_id uuid references pandit_profiles (id) on delete set null,
  picked_up_at           timestamptz,
  issued_by              uuid references users (id) on delete set null,
  voided_at              timestamptz,
  void_reason            text,
  created_at             timestamptz not null default now(),
  constraint kit_units_code_key unique (code),
  -- 12 characters from the unambiguous alphabet used by the generator (no 0 O 1 I).
  constraint kit_units_code_check check (code ~ '^[A-HJ-NP-Z2-9]{12}$'),
  constraint kit_units_signature_check check (signature ~ '^[A-Za-z0-9_-]{20,200}$'),
  constraint kit_units_status_check check (status in ('issued', 'picked_up', 'used', 'void')),
  -- Pickup state is all-or-nothing and only for picked_up / used units.
  constraint kit_units_pickup_check check (
    (status in ('picked_up', 'used')) = (picked_up_at is not null and picked_up_by_pandit_id is not null and booking_id is not null)
    or status = 'void'),
  constraint kit_units_void_check check ((status = 'void') = (voided_at is not null)),
  constraint kit_units_void_reason_check check (void_reason is null or length(void_reason) <= 500)
);
create index if not exists kit_units_kit_status_idx on kit_units (kit_id, pickup_point_id, status);
create index if not exists kit_units_created_idx on kit_units (created_at desc, id desc);
-- A booking holds at most one kit unit.
create unique index if not exists kit_units_booking_key on kit_units (booking_id) where booking_id is not null;

-- The missing FK (see header, point 6).
alter table puja_types drop constraint if exists puja_types_samagri_kit_fk;
alter table puja_types add constraint puja_types_samagri_kit_fk
  foreign key (samagri_kit_id) references samagri_kits (id) on delete set null;

alter table samagri_kits enable row level security;
alter table pickup_points enable row level security;
alter table kit_stock enable row level security;
alter table kit_stock_movements enable row level security;
alter table kit_units enable row level security;
