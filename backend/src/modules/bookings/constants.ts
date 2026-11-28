/** Redis cache for GET /bookings/slots (docs/PHASE5_CONTRACT.md: 30 s). */
export const SLOT_CACHE_TTL_SECONDS = 30;
/** Slot cache cells are ~2 km wide (0.02 degrees), so neighbours share an entry. */
export const SLOT_CACHE_CELL_DEGREES = 0.02;
export const SLOT_CACHE_PREFIX = 'bk:slots:v1';

export const BOOKINGS_DEFAULT_LIMIT = 20;
export const BOOKINGS_MAX_LIMIT = 50;
/** How far ahead a booking can be made. */
export const MAX_ADVANCE_DAYS = 180;

export const BOOKING_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const BOOKING_CODE_LENGTH = 6;
export const BOOKING_CODE_ATTEMPTS = 6;

export const FAKE_PROVIDER_KEY_ID = 'rzp_fake_dev_key';

/**
 * A quote's timer fires this long AFTER `quote_expires_at`, so a customer who is mid-payment (a slow UPI approval) is not
 * failed and then refunded. The user-facing `quote_expires_at` is unchanged: only the background timer is late.
 */
export const QUOTE_EXPIRY_GRACE_MINUTES = 10;
/** Even with a payment in flight the booking is failed this long after `quote_expires_at` (an authorization that never captures). */
export const QUOTE_EXPIRY_HARD_CAP_MINUTES = 120;
export const quoteTimerAt = (expiresAt: Date): Date =>
  new Date(expiresAt.getTime() + QUOTE_EXPIRY_GRACE_MINUTES * 60_000);

/** A refund `processing` for longer than this without a webhook is polled at the gateway. */
export const REFUND_STUCK_MINUTES = 15;
/** Window the reconciliation job compares. */
export const RECONCILIATION_WINDOW_HOURS = 48;
/** A webhook that is still unprocessed after this long is a reconciliation mismatch. */
export const WEBHOOK_STALE_MINUTES = 10;

/**
 * The smallest order the payment gateway accepts (Razorpay: 100 paise = INR 1). `payments.amount_paise` is also checked
 * `> 0`. A booking whose total is below this cannot be paid, so it is refused up front (409 PUJA_NOT_BOOKABLE).
 */
export const MIN_GATEWAY_AMOUNT_PAISE = 100;

/** A refund still `requested` / `approved` for this long lost its queue job (or never got one): the sweep re-enqueues it. */
export const REFUND_OPEN_STALE_MINUTES = 20;
/** The sweep also flags it in reconciliation once it is this old (the re-enqueue did not help). */
export const REFUND_OPEN_ALERT_MINUTES = 60;
/** A confirmed booking with no invoice after this long lost its `invoice.generate` job: the sweep re-enqueues it. */
export const INVOICE_MISSING_MINUTES = 30;
/** The invoice sweep only looks at bookings confirmed within this many days (older gaps are an ops matter). */
export const INVOICE_SWEEP_WINDOW_DAYS = 7;
/** Manual refunds sent without an Idempotency-Key are de-duplicated inside this window (double click). */
export const MANUAL_REFUND_DEDUPE_SECONDS = 120;

/** "Seller details are not configured" is logged at most this often, however many jobs hit it. */
export const SELLER_WARN_INTERVAL_MINUTES = 15;
/** A processed refund with an invoice and no credit note after this long lost its `credit_note.generate` job: the sweep re-enqueues it. */
export const CREDIT_NOTE_MISSING_MINUTES = 30;
/** Reconciliation flags a processed refund that still has no credit note after this long (the sweep did not fix it). */
export const CREDIT_NOTE_ALERT_MINUTES = 60;
/** The credit note sweep only looks at refunds processed within this many days. */
export const CREDIT_NOTE_SWEEP_WINDOW_DAYS = 7;
