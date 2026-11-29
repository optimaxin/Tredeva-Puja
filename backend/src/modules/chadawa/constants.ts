/** A chadawa quote is valid this long (docs/PHASE7_CONTRACT.md: 15 min). */
export const CHADAWA_QUOTE_TTL_MINUTES = 15;
export const CHADAWA_REFERENCE_PREFIX = 'TC-';
export const CHADAWA_REFERENCE_ATTEMPTS = 6;
export const CHADAWA_DEFAULT_LIMIT = 20;
export const CHADAWA_MAX_LIMIT = 50;
/** `chadawa.transfer-sync` first looks this long after the capture (Razorpay creates the transfer asynchronously). */
export const TRANSFER_SYNC_DELAY_SECONDS = 60;
/** A paid offering whose transfer is not `processed` this long after capture is reported by the hourly pass. */
export const TRANSFER_DRIFT_HOURS = 48;
/** A paid offering with no receipt after this long lost its `chadawa.receipt` job: the sweep re-enqueues it. */
export const RECEIPT_MISSING_MINUTES = 30;
export const SWEEP_WINDOW_DAYS = 7;
/** A created order older than this that Razorpay shows captured is applied by reconciliation. */
export const RECONCILE_MIN_AGE_MINUTES = 10;
export const RECONCILE_WINDOW_HOURS = 48;
export const RECEIPT_URL_PREFIX = '/me/offerings';
