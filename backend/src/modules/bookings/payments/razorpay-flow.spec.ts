import type { Counter } from 'prom-client';
import type { JobOptions, JobQueue } from '../../../queue/job-queue.js';
import { PROCESS_WEBHOOK_JOB } from './payment-webhook.service.js';
import type { RefundEvent } from './refund-event-handler.js';
import { RazorpayStub } from '../testing/razorpay-stub.js';
import { createBookingsKit, type BookingsKit } from '../testing/kit.js';

const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', () => ({ captureException, captureMessage: vi.fn() }));

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);
const total = async (c: Counter) => (await c.get()).values.reduce((s, v) => s + v.value, 0);

/** Records adds instead of running them, and can fail the next add (Redis down). */
class CapturingQueue implements JobQueue {
  readonly added: { name: string; data: object; opts?: JobOptions }[] = [];
  failNext = false;
  add<T extends object>(name: string, data: T, opts?: JobOptions) {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('redis down'));
    }
    this.added.push({ name, data, opts });
    return Promise.resolve();
  }
  process() {}
  repeat() {
    return Promise.resolve();
  }
  start() {
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
}

const stub = new RazorpayStub();
beforeAll(() => stub.start());
afterAll(() => stub.stop());

async function setup(opts: { refundHandlers?: { handle(e: RefundEvent): Promise<void> }[] } = {}) {
  const k = createBookingsKit({ provider: stub.provider(), ...opts });
  const { u, detail } = await k.booked();
  const order = await k.payments.createOrder(u, detail.id);
  const status = () => k.repo.bookings.get(detail.id)!.status;
  const events = () => k.repo.events.filter((e) => e.bookingId === detail.id).map((e) => e.event);
  const deliver = (w: ReturnType<RazorpayStub['webhook']>) =>
    k.webhooks.receive(w.body, {
      signature: w.headers['x-razorpay-signature'],
      eventId: w.headers['x-razorpay-event-id'],
    });
  const captured = (over: Record<string, unknown> = {}, orderId = order.orderId) => {
    const { payment } = stub.pay(orderId, over);
    return { payment, hook: stub.webhook('payment.captured', { payment }) };
  };
  return { k, u, detail, order, status, events, deliver, captured };
}

describe('POST /payments/verify (service)', () => {
  it('confirms a captured payment after checking the signature AND the payment at the provider', async () => {
    const { k, u, detail, order, status, events } = await setup();
    const { payment, signature } = stub.pay(order.orderId);
    const res = await k.payments.verify(u, {
      bookingId: detail.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    });
    expect(res).toMatchObject({
      status: 'confirmed',
      payment: { status: 'captured', method: 'upi' },
    });
    expect(status()).toBe('confirmed');
    expect(events()).toEqual(['create', 'request_payment', 'payment_captured']);
    // payments.raw holds minimal facts only.
    const row = (await k.repo.listPayments(detail.id))[0]!;
    expect(row.raw).toEqual({ provider: 'razorpay', source: 'verify', method: 'upi' });
    expect(row.providerPaymentId).toBe(payment.id);
  });

  it('is idempotent: verifying twice gives one capture and one payment_captured event', async () => {
    const { k, u, detail, order, events } = await setup();
    const { payment, signature } = stub.pay(order.orderId);
    const body = {
      bookingId: detail.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    };
    await k.payments.verify(u, body);
    const again = await k.payments.verify(u, body);
    expect(again.status).toBe('confirmed');
    expect(events().filter((e) => e === 'payment_captured')).toHaveLength(1);
  });

  it('rejects an invalid, tampered or foreign signature with 400 PAYMENT_SIGNATURE_INVALID and changes nothing', async () => {
    const { k, u, detail, order, status } = await setup();
    const { payment, signature } = stub.pay(order.orderId);
    const base = {
      bookingId: detail.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.id,
    };
    for (const razorpaySignature of [
      '',
      'deadbeef',
      signature.replace(/.$/, '0') === signature
        ? signature.replace(/.$/, '1')
        : signature.replace(/.$/, '0'),
    ]) {
      await rejectsWith(
        k.payments.verify(u, { ...base, razorpaySignature }),
        'PAYMENT_SIGNATURE_INVALID',
      );
    }
    // A signature made for ANOTHER payment id (replay) is invalid for this pair.
    const other = stub.pay(order.orderId);
    await rejectsWith(
      k.payments.verify(u, { ...base, razorpaySignature: other.signature }),
      'PAYMENT_SIGNATURE_INVALID',
    );
    expect(status()).toBe('payment_pending');
  });

  it('answers 404 for a booking of another customer, and for an order of another booking', async () => {
    const { k, detail, order, u } = await setup();
    const { payment, signature } = stub.pay(order.orderId);
    const body = {
      bookingId: detail.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    };
    await rejectsWith(k.payments.verify(k.user(), body), 'BOOKING_NOT_FOUND');
    // Same customer, a second booking: the order is not theirs for THAT booking.
    const second = await k.bookings.create(
      u,
      k.offlineBody((await k.repo.findById(detail.id))!.addressId!, {
        scheduledFor: new Date('2026-12-04T04:30:00.000Z'),
      }),
      { idempotencyKey: 'second-booking' },
    );
    await rejectsWith(k.payments.verify(u, { ...body, bookingId: second.id }), 'PAYMENT_NOT_FOUND');
    await rejectsWith(
      k.payments.verify(u, { ...body, razorpayOrderId: 'order_unknown' }),
      'PAYMENT_SIGNATURE_INVALID', // the signature no longer matches the changed order id
    );
  });

  it('never trusts the browser: an amount that differs at the provider is 409 PAYMENT_AMOUNT_MISMATCH', async () => {
    const { k, u, detail, order, status } = await setup();
    const { payment, signature } = stub.pay(order.orderId, { amount: 100 });
    await rejectsWith(
      k.payments.verify(u, {
        bookingId: detail.id,
        razorpayOrderId: order.orderId,
        razorpayPaymentId: payment.id,
        razorpaySignature: signature,
      }),
      'PAYMENT_AMOUNT_MISMATCH',
    );
    expect(status()).toBe('payment_pending');
    expect((await k.repo.listOutbox({ topic: 'payment.amount-mismatch' })).length).toBe(1);
    expect((await k.repo.listPayments(detail.id))[0]!.status).toBe('created');
  });

  it('a payment that is only authorized (or failed) is not confirmed: the webhook finalises', async () => {
    const { k, u, detail, order, status } = await setup();
    const { payment, signature } = stub.pay(order.orderId, { status: 'authorized' });
    const res = await k.payments.verify(u, {
      bookingId: detail.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    });
    expect(res.status).toBe('payment_pending');
    expect(status()).toBe('payment_pending');
    expect((await k.repo.listPayments(detail.id))[0]!.status).toBe('authorized');
  });

  it('a payment id the provider does not know is 404 PAYMENT_NOT_FOUND; one from another order is refused', async () => {
    const { k, u, detail, order } = await setup();
    const { createHmac } = await import('node:crypto');
    const sign = (o: string, p: string) =>
      createHmac('sha256', 'stub_key_secret_for_tests').update(`${o}|${p}`).digest('hex');
    await rejectsWith(
      k.payments.verify(u, {
        bookingId: detail.id,
        razorpayOrderId: order.orderId,
        razorpayPaymentId: 'pay_nope',
        razorpaySignature: sign(order.orderId, 'pay_nope'),
      }),
      'PAYMENT_NOT_FOUND',
    );
    const otherOrder = await stub
      .provider()
      .createOrder({ receipt: 'x', amountPaise: 100_000, currency: 'INR' });
    const foreign = stub.pay(otherOrder.orderId);
    await expect(
      k.payments.verify(u, {
        bookingId: detail.id,
        razorpayOrderId: order.orderId,
        razorpayPaymentId: foreign.payment.id,
        razorpaySignature: sign(order.orderId, foreign.payment.id),
      }),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_PROVIDER_ERROR' } });
  });
});

describe('webhook intake', () => {
  it('400 on a bad or missing signature and stores NOTHING (no row, no job)', async () => {
    const q = new CapturingQueue();
    const k = createBookingsKit({ provider: stub.provider(), queue: q });
    const w = stub.webhook('payment.captured', { payment: { id: 'pay_1', order_id: 'o' } });
    await rejectsWith(
      k.webhooks.receive(w.body, { signature: 'nope', eventId: w.eventId }),
      'WEBHOOK_SIGNATURE_INVALID',
    );
    await rejectsWith(
      k.webhooks.receive(w.body, { eventId: w.eventId }),
      'WEBHOOK_SIGNATURE_INVALID',
    );
    // Tampered body with a signature that was valid for the original.
    const tampered = Buffer.from(w.body.toString().replace('pay_1', 'pay_2'));
    await rejectsWith(
      k.webhooks.receive(tampered, {
        signature: w.headers['x-razorpay-signature'],
        eventId: w.eventId,
      }),
      'WEBHOOK_SIGNATURE_INVALID',
    );
    expect(k.repo.webhookEvents.size).toBe(0);
    expect(q.added).toHaveLength(0);
    expect(await total(k.metrics.webhookInvalid)).toBe(3);
    expect(await total(k.metrics.webhookReceived)).toBe(0);
  });

  it('400 for an empty or non-buffer body, and for a signed body that is not an event envelope', async () => {
    const k = createBookingsKit({ provider: stub.provider(), queue: new CapturingQueue() });
    await rejectsWith(k.webhooks.receive(undefined, { signature: 'x' }), 'WEBHOOK_PAYLOAD_INVALID');
    await rejectsWith(k.webhooks.receive({}, { signature: 'x' }), 'WEBHOOK_PAYLOAD_INVALID');
    await rejectsWith(
      k.webhooks.receive(Buffer.alloc(0), { signature: 'x' }),
      'WEBHOOK_PAYLOAD_INVALID',
    );
    const { createHmac } = await import('node:crypto');
    for (const text of ['not json', '[]', '{"no":"event"}']) {
      const body = Buffer.from(text);
      const sig = createHmac('sha256', 'stub_webhook_secret_for_tests').update(body).digest('hex');
      await rejectsWith(
        k.webhooks.receive(body, { signature: sig, eventId: 'e1' }),
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }
    expect(k.repo.webhookEvents.size).toBe(0);
  });

  it('stores a MINIMISED payload: no email, phone, UPI id, card or notes', async () => {
    const q = new CapturingQueue();
    const k = createBookingsKit({ provider: stub.provider(), queue: q });
    const w = stub.webhook('payment.captured', {
      payment: {
        id: 'pay_1',
        order_id: 'order_1',
        amount: 500,
        status: 'captured',
        method: 'card',
      },
    });
    expect(
      await k.webhooks.receive(w.body, {
        signature: w.headers['x-razorpay-signature'],
        eventId: w.eventId,
      }),
    ).toEqual({
      status: 'accepted',
      eventId: w.eventId,
    });
    const stored = JSON.stringify([...k.repo.webhookEvents.values()][0]!.payload);
    for (const leaked of [
      'payer@example.com',
      '+919999999999',
      'payer@upi',
      '4242',
      'Visa',
      'secret',
    ]) {
      expect(stored).not.toContain(leaked);
    }
    expect(JSON.parse(stored)).toMatchObject({
      event: 'payment.captured',
      payment: { id: 'pay_1', order_id: 'order_1', amount: 500, method: 'card' },
    });
    expect(q.added).toEqual([
      expect.objectContaining({ name: PROCESS_WEBHOOK_JOB, data: { eventId: w.eventId } }),
    ]);
    expect(q.added[0]!.opts).toMatchObject({ attempts: 8, backoff: { type: 'exponential' } });
  });

  it('falls back to a body hash when the event id header is missing, so a redelivery is still de-duplicated', async () => {
    const k = createBookingsKit({ provider: stub.provider(), queue: new CapturingQueue() });
    const w = stub.webhook('payment.failed', { payment: { id: 'pay_1', order_id: 'order_1' } });
    const sig = w.headers['x-razorpay-signature'];
    const a = await k.webhooks.receive(w.body, { signature: sig });
    const b = await k.webhooks.receive(w.body, { signature: sig });
    expect(a.eventId).toMatch(/^sha256-[0-9a-f]{64}$/);
    expect([a.status, b.status]).toEqual(['accepted', 'duplicate']);
    expect(k.repo.webhookEvents.size).toBe(1);
  });

  it('a duplicate of an event whose first enqueue failed is re-enqueued (Razorpay retries after our 500)', async () => {
    const q = new CapturingQueue();
    const k = createBookingsKit({ provider: stub.provider(), queue: q });
    const w = stub.webhook('payment.captured', { payment: { id: 'pay_1', order_id: 'o' } });
    const h = { signature: w.headers['x-razorpay-signature'], eventId: w.eventId };
    q.failNext = true;
    await expect(k.webhooks.receive(w.body, h)).rejects.toThrow('redis down');
    expect(k.repo.webhookEvents.size).toBe(1); // stored, but not queued
    expect((await k.webhooks.receive(w.body, h)).status).toBe('duplicate');
    expect(q.added).toHaveLength(1);
  });

  it('with the payments provider not configured the webhook answers 503 and stores nothing', async () => {
    const { NotConfiguredPaymentProvider } = await import('./payment-provider.js');
    const k = createBookingsKit({ provider: new NotConfiguredPaymentProvider() });
    await rejectsWith(
      k.webhooks.receive(Buffer.from('{}'), { signature: 'x' }),
      'PAYMENTS_NOT_CONFIGURED',
    );
    expect(k.repo.webhookEvents.size).toBe(0);
  });
});

describe('webhook processing', () => {
  it('payment.captured confirms the booking; duplicate delivery x5 gives ONE capture and ONE payment_captured event', async () => {
    const { k, detail, status, events, deliver, captured } = await setup();
    const { hook } = captured();
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await deliver(hook));
    await k.settle();
    expect(results.map((r) => r.status)).toEqual([
      'accepted',
      'duplicate',
      'duplicate',
      'duplicate',
      'duplicate',
    ]);
    expect(status()).toBe('confirmed');
    expect(events().filter((e) => e === 'payment_captured')).toHaveLength(1);
    expect(
      (await k.repo.listPayments(detail.id)).filter((p) => p.status === 'captured'),
    ).toHaveLength(1);
    const row = k.repo.webhookEvents.get(hook.eventId)!;
    expect(row.processedAt).not.toBeNull();
    expect(row.attempts).toBe(1);
    expect(await total(k.metrics.webhookReceived)).toBe(5);
    expect(await total(k.metrics.webhookDuplicate)).toBe(4);
    expect(await total(k.metrics.webhookProcessed)).toBe(1);
    // five DIFFERENT event ids for the same capture (Razorpay re-sent with new ids) are still one capture.
    for (let i = 0; i < 5; i++) {
      await deliver(
        stub.webhook('payment.captured', { payment: [...stub.payments.values()].at(-1)! }),
      );
    }
    await k.settle();
    expect(events().filter((e) => e === 'payment_captured')).toHaveLength(1);
  });

  it('webhook BEFORE verify: the later verify is a no-op that returns the confirmed booking', async () => {
    const { k, u, detail, order, events, deliver } = await setup();
    const { payment, signature } = stub.pay(order.orderId);
    await deliver(stub.webhook('payment.captured', { payment }));
    await k.settle();
    const res = await k.payments.verify(u, {
      bookingId: detail.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    });
    expect(res.status).toBe('confirmed');
    expect(events().filter((e) => e === 'payment_captured')).toHaveLength(1);
  });

  it('verify BEFORE webhook: the later webhook is a no-op', async () => {
    const { k, u, detail, order, events, deliver } = await setup();
    const { payment, signature } = stub.pay(order.orderId);
    await k.payments.verify(u, {
      bookingId: detail.id,
      razorpayOrderId: order.orderId,
      razorpayPaymentId: payment.id,
      razorpaySignature: signature,
    });
    await deliver(stub.webhook('payment.captured', { payment }));
    await deliver(stub.webhook('order.paid', { payment, order: { id: order.orderId } }));
    await k.settle();
    expect(events().filter((e) => e === 'payment_captured')).toHaveLength(1);
    expect([...k.repo.webhookEvents.values()].every((e) => e.processedAt)).toBe(true);
  });

  it('order.paid captures too (from the payment inside the event)', async () => {
    const { k, status, deliver, order } = await setup();
    const { payment } = stub.pay(order.orderId);
    await deliver(
      stub.webhook('order.paid', { payment, order: { id: order.orderId, status: 'paid' } }),
    );
    await k.settle();
    expect(status()).toBe('confirmed');
  });

  it('out of order: captured AFTER failed still captures', async () => {
    const { k, detail, status, deliver, order } = await setup();
    const failed = stub.pay(order.orderId, {
      status: 'failed',
      error_code: 'X',
      error_description: 'bank said no',
    });
    const ok = stub.pay(order.orderId); // the customer retried inside the same order and it worked
    await deliver(stub.webhook('payment.failed', { payment: failed.payment }));
    await k.settle();
    let p = (await k.repo.listPayments(detail.id))[0]!;
    expect(p).toMatchObject({ status: 'failed', failureCode: 'X', failureReason: 'bank said no' });
    expect(status()).toBe('payment_pending'); // a failed attempt does not fail the booking
    await deliver(stub.webhook('payment.captured', { payment: ok.payment }));
    await k.settle();
    p = (await k.repo.listPayments(detail.id))[0]!;
    expect(p).toMatchObject({ status: 'captured', providerPaymentId: ok.payment.id });
    expect(status()).toBe('confirmed');
  });

  it('out of order: failed (and authorized) AFTER captured never undo it', async () => {
    const { k, detail, status, events, deliver, captured, order } = await setup();
    const { payment, hook } = captured();
    await deliver(hook);
    await k.settle();
    await deliver(
      stub.webhook('payment.failed', {
        payment: { ...payment, status: 'failed', error_code: 'LATE' },
      }),
    );
    await deliver(
      stub.webhook('payment.authorized', { payment: { ...payment, status: 'authorized' } }),
    );
    await k.settle();
    expect((await k.repo.listPayments(detail.id))[0]).toMatchObject({
      status: 'captured',
      failureCode: null,
    });
    expect(status()).toBe('confirmed');
    expect(events().filter((e) => e === 'payment_captured')).toHaveLength(1);
    const notes = [...k.repo.webhookEvents.values()].map((e) => e.lastError);
    expect(notes).toContain('ignored_after_capture');
    expect(order.orderId).toBeTruthy();
  });

  it('payment.authorized marks the order authorized (and only from created)', async () => {
    const { k, detail, deliver, order } = await setup();
    const { payment } = stub.pay(order.orderId, { status: 'authorized' });
    await deliver(stub.webhook('payment.authorized', { payment }));
    await k.settle();
    expect((await k.repo.listPayments(detail.id))[0]).toMatchObject({
      status: 'authorized',
      providerPaymentId: payment.id,
    });
  });

  it('amount mismatch: nothing is confirmed, ops is flagged, the event is done (no retry storm)', async () => {
    const { k, status, deliver, captured } = await setup();
    const { hook } = captured({ amount: 100 });
    await deliver(hook);
    await k.settle();
    expect(status()).toBe('payment_pending');
    expect(await k.repo.listOutbox({ topic: 'payment.amount-mismatch' })).toHaveLength(1);
    const row = k.repo.webhookEvents.get(hook.eventId)!;
    expect(row.processedAt).not.toBeNull();
    expect(row.lastError).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(row.deadLetteredAt).toBeNull();
  });

  it('unknown events and unknown orders are stored, acknowledged and marked processed with a note', async () => {
    const { k, deliver } = await setup();
    // (`subscription.*` events are handled since Phase 8c; any other family is still unknown.)
    const a = stub.webhook('virtual_account.credited', {});
    const b = stub.webhook('payment.captured', {
      payment: { id: 'pay_x', order_id: 'order_not_ours', amount: 1, status: 'captured' },
    });
    expect((await deliver(a)).status).toBe('accepted');
    await deliver(b);
    await k.settle();
    expect(k.repo.webhookEvents.get(a.eventId)).toMatchObject({
      eventType: 'virtual_account.credited',
      lastError: 'unhandled_event_type',
    });
    expect(k.repo.webhookEvents.get(a.eventId)!.processedAt).not.toBeNull();
    expect(k.repo.webhookEvents.get(b.eventId)).toMatchObject({ lastError: 'unknown_order' });
  });

  it('a capture that arrives after the booking was cancelled queues a full refund and leaves the booking cancelled', async () => {
    const { k, u, detail, status, deliver, captured } = await setup();
    await k.bookings.cancel(u, detail.id, { reason: 'changed my mind' }, {});
    const { hook } = captured();
    await deliver(hook);
    await k.settle();
    expect(status()).toBe('cancelled');
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(1);
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      { amountPaise: 100_000, policySnapshot: { rule: 'late_capture' } },
    ]);
  });

  it('paying a second order after the first was marked failed: the extra capture is refunded, not double-confirmed', async () => {
    const { k, u, detail, order, status, deliver, events } = await setup();
    const f = stub.pay(order.orderId, { status: 'failed' });
    await deliver(stub.webhook('payment.failed', { payment: f.payment }));
    await k.settle();
    const second = await k.payments.createOrder(u, detail.id); // the failed row is no longer open: a new order
    expect(second.orderId).not.toBe(order.orderId);
    const winner = stub.pay(second.orderId);
    await deliver(stub.webhook('payment.captured', { payment: winner.payment }));
    await k.settle();
    expect(status()).toBe('confirmed');
    const late = stub.pay(order.orderId); // ...and the customer's first checkout tab also succeeds
    await deliver(stub.webhook('payment.captured', { payment: late.payment }));
    await k.settle();
    expect(status()).toBe('confirmed');
    expect(events().filter((e) => e === 'payment_captured')).toHaveLength(1);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toHaveLength(1);
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      { amountPaise: 100_000, idempotencyKey: expect.stringMatching(/^duplicate:/) },
    ]);
  });

  describe('refund events (5c fills in the business flow)', () => {
    const seedRefund = async (
      k: BookingsKit,
      detailId: string,
      providerRefundId: string,
      status = 'processing',
    ) => {
      const payment = (await k.repo.listPayments(detailId))[0]!;
      k.repo.refundRows.set('r1', {
        id: 'r1',
        paymentId: payment.id,
        bookingId: detailId,
        amountPaise: 10_000,
        reason: 'test',
        status: status as 'processing',
        providerRefundId,
        policySnapshot: {},
        requestedBy: null,
        approvedBy: null,
        idempotencyKey: `seed:${providerRefundId}`,
        updatedAt: new Date(),
        createdAt: new Date(),
      });
    };

    it('refund.processed marks the row, calls the registered handlers, and a replay reports changed=false', async () => {
      const seen: RefundEvent[] = [];
      const { k, detail, deliver, captured } = await setup({
        refundHandlers: [{ handle: (e) => (seen.push(e), Promise.resolve()) }],
      });
      await deliver(captured().hook);
      await k.settle();
      await seedRefund(k, detail.id, 'rfnd_1');
      const ev = stub.webhook('refund.processed', {
        refund: { id: 'rfnd_1', payment_id: 'pay_1', amount: 10_000, status: 'processed' },
      });
      await deliver(ev);
      await deliver(
        stub.webhook('refund.processed', {
          refund: { id: 'rfnd_1', payment_id: 'pay_1', amount: 10_000, status: 'processed' },
        }),
      );
      await k.settle();
      expect(k.repo.refundRows.get('r1')!.status).toBe('processed');
      expect(seen.map((e) => [e.kind, e.refundId, e.changed, e.amountPaise])).toEqual([
        ['processed', 'r1', true, 10_000],
        ['processed', 'r1', false, 10_000],
      ]);
    });

    it('refund.failed never downgrades a processed refund; processed wins over an earlier failed', async () => {
      const { k, detail, deliver } = await setup();
      await seedRefund(k, detail.id, 'rfnd_2', 'processing');
      await deliver(stub.webhook('refund.failed', { refund: { id: 'rfnd_2' } }));
      await k.settle();
      expect(k.repo.refundRows.get('r1')!.status).toBe('failed');
      await deliver(stub.webhook('refund.processed', { refund: { id: 'rfnd_2' } }));
      await k.settle();
      expect(k.repo.refundRows.get('r1')!.status).toBe('processed');
      await deliver(stub.webhook('refund.failed', { refund: { id: 'rfnd_2' } }));
      await k.settle();
      expect(k.repo.refundRows.get('r1')!.status).toBe('processed');
    });

    it('a refund event with no matching row is stored and acknowledged (note unknown_refund)', async () => {
      const { k, deliver } = await setup();
      const ev = stub.webhook('refund.processed', { refund: { id: 'rfnd_none' } });
      await deliver(ev);
      await k.settle();
      expect(k.repo.webhookEvents.get(ev.eventId)).toMatchObject({ lastError: 'unknown_refund' });
      expect(k.repo.webhookEvents.get(ev.eventId)!.processedAt).not.toBeNull();
    });
  });
});

describe('retries and dead letter', () => {
  const boomRepo = (k: BookingsKit) => {
    k.repo.findPaymentByOrderId = () => Promise.reject(new Error('db is down'));
  };
  const store = async (k: BookingsKit) => {
    const w = stub.webhook('payment.captured', {
      payment: { id: 'pay_1', order_id: 'order_1', amount: 1, status: 'captured' },
    });
    await k.repo.insertWebhookEvent({
      eventId: w.eventId,
      provider: 'razorpay',
      eventType: 'payment.captured',
      payload: {
        event: 'payment.captured',
        payment: { id: 'pay_1', order_id: 'order_1', amount: 1, status: 'captured' },
      },
    });
    return w.eventId;
  };

  it('counts each failed attempt, dead-letters on the last one, reports to Sentry and the metrics', async () => {
    const k = createBookingsKit({ provider: stub.provider() });
    boomRepo(k);
    const id = await store(k);
    captureException.mockClear();
    for (let attempt = 1; attempt <= 8; attempt++) {
      await expect(
        k.webhookProcessor.run(id, {
          name: PROCESS_WEBHOOK_JOB,
          attempt,
          maxAttempts: 8,
          isFinalAttempt: attempt === 8,
        }),
      ).rejects.toThrow('db is down');
      const row = k.repo.webhookEvents.get(id)!;
      expect(row.attempts).toBe(attempt);
      expect(row.lastError).toBe('db is down');
      expect(row.deadLetteredAt === null).toBe(attempt < 8);
    }
    expect(k.repo.webhookEvents.get(id)!.processedAt).toBeNull();
    expect(captureException).toHaveBeenCalledTimes(1);
    expect(await total(k.metrics.webhookFailed)).toBe(8);
    expect(await total(k.metrics.webhookDeadLettered)).toBe(1);
    expect(
      (await k.repo.listWebhookEvents({ status: 'dead', limit: 10 })).map((r) => r.record.eventId),
    ).toEqual([id]);
  });

  it('through the queue: 3 attempts with backoff, then dead; the job-failure metric counts every failed run', async () => {
    const k = createBookingsKit({ provider: stub.provider() });
    boomRepo(k);
    const id = await store(k);
    await k.queue.add(
      PROCESS_WEBHOOK_JOB,
      { eventId: id },
      { attempts: 3, backoff: { type: 'fixed', delayMs: 0 } },
    );
    await k.settle();
    expect(k.repo.webhookEvents.get(id)).toMatchObject({ attempts: 3 });
    expect(k.repo.webhookEvents.get(id)!.deadLetteredAt).not.toBeNull();
    expect(await total(k.metrics.queueJobFailures)).toBe(3);
  });

  it('a dead event can be replayed by an admin once the cause is fixed, and then it processes', async () => {
    const { k, status, deliver, captured } = await setup();
    const { hook } = captured();
    const real = k.repo.findPaymentByOrderId.bind(k.repo);
    k.repo.findPaymentByOrderId = () => Promise.reject(new Error('transient'));
    await k.repo.insertWebhookEvent({
      eventId: 'evt_dead',
      provider: 'razorpay',
      eventType: 'x',
      payload: {},
    });
    await k.repo.markWebhookFailed('evt_dead', 'boom', true);
    await deliver(hook);
    await k.settle();
    expect(status()).toBe('payment_pending'); // failed (attempt 1 of 8 queued in real life)
    k.repo.findPaymentByOrderId = real;
    // replay the dead, unknown-type event: becomes processed with a note
    const res = await k.adminPayments.replay('evt_dead');
    expect(res.before.status).toBe('dead');
    expect(res.after.status).toBe('pending');
    await k.settle();
    expect(k.repo.webhookEvents.get('evt_dead')!.processedAt).not.toBeNull();
    // replay the failed capture
    await k.adminPayments.replay(hook.eventId);
    await k.settle();
    expect(status()).toBe('confirmed');
    await rejectsWith(k.adminPayments.replay('nope'), 'WEBHOOK_EVENT_NOT_FOUND');
  });
});
