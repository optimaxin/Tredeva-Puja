-- 0014_temples.sql
-- Phase 7a: temples, onboarding, Razorpay Route linked accounts, chadawa (offerings, quotes, transactions, receipts)
-- (docs/PHASE7_CONTRACT.md). src/db/schema/temples.ts mirrors it. NOT applied live: the user applies it.
-- Requires 0001 (users, set_updated_at), 0006 (staff_permissions), 0010 (outbox, admin_audit_log lives in 0001), PostGIS (0000).
-- Safe to re-run.
--
-- 1. temples: the public directory (status draft / onboarding / active / suspended).
-- 2. temple_onboarding: one row per temple: trust document (private storage key), bank (AES-GCM envelope + last4 only),
--    video verification notes, activation. The bank number is NEVER readable here: only `bank_account_enc`.
-- 3. temple_linked_accounts: the Razorpay Route linked account mirrored from the provider.
-- 4. bookable_temples: THE rule for "can take money": temples.status = 'active' AND linked account `activated`.
-- 5. chadawa_offerings, chadawa_config (versioned, one active, placeholder flag), chadawa_quotes, chadawa_transactions
--    (transfer_paise = offering_paise is a CHECK), chadawa_receipts + chadawa_receipt_counters (gapless per FY).
-- 6. staff_permissions: the check lists ALL 19 existing permissions plus temples.manage, temples.settlement, chadawa.manage.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else. The view is
-- security_invoker and not granted to the API roles.
--
-- Rollback (loses temple and chadawa data; only before real money exists):
--   drop view if exists bookable_temples;
--   drop table if exists chadawa_receipts, chadawa_receipt_counters, chadawa_transactions, chadawa_quotes,
--     chadawa_config, chadawa_offerings, temple_linked_accounts, temple_onboarding, temples;
--   delete from staff_permissions where permission in ('temples.manage', 'temples.settlement', 'chadawa.manage');
--   (and restore staff_permissions_permission_check from 0012 without the three new values)

-- ---------------------------------------------------------------------------
-- staff_permissions: ALL existing permissions (0006, 0010, 0011, 0012) + the three new ones
-- ---------------------------------------------------------------------------
alter table staff_permissions
  drop constraint if exists staff_permissions_permission_check,
  add constraint staff_permissions_permission_check check (permission in (
    'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
    'pandits.manage', 'training.manage', 'policies.manage', 'users.view',
    'hiring.view', 'hiring.documents', 'hiring.review', 'hiring.accounts',
    'catalog.manage', 'bookings.manage', 'bookings.refund', 'pricing.manage',
    'settings.manage', 'dispatch.manage', 'trust.review',
    'temples.manage', 'temples.settlement', 'chadawa.manage'));

-- ---------------------------------------------------------------------------
-- temples
-- ---------------------------------------------------------------------------
create table if not exists temples (
  id               uuid primary key default gen_random_uuid(),
  slug             text not null,
  name             text not null,
  name_hi          text,
  -- The trust's legal name (printed on receipts, matched against the bank account holder).
  legal_name       text not null,
  registration_no  text,
  city             text not null,
  state            text not null,
  deity_slugs      text[] not null default '{}',
  description      text,
  description_hi   text,
  images           jsonb not null default '[]'::jsonb,
  location         geography(Point, 4326),
  -- Trideva's commission on temple pujas (7b). Chadawa transfers 100% of the offering regardless.
  commission_bps   integer not null default 0,
  status           text not null default 'draft',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint temples_slug_key unique (slug),
  constraint temples_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  constraint temples_name_check check (length(btrim(name)) between 2 and 200),
  constraint temples_legal_name_check check (length(btrim(legal_name)) between 2 and 200),
  constraint temples_status_check check (status in ('draft', 'onboarding', 'active', 'suspended')),
  constraint temples_commission_check check (commission_bps between 0 and 10000),
  constraint temples_images_check check (jsonb_typeof(images) = 'array')
);
create index if not exists temples_status_city_idx on temples (status, city);
create index if not exists temples_deity_slugs_idx on temples using gin (deity_slugs);
create index if not exists temples_location_idx on temples using gist (location);

drop trigger if exists temples_set_updated_at on temples;
create trigger temples_set_updated_at before update on temples
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- temple_onboarding (one row per temple; created with the temple)
-- ---------------------------------------------------------------------------
create table if not exists temple_onboarding (
  temple_id              uuid primary key references temples (id) on delete cascade,
  -- Step 1: trust document in the private bucket (key prefix temples/<templeId>/).
  document_kind          text,
  document_key           text,
  document_mime          text,
  document_uploaded_at   timestamptz,
  document_uploaded_by   uuid references users (id) on delete set null,
  -- Step 2: bank account. Only the AES-GCM envelope of the number is stored; last4 + IFSC + holder are readable.
  bank_holder_name       text,
  bank_ifsc              text,
  bank_account_enc       text,
  bank_last4             text,
  bank_updated_at        timestamptz,
  bank_verified_at       timestamptz,
  bank_verified_by       uuid references users (id) on delete set null,
  -- Step 3: video verification (free-text notes by the admin who did the call).
  video_notes            text,
  video_verified_at      timestamptz,
  video_verified_by      uuid references users (id) on delete set null,
  -- Activation (set only by temples.manage after all steps are done).
  activated_at           timestamptz,
  activated_by           uuid references users (id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint temple_onboarding_document_kind_check check (
    document_kind is null or document_kind in ('trust_deed', 'registration_certificate', 'society_certificate', 'other')),
  constraint temple_onboarding_document_pair_check check ((document_kind is null) = (document_key is null)),
  constraint temple_onboarding_ifsc_check check (bank_ifsc is null or bank_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  constraint temple_onboarding_last4_check check (bank_last4 is null or bank_last4 ~ '^[0-9A-Za-z]{1,4}$'),
  constraint temple_onboarding_bank_group_check check (
    (bank_account_enc is null) = (bank_last4 is null)
    and (bank_account_enc is null) = (bank_ifsc is null)
    and (bank_account_enc is null) = (bank_holder_name is null)),
  -- Verification needs a bank account on file.
  constraint temple_onboarding_bank_verified_check check (bank_verified_at is null or bank_account_enc is not null),
  constraint temple_onboarding_video_check check (video_verified_at is null or video_notes is not null)
);
create unique index if not exists temple_onboarding_document_key_key on temple_onboarding (document_key)
  where document_key is not null;

drop trigger if exists temple_onboarding_set_updated_at on temple_onboarding;
create trigger temple_onboarding_set_updated_at before update on temple_onboarding
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- temple_linked_accounts: Razorpay Route linked account (a missing row = not_started)
-- ---------------------------------------------------------------------------
create table if not exists temple_linked_accounts (
  id                      uuid primary key default gen_random_uuid(),
  temple_id               uuid not null references temples (id) on delete cascade,
  -- Razorpay linked account id (acc_...). Unique: one temple per account.
  provider_account_id     text not null,
  -- Razorpay Route product configuration id (acc_prd_...), known after the product was requested.
  provider_product_id     text,
  status                  text not null default 'created',
  status_detail           text,
  settlement_submitted_at timestamptz,
  last_synced_at          timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint temple_linked_accounts_temple_key unique (temple_id),
  constraint temple_linked_accounts_account_key unique (provider_account_id),
  constraint temple_linked_accounts_status_check check (status in (
    'not_started', 'created', 'needs_clarification', 'under_review', 'activated', 'rejected', 'suspended')),
  constraint temple_linked_accounts_account_id_check check (provider_account_id ~ '^[A-Za-z0-9_]{3,64}$')
);
create unique index if not exists temple_linked_accounts_product_key on temple_linked_accounts (provider_product_id)
  where provider_product_id is not null;

drop trigger if exists temple_linked_accounts_set_updated_at on temple_linked_accounts;
create trigger temple_linked_accounts_set_updated_at before update on temple_linked_accounts
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- bookable_temples: a temple can take money ONLY when it is active AND its linked account is activated.
-- Every public query and every order creation reads this view (decision 4).
-- ---------------------------------------------------------------------------
create or replace view bookable_temples with (security_invoker = true) as
  select t.id
    from temples t
    join temple_linked_accounts la on la.temple_id = t.id
   where t.status = 'active' and la.status = 'activated';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on bookable_temples from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on bookable_temples from authenticated';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- chadawa_offerings: what a devotee can offer at a temple. amount_paise null = custom amount in [min, max].
-- ---------------------------------------------------------------------------
create table if not exists chadawa_offerings (
  id              uuid primary key default gen_random_uuid(),
  temple_id       uuid not null references temples (id) on delete cascade,
  slug            text not null,
  name            text not null,
  name_hi         text,
  description     text,
  description_hi  text,
  amount_paise    integer,
  min_paise       integer not null,
  max_paise       integer not null,
  is_active       boolean not null default true,
  sort            integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint chadawa_offerings_temple_slug_key unique (temple_id, slug),
  constraint chadawa_offerings_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  constraint chadawa_offerings_name_check check (length(btrim(name)) between 1 and 200),
  constraint chadawa_offerings_range_check check (min_paise > 0 and max_paise >= min_paise),
  constraint chadawa_offerings_amount_check check (
    amount_paise is null or (amount_paise >= min_paise and amount_paise <= max_paise))
);
create index if not exists chadawa_offerings_temple_idx on chadawa_offerings (temple_id, sort, name);

drop trigger if exists chadawa_offerings_set_updated_at on chadawa_offerings;
create trigger chadawa_offerings_set_updated_at before update on chadawa_offerings
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- chadawa_config: versioned convenience-fee configuration (same rules as pricing_config: one active row, placeholder flag).
-- ---------------------------------------------------------------------------
create table if not exists chadawa_config (
  version         integer generated by default as identity primary key,
  is_active       boolean not null default false,
  is_placeholder  boolean not null default true,
  data            jsonb not null,
  created_by      uuid references users (id) on delete set null,
  created_at      timestamptz not null default now(),
  note            text,
  constraint chadawa_config_data_check check (jsonb_typeof(data) = 'object')
);
create unique index if not exists chadawa_config_one_active_key on chadawa_config (is_active) where is_active;

-- Placeholder seed (INVENTED numbers, refused in prod by CONFIG_PLACEHOLDER until the business confirms them).
insert into chadawa_config (is_active, is_placeholder, data, note)
select true, true,
  '{"feeBps": 300, "feeMinPaise": 1000, "feeMaxPaise": 50000, "gstOnFeeBps": 1800, "minOfferingPaise": 10000, "maxOfferingPaise": 10000000}'::jsonb,
  'placeholder seed: replace with business-confirmed numbers'
where not exists (select 1 from chadawa_config);

-- ---------------------------------------------------------------------------
-- chadawa_quotes: the price a devotee saw (15 minutes). One transaction at most per quote.
-- ---------------------------------------------------------------------------
create table if not exists chadawa_quotes (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references users (id) on delete restrict,
  temple_id       uuid not null references temples (id) on delete restrict,
  offering_id     uuid not null references chadawa_offerings (id) on delete restrict,
  offering_paise  integer not null,
  fee_paise       integer not null,
  fee_gst_paise   integer not null default 0,
  total_paise     integer not null,
  config_version  integer not null references chadawa_config (version) on delete restrict,
  sankalp_names   text,
  expires_at      timestamptz not null,
  created_at      timestamptz not null default now(),
  constraint chadawa_quotes_amounts_check check (
    offering_paise > 0 and fee_paise >= 0 and fee_gst_paise >= 0 and fee_gst_paise <= fee_paise
    and total_paise = offering_paise + fee_paise),
  constraint chadawa_quotes_sankalp_check check (sankalp_names is null or length(sankalp_names) <= 300)
);
create index if not exists chadawa_quotes_user_idx on chadawa_quotes (user_id, created_at desc);
create index if not exists chadawa_quotes_temple_idx on chadawa_quotes (temple_id);
create index if not exists chadawa_quotes_offering_idx on chadawa_quotes (offering_id);

-- ---------------------------------------------------------------------------
-- chadawa_transactions: one paid (or abandoned) offering. Names are SNAPSHOTS: later temple edits never change a receipt.
-- ---------------------------------------------------------------------------
create table if not exists chadawa_transactions (
  id                      uuid primary key default gen_random_uuid(),
  reference               text not null,
  quote_id                uuid not null references chadawa_quotes (id) on delete restrict,
  user_id                 uuid not null references users (id) on delete restrict,
  temple_id               uuid not null references temples (id) on delete restrict,
  offering_id             uuid not null references chadawa_offerings (id) on delete restrict,
  temple_slug             text not null,
  temple_name             text not null,
  temple_name_hi          text,
  temple_legal_name       text not null,
  temple_registration_no  text,
  offering_name           text not null,
  offering_name_hi        text,
  devotee_name            text,
  sankalp_names           text,
  offering_paise          integer not null,
  fee_paise               integer not null,
  fee_gst_paise           integer not null default 0,
  total_paise             integer not null,
  status                  text not null default 'created',
  provider                text not null,
  provider_order_id       text not null,
  provider_payment_id     text,
  method                  text,
  failure_code            text,
  failure_reason          text,
  -- The Route transfer: ALWAYS exactly the offering (check below). The recipient account is snapshotted.
  transfer_account_id     text not null,
  transfer_id             text,
  transfer_paise          integer not null,
  transfer_status         text not null default 'pending',
  transfer_error          text,
  transfer_reversed_paise integer not null default 0,
  captured_at             timestamptz,
  -- Admin refund (reverse the transfer first, then refund the payment).
  refunded_paise          integer not null default 0,
  refund_reason           text,
  refund_provider_id      text,
  refund_error            text,
  refunded_at             timestamptz,
  refunded_by             uuid references users (id) on delete set null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint chadawa_transactions_reference_key unique (reference),
  constraint chadawa_transactions_reference_check check (reference ~ '^TC-[A-Z0-9]{6}$'),
  constraint chadawa_transactions_quote_key unique (quote_id),
  constraint chadawa_transactions_order_key unique (provider_order_id),
  constraint chadawa_transactions_payment_key unique (provider_payment_id),
  constraint chadawa_transactions_transfer_key unique (transfer_id),
  constraint chadawa_transactions_status_check check (status in ('created', 'paid', 'failed', 'refunded')),
  constraint chadawa_transactions_provider_check check (provider in ('razorpay', 'fake')),
  constraint chadawa_transactions_transfer_status_check check (
    transfer_status in ('pending', 'processed', 'failed', 'reversed')),
  constraint chadawa_transactions_amounts_check check (
    offering_paise > 0 and fee_paise >= 0 and fee_gst_paise >= 0 and fee_gst_paise <= fee_paise
    and total_paise = offering_paise + fee_paise),
  -- 100% of the offering goes to the temple, the fee stays with Trideva: the transfer can never be anything else.
  constraint chadawa_transactions_transfer_check check (transfer_paise = offering_paise),
  -- Money out can never exceed what came in / what was transferred.
  constraint chadawa_transactions_reversed_check check (
    transfer_reversed_paise >= 0 and transfer_reversed_paise <= transfer_paise),
  constraint chadawa_transactions_refunded_check check (refunded_paise >= 0 and refunded_paise <= total_paise),
  constraint chadawa_transactions_paid_check check (
    status not in ('paid', 'refunded') or (provider_payment_id is not null and captured_at is not null)),
  constraint chadawa_transactions_refunded_status_check check (
    (status = 'refunded') = (refunded_paise > 0))
);
create index if not exists chadawa_transactions_user_idx on chadawa_transactions (user_id, created_at desc);
create index if not exists chadawa_transactions_temple_idx on chadawa_transactions (temple_id, created_at desc);
create index if not exists chadawa_transactions_offering_idx on chadawa_transactions (offering_id);
create index if not exists chadawa_transactions_status_idx on chadawa_transactions (status, created_at desc);
create index if not exists chadawa_transactions_transfer_open_idx on chadawa_transactions (captured_at)
  where status = 'paid' and transfer_status <> 'processed';

drop trigger if exists chadawa_transactions_set_updated_at on chadawa_transactions;
create trigger chadawa_transactions_set_updated_at before update on chadawa_transactions
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- receipts: TR/2026-27/000123, gapless per fiscal year through the counter row (same approach as invoices).
-- ---------------------------------------------------------------------------
create table if not exists chadawa_receipt_counters (
  fiscal_year  text primary key,
  last_number  integer not null default 0,
  constraint chadawa_receipt_counters_fy_check check (fiscal_year ~ '^[0-9]{4}-[0-9]{2}$')
);

create table if not exists chadawa_receipts (
  id              uuid primary key default gen_random_uuid(),
  transaction_id  uuid not null references chadawa_transactions (id) on delete restrict,
  number          text not null,
  storage_key     text not null,
  issued_at       timestamptz not null default now(),
  emailed_at      timestamptz,
  created_at      timestamptz not null default now(),
  constraint chadawa_receipts_transaction_key unique (transaction_id),
  constraint chadawa_receipts_number_key unique (number),
  constraint chadawa_receipts_number_check check (number ~ '^TR/[0-9]{4}-[0-9]{2}/[0-9]{6}$')
);

-- ---------------------------------------------------------------------------
-- RLS: deny-all (no policies) on every Phase 7a table.
-- ---------------------------------------------------------------------------
alter table temples enable row level security;
alter table temple_onboarding enable row level security;
alter table temple_linked_accounts enable row level security;
alter table chadawa_offerings enable row level security;
alter table chadawa_config enable row level security;
alter table chadawa_quotes enable row level security;
alter table chadawa_transactions enable row level security;
alter table chadawa_receipt_counters enable row level security;
alter table chadawa_receipts enable row level security;
