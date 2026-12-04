/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
import type { BookingRecord } from '../../bookings/repositories/records.js';
import {
  PAYOUT_JOB,
  PLACEHOLDER_PAYOUT_CONFIG,
  type BatchStatus,
  type DeductionStatus,
  type EarningKind,
  type EarningStatus,
  type PayoutConfigData,
  type PayoutStatus,
} from '../constants.js';
import {
  computeEarningPaise,
  nextPayoutStatus,
  payableAtFor,
  payoutIdempotencyKey,
  planBatch,
  type PlanLine,
} from '../earning-math.js';
import {
  cancelReleasedGroup,
  payoutGroup,
  payoutReversalGroup,
  releaseGroup,
  type LedgerLine,
} from '../ledger.js';
import type {
  BatchDetail,
  BatchRecord,
  BankForPayout,
  ClaimedPayout,
  CursorPage,
  DeductionRecord,
  EarningItem,
  EarningRecord,
  LedgerRecord,
  OutboxDraft,
  PayoutConfigRecord,
  PayoutRecord,
  PayoutsRepository,
  ProviderStateInput,
  ProviderStateResult,
  TxAudit,
} from '../repositories/payouts.repository.js';
import { accountKind } from '../ledger.js';

/** The bookings in-memory repository of the kit: booking rows to read, and the shared outbox. */
export interface BookingsSource {
  readonly bookings: Map<string, BookingRecord>;
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

export interface TestBank {
  id: string;
  holder: string;
  accountNumberEnc: string;
  ifsc: string;
  status: 'unverified' | 'verified' | 'failed';
}

const clone = <T>(v: T): T => structuredClone(v);
const newestFirst =
  <T extends { id: string }>(at: (r: T) => Date) =>
  (a: T, b: T) =>
    at(b).getTime() - at(a).getTime() || b.id.localeCompare(a.id);
const beforeCursor = (at: Date, id: string, after?: { at: string; id: string }) =>
  !after || at.toISOString() < after.at || (at.toISOString() === after.at && id < after.id);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/** In-memory payouts for unit and e2e tests. The Drizzle repository mirrors every rule. */
export class InMemoryPayoutsRepository implements PayoutsRepository {
  now: () => Date = () => new Date();
  configs: PayoutConfigRecord[] = [];
  readonly earnings = new Map<string, EarningRecord>();
  readonly deductions = new Map<string, DeductionRecord>();
  readonly applications: {
    id: string;
    deductionId: string;
    payoutId: string;
    amountPaise: number;
  }[] = [];
  readonly batches = new Map<string, BatchRecord>();
  readonly payouts = new Map<string, PayoutRecord>();
  readonly ledger: LedgerRecord[] = [];
  readonly audits: (TxAudit & { actorId: string })[] = [];
  readonly bankAccounts = new Map<string, TestBank>();
  readonly panditByUser = new Map<string, string>();
  readonly pujaNames = new Map<string, string>();
  /** Throw from the next audited write (proves nothing is half-applied). */
  auditFault: Error | null = null;
  private seq = 0;

  constructor(private readonly src: BookingsSource) {
    this.configs.push({
      version: 1,
      isActive: true,
      isPlaceholder: true,
      data: { ...PLACEHOLDER_PAYOUT_CONFIG },
      createdBy: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      note: 'placeholder',
    });
  }

  seedBank(panditId: string, over: Partial<TestBank> = {}): TestBank {
    const b: TestBank = {
      id: randomUUID(),
      holder: 'Test Pandit',
      accountNumberEnc: 'enc:000123456789',
      ifsc: 'HDFC0001234',
      status: 'verified',
      ...over,
    };
    this.bankAccounts.set(panditId, b);
    return b;
  }

  private writeLedger(lines: LedgerLine[]): void {
    const group = randomUUID();
    for (const l of lines) {
      this.ledger.push({ ...l, id: ++this.seq, entryGroup: group, createdAt: this.now() });
    }
  }

  private audit(actorId: string, a: TxAudit): void {
    if (this.auditFault) throw this.auditFault;
    this.audits.push({ ...clone(a), actorId });
  }

  // ------------------------------------------------------------------ config
  async getActiveConfig() {
    return clone(this.configs.find((c) => c.isActive)!);
  }
  async listConfigVersions(limit: number) {
    return clone([...this.configs].sort((a, b) => b.version - a.version).slice(0, limit));
  }
  async saveConfig(
    data: PayoutConfigData,
    actorId: string,
    note: string | null,
    audit: { requestId: string | null; ip: string | null },
  ) {
    const old = this.configs.find((c) => c.isActive)!;
    const row: PayoutConfigRecord = {
      version: Math.max(...this.configs.map((c) => c.version)) + 1,
      isActive: true,
      isPlaceholder: false,
      data: clone(data),
      createdBy: actorId,
      createdAt: this.now(),
      note,
    };
    this.audit(actorId, {
      action: 'payouts.config.update',
      targetType: 'payout_config',
      targetId: String(row.version),
      before: old.data,
      after: row.data,
      ...audit,
    });
    old.isActive = false;
    this.configs.push(row);
    return clone(row);
  }

  // ------------------------------------------------------------------ earnings
  async createEarningForBooking(bookingId: string) {
    const existing = [...this.earnings.values()].find((e) => e.bookingId === bookingId);
    if (existing) return { created: false, earning: clone(existing) };
    const b = this.src.bookings.get(bookingId);
    if (!b || !b.panditId || !b.completedAt) return { created: false, earning: null };
    if (b.status !== 'completed' && b.status !== 'reviewed')
      return { created: false, earning: null };
    const cfg = this.configs.find((c) => c.isActive)!;
    const amount = computeEarningPaise(b.quote.taxablePaise, cfg.data.panditShareBps);
    const now = this.now();
    const e: EarningRecord = {
      id: randomUUID(),
      panditId: b.panditId,
      bookingId,
      kind: 'earning',
      // Nothing to pay: closed at birth so it never blocks a batch or the reconcile.
      status: amount === 0 ? 'cancelled' : 'held',
      configVersion: cfg.version,
      taxablePaise: b.quote.taxablePaise,
      shareBps: cfg.data.panditShareBps,
      amountPaise: amount,
      payableAt: payableAtFor(b.completedAt, cfg.data.holdHours),
      refType: null,
      refId: null,
      payoutId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.earnings.set(e.id, e);
    if (amount > 0) {
      await this.src.enqueueOutbox([
        {
          topic: PAYOUT_JOB.releaseHold,
          payload: { earningId: e.id },
          dedupeKey: `earning:${e.id}`,
          availableAt: e.payableAt,
        },
      ]);
    }
    return { created: true, earning: clone(e) };
  }

  async listCompletedBookingsWithoutEarning(limit: number) {
    const have = new Set([...this.earnings.values()].map((e) => e.bookingId));
    return [...this.src.bookings.values()]
      .filter(
        (b) =>
          (b.status === 'completed' || b.status === 'reviewed') &&
          b.panditId &&
          b.completedAt &&
          !have.has(b.id),
      )
      .slice(0, limit)
      .map((b) => b.id);
  }

  async releaseDue(now: Date, opts: { earningId?: string; limit?: number } = {}) {
    const released: EarningRecord[] = [];
    for (const e of this.earnings.values()) {
      if (opts.earningId && e.id !== opts.earningId) continue;
      if (e.status !== 'held' || e.payableAt.getTime() > now.getTime()) continue;
      if (opts.limit !== undefined && released.length >= opts.limit) break;
      e.status = 'payable';
      e.updatedAt = this.now();
      this.writeLedger(releaseGroup(e));
      released.push(clone(e));
    }
    return { released };
  }

  async listRefundedBookingsNeedingAction(limit: number) {
    const ids = new Set<string>();
    for (const e of this.earnings.values()) {
      if (!e.bookingId) continue;
      const b = this.src.bookings.get(e.bookingId);
      if (b?.status !== 'refunded') continue;
      if (['held', 'payable', 'failed'].includes(e.status)) ids.add(e.bookingId);
      if (e.status === 'paid' && !this.hasClawback(e.bookingId)) ids.add(e.bookingId);
    }
    return [...ids].slice(0, limit);
  }

  private hasClawback(bookingId: string): boolean {
    return [...this.deductions.values()].some(
      (d) => d.reason === 'clawback' && d.refType === 'booking' && d.refId === bookingId,
    );
  }

  async applyRefund(bookingId: string) {
    const b = this.src.bookings.get(bookingId);
    let cancelled = 0;
    let clawbacks = 0;
    if (b?.status !== 'refunded') return { cancelled, clawbacks };
    for (const e of this.earnings.values()) {
      if (e.bookingId !== bookingId) continue;
      if (e.status === 'held' || e.status === 'payable' || e.status === 'failed') {
        if (e.status === 'payable') this.writeLedger(cancelReleasedGroup(e));
        e.status = 'cancelled';
        e.updatedAt = this.now();
        cancelled++;
      } else if (e.status === 'paid') {
        const r = await this.createDeduction({
          panditId: e.panditId,
          amountPaise: e.amountPaise,
          reason: 'clawback',
          refType: 'booking',
          refId: bookingId,
        });
        if (r.applied) clawbacks++;
      }
    }
    return { cancelled, clawbacks };
  }

  private item(e: EarningRecord): EarningItem {
    const b = e.bookingId ? this.src.bookings.get(e.bookingId) : undefined;
    return {
      ...clone(e),
      bookingCode: b?.code ?? null,
      pujaName: b ? (this.pujaNames.get(b.pujaTypeId) ?? null) : null,
    };
  }

  async listEarnings(f: {
    panditId?: string;
    status?: EarningStatus;
    kind?: EarningKind;
    page: CursorPage;
  }) {
    return [...this.earnings.values()]
      .filter(
        (e) =>
          (!f.panditId || e.panditId === f.panditId) &&
          (!f.status || e.status === f.status) &&
          (!f.kind || e.kind === f.kind) &&
          beforeCursor(e.createdAt, e.id, f.page.after),
      )
      .sort(newestFirst((e) => e.createdAt))
      .slice(0, f.page.fetchLimit)
      .map((e) => this.item(e));
  }

  async earningTotals(panditId: string) {
    const mine = [...this.earnings.values()].filter((e) => e.panditId === panditId);
    return {
      pendingPaise: sum(
        mine
          .filter((e) => ['held', 'payable', 'batched', 'failed'].includes(e.status))
          .map((e) => e.amountPaise),
      ),
      paidPaise: sum(mine.filter((e) => e.status === 'paid').map((e) => e.amountPaise)),
      deductionsOpenPaise: sum(
        [...this.deductions.values()]
          .filter((d) => d.panditId === panditId && d.status === 'open')
          .map((d) => d.amountPaise - d.recoveredPaise),
      ),
    };
  }

  async findPanditIdByUserId(userId: string) {
    return this.panditByUser.get(userId) ?? null;
  }

  // ------------------------------------------------------------------ deductions / bonuses
  async createDeduction(input: {
    panditId: string;
    amountPaise: number;
    reason: string;
    refType: string;
    refId: string;
  }) {
    const ex = [...this.deductions.values()].find(
      (d) => d.reason === input.reason && d.refType === input.refType && d.refId === input.refId,
    );
    if (ex) return { applied: false, deduction: clone(ex) };
    const now = this.now();
    const d: DeductionRecord = {
      id: randomUUID(),
      ...input,
      recoveredPaise: 0,
      status: 'open',
      waivedBy: null,
      waiveReason: null,
      createdAt: now,
      updatedAt: now,
    };
    this.deductions.set(d.id, d);
    return { applied: true, deduction: clone(d) };
  }

  async createBonus(input: {
    panditId: string;
    amountPaise: number;
    refType: string;
    refId: string;
  }) {
    const ex = [...this.earnings.values()].find(
      (e) => e.kind === 'bonus' && e.refType === input.refType && e.refId === input.refId,
    );
    if (ex) return { applied: false };
    const now = this.now();
    const e: EarningRecord = {
      id: randomUUID(),
      panditId: input.panditId,
      bookingId: null,
      kind: 'bonus',
      status: 'payable',
      configVersion: null,
      taxablePaise: null,
      shareBps: null,
      amountPaise: input.amountPaise,
      payableAt: now,
      refType: input.refType,
      refId: input.refId,
      payoutId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.earnings.set(e.id, e);
    this.writeLedger(releaseGroup(e));
    return { applied: true };
  }

  async listDeductions(f: { panditId?: string; status?: DeductionStatus; page: CursorPage }) {
    return clone(
      [...this.deductions.values()]
        .filter(
          (d) =>
            (!f.panditId || d.panditId === f.panditId) &&
            (!f.status || d.status === f.status) &&
            beforeCursor(d.createdAt, d.id, f.page.after),
        )
        .sort(newestFirst((d) => d.createdAt))
        .slice(0, f.page.fetchLimit),
    );
  }

  async waiveDeduction(
    id: string,
    actorId: string,
    reason: string,
    audit: { requestId: string | null; ip: string | null },
  ) {
    const d = this.deductions.get(id);
    if (!d) return { result: 'not_found' as const, deduction: null };
    if (d.status !== 'open') return { result: 'not_open' as const, deduction: clone(d) };
    const before = clone(d);
    this.audit(actorId, {
      action: 'payouts.deduction.waive',
      targetType: 'payout_deduction',
      targetId: id,
      before: { status: before.status, openPaise: before.amountPaise - before.recoveredPaise },
      after: { status: 'waived', reason },
      ...audit,
    });
    d.status = 'waived';
    d.waivedBy = actorId;
    d.waiveReason = reason;
    d.updatedAt = this.now();
    return { result: 'waived' as const, deduction: clone(d) };
  }

  // ------------------------------------------------------------------ batches
  private detail(b: BatchRecord): BatchDetail {
    return {
      ...clone(b),
      payouts: clone([...this.payouts.values()].filter((p) => p.batchId === b.id)),
    };
  }

  async createDraftBatch(input: {
    batchKey: string;
    createdBy: string | null;
    minPayoutPaise: number;
    plan?: (lines: PlanLine[]) => PlanLine[];
  }) {
    const ex = [...this.batches.values()].find((b) => b.batchKey === input.batchKey);
    if (ex) return { batch: this.detail(ex), created: false };
    const byPandit = new Map<string, EarningRecord[]>();
    for (const e of this.earnings.values()) {
      if (e.status !== 'payable') continue;
      byPandit.set(e.panditId, [...(byPandit.get(e.panditId) ?? []), e]);
    }
    const pandits = [...byPandit.entries()].map(([panditId, es]) => ({
      panditId,
      earnings: es.map((e) => ({ id: e.id, amountPaise: e.amountPaise })),
      deductions: [...this.deductions.values()]
        .filter((d) => d.panditId === panditId && d.status === 'open')
        .map((d) => ({
          id: d.id,
          remainingPaise: d.amountPaise - d.recoveredPaise,
          createdAt: d.createdAt,
        })),
      hasVerifiedBank: this.bankAccounts.get(panditId)?.status === 'verified',
    }));
    let lines = planBatch(pandits, input.minPayoutPaise);
    if (input.plan) lines = input.plan(lines);
    if (lines.length === 0) return { batch: null, created: false };
    const now = this.now();
    const batch: BatchRecord = {
      id: randomUUID(),
      batchKey: input.batchKey,
      status: 'draft',
      payoutCount: lines.length,
      totalNetPaise: sum(lines.map((l) => l.netPaise)),
      createdBy: input.createdBy,
      approvedBy: null,
      approvedAt: null,
      cancelledAt: null,
      cancelReason: null,
      createdAt: now,
    };
    this.batches.set(batch.id, batch);
    for (const l of lines) {
      const payout: PayoutRecord = {
        id: randomUUID(),
        batchId: batch.id,
        panditId: l.panditId,
        bankAccountId: l.netPaise > 0 ? (this.bankAccounts.get(l.panditId)?.id ?? null) : null,
        grossPaise: l.grossPaise,
        deductedPaise: l.deductedPaise,
        netPaise: l.netPaise,
        status: 'scheduled',
        provider: 'none',
        providerPayoutId: null,
        utr: null,
        failureReason: null,
        keySeq: 0,
        sendTries: 0,
        ledgered: false,
        sentAt: null,
        createdAt: now,
        updatedAt: now,
      };
      this.payouts.set(payout.id, payout);
      for (const id of l.earningIds) {
        const e = this.earnings.get(id)!;
        e.status = 'batched';
        e.payoutId = payout.id;
        e.updatedAt = now;
      }
      for (const a of l.applications) {
        const d = this.deductions.get(a.deductionId)!;
        d.recoveredPaise += a.amountPaise;
        if (d.recoveredPaise >= d.amountPaise) d.status = 'recovered';
        d.updatedAt = now;
        this.applications.push({ id: randomUUID(), payoutId: payout.id, ...a });
      }
    }
    return { batch: this.detail(batch), created: true };
  }

  async getBatch(id: string) {
    const b = this.batches.get(id);
    return b ? this.detail(b) : null;
  }

  async listBatches(f: { status?: BatchStatus; page: CursorPage }) {
    return clone(
      [...this.batches.values()]
        .filter(
          (b) =>
            (!f.status || b.status === f.status) && beforeCursor(b.createdAt, b.id, f.page.after),
        )
        .sort(newestFirst((b) => b.createdAt))
        .slice(0, f.page.fetchLimit),
    );
  }

  /** Settles a payout: earnings paid + ledger group (once). */
  private settle(p: PayoutRecord): void {
    for (const e of this.earnings.values()) {
      if (e.payoutId === p.id && (e.status === 'batched' || e.status === 'failed')) {
        e.status = 'paid';
        e.updatedAt = this.now();
      }
    }
    if (!p.ledgered) {
      this.writeLedger(payoutGroup(p));
      p.ledgered = true;
    }
  }

  private refreshBatch(batchId: string): void {
    const b = this.batches.get(batchId);
    if (b?.status !== 'approved') return;
    const ps = [...this.payouts.values()].filter((p) => p.batchId === batchId);
    if (ps.every((p) => ['processed', 'reversed', 'cancelled'].includes(p.status))) {
      b.status = 'completed';
    }
  }

  async approveBatch(
    id: string,
    actorId: string,
    audit: { requestId: string | null; ip: string | null },
  ) {
    const b = this.batches.get(id);
    if (!b) return { result: 'not_found' as const, batch: null };
    if (b.status !== 'draft') return { result: 'not_draft' as const, batch: this.detail(b) };
    this.audit(actorId, {
      action: 'payouts.batch.approve',
      targetType: 'payout_batch',
      targetId: id,
      before: { status: 'draft' },
      after: { status: 'approved', payoutCount: b.payoutCount, totalNetPaise: b.totalNetPaise },
      ...audit,
    });
    const now = this.now();
    b.status = 'approved';
    b.approvedBy = actorId;
    b.approvedAt = now;
    const drafts: OutboxDraft[] = [];
    for (const p of [...this.payouts.values()].filter((x) => x.batchId === id)) {
      if (p.netPaise === 0) {
        p.status = 'processed';
        p.updatedAt = now;
        this.settle(p);
      } else {
        drafts.push({
          topic: PAYOUT_JOB.send,
          payload: { payoutId: p.id },
          dedupeKey: `payout-send:${p.id}:${p.keySeq}:0`,
        });
      }
    }
    await this.src.enqueueOutbox(drafts);
    this.refreshBatch(id);
    return { result: 'approved' as const, batch: this.detail(b) };
  }

  async cancelBatch(
    id: string,
    actorId: string,
    reason: string | null,
    audit: { requestId: string | null; ip: string | null },
  ) {
    const b = this.batches.get(id);
    if (!b) return { result: 'not_found' as const, batch: null };
    if (b.status !== 'draft') return { result: 'not_draft' as const, batch: this.detail(b) };
    this.audit(actorId, {
      action: 'payouts.batch.cancel',
      targetType: 'payout_batch',
      targetId: id,
      before: { status: 'draft' },
      after: { status: 'cancelled', reason },
      ...audit,
    });
    for (const p of [...this.payouts.values()].filter((x) => x.batchId === id)) {
      this.release(p);
      p.status = 'cancelled';
      p.updatedAt = this.now();
    }
    b.status = 'cancelled';
    b.cancelledAt = this.now();
    b.cancelReason = reason;
    return { result: 'cancelled' as const, batch: this.detail(b) };
  }

  /** Earnings back to payable, deduction applications reversed (cancel of a draft; reversed payout). */
  private release(p: PayoutRecord): void {
    for (const e of this.earnings.values()) {
      if (e.payoutId === p.id) {
        e.status = 'payable';
        e.payoutId = null;
        e.updatedAt = this.now();
      }
    }
    for (let i = this.applications.length - 1; i >= 0; i--) {
      const a = this.applications[i]!;
      if (a.payoutId !== p.id) continue;
      const d = this.deductions.get(a.deductionId)!;
      d.recoveredPaise -= a.amountPaise;
      if (d.status === 'recovered') d.status = 'open';
      d.updatedAt = this.now();
      this.applications.splice(i, 1);
    }
  }

  // ------------------------------------------------------------------ payouts
  async getPayout(id: string) {
    const p = this.payouts.get(id);
    return p ? clone(p) : null;
  }

  async listPayouts(f: {
    status?: PayoutStatus;
    panditId?: string;
    batchId?: string;
    page: CursorPage;
  }) {
    return clone(
      [...this.payouts.values()]
        .filter(
          (p) =>
            (!f.status || p.status === f.status) &&
            (!f.panditId || p.panditId === f.panditId) &&
            (!f.batchId || p.batchId === f.batchId) &&
            beforeCursor(p.createdAt, p.id, f.page.after),
        )
        .sort(newestFirst((p) => p.createdAt))
        .slice(0, f.page.fetchLimit),
    );
  }

  async claimForSend(id: string): Promise<{ claimed: ClaimedPayout | null; reason?: string }> {
    const p = this.payouts.get(id);
    if (!p) return { claimed: null, reason: 'not_found' };
    const batch = this.batches.get(p.batchId);
    if (batch?.status !== 'approved') return { claimed: null, reason: 'batch_not_approved' };
    if (p.netPaise === 0) return { claimed: null, reason: 'nothing_to_send' };
    const sendable = p.status === 'scheduled' || (p.status === 'sending' && p.sendTries < 2);
    if (!sendable) return { claimed: null, reason: `status_${p.status}` };
    const bankRow = this.bankAccounts.get(p.panditId);
    if (bankRow?.status !== 'verified') return { claimed: null, reason: 'no_verified_bank' };
    p.status = 'sending';
    p.sendTries += 1;
    p.sentAt = p.sentAt ?? this.now();
    p.updatedAt = this.now();
    const bank: BankForPayout = {
      bankAccountId: bankRow.id,
      holder: bankRow.holder,
      accountNumberEnc: bankRow.accountNumberEnc,
      ifsc: bankRow.ifsc,
    };
    return {
      claimed: { payout: clone(p), bank, idempotencyKey: payoutIdempotencyKey(p.id, p.keySeq) },
    };
  }

  async applyProviderState(input: ProviderStateInput): Promise<ProviderStateResult> {
    const p =
      (input.providerPayoutId
        ? [...this.payouts.values()].find((x) => x.providerPayoutId === input.providerPayoutId)
        : undefined) ?? (input.reference ? this.payouts.get(input.reference) : undefined);
    if (!p) return { payout: null, changed: false };
    // A provider id is bound once; a different one for the same payout is a different (stale) object: ignore.
    if (
      p.providerPayoutId &&
      input.providerPayoutId &&
      p.providerPayoutId !== input.providerPayoutId
    )
      return { payout: clone(p), changed: false };
    if (!p.providerPayoutId && input.providerPayoutId) p.providerPayoutId = input.providerPayoutId;
    if (p.provider === 'none') p.provider = input.provider;
    const next = nextPayoutStatus(p.status, input.status);
    if (!next) {
      if (p.status === 'processed' && input.status === 'processed' && !p.utr && input.utr)
        p.utr = input.utr;
      return { payout: clone(p), changed: false };
    }
    this.transition(p, next, input.utr, input.failureReason);
    return { payout: clone(p), changed: true };
  }

  private transition(
    p: PayoutRecord,
    next: PayoutStatus,
    utr: string | null,
    reason: string | null,
  ) {
    const was = p.status;
    p.status = next;
    p.updatedAt = this.now();
    if (utr) p.utr = utr;
    if (reason) p.failureReason = reason;
    if (next === 'processed') this.settle(p);
    if (next === 'failed') {
      for (const e of this.earnings.values()) {
        if (e.payoutId === p.id && e.status === 'batched') {
          e.status = 'failed';
          e.updatedAt = this.now();
        }
      }
    }
    if (next === 'reversed') {
      if (was === 'processed' && p.ledgered) {
        this.writeLedger(payoutReversalGroup(p));
        p.ledgered = false;
      }
      this.release(p);
    }
    this.refreshBatch(p.batchId);
  }

  async markPayoutFailed(id: string, reason: string) {
    const p = this.payouts.get(id);
    if (!p) return null;
    const next = nextPayoutStatus(p.status, 'failed');
    if (next) this.transition(p, 'failed', null, reason);
    return clone(p);
  }

  async retryPayout(
    id: string,
    actorId: string,
    audit: { requestId: string | null; ip: string | null },
  ) {
    const p = this.payouts.get(id);
    if (!p) return { result: 'not_found' as const, payout: null };
    const batch = this.batches.get(p.batchId);
    const retryable =
      (p.status === 'failed' || p.status === 'sending') && batch?.status === 'approved';
    if (!retryable) return { result: 'not_retryable' as const, payout: clone(p) };
    this.audit(actorId, {
      action: 'payouts.payout.retry',
      targetType: 'payout',
      targetId: id,
      before: { status: p.status, keySeq: p.keySeq },
      after: { sameKey: p.status === 'sending' },
      ...audit,
    });
    if (p.status === 'failed') {
      // A definitive failure at the provider: a NEW idempotency key (the old one would replay the failure).
      p.keySeq += 1;
      p.providerPayoutId = null;
      p.failureReason = null;
      p.status = 'scheduled';
      for (const e of this.earnings.values()) {
        if (e.payoutId === p.id && e.status === 'failed') e.status = 'batched';
      }
    } else {
      p.status = 'sending';
    }
    p.sendTries = 0;
    p.updatedAt = this.now();
    await this.src.enqueueOutbox([
      {
        topic: PAYOUT_JOB.send,
        payload: { payoutId: p.id },
        dedupeKey: `payout-send:${p.id}:${p.keySeq}:${this.seq++}`,
      },
    ]);
    return { result: 'retried' as const, payout: clone(p) };
  }

  async listPayoutsToSend(limit: number) {
    return clone(
      [...this.payouts.values()]
        .filter(
          (p) =>
            p.status === 'scheduled' &&
            this.batches.get(p.batchId)?.status === 'approved' &&
            p.netPaise > 0,
        )
        .slice(0, limit),
    );
  }

  async listPayoutsInFlight(olderThan: Date, limit: number) {
    return clone(
      [...this.payouts.values()]
        .filter(
          (p) =>
            ['queued', 'processing'].includes(p.status) &&
            p.providerPayoutId &&
            p.updatedAt.getTime() <= olderThan.getTime(),
        )
        .slice(0, limit),
    );
  }

  // ------------------------------------------------------------------ ledger
  async listLedger(f: { account?: string; refId?: string; page: CursorPage }) {
    return clone(
      [...this.ledger]
        .filter(
          (l) =>
            (!f.account || l.account === f.account) &&
            (!f.refId || l.refId === f.refId) &&
            (!f.page.after || l.id < Number(f.page.after.id)),
        )
        .sort((a, b) => b.id - a.id)
        .slice(0, f.page.fetchLimit),
    );
  }

  async ledgerBalances() {
    const m = new Map<string, { debitPaise: number; creditPaise: number }>();
    for (const l of this.ledger) {
      const k = accountKind(l.account);
      const cur = m.get(k) ?? { debitPaise: 0, creditPaise: 0 };
      cur.debitPaise += l.debitPaise;
      cur.creditPaise += l.creditPaise;
      m.set(k, cur);
    }
    return [...m.entries()].map(([accountKind, v]) => ({ accountKind, ...v }));
  }

  async enqueueOutbox(drafts: OutboxDraft[]) {
    await this.src.enqueueOutbox(drafts);
  }
}
