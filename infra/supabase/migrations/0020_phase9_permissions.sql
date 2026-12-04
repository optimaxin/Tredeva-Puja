-- 0020_phase9_permissions.sql (Phase 9 foundation)
-- Adds the Phase 9 staff permissions to staff_permissions_permission_check: reviews.manage, payouts.manage,
-- rewards.manage, samagri.manage. The list is EVERY permission in backend/src/db/schema/permissions.ts (0017 list + 4).
-- Only this migration touches the check in Phase 9; 0021-0025 must not.
-- Rollback: delete from staff_permissions where permission in ('reviews.manage','payouts.manage','rewards.manage','samagri.manage');
--   then restore the 0017 check.
alter table staff_permissions
  drop constraint if exists staff_permissions_permission_check,
  add constraint staff_permissions_permission_check check (permission in (
    'pandits.view', 'pandits.documents', 'pandits.review', 'pandits.approve',
    'pandits.manage', 'training.manage', 'policies.manage', 'users.view',
    'hiring.view', 'hiring.documents', 'hiring.review', 'hiring.accounts',
    'catalog.manage', 'bookings.manage', 'bookings.refund', 'pricing.manage',
    'settings.manage', 'dispatch.manage', 'trust.review',
    'temples.manage', 'temples.settlement', 'chadawa.manage',
    'library.manage', 'subscriptions.manage',
    'reviews.manage', 'payouts.manage', 'rewards.manage', 'samagri.manage'));
