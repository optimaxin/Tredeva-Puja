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
  // Slice 8a (live video): delayed room open (available_at = scheduled_for - 15 min) and the recording start once both joined
  liveOpenRoom: 'live.open-room',
  liveStartRecording: 'live.start-recording',
  // Slice 8c (premium subscriptions): payment receipt e-mail ("payment receipt, not a tax invoice") after a recurring charge
  subscriptionReceipt: 'subscription.receipt',
  // Temple portal: a request was filed (notify the admins), a request was decided (e-mail the temple user), a slot was
  // cancelled at the temple's request (refund every confirmed booking through the existing refund path).
  templePortalRequestFiled: 'temple-portal.request-filed',
  templePortalRequestDecided: 'temple-portal.request-decided',
  templePortalSlotCancelRefund: 'temple-portal.slot-cancel-refund',
  // Slice 9a (reviews): delayed review request (T+2 h) and the single reminder (T+3 days), both available_at in the future
  reviewRequest: 'review.request',
  reviewReminder: 'review.reminder',
  // Slice 9b (payouts): earning at completion, delayed hold release (available_at = payable_at), one send per approved payout
  earningCreate: 'earning.create',
  payoutReleaseHold: 'payout.release-hold',
  payoutSend: 'payout.send',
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
  /** Slice 8a: recordings past their retention (`LIVE_RECORDING_RETENTION_DAYS`) are deleted from the private bucket. */
  liveRetention: 'live.retention',
  /** Slice 8c: open subscriptions not synced for 24 h are fetched from Razorpay; receipt e-mails that never went out are queued again. */
  subscriptionsReconcile: 'subscriptions.reconcile',
  /** Slice 8b: transcode jobs that never reached the queue are pushed again, a crashed transcode is failed, the edge `.public` marker is healed. */
  libraryReconcile: 'library.reconcile',
  /** Slice 9c: nightly trust anomaly jobs (idempotent per day) and the hourly retry of penalty effects that did not all run. */
  trustAnomalies: 'trust.anomalies',
  trustPenaltiesReconcile: 'trust.penalties-reconcile',
  /** Slice 9a: completed bookings without a review call get one, lost review-request rows are written again. */
  reviewsReconcile: 'reviews.reconcile',
  /** Slice 9d: nightly backstop for the booking-completed observer (loyalty points, referral rewards, pandit milestone tiers and their bonuses). */
  rewardsReconcile: 'rewards.reconcile',
  /** Slice 9b: acts only on IST Monday >= 10:00 (idempotent per ISO week, unique batch_key); runs hourly so a missed hour self-heals. */
  payoutsWeeklyBatch: 'payouts.weekly-batch',
  /** Slice 9b: missing earnings, held earnings past payable_at, refunds, unsent and in-flight payouts. */
  payoutsReconcile: 'payouts.reconcile',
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
  [OUTBOX_TOPIC.liveOpenRoom]: RETRY_30S,
  [OUTBOX_TOPIC.liveStartRecording]: RETRY_30S,
  [OUTBOX_TOPIC.subscriptionReceipt]: RETRY_30S,
  [OUTBOX_TOPIC.templePortalRequestFiled]: RETRY_30S,
  [OUTBOX_TOPIC.templePortalRequestDecided]: RETRY_30S,
  [OUTBOX_TOPIC.templePortalSlotCancelRefund]: RETRY_30S,
  [OUTBOX_TOPIC.reviewRequest]: RETRY_30S,
  [OUTBOX_TOPIC.reviewReminder]: RETRY_30S,
  [OUTBOX_TOPIC.earningCreate]: RETRY_30S,
  [OUTBOX_TOPIC.payoutReleaseHold]: RETRY_30S,
  // A payout send is retried at most once (same idempotency key): a second failure waits for an admin.
  [OUTBOX_TOPIC.payoutSend]: { attempts: 2, backoff: { type: 'fixed', delayMs: 60_000 } },
};

/**
 * Extra queue jobs a topic fans out to next to its own job (slice 6a: `booking.confirmed` also starts dispatch,
 * `booking.cancelled` also closes the run). A queue job name has ONE handler, so the existing owners (email, order
 * expiry) keep theirs untouched. Each fan-out job gets the id `outbox-<row id>-<job>` and the options of its topic.
 */
export const FANOUT_JOBS: Readonly<Record<string, readonly string[]>> = {
  // 'live.on-confirmed' (slice 8a) schedules the delayed room-open job of an online booking.
  [OUTBOX_TOPIC.bookingConfirmed]: ['dispatch.on-confirmed', 'live.on-confirmed'],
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
