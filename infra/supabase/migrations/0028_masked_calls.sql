-- 0028_masked_calls.sql
-- Phase 12d: Exotel masked PSTN calls between a booking's customer and its pandit (docs/PHASE12 notes in calls module).
-- src/db/schema/masked-calls.ts mirrors it. NOT applied live: the user applies it. Safe to re-run.
-- No phone number is stored here: the numbers are decrypted from users only for the provider request and never persisted.

create table if not exists masked_calls (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references bookings (id) on delete restrict,
  initiator_user_id uuid not null references users (id) on delete restrict,
  initiator_party text not null check (initiator_party in ('customer', 'pandit')),
  provider text not null check (provider in ('exotel')),
  provider_call_id text,
  status text not null default 'requested'
    check (status in ('requested', 'in_progress', 'completed', 'failed', 'busy', 'no_answer', 'canceled')),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  failure_reason text,
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz
);

create index if not exists masked_calls_booking_idx on masked_calls (booking_id, requested_at desc);
create index if not exists masked_calls_user_idx on masked_calls (initiator_user_id, requested_at desc);
create unique index if not exists masked_calls_provider_call_key
  on masked_calls (provider, provider_call_id) where provider_call_id is not null;

alter table masked_calls enable row level security;

-- Rollback:
--   drop table if exists masked_calls;
