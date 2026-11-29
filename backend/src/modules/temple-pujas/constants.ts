/** A seat is held this long while the booking is `held` (docs/PHASE7_CONTRACT.md, decision 9). */
export const SEAT_HOLD_MINUTES = 15;
/** A person can have at most this many unpaid holds at once (a seat-hoarding guard). */
export const MAX_ACTIVE_HOLDS_PER_USER = 5;
export const TEMPLE_BOOKING_PREFIX = 'TB-';
export const TEMPLE_BOOKING_REFERENCE_ATTEMPTS = 6;
export const LIST_DEFAULT_LIMIT = 20;
export const LIST_MAX_LIMIT = 50;
/** The stream link is shown from this long before the slot starts ... */
export const STREAM_OPENS_BEFORE_MS = 30 * 60_000;
/** ... until this long after it ends (decision 10). */
export const STREAM_CLOSES_AFTER_MS = 3 * 3_600_000;
/** `temple-booking.transfer-sync` first looks this long after the capture (Razorpay creates the transfer asynchronously). */
export const TRANSFER_SYNC_DELAY_SECONDS = 60;
/** A captured booking whose transfer is not `processed` this long after capture is reported (decision 11). */
export const TRANSFER_DRIFT_HOURS = 48;
/** The hold-expiry job runs a little after the hold ends, so a customer who is mid-payment is not released first. */
export const HOLD_EXPIRY_GRACE_SECONDS = 30;
/** A created order older than this that the provider shows captured is applied by reconciliation. */
export const RECONCILE_MIN_AGE_MINUTES = 10;
export const RECONCILE_WINDOW_HOURS = 48;
/** Public slot listing window. */
export const SLOTS_DEFAULT_DAYS = 60;
export const SLOTS_MAX_DAYS = 180;
export const SLOTS_MAX_ITEMS = 200;
export const MAX_SLOT_HOURS = 24;
