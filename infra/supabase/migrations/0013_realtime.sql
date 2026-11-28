-- 0013_realtime.sql
-- Phase 6 slice 6b: in-app chat, trust flags, tracking summary, call sessions (docs/PHASE6_CONTRACT.md).
-- src/db/schema/realtime.ts mirrors it. Requires 0001 (users), 0010 (bookings). Safe to re-run.
-- Does NOT depend on 0012 (dispatch): the staff_permissions widening for `trust.review` is part of 0012.
--
-- Privacy: chat bodies are AES-GCM envelopes (body_enc, the PII envelope). `masked_body` holds the recipient's view
-- ONLY for a flagged message (matched spans replaced by bullets); an unflagged message has no plaintext at rest.
-- A purge job (24 h after completion, or at once when the pandit is un-assigned) nulls body_enc and masked_body and
-- stamps purged_at; the rows stay so flag counts and audit trails survive. No GPS is stored here: only one summary
-- row per booking at completion (distance, duration, ping count).
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (destroys chat, flags, tracking summaries and call logs):
--   drop table if exists call_sessions, booking_tracking_summary, trust_flags, chat_messages;

-- ---------------------------------------------------------------------------
-- chat_messages: one conversation per booking. Row order = (created_at, id).
-- client_id: the sender's retry key, so a re-sent message returns the stored one instead of a duplicate.
-- ---------------------------------------------------------------------------
create table if not exists chat_messages (
  id           uuid primary key default gen_random_uuid(),
  booking_id   uuid not null references bookings (id) on delete restrict,
  sender_id    uuid not null references users (id) on delete restrict,
  sender_role  text not null,
  body_enc     text,
  masked_body  text,
  flagged      boolean not null default false,
  client_id    text,
  created_at   timestamptz not null default now(),
  purged_at    timestamptz,
  constraint chat_messages_sender_role_check check (sender_role in ('customer', 'pandit')),
  constraint chat_messages_client_id_check check (client_id is null or length(client_id) between 1 and 80),
  constraint chat_messages_purged_check check (purged_at is null or (body_enc is null and masked_body is null)),
  constraint chat_messages_live_body_check check (purged_at is not null or body_enc is not null)
);
create index if not exists chat_messages_booking_idx on chat_messages (booking_id, created_at, id);
create index if not exists chat_messages_sender_idx on chat_messages (sender_id);
create unique index if not exists chat_messages_client_key
  on chat_messages (booking_id, sender_id, client_id) where client_id is not null;

-- ---------------------------------------------------------------------------
-- trust_flags: one row per flagged message. evidence holds matched CATEGORIES only, never raw text.
-- ---------------------------------------------------------------------------
create table if not exists trust_flags (
  id           uuid primary key default gen_random_uuid(),
  booking_id   uuid not null references bookings (id) on delete restrict,
  user_id      uuid not null references users (id) on delete restrict,
  message_id   uuid references chat_messages (id) on delete set null,
  kind         text not null default 'contact_sharing',
  severity     text not null default 'normal',
  evidence     jsonb not null default '{}'::jsonb,
  status       text not null default 'open',
  reviewed_by  uuid references users (id) on delete set null,
  reviewed_at  timestamptz,
  review_note  text,
  created_at   timestamptz not null default now(),
  constraint trust_flags_kind_check check (kind in ('contact_sharing')),
  constraint trust_flags_severity_check check (severity in ('normal', 'high')),
  constraint trust_flags_status_check check (status in ('open', 'reviewed', 'dismissed')),
  constraint trust_flags_evidence_check check (jsonb_typeof(evidence) = 'object'),
  constraint trust_flags_review_check check ((status = 'open') = (reviewed_at is null)),
  constraint trust_flags_note_check check (review_note is null or length(review_note) <= 500)
);
create unique index if not exists trust_flags_message_kind_key
  on trust_flags (message_id, kind) where message_id is not null;
create index if not exists trust_flags_queue_idx on trust_flags (status, created_at desc, id desc);
create index if not exists trust_flags_booking_user_idx on trust_flags (booking_id, user_id);
create index if not exists trust_flags_user_idx on trust_flags (user_id);
create index if not exists trust_flags_reviewed_by_idx on trust_flags (reviewed_by) where reviewed_by is not null;

-- ---------------------------------------------------------------------------
-- booking_tracking_summary: the ONLY place a trace of live tracking reaches Postgres (no coordinates).
-- ---------------------------------------------------------------------------
create table if not exists booking_tracking_summary (
  booking_id  uuid primary key references bookings (id) on delete restrict,
  distance_m  integer not null,
  duration_s  integer not null,
  ping_count  integer not null,
  started_at  timestamptz not null,
  ended_at    timestamptz not null,
  constraint booking_tracking_summary_nonneg_check check (distance_m >= 0 and duration_s >= 0 and ping_count >= 0),
  constraint booking_tracking_summary_range_check check (ended_at >= started_at)
);

-- ---------------------------------------------------------------------------
-- call_sessions: one row per call-token issuance (who asked, when, until when). No audio and no content.
-- ---------------------------------------------------------------------------
create table if not exists call_sessions (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references bookings (id) on delete restrict,
  user_id     uuid not null references users (id) on delete restrict,
  issued_at   timestamptz not null default now(),
  expires_at  timestamptz not null,
  constraint call_sessions_expiry_check check (expires_at > issued_at)
);
create index if not exists call_sessions_booking_idx on call_sessions (booking_id, issued_at);
create index if not exists call_sessions_user_idx on call_sessions (user_id);

-- ---------------------------------------------------------------------------
-- RLS: deny-all (no policies) on every Phase 6b table.
-- ---------------------------------------------------------------------------
alter table chat_messages enable row level security;
alter table trust_flags enable row level security;
alter table booking_tracking_summary enable row level security;
alter table call_sessions enable row level security;
