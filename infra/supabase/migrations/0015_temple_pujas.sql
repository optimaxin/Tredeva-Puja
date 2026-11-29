-- 0015_temple_pujas.sql
-- Phase 7b: temple pujas, dated slots (with the unlisted live stream) and bookings paid through a Razorpay Route split
-- (docs/PHASE7_CONTRACT.md, decisions 9 and 10). src/db/schema/temple-pujas.ts mirrors it. NOT applied live: the user applies it.
-- Requires 0014 (temples, set_updated_at users via 0001), 0009 (puja_types). Safe to re-run.
--
-- 1. temple_pujas: what a temple offers (puja type reference, price, viewing modes, default capacity).
-- 2. temple_puja_slots: dated slots. `booked` counts held + confirmed seats and is only changed by a guarded UPDATE
--    (`... where booked < capacity`); the CHECK booked <= capacity is the second line of defence. `stream_url` /
--    `recording_url` are normalised server side and NEVER appear in a public response.
-- 3. temple_puja_bookings: one seat. Seats are held 15 min while `held`. The transfer to the temple is ALWAYS price minus
--    commission (CHECKs). Names are snapshots. Reference prefix TB- (chadawa uses TC-).
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (loses temple puja data; only before real money exists):
--   drop table if exists temple_puja_bookings, temple_puja_slots, temple_pujas;

-- ---------------------------------------------------------------------------
-- temple_pujas
-- ---------------------------------------------------------------------------
create table if not exists temple_pujas (
  id               uuid primary key default gen_random_uuid(),
  temple_id        uuid not null references temples (id) on delete cascade,
  puja_type_id     uuid not null references puja_types (id) on delete restrict,
  -- Copied from the catalog puja type when the temple puja is created (or its type is changed).
  name             text not null,
  name_hi          text,
  description      text,
  description_hi   text,
  price_paise      integer not null,
  viewing_modes    text[] not null,
  capacity         integer not null,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint temple_pujas_temple_type_key unique (temple_id, puja_type_id),
  constraint temple_pujas_name_check check (length(btrim(name)) between 1 and 200),
  -- At least the payment gateway minimum (INR 1.00).
  constraint temple_pujas_price_check check (price_paise >= 100 and price_paise <= 100000000),
  constraint temple_pujas_capacity_check check (capacity between 1 and 100000),
  constraint temple_pujas_modes_check check (
    cardinality(viewing_modes) between 1 and 3
    and viewing_modes <@ array['live', 'in_person', 'recording']::text[])
);
create index if not exists temple_pujas_type_idx on temple_pujas (puja_type_id);

drop trigger if exists temple_pujas_set_updated_at on temple_pujas;
create trigger temple_pujas_set_updated_at before update on temple_pujas
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- temple_puja_slots
-- ---------------------------------------------------------------------------
create table if not exists temple_puja_slots (
  id               uuid primary key default gen_random_uuid(),
  temple_puja_id   uuid not null references temple_pujas (id) on delete restrict,
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  capacity         integer not null,
  -- Seats taken (held + confirmed). Guarded UPDATE only; never above capacity.
  booked           integer not null default 0,
  -- Normalised embed URL / recording link (https only, strict shape; the allowlist is enforced by the API, decision 10).
  stream_url       text,
  recording_url    text,
  status           text not null default 'open',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint temple_puja_slots_status_check check (status in ('open', 'closed', 'cancelled')),
  constraint temple_puja_slots_capacity_check check (capacity between 1 and 100000),
  constraint temple_puja_slots_booked_check check (booked >= 0 and booked <= capacity),
  constraint temple_puja_slots_window_check check (ends_at > starts_at),
  constraint temple_puja_slots_stream_check check (
    stream_url is null or (length(stream_url) <= 300 and stream_url ~ '^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~/-]*)?$')),
  constraint temple_puja_slots_recording_check check (
    recording_url is null or (length(recording_url) <= 300 and recording_url ~ '^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~/?=-]*)?$'))
);
create index if not exists temple_puja_slots_puja_idx on temple_puja_slots (temple_puja_id, starts_at);

drop trigger if exists temple_puja_slots_set_updated_at on temple_puja_slots;
create trigger temple_puja_slots_set_updated_at before update on temple_puja_slots
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- temple_puja_bookings
-- ---------------------------------------------------------------------------
create table if not exists temple_puja_bookings (
  id                      uuid primary key default gen_random_uuid(),
  reference               text not null,
  user_id                 uuid not null references users (id) on delete restrict,
  temple_id               uuid not null references temples (id) on delete restrict,
  temple_puja_id          uuid not null references temple_pujas (id) on delete restrict,
  slot_id                 uuid not null references temple_puja_slots (id) on delete restrict,
  viewing_mode            text not null,
  temple_slug             text not null,
  temple_name             text not null,
  temple_name_hi          text,
  temple_city             text not null,
  temple_legal_name       text not null,
  puja_name               text not null,
  puja_name_hi            text,
  devotee_name            text,
  sankalp_names           text,
  price_paise             integer not null,
  -- Snapshot of temples.commission_bps at booking time, and the commission it produced (rounded half up).
  commission_bps          integer not null,
  commission_paise        integer not null,
  status                  text not null default 'held',
  hold_expires_at         timestamptz,
  -- The payment: all null until `pay` creates the order.
  provider                text,
  provider_order_id       text,
  provider_payment_id     text,
  method                  text,
  failure_code            text,
  failure_reason          text,
  -- The Route transfer: price minus commission (CHECK). The recipient account is snapshotted with the order.
  transfer_account_id     text,
  transfer_id             text,
  transfer_paise          integer not null,
  transfer_status         text not null default 'pending',
  transfer_error          text,
  transfer_reversed_paise integer not null default 0,
  captured_at             timestamptz,
  cancel_reason           text,
  -- Admin refund (reverse the transfer first, then refund the payment).
  refunded_paise          integer not null default 0,
  refund_reason           text,
  refund_provider_id      text,
  refund_error            text,
  refunded_at             timestamptz,
  refunded_by             uuid references users (id) on delete set null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint temple_puja_bookings_reference_key unique (reference),
  constraint temple_puja_bookings_reference_check check (reference ~ '^TB-[A-Z0-9]{6}$'),
  constraint temple_puja_bookings_order_key unique (provider_order_id),
  constraint temple_puja_bookings_payment_key unique (provider_payment_id),
  constraint temple_puja_bookings_transfer_key unique (transfer_id),
  constraint temple_puja_bookings_status_check check (
    status in ('held', 'confirmed', 'cancelled', 'refunded', 'expired')),
  constraint temple_puja_bookings_mode_check check (viewing_mode in ('live', 'in_person', 'recording')),
  constraint temple_puja_bookings_provider_check check (provider is null or provider in ('razorpay', 'fake')),
  constraint temple_puja_bookings_transfer_status_check check (
    transfer_status in ('pending', 'processed', 'failed', 'reversed')),
  constraint temple_puja_bookings_sankalp_check check (sankalp_names is null or length(sankalp_names) <= 300),
  constraint temple_puja_bookings_commission_bps_check check (commission_bps between 0 and 10000),
  -- Commission is part of the price, never more; the temple always receives something.
  constraint temple_puja_bookings_commission_check check (
    price_paise > 0 and commission_paise >= 0 and commission_paise <= price_paise
    and transfer_paise > 0 and transfer_paise + commission_paise = price_paise),
  -- The transfer can never be anything but price minus commission.
  constraint temple_puja_bookings_transfer_check check (transfer_paise = price_paise - commission_paise),
  constraint temple_puja_bookings_reversed_check check (
    transfer_reversed_paise >= 0 and transfer_reversed_paise <= transfer_paise),
  constraint temple_puja_bookings_refunded_check check (refunded_paise >= 0 and refunded_paise <= price_paise),
  constraint temple_puja_bookings_refunded_status_check check ((status = 'refunded') = (refunded_paise > 0)),
  -- A held seat has a deadline; a confirmed / refunded booking was captured by one payment.
  constraint temple_puja_bookings_hold_check check (status <> 'held' or hold_expires_at is not null),
  constraint temple_puja_bookings_paid_check check (
    status not in ('confirmed', 'refunded') or (provider_payment_id is not null and captured_at is not null)),
  -- An order carries its split: provider, order and recipient account appear together.
  constraint temple_puja_bookings_order_group_check check (
    (provider_order_id is null) = (provider is null)
    and (provider_order_id is null) = (transfer_account_id is null))
);
create index if not exists temple_puja_bookings_user_idx on temple_puja_bookings (user_id, created_at desc);
create index if not exists temple_puja_bookings_slot_idx on temple_puja_bookings (slot_id, status);
create index if not exists temple_puja_bookings_temple_idx on temple_puja_bookings (temple_id, captured_at);
create index if not exists temple_puja_bookings_puja_idx on temple_puja_bookings (temple_puja_id);
create index if not exists temple_puja_bookings_status_idx on temple_puja_bookings (status, created_at desc);
-- Hold expiry sweep.
create index if not exists temple_puja_bookings_hold_idx on temple_puja_bookings (hold_expires_at)
  where status = 'held';
-- One live hold per devotee per slot (a double click or a retry cannot take two seats).
create unique index if not exists temple_puja_bookings_user_slot_held_key on temple_puja_bookings (user_id, slot_id)
  where status = 'held';
-- Transfers that are not settled (drift report / reconciliation).
create index if not exists temple_puja_bookings_transfer_open_idx on temple_puja_bookings (captured_at)
  where captured_at is not null and transfer_status <> 'processed';

drop trigger if exists temple_puja_bookings_set_updated_at on temple_puja_bookings;
create trigger temple_puja_bookings_set_updated_at before update on temple_puja_bookings
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: deny-all (no policies) on every Phase 7b table.
-- ---------------------------------------------------------------------------
alter table temple_pujas enable row level security;
alter table temple_puja_slots enable row level security;
alter table temple_puja_bookings enable row level security;
