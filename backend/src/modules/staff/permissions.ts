import { PERMISSIONS, type Permission } from '../../db/schema/permissions.js';
import type { Role } from '../../db/schema/enums.js';
import type { PanditAction } from '../pandits/verification-state-machine.js';

export { PERMISSIONS };
export type { Permission };

/** Roles that implicitly hold every permission. */
export const FULL_ACCESS_ROLES: readonly Role[] = ['admin', 'super_admin'];

export const isPermission = (value: string): value is Permission =>
  (PERMISSIONS as readonly string[]).includes(value);

/** Plain-language catalogue (served to the admin UI is the frontend's job; this keeps docs and API aligned). */
export const PERMISSION_DESCRIPTIONS: Readonly<Record<Permission, string>> = {
  'pandits.view': 'See the pandit queue, applications and their status history',
  'pandits.documents': 'Open KYC documents and accept or reject them',
  'pandits.review': 'Request changes, schedule interviews, pass or reject, verify bank details',
  'pandits.approve': 'Approve a pandit or reinstate a suspended one',
  'pandits.manage': 'Suspend or deactivate a pandit',
  'training.manage': 'Create and edit training modules and quizzes',
  'policies.manage': 'Publish new policy versions',
  'users.view': 'See the (masked) user list',
  'hiring.view': 'See pandit hiring applications and their status history',
  'hiring.documents': "Open hiring applicants' documents and accept or reject them",
  'hiring.review':
    'Request changes, schedule interviews, pass, reject or reopen hiring applications',
  'hiring.accounts': 'Create pandit accounts for passed applicants and reset their passwords',
  'catalog.manage':
    'Create and edit pujas, categories, deities and festivals; publish pujas; upload images',
  'bookings.manage': 'See all bookings, assign a pandit by hand and cancel bookings',
  'bookings.refund':
    'Approve or reject refunds above the approval threshold and issue manual refunds',
  'pricing.manage':
    'Edit the pricing configuration, the refund policy, city bands and festival surges',
  'settings.manage':
    'Edit platform settings: the seller of record printed on GST invoices and credit notes',
  'dispatch.manage':
    'See the dispatch queue and candidates, force-start or restart dispatch, reset door OTPs',
  'trust.review': 'Review trust flags raised by the chat contact-sharing detector',
  'temples.manage':
    'Create and onboard temples (documents, bank, linked account), activate or suspend them and manage their offerings and the chadawa fee',
  'temples.settlement': 'See per-temple settlement reports and export them',
  'chadawa.manage':
    'See chadawa offerings made, refund them (transfer reversed first) and resend receipts',
  'library.manage':
    'Create, upload, mark up, publish and unpublish recorded library videos and see their transcode state',
  'subscriptions.manage':
    'Sync subscription plans with the payment gateway, see and cancel subscriptions and grant or revoke complimentary premium',
  'reviews.manage':
    'Work the review-call queue, record call outcomes, edit the call script and hide or restore reviews',
  'payouts.manage':
    'See pandit earnings, approve and send weekly payout batches, retry failed payouts and approve penalties',
  'rewards.manage':
    'Edit reward tiers and loyalty settings, adjust loyalty points and see referrals',
  'samagri.manage':
    'Manage samagri kits, pickup points, stock and kit units (signed QR codes)',
};

/** Sorted in catalogue order, de-duplicated. */
export function sortPermissions(perms: Iterable<Permission>): Permission[] {
  const set = new Set(perms);
  return PERMISSIONS.filter((p) => set.has(p));
}

/**
 * What the caller can actually do: admin / super_admin hold everything; staff hold only their
 * ticked set; everyone else holds nothing (a stale permission row of a non-staff user is ignored).
 */
export function effectivePermissions(
  roles: readonly Role[],
  granted: readonly Permission[],
): Permission[] {
  if (roles.some((r) => FULL_ACCESS_ROLES.includes(r))) return [...PERMISSIONS];
  if (roles.includes('staff')) return sortPermissions(granted);
  return [];
}

/** Every `pandits.*` write permission needs `pandits.view` to be of any use. */
export const PANDIT_WRITE_PERMISSIONS: readonly Permission[] = [
  'pandits.documents',
  'pandits.review',
  'pandits.approve',
  'pandits.manage',
];

/** Every `hiring.*` write permission needs `hiring.view` to be of any use. */
export const HIRING_WRITE_PERMISSIONS: readonly Permission[] = [
  'hiring.documents',
  'hiring.review',
  'hiring.accounts',
];

/** Returns an explanation when the set breaks a dependency rule, else null. */
export function permissionSetProblem(perms: readonly Permission[]): string | null {
  const has = new Set(perms);
  if (!has.has('pandits.view') && PANDIT_WRITE_PERMISSIONS.some((p) => has.has(p))) {
    return 'pandits.view is required whenever another pandits.* permission is granted';
  }
  if (!has.has('hiring.view') && HIRING_WRITE_PERMISSIONS.some((p) => has.has(p))) {
    return 'hiring.view is required whenever another hiring.* permission is granted';
  }
  return null;
}

/** The permission a verification action needs (on top of `pandits.view` at the route). */
export const ACTION_PERMISSION: Readonly<Record<Exclude<PanditAction, 'submit'>, Permission>> = {
  request_changes: 'pandits.review',
  schedule_interview: 'pandits.review',
  pass_interview: 'pandits.review',
  reject: 'pandits.review',
  reopen: 'pandits.review',
  approve: 'pandits.approve',
  reinstate: 'pandits.approve',
  suspend: 'pandits.manage',
  deactivate: 'pandits.manage',
};

export function hasAll(held: readonly Permission[], required: readonly Permission[]): boolean {
  return required.every((p) => held.includes(p));
}
