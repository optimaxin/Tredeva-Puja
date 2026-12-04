-- 0024_rewards.sql
-- Phase 9d: pandit milestone tiers, append-only loyalty ledger, referrals (docs/PHASE9_CONTRACT.md, "9d Rewards").
-- backend/src/db/schema/rewards.ts mirrors it. NOT applied live: the user applies it.
-- Requires 0001 (users, set_updated_at), 0005 (pandit_profiles), 0010 (bookings).
-- Safe to re-run. Does NOT touch staff_permissions_permission_check (0020 added `rewards.manage`).
--
-- 1. reward_tiers: editable milestone tiers (25 / 100 / 250 / 500 completed bookings). bonus_paise is a PLACEHOLDER (0).
-- 2. pandit_milestones: one row per (pandit, tier), written by the booking-completed observer and the nightly reconcile.
--    threshold and bonus_paise are snapshots, so editing a tier later never rewrites history. bonus_status tracks the
--    BONUS_PORT call (none | pending | credited); the reconcile retries `pending`.
-- 3. loyalty_config: versioned (append-only versions, one active), placeholders flagged with is_placeholder.
-- 4. loyalty_ledger: APPEND-ONLY (trigger blocks update, delete and truncate). Balance = sum(points), never stored.
--    Idempotent on (reason, ref_type, ref_id).
-- 5. referral_codes / referrals: lazily issued 8-char codes; one referral per referee (unique), pending -> rewarded.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (loses reward data; only before real data exists):
--   drop table if exists referrals, referral_codes, loyalty_ledger, loyalty_config, pandit_milestones, reward_tiers;
--   drop function if exists loyalty_ledger_append_only();

-- ---------------------------------------------------------------------------
-- reward_tiers
-- ---------------------------------------------------------------------------
create table if not exists reward_tiers (
  id          uuid primary key default gen_random_uuid(),
  threshold   integer not null,
  name_en     text not null,
  name_hi     text not null,
  -- PLACEHOLDER 0: the business sets real bonus amounts.
  bonus_paise integer not null default 0,
  perks_en    text not null default '',
  perks_hi    text not null default '',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint reward_tiers_threshold_key unique (threshold),
  constraint reward_tiers_threshold_check check (threshold between 1 and 100000),
  constraint reward_tiers_name_en_check check (length(btrim(name_en)) between 1 and 80),
  constraint reward_tiers_name_hi_check check (length(btrim(name_hi)) between 1 and 80),
  constraint reward_tiers_bonus_check check (bonus_paise between 0 and 100000000),
  constraint reward_tiers_perks_check check (length(perks_en) <= 1000 and length(perks_hi) <= 1000)
);

drop trigger if exists reward_tiers_set_updated_at on reward_tiers;
create trigger reward_tiers_set_updated_at before update on reward_tiers
  for each row execute function set_updated_at();

-- Hindi names are model-drafted and need native review.
insert into reward_tiers (threshold, name_en, name_hi, bonus_paise, perks_en, perks_hi) values
  (25,  'Bronze',   'ब्रॉन्ज़',  0, 'Bronze badge on your profile', 'प्रोफ़ाइल पर ब्रॉन्ज़ बैज'),
  (100, 'Silver',   'सिल्वर',   0, 'Silver badge on your profile', 'प्रोफ़ाइल पर सिल्वर बैज'),
  (250, 'Gold',     'गोल्ड',    0, 'Gold badge on your profile',   'प्रोफ़ाइल पर गोल्ड बैज'),
  (500, 'Platinum', 'प्लैटिनम', 0, 'Platinum badge on your profile', 'प्रोफ़ाइल पर प्लैटिनम बैज')
on conflict (threshold) do nothing;

-- ---------------------------------------------------------------------------
-- pandit_milestones
-- ---------------------------------------------------------------------------
create table if not exists pandit_milestones (
  id           uuid primary key default gen_random_uuid(),
  pandit_id    uuid not null references pandit_profiles (id) on delete cascade,
  tier_id      uuid not null references reward_tiers (id) on delete restrict,
  threshold    integer not null,
  bonus_paise  integer not null default 0,
  bonus_status text not null default 'none',
  achieved_at  timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  constraint pandit_milestones_pandit_tier_key unique (pandit_id, tier_id),
  constraint pandit_milestones_threshold_check check (threshold >= 1),
  constraint pandit_milestones_bonus_check check (bonus_paise >= 0),
  constraint pandit_milestones_bonus_status_check check (bonus_status in ('none', 'pending', 'credited')),
  constraint pandit_milestones_bonus_consistent_check check (bonus_paise > 0 or bonus_status = 'none')
);
-- The reconcile looks for bonuses still to be credited.
create index if not exists pandit_milestones_bonus_pending_idx on pandit_milestones (achieved_at)
  where bonus_status = 'pending';

-- ---------------------------------------------------------------------------
-- loyalty_config (versioned; one active)
-- ---------------------------------------------------------------------------
create table if not exists loyalty_config (
  version              integer generated by default as identity primary key,
  -- 1 point per 10 rupees of taxable amount: 1000 paise per point. PLACEHOLDER.
  paise_per_point      integer not null default 1000,
  -- Points each side gets when a referee's first booking completes. PLACEHOLDER.
  referral_points      integer not null default 200,
  is_active            boolean not null default false,
  is_placeholder       boolean not null default true,
  created_by           uuid references users (id) on delete set null,
  created_at           timestamptz not null default now(),
  constraint loyalty_config_paise_per_point_check check (paise_per_point between 100 and 100000000),
  constraint loyalty_config_referral_points_check check (referral_points between 0 and 1000000)
);
create unique index if not exists loyalty_config_one_active_idx on loyalty_config ((true)) where is_active;

insert into loyalty_config (paise_per_point, referral_points, is_active, is_placeholder)
select 1000, 200, true, true
where not exists (select 1 from loyalty_config);

-- ---------------------------------------------------------------------------
-- loyalty_ledger (append-only)
-- ---------------------------------------------------------------------------
create table if not exists loyalty_ledger (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users (id) on delete restrict,
  points        integer not null,
  reason        text not null,
  ref_type      text not null,
  ref_id        text not null,
  note          text,
  actor_user_id uuid references users (id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint loyalty_ledger_idem_key unique (reason, ref_type, ref_id),
  constraint loyalty_ledger_points_check check (points <> 0 and points between -1000000 and 1000000),
  constraint loyalty_ledger_reason_check check (
    reason in ('review', 'booking_completed', 'referral_referrer', 'referral_referee', 'admin_adjustment')),
  constraint loyalty_ledger_ref_type_check check (ref_type in ('review', 'booking', 'referral', 'admin')),
  constraint loyalty_ledger_ref_id_check check (length(ref_id) between 1 and 100),
  constraint loyalty_ledger_note_check check (note is null or length(note) <= 500),
  -- Only an admin adjustment may be negative, and it always carries a reason text and an actor.
  constraint loyalty_ledger_sign_check check (
    points > 0 or (reason = 'admin_adjustment' and note is not null and actor_user_id is not null))
);
-- Balance and history: EXPLAIN shows an index scan on (user_id, created_at desc, id desc).
create index if not exists loyalty_ledger_user_idx on loyalty_ledger (user_id, created_at desc, id desc);

create or replace function loyalty_ledger_append_only() returns trigger
  language plpgsql
  set search_path = pg_catalog, public
as $$
begin
  raise exception 'loyalty_ledger is append-only (% refused)', tg_op using errcode = 'restrict_violation';
end;
$$;

drop trigger if exists loyalty_ledger_no_update_delete on loyalty_ledger;
create trigger loyalty_ledger_no_update_delete before update or delete on loyalty_ledger
  for each row execute function loyalty_ledger_append_only();
drop trigger if exists loyalty_ledger_no_truncate on loyalty_ledger;
create trigger loyalty_ledger_no_truncate before truncate on loyalty_ledger
  for each statement execute function loyalty_ledger_append_only();

-- ---------------------------------------------------------------------------
-- referral_codes / referrals
-- ---------------------------------------------------------------------------
create table if not exists referral_codes (
  user_id    uuid primary key references users (id) on delete cascade,
  code       text not null,
  created_at timestamptz not null default now(),
  constraint referral_codes_code_key unique (code),
  -- 8 chars from the unambiguous alphabet used by the API.
  constraint referral_codes_code_check check (code ~ '^[A-HJ-NP-Z2-9]{8}$')
);

create table if not exists referrals (
  id                   uuid primary key default gen_random_uuid(),
  referrer_id          uuid not null references users (id) on delete cascade,
  referee_id           uuid not null references users (id) on delete cascade,
  code                 text not null,
  status               text not null default 'pending',
  applied_at           timestamptz not null default now(),
  rewarded_at          timestamptz,
  rewarded_booking_id  uuid references bookings (id) on delete set null,
  -- One referral per referee, ever.
  constraint referrals_referee_key unique (referee_id),
  constraint referrals_no_self_check check (referrer_id <> referee_id),
  constraint referrals_status_check check (status in ('pending', 'rewarded')),
  constraint referrals_rewarded_check check ((status = 'rewarded') = (rewarded_at is not null))
);
create index if not exists referrals_referrer_idx on referrals (referrer_id, applied_at desc, id desc);
create index if not exists referrals_status_idx on referrals (status, applied_at desc, id desc);

-- ---------------------------------------------------------------------------
-- RLS: deny-all (no policies)
-- ---------------------------------------------------------------------------
alter table reward_tiers enable row level security;
alter table pandit_milestones enable row level security;
alter table loyalty_config enable row level security;
alter table loyalty_ledger enable row level security;
alter table referral_codes enable row level security;
alter table referrals enable row level security;
