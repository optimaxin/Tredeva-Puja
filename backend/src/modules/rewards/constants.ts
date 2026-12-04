/** Milestone tiers as shipped: 25 / 100 / 250 / 500 completed bookings (the editable `reward_tiers` table is the live source). */
export const DEFAULT_TIER_THRESHOLDS = [25, 100, 250, 500] as const;
/** Used only when no active `loyalty_config` row exists (the migration seeds one). 1 point per Rs 10 taxable. */
export const FALLBACK_PAISE_PER_POINT = 1000;
export const FALLBACK_REFERRAL_POINTS = 200;
/** The nightly reconcile re-checks bookings completed in this window, and at most this many per run. */
export const RECONCILE_LOOKBACK_MS = 30 * 86_400_000;
export const RECONCILE_BATCH = 2000;
/** "Nightly": once a day. The observer is the fast path; this is the durable backstop. */
export const REWARDS_RECONCILE_EVERY_MS = 86_400_000;
export const REFERRAL_CODE_ATTEMPTS = 8;
