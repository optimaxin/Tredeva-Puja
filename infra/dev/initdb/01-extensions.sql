-- Local-dev only. Staging/prod extensions are enabled through
-- infra/supabase/migrations/0000_extensions.sql (owned by the backend).
-- pg_cron is not packaged in the postgis image, so it is intentionally absent.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
