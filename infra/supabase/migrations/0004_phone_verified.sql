-- 0004_phone_verified.sql
-- Phase 2 addendum: "Verified phone number: required to book" (docs/PHASE2_CONTRACT.md).
-- users.phone_verified_at is null until the API has seen a Firebase ID token whose phone_number
-- claim is OTP-backed (firebase.identities.phone). The API sets it once and never clears or edits
-- it, and no client-writable path touches it. src/db/schema/users.ts mirrors it. Safe to re-run.
--
-- Backfill: before this migration a phone was only ever stored from a Firebase `phone_number`
-- token claim, which exists only after Firebase verified the number by OTP (phone sign-in or
-- linking a phone to the account). So every row with phone_enc is already verified, and
-- created_at is the best available lower bound for "when". The update also fires the existing
-- updated_at trigger on those rows; that is harmless.
--
-- Table names are unqualified on purpose (like 0001 and 0003): they resolve through the
-- connection's search_path, which is `public` for db:apply and a throwaway schema in the tests.
-- No function or trigger is created here, so nothing depends on a pinned search_path.
--
-- Rollback (loses the verification timestamps; users would be asked to verify again at booking):
--   alter table users drop column if exists phone_verified_at;

alter table users add column if not exists phone_verified_at timestamptz;

update users
   set phone_verified_at = created_at
 where phone_enc is not null
   and phone_verified_at is null;
