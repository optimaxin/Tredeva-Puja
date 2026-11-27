import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { JobContext } from '../../../queue/job-queue.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../clock.js';
import { REFUND_OPEN_STALE_MINUTES, REFUND_STUCK_MINUTES } from '../constants.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProvider,
  type ProviderRefund,
} from '../payments/payment-provider.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { RefundRecord } from '../repositories/records.js';
import { RefundCompletion } from './refund-completion.service.js';

const OPEN: RefundRecord['status'][] = ['requested', 'approved', 'processing'];
const FIRST_RUN: Pick<JobContext, 'name' | 'attempt' | 'maxAttempts' | 'isFinalAttempt'> = {
  name: 'refund.process',
  attempt: 1,
  maxAttempts: 1,
  isFinalAttempt: false,
};

const codeOf = (err: unknown): string => {
  if (!(err instanceof HttpException)) return 'UNEXPECTED_ERROR';
  const body = err.getResponse();
  return typeof body === 'object' && body !== null && 'code' in body ? String(body.code) : 'HTTP';
};

const providerCodeOf = (err: unknown): string | null => {
  if (!(err instanceof HttpException)) return null;
  const body = err.getResponse() as { details?: { providerCode?: string } };
  return body.details?.providerCode ?? null;
};

/**
 * Executes refunds against the gateway. Runs in the queue worker (`refund.process`), never in a request.
 *
 *   requested | approved --claim--> processing --gateway call--> (provider id stored)
 *       --refund.processed webhook | immediate `processed` | poll--> processed   (or --> failed)
 *
 * The refund row id is the gateway idempotency key, so a retried or duplicated job never refunds twice. A transient
 * gateway error (network, 429, 5xx, wrong keys) retries with the queue's backoff; a rejection by the gateway (4xx), or
 * running out of tries, marks the refund `failed` with the reason on the row, where an admin sees it.
 */
@Injectable()
export class RefundProcessor {
  private readonly logger = new Logger('RefundProcessor');
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly completion: RefundCompletion,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async process(refundId: string, ctx: JobContext = { ...FIRST_RUN }): Promise<void> {
    const refund = await this.repo.findRefund(refundId);
    if (!refund) {
      this.logger.warn(`refund ${refundId} not found: nothing to process`);
      return;
    }
    // processed / failed / rejected / pending_approval: not ours to execute (a replayed job is a no-op).
    if (!OPEN.includes(refund.status)) return;
    if (refund.providerRefundId) return this.syncWithProvider(refund);

    // Exclusive: the job retry and the stuck poll can both arrive; only one may call the gateway. A fresh `processing`
    // row belongs to whoever claimed it; a stale one (crashed attempt) is taken over.
    const staleBefore = new Date(this.clock().getTime() - REFUND_STUCK_MINUTES * 60_000);
    const claimed = await this.repo.claimRefund(refund.id, staleBefore);
    if (!claimed) return;
    const payment = await this.repo.findPayment(claimed.paymentId);
    if (!payment?.providerPaymentId) {
      return this.fail(claimed, 'NO_PROVIDER_PAYMENT', 'the payment has no gateway payment id');
    }
    let result: ProviderRefund;
    try {
      result = await this.provider.refund({
        paymentId: payment.providerPaymentId,
        amountPaise: claimed.amountPaise,
        idempotencyKey: claimed.id,
        notes: { refundId: claimed.id, bookingId: claimed.bookingId },
      });
    } catch (err) {
      return this.onGatewayError(claimed, refund.status, err, ctx);
    }
    await this.repo.transitionRefund(claimed.id, ['processing'], {
      providerRefundId: result.refundId,
    });
    await this.applyProviderStatus(claimed, result.refundId, result.status);
  }

  private async onGatewayError(
    refund: RefundRecord,
    claimedFrom: RefundRecord['status'],
    err: unknown,
    ctx: JobContext,
  ): Promise<void> {
    const code = codeOf(err);
    const providerCode = providerCodeOf(err);
    // The gateway looked at the request and said no (not our keys, not a hiccup): retrying cannot help.
    const rejected =
      code === 'PAYMENT_NOT_FOUND' ||
      (code === 'PAYMENT_PROVIDER_ERROR' && providerCode !== 'AUTH_FAILED');
    if (rejected || ctx.isFinalAttempt) {
      const why = err instanceof HttpException ? err.message : 'unexpected error';
      return this.fail(refund, providerCode ?? code, why);
    }
    // Transient: hand the claim back so the queue's retry (not only the 15 minute poll) can take it.
    if (claimedFrom === 'requested' || claimedFrom === 'approved') {
      await this.repo.transitionRefund(refund.id, ['processing'], { status: claimedFrom });
    }
    throw err;
  }

  private async fail(refund: RefundRecord, code: string, message: string): Promise<void> {
    const failed = await this.repo.transitionRefund(refund.id, OPEN, {
      status: 'failed',
      snapshotMerge: {
        failure: { code, message: message.slice(0, 200), at: this.clock().toISOString() },
      },
    });
    if (failed) this.completion.onFailed(failed, code);
  }

  private async applyProviderStatus(
    refund: RefundRecord,
    providerRefundId: string,
    status: ProviderRefund['status'],
  ): Promise<void> {
    if (status === 'pending') return; // the webhook (or the poll) finishes it
    const applied = await this.repo.applyProviderRefundOutcome(providerRefundId, status);
    if (status === 'processed')
      await this.completion.onProcessed(refund.id, applied?.changed ?? true);
    else if (applied?.changed) this.completion.onFailed(applied.refund, 'PROVIDER_REFUND_FAILED');
  }

  /** The gateway is asked for a refund whose webhook never arrived. */
  private async syncWithProvider(refund: RefundRecord): Promise<void> {
    const seen = await this.provider.fetchRefund(refund.providerRefundId!);
    await this.applyProviderStatus(refund, seen.refundId, seen.status);
  }

  /**
   * Fallback for lost webhooks and crashed workers: every refund still `processing` after REFUND_STUCK_MINUTES is asked
   * about at the gateway (provider id known) or executed again (not known; the gateway de-duplicates).
   */
  async pollStuck(limit = 50): Promise<{ checked: number; failed: number; requeued: number }> {
    const requeued = await this.requeueStaleOpen(limit);
    const before = new Date(this.clock().getTime() - REFUND_STUCK_MINUTES * 60_000);
    const stuck = await this.repo.listStuckRefunds(before, limit);
    let failed = 0;
    for (const refund of stuck) {
      try {
        await this.process(refund.id);
      } catch (err) {
        failed++;
        this.logger.warn(`poll of refund ${refund.id} failed: ${codeOf(err)}`);
      }
    }
    return { checked: stuck.length, failed, requeued };
  }

  /**
   * A refund still `requested` / `approved` long after it was created lost its queue job (the outbox row is marked done once
   * the job is enqueued, so a Redis flush or an exhausted job leaves it behind). Re-enqueue it: the refund id is the gateway
   * idempotency key and the claim is exclusive, so a second job for a live one is harmless. Returns how many were queued.
   */
  async requeueStaleOpen(limit = 50): Promise<number> {
    const stale = REFUND_OPEN_STALE_MINUTES * 60_000;
    const now = this.clock().getTime();
    const rows = await this.repo.listStaleOpenRefunds(new Date(now - stale), limit);
    const bucket = Math.floor(now / stale);
    await this.repo.enqueueOutbox(
      rows.map((r) => ({
        topic: 'refund.process',
        payload: { refundId: r.id, bookingId: r.bookingId },
        dedupeKey: `refund:${r.idempotencyKey}:sweep:${bucket}`,
      })),
    );
    return rows.length;
  }
}
