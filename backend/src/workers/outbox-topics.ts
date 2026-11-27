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
} as const;

export const HANDLED_OUTBOX_TOPICS: readonly string[] = Object.values(OUTBOX_TOPIC);

/** Repeatable (scheduled) jobs: not outbox rows. */
export const SCHEDULED_JOB = {
  reconcileHourly: 'reconcile.hourly',
  refundPollStuck: 'refund.poll-stuck',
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
};

/**
 * Topics other code already writes but nothing consumes yet. They are listed here on purpose, so "not implemented"
 * is a decision recorded in code and not a silent gap. They remain `processed_at is null` until their owner ships.
 */
export const NOT_IMPLEMENTED_OUTBOX_TOPICS: Readonly<Record<string, string>> = {
  'booking.pandit_assigned': 'Phase 6: notification',
};

/** Retry delay for a failing outbox row: 30 s, 1 min, 2 min ... capped at 1 hour. */
export const outboxBackoffMs = (attempts: number): number =>
  Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 3_600_000);
