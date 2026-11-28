-- 0012_dispatch.sql
-- Phase 6a: dispatch core, door OTP and notifications (docs/PHASE6_CONTRACT.md, "Data model" and "Implementation notes (6a)").
-- src/db/schema/dispatch.ts mirrors it.
-- Requires 0001 (users, set_updated_at), 0005 (pandit_profiles), 0006 (staff_permissions), 0010 (bookings). Safe to re-run.
--
-- 1. dispatch_runs: one matching attempt for a booking (a booking can have several over its life: a first run, a manual
--    admin restart, a new run after an un-assign). At most ONE `active` run per booking (partial unique index).
-- 2. dispatch_offers: the sequential offers of a run. At most ONE `offered` offer per run (partial unique index): offers
--    go out one at a time. A pandit gets at most one offer per run.
-- 3. booking_otps: the 4 digit door OTP, created when the booking becomes `pandit_assigned` (never earlier). `otp_enc` is
--    an AES-GCM envelope (the customer must be able to read it back), `otp_hash` an HMAC (verification). The attempt
--    counter and the lock live in the row so they survive restarts.
-- 4. notifications / notification_deliveries / push_tokens: the one `notify()` service (in-app row, FCM web push, email).
-- 5. staff_permissions: the check is widened with `dispatch.manage` and `trust.review`. It lists EVERY permission the
--    backend knows (0006, 0010, 0011 and these two), so it does not depend on which migrations ran in which order.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (loses dispatch history, OTPs and notifications; only before real data matters):
--   drop table if exists notification_deliveries, notifications, push_tokens, booking_otps, dispatch_offers, dispatch_runs;
--   delete from staff_permissions where permission in ('dispatch.manage', 'trust.review');
--   alter table staff_permissions drop constraint if exists staff_permissions_permission_check,
--     add constraint staff_permissions_permission_check check (permission in (
--       'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve', 'pandits.manage',
--       'training.manage', 'policies.manage', 'users.view', 'hiring.view', 'hiring.documents',
--       'hiring.review', 'hiring.accounts', 'catalog.manage', 'bookings.manage', 'bookings.refund',
--       'pricing.manage', 'settings.manage'));

-- ---------------------------------------------------------------------------
-- dispatch_runs
-- ---------------------------------------------------------------------------
create table if not exists dispatch_runs (
  id                   uuid primary key default gen_random_uuid(),
  booking_id           uuid not null references bookings (id) on delete cascade,
  status               text not null default 'active',
  -- Why this run exists: the booking was confirmed inside the window, the scheduled start fired, an admin forced it,
  -- or a pandit was un-assigned.
  source               text not null default 'confirmed',
  -- Pandits that must not be offered this run (the one just un-assigned).
  excluded_pandit_ids  uuid[] not null default '{}',
  -- The ranked top N at the start of the run: [{ panditId, score, distanceKm, jobsLast7d, rating }]. No PII.
  candidate_snapshot   jsonb not null default '[]'::jsonb,
  finish_reason        text,
  started_at           timestamptz not null default now(),
  finished_at          timestamptz,
  constraint dispatch_runs_status_check
    check (status in ('active', 'assigned', 'manual', 'cancelled', 'exhausted')),
  constraint dispatch_runs_source_check
    check (source in ('confirmed', 'scheduled', 'admin', 'unassign')),
  constraint dispatch_runs_snapshot_check check (jsonb_typeof(candidate_snapshot) = 'array'),
  constraint dispatch_runs_finished_check check ((status = 'active') = (finished_at is null))
);
create unique index if not exists dispatch_runs_one_active_key on dispatch_runs (booking_id)
  where status = 'active';
create index if not exists dispatch_runs_booking_idx on dispatch_runs (booking_id, started_at desc);
create index if not exists dispatch_runs_status_idx on dispatch_runs (status, started_at desc);

-- ---------------------------------------------------------------------------
-- dispatch_offers
-- ---------------------------------------------------------------------------
create table if not exists dispatch_offers (
  id             uuid primary key default gen_random_uuid(),
  run_id         uuid not null references dispatch_runs (id) on delete cascade,
  booking_id     uuid not null references bookings (id) on delete cascade,
  pandit_id      uuid not null references pandit_profiles (id) on delete cascade,
  rank           smallint not null,
  status         text not null default 'offered',
  offered_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  -- When the offer left `offered` (accepted, rejected, or closed by the system).
  responded_at   timestamptz,
  reject_reason  text,
  reject_note    text,
  constraint dispatch_offers_status_check
    check (status in ('offered', 'accepted', 'rejected', 'expired', 'cancelled', 'failed')),
  constraint dispatch_offers_rank_check check (rank between 1 and 50),
  constraint dispatch_offers_expiry_check check (expires_at > offered_at),
  constraint dispatch_offers_responded_check check ((status = 'offered') = (responded_at is null)),
  constraint dispatch_offers_reject_reason_check
    check (reject_reason is null or reject_reason in ('busy', 'too_far', 'personal', 'other')),
  constraint dispatch_offers_reject_note_check check (reject_note is null or length(reject_note) <= 200)
);
create unique index if not exists dispatch_offers_run_pandit_key on dispatch_offers (run_id, pandit_id);
create unique index if not exists dispatch_offers_one_open_key on dispatch_offers (run_id)
  where status = 'offered';
create index if not exists dispatch_offers_booking_idx on dispatch_offers (booking_id);
create index if not exists dispatch_offers_pandit_idx on dispatch_offers (pandit_id, status, expires_at);

-- ---------------------------------------------------------------------------
-- booking_otps (door OTP)
-- ---------------------------------------------------------------------------
create table if not exists booking_otps (
  booking_id       uuid primary key references bookings (id) on delete cascade,
  otp_enc          text not null,
  otp_hash         text not null,
  attempts         smallint not null default 0,
  locked_until     timestamptz,
  verified_at      timestamptz,
  created_at       timestamptz not null default now(),
  regenerated_at   timestamptz,
  constraint booking_otps_attempts_check check (attempts >= 0)
);

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
create table if not exists notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users (id) on delete cascade,
  template    text not null,
  data        jsonb not null default '{}'::jsonb,
  priority    text not null default 'normal',
  -- Optional: re-running the code path that sends it (a retried job) must not notify twice.
  dedupe_key  text,
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  constraint notifications_priority_check check (priority in ('urgent', 'normal', 'low')),
  constraint notifications_data_check check (jsonb_typeof(data) = 'object'),
  constraint notifications_template_check check (length(template) between 1 and 60)
);
create index if not exists notifications_user_idx on notifications (user_id, created_at desc, id desc);
create index if not exists notifications_unread_idx on notifications (user_id) where read_at is null;
create unique index if not exists notifications_dedupe_key on notifications (user_id, dedupe_key)
  where dedupe_key is not null;

create table if not exists notification_deliveries (
  id               uuid primary key default gen_random_uuid(),
  notification_id  uuid not null references notifications (id) on delete cascade,
  channel          text not null,
  status           text not null default 'queued',
  error            text,
  attempted_at     timestamptz not null default now(),
  constraint notification_deliveries_channel_check check (channel in ('inapp', 'push', 'email')),
  constraint notification_deliveries_status_check check (status in ('queued', 'sent', 'failed', 'skipped'))
);
create index if not exists notification_deliveries_notification_idx
  on notification_deliveries (notification_id, channel);

-- ---------------------------------------------------------------------------
-- push_tokens (FCM web)
-- ---------------------------------------------------------------------------
create table if not exists push_tokens (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users (id) on delete cascade,
  token         text not null,
  platform      text not null default 'web',
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  constraint push_tokens_platform_check check (platform in ('web')),
  constraint push_tokens_token_check check (length(token) between 20 and 4096)
);
create unique index if not exists push_tokens_token_key on push_tokens (token);
create index if not exists push_tokens_user_idx on push_tokens (user_id);

-- ---------------------------------------------------------------------------
-- RLS: deny-all (no policies); only the API's service connection reads or writes these tables.
-- ---------------------------------------------------------------------------
alter table dispatch_runs enable row level security;
alter table dispatch_offers enable row level security;
alter table booking_otps enable row level security;
alter table notifications enable row level security;
alter table notification_deliveries enable row level security;
alter table push_tokens enable row level security;

-- ---------------------------------------------------------------------------
-- staff_permissions: add dispatch.manage and trust.review (the full list, see the header)
-- ---------------------------------------------------------------------------
alter table staff_permissions
  drop constraint if exists staff_permissions_permission_check,
  add constraint staff_permissions_permission_check check (permission in (
    'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
    'pandits.manage', 'training.manage', 'policies.manage', 'users.view',
    'hiring.view', 'hiring.documents', 'hiring.review', 'hiring.accounts',
    'catalog.manage', 'bookings.manage', 'bookings.refund', 'pricing.manage',
    'settings.manage', 'dispatch.manage', 'trust.review'));
