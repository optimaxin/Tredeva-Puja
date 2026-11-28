import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { MetricsService } from '../../../metrics/metrics.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../clock.js';
import {
  CREDIT_NOTE_ALERT_MINUTES,
  CREDIT_NOTE_SWEEP_WINDOW_DAYS,
  RECONCILIATION_WINDOW_HOURS,
  WEBHOOK_STALE_MINUTES,
} from '../constants.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../payments/payment-provider.js';
import { PaymentsService } from '../payments/payments.service.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { ReconMismatch, ReconRunRecord } from '../repositories/records.js';
import { compare, type ReconFinding } from './reconcile.js';

export interface ReconRunResult {
  run: ReconRunRecord;
  autoFixed: number;
}

const MAX_REFUND_LOOKUPS = 200;
const MAX_CREDIT_NOTE_FLAGS = 200;

const describe = (err: unknown): string =>
  err instanceof HttpException
    ? `${(err.getResponse() as { code?: string }).code ?? 'HTTP'}`
    : err instanceof Error
      ? err.message
      : String(err);

/**
 * The I/O around the pure comparison: read the gateway and our side for the last 48 h, compare, repair the one safe
 * kind of drift (by replaying the idempotent capture path, never by writing rows directly), store everything else on the
 * run, and make it loud (Sentry error + `reconciliation_mismatches_total`). Exit criterion: a run with `mismatches: []`.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger('Reconciliation');
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly payments: PaymentsService,
    private readonly metrics: MetricsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async run(): Promise<ReconRunResult> {
    const to = this.clock();
    const from = new Date(to.getTime() - RECONCILIATION_WINDOW_HOURS * 3_600_000);
    const started = await this.repo.startReconRun(from, to);
    try {
      return await this.execute(started, from, to);
    } catch (err) {
      await this.repo.finishReconRun(started.id, { checked: 0, mismatches: [], status: 'failed' });
      this.metrics.reconciliationRuns.inc({ status: 'failed' });
      Sentry.captureException(err, { tags: { job: 'reconcile' } });
      this.logger.error(`reconciliation run ${started.id} failed: ${describe(err)}`);
      throw err;
    }
  }

  private async execute(started: ReconRunRecord, from: Date, to: Date): Promise<ReconRunResult> {
    const providerPayments = await this.provider.listPayments({ from, to });
    const staleBefore = new Date(to.getTime() - WEBHOOK_STALE_MINUTES * 60_000);
    const snap = await this.repo.reconciliationSnapshot(
      { from, to },
      providerPayments.map((p) => p.orderId),
      staleBefore,
    );
    const refunds = await this.withProviderView(snap.refunds);
    const missingCreditNotes = await this.repo.listRefundsMissingCreditNote(
      new Date(to.getTime() - CREDIT_NOTE_SWEEP_WINDOW_DAYS * 86_400_000),
      new Date(to.getTime() - CREDIT_NOTE_ALERT_MINUTES * 60_000),
      MAX_CREDIT_NOTE_FLAGS,
    );
    const { checked, findings } = compare({
      providerName: this.provider.name,
      window: { from, to },
      now: to,
      providerPayments,
      payments: snap.payments,
      bookings: snap.bookings,
      refunds,
      staleWebhooks: snap.staleWebhooks,
      cancelRefundDue: snap.cancelRefundDue,
      missingCreditNotes,
    });

    const unresolved: ReconMismatch[] = [];
    let autoFixed = 0;
    for (const f of findings) {
      if (f.fix && (await this.tryFix(f, providerPayments))) {
        autoFixed++;
        this.metrics.reconciliationFixed.inc({ kind: f.mismatch.kind });
      } else {
        unresolved.push(f.mismatch);
        this.metrics.reconciliationMismatches.inc({ kind: f.mismatch.kind });
      }
    }
    const status = unresolved.length === 0 ? 'ok' : 'mismatches';
    const run = await this.repo.finishReconRun(started.id, {
      checked,
      mismatches: unresolved,
      status,
    });
    this.metrics.reconciliationRuns.inc({ status });
    this.report(run, autoFixed);
    return { run, autoFixed };
  }

  /** Asks the gateway about our refunds that have its id (bounded: the newest first). */
  private async withProviderView(
    records: Awaited<ReturnType<BookingsRepository['reconciliationSnapshot']>>['refunds'],
  ) {
    const out: {
      record: (typeof records)[number];
      provider: Awaited<ReturnType<PaymentProvider['fetchRefund']>> | null;
    }[] = [];
    let lookups = 0;
    for (const record of records) {
      let provider = null;
      if (record.providerRefundId && lookups++ < MAX_REFUND_LOOKUPS) {
        try {
          provider = await this.provider.fetchRefund(record.providerRefundId);
        } catch (err) {
          // A refund we cannot read is reported by the state check (no view), not by failing the whole run.
          this.logger.warn(`could not read refund ${record.id} at the gateway: ${describe(err)}`);
        }
      }
      out.push({ record, provider });
    }
    return out;
  }

  /** The only auto-repair: replay the idempotent capture. Anything it refuses stays an unresolved mismatch. */
  private async tryFix(
    f: ReconFinding,
    providerPayments: Awaited<ReturnType<PaymentProvider['listPayments']>>,
  ): Promise<boolean> {
    const fix = f.fix!;
    try {
      const payment = await this.repo.findPayment(fix.paymentId);
      if (!payment) return false;
      if (fix.kind === 'apply_provider_capture') {
        await this.payments.applyProviderCapture(
          payment,
          {
            paymentId: fix.observed.paymentId,
            amountPaise: fix.observed.amountPaise,
            method: fix.observed.method,
            capturedAt: fix.observed.capturedAt,
          },
          'reconcile',
        );
      } else {
        const seen = providerPayments.find((p) => p.paymentId === payment.providerPaymentId);
        await this.payments.applyCaptured(payment.id, {
          providerPaymentId: payment.providerPaymentId ?? seen?.paymentId ?? '',
          method: payment.method,
          capturedAt: payment.capturedAt ?? this.clock(),
          raw: { provider: this.provider.name, source: 'reconcile', method: payment.method },
        });
      }
      return true;
    } catch (err) {
      // The slot was lost while paying: the booking is already cancelled and its refund committed in the same
      // transaction (a final business outcome, like in the webhook processor), so the drift is resolved.
      if (describe(err) === 'SLOT_UNAVAILABLE') return true;
      f.mismatch.detail = { ...f.mismatch.detail, fixError: describe(err) };
      return false;
    }
  }

  private report(run: ReconRunRecord, autoFixed: number): void {
    if (autoFixed > 0) {
      this.logger.warn(
        `reconciliation ${run.id} repaired ${autoFixed} payment(s) the webhook had missed`,
      );
    }
    if (run.mismatches.length === 0) {
      this.logger.log(`reconciliation ${run.id}: checked ${run.checked}, no drift`);
      return;
    }
    Sentry.captureMessage('reconciliation found payment/refund drift', {
      level: 'error',
      extra: {
        runId: run.id,
        count: run.mismatches.length,
        kinds: [...new Set(run.mismatches.map((m) => m.kind))],
      },
    });
    this.logger.error(`reconciliation ${run.id}: ${run.mismatches.length} unresolved mismatch(es)`);
  }

  async list(limit: number): Promise<ReconRunRecord[]> {
    return this.repo.listReconRuns(limit);
  }
}
