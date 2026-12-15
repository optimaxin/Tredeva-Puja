-- 0031_shubh_muhurat.sql
-- Shubh Muhurat: an admin / staff-defined auspicious window for ONE puja. A slot that starts inside the window is
-- highlighted to the customer and priced `premium_bps` higher (default 600 = +6 %, high-demand time). src/db/schema/bookings.ts mirrors it.
-- RLS: enabled with NO policies (deny-all for anon/authenticated), as on every other table.
-- NOT applied live: the user applies it. Safe to re-run.
--
-- Rollback: drop table if exists shubh_muhurats;
create table if not exists shubh_muhurats (
  id            uuid primary key default gen_random_uuid(),
  puja_type_id  uuid not null references puja_types (id) on delete cascade,
  name_en       text not null,
  name_hi       text,
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  premium_bps   integer not null default 600,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint shubh_muhurats_window_check check (ends_at > starts_at),
  constraint shubh_muhurats_length_check check (ends_at - starts_at <= interval '1 day'),
  constraint shubh_muhurats_premium_check check (premium_bps between 0 and 3000),
  constraint shubh_muhurats_name_check check (length(btrim(name_en)) between 1 and 120)
);
create index if not exists shubh_muhurats_lookup_idx on shubh_muhurats (puja_type_id, starts_at) where active;
alter table shubh_muhurats enable row level security;
