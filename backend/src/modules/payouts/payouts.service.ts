import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { JOB_QUEUE, type JobQueue } from '../../queue/job-queue.js';
import {
  PLACEHOLDER_PAYOUT_CONFIG,
  type BatchStatus,
  type DeductionStatus,
  type EarningKind,
  type EarningStatus,
  type PayoutConfigData,
  type PayoutStatus,
} from './constants.js';
import {
  isoWeekKey,
  isWeeklyBatchWindow,
  nextBatchAt,
  validateConfigData,
} from './earning-math.js';
import {
  PayoutAmbiguousError,
  PayoutRejectedError,
  batchNotDraft,
  batchNotFound,
  configInvalid,
  deductionNotFound,
  deductionNotOpen,
  nothingToPay,
  panditProfileMissing,
  payoutNotFound,
  payoutNotRetryable,
} from './errors.js';
import { accountKind } from './ledger.js';
import type { BonusInput, BonusPort, DeductionInput, DeductionPort } from './payout-ports.js';
import {
  PAYOUT_PROVIDER,
  type PayoutProvider,
  type ProviderPayout,
} from './provider/payout-provider.js';
import {
  PAYOUTS_REPOSITORY,
  type BatchDetail,
  type BatchRecord,
  type CursorPage,
  type DeductionRecord,
  type EarningItem,
  type LedgerRecord,
  type PayoutRecord,
  type PayoutsRepository,
} from './repositories/payouts.repository.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' &&
  !Number.isNaN(Date.parse(v['at'])) &&
  typeof v['id'] === 'string' &&
  UUID.test(v['id']);
const validLedgerCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string' && /^\d{1,15}$/.test(v['id']);

interface PageArgs {
  cursor?: string;
  limit?: number;
}

const SEND_STALE_MS = 15 * 60_000;
const INFLIGHT_STALE_MS = 60 * 60_000;

/**
 * Pandit earnings, the ledger, weekly batches, payouts, deductions (Phase 9b, docs/PHASE9_CONTRACT.md).
 * Money moves ONLY through an approved batch; every step is idempotent (the queue delivers at least once).
 * Implements `DEDUCTION_PORT` and `BONUS_PORT` for trust penalties and reward bonuses.
 */
@Injectable()
export class PayoutsService implements DeductionPort, BonusPort {
  private readonly logger = new Logger('Payouts');
  private readonly clock: Clock;

  constructor(
    @Inject(PAYOUTS_REPOSITORY) private readonly repo: PayoutsRepository,
    @Inject(PAYOUT_PROVIDER) private readonly provider: PayoutProvider,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Optional() @Inject(JOB_QUEUE) private readonly queue?: JobQueue,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  // ===================================================================== earnings
  /** Outbox `earning.create`, the transition observer and the reconcile all land here. Idempotent. */
  async createEarning(bookingId: string): Promise<{ created: boolean }> {
    const r = await this.repo.createEarningForBooking(bookingId);
    return { created: r.created };
  }

  /** Delayed job `payout.release-hold` (also safe to run early: a not-yet-due earning stays held). */
  async releaseHold(earningId: string): Promise<{ released: number }> {
    const r = await this.repo.releaseDue(this.clock(), { earningId });
    return { released: r.released.length };
  }

  /** The booking was refunded (observer + reconcile). */
  applyRefund(bookingId: string) {
    return this.repo.applyRefund(bookingId);
  }

  /**
   * Safety net, hourly: earnings for completed bookings that have none, held earnings past `payable_at` (a lost delayed job
   * never blocks money), refunded bookings, approved payouts nobody sent, in-flight payouts the webhook never finished.
   */
  async reconcile(): Promise<{
    created: number;
    released: number;
    refunds: number;
    resent: number;
    polled: number;
  }> {
    const now = this.clock();
    let created = 0;
    for (const id of await this.repo.listCompletedBookingsWithoutEarning(200)) {
      if ((await this.repo.createEarningForBooking(id)).created) created++;
    }
    const released = (await this.repo.releaseDue(now, { limit: 500 })).released.length;
    let refunds = 0;
    for (const id of await this.repo.listRefundedBookingsNeedingAction(200)) {
      const r = await this.repo.applyRefund(id);
      refunds += r.cancelled + r.clawbacks;
    }
    let resent = 0;
    for (const p of await this.repo.listPayoutsToSend(100)) {
      if (now.getTime() - p.updatedAt.getTime() < SEND_STALE_MS) continue;
      await this.queue?.add(
        'payout.send',
        { payoutId: p.id },
        { jobId: `payout-send-r:${p.id}:${p.keySeq}:${Math.floor(now.getTime() / SEND_STALE_MS)}` },
      );
      resent++;
    }
    let polled = 0;
    for (const p of await this.repo.listPayoutsInFlight(
      new Date(now.getTime() - INFLIGHT_STALE_MS),
      50,
    )) {
      try {
        const seen = await this.provider.fetchPayout(p.providerPayoutId!);
        await this.applySeen(seen);
        polled++;
      } catch (err) {
        this.logger.warn(`payout ${p.id}: poll failed (${describe(err)})`);
      }
    }
    return { created, released, refunds, resent, polled };
  }

  // ===================================================================== ports
  async createDeduction(input: DeductionInput): Promise<{ applied: boolean }> {
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw configInvalid('deduction amount must be a positive integer (paise)');
    }
    const r = await this.repo.createDeduction(input);
    return { applied: r.applied };
  }

  async creditBonus(input: BonusInput): Promise<{ applied: boolean }> {
    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw configInvalid('bonus amount must be a positive integer (paise)');
    }
    return this.repo.createBonus(input);
  }

  // ===================================================================== batches
  /** The weekly job: acts only on an IST Monday at or after 10:00, once per ISO week (unique batch_key). */
  async weeklyBatch(): Promise<{ ran: boolean; batchId: string | null; created: boolean }> {
    const now = this.clock();
    if (!isWeeklyBatchWindow(now)) return { ran: false, batchId: null, created: false };
    const cfg = await this.repo.getActiveConfig();
    const r = await this.repo.createDraftBatch({
      batchKey: `week:${isoWeekKey(now)}`,
      createdBy: null,
      minPayoutPaise: cfg.data.minPayoutPaise,
    });
    return { ran: true, batchId: r.batch?.id ?? null, created: r.created };
  }

  /** Admin: a draft on demand. 409 NOTHING_TO_PAY when nobody qualifies. */
  async buildDraft(actor: AuthUser): Promise<BatchDetail> {
    const cfg = await this.repo.getActiveConfig();
    const r = await this.repo.createDraftBatch({
      batchKey: `manual:${crypto.randomUUID()}`,
      createdBy: actor.id,
      minPayoutPaise: cfg.data.minPayoutPaise,
    });
    if (!r.batch) throw nothingToPay();
    return r.batch;
  }

  async approve(actor: AuthUser, id: string, meta: AuditMeta): Promise<BatchDetail> {
    if (!UUID.test(id)) throw batchNotFound();
    const r = await this.repo.approveBatch(id, actor.id, meta);
    if (r.result === 'not_found') throw batchNotFound();
    if (r.result === 'not_draft') throw batchNotDraft(r.batch!.status);
    return r.batch!;
  }

  async cancel(actor: AuthUser, id: string, reason: string | null, meta: AuditMeta) {
    const r = await this.repo.cancelBatch(id, actor.id, reason, meta);
    if (r.result === 'not_found') throw batchNotFound();
    if (r.result === 'not_draft') throw batchNotDraft(r.batch!.status);
    return r.batch!;
  }

  async retry(actor: AuthUser, id: string, meta: AuditMeta): Promise<PayoutRecord> {
    const r = await this.repo.retryPayout(id, actor.id, meta);
    if (r.result === 'not_found') throw payoutNotFound();
    if (r.result === 'not_retryable') throw payoutNotRetryable(r.payout!.status);
    return r.payout!;
  }

  async waive(
    actor: AuthUser,
    id: string,
    reason: string,
    meta: AuditMeta,
  ): Promise<DeductionRecord> {
    const r = await this.repo.waiveDeduction(id, actor.id, reason, meta);
    if (r.result === 'not_found') throw deductionNotFound();
    if (r.result === 'not_open') throw deductionNotOpen(r.deduction!.status);
    return r.deduction!;
  }

  // ===================================================================== sending
  /**
   * Queue job `payout.send` (an outbox row written when the batch was approved). Idempotent twice over: the repository claims
   * the payout compare-and-set, and the provider call carries the payout's idempotency key. Throws on an ambiguous outcome so
   * the queue retries with the SAME key; a definitive refusal fails the payout (an admin retry uses a new key).
   */
  async sendPayout(payoutId: string): Promise<{ sent: boolean; reason?: string }> {
    const { claimed, reason } = await this.repo.claimForSend(payoutId);
    if (!claimed) {
      if (reason === 'no_verified_bank') {
        await this.repo.markPayoutFailed(payoutId, 'no_verified_bank');
      }
      return { sent: false, reason };
    }
    const { payout, bank, idempotencyKey } = claimed;
    let result: ProviderPayout;
    try {
      // The account number is decrypted only here, for this call. It is never logged.
      const accountNumber = this.crypto.decrypt(
        PII_FIELDS.panditBankAccount,
        bank.accountNumberEnc,
      );
      result = await this.provider.createPayout({
        idempotencyKey,
        amountPaise: payout.netPaise,
        account: { holder: bank.holder, accountNumber, ifsc: bank.ifsc },
        reference: payout.id,
        narration: 'Tredeva payout',
      });
    } catch (err) {
      if (err instanceof PayoutRejectedError) {
        await this.repo.markPayoutFailed(payoutId, `${err.code}: ${err.description}`.slice(0, 250));
        return { sent: false, reason: 'rejected' };
      }
      if (err instanceof PayoutAmbiguousError) {
        this.logger.warn(`payout ${payoutId}: provider outcome unknown (try ${payout.sendTries})`);
        throw err;
      }
      throw err;
    }
    await this.applySeen(result, payout.id);
    return { sent: true };
  }

  /** A provider payout state (REST response or webhook entity) into our rows. */
  async applySeen(seen: ProviderPayout, reference?: string) {
    return this.repo.applyProviderState({
      providerPayoutId: seen.payoutId,
      reference: reference ?? seen.reference,
      status: seen.status,
      utr: seen.utr,
      failureReason: seen.failureReason,
      provider: this.provider.name,
    });
  }

  /** Final-attempt hook for a send job whose outcome stayed unknown: the payout stays `sending` for an admin (same-key retry). */
  reportStuck(payoutId: string, err: unknown): void {
    Sentry.captureException(err, { tags: { area: 'payout.send', payoutId } });
    this.logger.error(`payout ${payoutId} stayed in sending: ${describe(err)}`);
  }

  // ===================================================================== reads
  private cursor(q: PageArgs, ledger = false) {
    const page = parsePageQuery<{ at: string; id: string }>(q, {
      defaultLimit: 20,
      maxLimit: 100,
      validate: ledger ? validLedgerCursor : validCursor,
    });
    const cp: CursorPage = { after: page.after, fetchLimit: page.fetchLimit };
    return { page, cp };
  }

  async panditEarnings(userId: string, q: PageArgs) {
    const panditId = await this.repo.findPanditIdByUserId(userId);
    if (!panditId) throw panditProfileMissing();
    const { page, cp } = this.cursor(q);
    const [totals, rows] = await Promise.all([
      this.repo.earningTotals(panditId),
      this.repo.listEarnings({ panditId, page: cp }),
    ]);
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return {
      ...totals,
      nextBatchAt: nextBatchAt(this.clock()).toISOString(),
      items: built.items.map(earningView),
      nextCursor: built.nextCursor,
    };
  }

  async panditPayouts(userId: string, q: PageArgs) {
    const panditId = await this.repo.findPanditIdByUserId(userId);
    if (!panditId) throw panditProfileMissing();
    const { page, cp } = this.cursor(q);
    const rows = await this.repo.listPayouts({ panditId, page: cp });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return {
      items: built.items.map((p) => ({
        id: p.id,
        grossPaise: p.grossPaise,
        deductedPaise: p.deductedPaise,
        netPaise: p.netPaise,
        status: p.status,
        utr: p.status === 'processed' ? p.utr : null,
        createdAt: p.createdAt.toISOString(),
      })),
      nextCursor: built.nextCursor,
    };
  }

  async config() {
    const [active, versions] = await Promise.all([
      this.repo.getActiveConfig(),
      this.repo.listConfigVersions(20),
    ]);
    return {
      active: configView(active),
      isPlaceholder: active.isPlaceholder,
      versions: versions.map(configView),
      defaults: PLACEHOLDER_PAYOUT_CONFIG,
    };
  }

  async saveConfig(actor: AuthUser, data: PayoutConfigData, note: string | null, meta: AuditMeta) {
    const bad = validateConfigData(data);
    if (bad) throw configInvalid(bad);
    return configView(await this.repo.saveConfig(data, actor.id, note, meta));
  }

  async batches(q: PageArgs & { status?: BatchStatus }): Promise<Page<BatchRecord>> {
    const { page, cp } = this.cursor(q);
    const rows = await this.repo.listBatches({ status: q.status, page: cp });
    return buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
  }

  async batch(id: string): Promise<BatchDetail> {
    const b = UUID.test(id) ? await this.repo.getBatch(id) : null;
    if (!b) throw batchNotFound();
    return b;
  }

  async payouts(q: PageArgs & { status?: PayoutStatus; panditId?: string; batchId?: string }) {
    const { page, cp } = this.cursor(q);
    const rows = await this.repo.listPayouts({
      status: q.status,
      panditId: q.panditId,
      batchId: q.batchId,
      page: cp,
    });
    return buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
  }

  async earnings(q: PageArgs & { status?: EarningStatus; kind?: EarningKind; panditId?: string }) {
    const { page, cp } = this.cursor(q);
    const rows = await this.repo.listEarnings({
      status: q.status,
      kind: q.kind,
      panditId: q.panditId,
      page: cp,
    });
    return buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
  }

  async deductions(q: PageArgs & { status?: DeductionStatus; panditId?: string }) {
    const { page, cp } = this.cursor(q);
    const rows = await this.repo.listDeductions({
      status: q.status,
      panditId: q.panditId,
      page: cp,
    });
    return buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
  }

  async ledger(q: PageArgs & { account?: string; refId?: string }): Promise<Page<LedgerRecord>> {
    const { page, cp } = this.cursor(q, true);
    const rows = await this.repo.listLedger({ account: q.account, refId: q.refId, page: cp });
    return buildPage(rows, page.limit, (r) => ({
      at: r.createdAt.toISOString(),
      id: String(r.id),
    }));
  }

  /** Reconciliation read: per account kind, and whether the whole ledger balances (it must, always). */
  async ledgerBalance() {
    const rows = await this.repo.ledgerBalances();
    const totalDebit = rows.reduce((s, r) => s + r.debitPaise, 0);
    const totalCredit = rows.reduce((s, r) => s + r.creditPaise, 0);
    return {
      accounts: rows.map((r) => ({
        account: accountKind(r.accountKind),
        debitPaise: r.debitPaise,
        creditPaise: r.creditPaise,
        balancePaise: r.debitPaise - r.creditPaise,
      })),
      totalDebitPaise: totalDebit,
      totalCreditPaise: totalCredit,
      balanced: totalDebit === totalCredit,
    };
  }
}

const describe = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const earningView = (e: EarningItem) => ({
  id: e.id,
  bookingCode: e.bookingCode,
  pujaName: e.pujaName,
  kind: e.kind,
  amountPaise: e.amountPaise,
  status: e.status,
  payableAt: e.payableAt.toISOString(),
  createdAt: e.createdAt.toISOString(),
});

const configView = (c: {
  version: number;
  isActive: boolean;
  isPlaceholder: boolean;
  data: PayoutConfigData;
  createdAt: Date;
  note: string | null;
}) => ({
  version: c.version,
  isActive: c.isActive,
  isPlaceholder: c.isPlaceholder,
  data: c.data,
  createdAt: c.createdAt.toISOString(),
  note: c.note,
});
