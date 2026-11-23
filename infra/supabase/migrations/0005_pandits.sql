-- 0005_pandits.sql
-- Phase 3: pandit onboarding, verification state machine, KYC documents, bank, availability,
-- training and policy acknowledgment (docs/PHASE3_CONTRACT.md). src/db/schema/pandits.ts mirrors it.
-- Requires 0001 (users, set_updated_at) and 0000 (postgis). Safe to re-run.
--
-- PII: pan_enc / account_number_enc are AES-256-GCM envelopes written by the API; pan_hash is an
-- HMAC blind index; aadhaar_hash is sha256(pepper + number). The Aadhaar number itself is never stored.
-- Documents live in a PRIVATE Storage bucket; this schema only holds the object path.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), same rule as 0001.
-- The view available_pandits is security_invoker so it can never be used to read around RLS.
--
-- Table names are unqualified on purpose (like 0001): they resolve through the connection's
-- search_path (`public` for db:apply, a throwaway schema in the integration tests).
--
-- Rollback (destroys all pandit data; only before real pandits exist):
--   drop view if exists available_pandits;
--   drop table if exists pandit_policy_acks, policies, pandit_training_progress, training_modules,
--     pandit_blocked_dates, pandit_weekly_availability, pandit_interviews, pandit_bank_accounts,
--     pandit_documents, pandit_status_events, pandit_profiles;

-- ---------------------------------------------------------------------------
-- pandit_profiles: one per user; `status` is the verification state machine
-- ---------------------------------------------------------------------------
create table if not exists pandit_profiles (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references users (id) on delete cascade,
  status              text not null default 'pending',
  full_name           text,
  date_of_birth       date,
  gender              text,
  bio                 text,
  education           jsonb not null default '[]'::jsonb,
  experience_years    integer,
  specializations     text[] not null default '{}',
  languages           text[] not null default '{}',
  service_location    geography(Point, 4326),
  service_radius_km   integer,
  service_address_text text,
  pan_enc             text,
  pan_hash            text,
  pan_last4           text,
  aadhaar_hash        text,
  is_online           boolean not null default false,
  review_note         text,
  submitted_at        timestamptz,
  approved_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint pandit_profiles_status_check check (status in (
    'pending', 'documents_submitted', 'interview_scheduled', 'trial_puja',
    'approved', 'rejected', 'suspended', 'deactivated')),
  constraint pandit_profiles_gender_check check (gender is null or gender in ('male', 'female', 'other')),
  constraint pandit_profiles_experience_check
    check (experience_years is null or experience_years between 0 and 80),
  constraint pandit_profiles_radius_check
    check (service_radius_km is null or service_radius_km between 1 and 100),
  -- service location and radius are both set or both null
  constraint pandit_profiles_service_area_check
    check ((service_location is null) = (service_radius_km is null)),
  -- only an approved pandit can be online
  constraint pandit_profiles_online_check check (not is_online or status = 'approved'),
  constraint pandit_profiles_education_check check (jsonb_typeof(education) = 'array')
);

create unique index if not exists pandit_profiles_user_id_key on pandit_profiles (user_id);
create unique index if not exists pandit_profiles_aadhaar_hash_key
  on pandit_profiles (aadhaar_hash) where aadhaar_hash is not null;
create unique index if not exists pandit_profiles_pan_hash_key
  on pandit_profiles (pan_hash) where pan_hash is not null;
create index if not exists pandit_profiles_status_idx on pandit_profiles (status, submitted_at, id);
create index if not exists pandit_profiles_created_at_id_idx on pandit_profiles (created_at desc, id desc);
create index if not exists pandit_profiles_service_location_gist_idx
  on pandit_profiles using gist (service_location);
create index if not exists pandit_profiles_specializations_gin_idx
  on pandit_profiles using gin (specializations);
create index if not exists pandit_profiles_languages_gin_idx
  on pandit_profiles using gin (languages);

drop trigger if exists pandit_profiles_set_updated_at on pandit_profiles;
create trigger pandit_profiles_set_updated_at before update on pandit_profiles
  for each row execute function set_updated_at();
alter table pandit_profiles enable row level security;

-- ---------------------------------------------------------------------------
-- pandit_status_events: append-only history of every transition (actor null = the pandit)
-- ---------------------------------------------------------------------------
create table if not exists pandit_status_events (
  id            uuid primary key default gen_random_uuid(),
  pandit_id     uuid not null references pandit_profiles (id) on delete cascade,
  from_status   text,
  to_status     text not null,
  action        text not null,
  note          text,
  actor_user_id uuid references users (id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists pandit_status_events_pandit_idx
  on pandit_status_events (pandit_id, created_at desc, id desc);
alter table pandit_status_events enable row level security;

-- ---------------------------------------------------------------------------
-- pandit_documents: KYC files. storage_path is inside the private bucket.
-- ---------------------------------------------------------------------------
create table if not exists pandit_documents (
  id            uuid primary key default gen_random_uuid(),
  pandit_id     uuid not null references pandit_profiles (id) on delete cascade,
  kind          text not null,
  storage_path  text not null,
  mime_type     text not null,
  size_bytes    integer not null,
  review        text not null default 'uploaded',
  review_note   text,
  reviewed_by   uuid references users (id) on delete set null,
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint pandit_documents_kind_check
    check (kind in ('photo', 'aadhaar', 'pan', 'education', 'experience', 'other')),
  constraint pandit_documents_review_check check (review in ('uploaded', 'accepted', 'rejected')),
  constraint pandit_documents_mime_check
    check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  constraint pandit_documents_size_check check (size_bytes between 1 and 5242880)
);
create unique index if not exists pandit_documents_storage_path_key on pandit_documents (storage_path);
create index if not exists pandit_documents_pandit_idx on pandit_documents (pandit_id, created_at);
-- photo, aadhaar and pan: exactly one current document each
create unique index if not exists pandit_documents_single_kind_key
  on pandit_documents (pandit_id, kind) where kind in ('photo', 'aadhaar', 'pan');

drop trigger if exists pandit_documents_set_updated_at on pandit_documents;
create trigger pandit_documents_set_updated_at before update on pandit_documents
  for each row execute function set_updated_at();
alter table pandit_documents enable row level security;

-- ---------------------------------------------------------------------------
-- pandit_bank_accounts: one per pandit. account_number_enc is an AES-GCM envelope.
-- ---------------------------------------------------------------------------
create table if not exists pandit_bank_accounts (
  id                  uuid primary key default gen_random_uuid(),
  pandit_id           uuid not null references pandit_profiles (id) on delete cascade,
  account_holder      text not null,
  account_number_enc  text not null,
  account_last4       text not null,
  ifsc                text not null,
  bank_name           text,
  status              text not null default 'unverified',
  status_note         text,
  verified_by         uuid references users (id) on delete set null,
  verified_at         timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint pandit_bank_status_check check (status in ('unverified', 'verified', 'failed')),
  constraint pandit_bank_ifsc_check check (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$')
);
create unique index if not exists pandit_bank_accounts_pandit_key on pandit_bank_accounts (pandit_id);
drop trigger if exists pandit_bank_accounts_set_updated_at on pandit_bank_accounts;
create trigger pandit_bank_accounts_set_updated_at before update on pandit_bank_accounts
  for each row execute function set_updated_at();
alter table pandit_bank_accounts enable row level security;

-- ---------------------------------------------------------------------------
-- pandit_interviews
-- ---------------------------------------------------------------------------
create table if not exists pandit_interviews (
  id            uuid primary key default gen_random_uuid(),
  pandit_id     uuid not null references pandit_profiles (id) on delete cascade,
  scheduled_at  timestamptz not null,
  meet_url      text not null,
  outcome       text not null default 'scheduled',
  note          text,
  scheduled_by  uuid references users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint pandit_interviews_outcome_check
    check (outcome in ('scheduled', 'passed', 'failed', 'no_show')),
  constraint pandit_interviews_meet_url_check check (meet_url ~ '^https://')
);
create index if not exists pandit_interviews_pandit_idx on pandit_interviews (pandit_id, scheduled_at desc);
-- at most one open (scheduled) interview per pandit
create unique index if not exists pandit_interviews_one_open_key
  on pandit_interviews (pandit_id) where outcome = 'scheduled';
drop trigger if exists pandit_interviews_set_updated_at on pandit_interviews;
create trigger pandit_interviews_set_updated_at before update on pandit_interviews
  for each row execute function set_updated_at();
alter table pandit_interviews enable row level security;

-- ---------------------------------------------------------------------------
-- availability: weekly windows (0 = Sunday, IST wall clock) and blocked dates
-- ---------------------------------------------------------------------------
create table if not exists pandit_weekly_availability (
  id          uuid primary key default gen_random_uuid(),
  pandit_id   uuid not null references pandit_profiles (id) on delete cascade,
  weekday     smallint not null,
  start_time  time not null,
  end_time    time not null,
  created_at  timestamptz not null default now(),
  constraint pandit_weekly_weekday_check check (weekday between 0 and 6),
  constraint pandit_weekly_range_check check (end_time > start_time),
  constraint pandit_weekly_unique unique (pandit_id, weekday, start_time)
);
create index if not exists pandit_weekly_pandit_idx on pandit_weekly_availability (pandit_id, weekday);
alter table pandit_weekly_availability enable row level security;

create table if not exists pandit_blocked_dates (
  pandit_id   uuid not null references pandit_profiles (id) on delete cascade,
  blocked_on  date not null,
  reason      text,
  created_at  timestamptz not null default now(),
  constraint pandit_blocked_dates_pkey primary key (pandit_id, blocked_on)
);
alter table pandit_blocked_dates enable row level security;

-- ---------------------------------------------------------------------------
-- training: modules (video + optional quiz) and per-pandit progress
-- quiz jsonb: [{ "id": "q1", "text": {"en": "...", "hi": "..."},
--                "options": [{"en": "...", "hi": "..."}], "correctIndex": 0 }]
-- correctIndex is stripped by the API before it reaches a client.
-- ---------------------------------------------------------------------------
create table if not exists training_modules (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null,
  title_en      text not null,
  title_hi      text,
  description_en text,
  description_hi text,
  video_url     text not null,
  required      boolean not null default true,
  position      integer not null default 0,
  quiz          jsonb,
  pass_percent  integer not null default 70,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint training_modules_pass_check check (pass_percent between 1 and 100),
  constraint training_modules_video_check check (video_url ~ '^https://'),
  constraint training_modules_quiz_check check (quiz is null or jsonb_typeof(quiz) = 'array')
);
create unique index if not exists training_modules_slug_key on training_modules (slug);
create index if not exists training_modules_position_idx on training_modules (position) where active;
drop trigger if exists training_modules_set_updated_at on training_modules;
create trigger training_modules_set_updated_at before update on training_modules
  for each row execute function set_updated_at();
alter table training_modules enable row level security;

create table if not exists pandit_training_progress (
  pandit_id            uuid not null references pandit_profiles (id) on delete cascade,
  module_id            uuid not null references training_modules (id) on delete cascade,
  video_completed_at   timestamptz,
  attempts             integer not null default 0,
  best_score_percent   integer,
  passed_at            timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint pandit_training_progress_pkey primary key (pandit_id, module_id),
  constraint pandit_training_attempts_check check (attempts between 0 and 10),
  constraint pandit_training_score_check
    check (best_score_percent is null or best_score_percent between 0 and 100)
);
drop trigger if exists pandit_training_progress_set_updated_at on pandit_training_progress;
create trigger pandit_training_progress_set_updated_at before update on pandit_training_progress
  for each row execute function set_updated_at();
alter table pandit_training_progress enable row level security;

-- ---------------------------------------------------------------------------
-- policies (versioned legal text) and acknowledgments (timestamp + IP)
-- ---------------------------------------------------------------------------
create table if not exists policies (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null,
  version       integer not null,
  title_en      text not null,
  title_hi      text,
  body_en       text not null,
  body_hi       text,
  required      boolean not null default true,
  effective_at  timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  constraint policies_kind_check check (kind in ('pandit_agreement', 'code_of_conduct', 'privacy')),
  constraint policies_version_check check (version >= 1)
);
create unique index if not exists policies_kind_version_key on policies (kind, version);
alter table policies enable row level security;

create table if not exists pandit_policy_acks (
  pandit_id    uuid not null references pandit_profiles (id) on delete cascade,
  policy_id    uuid not null references policies (id) on delete restrict,
  acked_at     timestamptz not null default now(),
  ip_address   text,
  user_agent   text,
  constraint pandit_policy_acks_pkey primary key (pandit_id, policy_id)
);
alter table pandit_policy_acks enable row level security;

-- ---------------------------------------------------------------------------
-- available_pandits: approved + online + not blocked today (IST). Phase 6 matching reads this.
-- ---------------------------------------------------------------------------
create or replace view available_pandits with (security_invoker = true) as
select p.id as pandit_id, p.user_id, p.service_location, p.service_radius_km,
       p.specializations, p.languages
  from pandit_profiles p
 where p.status = 'approved'
   and p.is_online
   and not exists (
     select 1 from pandit_blocked_dates b
      where b.pandit_id = p.id
        and b.blocked_on = (now() at time zone 'Asia/Kolkata')::date);

-- ---------------------------------------------------------------------------
-- Private Storage bucket for KYC documents (Supabase only: skipped where storage does not exist).
-- Bucket policies are intentionally absent: only the service role (the API) can touch it.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('kyc-documents', 'kyc-documents', false, 5242880,
            array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
    on conflict (id) do update
      set public = false, file_size_limit = 5242880,
          allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  end if;
end
$$;
