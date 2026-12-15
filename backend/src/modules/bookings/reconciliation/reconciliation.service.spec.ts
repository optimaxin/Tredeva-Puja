import { paymentProviderUnavailable } from '../errors.js';
import { FakePaymentProvider } from '../payments/fake-payment.provider.js';
import type { ProviderPayment, ProviderRefund } from '../payments/payment-provider.js';
import { createBookingsKit, type BookingsKit } from '../testing/kit.js';

const captureMessage = vi.hoisted(() => vi.fn());
const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', () => ({ captureException, captureMessage }));

/** A gateway that lists what it captured (regardless of the window) and whose refund view the test can bend. */
class ListingProvider extends FakePaymentProvider {
  all: ProviderPayment[] = [];
  now: () => Date = () => new Date();
  listError: Error | null = null;
  refundView: ProviderRefund['status'] | null = null;

  override simulateCapture(orderId: string, method = 'upi') {
    const r = super.simulateCapture(orderId, method);
    r.payment.capturedAt = this.now();
    this.all.push({ ...r.payment });
    return r;
  }

  override listPayments() {
    return this.listError
      ? Promise.reject(this.listError)
      : Promise.resolve(this.all.map((p) => ({ ...p })));
  }

  override async fetchRefund(refundId: string) {
    const r = await super.fetchRefund(refundId);
    return this.refundView ? { ...r, status: this.refundView } : r;
  }
}

const setup = () => {
  const provider = new ListingProvider();
  const k = createBookingsKit({ provider });
  provider.now = k.clock;
  return { k, provider };
};
const total = async (c: { get(): Promise<{ values: { value: number }[] }> }) =>
  (await c.get()).values.reduce((s, v) => s + v.value, 0);

async function paid(k: BookingsKit, day = 3) {
  const u = k.user();
  const a = k.address(u.id);
  if (k.repo.pandits.size === 0) k.repo.seedPandit({ specializations: ['satyanarayan-katha'] });
  const detail = await k.bookings.create(
    u,
    k.offlineBody(a.id, {
      scheduledFor: new Date(`2026-12-${String(day).padStart(2, '0')}T04:30:00.000Z`),
    }),
    {},
  );
  await k.pay(u, detail.id);
  return { u, detail };
}

/** The customer paid at the gateway but nothing reached us (no webhook, no verify call). */
async function paidAtGatewayOnly(k: BookingsKit, provider: ListingProvider, day = 3) {
  const u = k.user();
  const a = k.address(u.id);
  if (k.repo.pandits.size === 0) k.repo.seedPandit({ specializations: ['satyanarayan-katha'] });
  const detail = await k.bookings.create(
    u,
    k.offlineBody(a.id, {
      scheduledFor: new Date(`2026-12-${String(day).padStart(2, '0')}T04:30:00.000Z`),
    }),
    {},
  );
  const order = await k.payments.createOrder(u, detail.id);
  const { payment } = provider.simulateCapture(order.orderId);
  return { u, detail, order, payment };
}

describe('ReconciliationService', () => {
  beforeEach(() => {
    captureMessage.mockClear();
    captureException.mockClear();
  });

  it('a clean run after a full flow (pay, cancel, refund processed) has zero mismatches', async () => {
    const { k } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await k.drainer.tick();
    await k.settle();
    expect(k.repo.bookings.get(detail.id)?.status).toBe('refunded');
    k.time.now = new Date(k.time.now.getTime() + 60 * 60_000);
    const { run, autoFixed } = await k.reconciliation.run();
    expect(run).toMatchObject({ status: 'ok', mismatches: [], finishedAt: expect.any(Date) });
    expect(run.checked).toBeGreaterThan(0);
    expect(autoFixed).toBe(0);
    expect(captureMessage).not.toHaveBeenCalled();
    expect(await k.reconciliation.list(5)).toMatchObject([{ id: run.id, status: 'ok' }]);
    expect(await total(k.metrics.reconciliationMismatches)).toBe(0);
    expect((await k.metrics.reconciliationRuns.get()).values[0]).toMatchObject({
      value: 1,
      labels: { status: 'ok' },
    });
  });

  it('captured_at_provider_not_in_db: repaired through applyCaptured, then the next run is clean', async () => {
    const { k, provider } = setup();
    const { detail, order } = await paidAtGatewayOnly(k, provider);
    expect(k.repo.bookings.get(detail.id)?.status).toBe('payment_pending');
    const first = await k.reconciliation.run();
    expect(first.autoFixed).toBe(1);
    expect(first.run).toMatchObject({ status: 'ok', mismatches: [] });
    expect(k.repo.bookings.get(detail.id)?.status).toBe('confirmed');
    expect(await k.repo.findPaymentByOrderId(order.orderId)).toMatchObject({
      status: 'captured',
      raw: { source: 'reconcile' },
    });
    expect(k.repo.events.filter((e) => e.event === 'payment_captured')).toHaveLength(1);
    expect(await total(k.metrics.reconciliationFixed)).toBe(1);
    const second = await k.reconciliation.run();
    expect(second.autoFixed).toBe(0);
    expect(second.run.mismatches).toEqual([]);
  });

  it('a payment at the gateway for an order we never created is reported, not guessed at', async () => {
    const { k, provider } = setup();
    provider.all.push({
      paymentId: 'pay_stranger',
      orderId: 'order_stranger',
      status: 'captured',
      amountPaise: 5_000,
      method: 'upi',
      capturedAt: k.clock(),
      errorCode: null,
      errorDescription: null,
    });
    const { run } = await k.reconciliation.run();
    expect(run.status).toBe('mismatches');
    expect(run.mismatches).toMatchObject([
      { kind: 'captured_at_provider_not_in_db', providerId: 'pay_stranger' },
    ]);
    expect(captureMessage).toHaveBeenCalledWith(
      'reconciliation found payment/refund drift',
      expect.objectContaining({ level: 'error' }),
    );
    expect((await k.metrics.reconciliationMismatches.get()).values[0]).toMatchObject({
      value: 1,
      labels: { kind: 'captured_at_provider_not_in_db' },
    });
  });

  it('booking_not_confirmed_but_paid: money captured in our table but the booking never confirmed -> repaired', async () => {
    const { k, provider } = setup();
    const { detail, order, payment } = await paidAtGatewayOnly(k, provider);
    const row = (await k.repo.findPaymentByOrderId(order.orderId))!;
    // The capture was written but the process died before the booking moved.
    await k.repo.markPaymentCaptured(row.id, {
      providerPaymentId: payment.paymentId,
      method: 'upi',
      capturedAt: k.clock(),
      raw: {},
    });
    expect(k.repo.bookings.get(detail.id)?.status).toBe('payment_pending');
    const { run, autoFixed } = await k.reconciliation.run();
    expect(autoFixed).toBe(1);
    expect(run.mismatches).toEqual([]);
    expect(k.repo.bookings.get(detail.id)?.status).toBe('confirmed');
  });

  it('a failed booking that holds captured money gets its refund queued (the same idempotent path)', async () => {
    const { k, provider } = setup();
    const { detail, order, payment } = await paidAtGatewayOnly(k, provider);
    await k.transitions.apply(detail.id, 'quote_expired', { userId: null, role: 'system' });
    const row = (await k.repo.findPaymentByOrderId(order.orderId))!;
    await k.repo.markPaymentCaptured(row.id, {
      providerPaymentId: payment.paymentId,
      method: 'upi',
      capturedAt: k.clock(),
      raw: {},
    });
    const { run, autoFixed } = await k.reconciliation.run();
    expect(autoFixed).toBe(1);
    expect(run.mismatches).toEqual([]);
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      { status: 'requested', amountPaise: 118_000 },
    ]);
  });

  it('db_captured_not_at_provider: stored, alerted, never "fixed"', async () => {
    const { k, provider } = setup();
    const { detail } = await paid(k);
    provider.all.length = 0; // the gateway has no record of it
    k.time.now = new Date(k.time.now.getTime() + 60_000); // the window ends at "now", exclusive
    const { run, autoFixed } = await k.reconciliation.run();
    expect(autoFixed).toBe(0);
    expect(run.status).toBe('mismatches');
    expect(run.mismatches).toMatchObject([
      {
        kind: 'db_captured_not_at_provider',
        bookingId: detail.id,
        detail: { providerStatus: 'absent' },
      },
    ]);
    expect(await k.reconciliation.list(1)).toMatchObject([
      { mismatches: [{ kind: 'db_captured_not_at_provider' }] },
    ]);
    expect(captureMessage).toHaveBeenCalledTimes(1);
  });

  it('amount_mismatch is detected and left for a human', async () => {
    const { k, provider } = setup();
    await paid(k);
    provider.all[0]!.amountPaise += 1;
    const { run } = await k.reconciliation.run();
    expect(run.mismatches).toMatchObject([
      { kind: 'amount_mismatch', detail: { providerPaise: 118_001, dbPaise: 118_000 } },
    ]);
  });

  it('refund_state_mismatch: our refund says processed, the gateway says failed', async () => {
    const { k, provider } = setup();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await k.drainer.tick();
    await k.settle();
    provider.refundView = 'failed';
    k.time.now = new Date(k.time.now.getTime() + 60 * 60_000);
    const { run } = await k.reconciliation.run();
    expect(run.mismatches).toMatchObject([
      {
        kind: 'refund_state_mismatch',
        detail: { dbStatus: 'processed', providerStatus: 'failed' },
      },
    ]);
  });

  it('webhook_unprocessed_over_10m: an event nobody processed is reported once it is old enough', async () => {
    const { k } = setup();
    await k.repo.insertWebhookEvent({
      eventId: 'evt_stuck',
      provider: 'fake',
      eventType: 'payment.captured',
      payload: {},
    });
    expect((await k.reconciliation.run()).run.mismatches).toEqual([]);
    k.time.now = new Date(k.time.now.getTime() + 11 * 60_000);
    const { run } = await k.reconciliation.run();
    expect(run.mismatches).toMatchObject([
      { kind: 'webhook_unprocessed_over_10m', providerId: 'evt_stuck' },
    ]);
    await k.repo.markWebhookProcessed('evt_stuck');
    expect((await k.reconciliation.run()).run.mismatches).toEqual([]);
  });

  it('a repair whose payment no longer matches the booking is RESOLVED by queueing the refund (H1)', async () => {
    const { k, provider } = setup();
    const { detail } = await paidAtGatewayOnly(k, provider);
    // The booking total changed after the customer paid the old order.
    k.repo.bookings.get(detail.id)!.totalPaise = 106_200;
    const { run, autoFixed } = await k.reconciliation.run();
    expect(autoFixed).toBe(1);
    expect(run.status).toBe('ok');
    expect(await k.repo.listRefunds(detail.id)).toMatchObject([
      { amountPaise: 118_000, idempotencyKey: expect.stringMatching(/^mismatch:/) },
    ]);
    // Next hour: the refund exists, so the booking is no longer reported.
    expect((await k.reconciliation.run()).run.mismatches).toEqual([]);
  });

  it('a repair that is refused stays an unresolved mismatch with the reason', async () => {
    const { k, provider } = setup();
    await paidAtGatewayOnly(k, provider);
    vi.spyOn(k.payments, 'applyProviderCapture').mockRejectedValueOnce(new Error('boom'));
    const { run, autoFixed } = await k.reconciliation.run();
    expect(autoFixed).toBe(0);
    expect(run.status).toBe('mismatches');
    expect(run.mismatches[0]).toMatchObject({ kind: 'captured_at_provider_not_in_db' });
    expect(run.mismatches[0]!.detail).toHaveProperty('fixError');
  });

  it('a gateway outage marks the run failed, alerts, and rethrows', async () => {
    const { k, provider } = setup();
    provider.listError = paymentProviderUnavailable();
    await expect(k.reconciliation.run()).rejects.toBeTruthy();
    expect(await k.reconciliation.list(1)).toMatchObject([{ status: 'failed' }]);
    expect(captureException).toHaveBeenCalled();
    expect((await k.metrics.reconciliationRuns.get()).values[0]).toMatchObject({
      labels: { status: 'failed' },
    });
  });

  it('looks back 48 hours', async () => {
    const { k } = setup();
    const { run } = await k.reconciliation.run();
    expect(run.windowTo.getTime() - run.windowFrom.getTime()).toBe(48 * 3_600_000);
    expect(run.windowTo).toEqual(k.clock());
  });

  it('the hourly job handler runs one reconciliation', async () => {
    const { k } = setup();
    await k.ops.reconcile();
    expect(await k.reconciliation.list(10)).toHaveLength(1);
  });
});
