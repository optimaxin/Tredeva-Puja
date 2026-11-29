-- 0018_subscriptions.sql
-- Phase 8c: premium subscriptions through Razorpay Subscriptions (docs/PHASE8_CONTRACT.md, decisions 11-13).
-- src/db/schema/subscriptions.ts mirrors it. NOT applied live: the user applies it.
-- Requires 0001 (users, set_updated_at). Safe to re-run.
--
-- 1. subscription_plans: the two plans (premium_monthly 9900 paise, premium_yearly 79900 paise). `razorpay_plan_id` is null until
--    an admin runs the plan sync; Razorpay plans are immutable, so a trigger refuses to change the price or period of a plan
--    that has been synced.
-- 2. subscriptions: one row per Razorpay subscription. A UNIQUE PARTIAL INDEX allows ONE non-terminal subscription per user.
--    State only moves from verified webhooks and the reconcile job (never from the browser callback).
-- 3. subscription_charges: one row per captured recurring payment (provider payment id unique). Money is stored; NO invoice
--    number is consumed: GST/invoicing for subscriptions is a CA decision (decision 13), the e-mail says "payment receipt,
--    not a tax invoice".
-- 4. subscription_webhook_events: dedupe on the provider event id (the `x-razorpay-event-id` header).
-- 5. premium_grants: admin complimentary premium (reason and who are mandatory). Revoking keeps the row.
--
-- NOT touched here: staff_permissions_permission_check. Slice 8b (0017) re-creates it with every permission in
-- backend/src/db/schema/permissions.ts, including `subscriptions.manage`. Apply 0017 before using the admin endpoints as staff.
--
-- RLS: enabled on every table with NO policies (deny-all for anon/authenticated), as everywhere else.
--
-- Rollback (loses subscription data; only before real money exists):
--   drop table if exists premium_grants, subscription_webhook_events, subscription_charges, subscriptions,
--     subscription_plans;
--   drop function if exists subscription_plans_immutable();

-- ---------------------------------------------------------------------------
-- subscription_plans
-- ---------------------------------------------------------------------------
create table if not exists subscription_plans (
  id               uuid primary key default gen_random_uuid(),
  code             text not null,
  name             text not null,
  period           text not null,
  amount_paise     integer not null,
  currency         text not null default 'INR',
  -- Billing cycles Razorpay will charge before the subscription completes (monthly: 10 years, yearly: 10 years).
  total_count      integer not null,
  -- Null until `POST /admin/subscriptions/plans/sync` created the plan at Razorpay.
  razorpay_plan_id text,
  synced_at        timestamptz,
  is_active        boolean not null default true,
  sort             integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint subscription_plans_code_key unique (code),
  constraint subscription_plans_code_check check (code ~ '^[a-z][a-z0-9_]{2,39}$'),
  constraint subscription_plans_name_check check (length(btrim(name)) between 1 and 120),
  constraint subscription_plans_period_check check (period in ('monthly', 'yearly')),
  -- At least the payment gateway minimum (INR 1.00).
  constraint subscription_plans_amount_check check (amount_paise >= 100 and amount_paise <= 100000000),
  constraint subscription_plans_currency_check check (currency = 'INR'),
  constraint subscription_plans_total_count_check check (total_count between 1 and 1200),
  constraint subscription_plans_provider_plan_key unique (razorpay_plan_id),
  constraint subscription_plans_synced_check check ((razorpay_plan_id is null) = (synced_at is null))
);

drop trigger if exists subscription_plans_set_updated_at on subscription_plans;
create trigger subscription_plans_set_updated_at before update on subscription_plans
  for each row execute function set_updated_at();

-- A plan that exists at Razorpay is immutable there: its price, period and cycle count can never drift locally.
create or replace function subscription_plans_immutable() returns trigger
  language plpgsql as $$
begin
  if old.razorpay_plan_id is not null and (
       new.amount_paise is distinct from old.amount_paise
    or new.period is distinct from old.period
    or new.total_count is distinct from old.total_count
    or new.currency is distinct from old.currency
    or new.razorpay_plan_id is distinct from old.razorpay_plan_id) then
    raise exception 'a synced subscription plan is immutable (create a new plan code instead)'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists subscription_plans_immutable_trg on subscription_plans;
create trigger subscription_plans_immutable_trg before update on subscription_plans
  for each row execute function subscription_plans_immutable();

-- The two launch plans (docs/PHASE8_CONTRACT.md decision 12). Prices are the contract's; razorpay_plan_id stays null until synced.
insert into subscription_plans (code, name, period, amount_paise, total_count, sort)
values
  ('premium_monthly', 'Tredeva Premium (monthly)', 'monthly', 9900, 120, 1),
  ('premium_yearly', 'Tredeva Premium (yearly)', 'yearly', 79900, 10, 2)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- subscriptions
-- ---------------------------------------------------------------------------
create table if not exists subscriptions (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid not null references users (id) on delete restrict,
  plan_id                  uuid not null references subscription_plans (id) on delete restrict,
  provider                 text not null,
  provider_subscription_id text not null,
  -- Razorpay lifecycle: created -> authenticated -> active <-> pending <-> halted; paused; cancelled | completed | expired.
  status                   text not null default 'created',
  total_count              integer not null,
  paid_count               integer not null default 0,
  remaining_count          integer,
  current_period_start     timestamptz,
  current_period_end       timestamptz,
  charge_at                timestamptz,
  started_at               timestamptz,
  ended_at                 timestamptz,
  -- Authorisation deadline we asked Razorpay for (`expire_by`).
  expire_by                timestamptz,
  -- Cancel at the end of the paid cycle was requested: the status stays `active` until Razorpay says `cancelled`.
  cancel_at_cycle_end      boolean not null default false,
  cancel_requested_at      timestamptz,
  cancelled_by             uuid references users (id) on delete set null,
  -- Version stamp for out-of-order webhooks: the provider time of the newest event / fetch applied.
  last_event_at            timestamptz,
  -- When we last heard from the provider (event or fetch): the reconcile job picks rows not synced for 24 h.
  last_synced_at           timestamptz not null default now(),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint subscriptions_provider_sub_key unique (provider_subscription_id),
  constraint subscriptions_provider_check check (provider in ('razorpay', 'fake')),
  constraint subscriptions_status_check check (
    status in ('created', 'authenticated', 'active', 'pending', 'halted', 'paused', 'cancelled', 'completed', 'expired')),
  constraint subscriptions_total_count_check check (total_count between 1 and 1200),
  constraint subscriptions_paid_count_check check (paid_count >= 0),
  constraint subscriptions_remaining_check check (remaining_count is null or remaining_count >= 0),
  constraint subscriptions_period_check check (
    current_period_start is null or current_period_end is null or current_period_end >= current_period_start)
);
create index if not exists subscriptions_user_idx on subscriptions (user_id, created_at desc);
create index if not exists subscriptions_plan_idx on subscriptions (plan_id);
create index if not exists subscriptions_status_idx on subscriptions (status, created_at desc);
-- Entitlement lookup (paid period honoured after cancel / halt).
create index if not exists subscriptions_user_period_idx on subscriptions (user_id, current_period_end desc);
-- Reconcile candidates: non-terminal rows not synced for a while.
create index if not exists subscriptions_open_sync_idx on subscriptions (last_synced_at)
  where status in ('created', 'authenticated', 'active', 'pending', 'halted', 'paused');
-- ONE non-terminal subscription per user. (`cancelled`, `completed` and `expired` are terminal.)
create unique index if not exists subscriptions_one_open_per_user_key on subscriptions (user_id)
  where status in ('created', 'authenticated', 'active', 'pending', 'halted', 'paused');

drop trigger if exists subscriptions_set_updated_at on subscriptions;
create trigger subscriptions_set_updated_at before update on subscriptions
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- subscription_charges
-- ---------------------------------------------------------------------------
create table if not exists subscription_charges (
  id                  uuid primary key default gen_random_uuid(),
  subscription_id     uuid not null references subscriptions (id) on delete restrict,
  -- Denormalised for "my charges" (same user as the subscription).
  user_id             uuid not null references users (id) on delete restrict,
  provider_payment_id text not null,
  amount_paise        integer not null,
  currency            text not null default 'INR',
  status              text not null default 'captured',
  method              text,
  -- The billing cycle this payment covers (from the subscription entity of the event).
  period_start        timestamptz,
  period_end          timestamptz,
  paid_at             timestamptz not null,
  -- The webhook event that created the row (support trail); null when created by a reconcile.
  provider_event_id   text,
  receipt_emailed_at  timestamptz,
  created_at          timestamptz not null default now(),
  constraint subscription_charges_payment_key unique (provider_payment_id),
  constraint subscription_charges_amount_check check (amount_paise > 0),
  constraint subscription_charges_currency_check check (currency = 'INR'),
  constraint subscription_charges_status_check check (status in ('captured', 'failed', 'refunded')),
  constraint subscription_charges_period_check check (
    period_start is null or period_end is null or period_end >= period_start)
);
create index if not exists subscription_charges_user_idx on subscription_charges (user_id, paid_at desc);
create index if not exists subscription_charges_sub_idx on subscription_charges (subscription_id, paid_at desc);
-- Receipt e-mails that never went out.
create index if not exists subscription_charges_receipt_idx on subscription_charges (created_at)
  where receipt_emailed_at is null and status = 'captured';

-- ---------------------------------------------------------------------------
-- subscription_webhook_events (dedupe on the provider event id)
-- ---------------------------------------------------------------------------
create table if not exists subscription_webhook_events (
  event_id                 text primary key,
  event_type               text not null,
  provider_subscription_id text,
  -- The provider's own event time (webhook `created_at`), null when absent.
  event_created_at         timestamptz,
  received_at              timestamptz not null default now(),
  processed_at             timestamptz,
  -- What happened ("applied", "stale_snapshot", "unknown_subscription", ...). Never a payload.
  outcome                  text,
  attempts                 integer not null default 0,
  last_error               text,
  constraint subscription_webhook_events_id_check check (event_id ~ '^[A-Za-z0-9_.-]{1,100}$'),
  constraint subscription_webhook_events_type_check check (length(event_type) between 1 and 80),
  constraint subscription_webhook_events_attempts_check check (attempts >= 0)
);
create index if not exists subscription_webhook_events_sub_idx
  on subscription_webhook_events (provider_subscription_id, received_at desc);

-- ---------------------------------------------------------------------------
-- premium_grants (admin complimentary premium)
-- ---------------------------------------------------------------------------
create table if not exists premium_grants (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users (id) on delete restrict,
  granted_until timestamptz not null,
  reason        text not null,
  granted_by    uuid not null references users (id) on delete restrict,
  revoked_at    timestamptz,
  revoked_by    uuid references users (id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint premium_grants_reason_check check (length(btrim(reason)) between 3 and 500),
  constraint premium_grants_until_check check (granted_until > created_at),
  -- A revoker is only recorded together with the revocation time (the revoker may be deleted later: set null).
  constraint premium_grants_revoked_check check (revoked_by is null or revoked_at is not null)
);
create index if not exists premium_grants_user_idx on premium_grants (user_id, granted_until desc)
  where revoked_at is null;

-- ---------------------------------------------------------------------------
-- RLS: deny-all (no policies) on every Phase 8c table.
-- ---------------------------------------------------------------------------
alter table subscription_plans enable row level security;
alter table subscriptions enable row level security;
alter table subscription_charges enable row level security;
alter table subscription_webhook_events enable row level security;
alter table premium_grants enable row level security;
