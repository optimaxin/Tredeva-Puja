-- 0011_seller_credit_notes.sql
-- Phase 5 follow-up (docs/PHASE5_CONTRACT.md, "Implementation notes (seller profile + credit notes)").
-- src/db/schema/bookings.ts and src/db/schema/seller.ts mirror it (the cap trigger lives only here).
-- Requires 0001 (users, set_updated_at), 0006 (staff_permissions), 0010 (invoices, refunds). Safe to re-run.
--
-- 1. staff_permissions: `settings.manage` (admin / super_admin hold it implicitly).
-- 2. seller_profile: the seller of record printed on GST invoices and credit notes, managed in the admin panel
--    (GET|PUT /admin/settings/seller). A singleton: id = 1. No row = not configured. The SELLER_* env vars remain an
--    OPTIONAL dev fallback.
-- 3. invoices.seller_snapshot: the seller as printed on each NEW invoice, so a credit note shows the same supplier
--    even if the profile is edited later (invoices issued before this migration have none; the credit note then uses
--    the profile at its own issue time).
-- 4. credit_notes + credit_note_counters: a GST credit note per refund that reached `processed` on an invoiced booking.
--    Own gapless numbering per fiscal year (TPCN/2026-27/000001), same advisory-lock + counter pattern as invoices.
--    The tax split is proportional to the refund against the invoice total and is STORED (never recomputed).
--    A trigger caps the sum of credit notes per invoice at the invoice total and ties each note to a processed refund
--    of the same booking.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (credit notes are tax documents: only before any real one was issued):
--   drop table if exists credit_notes, credit_note_counters, seller_profile;
--   alter table invoices drop column if exists seller_snapshot;
--   drop function if exists credit_notes_enforce_cap();
--   (and restore staff_permissions_permission_check from 0010 after deleting 'settings.manage' rows)

-- ---------------------------------------------------------------------------
-- staff_permissions: add settings.manage
-- ---------------------------------------------------------------------------
alter table staff_permissions
  drop constraint if exists staff_permissions_permission_check,
  add constraint staff_permissions_permission_check check (permission in (
    'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
    'pandits.manage', 'training.manage', 'policies.manage', 'users.view',
    'hiring.view', 'hiring.documents', 'hiring.review', 'hiring.accounts',
    'catalog.manage', 'bookings.manage', 'bookings.refund', 'pricing.manage',
    'settings.manage'));

-- ---------------------------------------------------------------------------
-- seller_profile (singleton)
-- ---------------------------------------------------------------------------
create table if not exists seller_profile (
  id          smallint primary key default 1,
  legal_name  text not null,
  gstin       text not null,
  address     text not null,
  state       text not null,
  updated_by  uuid references users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  constraint seller_profile_singleton_check check (id = 1),
  constraint seller_profile_legal_name_check check (length(btrim(legal_name)) between 2 and 200),
  constraint seller_profile_gstin_check
    check (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  constraint seller_profile_address_check check (length(btrim(address)) between 5 and 500),
  constraint seller_profile_state_check check (state in (
    'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
    'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
    'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
    'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh',
    'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep',
    'Puducherry'))
);

drop trigger if exists seller_profile_set_updated_at on seller_profile;
create trigger seller_profile_set_updated_at before update on seller_profile
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- invoices.seller_snapshot
-- ---------------------------------------------------------------------------
alter table invoices add column if not exists seller_snapshot jsonb;
alter table invoices drop constraint if exists invoices_seller_snapshot_check;
alter table invoices add constraint invoices_seller_snapshot_check
  check (seller_snapshot is null or jsonb_typeof(seller_snapshot) = 'object');

-- ---------------------------------------------------------------------------
-- credit notes
-- ---------------------------------------------------------------------------
create table if not exists credit_note_counters (
  fiscal_year  text primary key,
  last_number  integer not null default 0,
  constraint credit_note_counters_fy_check check (fiscal_year ~ '^[0-9]{4}-[0-9]{2}$')
);

create table if not exists credit_notes (
  id               uuid primary key default gen_random_uuid(),
  invoice_id       uuid not null references invoices (id) on delete restrict,
  refund_id        uuid not null references refunds (id) on delete restrict,
  number           text not null,
  -- The refund amount, GST inclusive (= taxable + gst).
  amount_paise     integer not null,
  taxable_paise    integer not null,
  gst_paise        integer not null,
  cgst_paise       integer not null default 0,
  sgst_paise       integer not null default 0,
  igst_paise       integer not null default 0,
  -- Same decision as the original invoice (copied from it, never recomputed): intra = CGST + SGST, inter = IGST.
  supply           text not null,
  storage_key      text not null,
  seller_snapshot  jsonb not null,
  issued_at        timestamptz not null default now(),
  emailed_at       timestamptz,
  created_at       timestamptz not null default now(),
  constraint credit_notes_refund_key unique (refund_id),
  constraint credit_notes_number_key unique (number),
  constraint credit_notes_number_check check (number ~ '^TPCN/[0-9]{4}-[0-9]{2}/[0-9]{6}$'),
  constraint credit_notes_supply_check check (supply in ('intra', 'inter')),
  constraint credit_notes_amounts_check check (
    amount_paise > 0 and taxable_paise >= 0 and gst_paise >= 0
    and cgst_paise >= 0 and sgst_paise >= 0 and igst_paise >= 0
    and taxable_paise + gst_paise = amount_paise
    and cgst_paise + sgst_paise + igst_paise = gst_paise),
  constraint credit_notes_supply_split_check check (
    (supply = 'intra' and igst_paise = 0) or (supply = 'inter' and cgst_paise = 0 and sgst_paise = 0)),
  constraint credit_notes_seller_check check (jsonb_typeof(seller_snapshot) = 'object')
);
create index if not exists credit_notes_invoice_idx on credit_notes (invoice_id);

-- Per invoice: sum(credit notes) <= invoice total, and the note must belong to a PROCESSED refund of the same booking.
-- Locks the invoice row, so concurrent inserts for one invoice serialise (the application also takes an advisory lock
-- per fiscal year for the numbering). (No `set search_path` on purpose: see refunds_enforce_cap in 0010.)
create or replace function credit_notes_enforce_cap() returns trigger
language plpgsql
as $$
declare
  invoice_total integer;
  invoice_booking uuid;
  committed integer;
begin
  select taxable_paise + gst_paise, booking_id into invoice_total, invoice_booking
    from invoices where id = new.invoice_id for update;
  if invoice_total is null then
    raise exception 'invoice % not found', new.invoice_id using errcode = '23503';
  end if;
  if not exists (
    select 1 from refunds r
     where r.id = new.refund_id and r.booking_id = invoice_booking and r.status = 'processed') then
    raise exception 'credit note needs a processed refund of the invoiced booking'
      using errcode = '23514', constraint = 'credit_notes_refund_check';
  end if;
  select coalesce(sum(amount_paise), 0) into committed
    from credit_notes where invoice_id = new.invoice_id and id <> new.id;
  if committed + new.amount_paise > invoice_total then
    raise exception 'credit notes exceed the invoice total'
      using errcode = '23514', constraint = 'credit_notes_cap_check';
  end if;
  return new;
end;
$$;
drop trigger if exists credit_notes_cap on credit_notes;
create trigger credit_notes_cap before insert or update of amount_paise, invoice_id, refund_id on credit_notes
  for each row execute function credit_notes_enforce_cap();

alter table seller_profile enable row level security;
alter table credit_note_counters enable row level security;
alter table credit_notes enable row level security;
