import { SLUG, createBookingsKit } from '../testing/kit.js';
import { FakePaymentProvider } from './fake-payment.provider.js';
import { NotConfiguredPaymentProvider } from './payment-provider.js';

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);

describe('PaymentsService (fake provider)', () => {
  it('counts payment attempts: created once per order, captured once per capture', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.payments.createOrder(u, detail.id);
    await k.payments.createOrder(u, detail.id); // retry returns the open order: not a new attempt
    await k.payments.fakeCapture(u, { bookingId: detail.id });
    const out = await k.metrics.render();
    expect(out).toMatch(/payment_attempts_total\{[^}]*outcome="created"[^}]*\} 1\b/);
    expect(out).toMatch(/payment_attempts_total\{[^}]*outcome="captured"[^}]*\} 1\b/);
  });

  it('creates one open order per booking and returns the same order on a retry', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const a = await k.payments.createOrder(u, detail.id);
    const b = await k.payments.createOrder(u, detail.id);
    expect(a).toMatchObject({
      amountPaise: 100_000,
      currency: 'INR',
      bookingCode: detail.code,
      keyId: 'rzp_fake_dev_key',
      prefill: { name: null, email: null, contact: null },
    });
    expect(a.orderId).toBe(b.orderId);
    expect(await k.repo.listPayments(detail.id)).toHaveLength(1);
  });

  it('drives payment_pending -> confirmed through the fake capture, with the full audit trail', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.payments.createOrder(u, detail.id);
    const res = await k.payments.fakeCapture(u, { bookingId: detail.id });
    expect(res.outcome).toBe('confirmed');
    expect(res.booking).toMatchObject({
      status: 'confirmed',
      payment: { status: 'captured', method: 'upi' },
    });
    expect(res.booking.payment?.capturedAt).toBeTruthy();
    expect(res.booking.events.map((e) => e.event)).toEqual([
      'create',
      'request_payment',
      'payment_captured',
    ]);
    expect([...k.repo.bookings.values()][0]?.confirmedAt).toBeInstanceOf(Date);
    const topics = (await k.repo.listOutbox()).map((o) => o.topic).sort();
    expect(topics).toEqual(['booking.confirmed', 'booking.expire-quote', 'invoice.generate']);
  });

  it('is ALREADY_PAID after confirmation', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.pay(u, detail.id);
    await rejectsWith(k.payments.createOrder(u, detail.id), 'ALREADY_PAID');
  });

  it('refuses to pay a cancelled booking', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await rejectsWith(k.payments.createOrder(u, detail.id), 'INVALID_TRANSITION');
  });

  it('duplicate delivery x5 produces exactly one capture and one confirmation', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    const payment = (await k.repo.findPaymentByOrderId(order.orderId))!;
    const fake = k.payments.fakeProvider!;
    const paid = fake.simulateCapture(order.orderId).payment;
    const capture = {
      providerPaymentId: paid.paymentId,
      method: 'upi',
      capturedAt: new Date(),
      raw: {},
    };
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () => k.payments.applyCaptured(payment.id, capture)),
    );
    expect(outcomes.filter((o) => o.outcome === 'confirmed')).toHaveLength(1);
    expect(outcomes.filter((o) => o.outcome === 'already_applied')).toHaveLength(4);
    expect(k.repo.events.filter((e) => e.event === 'payment_captured')).toHaveLength(1);
    expect((await k.repo.listOutbox({ topic: 'invoice.generate' })).length).toBe(1);
    expect(await k.repo.listPayments(detail.id)).toHaveLength(1);
  });

  it('a capture after the booking was cancelled queues a full refund instead of confirming', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const res = await k.payments.fakeCapture(u, { orderId: order.orderId });
    expect(res.outcome).toBe('refund_queued');
    expect(res.booking.status).toBe('cancelled');
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      { amountPaise: 100_000, status: 'requested', policySnapshot: { trigger: 'late_capture' } },
    ]);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(1);
    // Delivered again: still one refund (and one outbox row).
    await k.payments.fakeCapture(u, { orderId: order.orderId });
    expect(await k.repo.listRefunds(detail.id)).toHaveLength(1);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(1);
  });

  it('H1: a capture whose amount differs from the booking total confirms nothing and is refunded in full (alert kept)', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    const payment = (await k.repo.findPaymentByOrderId(order.orderId))!;
    k.repo.payments.get(payment.id)!.amountPaise = 99_999;
    const res = await k.payments.fakeCapture(u, { orderId: order.orderId });
    expect(res.outcome).toBe('refund_queued');
    expect([...k.repo.bookings.values()][0]?.status).toBe('payment_pending');
    expect(await k.repo.listOutbox({ topic: 'payment.amount-mismatch' })).toHaveLength(1);
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      {
        paymentId: payment.id,
        amountPaise: 99_999,
        status: 'requested',
        idempotencyKey: `mismatch:${payment.id}`,
        policySnapshot: { rule: 'amount_mismatch', requiresApproval: false },
      },
    ]);
    // Replayed (webhook + verify + reconciliation): still one refund, one alert.
    await k.payments.fakeCapture(u, { orderId: order.orderId });
    expect(await k.repo.listRefunds(detail.id)).toHaveLength(1);
    expect(await k.repo.listOutbox({ topic: 'payment.amount-mismatch' })).toHaveLength(1);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(1);
  });

  it('SLOT LOST: when the last pandit was taken while paying, the booking is cancelled and a full refund queued', async () => {
    const k = createBookingsKit();
    const { u, detail, pandit } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    // The pandit blocks that day before the payment lands.
    pandit.blocked.push('2026-12-03');
    await rejectsWith(k.payments.fakeCapture(u, { orderId: order.orderId }), 'SLOT_UNAVAILABLE');
    const stored = [...k.repo.bookings.values()][0]!;
    expect(stored).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'system',
      cancelReason: 'SLOT_UNAVAILABLE',
    });
    expect(k.repo.events.at(-1)).toMatchObject({ event: 'slot_lost', actorRole: 'system' });
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      {
        amountPaise: 100_000,
        status: 'requested',
        idempotencyKey: `slot_lost:${detail.id}`,
        policySnapshot: { rule: 'slot_lost' },
      },
    ]);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(1);
    expect((await k.repo.findPaymentByOrderId(order.orderId))?.status).toBe('captured');
  });

  it('an expired quote is re-priced, stored and refused with the new quote; the next pay uses it', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const first = await k.payments.createOrder(u, detail.id);
    // 20 minutes later and the senior premium has changed: the old order must not be paid.
    k.time.now = new Date(k.time.now.getTime() + 20 * 60_000);
    const cfg = k.repo.pricingVersions.find((v) => v.isActive)!;
    cfg.data.urgencyRules = [{ maxLeadMinutes: 60 * 24 * 5, premiumBps: 1000 }];
    let err: unknown;
    try {
      await k.payments.createOrder(u, detail.id);
    } catch (e) {
      err = e;
    }
    expect(code(err)).toBe('QUOTE_EXPIRED');
    const quote = (
      err as { response: { details: { quote: { totalPaise: number; expiresAt: string } } } }
    ).response.details.quote;
    expect(quote.totalPaise).toBe(110_000);
    const stored = [...k.repo.bookings.values()][0]!;
    expect(stored.totalPaise).toBe(110_000);
    expect(stored.quoteExpiresAt?.toISOString()).toBe(quote.expiresAt);
    expect((await k.repo.findPaymentByOrderId(first.orderId))?.status).toBe('failed');
    const second = await k.payments.createOrder(u, detail.id);
    expect(second.amountPaise).toBe(110_000);
    expect(second.orderId).not.toBe(first.orderId);
  });

  it('an expired quote with an unchanged price keeps working after the refresh', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    const first = await k.payments.createOrder(u, detail.id);
    k.time.now = new Date(k.time.now.getTime() + 20 * 60_000);
    await rejectsWith(k.payments.createOrder(u, detail.id), 'QUOTE_EXPIRED');
    const again = await k.payments.createOrder(u, detail.id);
    expect(again.orderId).toBe(first.orderId);
  });

  it('only the owner can capture, and unknown orders are a 404', async () => {
    const k = createBookingsKit();
    const { detail, u } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    await rejectsWith(
      k.payments.fakeCapture(k.user(), { orderId: order.orderId }),
      'BOOKING_NOT_FOUND',
    );
    await rejectsWith(k.payments.fakeCapture(u, { orderId: 'order_nope' }), 'BOOKING_NOT_FOUND');
  });

  it('fake capture does not exist with any other provider', async () => {
    const k = createBookingsKit({ provider: new NotConfiguredPaymentProvider() });
    expect(k.payments.fakeProvider).toBeNull();
    const { detail, u } = await k.booked();
    await rejectsWith(k.payments.fakeCapture(u, { bookingId: detail.id }), 'BOOKING_NOT_FOUND');
    await rejectsWith(k.payments.createOrder(u, detail.id), 'PAYMENTS_NOT_CONFIGURED');
  });

  it('keeps the puja slug lookup working for the capacity recheck', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    expect(await k.quotes.subjectFor([...k.repo.bookings.values()][0]!)).toMatchObject({
      pujaSlug: SLUG,
      mode: 'offline',
    });
    await k.pay(u, detail.id);
  });
});

describe('FakePaymentProvider', () => {
  it('signs and verifies checkout callbacks and webhook bodies in constant time', async () => {
    const p = new FakePaymentProvider();
    const order = await p.createOrder({ receipt: 'b1', amountPaise: 500, currency: 'INR' });
    const { payment, signature } = p.simulateCapture(order.orderId);
    expect(
      p.verifySignature({ orderId: order.orderId, paymentId: payment.paymentId, signature }),
    ).toBe(true);
    expect(
      p.verifySignature({
        orderId: order.orderId,
        paymentId: payment.paymentId,
        signature: signature.replace(/.$/, '0') === signature ? 'x' : signature.replace(/.$/, '0'),
      }),
    ).toBe(false);
    expect(p.verifySignature({ orderId: 'other', paymentId: payment.paymentId, signature })).toBe(
      false,
    );
    expect(
      p.verifySignature({ orderId: order.orderId, paymentId: payment.paymentId, signature: '' }),
    ).toBe(false);
    const body = Buffer.from('{"event":"payment.captured"}');
    expect(p.verifyWebhook(body, p.signWebhook(body))).toBe(true);
    expect(p.verifyWebhook(Buffer.from('{"event":"x"}'), p.signWebhook(body))).toBe(false);
  });

  it('refunds idempotently and lists captured payments in a window', async () => {
    const p = new FakePaymentProvider();
    const order = await p.createOrder({ receipt: 'b1', amountPaise: 500, currency: 'INR' });
    const { payment } = p.simulateCapture(order.orderId);
    const r1 = await p.refund({
      paymentId: payment.paymentId,
      amountPaise: 200,
      idempotencyKey: 'r1',
    });
    const r2 = await p.refund({
      paymentId: payment.paymentId,
      amountPaise: 200,
      idempotencyKey: 'r1',
    });
    expect(r2.refundId).toBe(r1.refundId);
    expect((await p.fetchRefund(r1.refundId)).status).toBe('processed');
    const now = Date.now();
    expect(
      await p.listPayments({ from: new Date(now - 60_000), to: new Date(now + 60_000) }),
    ).toHaveLength(1);
    expect(await p.fetchPayment(payment.paymentId)).toMatchObject({
      status: 'captured',
      amountPaise: 500,
    });
  });
});
