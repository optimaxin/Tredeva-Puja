-- 0026_mobile_support.sql
-- Phase 11 mobile backend support (docs/PHASE11_CONTRACT.md). src/db/schema/dispatch.ts + users.ts mirror it.
-- NOT applied live: the user applies it. Safe to re-run.
--
-- 1. push_tokens.platform accepts 'android' and 'ios' (Expo push token or raw FCM/APNs token) next to 'web'.
-- 2. users.deleted_at: set when the account was anonymised (DELETE /me). The row is never removed: bookings, ledger and
--    payout rows reference it with ON DELETE RESTRICT and must stay for legal retention.

alter table push_tokens drop constraint if exists push_tokens_platform_check;
alter table push_tokens
  add constraint push_tokens_platform_check check (platform in ('web', 'android', 'ios'));

alter table users add column if not exists deleted_at timestamptz;

-- Rollback:
--   alter table users drop column if exists deleted_at;
--   delete from push_tokens where platform <> 'web';
--   alter table push_tokens drop constraint push_tokens_platform_check;
--   alter table push_tokens add constraint push_tokens_platform_check check (platform in ('web'));
