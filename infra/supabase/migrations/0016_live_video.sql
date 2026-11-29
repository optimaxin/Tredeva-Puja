-- 0016_live_video.sql
-- Phase 8a: live video puja over LiveKit (docs/PHASE8_CONTRACT.md, decisions 1-5). src/db/schema/live-video.ts mirrors it.
-- NOT applied live: the user applies it. Requires 0001 (users, set_updated_at), 0010 (bookings). Safe to re-run.
-- The staff_permissions check is NOT touched by this migration (the admin endpoints use the existing `bookings.manage`).
--
-- 1. live_sessions: one row per ONLINE booking (created lazily by the API). `room` is `booking-<id>`, the same room name the
--    audio-only call endpoints use, so a booking never has two rooms. `state` is the room lifecycle
--    (scheduled -> open -> live -> ended, or failed); `customer_joined_at` / `pandit_joined_at` come from LiveKit webhooks and
--    `live` means BOTH have joined. Recording is opt-in and dual-consented (decision 4): the customer's and the pandit's consent
--    are stored with who gave them, are immutable once the session is live (trigger), and recording can only be anything but
--    `none` / `failed` / `deleted` while BOTH consents exist (CHECK). Recordings live in a PRIVATE R2 bucket, never the public
--    catalog bucket; `recording_key` is the object key inside it.
-- 2. live_network_checks: the client-side pre-call probe, append-only, at most 20 per booking (trigger).
-- 3. live_session_events: append-only log. `event_key` (nullable) de-duplicates webhook deliveries per booking.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (loses live session state, consents and the recording index, but NOT the objects in R2):
--   drop table if exists live_session_events, live_network_checks, live_sessions;
--   drop function if exists live_sessions_guard(), live_sessions_online_only(), live_network_checks_cap(), live_append_only();

-- ---------------------------------------------------------------------------
-- live_sessions
-- ---------------------------------------------------------------------------
create table if not exists live_sessions (
  booking_id                   uuid primary key references bookings (id) on delete restrict,
  room                         text not null,
  state                        text not null default 'scheduled',
  opened_at                    timestamptz,
  started_at                   timestamptz,
  ended_at                     timestamptz,
  customer_joined_at           timestamptz,
  pandit_joined_at             timestamptz,
  recording_consent_at         timestamptz,
  recording_consent_by         uuid references users (id) on delete set null,
  pandit_recording_consent_at  timestamptz,
  pandit_recording_consent_by  uuid references users (id) on delete set null,
  recording_state              text not null default 'none',
  egress_id                    text,
  recording_key                text,
  recording_duration_seconds   integer,
  recording_expires_at         timestamptz,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now(),
  constraint live_sessions_room_check check (room ~ '^booking-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  constraint live_sessions_state_check check (state in ('scheduled', 'open', 'live', 'ended', 'failed')),
  constraint live_sessions_opened_check check (state not in ('open', 'live') or opened_at is not null),
  constraint live_sessions_started_check check (state not in ('live') or started_at is not null),
  constraint live_sessions_ended_check check ((state = 'ended') = (ended_at is not null)),
  constraint live_sessions_recording_state_check check (
    recording_state in ('none', 'starting', 'recording', 'processing', 'ready', 'failed', 'deleted')),
  constraint live_sessions_customer_consent_check check ((recording_consent_at is null) = (recording_consent_by is null)),
  -- A recording that exists or is being made needs BOTH consents (decision 4).
  constraint live_sessions_recording_consent_check check (
    recording_state in ('none', 'failed', 'deleted')
    or (recording_consent_at is not null and pandit_recording_consent_at is not null)),
  constraint live_sessions_egress_check check (
    recording_state not in ('recording', 'processing', 'ready') or egress_id is not null),
  constraint live_sessions_key_check check (
    (recording_state <> 'ready' or recording_key is not null)
    and (recording_state <> 'none' or recording_key is null)
    and (recording_key is null or length(recording_key) between 1 and 300)),
  constraint live_sessions_expiry_check check (recording_state <> 'ready' or recording_expires_at is not null),
  constraint live_sessions_duration_check check (
    recording_duration_seconds is null or recording_duration_seconds between 0 and 86400)
);
create index if not exists live_sessions_state_idx on live_sessions (state, created_at desc);
-- The retention sweep: ready recordings by expiry.
create index if not exists live_sessions_recording_expiry_idx on live_sessions (recording_expires_at)
  where recording_state = 'ready';
create index if not exists live_sessions_consent_by_idx on live_sessions (recording_consent_by)
  where recording_consent_by is not null;
create index if not exists live_sessions_pandit_consent_by_idx on live_sessions (pandit_recording_consent_by)
  where pandit_recording_consent_by is not null;

drop trigger if exists live_sessions_set_updated_at on live_sessions;
create trigger live_sessions_set_updated_at before update on live_sessions
  for each row execute function set_updated_at();

-- A session exists only for an online booking, and its room is the booking's room.
-- (No `set search_path` on purpose, like the 0010 triggers: names resolve through the connection's search_path.)
create or replace function live_sessions_online_only() returns trigger
language plpgsql
as $$
declare
  m text;
begin
  select mode into m from bookings where id = new.booking_id;
  if m is distinct from 'online' then
    raise exception 'live_sessions need an online booking' using errcode = '23514', constraint = 'live_sessions_online_check';
  end if;
  if new.room <> 'booking-' || new.booking_id::text then
    raise exception 'live_sessions.room must be booking-<booking id>' using errcode = '23514', constraint = 'live_sessions_room_match_check';
  end if;
  return new;
end;
$$;
drop trigger if exists live_sessions_online_only on live_sessions;
create trigger live_sessions_online_only before insert on live_sessions
  for each row execute function live_sessions_online_only();

-- Consent is immutable once the session is live (decision 4), and the room name never changes.
create or replace function live_sessions_guard() returns trigger
language plpgsql
as $$
begin
  if new.room <> old.room or new.booking_id <> old.booking_id then
    raise exception 'live_sessions room and booking are immutable' using errcode = '55000';
  end if;
  if old.state in ('live', 'ended') and (
       new.recording_consent_at is distinct from old.recording_consent_at
    or new.recording_consent_by is distinct from old.recording_consent_by
    or new.pandit_recording_consent_at is distinct from old.pandit_recording_consent_at
    or new.pandit_recording_consent_by is distinct from old.pandit_recording_consent_by) then
    raise exception 'recording consent cannot change once the session has started' using errcode = '55000';
  end if;
  return new;
end;
$$;
drop trigger if exists live_sessions_guard on live_sessions;
create trigger live_sessions_guard before update on live_sessions
  for each row execute function live_sessions_guard();

-- ---------------------------------------------------------------------------
-- live_network_checks: append-only, at most 20 per booking
-- ---------------------------------------------------------------------------
create table if not exists live_network_checks (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references bookings (id) on delete restrict,
  user_id     uuid not null references users (id) on delete restrict,
  down_kbps   integer not null,
  up_kbps     integer not null,
  rtt_ms      integer not null,
  verdict     text not null,
  created_at  timestamptz not null default now(),
  constraint live_network_checks_down_check check (down_kbps between 0 and 1000000),
  constraint live_network_checks_up_check check (up_kbps between 0 and 1000000),
  constraint live_network_checks_rtt_check check (rtt_ms between 0 and 60000),
  constraint live_network_checks_verdict_check check (verdict in ('good', 'audio_only', 'poor'))
);
create index if not exists live_network_checks_booking_idx on live_network_checks (booking_id, created_at desc);
create index if not exists live_network_checks_user_idx on live_network_checks (user_id);

create or replace function live_network_checks_cap() returns trigger
language plpgsql
as $$
begin
  -- Serialises the checks of one booking, so two concurrent inserts cannot both pass the count.
  perform pg_advisory_xact_lock(hashtextextended('live_network_checks:' || new.booking_id::text, 0));
  if (select count(*) from live_network_checks where booking_id = new.booking_id) >= 20 then
    raise exception 'at most 20 network checks per booking' using errcode = '23514', constraint = 'live_network_checks_cap';
  end if;
  return new;
end;
$$;
drop trigger if exists live_network_checks_cap on live_network_checks;
create trigger live_network_checks_cap before insert on live_network_checks
  for each row execute function live_network_checks_cap();

create or replace function live_append_only() returns trigger
language plpgsql
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '55000';
end;
$$;
drop trigger if exists live_network_checks_no_update on live_network_checks;
create trigger live_network_checks_no_update before update or delete on live_network_checks
  for each row execute function live_append_only();

-- ---------------------------------------------------------------------------
-- live_session_events: append-only log
-- ---------------------------------------------------------------------------
create table if not exists live_session_events (
  id          bigint generated by default as identity primary key,
  booking_id  uuid not null references bookings (id) on delete restrict,
  kind        text not null,
  actor_id    uuid references users (id) on delete set null,
  data        jsonb not null default '{}'::jsonb,
  -- De-duplication key (a LiveKit webhook id): the same key twice for a booking is one row.
  event_key   text,
  created_at  timestamptz not null default now(),
  constraint live_session_events_kind_check check (kind in (
    'room_opened', 'room_open_failed', 'token_issued', 'participant_joined', 'participant_left', 'live_started',
    'room_finished', 'recording_consent_granted', 'recording_consent_withdrawn', 'recording_starting',
    'recording_started', 'recording_ready', 'recording_failed', 'recording_skipped', 'recording_deleted',
    'recording_expired')),
  constraint live_session_events_data_check check (jsonb_typeof(data) = 'object'),
  constraint live_session_events_key_check check (event_key is null or length(event_key) between 1 and 200)
);
create index if not exists live_session_events_booking_idx on live_session_events (booking_id, id);
create unique index if not exists live_session_events_key_unique on live_session_events (booking_id, event_key)
  where event_key is not null;
create index if not exists live_session_events_actor_idx on live_session_events (actor_id)
  where actor_id is not null;

drop trigger if exists live_session_events_no_update on live_session_events;
create trigger live_session_events_no_update before update or delete on live_session_events
  for each row execute function live_append_only();

-- ---------------------------------------------------------------------------
-- RLS: deny-all (the API connects with a privileged role; anon/authenticated get nothing)
-- ---------------------------------------------------------------------------
alter table live_sessions enable row level security;
alter table live_network_checks enable row level security;
alter table live_session_events enable row level security;
