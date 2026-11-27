import { HttpException } from '@nestjs/common';
import type { DbService } from '../../db/db.module.js';
import { DrizzleBookingsRepository } from './drizzle/drizzle-bookings.repository.js';
import { FakePaymentProvider } from './payments/fake-payment.provider.js';
import { compare, type ReconInput } from './reconciliation/reconcile.js';
import type { BookingRecord, PaymentRecord, RefundRecord } from './repositories/records.js';
import { ADMIN_USER, META, SLOT_ISO, SLUG, createBookingsKit } from './testing/kit.js';

/** Regression tests for the independent review of the Phase 5 backend (docs/PHASE5_CONTRACT.md, "Review fixes"). */

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);
const minutes = (m: number) => m * 60_000;

/** A gateway whose refund call waits for the test, to hold a claim open. */
class GatedProvider extends FakePaymentProvider {
  calls = 0;
  release!: () => void;
  private readonly gate = new Promise<void>((r) => (this.release = r));

  override async refund(input: { paymentId: string; amountPaise: number }) {
    this.calls++;
    await this.gate;
    return {
      refundId: 'rfnd_gated',
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      status: 'processed' as const,
    };
  }
}

/** Order A (then closed, as a re-price does) and order B for the same booking; returns both orders. */
async function twoOrders(k: ReturnType<typeof createBookingsKit>) {
  const { u, detail } = await k.booked();
  const a = await k.payments.createOrder(u, detail.id);
  const payA = (await k.repo.findPaymentByOrderId(a.orderId))!;
  k.repo.payments.get(payA.id)!.status = 'failed';
  const b = await k.payments.createOrder(u, detail.id);
  return { u, detail, a, b, payA };
}

describe('H1 / L8: a captured payment that is not the one that confirms the booking is refunded', () => {
  it('a stale order paid after another order confirmed the booking is refunded as a duplicate', async () => {
    const k = createBookingsKit();
    const { u, detail, a, b, payA } = await twoOrders(k);
    k.repo.bookings.get(detail.id)!.totalPaise = 120_000; // the re-price; order A was for 100_000
    k.repo.payments.get((await k.repo.findPaymentByOrderId(b.orderId))!.id)!.amountPaise = 120_000;
    expect((await k.payments.fakeCapture(u, { orderId: b.orderId })).outcome).toBe('confirmed');
    const late = await k.payments.fakeCapture(u, { orderId: a.orderId });
    expect(late.outcome).toBe('refund_queued');
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      { paymentId: payA.id, amountPaise: 100_000, status: 'requested' },
    ]);
    await k.payments.fakeCapture(u, { orderId: a.orderId });
    expect(await k.repo.listRefunds(detail.id)).toHaveLength(1);
  });

  it('L8: an extra payment on a booking that was confirmed and then cancelled is refunded too', async () => {
    const k = createBookingsKit();
    const { u, detail, a, b, payA } = await twoOrders(k);
    await k.payments.fakeCapture(u, { orderId: b.orderId });
    await k.bookings.cancel(u, detail.id, { reason: 'changed plans' }, {});
    const res = await k.payments.fakeCapture(u, { orderId: a.orderId });
    expect(res.outcome).toBe('refund_queued');
    const refunds = await k.repo.listRefunds(detail.id);
    expect(refunds.find((r) => r.paymentId === payA.id)).toMatchObject({
      amountPaise: 100_000,
      idempotencyKey: `duplicate:${payA.id}`,
    });
    // The confirming payment's own capture replayed is NOT refunded again (it has its cancel refund).
    const before = refunds.length;
    await k.payments.fakeCapture(u, { orderId: b.orderId });
    expect(await k.repo.listRefunds(detail.id)).toHaveLength(before);
  });

  it('webhook and reconciliation treat the mismatch outcome as resolved (no error, no endless re-fix)', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    const payment = (await k.repo.findPaymentByOrderId(order.orderId))!;
    k.repo.payments.get(payment.id)!.amountPaise = 99_999;
    await k.payments.fakeCapture(u, { orderId: order.orderId });
    const input = (p: PaymentRecord, b: BookingRecord, refunds: RefundRecord[]): ReconInput => ({
      providerName: 'fake',
      window: { from: new Date(0), to: new Date(2e12) },
      now: new Date(),
      providerPayments: [],
      payments: [p],
      bookings: [b],
      refunds: refunds.map((record) => ({ record, provider: null })),
      staleWebhooks: [],
    });
    const p = (await k.repo.findPayment(payment.id))!;
    const b = (await k.repo.findById(detail.id))!;
    const refunds = await k.repo.listRefunds(detail.id);
    const kinds = (r: RefundRecord[]) =>
      compare(input(p, b, r)).findings.map((f) => f.mismatch.kind);
    expect(kinds(refunds)).not.toContain('booking_not_confirmed_but_paid');
    expect(kinds([])).toContain('booking_not_confirmed_but_paid');
  });
});

describe('H2: nothing queries the shared pool while the slot-day lock is held', () => {
  it('createBooking runs its slot guard on the guard-bound reads only (service level)', async () => {
    const k = createBookingsKit();
    await k.booked();
    expect(k.repo.slotLocksHeld).toBe(0);
    expect(k.repo.poolReadsUnderSlotLock).toBe(0);
  });

  it('the Drizzle repository hands the guard reads bound to its own transaction', async () => {
    const pool: string[] = [];
    const tx: string[] = [];
    const rows = (log: string[], name: string) => {
      const link: object = new Proxy(
        {},
        {
          get: (_t, prop) =>
            prop === 'then'
              ? (resolve: (v: unknown[]) => void) => resolve([])
              : (..._a: unknown[]) => {
                  void name;
                  return link;
                },
        },
      );
      log.push(name);
      return link;
    };
    const txClient = {
      execute: (..._a: unknown[]) => {
        tx.push('execute');
        return Promise.resolve([]);
      },
      select: () => rows(tx, 'select'),
    };
    const poolClient = {
      transaction: (cb: (t: typeof txClient) => Promise<unknown>) => cb(txClient),
      execute: () => {
        pool.push('execute');
        return Promise.resolve([]);
      },
      select: () => rows(pool, 'select'),
    };
    const repo = new DrizzleBookingsRepository({ client: poolClient } as unknown as DbService);
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const booking = (await k.repo.findById(detail.id))!;
    const result = await repo.createBooking(
      {
        booking,
        actor: { userId: u.id, role: 'customer' },
        requestId: null,
        idempotencyKey: null,
        lockKey: '2026-12-03',
      },
      async (reads) => {
        await reads.findSlotCandidates({
          specializationSlug: SLUG,
          point: null,
          fromDate: '2026-12-03',
          toDate: '2026-12-03',
        });
        await reads.listHoldingBookings({ from: new Date(0), to: new Date(1) });
        return false;
      },
    );
    expect(result).toEqual({ ok: false, reason: 'slot_unavailable' });
    expect(pool).toEqual([]);
    expect(tx).toEqual(expect.arrayContaining(['execute', 'select']));
  });
});

describe('M3: the minimum lead time is not re-applied when the payment is captured', () => {
  it('a customer who pays minutes before the earliest allowed slot keeps the slot', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    // Now it is 60 minutes before the slot: inside the 120 minute lead time that was met at booking.
    k.time.now = new Date(new Date(SLOT_ISO).getTime() - minutes(60));
    const res = await k.payments.fakeCapture(u, { orderId: order.orderId });
    expect(res.outcome).toBe('confirmed');
    expect(await k.repo.listRefunds(detail.id)).toHaveLength(0);
  });

  it('a slot that already started is still lost', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    k.time.now = new Date(new Date(SLOT_ISO).getTime() + minutes(5));
    await rejectsWith(k.payments.fakeCapture(u, { orderId: order.orderId }), 'SLOT_UNAVAILABLE');
    expect(await k.repo.listRefunds(detail.id)).toHaveLength(1);
  });
});

describe('M4: cancelling reads the money inside the booking lock', () => {
  it('a capture that commits between the request start and the lock is refunded, not kept', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.payments.createOrder(u, detail.id);
    const real = k.repo.withBookingLock.bind(k.repo);
    let raced = false;
    vi.spyOn(k.repo, 'withBookingLock').mockImplementation(async (id, fn) => {
      if (!raced) {
        raced = true;
        await k.payments.fakeCapture(u, { bookingId: detail.id });
      }
      return real(id, fn);
    });
    const res = await k.bookings.cancel(u, detail.id, { reason: 'changed my mind' }, {});
    expect(res.refundPreview.capturedPaise).toBeGreaterThan(0);
    expect(res.refundPreview.amountPaise).toBe(res.refundPreview.capturedPaise);
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      { amountPaise: res.refundPreview.capturedPaise, status: 'requested' },
    ]);
  });

  it('reconciliation flags a confirmed-then-cancelled booking whose policy refund never got created', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    k.repo.refundRows.clear(); // the money-kept outcome the review described
    for (const p of k.repo.payments.values())
      p.createdAt = p.capturedAt = new Date(k.clock().getTime() - 60_000);
    const { run } = await k.reconciliation.run();
    expect(run.mismatches.map((m) => m.kind)).toContain('cancelled_paid_no_refund');
  });

  it('a cancellation whose policy refunds 0 % is not drift', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    k.repo.refundRows.clear();
    for (const p of k.repo.payments.values())
      p.createdAt = p.capturedAt = new Date(k.clock().getTime() - 60_000);
    for (const e of k.repo.events) {
      if (e.event === 'cancel') e.meta = { refundPreview: { amountPaise: 0 } };
    }
    const { run } = await k.reconciliation.run();
    expect(run.mismatches.map((m) => m.kind)).not.toContain('cancelled_paid_no_refund');
  });
});

describe('M5: lost queue jobs are swept', () => {
  const lose = (k: ReturnType<typeof createBookingsKit>, topic: string): void => {
    for (const o of k.repo.outbox) if (o.topic === topic) o.processedAt = new Date();
  };

  it('a requested refund whose job was lost is re-enqueued, executed once, and completes', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    lose(k, 'refund.process');
    const [refund] = await k.repo.listRefunds(detail.id);
    expect(refund?.status).toBe('requested');
    // Young: left alone.
    k.time.now = new Date(k.time.now.getTime() + minutes(10));
    expect((await k.refundProcessor.pollStuck()).requeued).toBe(0);
    k.time.now = new Date(k.time.now.getTime() + minutes(15));
    expect((await k.refundProcessor.pollStuck()).requeued).toBe(1);
    // The same window does not queue it twice.
    expect((await k.refundProcessor.pollStuck()).requeued).toBe(1);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(2);
    await k.drainer.tick();
    await k.settle();
    expect((await k.repo.findRefund(refund!.id))?.status).toBe('processed');
  });

  it('an approved refund is swept too, and reconciliation flags one that stays stuck', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await k.repo.listRefunds(detail.id);
    k.repo.refundRows.get(refund!.id)!.status = 'approved';
    k.time.now = new Date(k.time.now.getTime() + minutes(21));
    expect(await k.refundProcessor.requeueStaleOpen()).toBe(1);
    k.time.now = new Date(k.time.now.getTime() + minutes(45));
    const { run } = await k.reconciliation.run();
    expect(run.mismatches).toContainEqual(
      expect.objectContaining({
        kind: 'refund_state_mismatch',
        refundId: refund!.id,
        detail: expect.objectContaining({ providerStatus: 'not_started' }),
      }),
    );
  });

  it('a confirmed booking whose invoice job was lost gets it re-enqueued', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    lose(k, 'invoice.generate');
    expect(await k.invoices.sweepMissing()).toBe(0); // too young
    k.time.now = new Date(k.time.now.getTime() + minutes(31));
    expect(await k.invoices.sweepMissing()).toBe(1);
    await k.drainer.tick();
    await k.settle();
    expect(await k.repo.findInvoice(detail.id)).not.toBeNull();
    k.time.now = new Date(k.time.now.getTime() + minutes(31));
    expect(await k.invoices.sweepMissing()).toBe(0); // has its invoice now
  });
});

describe('M6: a total below the gateway minimum is not bookable', () => {
  it.each([0, 50])(
    'base price %i paise is refused with PUJA_NOT_BOOKABLE at quote time',
    async (base) => {
      const k = createBookingsKit();
      const cheap = k.catalog.seedPuja(
        { slug: `cheap-${base}`, nameEn: 'Cheap' },
        { modes: [{ mode: 'online', durationMinutes: 60, basePricePaise: base }] },
      );
      const u = k.user();
      await rejectsWith(
        k.bookings.quote(u, {
          pujaTypeId: cheap.id,
          mode: 'online',
          scheduledFor: new Date(SLOT_ISO),
          tier: 'standard',
        } as never),
        'PUJA_NOT_BOOKABLE',
      );
    },
  );
});

describe('L7: a refund is claimed by one caller at a time', () => {
  it('a poll arriving while the job is calling the gateway does not call it again', async () => {
    const provider = new GatedProvider();
    const k = createBookingsKit({ provider });
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await k.repo.listRefunds(detail.id);
    const first = k.refundProcessor.process(refund!.id);
    await new Promise((r) => setImmediate(r));
    const second = k.refundProcessor.process(refund!.id);
    await new Promise((r) => setImmediate(r));
    provider.release();
    await Promise.all([first, second]);
    expect(provider.calls).toBe(1);
  });

  it('an abandoned claim (older than the stuck window) is taken over', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await k.repo.listRefunds(detail.id);
    expect(await k.repo.claimRefund(refund!.id, new Date(0))).not.toBeNull();
    expect(await k.repo.claimRefund(refund!.id, new Date(0))).toBeNull();
    k.time.now = new Date(k.time.now.getTime() + minutes(16));
    expect(
      await k.repo.claimRefund(refund!.id, new Date(k.time.now.getTime() - minutes(15))),
    ).not.toBeNull();
  });

  it('a manual refund with the same Idempotency-Key from the same admin is one refund', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    const body = { amountPaise: 5_000, reason: 'quality' };
    const a = await k.adminRefunds.manual(ADMIN_USER, detail.id, body, META, 'abc');
    const b = await k.adminRefunds.manual(ADMIN_USER, detail.id, body, META, 'abc');
    expect(b.id).toBe(a.id);
  });
});

describe('L10: no invoice for a booking that was cancelled and fully refunded', () => {
  it('skips generation once every paisa is refunded, but still invoices a partial refund', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {}); // 100 % before assignment
    expect(await k.invoices.generate(detail.id)).toBe('skipped');
    expect(await k.repo.findInvoice(detail.id)).toBeNull();

    const k2 = createBookingsKit();
    const second = await k2.booked();
    await k2.pay(second.u, second.detail.id);
    await k2.adminRefunds.manual(
      ADMIN_USER,
      second.detail.id,
      { amountPaise: 1_000, reason: 'q' },
      META,
    );
    expect(await k2.invoices.generate(second.detail.id)).toBe('created');
  });
});

describe('L11: staff-typed reasons are not shown to the customer', () => {
  it('an admin cancel reason is hidden from the customer timeline but kept for staff', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.admin.cancel(
      ADMIN_USER,
      detail.id,
      { reason: 'suspected fraud, see ticket 4411' },
      META,
    );
    const mine = await k.bookings.get(u, detail.id);
    const cancel = mine.events.find((e) => e.event === 'cancel')!;
    expect(cancel.reason).toBeNull();
    expect(JSON.stringify(mine)).not.toContain('fraud');
    const staff = await k.admin.get(detail.id);
    expect(staff.adminEvents.find((e) => e.event === 'cancel')?.reason).toContain('fraud');
  });

  it('the customer still sees their own cancel reason', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.bookings.cancel(u, detail.id, { reason: 'travelling that week' }, {});
    const mine = await k.bookings.get(u, detail.id);
    expect(mine.events.find((e) => e.event === 'cancel')?.reason).toBe('travelling that week');
  });
});

// Keeps the import used when a case above is edited out.
void HttpException;
