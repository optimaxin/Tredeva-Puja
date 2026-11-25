-- 0009_catalog.sql
-- Phase 4: puja catalog, search, festivals (docs/PHASE4_CONTRACT.md). src/db/schema/catalog.ts mirrors it.
-- Requires 0000 (pg_trgm in schema "extensions"), 0001 (set_updated_at, users), 0006 (staff_permissions).
-- Safe to re-run.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else. The API
-- reads and writes through its own connection; public pages never talk to the database directly.
--
-- Search: catalog_norm() lower-cases and turns ASCII punctuation into spaces (Devanagari is left untouched on
-- purpose: [[:alnum:]] would strip combining vowel signs). Aliases carry norm + compact (no spaces) forms, kept
-- honest by a trigger, so "satya narayan" and "satyanarayan" meet in trigram similarity.
--
-- Also here: staff_permissions.permission check widened with catalog.manage.
--
-- Rollback (destroys the catalog; only before real data exists):
--   alter table staff_permissions drop constraint if exists staff_permissions_permission_check,
--     add constraint staff_permissions_permission_check check (permission in (
--       'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve', 'pandits.manage',
--       'training.manage', 'policies.manage', 'users.view', 'hiring.view', 'hiring.documents',
--       'hiring.review', 'hiring.accounts'));  -- after deleting catalog.manage rows
--   drop table if exists festival_pujas, festivals, puja_type_slug_history, puja_type_aliases,
--     puja_type_modes, puja_types, deities, puja_categories;
--   drop function if exists puja_type_aliases_normalise(), catalog_compact(text), catalog_norm(text);

create or replace function catalog_norm(value text) returns text
  language sql immutable parallel safe as $$
  select btrim(regexp_replace(lower(coalesce(value, '')), '[\s\-_.,;:!?''"()/\\&]+', ' ', 'g'))
$$;

create or replace function catalog_compact(value text) returns text
  language sql immutable parallel safe as $$
  select replace(catalog_norm(value), ' ', '')
$$;

-- ---------------------------------------------------------------------------
-- puja_categories, deities
-- ---------------------------------------------------------------------------
create table if not exists puja_categories (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null,
  name_en         text not null,
  name_hi         text not null,
  description_en  text,
  description_hi  text,
  image_key       text,
  position        integer not null default 0,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint puja_categories_slug_key unique (slug),
  constraint puja_categories_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);

create table if not exists deities (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null,
  name_en         text not null,
  name_hi         text not null,
  description_en  text,
  description_hi  text,
  image_key       text,
  position        integer not null default 0,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint deities_slug_key unique (slug),
  constraint deities_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);

drop trigger if exists puja_categories_set_updated_at on puja_categories;
create trigger puja_categories_set_updated_at before update on puja_categories
  for each row execute function set_updated_at();
drop trigger if exists deities_set_updated_at on deities;
create trigger deities_set_updated_at before update on deities
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- puja_types
-- ---------------------------------------------------------------------------
create table if not exists puja_types (
  id                    uuid primary key default gen_random_uuid(),
  slug                  text not null,
  status                text not null default 'draft',
  category_id           uuid references puja_categories (id) on delete restrict,
  deity_id              uuid references deities (id) on delete restrict,
  name_en               text not null,
  name_hi               text not null,
  short_description_en  text,
  short_description_hi  text,
  description_en        text,
  description_hi        text,
  benefits_en           jsonb not null default '[]'::jsonb,
  benefits_hi           jsonb not null default '[]'::jsonb,
  faqs                  jsonb not null default '[]'::jsonb,
  image_key             text,
  samagri_kit_id        uuid,
  attributes            jsonb not null default '{}'::jsonb,
  position              integer not null default 0,
  published_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  search_tsv            tsvector generated always as (
    to_tsvector('simple'::regconfig,
      coalesce(name_en, '') || ' ' || coalesce(name_hi, '') || ' ' ||
      coalesce(short_description_en, '') || ' ' || coalesce(short_description_hi, ''))
  ) stored,
  constraint puja_types_slug_key unique (slug),
  constraint puja_types_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint puja_types_status_check check (status in ('draft', 'published', 'archived')),
  constraint puja_types_benefits_en_check check (jsonb_typeof(benefits_en) = 'array'),
  constraint puja_types_benefits_hi_check check (jsonb_typeof(benefits_hi) = 'array'),
  constraint puja_types_faqs_check check (jsonb_typeof(faqs) = 'array'),
  constraint puja_types_attributes_check check (jsonb_typeof(attributes) = 'object')
);

drop trigger if exists puja_types_set_updated_at on puja_types;
create trigger puja_types_set_updated_at before update on puja_types
  for each row execute function set_updated_at();

create index if not exists puja_types_status_category_idx on puja_types (status, category_id);
create index if not exists puja_types_status_deity_idx on puja_types (status, deity_id);
create index if not exists puja_types_search_tsv_idx on puja_types using gin (search_tsv);
create index if not exists puja_types_name_en_trgm_idx
  on puja_types using gin (catalog_norm(name_en) extensions.gin_trgm_ops);
create index if not exists puja_types_name_hi_trgm_idx
  on puja_types using gin (catalog_norm(name_hi) extensions.gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- puja_type_modes: one row per (puja, mode). base_price_paise null = not priced yet.
-- ---------------------------------------------------------------------------
create table if not exists puja_type_modes (
  id                uuid primary key default gen_random_uuid(),
  puja_type_id      uuid not null references puja_types (id) on delete cascade,
  mode              text not null,
  duration_minutes  integer not null,
  base_price_paise  integer,
  constraint puja_type_modes_mode_check check (mode in ('offline', 'online')),
  constraint puja_type_modes_duration_check check (duration_minutes between 15 and 1440),
  constraint puja_type_modes_price_check check (base_price_paise is null or base_price_paise >= 0),
  constraint puja_type_modes_unique unique (puja_type_id, mode)
);

-- ---------------------------------------------------------------------------
-- puja_type_aliases: transliterations and spellings. alias_norm / alias_compact are trigger-maintained.
-- ---------------------------------------------------------------------------
create table if not exists puja_type_aliases (
  id             uuid primary key default gen_random_uuid(),
  puja_type_id   uuid not null references puja_types (id) on delete cascade,
  alias          text not null,
  alias_norm     text not null default '',
  alias_compact  text not null default '',
  constraint puja_type_aliases_alias_check check (length(btrim(alias)) between 1 and 80),
  constraint puja_type_aliases_unique unique (puja_type_id, alias_norm)
);

create or replace function puja_type_aliases_normalise() returns trigger
  language plpgsql as $$
begin
  new.alias := btrim(new.alias);
  new.alias_norm := catalog_norm(new.alias);
  new.alias_compact := catalog_compact(new.alias);
  return new;
end
$$;

drop trigger if exists puja_type_aliases_normalise_trg on puja_type_aliases;
create trigger puja_type_aliases_normalise_trg before insert or update on puja_type_aliases
  for each row execute function puja_type_aliases_normalise();

create index if not exists puja_type_aliases_norm_trgm_idx
  on puja_type_aliases using gin (alias_norm extensions.gin_trgm_ops);
create index if not exists puja_type_aliases_compact_trgm_idx
  on puja_type_aliases using gin (alias_compact extensions.gin_trgm_ops);
create index if not exists puja_type_aliases_puja_idx on puja_type_aliases (puja_type_id);

-- ---------------------------------------------------------------------------
-- puja_type_slug_history: retired slugs keep resolving (the API answers redirectTo).
-- ---------------------------------------------------------------------------
create table if not exists puja_type_slug_history (
  slug          text primary key,
  puja_type_id  uuid not null references puja_types (id) on delete cascade,
  retired_at    timestamptz not null default now()
);
create index if not exists puja_type_slug_history_puja_idx on puja_type_slug_history (puja_type_id);

-- ---------------------------------------------------------------------------
-- festivals + festival_pujas (landing pages). Surge pricing is Phase 5, not here.
-- ---------------------------------------------------------------------------
create table if not exists festivals (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null,
  name_en         text not null,
  name_hi         text not null,
  description_en  text,
  description_hi  text,
  starts_on       date not null,
  ends_on         date not null,
  image_key       text,
  published       boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint festivals_slug_key unique (slug),
  constraint festivals_slug_check check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint festivals_dates_check check (ends_on >= starts_on)
);

drop trigger if exists festivals_set_updated_at on festivals;
create trigger festivals_set_updated_at before update on festivals
  for each row execute function set_updated_at();
create index if not exists festivals_published_starts_idx on festivals (published, starts_on);

create table if not exists festival_pujas (
  festival_id   uuid not null references festivals (id) on delete cascade,
  puja_type_id  uuid not null references puja_types (id) on delete cascade,
  position      integer not null default 0,
  constraint festival_pujas_pkey primary key (festival_id, puja_type_id)
);
create index if not exists festival_pujas_puja_idx on festival_pujas (puja_type_id);

alter table puja_categories enable row level security;
alter table deities enable row level security;
alter table puja_types enable row level security;
alter table puja_type_modes enable row level security;
alter table puja_type_aliases enable row level security;
alter table puja_type_slug_history enable row level security;
alter table festivals enable row level security;
alter table festival_pujas enable row level security;

-- ---------------------------------------------------------------------------
-- staff_permissions: add catalog.manage
-- ---------------------------------------------------------------------------
alter table staff_permissions
  drop constraint if exists staff_permissions_permission_check,
  add constraint staff_permissions_permission_check check (permission in (
    'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
    'pandits.manage', 'training.manage', 'policies.manage', 'users.view',
    'hiring.view', 'hiring.documents', 'hiring.review', 'hiring.accounts',
    'catalog.manage'));
