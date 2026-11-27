import { HttpException } from '@nestjs/common';
import { paymentProviderError, paymentProviderUnavailable } from '../errors.js';
import { FakePaymentProvider } from '../payments/fake-payment.provider.js';
import type { ProviderRefund } from '../payments/payment-provider.js';
import { placeholderRefundPolicyData } from '../testing/fixtures.js';
import { ADMIN_USER, META, SLUG, createBookingsKit, type BookingsKit } from '../testing/kit.js';
import type { WebhookEventRecord } from '../repositories/records.js';

const captureMessage = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', () => ({ captureException: vi.fn(), captureMessage }));

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);
const SYSTEM = { userId: null, role: 'system' } as const;
const FIRST = { name: 'refund.process', attempt: 1, maxAttempts: 6, isFinalAttempt: false };
const LAST = { ...FIRST, attempt: 6, isFinalAttempt: true };

/** A gateway whose refund answers (status, errors) the test controls. Nothing here talks to a real gateway. */
class ScriptedProvider extends FakePaymentProvider {
  refundStatus: ProviderRefund['status'] = 'pending';
  fetchStatus: ProviderRefund['status'] = 'pending';
  errors: Error[] = [];
  calls: { paymentId: string; amountPaise: number; idempotencyKey: string }[] = [];
  private readonly made = new Map<string, ProviderRefund>();

  override refund(input: { paymentId: string; amountPaise: number; idempotencyKey: string }) {
    this.calls.push(input);
    const error = this.errors.shift();
    if (error) return Promise.reject(error);
    const known = this.made.get(input.idempotencyKey);
    if (known) return Promise.resolve({ ...known });
    const r: ProviderRefund = {
      refundId: `rfnd_${this.made.size + 1}`,
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      status: this.refundStatus,
    };
    this.made.set(input.idempotencyKey, r);
    return Promise.resolve({ ...r });
  }

  override fetchRefund(refundId: string) {
    const r = [...this.made.values()].find((x) => x.refundId === refundId);
    if (!r) return Promise.reject(new Error('unknown refund'));
    return Promise.resolve({ ...r, status: this.fetchStatus });
  }
}

const setup = (opts: { env?: Record<string, string> } = {}) => {
  const provider = new ScriptedProvider();
  const k = createBookingsKit({ provider, ...opts });
  return { k, provider };
};

const paid = async (k: BookingsKit) => {
  const booked = await k.booked();
  k.withEmail(booked.u);
  await k.pay(booked.u, booked.detail.id);
  return booked;
};

const refundsOf = (k: BookingsKit, bookingId: string) => k.repo.listRefunds(bookingId);
const bookingOf = (k: BookingsKit, id: string) => k.repo.bookings.get(id)!;
const run = async (k: BookingsKit) => {
  await k.drainer.tick();
  await k.settle();
};

/** `refund.processed` as the webhook processor stores it (minimised payload). */
const refundHook = (
  eventType: 'refund.processed' | 'refund.failed',
  refund: { id: string; payment_id: string; amount: number },
  eventId = `evt_${Math.random()}`,
): WebhookEventRecord => ({
  eventId,
  provider: 'fake',
  eventType,
  payload: { event: eventType, refund },
  signatureOk: true,
  receivedAt: new Date(),
  processedAt: null,
  attempts: 0,
  lastError: null,
  deadLetteredAt: null,
});

describe('refund matrix: cancellation policy x timing', () => {
  const assign = (k: BookingsKit, id: string, panditId: string) =>
    k.admin.assign(ADMIN_USER, id, { panditId }, META);

  it.each([
    ['confirmed, no pandit yet', 'confirmed', 100_000, 'before_assignment', 10_000],
    [
      'pandit assigned, more than 24 h before',
      'assigned_early',
      100_000,
      'before_assignment',
      10_000,
    ],
    ['pandit assigned, less than 24 h before', 'assigned_late', 75_000, 'after_assignment', 7_500],
    ['pandit on the way', 'en_route', 25_000, 'after_dispatch', 2_500],
    ['pandit arrived', 'arrived', 25_000, 'after_dispatch', 2_500],
  ])('%s', async (_name, stage, amount, rule, bps) => {
    const { k } = setup();
    const { u, detail, pandit } = await paid(k);
    if (stage !== 'confirmed') await assign(k, detail.id, pandit.id);
    if (stage === 'assigned_late') k.time.now = new Date('2026-12-02T10:00:00Z'); // 18.5 h before the slot
    if (stage === 'en_route' || stage === 'arrived') {
      await k.transitions.apply(detail.id, 'pandit_depart', SYSTEM);
    }
    if (stage === 'arrived') await k.transitions.apply(detail.id, 'pandit_arrive', SYSTEM);

    const res = await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    expect(res.refundPreview).toMatchObject({ amountPaise: amount, rule, percentBps: bps });
    expect(await refundsOf(k, detail.id)).toMatchObject([
      { amountPaise: amount, status: 'requested', policySnapshot: { rule, percentBps: bps } },
    ]);
  });

  it('a 0 % policy row creates no refund at all', async () => {
    const { k } = setup();
    const { u, detail, pandit } = await paid(k);
    await assign(k, detail.id, pandit.id);
    k.time.now = new Date('2026-12-02T10:00:00Z');
    await k.pricing.putRefundPolicy(
      ADMIN_USER,
      {
        data: {
          ...placeholderRefundPolicyData(),
          afterAssignmentBps: 0,
          afterDispatchBps: 0,
          afterStartBps: 0,
        },
        confirmedByBusiness: true,
      },
      META,
    );
    const res = await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    expect(res.refundPreview.amountPaise).toBe(0);
    expect(await refundsOf(k, detail.id)).toEqual([]);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toEqual([]);
  });

  it('cancelling an unpaid booking owes nothing', async () => {
    const { k } = setup();
    const { u, detail } = await k.booked();
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    expect(await refundsOf(k, detail.id)).toEqual([]);
  });

  it('the cancellation and its refund are one transaction: a failing audit row leaves neither', async () => {
    const { k } = setup();
    const { detail } = await paid(k);
    k.repo.auditFault = new Error('audit down');
    await expect(k.admin.cancel(ADMIN_USER, detail.id, { reason: 'x' }, META)).rejects.toThrow(
      'audit down',
    );
    expect(bookingOf(k, detail.id).status).toBe('confirmed');
    expect(await refundsOf(k, detail.id)).toEqual([]);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toEqual([]);
  });

  it('the stored amount is never recomputed when the policy changes later', async () => {
    const { k } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await k.pricing.putRefundPolicy(
      ADMIN_USER,
      {
        data: { ...placeholderRefundPolicyData(), beforeAssignmentBps: 1000 },
        confirmedByBusiness: true,
      },
      META,
    );
    await run(k);
    expect(await refundsOf(k, detail.id)).toMatchObject([
      { amountPaise: 100_000, status: 'processing' },
    ]);
  });
});

describe('refund execution', () => {
  it('cancel -> worker calls the gateway with the refund id as idempotency key -> processing -> webhook -> refunded', async () => {
    const { k, provider } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await run(k);
    const [refund] = await refundsOf(k, detail.id);
    expect(provider.calls).toMatchObject([{ amountPaise: 100_000, idempotencyKey: refund!.id }]);
    expect(refund).toMatchObject({ status: 'processing', providerRefundId: 'rfnd_1' });
    expect(bookingOf(k, detail.id).status).toBe('cancelled');

    const payment = (await k.repo.listPayments(detail.id))[0]!;
    await k.webhookProcessor.handle(
      refundHook('refund.processed', {
        id: 'rfnd_1',
        payment_id: payment.providerPaymentId!,
        amount: 100_000,
      }),
    );
    expect(await refundsOf(k, detail.id)).toMatchObject([{ status: 'processed' }]);
    expect((await k.repo.findPayment(payment.id))?.status).toBe('refunded');
    expect(bookingOf(k, detail.id).status).toBe('refunded');
    expect(k.repo.events.filter((e) => e.event === 'refund_completed')).toHaveLength(1);
    // The customer is told once.
    await run(k);
    expect(k.recorder.sent.map((m) => m.subject)).toContain(`Refund processed: ${detail.code}`);
  });

  it('a gateway that answers `processed` straight away finishes the whole flow without a webhook', async () => {
    const { k, provider } = setup();
    provider.refundStatus = 'processed';
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await run(k);
    expect(await refundsOf(k, detail.id)).toMatchObject([{ status: 'processed' }]);
    expect(bookingOf(k, detail.id).status).toBe('refunded');
  });

  it('a partial refund keeps the booking cancelled and marks the payment partially_refunded', async () => {
    const { k, provider } = setup();
    provider.refundStatus = 'processed';
    const { u, detail, pandit } = await paid(k);
    await k.admin.assign(ADMIN_USER, detail.id, { panditId: pandit.id }, META);
    k.time.now = new Date('2026-12-02T10:00:00Z');
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await run(k);
    expect(await refundsOf(k, detail.id)).toMatchObject([
      { status: 'processed', amountPaise: 75_000 },
    ]);
    expect(bookingOf(k, detail.id).status).toBe('cancelled');
    expect((await k.repo.listPayments(detail.id))[0]?.status).toBe('partially_refunded');
  });

  it('a duplicated refund.processed webhook changes nothing twice', async () => {
    const { k } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await run(k);
    const payment = (await k.repo.listPayments(detail.id))[0]!;
    const hook = (id: string) =>
      refundHook(
        'refund.processed',
        { id: 'rfnd_1', payment_id: payment.providerPaymentId!, amount: 100_000 },
        id,
      );
    await k.webhookProcessor.handle(hook('evt_a'));
    await k.webhookProcessor.handle(hook('evt_a'));
    await k.webhookProcessor.handle(hook('evt_b'));
    expect(k.repo.events.filter((e) => e.event === 'refund_completed')).toHaveLength(1);
    expect(await k.repo.listOutbox({ topic: 'refund.processed.email' })).toHaveLength(1);
    expect(bookingOf(k, detail.id).status).toBe('refunded');
    expect((await k.metrics.refundsProcessed.get()).values.reduce((s, v) => s + v.value, 0)).toBe(
      1,
    );
  });

  it('executing the same job twice never calls the gateway twice for one refund', async () => {
    const { k, provider } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await refundsOf(k, detail.id);
    await k.refundProcessor.process(refund!.id, FIRST);
    await k.refundProcessor.process(refund!.id, FIRST);
    expect(provider.calls).toHaveLength(1);
  });

  it('a transient gateway error hands the claim back; the retry takes it again and completes', async () => {
    const { k, provider } = setup();
    provider.refundStatus = 'processed';
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await refundsOf(k, detail.id);
    provider.errors.push(paymentProviderUnavailable());
    await expect(k.refundProcessor.process(refund!.id, FIRST)).rejects.toBeInstanceOf(
      HttpException,
    );
    expect((await k.repo.findRefund(refund!.id))?.status).toBe('requested');
    await k.refundProcessor.process(refund!.id, { ...FIRST, attempt: 2 });
    expect((await k.repo.findRefund(refund!.id))?.status).toBe('processed');
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls.every((c) => c.idempotencyKey === refund!.id)).toBe(true);
  });

  it('after the last try the refund is `failed`, with the reason on the row and an alert', async () => {
    captureMessage.mockClear();
    const { k, provider } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await refundsOf(k, detail.id);
    provider.errors.push(paymentProviderUnavailable());
    await k.refundProcessor.process(refund!.id, LAST); // does not throw: the refund itself is now `failed`
    const failed = (await k.repo.findRefund(refund!.id))!;
    expect(failed.status).toBe('failed');
    expect(failed.policySnapshot).toMatchObject({
      failure: { code: 'PAYMENT_PROVIDER_UNAVAILABLE', at: expect.any(String) },
    });
    expect(captureMessage).toHaveBeenCalledWith(
      'refund failed',
      expect.objectContaining({ level: 'error' }),
    );
    expect((await k.metrics.refundsFailed.get()).values.reduce((s, v) => s + v.value, 0)).toBe(1);
    // Visible to admins, and a failed refund no longer counts against the cap: a manual one can follow.
    const list = await k.adminRefunds.list({ status: 'failed', limit: 10 });
    expect(list.items).toMatchObject([{ id: refund!.id, status: 'failed' }]);
    expect(bookingOf(k, detail.id).status).toBe('cancelled');
    await expect(
      k.adminRefunds.manual(ADMIN_USER, detail.id, { amountPaise: 100_000, reason: 'retry' }, META),
    ).resolves.toMatchObject({ status: 'requested' });
  });

  it('a rejection by the gateway (4xx) fails the refund at once, without retrying', async () => {
    const { k, provider } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await refundsOf(k, detail.id);
    provider.errors.push(
      paymentProviderError('BAD_REQUEST_ERROR', 'refund amount is more than captured'),
    );
    await k.refundProcessor.process(refund!.id, FIRST);
    expect((await k.repo.findRefund(refund!.id))?.status).toBe('failed');
    expect(provider.calls).toHaveLength(1);
  });

  it('wrong gateway keys (AUTH_FAILED) are an operator problem: retried, not failed', async () => {
    const { k, provider } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await refundsOf(k, detail.id);
    provider.errors.push(paymentProviderError('AUTH_FAILED', ''));
    await expect(k.refundProcessor.process(refund!.id, FIRST)).rejects.toBeInstanceOf(
      HttpException,
    );
    expect((await k.repo.findRefund(refund!.id))?.status).toBe('requested');
  });

  it('refund.failed from the gateway marks the row failed and leaves booking and payment alone', async () => {
    const { k } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await run(k);
    const payment = (await k.repo.listPayments(detail.id))[0]!;
    await k.webhookProcessor.handle(
      refundHook('refund.failed', {
        id: 'rfnd_1',
        payment_id: payment.providerPaymentId!,
        amount: 100_000,
      }),
    );
    expect(await refundsOf(k, detail.id)).toMatchObject([{ status: 'failed' }]);
    expect(bookingOf(k, detail.id).status).toBe('cancelled');
    expect((await k.repo.findPayment(payment.id))?.status).toBe('captured');
  });

  it('polls the gateway for a refund stuck in processing for over 15 minutes (lost webhook)', async () => {
    const { k, provider } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await run(k);
    const [refund] = await refundsOf(k, detail.id);
    provider.fetchStatus = 'processed';
    // Younger than 15 minutes: left alone.
    k.time.now = new Date(k.time.now.getTime() + 10 * 60_000);
    expect(await k.refundProcessor.pollStuck()).toEqual({ checked: 0, failed: 0, requeued: 0 });
    expect((await k.repo.findRefund(refund!.id))?.status).toBe('processing');
    k.time.now = new Date(k.time.now.getTime() + 10 * 60_000);
    expect(await k.refundProcessor.pollStuck()).toEqual({ checked: 1, failed: 0, requeued: 0 });
    expect((await k.repo.findRefund(refund!.id))?.status).toBe('processed');
    expect(bookingOf(k, detail.id).status).toBe('refunded');
  });

  it('a refund stuck before the gateway call (crashed worker) is executed again by the poll', async () => {
    const { k, provider } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await refundsOf(k, detail.id);
    await k.repo.transitionRefund(refund!.id, ['requested'], { status: 'processing' });
    k.time.now = new Date(k.time.now.getTime() + 20 * 60_000);
    await k.refundProcessor.pollStuck();
    expect(provider.calls).toHaveLength(1);
    expect((await k.repo.findRefund(refund!.id))?.providerRefundId).toBe('rfnd_1');
  });

  it('system refunds (slot lost, late capture, duplicate) are executed without approval, whatever the amount', async () => {
    const { k, provider } = setup();
    provider.refundStatus = 'processed';
    await k.pricing.putRefundPolicy(
      ADMIN_USER,
      {
        data: { ...placeholderRefundPolicyData(), adminApprovalAbovePaise: 100 },
        confirmedByBusiness: true,
      },
      META,
    );
    const { u, detail, pandit } = await k.booked();
    const order = await k.payments.createOrder(u, detail.id);
    pandit.blocked.push('2026-12-03');
    await expect(k.payments.fakeCapture(u, { orderId: order.orderId })).rejects.toBeInstanceOf(
      HttpException,
    );
    await run(k);
    expect(await refundsOf(k, detail.id)).toMatchObject([
      { status: 'processed', amountPaise: 100_000 },
    ]);
    expect(bookingOf(k, detail.id).status).toBe('refunded');
  });
});

describe('approval threshold', () => {
  const lowThreshold = (k: BookingsKit) =>
    k.pricing.putRefundPolicy(
      ADMIN_USER,
      {
        data: { ...placeholderRefundPolicyData(), adminApprovalAbovePaise: 50_000 },
        confirmedByBusiness: true,
      },
      META,
    );

  it('a refund above the threshold waits in pending_approval and nothing is sent to the gateway', async () => {
    const { k, provider } = setup();
    await lowThreshold(k);
    const { u, detail } = await paid(k);
    const res = await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    expect(res.refundPreview.requiresApproval).toBe(true);
    expect(await refundsOf(k, detail.id)).toMatchObject([{ status: 'pending_approval' }]);
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toEqual([]);
    await run(k);
    expect(provider.calls).toEqual([]);
    expect(res.booking.refunds).toMatchObject([{ status: 'pending_approval' }]);
  });

  it('a refund at the threshold is not held (the rule is "above")', async () => {
    const { k } = setup();
    await k.pricing.putRefundPolicy(
      ADMIN_USER,
      {
        data: { ...placeholderRefundPolicyData(), adminApprovalAbovePaise: 100_000 },
        confirmedByBusiness: true,
      },
      META,
    );
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    expect(await refundsOf(k, detail.id)).toMatchObject([{ status: 'requested' }]);
  });

  it('approve records the approver, queues execution, and the refund then completes', async () => {
    const { k, provider } = setup();
    provider.refundStatus = 'processed';
    await lowThreshold(k);
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [pending] = await refundsOf(k, detail.id);
    const view = await k.adminRefunds.approve(ADMIN_USER, pending!.id, META);
    expect(view).toMatchObject({
      id: pending!.id,
      bookingId: detail.id,
      bookingCode: detail.code,
      amountPaise: 100_000,
      status: 'approved',
      policySnapshot: expect.objectContaining({ rule: 'before_assignment' }),
    });
    expect((await k.repo.findRefund(pending!.id))?.approvedBy).toBe(ADMIN_USER.id);
    expect(k.repo.audits.at(-1)).toMatchObject({
      action: 'refunds.approve',
      targetType: 'refund',
      targetId: pending!.id,
      actorId: ADMIN_USER.id,
    });
    await run(k);
    expect(await refundsOf(k, detail.id)).toMatchObject([{ status: 'processed' }]);
    expect(bookingOf(k, detail.id).status).toBe('refunded');
  });

  it('approving twice, or approving something that is not pending, is 409 REFUND_NOT_PENDING; unknown is 404', async () => {
    const { k } = setup();
    await lowThreshold(k);
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [pending] = await refundsOf(k, detail.id);
    await k.adminRefunds.approve(ADMIN_USER, pending!.id, META);
    await rejectsWith(k.adminRefunds.approve(ADMIN_USER, pending!.id, META), 'REFUND_NOT_PENDING');
    await rejectsWith(
      k.adminRefunds.reject(ADMIN_USER, pending!.id, { reason: 'late' }, META),
      'REFUND_NOT_PENDING',
    );
    await rejectsWith(
      k.adminRefunds.approve(ADMIN_USER, '00000000-0000-4000-8000-000000000999', META),
      'REFUND_NOT_FOUND',
    );
  });

  it('reject leaves the booking cancelled, notes it in the trail, audits it and never calls the gateway', async () => {
    const { k, provider } = setup();
    await lowThreshold(k);
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [pending] = await refundsOf(k, detail.id);
    const view = await k.adminRefunds.reject(
      ADMIN_USER,
      pending!.id,
      { reason: 'policy abuse' },
      META,
    );
    expect(view.status).toBe('rejected');
    expect(view.policySnapshot).toMatchObject({
      rejection: { reason: 'policy abuse', by: ADMIN_USER.id },
    });
    expect(bookingOf(k, detail.id).status).toBe('cancelled');
    expect(k.repo.events.at(-1)).toMatchObject({
      event: 'refund_rejected',
      fromStatus: 'cancelled',
      toStatus: 'cancelled',
      reason: 'policy abuse',
      actorRole: 'admin',
    });
    expect(k.repo.audits.at(-1)).toMatchObject({ action: 'refunds.reject' });
    await run(k);
    expect(provider.calls).toEqual([]);
    // The customer sees the rejected refund and the note in the timeline.
    const customerView = await k.bookings.get(u, detail.id);
    expect(customerView.refunds).toMatchObject([{ status: 'rejected' }]);
    expect(customerView.events.at(-1)).toMatchObject({ event: 'refund_rejected' });
  });

  it('a failing audit row rolls the approval back', async () => {
    const { k } = setup();
    await lowThreshold(k);
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [pending] = await refundsOf(k, detail.id);
    k.repo.auditFault = new Error('audit down');
    await expect(k.adminRefunds.approve(ADMIN_USER, pending!.id, META)).rejects.toThrow(
      'audit down',
    );
    expect((await k.repo.findRefund(pending!.id))?.status).toBe('pending_approval');
    expect(await k.repo.listOutbox({ topic: 'refund.process' })).toEqual([]);
  });
});

describe('manual refunds (quality issue)', () => {
  it('under the threshold it is executed straight away; above it, it waits for approval', async () => {
    const { k, provider } = setup();
    provider.refundStatus = 'processed';
    const { detail } = await paid(k);
    const small = await k.adminRefunds.manual(
      ADMIN_USER,
      detail.id,
      { amountPaise: 20_000, reason: 'Pandit was late' },
      META,
    );
    expect(small).toMatchObject({
      status: 'requested',
      amountPaise: 20_000,
      reason: 'Pandit was late',
    });
    await run(k);
    expect(await refundsOf(k, detail.id)).toMatchObject([
      { status: 'processed', amountPaise: 20_000 },
    ]);
    expect((await k.repo.listPayments(detail.id))[0]?.status).toBe('partially_refunded');
    expect(bookingOf(k, detail.id).status).toBe('confirmed'); // not fully refunded, and confirmed cannot become refunded
    expect(k.repo.audits.at(-1)).toMatchObject({
      action: 'refunds.manual_create',
      targetType: 'refund',
      actorId: ADMIN_USER.id,
    });
  });

  it('above the threshold it is pending_approval, and the cap counts it from then on', async () => {
    const { k } = setup();
    await k.pricing.putRefundPolicy(
      ADMIN_USER,
      {
        data: { ...placeholderRefundPolicyData(), adminApprovalAbovePaise: 10_000 },
        confirmedByBusiness: true,
      },
      META,
    );
    const { detail } = await paid(k);
    const big = await k.adminRefunds.manual(
      ADMIN_USER,
      detail.id,
      { amountPaise: 60_000, reason: 'bad experience' },
      META,
    );
    expect(big.status).toBe('pending_approval');
    await rejectsWith(
      k.adminRefunds.manual(ADMIN_USER, detail.id, { amountPaise: 50_000, reason: 'again' }, META),
      'REFUND_EXCEEDS_CAPTURED',
    );
  });

  it('is capped by captured minus already refunded, needs captured money, and 404s an unknown booking', async () => {
    const { k } = setup();
    const { detail } = await paid(k);
    await rejectsWith(
      k.adminRefunds.manual(ADMIN_USER, detail.id, { amountPaise: 100_001, reason: 'x' }, META),
      'REFUND_EXCEEDS_CAPTURED',
    );
    const unpaid = await k.booked({ scheduledFor: new Date('2026-12-04T04:30:00.000Z') });
    await rejectsWith(
      k.adminRefunds.manual(ADMIN_USER, unpaid.detail.id, { amountPaise: 100, reason: 'x' }, META),
      'NOTHING_TO_REFUND',
    );
    await rejectsWith(
      k.adminRefunds.manual(
        ADMIN_USER,
        '00000000-0000-4000-8000-000000000999',
        { amountPaise: 1, reason: 'x' },
        META,
      ),
      'BOOKING_NOT_FOUND',
    );
  });

  it('concurrent refunds can never add up to more than was captured (3 of 5 win)', async () => {
    const { k } = setup();
    const { detail } = await paid(k);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        k.adminRefunds.manual(
          ADMIN_USER,
          detail.id,
          { amountPaise: 30_000, reason: `try ${i}` },
          META,
        ),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(3);
    expect(refused).toHaveLength(2);
    for (const r of refused) expect(code(r.reason)).toBe('REFUND_EXCEEDS_CAPTURED');
    const total = (await refundsOf(k, detail.id)).reduce((s, r) => s + r.amountPaise, 0);
    expect(total).toBe(90_000);
  });

  it('a cancel racing a manual refund cannot refund more than captured either', async () => {
    const { k } = setup();
    const { u, detail } = await paid(k);
    await k.adminRefunds.manual(ADMIN_USER, detail.id, { amountPaise: 50_000, reason: 'x' }, META);
    // The customer cancels afterwards: only the remainder is owed, never the full 100 % again.
    const res = await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    expect(res.refundPreview).toMatchObject({ amountPaise: 50_000, alreadyRefundedPaise: 50_000 });
    const total = (await refundsOf(k, detail.id)).reduce((s, r) => s + r.amountPaise, 0);
    expect(total).toBe(100_000);
  });

  it('L7: a double click (same admin, booking, amount, reason) is ONE refund; a different key or the next window is a new one', async () => {
    const { k } = setup();
    const { detail } = await paid(k);
    const body = { amountPaise: 10_000, reason: 'a' };
    const first = await k.adminRefunds.manual(ADMIN_USER, detail.id, body, META);
    const second = await k.adminRefunds.manual(ADMIN_USER, detail.id, body, META);
    expect(second.id).toBe(first.id);
    expect(await refundsOf(k, detail.id)).toHaveLength(1);
    // The same Idempotency-Key replays; a new key is a deliberate second refund.
    const keyed = await k.adminRefunds.manual(ADMIN_USER, detail.id, body, META, 'key-1');
    expect((await k.adminRefunds.manual(ADMIN_USER, detail.id, body, META, 'key-1')).id).toBe(
      keyed.id,
    );
    await k.adminRefunds.manual(ADMIN_USER, detail.id, body, META, 'key-2');
    expect(await refundsOf(k, detail.id)).toHaveLength(3);
    // After the dedupe window the same request is a new refund (still capped by the money held).
    k.time.now = new Date(k.time.now.getTime() + 3 * 60_000);
    await k.adminRefunds.manual(ADMIN_USER, detail.id, body, META);
    const keys = (await refundsOf(k, detail.id)).map((r) => r.idempotencyKey);
    expect(new Set(keys).size).toBe(4);
    expect(keys.every((x) => x.startsWith('manual:'))).toBe(true);
  });
});

describe('admin refund list', () => {
  it('returns the shape the frontend expects, filters by status and paginates', async () => {
    const { k } = setup();
    await k.pricing.putRefundPolicy(
      ADMIN_USER,
      {
        data: { ...placeholderRefundPolicyData(), adminApprovalAbovePaise: 10_000 },
        confirmedByBusiness: true,
      },
      META,
    );
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      k.time.now = new Date(k.time.now.getTime() + 1000);
      const { u, detail } = await paid(k);
      await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
      ids.push(detail.id);
    }
    const page1 = await k.adminRefunds.list({ status: 'pending_approval', limit: 2 });
    expect(page1.items).toHaveLength(2);
    expect(Object.keys(page1.items[0]!).sort()).toEqual(
      [
        'amountPaise',
        'bookingCode',
        'bookingId',
        'createdAt',
        'id',
        'policySnapshot',
        'reason',
        'status',
      ].sort(),
    );
    expect(page1.items[0]).toMatchObject({
      bookingId: ids[2],
      status: 'pending_approval',
      amountPaise: 100_000,
    });
    expect(page1.nextCursor).toEqual(expect.any(String));
    const page2 = await k.adminRefunds.list({
      status: 'pending_approval',
      limit: 2,
      cursor: page1.nextCursor!,
    });
    expect(page2.items.map((r) => r.bookingId)).toEqual([ids[0]]);
    expect(page2.nextCursor).toBeNull();
    expect((await k.adminRefunds.list({ status: 'processed', limit: 10 })).items).toEqual([]);
  });
});

describe('public refund policy and customer view', () => {
  it('BookingDetail carries refunds, canCancel and invoice fields', async () => {
    const { k } = setup();
    const { u, detail } = await paid(k);
    const before = await k.bookings.get(u, detail.id);
    expect(before).toMatchObject({
      canCancel: true,
      refunds: [],
      invoiceAvailable: false,
      invoiceUrl: null,
    });
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const after = await k.bookings.get(u, detail.id);
    expect(after).toMatchObject({
      canCancel: false,
      refunds: [{ amountPaise: 100_000, status: 'requested' }],
    });
    expect(SLUG).toBeTruthy();
  });
});
