-- 0029_library_stream.sql
-- Phase 12e: a premium library video can be served from Cloudflare Stream (signed tokens). src/db/schema/library.ts mirrors it.
-- NOT applied live: the user applies it. Safe to re-run.
alter table library_videos add column if not exists stream_uid text;

alter table library_videos drop constraint if exists library_videos_stream_uid_check;
alter table library_videos
  add constraint library_videos_stream_uid_check check (stream_uid is null or stream_uid ~ '^[a-f0-9]{32}$');

create unique index if not exists library_videos_stream_uid_key
  on library_videos (stream_uid) where stream_uid is not null;

-- Rollback:
--   drop index if exists library_videos_stream_uid_key;
--   alter table library_videos drop constraint if exists library_videos_stream_uid_check;
--   alter table library_videos drop column if exists stream_uid;
