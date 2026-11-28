import { HttpException } from '@nestjs/common';
import type { DbService } from '../db/db.module.js';
import { validateEnv } from '../config/env.js';
import { quoteTimerAt } from '../modules/bookings/constants.js';
import { InMemoryBookingsRepository } from '../modules/bookings/testing/in-memory.js';
import { createBookingsKit, type BookingsKit } from '../modules/bookings/testing/kit.js';
import type { JobQueue } from '../queue/job-queue.js';
import { type OutboxDrainer } from './outbox-drainer.js';
import {
  HANDLED_OUTBOX_TOPICS,
  NOT_IMPLEMENTED_OUTBOX_TOPICS,
  outboxBackoffMs,
} from './outbox-topics.js';
import { WorkerRunner, counted } from './worker-runner.js';

const captureMessage = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', () => ({ captureException: vi.fn(), captureMessage }));

const MINUTE = 60_000;
const advance = (k: BookingsKit, ms: number) => (k.time.now = new Date(k.time.now.getTime() + ms));
const pending = (k: BookingsKit, topic: string) =>
  k.repo.outbox.filter((o) => o.topic === topic && !o.processedAt);

describe('outbox drainer: booking.expire-quote', () => {
  it('ignores a timer that is not due yet, then fails an unpaid booking once the quote expired', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.payments.createOrder(u, detail.id);
    expect(await k.drainer.tick()).toEqual({ processed: 0, failed: 0 });
    // The quote expires at +15 min; the timer waits a 10 minute grace period more (a customer may be mid-payment).
    advance(k, 24 * MINUTE);
    expect(await k.drainer.tick()).toEqual({ processed: 0, failed: 0 });
    expect(k.repo.bookings.get(detail.id)!.status).toBe('payment_pending');

    advance(k, 2 * MINUTE);
    expect(await k.drainer.tick()).toEqual({ processed: 1, failed: 0 });
    await k.settle();
    const b = k.repo.bookings.get(detail.id)!;
    expect(b.status).toBe('failed');
    expect(k.repo.events.filter((e) => e.bookingId === detail.id).at(-1)).toMatchObject({
      event: 'quote_expired',
      actorRole: 'system',
      reason: 'QUOTE_EXPIRED',
    });
    // The transition queued the order closer, which the next tick turns into a job.
    expect(await k.drainer.tick()).toEqual({ processed: 1, failed: 0 });
    await k.settle();
    expect((await k.repo.listPayments(detail.id))[0]).toMatchObject({
      status: 'failed',
      failureCode: 'ORDER_EXPIRED',
    });
    expect(await k.drainer.tick()).toEqual({ processed: 0, failed: 0 }); // nothing left that this build owns
  });

  it('does nothing to a booking that was paid or cancelled before the timer fired', async () => {
    const k = createBookingsKit();
    const paid = await k.booked();
    await k.pay(paid.u, paid.detail.id);
    const cancelled = await k.booked({ scheduledFor: new Date('2026-12-04T04:30:00.000Z') });
    await k.bookings.cancel(cancelled.u, cancelled.detail.id, { reason: 'x' }, {});
    advance(k, 40 * MINUTE);
    await k.drainer.tick();
    await k.settle();
    expect(k.repo.bookings.get(paid.detail.id)!.status).toBe('confirmed');
    expect(k.repo.bookings.get(cancelled.detail.id)!.status).toBe('cancelled');
  });

  it('a re-priced booking gets a NEW timer (new expiry + grace) instead of being failed by the old one', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    advance(k, 16 * MINUTE);
    await expect(k.payments.createOrder(u, detail.id)).rejects.toMatchObject({
      response: { code: 'QUOTE_EXPIRED' },
    });
    const repriced = k.repo.bookings.get(detail.id)!;
    expect(repriced.quoteExpiresAt!.getTime()).toBeGreaterThan(k.time.now.getTime());
    // The creation-time timer fires at +25 min, finds a later expiry and does nothing but keep the new timer.
    advance(k, 10 * MINUTE);
    await k.drainer.tick();
    await k.settle();
    expect(k.repo.bookings.get(detail.id)!.status).toBe('payment_pending');
    const next = pending(k, 'booking.expire-quote');
    expect(next).toHaveLength(1);
    expect(next[0]!.availableAt).toEqual(quoteTimerAt(repriced.quoteExpiresAt!));
    // ...and that one does fire once the new quote and its grace period are over.
    advance(k, 16 * MINUTE);
    await k.drainer.tick();
    await k.settle();
    expect(k.repo.bookings.get(detail.id)!.status).toBe('failed');
  });

  it('a payment captured AFTER the booking expired is not lost: it is queued for refund', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    advance(k, 26 * MINUTE);
    await k.drainer.tick();
    await k.settle();
    await k.drainer.tick();
    await k.settle();
    expect(k.repo.bookings.get(detail.id)!.status).toBe('failed');
    const fake = k.payments.fakeProvider!;
    const { payment } = fake.simulateCapture(order.orderId);
    const open = (await k.repo.listPayments(detail.id))[0]!;
    const res = await k.payments.applyProviderCapture(open, payment, 'webhook');
    expect(res.outcome).toBe('refund_queued');
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(1);
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      { status: 'requested', amountPaise: 100_000, idempotencyKey: `late_capture:${open.id}` },
    ]);
  });
});

describe('outbox drainer: scope, failures and metrics', () => {
  it('never touches topics it does not own, and says which are not implemented yet', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {}).catch(() => undefined);
    // 6a took over `booking.pandit_assigned`: use a topic nobody owns (a later phase's).
    await k.repo.enqueueOutbox([{ topic: 'payout.process', payload: {} }]);
    const owned = new Set(HANDLED_OUTBOX_TOPICS);
    const before = k.repo.outbox.filter((o) => !owned.has(o.topic)).map((o) => ({ ...o }));
    expect(before.map((o) => o.topic)).toEqual(['payout.process']);
    advance(k, 60 * MINUTE);
    await k.drainer.tick();
    expect(k.repo.outbox.filter((o) => !owned.has(o.topic))).toEqual(before);
    // Nothing is parked as "not implemented" any more; an unowned topic simply stays untouched.
    expect(Object.keys(NOT_IMPLEMENTED_OUTBOX_TOPICS)).toEqual([]);
    for (const t of HANDLED_OUTBOX_TOPICS)
      expect(NOT_IMPLEMENTED_OUTBOX_TOPICS).not.toHaveProperty(t);
  });

  it('records attempts and last_error when dispatch fails and retries only after the backoff', async () => {
    const k = createBookingsKit();
    await k.booked();
    advance(k, 26 * MINUTE);
    const add = vi.spyOn(k.queue, 'add').mockRejectedValueOnce(new Error('redis is down'));
    expect(await k.drainer.tick()).toEqual({ processed: 0, failed: 1 });
    const row = k.repo.outbox.find((o) => o.topic === 'booking.expire-quote')!;
    expect(row).toMatchObject({ attempts: 1, lastError: 'redis is down', processedAt: null });
    expect(row.availableAt.getTime()).toBe(k.time.now.getTime() + outboxBackoffMs(1));
    expect(await k.drainer.tick()).toEqual({ processed: 0, failed: 0 }); // backing off
    advance(k, outboxBackoffMs(1));
    expect(await k.drainer.tick()).toEqual({ processed: 1, failed: 0 });
    expect(add).toHaveBeenCalledTimes(2);
    expect(row.processedAt).not.toBeNull();
  });

  it('backoff doubles from 30 s and is capped at one hour', () => {
    expect([1, 2, 3].map(outboxBackoffMs)).toEqual([30_000, 60_000, 120_000]);
    expect(outboxBackoffMs(50)).toBe(3_600_000);
  });

  it('reports the outbox lag and due rows as gauges (here: a backlog bigger than one batch)', async () => {
    const k = createBookingsKit();
    const past = new Date(k.time.now.getTime() - 5 * MINUTE);
    await k.repo.enqueueOutbox(
      Array.from({ length: 120 }, (_, i) => ({
        topic: 'payment.expire-order',
        payload: { bookingId: 'none' },
        dedupeKey: `d${i}`,
        availableAt: past,
      })),
    );
    expect(await k.drainer.tick()).toEqual({ processed: 50, failed: 0 });
    expect((await k.metrics.outboxLagSeconds.get()).values[0]!.value).toBeGreaterThanOrEqual(300);
    expect((await k.metrics.outboxDue.get()).values[0]!.value).toBe(70);
    await k.drainer.tick();
    await k.drainer.tick();
    expect((await k.metrics.outboxDue.get()).values[0]!.value).toBe(0);
    expect((await k.metrics.outboxLagSeconds.get()).values[0]!.value).toBe(0);
  });

  it('an amount-mismatch row is raised to Sentry and finished (never auto-fixed)', async () => {
    const k = createBookingsKit();
    await k.repo.enqueueOutbox([
      { topic: 'payment.amount-mismatch', payload: { paid: 1, due: 2 } },
    ]);
    await k.drainer.tick();
    expect(captureMessage).toHaveBeenCalledWith(
      'payment amount mismatch',
      expect.objectContaining({ level: 'error' }),
    );
    expect(
      k.repo.outbox.find((o) => o.topic === 'payment.amount-mismatch')!.processedAt,
    ).not.toBeNull();
  });
});

describe('outbox claiming (for update skip locked semantics, in-memory)', () => {
  const seed = async (n: number) => {
    const repo = new InMemoryBookingsRepository();
    await repo.enqueueOutbox(
      Array.from({ length: n }, (_, i) => ({ topic: 'booking.expire-quote', payload: { i } })),
    );
    return repo;
  };
  const slow = (seen: number[]) => async (row: { id: number }) => {
    seen.push(row.id);
    await new Promise((r) => setTimeout(r, 10));
  };

  it('two concurrent drainers never get the same row', async () => {
    const repo = await seed(6);
    const a: number[] = [];
    const b: number[] = [];
    const topics = ['booking.expire-quote'];
    await Promise.all([
      repo.drainOutbox(topics, 3, slow(a), () => 0),
      repo.drainOutbox(topics, 3, slow(b), () => 0),
    ]);
    expect([...a, ...b].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(a.filter((id) => b.includes(id))).toEqual([]);
    expect(repo.outbox.every((o) => o.processedAt)).toBe(true);
  });

  it('a second drainer skips rows the first still holds instead of waiting or double-processing', async () => {
    const repo = await seed(3);
    const first: number[] = [];
    const second: number[] = [];
    const topics = ['booking.expire-quote'];
    const run1 = repo.drainOutbox(topics, 10, slow(first), () => 0);
    const run2 = repo.drainOutbox(topics, 10, slow(second), () => 0);
    await Promise.all([run1, run2]);
    expect(first).toEqual([1, 2, 3]);
    expect(second).toEqual([]);
  });

  it('processes oldest-due first and only the topics asked for', async () => {
    const repo = new InMemoryBookingsRepository();
    await repo.enqueueOutbox([
      { topic: 'other', payload: {} },
      { topic: 'booking.expire-quote', payload: { n: 1 } },
      { topic: 'booking.expire-quote', payload: { n: 2 } },
    ]);
    const seen: unknown[] = [];
    await repo.drainOutbox(
      ['booking.expire-quote'],
      1,
      (r) => (seen.push(r.payload), Promise.resolve()),
      () => 0,
    );
    expect(seen).toEqual([{ n: 1 }]);
    expect(repo.outbox.find((o) => o.topic === 'other')!.processedAt).toBeNull();
  });
});

describe('WorkerRunner', () => {
  const build = (envOver: Record<string, string>, db: unknown) => {
    const k = createBookingsKit();
    const queue: JobQueue = {
      add: vi.fn(),
      process: vi.fn(),
      start: vi.fn(() => Promise.resolve()),
      repeat: vi.fn(() => Promise.resolve()),
      close: vi.fn(),
    } as never;
    const drainer = { start: vi.fn(), stop: vi.fn() } as unknown as OutboxDrainer;
    const runner = new WorkerRunner(
      validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', ...envOver }),
      queue,
      { db } as DbService,
      k.metrics,
      k.webhookProcessor,
      k.expiry,
      drainer,
      k.ops,
    );
    return { runner, queue, drainer };
  };

  it('WORKERS_ENABLED=false only enqueues: no handlers, no consumer, no drainer', async () => {
    const { runner, queue, drainer } = build({ WORKERS_ENABLED: 'false' }, {});
    await runner.onApplicationBootstrap();
    expect(queue.process).not.toHaveBeenCalled();
    expect(queue.start).not.toHaveBeenCalled();
    expect(drainer.start).not.toHaveBeenCalled();
  });

  it('enabled: registers every job, starts the consumer and the drainer, stops the drainer on shutdown', async () => {
    const { runner, queue, drainer } = build({}, {});
    await runner.onApplicationBootstrap();
    expect(
      vi
        .mocked(queue.process)
        .mock.calls.map((c) => c[0])
        .sort(),
    ).toEqual(
      [
        'booking.cancelled',
        'booking.confirmed',
        'booking.expire-quote',
        'credit_note.email',
        'credit_note.generate',
        'invoice.email',
        'invoice.generate',
        'payment.expire-order',
        'payment.process-webhook',
        'reconcile.hourly',
        'refund.poll-stuck',
        'refund.process',
        'refund.processed.email',
      ].sort(),
    );
    expect(queue.start).toHaveBeenCalled();
    expect(drainer.start).toHaveBeenCalled();
    runner.onApplicationShutdown();
    expect(drainer.stop).toHaveBeenCalled();
  });

  it('schedules the stuck-refund poll always and hourly reconciliation unless it is off (dev default: off)', async () => {
    const dev = build({}, {});
    await dev.runner.onApplicationBootstrap();
    expect(vi.mocked(dev.queue.repeat).mock.calls.map((c) => c[0])).toEqual(['refund.poll-stuck']);
    const on = build({ RECONCILIATION_ENABLED: 'true' }, {});
    await on.runner.onApplicationBootstrap();
    expect(vi.mocked(on.queue.repeat).mock.calls).toEqual([
      ['refund.poll-stuck', 300_000],
      ['reconcile.hourly', 3_600_000],
    ]);
    const off = build({ WORKERS_ENABLED: 'false', RECONCILIATION_ENABLED: 'true' }, {});
    await off.runner.onApplicationBootstrap();
    expect(off.queue.repeat).not.toHaveBeenCalled();
  });

  it('without a database the drainer stays off (dev) but jobs still run', async () => {
    const { runner, queue, drainer } = build({}, null);
    await runner.onApplicationBootstrap();
    expect(queue.start).toHaveBeenCalled();
    expect(drainer.start).not.toHaveBeenCalled();
  });

  it('counted() counts a failed run and rethrows', async () => {
    const k = createBookingsKit();
    const h = counted(k.metrics, 'x', () => Promise.reject(new Error('boom')));
    await expect(
      h({}, { name: 'x', attempt: 1, maxAttempts: 1, isFinalAttempt: true }),
    ).rejects.toThrow('boom');
    expect((await k.metrics.queueJobFailures.get()).values[0]).toMatchObject({
      value: 1,
      labels: { job: 'x' },
    });
  });
});

describe('quote expiry grace period (a customer mid-payment is not failed)', () => {
  const fire = async (k: BookingsKit) => {
    await k.drainer.tick();
    await k.settle();
  };

  it('keeps the user-facing expiry at 15 minutes but waits 10 more before failing; paying in that gap re-prices', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    expect(detail.quote.expiresAt).toBe(new Date(k.time.now.getTime() + 15 * MINUTE).toISOString());
    advance(k, 20 * MINUTE); // five minutes after the quote expired
    await fire(k);
    expect(k.repo.bookings.get(detail.id)!.status).toBe('payment_pending');
    await expect(k.payments.createOrder(u, detail.id)).rejects.toMatchObject({
      response: { code: 'QUOTE_EXPIRED' },
    });
  });

  it('an authorized order is not failed at the end of the grace period; the capture that follows confirms the booking with no refund', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    const row = (await k.repo.findPaymentByOrderId(order.orderId))!;
    await k.repo.markPaymentAuthorized(row.id, {
      providerPaymentId: 'pay_slow_upi',
      method: 'upi',
    });
    advance(k, 26 * MINUTE);
    await fire(k);
    expect(k.repo.bookings.get(detail.id)!.status).toBe('payment_pending');
    // It looks again a grace period later (de-duplicated), not never.
    const recheck = pending(k, 'booking.expire-quote');
    expect(recheck).toHaveLength(1);
    expect(recheck[0]!.availableAt).toEqual(new Date(k.time.now.getTime() + 10 * MINUTE));

    const { payment } = k.payments.fakeProvider!.simulateCapture(order.orderId);
    const res = await k.payments.applyProviderCapture(row, payment, 'webhook');
    expect(res.outcome).toBe('confirmed');
    expect(k.repo.bookings.get(detail.id)!.status).toBe('confirmed');
    expect(await k.repo.listRefunds(detail.id)).toEqual([]);
    advance(k, 11 * MINUTE);
    await fire(k); // the pending re-check finds a confirmed booking and does nothing
    expect(k.repo.bookings.get(detail.id)!.status).toBe('confirmed');
  });

  it('a payment the gateway reports as captured/authorized also holds the booking, even before our row knows', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    const { payment } = k.payments.fakeProvider!.simulateCapture(order.orderId);
    k.repo.payments.get((await k.repo.findPaymentByOrderId(order.orderId))!.id)!.providerPaymentId =
      payment.paymentId;
    advance(k, 26 * MINUTE);
    await fire(k);
    expect(k.repo.bookings.get(detail.id)!.status).toBe('payment_pending');
  });

  it('an order with nothing in flight is failed as soon as the grace period is over', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.payments.createOrder(u, detail.id);
    advance(k, 26 * MINUTE);
    await fire(k);
    expect(k.repo.bookings.get(detail.id)!.status).toBe('failed');
  });

  it('a payment "in flight" that never lands does not hold the booking forever (hard cap: 2 h after expiry)', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    const row = (await k.repo.findPaymentByOrderId(order.orderId))!;
    await k.repo.markPaymentAuthorized(row.id, { providerPaymentId: 'pay_stuck', method: 'upi' });
    for (let i = 0; i < 12; i++) {
      advance(k, 11 * MINUTE);
      await fire(k);
    }
    expect(k.repo.bookings.get(detail.id)!.status).toBe('payment_pending'); // 132 min: the last re-check is still ahead
    advance(k, 11 * MINUTE);
    await fire(k);
    expect(k.repo.bookings.get(detail.id)!.status).toBe('failed');
  });

  it('a gateway error while checking counts as in flight; "unknown payment" does not', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    k.repo.payments.get((await k.repo.findPaymentByOrderId(order.orderId))!.id)!.providerPaymentId =
      'pay_not_at_gateway';
    const fetch = vi.spyOn(k.payments.fakeProvider!, 'fetchPayment');
    fetch.mockRejectedValueOnce(new Error('gateway down'));
    advance(k, 26 * MINUTE);
    await fire(k);
    expect(k.repo.bookings.get(detail.id)!.status).toBe('payment_pending');
    fetch.mockRejectedValueOnce(
      Object.assign(new HttpException({ code: 'PAYMENT_NOT_FOUND' }, 404), {}),
    );
    advance(k, 11 * MINUTE);
    await fire(k);
    expect(k.repo.bookings.get(detail.id)!.status).toBe('failed');
  });
});
