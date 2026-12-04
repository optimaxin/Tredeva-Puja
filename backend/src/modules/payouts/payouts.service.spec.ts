import { randomUUID } from 'node:crypto';
import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';
import type { AuthUser } from '../auth/auth.types.js';
import { PayoutEventRegistry } from '../bookings/payments/payout-events.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { createTestCrypto } from '../users/testing/test-crypto.js';
import { PayoutAmbiguousError } from './errors.js';
import { PayoutWebhookHandler, statusForEvent } from './payout-webhook.handler.js';
import { PayoutsService } from './payouts.service.js';
import { FakePayoutProvider } from './provider/fake-payout.provider.js';
import { InMemoryPayoutsRepository, type BookingsSource } from './testing/in-memory.js';
import type { OutboxDraft } from './repositories/payouts.repository.js';

const MONDAY_1030_IST = new Date('2026-12-07T05:00:00Z');
const META = { requestId: 'req-1', ip: '127.0.0.1' };
const ADMIN = {
  id: randomUUID(),
  roles: ['admin'],
  permissions: ['payouts.manage'],
} as unknown as AuthUser;

function harness() {
  const time = { now: new Date('2026-12-01T10:00:00Z') };
  const outbox: OutboxDraft[] = [];
  const src: BookingsSource = {
    bookings: new Map<string, BookingRecord>(),
    enqueueOutbox: (d) => {
      outbox.push(...d);
      return Promise.resolve();
    },
  };
  const repo = new InMemoryPayoutsRepository(src);
  repo.now = () => new Date(time.now);
  const provider = new FakePayoutProvider();
  const crypto = createTestCrypto();
  const svc = new PayoutsService(repo, provider, crypto, undefined, () => new Date(time.now));
  const registry = new PayoutEventRegistry();
  const handler = new PayoutWebhookHandler(registry, svc);
  handler.onModuleInit();

  const pandit = randomUUID();
  repo.seedBank(pandit, {
    accountNumberEnc: crypto.encrypt(PII_FIELDS.panditBankAccount, '50100123456789'),
  });

  /** A completed booking for `panditId` with `taxablePaise`. */
  const complete = (taxablePaise: number, panditId = pandit, completedAt = new Date(time.now)) => {
    const id = randomUUID();
    src.bookings.set(id, {
      id,
      code: `TB-${id.slice(0, 6).toUpperCase()}`,
      pujaTypeId: 'puja',
      panditId,
      status: 'completed',
      completedAt,
      quote: { taxablePaise },
    } as unknown as BookingRecord);
    return id;
  };
  const advance = (ms: number) => (time.now = new Date(time.now.getTime() + ms));
  const HOUR = 3_600_000;

  /** Completes `n` bookings of `taxable` and releases them (past the 48 h hold). */
  async function payable(taxablePaise: number, n = 1, panditId = pandit) {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const b = complete(taxablePaise, panditId);
      await svc.createEarning(b);
      ids.push(b);
    }
    return ids;
  }
  const release = async () => {
    advance(49 * HOUR);
    return (await repo.releaseDue(time.now)).released;
  };
  const toMonday = () => (time.now = new Date(MONDAY_1030_IST));
  const ledgerSum = () => repo.ledger.reduce((s, l) => s + l.debitPaise - l.creditPaise, 0);

  return {
    time,
    repo,
    provider,
    svc,
    registry,
    handler,
    pandit,
    complete,
    advance,
    payable,
    release,
    toMonday,
    ledgerSum,
    outbox,
    src,
    crypto,
    HOUR,
  };
}

describe('earnings and the hold', () => {
  it('snapshots config + taxable + share and is idempotent per booking', async () => {
    const h = harness();
    const b = h.complete(100_001);
    const first = await h.svc.createEarning(b);
    const again = await h.svc.createEarning(b);
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(h.repo.earnings.size).toBe(1);
    const e = [...h.repo.earnings.values()][0]!;
    expect(e).toMatchObject({
      kind: 'earning',
      status: 'held',
      configVersion: 1,
      taxablePaise: 100_001,
      shareBps: 7500,
      amountPaise: 75_001, // 75000.75 -> half-up
    });
    expect(e.payableAt.toISOString()).toBe('2026-12-03T10:00:00.000Z'); // + 48 h

    // A later config edit never rewrites history.
    await h.svc.saveConfig(
      ADMIN,
      { panditShareBps: 5000, holdHours: 24, minPayoutPaise: 10_000, bonus: null },
      'edit',
      META,
    );
    expect(h.repo.earnings.get(e.id)).toMatchObject({
      configVersion: 1,
      shareBps: 7500,
      amountPaise: 75_001,
    });
    const b2 = h.complete(100_000);
    await h.svc.createEarning(b2);
    const e2 = [...h.repo.earnings.values()].find((x) => x.bookingId === b2)!;
    expect(e2).toMatchObject({ configVersion: 2, shareBps: 5000, amountPaise: 50_000 });
    expect((await h.svc.config()).isPlaceholder).toBe(false);
    expect(h.repo.audits.some((a) => a.action === 'payouts.config.update')).toBe(true);
  });

  it('only completed bookings with a pandit earn; a zero amount is closed at birth', async () => {
    const h = harness();
    const open = h.complete(50_000);
    h.src.bookings.get(open)!.status = 'in_progress';
    expect((await h.svc.createEarning(open)).created).toBe(false);
    const noPandit = h.complete(50_000);
    h.src.bookings.get(noPandit)!.panditId = null;
    expect((await h.svc.createEarning(noPandit)).created).toBe(false);
    const zero = h.complete(0);
    await h.svc.createEarning(zero);
    expect([...h.repo.earnings.values()][0]!.status).toBe('cancelled');
    expect(h.outbox.filter((o) => o.topic === 'payout.release-hold')).toHaveLength(0);
  });

  it('writes the delayed release row at payable_at and releases held -> payable once, with one balanced ledger group', async () => {
    const h = harness();
    const [b] = await h.payable(100_000);
    const row = h.outbox.find((o) => o.topic === 'payout.release-hold')!;
    const e = [...h.repo.earnings.values()].find((x) => x.bookingId === b)!;
    expect(row.dedupeKey).toBe(`earning:${e.id}`);
    expect(row.availableAt?.toISOString()).toBe(e.payableAt.toISOString());

    // early run: stays held
    await h.svc.releaseHold(e.id);
    expect(e.status).toBe('held');
    h.advance(48 * h.HOUR);
    expect((await h.svc.releaseHold(e.id)).released).toBe(1);
    expect((await h.svc.releaseHold(e.id)).released).toBe(0); // redelivered job
    expect(e.status).toBe('payable');
    expect(h.repo.ledger).toHaveLength(2);
    expect(h.ledgerSum()).toBe(0);
  });

  it('the reconcile creates a missing earning and releases past-due held ones (a lost job never blocks money)', async () => {
    const h = harness();
    const b = h.complete(80_000); // observer + outbox both lost
    const r1 = await h.svc.reconcile();
    expect(r1.created).toBe(1);
    h.advance(49 * h.HOUR);
    const r2 = await h.svc.reconcile();
    expect(r2.released).toBe(1);
    expect([...h.repo.earnings.values()].find((e) => e.bookingId === b)!.status).toBe('payable');
    const r3 = await h.svc.reconcile();
    expect(r3).toMatchObject({ created: 0, released: 0 });
  });
});

describe('weekly batch, approval gate, sending, provider idempotency', () => {
  it('acts only Monday >= 10:00 IST and once per ISO week', async () => {
    const h = harness();
    await h.payable(100_000);
    await h.release();
    h.time.now = new Date('2026-12-08T05:00:00Z'); // Tuesday
    expect((await h.svc.weeklyBatch()).ran).toBe(false);
    h.toMonday();
    const a = await h.svc.weeklyBatch();
    expect(a).toMatchObject({ ran: true, created: true });
    const b = await h.svc.weeklyBatch();
    expect(b).toMatchObject({ ran: true, created: false, batchId: a.batchId });
    expect(h.repo.batches.size).toBe(1);
    expect([...h.repo.batches.values()][0]).toMatchObject({
      status: 'draft',
      batchKey: 'week:2026-W50',
    });
  });

  it('a draft is not paid: nothing is sent or enqueued until an admin approves', async () => {
    const h = harness();
    await h.payable(100_000);
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    expect(draft.payouts).toHaveLength(1);
    expect(draft.payouts[0]).toMatchObject({
      grossPaise: 75_000,
      deductedPaise: 0,
      netPaise: 75_000,
      status: 'scheduled',
    });
    expect(h.outbox.filter((o) => o.topic === 'payout.send')).toHaveLength(0);
    // even a rogue send job does nothing
    expect(await h.svc.sendPayout(draft.payouts[0]!.id)).toEqual({
      sent: false,
      reason: 'batch_not_approved',
    });
    expect(h.provider.calls).toBe(0);
    expect([...h.repo.earnings.values()].every((e) => e.status === 'batched')).toBe(true);
  });

  it('approve -> one send row per payout (audited); sending twice creates ONE provider payout with the payout id as key', async () => {
    const h = harness();
    await h.payable(100_000);
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    const approved = await h.svc.approve(ADMIN, draft.id, META);
    expect(approved.status).toBe('approved');
    expect(h.repo.audits.map((a) => a.action)).toContain('payouts.batch.approve');
    const sends = h.outbox.filter((o) => o.topic === 'payout.send');
    expect(sends).toHaveLength(1);
    const payoutId = approved.payouts[0]!.id;
    expect(sends[0]!.payload).toEqual({ payoutId });

    await expect(h.svc.approve(ADMIN, draft.id, META)).rejects.toMatchObject({ status: 409 });

    expect((await h.svc.sendPayout(payoutId)).sent).toBe(true);
    // a duplicate job delivery
    expect((await h.svc.sendPayout(payoutId)).sent).toBe(false); // status queued: not sendable again
    expect(h.provider.creations).toBe(1);
    expect([...h.provider.byKey.keys()]).toEqual([payoutId]);
    expect(h.repo.payouts.get(payoutId)).toMatchObject({ status: 'queued', provider: 'fake' });
    // bank number decrypted only at the provider call
    expect(h.provider.lastAccount).toEqual({
      holder: 'Test Pandit',
      accountNumber: '50100123456789',
      ifsc: 'HDFC0001234',
    });
    expect(JSON.stringify([...h.repo.payouts.values()])).not.toContain('50100123456789');
  });

  it('the same key replays at the provider after an ambiguous failure: no double payment', async () => {
    const h = harness();
    await h.payable(100_000);
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    const [p] = (await h.svc.approve(ADMIN, draft.id, META)).payouts;
    h.provider.failNext = new PayoutAmbiguousError();
    await expect(h.svc.sendPayout(p!.id)).rejects.toBeInstanceOf(PayoutAmbiguousError);
    expect(h.repo.payouts.get(p!.id)).toMatchObject({ status: 'sending', sendTries: 1 });
    expect((await h.svc.sendPayout(p!.id)).sent).toBe(true); // the queue's one retry
    expect(h.provider.creations).toBe(1);
    expect(h.repo.payouts.get(p!.id)!.sendTries).toBe(2);
    // a third try is refused (an admin decides)
    h.repo.payouts.get(p!.id)!.status = 'sending';
    expect((await h.svc.sendPayout(p!.id)).sent).toBe(false);
  });

  it('processed webhook: earnings paid, one balanced ledger group, redelivery and stale events change nothing', async () => {
    const h = harness();
    await h.payable(100_000, 2);
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    const [p] = (await h.svc.approve(ADMIN, draft.id, META)).payouts;
    await h.svc.sendPayout(p!.id);
    const prov = h.repo.payouts.get(p!.id)!.providerPayoutId!;

    const deliver = (event: string, status: string, extra: Record<string, unknown> = {}) =>
      h.registry.dispatch({
        kind: 'payout',
        event,
        eventId: `evt-${Math.random()}`,
        createdAt: null,
        payout: { id: prov, reference_id: p!.id, status, ...extra },
      });

    await deliver('payout.processing', 'processing');
    await deliver('payout.processed', 'processed', { utr: 'UTR123' });
    expect(h.repo.payouts.get(p!.id)).toMatchObject({
      status: 'processed',
      utr: 'UTR123',
      ledgered: true,
    });
    expect([...h.repo.earnings.values()].every((e) => e.status === 'paid')).toBe(true);
    expect(h.repo.batches.get(draft.id)!.status).toBe('completed');
    const ledgerCount = h.repo.ledger.length;
    // redelivery + out-of-order older event
    expect(await deliver('payout.processed', 'processed', { utr: 'UTR123' })).toBe('no_change');
    await deliver('payout.processing', 'processing');
    await deliver('payout.failed', 'failed');
    expect(h.repo.ledger).toHaveLength(ledgerCount);
    expect(h.repo.payouts.get(p!.id)!.status).toBe('processed');
    expect(h.ledgerSum()).toBe(0);
    const bal = await h.svc.ledgerBalance();
    expect(bal.balanced).toBe(true);
    // 150000 released (two earnings of 75000): payable cleared, paid = 150000
    expect(bal.accounts.find((a) => a.account === 'pandit_paid')).toMatchObject({
      creditPaise: 150_000,
    });
  });

  it('unknown payout events are acknowledged, not retried', async () => {
    const h = harness();
    const note = await h.registry.dispatch({
      kind: 'payout',
      event: 'payout.processed',
      eventId: 'e',
      createdAt: null,
      payout: { id: 'pout_unknown', reference_id: randomUUID(), status: 'processed' },
    });
    expect(note).toBe('unknown_payout');
    expect(statusForEvent('payout.updated', 'processing')).toBe('processing');
    expect(statusForEvent('payout.rejected', null)).toBe('failed');
    expect(statusForEvent('payout.weird', null)).toBeNull();
  });
});

describe('failure, retry, reversal', () => {
  async function sent(h: ReturnType<typeof harness>) {
    await h.payable(100_000);
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    const [p] = (await h.svc.approve(ADMIN, draft.id, META)).payouts;
    return { draft, id: p!.id };
  }

  it('a definitive rejection fails the payout; admin retry uses a NEW key and pays once', async () => {
    const h = harness();
    const { id } = await sent(h);
    h.provider.failNext = new (await import('./errors.js')).PayoutRejectedError(
      'BAD_REQUEST_ERROR',
      'bad ifsc',
    );
    expect(await h.svc.sendPayout(id)).toEqual({ sent: false, reason: 'rejected' });
    expect(h.repo.payouts.get(id)).toMatchObject({
      status: 'failed',
      failureReason: 'BAD_REQUEST_ERROR: bad ifsc',
    });
    expect([...h.repo.earnings.values()].every((e) => e.status === 'failed')).toBe(true);
    // the failed money is still owed to the pandit
    expect((await h.repo.earningTotals(h.pandit)).pendingPaise).toBe(75_000);

    await expect(h.svc.retry(ADMIN, randomUUID(), META)).rejects.toMatchObject({ status: 404 });
    const r = await h.svc.retry(ADMIN, id, META);
    expect(r).toMatchObject({ status: 'scheduled', keySeq: 1 });
    expect([...h.repo.earnings.values()].every((e) => e.status === 'batched')).toBe(true);
    await h.svc.sendPayout(id);
    expect([...h.provider.byKey.keys()]).toEqual([`${id}-r1`]);
    expect(h.provider.creations).toBe(1);
    // a processed payout cannot be retried
    h.provider.settle(h.repo.payouts.get(id)!.providerPayoutId!, 'processed');
    await h.svc.reconcile();
    await expect(h.svc.retry(ADMIN, id, META)).rejects.toMatchObject({ status: 409 });
  });

  it('a payout whose pandit lost the verified bank fails with no_verified_bank (no provider call)', async () => {
    const h = harness();
    const { id } = await sent(h);
    h.repo.bankAccounts.get(h.pandit)!.status = 'failed';
    expect(await h.svc.sendPayout(id)).toEqual({ sent: false, reason: 'no_verified_bank' });
    expect(h.provider.calls).toBe(0);
    expect(h.repo.payouts.get(id)!.status).toBe('failed');
  });

  it('reversed after processed: reversal ledger group, earnings payable again, ledger still balances', async () => {
    const h = harness();
    const { id } = await sent(h);
    await h.svc.sendPayout(id);
    const prov = h.repo.payouts.get(id)!.providerPayoutId!;
    await h.svc.applySeen({
      payoutId: prov,
      status: 'processed',
      amountPaise: 75_000,
      utr: 'U1',
      failureReason: null,
      reference: id,
    });
    expect([...h.repo.earnings.values()][0]!.status).toBe('paid');
    await h.svc.applySeen({
      payoutId: prov,
      status: 'reversed',
      amountPaise: 75_000,
      utr: null,
      failureReason: 'beneficiary bank',
      reference: id,
    });
    expect(h.repo.payouts.get(id)).toMatchObject({ status: 'reversed', ledgered: false });
    expect([...h.repo.earnings.values()][0]).toMatchObject({ status: 'payable', payoutId: null });
    expect(h.ledgerSum()).toBe(0);
    const bal = await h.svc.ledgerBalance();
    expect(bal.accounts.find((a) => a.account === 'pandit_paid')!.balancePaise).toBe(0);
    expect(bal.accounts.find((a) => a.account === 'pandit_payable')!.balancePaise).toBe(-75_000);
    // and the next batch can pay it again
    expect((await h.svc.buildDraft(ADMIN)).payouts[0]!.netPaise).toBe(75_000);
  });
});

describe('deductions, netting, carry-forward, waive, cancel', () => {
  it('nets oldest first, carries the rest forward, and settles a fully swallowed payable without a provider call', async () => {
    const h = harness();
    await h.svc.createDeduction({
      panditId: h.pandit,
      amountPaise: 20_000,
      reason: 'penalty',
      refType: 'penalty',
      refId: 'pen-1',
    });
    h.advance(1000);
    await h.svc.createDeduction({
      panditId: h.pandit,
      amountPaise: 500_000,
      reason: 'penalty',
      refType: 'penalty',
      refId: 'pen-2',
    });
    await h.payable(40_000); // earning 30000
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    // gross 30000: 20000 (old) + 10000 of the new one -> net 0: settlement only
    expect(draft.payouts[0]).toMatchObject({
      grossPaise: 30_000,
      deductedPaise: 30_000,
      netPaise: 0,
    });
    const approved = await h.svc.approve(ADMIN, draft.id, META);
    expect(approved.status).toBe('completed'); // nothing to send
    expect(approved.payouts[0]!.status).toBe('processed');
    expect(h.provider.calls).toBe(0);
    expect(h.outbox.filter((o) => o.topic === 'payout.send')).toHaveLength(0);
    const ds = [...h.repo.deductions.values()];
    expect(ds.find((d) => d.refId === 'pen-1')).toMatchObject({
      status: 'recovered',
      recoveredPaise: 20_000,
    });
    expect(ds.find((d) => d.refId === 'pen-2')).toMatchObject({
      status: 'open',
      recoveredPaise: 10_000,
    });
    expect((await h.repo.earningTotals(h.pandit)).deductionsOpenPaise).toBe(490_000);
    expect(h.ledgerSum()).toBe(0);
    // next week: earning 150000 -> 490000 still open, absorbs it all again
    await h.payable(200_000);
    await h.release();
    const d2 = await h.svc.buildDraft(ADMIN);
    expect(d2.payouts[0]).toMatchObject({
      grossPaise: 150_000,
      deductedPaise: 150_000,
      netPaise: 0,
    });
  });

  it('partial netting pays the remainder and cancelling a draft releases everything', async () => {
    const h = harness();
    await h.svc.createDeduction({
      panditId: h.pandit,
      amountPaise: 20_000,
      reason: 'adjustment',
      refType: 'admin',
      refId: 'a1',
    });
    await h.payable(200_000); // 150000
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    expect(draft.payouts[0]).toMatchObject({
      grossPaise: 150_000,
      deductedPaise: 20_000,
      netPaise: 130_000,
    });
    expect([...h.repo.deductions.values()][0]!.status).toBe('recovered');
    const cancelled = await h.svc.cancel(ADMIN, draft.id, 'wrong week', META);
    expect(cancelled.status).toBe('cancelled');
    expect([...h.repo.deductions.values()][0]).toMatchObject({ status: 'open', recoveredPaise: 0 });
    expect([...h.repo.earnings.values()][0]).toMatchObject({ status: 'payable', payoutId: null });
    await expect(h.svc.cancel(ADMIN, draft.id, null, META)).rejects.toMatchObject({ status: 409 });
    await expect(h.svc.approve(ADMIN, draft.id, META)).rejects.toMatchObject({ status: 409 });
    // and a fresh draft sees everything again
    expect((await h.svc.buildDraft(ADMIN)).payouts[0]!.netPaise).toBe(130_000);
  });

  it('createDeduction is idempotent on (reason, refType, refId); waive is audited and only for open ones', async () => {
    const h = harness();
    const input = {
      panditId: h.pandit,
      amountPaise: 5_000,
      reason: 'clawback' as const,
      refType: 'booking' as const,
      refId: 'bk-1',
    };
    expect(await h.svc.createDeduction(input)).toEqual({ applied: true });
    expect(await h.svc.createDeduction(input)).toEqual({ applied: false });
    // same ref with a different reason is a different deduction
    expect(await h.svc.createDeduction({ ...input, reason: 'adjustment' })).toEqual({
      applied: true,
    });
    await expect(
      h.svc.createDeduction({ ...input, amountPaise: 0, refId: 'x' }),
    ).rejects.toMatchObject({ status: 400 });
    const d = [...h.repo.deductions.values()][0]!;
    await h.svc.waive(ADMIN, d.id, 'goodwill', META);
    expect(d).toMatchObject({ status: 'waived', waiveReason: 'goodwill', waivedBy: ADMIN.id });
    expect(h.repo.audits.map((a) => a.action)).toContain('payouts.deduction.waive');
    await expect(h.svc.waive(ADMIN, d.id, 'again', META)).rejects.toMatchObject({ status: 409 });
    await expect(h.svc.waive(ADMIN, randomUUID(), 'x', META)).rejects.toMatchObject({
      status: 404,
    });
    // a waived deduction is not netted
    await h.payable(200_000);
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    expect(draft.payouts[0]!.deductedPaise).toBe(5_000); // only the 'adjustment' one
  });

  it('BONUS_PORT credits a payable bonus (no hold), idempotent, with a balanced ledger group', async () => {
    const h = harness();
    expect(
      await h.svc.creditBonus({
        panditId: h.pandit,
        amountPaise: 50_000,
        refType: 'milestone',
        refId: 'tier-25',
      }),
    ).toEqual({ applied: true });
    expect(
      await h.svc.creditBonus({
        panditId: h.pandit,
        amountPaise: 50_000,
        refType: 'milestone',
        refId: 'tier-25',
      }),
    ).toEqual({ applied: false });
    const e = [...h.repo.earnings.values()];
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({
      kind: 'bonus',
      status: 'payable',
      bookingId: null,
      amountPaise: 50_000,
    });
    expect(h.ledgerSum()).toBe(0);
    expect((await h.svc.buildDraft(ADMIN)).payouts[0]!.netPaise).toBe(50_000);
  });

  it('nothing to pay -> 409 NOTHING_TO_PAY; below-minimum balances carry forward', async () => {
    const h = harness();
    await expect(h.svc.buildDraft(ADMIN)).rejects.toMatchObject({ status: 409 });
    await h.payable(10_000); // 7500 < 10000 minimum
    await h.release();
    await expect(h.svc.buildDraft(ADMIN)).rejects.toMatchObject({ status: 409 });
    expect([...h.repo.earnings.values()][0]!.status).toBe('payable');
    await h.payable(10_000);
    await h.release();
    expect((await h.svc.buildDraft(ADMIN)).payouts[0]!.netPaise).toBe(15_000);
  });

  it('two pandits, one without a verified bank: only the verified one is batched', async () => {
    const h = harness();
    const other = randomUUID();
    await h.payable(100_000, 1, other); // no bank
    await h.payable(100_000);
    await h.release();
    const draft = await h.svc.buildDraft(ADMIN);
    expect(draft.payouts.map((p) => p.panditId)).toEqual([h.pandit]);
    expect([...h.repo.earnings.values()].find((e) => e.panditId === other)!.status).toBe('payable');
  });
});

describe('refunds', () => {
  it('a refund before payout cancels the earning (with a ledger reversal once released); after paid it creates ONE clawback', async () => {
    const h = harness();
    const held = (await h.payable(100_000))[0]!;
    const rel = (await h.payable(100_000))[0]!;
    const paid = (await h.payable(100_000))[0]!;
    // paid one: release all, batch, pay
    await h.release();
    const e = (id: string) => [...h.repo.earnings.values()].find((x) => x.bookingId === id)!;
    // a fourth, still held
    const heldLater = (await h.payable(100_000))[0]!;
    const draft = await h.svc.buildDraft(ADMIN);
    // only `held`-state and `paid`-state matter here: pay the batch
    const [p] = (await h.svc.approve(ADMIN, draft.id, META)).payouts;
    await h.svc.sendPayout(p!.id);
    await h.svc.applySeen({
      payoutId: h.repo.payouts.get(p!.id)!.providerPayoutId!,
      status: 'processed',
      amountPaise: 225_000,
      utr: 'U',
      failureReason: null,
      reference: p!.id,
    });
    expect([held, rel, paid].every((b) => e(b).status === 'paid')).toBe(true);

    for (const b of [paid, heldLater]) h.src.bookings.get(b)!.status = 'refunded';
    h.advance(49 * h.HOUR);
    const r = await h.svc.reconcile(); // reconcile finds refunded bookings
    expect(r.refunds).toBe(2);
    expect(e(heldLater).status).toBe('cancelled');
    expect(e(paid).status).toBe('paid');
    const claw = [...h.repo.deductions.values()];
    expect(claw).toHaveLength(1);
    expect(claw[0]).toMatchObject({
      reason: 'clawback',
      refType: 'booking',
      refId: paid,
      amountPaise: 75_000,
      status: 'open',
    });
    expect((await h.svc.reconcile()).refunds).toBe(0); // idempotent
    expect(h.repo.deductions.size).toBe(1);

    // a released-but-unbatched earning cancels with a reversal group
    const [late] = await h.payable(100_000);
    await h.release();
    const before = h.repo.ledger.length;
    h.src.bookings.get(late!)!.status = 'refunded';
    await h.svc.applyRefund(late!);
    expect(e(late!).status).toBe('cancelled');
    expect(h.repo.ledger.length).toBe(before + 2);
    expect(h.ledgerSum()).toBe(0);
  });
});

describe('pandit view', () => {
  it('pending vs paid, open deductions, next batch time and items without customer PII', async () => {
    const h = harness();
    const user = randomUUID();
    h.repo.panditByUser.set(user, h.pandit);
    h.repo.pujaNames.set('puja', 'Satyanarayan Katha');
    await h.payable(100_000, 2);
    await h.svc.createDeduction({
      panditId: h.pandit,
      amountPaise: 1_000,
      reason: 'adjustment',
      refType: 'admin',
      refId: 'z',
    });
    const v = await h.svc.panditEarnings(user, { limit: 1 });
    expect(v).toMatchObject({ pendingPaise: 150_000, paidPaise: 0, deductionsOpenPaise: 1_000 });
    expect(v.items).toHaveLength(1);
    expect(v.nextCursor).not.toBeNull();
    expect(Object.keys(v.items[0]!).sort()).toEqual([
      'amountPaise',
      'bookingCode',
      'createdAt',
      'id',
      'kind',
      'payableAt',
      'pujaName',
      'status',
    ]);
    expect(v.nextBatchAt).toBe('2026-12-07T04:30:00.000Z');
    const page2 = await h.svc.panditEarnings(user, { limit: 1, cursor: v.nextCursor! });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]!.id).not.toBe(v.items[0]!.id);
    await expect(h.svc.panditEarnings(randomUUID(), {})).rejects.toMatchObject({ status: 404 });
    await expect(h.svc.panditEarnings(user, { cursor: '%%%' })).rejects.toMatchObject({
      status: 400,
    });
  });
});
