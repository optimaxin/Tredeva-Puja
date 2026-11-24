-- 0007_hiring.sql
-- Phase 3 addendum 2: public pandit hiring applications (no login), admin-issued pandit accounts
-- (docs/PHASE3_CONTRACT.md). src/db/schema/hiring.ts mirrors it. Requires 0001, 0005, 0006. Safe to re-run.
--
-- A hiring application is a LEAD: it has no user until an admin creates the account (user_id is set on
-- conversion). The applicant holds a random access token; only its sha256 is stored. PII follows the
-- 0001/0005 rules: phone/email/PAN are AES-256-GCM envelopes with HMAC blind indexes (same column labels
-- as users/pandit_profiles, so the ciphertext is copied verbatim on conversion); the Aadhaar number is never
-- stored, only sha256(pepper + number). Documents live in the private kyc-documents bucket under
-- applications/<application id>/...; this schema only holds the object path.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Also here:
--   * users.must_change_password / users.password_baseline_at: admin-issued temporary passwords must be
--     changed at first login; the baseline is Firebase's tokensValidAfterTime at issue time, used to check
--     the password really changed.
--   * staff_permissions.permission check widened with the four hiring.* permissions.
--
-- Table names are unqualified on purpose (like 0001): they resolve through the connection's search_path.
--
-- Rollback (destroys all hiring data; only before real applications exist):
--   alter table staff_permissions drop constraint if exists staff_permissions_permission_check,
--     add constraint staff_permissions_permission_check check (permission in (
--       'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
--       'pandits.manage', 'training.manage', 'policies.manage', 'users.view'));  -- after deleting hiring.* rows
--   alter table users drop column if exists password_baseline_at, drop column if exists must_change_password;
--   drop table if exists hiring_interviews, hiring_status_events, hiring_documents, hiring_applications;

alter table users add column if not exists must_change_password boolean not null default false;
alter table users add column if not exists password_baseline_at timestamptz;

-- ---------------------------------------------------------------------------
-- hiring_applications
-- ---------------------------------------------------------------------------
create table if not exists hiring_applications (
  id                   uuid primary key default gen_random_uuid(),
  reference_code       text not null,
  access_token_hash    text not null,
  status               text not null default 'draft',
  full_name            text,
  phone_enc            text,
  phone_hash           text,
  email_enc            text,
  email_hash           text,
  city                 text,
  state                text,
  date_of_birth        date,
  gender               text,
  bio                  text,
  education            jsonb not null default '[]'::jsonb,
  experience_years     integer,
  specializations      text[] not null default '{}',
  languages            text[] not null default '{}',
  service_location     geography(Point, 4326),
  service_radius_km    integer,
  service_address_text text,
  weekly_availability  jsonb not null default '[]'::jsonb,
  pan_enc              text,
  pan_hash             text,
  pan_last4            text,
  aadhaar_hash         text,
  consent_accepted_at  timestamptz,
  consent_ip           text,
  review_note          text,
  submitted_at         timestamptz,
  user_id              uuid references users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint hiring_applications_status_check check (status in (
    'draft', 'submitted', 'changes_requested', 'interview_scheduled', 'passed',
    'rejected', 'account_created')),
  constraint hiring_applications_gender_check check (gender is null or gender in ('male', 'female', 'other')),
  constraint hiring_applications_experience_check
    check (experience_years is null or experience_years between 0 and 80),
  constraint hiring_applications_radius_check
    check (service_radius_km is null or service_radius_km between 1 and 100),
  constraint hiring_applications_service_area_check
    check ((service_location is null) = (service_radius_km is null)),
  constraint hiring_applications_education_check check (jsonb_typeof(education) = 'array'),
  constraint hiring_applications_weekly_check check (jsonb_typeof(weekly_availability) = 'array'),
  -- a user is attached only once the account exists. (The reverse is not enforced: deleting the user
  -- sets user_id to null and the application keeps its history as account_created.)
  constraint hiring_applications_user_check check (user_id is null or status = 'account_created')
);

create unique index if not exists hiring_applications_reference_code_key
  on hiring_applications (reference_code);
create unique index if not exists hiring_applications_access_token_hash_key
  on hiring_applications (access_token_hash);
create unique index if not exists hiring_applications_user_id_key
  on hiring_applications (user_id) where user_id is not null;
-- One OPEN application per identity: drafts and rejected applications do not hold the identity.
create unique index if not exists hiring_applications_aadhaar_hash_key
  on hiring_applications (aadhaar_hash)
  where aadhaar_hash is not null and status not in ('draft', 'rejected');
create unique index if not exists hiring_applications_pan_hash_key
  on hiring_applications (pan_hash)
  where pan_hash is not null and status not in ('draft', 'rejected');
create index if not exists hiring_applications_status_idx
  on hiring_applications (status, submitted_at, id);
create index if not exists hiring_applications_created_at_id_idx
  on hiring_applications (created_at desc, id desc);
-- draft purge candidates (the purge job itself is not built yet)
create index if not exists hiring_applications_draft_idx
  on hiring_applications (updated_at) where status = 'draft';
create index if not exists hiring_applications_service_location_gist_idx
  on hiring_applications using gist (service_location);

drop trigger if exists hiring_applications_set_updated_at on hiring_applications;
create trigger hiring_applications_set_updated_at before update on hiring_applications
  for each row execute function set_updated_at();
alter table hiring_applications enable row level security;

-- ---------------------------------------------------------------------------
-- hiring_documents (same shape and limits as pandit_documents)
-- ---------------------------------------------------------------------------
create table if not exists hiring_documents (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references hiring_applications (id) on delete cascade,
  kind           text not null,
  storage_path   text not null,
  mime_type      text not null,
  size_bytes     integer not null,
  review         text not null default 'uploaded',
  review_note    text,
  reviewed_by    uuid references users (id) on delete set null,
  reviewed_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint hiring_documents_kind_check
    check (kind in ('photo', 'aadhaar', 'pan', 'education', 'experience', 'other')),
  constraint hiring_documents_review_check check (review in ('uploaded', 'accepted', 'rejected')),
  constraint hiring_documents_mime_check
    check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  constraint hiring_documents_size_check check (size_bytes between 1 and 5242880)
);
create unique index if not exists hiring_documents_storage_path_key on hiring_documents (storage_path);
create index if not exists hiring_documents_application_idx on hiring_documents (application_id, created_at);
create unique index if not exists hiring_documents_single_kind_key
  on hiring_documents (application_id, kind) where kind in ('photo', 'aadhaar', 'pan');
drop trigger if exists hiring_documents_set_updated_at on hiring_documents;
create trigger hiring_documents_set_updated_at before update on hiring_documents
  for each row execute function set_updated_at();
alter table hiring_documents enable row level security;

-- ---------------------------------------------------------------------------
-- hiring_status_events (append-only; actor null = the applicant)
-- ---------------------------------------------------------------------------
create table if not exists hiring_status_events (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references hiring_applications (id) on delete cascade,
  from_status    text,
  to_status      text not null,
  action         text not null,
  note           text,
  actor_user_id  uuid references users (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists hiring_status_events_application_idx
  on hiring_status_events (application_id, created_at desc, id desc);
alter table hiring_status_events enable row level security;

-- ---------------------------------------------------------------------------
-- hiring_interviews
-- ---------------------------------------------------------------------------
create table if not exists hiring_interviews (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references hiring_applications (id) on delete cascade,
  scheduled_at   timestamptz not null,
  meet_url       text not null,
  outcome        text not null default 'scheduled',
  note           text,
  scheduled_by   uuid references users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint hiring_interviews_outcome_check
    check (outcome in ('scheduled', 'passed', 'failed', 'no_show')),
  constraint hiring_interviews_meet_url_check check (meet_url ~ '^https://')
);
create index if not exists hiring_interviews_application_idx
  on hiring_interviews (application_id, scheduled_at desc);
create unique index if not exists hiring_interviews_one_open_key
  on hiring_interviews (application_id) where outcome = 'scheduled';
drop trigger if exists hiring_interviews_set_updated_at on hiring_interviews;
create trigger hiring_interviews_set_updated_at before update on hiring_interviews
  for each row execute function set_updated_at();
alter table hiring_interviews enable row level security;

-- ---------------------------------------------------------------------------
-- staff_permissions: add the hiring.* permissions (one ALTER TABLE, no window without a constraint)
-- ---------------------------------------------------------------------------
alter table staff_permissions
  drop constraint if exists staff_permissions_permission_check,
  add constraint staff_permissions_permission_check check (permission in (
    'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
    'pandits.manage', 'training.manage', 'policies.manage', 'users.view',
    'hiring.view', 'hiring.documents', 'hiring.review', 'hiring.accounts'));
