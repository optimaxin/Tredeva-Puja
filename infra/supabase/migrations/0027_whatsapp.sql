-- 0027_whatsapp.sql
-- Phase 12b: WhatsApp Business channel for notify() (backend/src/modules/notifications/whatsapp). NOT applied live.
-- Safe to re-run. src/db/schema/dispatch.ts mirrors it. RLS on, no policies (deny-all), as everywhere.
--
-- 1. notification_deliveries accepts channel 'whatsapp' and records the provider message id + its latest delivery status.
-- 2. whatsapp_consents: one row per user, the CURRENT consent. Nothing is ever sent without status = 'opted_in'.
-- 3. whatsapp_consent_events: append-only history of every opt-in / opt-out (who/how), kept for audit.

alter table notification_deliveries drop constraint if exists notification_deliveries_channel_check;
alter table notification_deliveries
  add constraint notification_deliveries_channel_check check (channel in ('inapp', 'push', 'email', 'whatsapp'));

alter table notification_deliveries add column if not exists provider_message_id text;
alter table notification_deliveries add column if not exists provider_status text;
alter table notification_deliveries add column if not exists provider_status_at timestamptz;
alter table notification_deliveries drop constraint if exists notification_deliveries_provider_status_check;
alter table notification_deliveries
  add constraint notification_deliveries_provider_status_check
  check (provider_status is null or provider_status in ('sent', 'delivered', 'read', 'failed'));
create index if not exists notification_deliveries_provider_message_idx
  on notification_deliveries (provider_message_id) where provider_message_id is not null;

create table if not exists whatsapp_consents (
  user_id     uuid primary key references users (id) on delete cascade,
  status      text not null,
  source      text not null,
  changed_at  timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  constraint whatsapp_consents_status_check check (status in ('opted_in', 'opted_out')),
  constraint whatsapp_consents_source_check check (source in ('app', 'whatsapp_reply', 'admin'))
);

create table if not exists whatsapp_consent_events (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users (id) on delete cascade,
  status      text not null,
  source      text not null,
  created_at  timestamptz not null default now(),
  constraint whatsapp_consent_events_status_check check (status in ('opted_in', 'opted_out')),
  constraint whatsapp_consent_events_source_check check (source in ('app', 'whatsapp_reply', 'admin'))
);
create index if not exists whatsapp_consent_events_user_idx on whatsapp_consent_events (user_id, created_at desc);

alter table whatsapp_consents enable row level security;
alter table whatsapp_consent_events enable row level security;

-- Rollback:
--   drop table if exists whatsapp_consent_events, whatsapp_consents;
--   drop index if exists notification_deliveries_provider_message_idx;
--   alter table notification_deliveries drop constraint if exists notification_deliveries_provider_status_check;
--   alter table notification_deliveries drop column if exists provider_status_at, drop column if exists provider_status,
--     drop column if exists provider_message_id;
--   delete from notification_deliveries where channel = 'whatsapp';
--   alter table notification_deliveries drop constraint notification_deliveries_channel_check;
--   alter table notification_deliveries add constraint notification_deliveries_channel_check
--     check (channel in ('inapp', 'push', 'email'));
