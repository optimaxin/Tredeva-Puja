/**
 * Staff feature permissions (docs/PHASE3_CONTRACT.md, "Permission catalogue"). The SQL check on
 * staff_permissions.permission in 0006_staff.sql mirrors this list.
 */
export const PERMISSIONS = [
  'pandits.view',
  'pandits.documents',
  'pandits.review',
  'pandits.approve',
  'pandits.manage',
  'training.manage',
  'policies.manage',
  'users.view',
  'hiring.view',
  'hiring.documents',
  'hiring.review',
  'hiring.accounts',
  'catalog.manage',
  'bookings.manage',
  'bookings.refund',
  'pricing.manage',
  'settings.manage',
  'dispatch.manage',
  'trust.review',
  'temples.manage',
  'temples.settlement',
  'chadawa.manage',
  'library.manage',
  'subscriptions.manage',
  'reviews.manage',
  'payouts.manage',
  'rewards.manage',
  'samagri.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];
