import type { JobOptions } from '../queue/job-queue.js';

/**
 * Which outbox topics this build of the drainer owns. The drainer SELECTS only these (see
 * `BookingsRepository.drainOutbox`), so a row for any other topic stays untouched, unprocessed and visible, and can
 * never block the ones that are handled. Phase 6 adds its topics here when it adds the handler.
 */
export const OUTBOX_TOPIC = {
  expireQuote: 'booking.expire-quote',
  expireOrder: 'payment.expire-order',
  amountMismatch: 'payment.amount-mismatch',
  // Slice 5c
  refundProcess: 'refund.process',
  invoiceGenerate: 'invoice.generate',
  invoiceEmail: 'invoice.email',
  bookingConfirmed: 'booking.confirmed',
  refundProcessedEmail: 'refund.processed.email',
  bookingCancelled: 'booking.cancelled',
  // Credit notes (GST): one per processed refund of an invoiced booking
  creditNoteGenerate: 'credit_note.generate',
  creditNoteEmail: 'credit_note.email',
  // Slice 6a (dispatch)
  bookingPanditAssigned: 'booking.pandit_assigned',
  bookingPanditUnassigned: 'booking.pandit_unassigned',
  bookingStatusChanged: 'booking.status-changed',
  // Slice 7a (chadawa): receipt PDF + e-mail after a capture, and the follow-up look at the Route transfer
  chadawaReceipt: 'chadawa.receipt',
  chadawaReceiptEmail: 'chadawa.receipt.email',
  chadawaTransferSync: 'chadawa.transfer-sync',
  // Slice 7b (temple puja bookings): seat-hold expiry, confirmation message, Route transfer follow-up, late-capture refund
  templeBookingExpireHold: 'temple-booking.expire-hold',
  templeBookingConfirmed: 'temple-booking.confirmed',
  templeBookingTransferSync: 'temple-booking.transfer-sync',
  templeBookingLateRefund: 'temple-booking.late-refund',
} as const;

export const HANDLED_OUTBOX_TOPICS: readonly string[] = Object.values(OUTBOX_TOPIC);

/** Repeatable (scheduled) jobs: not outbox rows. */
export const SCHEDULED_JOB = {
  reconcileHourly: 'reconcile.hourly',
  refundPollStuck: 'refund.poll-stuck',
  /** Slice 7a: chadawa captures missed by the webhook, transfers not settled after 48 h, receipts that were never issued. */
  templesReconcile: 'temples.reconcile',
  /** Slice 7b: temple-puja captures missed by the webhook, lost hold-expiry jobs, transfers not settled after 48 h. */
  templePujasReconcile: 'temple-pujas.reconcile',
} as const;
export const RECONCILE_EVERY_MS = 3_600_000;
export const REFUND_POLL_EVERY_MS = 300_000;

const RETRY_30S: Pick<JobOptions, 'attempts' | 'backoff'> = {
  attempts: 6,
  backoff: { type: 'exponential', delayMs: 30_000 },
};

/**
 * Topics the drainer turns into queue jobs (job id = outbox row id, so a re-dispatch after a crash is de-duplicated),
 * with their retry policy. The job carries the outbox payload as is.
 */
export const QUEUED_TOPIC_OPTIONS: Readonly<
  Record<string, Pick<JobOptions, 'attempts' | 'backoff'>>
> = {
  [OUTBOX_TOPIC.expireQuote]: { attempts: 5, backoff: { type: 'exponential', delayMs: 10_000 } },
  [OUTBOX_TOPIC.expireOrder]: { attempts: 5, backoff: { type: 'exponential', delayMs: 10_000 } },
  [OUTBOX_TOPIC.refundProcess]: RETRY_30S,
  [OUTBOX_TOPIC.invoiceGenerate]: RETRY_30S,
  [OUTBOX_TOPIC.invoiceEmail]: RETRY_30S,
  [OUTBOX_TOPIC.creditNoteGenerate]: RETRY_30S,
  [OUTBOX_TOPIC.creditNoteEmail]: RETRY_30S,
  [OUTBOX_TOPIC.bookingConfirmed]: {
    attempts: 5,
    backoff: { type: 'exponential', delayMs: 30_000 },
  },
  [OUTBOX_TOPIC.refundProcessedEmail]: {
    attempts: 5,
    backoff: { type: 'exponential', delayMs: 30_000 },
  },
  [OUTBOX_TOPIC.bookingCancelled]: {
    attempts: 5,
    backoff: { type: 'exponential', delayMs: 10_000 },
  },
  [OUTBOX_TOPIC.bookingPanditAssigned]: {
    attempts: 6,
    backoff: { type: 'exponential', delayMs: 10_000 },
  },
  [OUTBOX_TOPIC.bookingPanditUnassigned]: {
    attempts: 6,
    backoff: { type: 'exponential', delayMs: 10_000 },
  },
  [OUTBOX_TOPIC.bookingStatusChanged]: {
    attempts: 5,
    backoff: { type: 'exponential', delayMs: 10_000 },
  },
  [OUTBOX_TOPIC.chadawaReceipt]: RETRY_30S,
  [OUTBOX_TOPIC.chadawaReceiptEmail]: RETRY_30S,
  [OUTBOX_TOPIC.chadawaTransferSync]: RETRY_30S,
  [OUTBOX_TOPIC.templeBookingExpireHold]: {
    attempts: 5,
    backoff: { type: 'exponential', delayMs: 10_000 },
  },
  [OUTBOX_TOPIC.templeBookingConfirmed]: RETRY_30S,
  [OUTBOX_TOPIC.templeBookingTransferSync]: RETRY_30S,
  [OUTBOX_TOPIC.templeBookingLateRefund]: RETRY_30S,
};

/**
 * Extra queue jobs a topic fans out to next to its own job (slice 6a: `booking.confirmed` also starts dispatch,
 * `booking.cancelled` also closes the run). A queue job name has ONE handler, so the existing owners (email, order
 * expiry) keep theirs untouched. Each fan-out job gets the id `outbox-<row id>-<job>` and the options of its topic.
 */
export const FANOUT_JOBS: Readonly<Record<string, readonly string[]>> = {
  [OUTBOX_TOPIC.bookingConfirmed]: ['dispatch.on-confirmed'],
  [OUTBOX_TOPIC.bookingCancelled]: ['dispatch.on-cancelled'],
};

/**
 * Topics other code already writes but nothing consumes yet. They are listed here on purpose, so "not implemented"
 * is a decision recorded in code and not a silent gap. They remain `processed_at is null` until their owner ships.
 */
export const NOT_IMPLEMENTED_OUTBOX_TOPICS: Readonly<Record<string, string>> = {};

/** Retry delay for a failing outbox row: 30 s, 1 min, 2 min ... capped at 1 hour. */
export const outboxBackoffMs = (attempts: number): number =>
  Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 3_600_000);
