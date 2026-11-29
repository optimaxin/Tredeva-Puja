-- 0017_library.sql
-- Phase 8b: the recorded library (docs/PHASE8_CONTRACT.md, decisions 6-10 and 14). src/db/schema/library.ts mirrors it.
-- NOT applied live: the user applies it. Requires 0000 (pg_trgm in schema "extensions"), 0001 (set_updated_at, users),
-- 0006 (staff_permissions), 0009 (deities, puja_types, festivals). Safe to re-run.
--
-- 1. library_videos: one row per video. The ffmpeg worker (src/transcoder) writes duration/renditions/status; the API
--    never serves a source object. Publishing is an admin action (status = 'published' needs duration, poster, published_at).
-- 2. library_video_markers: mantra (hi/en/transliteration) and step (hi/en) markers, ordered by start_ms.
-- 3. library_progress (pk user+video) and library_bookmarks: per-user resume points and bookmarks.
-- 4. library_transcode_jobs: one row per transcode request (state, attempts, last_error) so admins can see and retry.
-- 5. staff_permissions: EVERY permission currently in src/db/schema/permissions.ts plus library.manage and subscriptions.manage.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (loses library data; only before real content exists):
--   drop table if exists library_transcode_jobs, library_bookmarks, library_progress, library_video_markers, library_videos;
--   delete from staff_permissions where permission in ('library.manage', 'subscriptions.manage');
--   (and restore staff_permissions_permission_check from 0014 without the two new values)

-- ---------------------------------------------------------------------------
-- staff_permissions: ALL existing permissions (0006, 0007, 0009, 0010, 0011, 0012, 0014) + library.manage, subscriptions.manage
-- ---------------------------------------------------------------------------
alter table staff_permissions
  drop constraint if exists staff_permissions_permission_check,
  add constraint staff_permissions_permission_check check (permission in (
    'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
    'pandits.manage', 'training.manage', 'policies.manage', 'users.view',
    'hiring.view', 'hiring.documents', 'hiring.review', 'hiring.accounts',
    'catalog.manage', 'bookings.manage', 'bookings.refund', 'pricing.manage',
    'settings.manage', 'dispatch.manage', 'trust.review',
    'temples.manage', 'temples.settlement', 'chadawa.manage',
    'library.manage', 'subscriptions.manage'));

-- ---------------------------------------------------------------------------
-- library_videos
-- ---------------------------------------------------------------------------
create table if not exists library_videos (
  id                  uuid primary key default gen_random_uuid(),
  slug                text not null,
  title_en            text not null,
  title_hi            text not null,
  description_en      text,
  description_hi      text,
  deity_id            uuid references deities (id) on delete restrict,
  puja_type_id        uuid references puja_types (id) on delete restrict,
  festival_id         uuid references festivals (id) on delete restrict,
  difficulty          text not null default 'beginner',
  -- Safer default: a video is premium until an admin says otherwise.
  access              text not null default 'premium',
  duration_seconds    integer,
  poster_key          text,
  -- Server generated (library-src/<id>/source.<ext>); private, never served. Cleared again when the source is removed.
  source_key          text,
  source_content_type text,
  source_size_bytes   bigint,
  renditions          jsonb not null default '[]'::jsonb,
  status              text not null default 'draft',
  failure_reason      text,
  published_at        timestamptz,
  created_by          uuid references users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  search_tsv          tsvector generated always as (
    to_tsvector('simple'::regconfig, coalesce(title_en, '') || ' ' || coalesce(title_hi, ''))
  ) stored,
  constraint library_videos_slug_key unique (slug),
  constraint library_videos_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  constraint library_videos_title_en_check check (length(btrim(title_en)) between 1 and 200),
  constraint library_videos_title_hi_check check (length(btrim(title_hi)) between 1 and 200),
  constraint library_videos_description_en_check check (description_en is null or length(description_en) <= 5000),
  constraint library_videos_description_hi_check check (description_hi is null or length(description_hi) <= 5000),
  constraint library_videos_status_check check (
    status in ('draft', 'uploading', 'processing', 'ready', 'published', 'failed', 'archived')),
  constraint library_videos_difficulty_check check (difficulty in ('beginner', 'intermediate', 'advanced')),
  constraint library_videos_access_check check (access in ('free', 'premium')),
  constraint library_videos_duration_check check (duration_seconds is null or duration_seconds between 1 and 86400),
  constraint library_videos_source_size_check check (source_size_bytes is null or source_size_bytes > 0),
  constraint library_videos_renditions_check check (jsonb_typeof(renditions) = 'array'),
  constraint library_videos_failure_check check (failure_reason is null or length(failure_reason) <= 1000),
  -- A live (published) video is complete: duration, poster and a publish time. Unpublishing clears published_at.
  constraint library_videos_published_check check (
    (status = 'published') = (published_at is not null)
    and (status <> 'published' or (duration_seconds is not null and poster_key is not null)))
);

drop trigger if exists library_videos_set_updated_at on library_videos;
create trigger library_videos_set_updated_at before update on library_videos
  for each row execute function set_updated_at();

-- Public list: published only, newest first (keyset on published_at, id), with the deity / puja / festival filters.
create index if not exists library_videos_list_idx on library_videos (status, access, published_at desc);
create index if not exists library_videos_deity_idx on library_videos (status, deity_id);
create index if not exists library_videos_puja_idx on library_videos (status, puja_type_id);
create index if not exists library_videos_festival_idx on library_videos (status, festival_id);
-- Search over titles: simple tsvector + trigram (the ILIKE '%q%' path).
create index if not exists library_videos_search_tsv_idx on library_videos using gin (search_tsv);
create index if not exists library_videos_title_en_trgm_idx
  on library_videos using gin (lower(title_en) extensions.gin_trgm_ops);
create index if not exists library_videos_title_hi_trgm_idx
  on library_videos using gin (lower(title_hi) extensions.gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- library_video_markers
-- ---------------------------------------------------------------------------
create table if not exists library_video_markers (
  id               uuid primary key default gen_random_uuid(),
  video_id         uuid not null references library_videos (id) on delete cascade,
  kind             text not null,
  start_ms         integer not null,
  end_ms           integer,
  -- mantra
  text_hi          text,
  text_en          text,
  transliteration  text,
  -- step
  title_hi         text,
  title_en         text,
  created_at       timestamptz not null default now(),
  constraint library_video_markers_kind_check check (kind in ('mantra', 'step')),
  constraint library_video_markers_start_check check (start_ms >= 0 and start_ms <= 86400000),
  constraint library_video_markers_end_check check (end_ms is null or (end_ms > start_ms and end_ms <= 86400000)),
  constraint library_video_markers_text_len_check check (
    coalesce(length(text_hi), 0) <= 1000 and coalesce(length(text_en), 0) <= 1000
    and coalesce(length(transliteration), 0) <= 1000
    and coalesce(length(title_hi), 0) <= 200 and coalesce(length(title_en), 0) <= 200),
  -- A mantra overlay needs its Hindi text and an end (it is shown between start and end); a step needs both titles.
  constraint library_video_markers_shape_check check (
    (kind = 'mantra' and length(btrim(coalesce(text_hi, ''))) > 0 and end_ms is not null
       and title_hi is null and title_en is null)
    or (kind = 'step' and length(btrim(coalesce(title_hi, ''))) > 0 and length(btrim(coalesce(title_en, ''))) > 0
       and text_hi is null and text_en is null and transliteration is null))
);
create unique index if not exists library_video_markers_start_key on library_video_markers (video_id, kind, start_ms);

-- ---------------------------------------------------------------------------
-- library_progress, library_bookmarks
-- ---------------------------------------------------------------------------
create table if not exists library_progress (
  user_id      uuid not null references users (id) on delete cascade,
  video_id     uuid not null references library_videos (id) on delete cascade,
  position_ms  integer not null default 0,
  duration_ms  integer not null default 0,
  completed    boolean not null default false,
  updated_at   timestamptz not null default now(),
  primary key (user_id, video_id),
  constraint library_progress_position_check check (position_ms >= 0 and duration_ms >= 0 and position_ms <= 86400000 and duration_ms <= 86400000)
);
create index if not exists library_progress_user_idx on library_progress (user_id, updated_at desc);

create table if not exists library_bookmarks (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users (id) on delete cascade,
  video_id     uuid not null references library_videos (id) on delete cascade,
  position_ms  integer not null,
  label        text,
  created_at   timestamptz not null default now(),
  constraint library_bookmarks_position_check check (position_ms >= 0 and position_ms <= 86400000),
  constraint library_bookmarks_label_check check (label is null or length(btrim(label)) between 1 and 80)
);
create index if not exists library_bookmarks_user_video_idx on library_bookmarks (user_id, video_id, position_ms);
create index if not exists library_bookmarks_user_idx on library_bookmarks (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- library_transcode_jobs
-- ---------------------------------------------------------------------------
create table if not exists library_transcode_jobs (
  id            uuid primary key default gen_random_uuid(),
  video_id      uuid not null references library_videos (id) on delete cascade,
  state         text not null default 'queued',
  attempts      integer not null default 0,
  last_error    text,
  source_key    text not null,
  requested_by  uuid references users (id) on delete set null,
  queued_at     timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint library_transcode_jobs_state_check check (state in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  constraint library_transcode_jobs_attempts_check check (attempts >= 0),
  constraint library_transcode_jobs_error_check check (last_error is null or length(last_error) <= 2000)
);
create index if not exists library_transcode_jobs_video_idx on library_transcode_jobs (video_id, created_at desc);
-- Reconcile sweep (lost enqueue, stuck run): only the open ones.
create index if not exists library_transcode_jobs_open_idx on library_transcode_jobs (state, queued_at)
  where state in ('queued', 'running');
-- At most one open transcode per video.
create unique index if not exists library_transcode_jobs_one_open_key on library_transcode_jobs (video_id)
  where state in ('queued', 'running');

drop trigger if exists library_transcode_jobs_set_updated_at on library_transcode_jobs;
create trigger library_transcode_jobs_set_updated_at before update on library_transcode_jobs
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: deny-all (no policies) on every Phase 8b table.
-- ---------------------------------------------------------------------------
alter table library_videos enable row level security;
alter table library_video_markers enable row level security;
alter table library_progress enable row level security;
alter table library_bookmarks enable row level security;
alter table library_transcode_jobs enable row level security;
