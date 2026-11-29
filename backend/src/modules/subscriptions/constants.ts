import type { SubscriptionStatus } from '../../db/schema/subscriptions.js';

/** Plans seeded by 0018. The Razorpay plan is created lazily by the admin plan sync. */
export const PLAN_CODES = ['premium_monthly', 'premium_yearly'] as const;

/**
 * What a premium plan includes, as STABLE i18n KEYS (the frontend maps them to en + hi strings; the API never ships prose).
 * Phase 8 only has the library: more perks are added here as the product grows.
 */
export const PREMIUM_PERKS: readonly string[] = [
  'premium.perk.full_library',
  'premium.perk.hd_playback',
  'premium.perk.resume_bookmarks',
];

/**
 * How long a `created` subscription (checkout never completed) may be reused by a retry of `POST /subscriptions`, and the
 * authorisation window we ask Razorpay for (`expire_by`). After that it is abandoned.
 */
export const CHECKOUT_WINDOW_MS = 24 * 3_600_000;

/** The reconcile job fetches open subscriptions that were not synced for this long (decision 12: 24 h). */
export const RECONCILE_STALE_MS = 24 * 3_600_000;
export const RECONCILE_BATCH = 100;

export const MAX_GRANT_MS = 5 * 365 * 86_400_000;

export const isTerminal = (s: SubscriptionStatus): boolean =>
  s === 'cancelled' || s === 'completed' || s === 'expired';
