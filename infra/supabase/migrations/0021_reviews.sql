-- 0021_reviews.sql
-- Phase 9a: reviews, rating aggregates, the review-call queue and its script (docs/PHASE9_CONTRACT.md, "9a Reviews and review calls").
-- src/db/schema/reviews.ts mirrors it. NOT applied live: the user applies it. Requires 0001 (users, set_updated_at), 0002+ (pandit_profiles),
-- 0010 (bookings). Safe to re-run. Does NOT touch staff_permissions_permission_check (0020 added reviews.manage).
--
-- 1. reviews: one per booking (unique booking_id), written by the booking's customer. `tags` is a subset of the fixed catalogue.
--    `status` published | hidden (admin moderation, audited by the API).
-- 2. pandit_rating_stats: published-review aggregates, updated by the API in the SAME transaction as the review / hide / restore.
--    The CHECK ties count and sum to the per-star counts, so a drifting counter is rejected by the database.
-- 3. reviews_config / review_call_script: versioned, append-only, exactly one active row each (partial unique index).
-- 4. review_calls: one per completed booking; `outcomes` keeps every submitted outcome; claimed by compare-and-set in the API.
--
-- RLS: enabled on every table with NO policies (deny-all), as everywhere else.
-- Rollback: drop table if exists review_calls, review_call_script, reviews_config, pandit_rating_stats, reviews;

create table if not exists reviews (
  id             uuid primary key default gen_random_uuid(),
  booking_id     uuid not null references bookings (id) on delete restrict,
  customer_id    uuid not null references users (id) on delete restrict,
  pandit_id      uuid not null references pandit_profiles (id) on delete restrict,
  rating         smallint not null,
  tags           text[] not null default '{}'::text[],
  text           text,
  status         text not null default 'published',
  hidden_reason  text,
  hidden_by      uuid references users (id) on delete set null,
  hidden_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint reviews_rating_check check (rating between 1 and 5),
  constraint reviews_status_check check (status in ('published', 'hidden')),
  constraint reviews_text_check check (text is null or char_length(text) between 1 and 1000),
  constraint reviews_tags_check check (
    tags <@ array['punctual', 'knowledgeable', 'respectful', 'clean_rituals', 'clear_explanation', 'good_communication',
                  'late', 'unprofessional', 'asked_extra_money', 'shared_contact']::text[]
    and cardinality(tags) <= 10)
);
create unique index if not exists reviews_booking_key on reviews (booking_id);
create index if not exists reviews_pandit_published_idx on reviews (pandit_id, created_at desc, id desc) where status = 'published';
create index if not exists reviews_admin_idx on reviews (created_at desc, id desc);
create index if not exists reviews_customer_idx on reviews (customer_id);
create index if not exists reviews_hidden_by_idx on reviews (hidden_by) where hidden_by is not null;
drop trigger if exists reviews_set_updated_at on reviews;
create trigger reviews_set_updated_at before update on reviews for each row execute function set_updated_at();

create table if not exists pandit_rating_stats (
  pandit_id     uuid primary key references pandit_profiles (id) on delete cascade,
  review_count  integer not null default 0,
  rating_sum    integer not null default 0,
  star1         integer not null default 0,
  star2         integer not null default 0,
  star3         integer not null default 0,
  star4         integer not null default 0,
  star5         integer not null default 0,
  updated_at    timestamptz not null default now(),
  constraint pandit_rating_stats_check check (
    star1 >= 0 and star2 >= 0 and star3 >= 0 and star4 >= 0 and star5 >= 0 and rating_sum >= 0
    and review_count = star1 + star2 + star3 + star4 + star5
    and rating_sum = star1 + 2 * star2 + 3 * star3 + 4 * star4 + 5 * star5)
);

create table if not exists reviews_config (
  version         integer primary key,
  credit_points   integer not null,
  is_placeholder  boolean not null default true,
  is_active       boolean not null default false,
  created_by      uuid references users (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint reviews_config_points_check check (credit_points between 0 and 100000)
);
create unique index if not exists reviews_config_active_key on reviews_config (is_active) where is_active;
create index if not exists reviews_config_created_by_idx on reviews_config (created_by) where created_by is not null;
-- Placeholder business number (decision 3): 50 loyalty points per published review.
insert into reviews_config (version, credit_points, is_placeholder, is_active) values (1, 50, true, true)
  on conflict (version) do nothing;

create table if not exists review_call_script (
  version     integer primary key,
  text_en     text not null,
  text_hi     text not null,
  is_active   boolean not null default false,
  created_by  uuid references users (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint review_call_script_text_check check (
    char_length(text_en) between 1 and 5000 and char_length(text_hi) between 1 and 5000)
);
create unique index if not exists review_call_script_active_key on review_call_script (is_active) where is_active;
create index if not exists review_call_script_created_by_idx on review_call_script (created_by) where created_by is not null;
-- Hindi is a model-drafted first version and needs native review.
insert into review_call_script (version, text_en, text_hi, is_active) values (
  1,
  E'Namaste, this is Tredeva. We are calling to ask how your puja went.\n1. Did the pandit arrive on time?\n2. How satisfied were you (1 to 5)?\n3. Did the pandit ask for extra money or share a personal phone number to deal outside the app?\n4. Any concern about the quality of the rituals?\nThank you for your time.',
  E'नमस्ते, मैं त्रिदेवा से बोल रहा/रही हूँ। आपकी पूजा कैसी रही, यह जानने के लिए कॉल किया है।\n1. क्या पंडित जी समय पर पहुँचे?\n2. आप कितने संतुष्ट रहे (1 से 5)?\n3. क्या पंडित जी ने अतिरिक्त पैसे माँगे या ऐप के बाहर लेन-देन के लिए अपना निजी नंबर दिया?\n4. विधि की गुणवत्ता को लेकर कोई चिंता?\nआपके समय के लिए धन्यवाद।',
  true) on conflict (version) do nothing;

create table if not exists review_calls (
  id              uuid primary key default gen_random_uuid(),
  booking_id      uuid not null references bookings (id) on delete restrict,
  customer_id     uuid not null references users (id) on delete restrict,
  pandit_id       uuid not null references pandit_profiles (id) on delete restrict,
  status          text not null default 'pending',
  due_by          timestamptz not null,
  assigned_to     uuid references users (id) on delete set null,
  claimed_at      timestamptz,
  attempts        smallint not null default 0,
  script_version  integer,
  outcomes        jsonb not null default '[]'::jsonb,
  completed_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint review_calls_status_check check (status in ('pending', 'in_progress', 'done', 'unreachable', 'skipped')),
  constraint review_calls_attempts_check check (attempts between 0 and 3),
  constraint review_calls_assignee_check check (status not in ('in_progress', 'done') or assigned_to is not null)
);
create unique index if not exists review_calls_booking_key on review_calls (booking_id);
-- The queue: filter by status, sort by due_by.
create index if not exists review_calls_queue_idx on review_calls (status, due_by, id);
create index if not exists review_calls_assignee_idx on review_calls (assigned_to) where assigned_to is not null;
create index if not exists review_calls_customer_idx on review_calls (customer_id);
create index if not exists review_calls_pandit_idx on review_calls (pandit_id);
drop trigger if exists review_calls_set_updated_at on review_calls;
create trigger review_calls_set_updated_at before update on review_calls for each row execute function set_updated_at();

alter table reviews enable row level security;
alter table pandit_rating_stats enable row level security;
alter table reviews_config enable row level security;
alter table review_call_script enable row level security;
alter table review_calls enable row level security;
