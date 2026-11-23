-- 0006_staff.sql
-- Phase 3 addendum: staff role + feature permissions (docs/PHASE3_CONTRACT.md, "Phase 3 addendum").
-- src/db/schema/{enums,permissions,staff}.ts mirror it. Requires 0001 (users, user_roles). Safe to re-run.
--
-- 1. user_roles.role check gains 'staff'. The old constraint is dropped and recreated in ONE statement
--    (a single ALTER TABLE), so there is no moment without a constraint and no window in which a
--    concurrent writer could insert a bad role. Existing rows all satisfy the wider list, so the
--    re-validation cannot fail.
-- 2. staff_permissions (user_id, permission): feature access for staff members. A row only counts while
--    the user also holds the `staff` role (the API enforces it); admin / super_admin hold every
--    permission implicitly. RLS enabled with NO policies (deny-all for anon/authenticated), same rule as 0001.
--
-- Table names are unqualified on purpose (like 0001): they resolve through the connection's search_path.
--
-- Rollback (removes all staff access; staff users keep their other roles):
--   drop table if exists staff_permissions;
--   delete from user_roles where role = 'staff';
--   alter table user_roles drop constraint if exists user_roles_role_check,
--     add constraint user_roles_role_check
--       check (role in ('customer', 'pandit', 'admin', 'super_admin', 'temple_admin'));

alter table user_roles
  drop constraint if exists user_roles_role_check,
  add constraint user_roles_role_check
    check (role in ('customer', 'pandit', 'admin', 'super_admin', 'temple_admin', 'staff'));

create table if not exists staff_permissions (
  user_id     uuid not null references users (id) on delete cascade,
  permission  text not null,
  granted_by  uuid references users (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint staff_permissions_pkey primary key (user_id, permission),
  constraint staff_permissions_permission_check check (permission in (
    'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
    'pandits.manage', 'training.manage', 'policies.manage', 'users.view'))
);

create index if not exists staff_permissions_permission_idx on staff_permissions (permission);

alter table staff_permissions enable row level security;
