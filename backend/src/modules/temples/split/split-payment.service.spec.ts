/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { FakePaymentProvider } from '../../bookings/payments/fake-payment.provider.js';
import type { PaymentProvider } from '../../bookings/payments/payment-provider.js';
import type { TemplePaymentTransferEvent } from '../../bookings/payments/temple-order-events.js';
import { FakeRouteProvider } from '../route/fake-route.provider.js';
import {
  SplitPaymentService,
  assertSplitInvariant,
  toTransferStatus,
  type SplitCapture,
  type SplitOrderRecord,
  type SplitOrderStore,
} from './split-payment.service.js';

const code = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as { getResponse(): { code?: string } }).getResponse().code;
  }
};

/** The owner's side, in memory: one row, a capture counter, an outbox-ish list. */
class MemStore implements SplitOrderStore {
  captures = 0;
  mismatches: number[] = [];
  transfers: { transferId?: string | null; status: string; error?: string | null }[] = [];
  constructor(public row: SplitOrderRecord & { status: string }) {}
  async markCaptured(_r: SplitOrderRecord, c: SplitCapture) {
    if (this.row.status === 'paid' && this.row.providerPaymentId === c.providerPaymentId) {
      return { record: this.row, changed: false };
    }
    if (this.row.status !== 'created') return null;
    this.row = { ...this.row, status: 'paid', providerPaymentId: c.providerPaymentId };
    this.captures++;
    return { record: this.row, changed: true };
  }
  async recordAmountMismatch(_r: SplitOrderRecord, paid: number) {
    this.mismatches.push(paid);
  }
  async applyTransfer(
    _r: SplitOrderRecord,
    u: {
      transferId?: string | null;
      status: 'pending' | 'processed' | 'failed' | 'reversed';
      error?: string | null;
    },
  ) {
    this.transfers.push(u);
    this.row = {
      ...this.row,
      transferStatus: u.status,
      transferId: u.transferId ?? this.row.transferId,
    };
    return { record: this.row, changed: true };
  }
}

function setup() {
  const gateway = new FakePaymentProvider();
  const route = new FakeRouteProvider(gateway);
  const split = new SplitPaymentService(gateway, route);
  const input = {
    owner: 'chadawa' as const,
    receipt: 'row-1',
    reference: 'TC-ABC234',
    totalPaise: 51_603,
    transfer: { accountId: 'acc_TEMPLE', amountPaise: 50_100 },
  };
  const rowFor = (orderId: string): SplitOrderRecord & { status: string } => ({
    id: 'row-1',
    status: 'created',
    providerOrderId: orderId,
    providerPaymentId: null,
    totalPaise: 51_603,
    transferAccountId: 'acc_TEMPLE',
    transferPaise: 50_100,
    transferId: null,
    transferStatus: 'pending',
  });
  return { gateway, route, split, input, rowFor };
}

describe('assertSplitInvariant', () => {
  it('accepts a transfer up to the whole order', () => {
    expect(() => assertSplitInvariant(51_603, 50_100)).not.toThrow();
    expect(() => assertSplitInvariant(10_000, 10_000)).not.toThrow();
  });

  it('refuses a transfer above the order, a zero or negative transfer, floats, and an order below the gateway minimum', () => {
    for (const [total, transfer] of [
      [10_000, 10_001],
      [10_000, 0],
      [10_000, -5],
      [10_000, 100.5],
      [Number.NaN, 100],
      [99, 99],
    ] as const) {
      expect(() => assertSplitInvariant(total, transfer)).toThrow(RangeError);
    }
  });

  it('maps provider transfer states to ours (in-flight ones stay pending)', () => {
    expect(toTransferStatus('processed')).toBe('processed');
    expect(toTransferStatus('failed')).toBe('failed');
    expect(toTransferStatus('reversed')).toBe('reversed');
    expect(toTransferStatus('created')).toBe('pending');
    expect(toTransferStatus('partially_reversed')).toBe('pending');
    expect(toTransferStatus(null)).toBe('pending');
  });
});

describe('SplitPaymentService.createOrder', () => {
  it('creates the order for the TOTAL with exactly ONE transfer of the transfer amount to the linked account', async () => {
    const { gateway, split, input } = setup();
    const order = await split.createOrder(input);
    expect(order).toMatchObject({
      amountPaise: 51_603,
      currency: 'INR',
      provider: 'fake',
      transferId: null,
    });
    expect(gateway.orderRequests).toHaveLength(1);
    expect(gateway.orderRequests[0]).toMatchObject({
      receipt: 'row-1',
      amountPaise: 51_603,
      transfers: [
        {
          account: 'acc_TEMPLE',
          amountPaise: 50_100,
          notes: { reference: 'TC-ABC234', owner: 'chadawa' },
        },
      ],
    });
    // the remainder (the fee) is what stays with Trideva
    expect(51_603 - gateway.orderRequests[0]!.transfers[0]!.amountPaise).toBe(1503);
  });

  it('refuses to create any order for an invalid split (nothing reaches the gateway)', async () => {
    const { gateway, split, input } = setup();
    await expect(
      split.createOrder({ ...input, transfer: { ...input.transfer, amountPaise: 60_000 } }),
    ).rejects.toThrow(RangeError);
    await expect(
      split.createOrder({ ...input, transfer: { ...input.transfer, amountPaise: 0 } }),
    ).rejects.toThrow(RangeError);
    expect(gateway.orderRequests).toHaveLength(0);
  });

  it('never hands over an order whose split the gateway changed (other account, other amount, no transfer, other total)', async () => {
    const { input } = setup();
    const lying = (mutate: (o: Record<string, unknown>) => Record<string, unknown>) =>
      ({
        name: 'fake',
        keyId: 'k',
        createOrder: () =>
          Promise.resolve(
            mutate({
              orderId: 'order_1',
              amountPaise: 51_603,
              currency: 'INR',
              transfers: [{ transferId: null, account: 'acc_TEMPLE', amountPaise: 50_100 }],
            }),
          ),
      }) as unknown as PaymentProvider;
    const route = new FakeRouteProvider(new FakePaymentProvider());
    for (const mutate of [
      (o: Record<string, unknown>) => ({
        ...o,
        transfers: [{ transferId: null, account: 'acc_OTHER', amountPaise: 50_100 }],
      }),
      (o: Record<string, unknown>) => ({
        ...o,
        transfers: [{ transferId: null, account: 'acc_TEMPLE', amountPaise: 50_000 }],
      }),
      (o: Record<string, unknown>) => ({ ...o, transfers: undefined }),
      (o: Record<string, unknown>) => ({ ...o, transfers: [] }),
      (o: Record<string, unknown>) => ({ ...o, amountPaise: 1 }),
    ]) {
      const svc = new SplitPaymentService(lying(mutate), route);
      expect(await code(svc.createOrder(input))).toBe('PAYMENT_PROVIDER_ERROR');
    }
  });
});

describe('SplitPaymentService.verifyCheckout', () => {
  it('rejects a bad signature, and a payment that belongs to another order', async () => {
    const { gateway, split, input } = setup();
    const a = await split.createOrder(input);
    const b = await split.createOrder({ ...input, receipt: 'row-2', reference: 'TC-XYZ234' });
    const paid = gateway.simulateCapture(a.orderId);
    expect(
      await code(
        split.verifyCheckout({
          orderId: a.orderId,
          paymentId: paid.payment.paymentId,
          signature: 'nope',
        }),
      ),
    ).toBe('PAYMENT_SIGNATURE_INVALID');
    // a valid signature for order A cannot be replayed on order B
    expect(
      await code(
        split.verifyCheckout({
          orderId: b.orderId,
          paymentId: paid.payment.paymentId,
          signature: paid.signature,
        }),
      ),
    ).toBe('PAYMENT_SIGNATURE_INVALID');
    const ok = await split.verifyCheckout({
      orderId: a.orderId,
      paymentId: paid.payment.paymentId,
      signature: paid.signature,
    });
    expect(ok).toMatchObject({ status: 'captured', amountPaise: 51_603, orderId: a.orderId });
  });
});

describe('SplitPaymentService.finaliseCapture', () => {
  const NOW = new Date('2026-12-01T00:00:00Z');

  it('captures once; five replays from any source are no-ops', async () => {
    const { gateway, split, input, rowFor } = setup();
    const order = await split.createOrder(input);
    const { payment } = gateway.simulateCapture(order.orderId);
    const store = new MemStore(rowFor(order.orderId));
    const first = await split.finaliseCapture(store, store.row, payment, 'verify', NOW);
    expect(first.outcome).toBe('captured');
    for (const source of ['webhook', 'reconcile', 'webhook', 'verify', 'webhook'] as const) {
      const again = await split.finaliseCapture(store, store.row, payment, source, NOW);
      expect(again.outcome).toBe('already_applied');
    }
    expect(store.captures).toBe(1);
  });

  it('refuses an amount that is not the order total: nothing is captured, ops are told, 409 PAYMENT_AMOUNT_MISMATCH', async () => {
    const { split, input, rowFor } = setup();
    const order = await split.createOrder(input);
    const store = new MemStore(rowFor(order.orderId));
    const observed = { paymentId: 'pay_1', amountPaise: 50_100, method: 'upi', capturedAt: NOW };
    expect(await code(split.finaliseCapture(store, store.row, observed, 'webhook', NOW))).toBe(
      'PAYMENT_AMOUNT_MISMATCH',
    );
    expect(store.captures).toBe(0);
    expect(store.mismatches).toEqual([50_100]);
    expect(store.row.status).toBe('created');
  });

  it('reports a conflict (another payment already paid this order) instead of applying it', async () => {
    const { split, input, rowFor } = setup();
    const order = await split.createOrder(input);
    const store = new MemStore({
      ...rowFor(order.orderId),
      status: 'paid',
      providerPaymentId: 'pay_FIRST',
    });
    const res = await split.finaliseCapture(
      store,
      store.row,
      { paymentId: 'pay_SECOND', amountPaise: 51_603, method: 'upi', capturedAt: NOW },
      'webhook',
      NOW,
    );
    expect(res.outcome).toBe('conflict');
    expect(store.captures).toBe(0);
  });
});

describe('transfer follow-up', () => {
  it('syncTransfer finds OUR transfer by recipient and applies it; nothing yet means null (the job retries)', async () => {
    const { gateway, split, input, rowFor } = setup();
    const order = await split.createOrder(input);
    const store = new MemStore({ ...rowFor(order.orderId), providerPaymentId: 'pay_PENDING' });
    expect(await split.syncTransfer(store, store.row)).toBeNull();
    const { payment } = gateway.simulateCapture(order.orderId);
    store.row = { ...store.row, providerPaymentId: payment.paymentId };
    const synced = await split.syncTransfer(store, store.row);
    expect(synced?.transfer.status).toBe('processed');
    expect(store.transfers.at(-1)).toMatchObject({ status: 'processed', error: null });
    expect(store.transfers.at(-1)!.transferId).toMatch(/^trf_fake_/);
  });

  it('never applies a transfer whose amount is not ours (reported, not applied)', async () => {
    const { gateway, split, input, rowFor } = setup();
    const order = await split.createOrder(input);
    const { payment } = gateway.simulateCapture(order.orderId);
    [...gateway.transfers.values()][0]!.amountPaise = 1;
    const store = new MemStore({ ...rowFor(order.orderId), providerPaymentId: payment.paymentId });
    expect(await split.syncTransfer(store, store.row)).toBeNull();
    expect(store.transfers).toHaveLength(0);
  });

  const event = (over: Partial<TemplePaymentTransferEvent> = {}): TemplePaymentTransferEvent => ({
    kind: 'transfer',
    event: 'processed',
    eventId: 'evt_1',
    transferId: 'trf_1',
    source: 'pay_1',
    recipient: 'acc_TEMPLE',
    amountPaise: 50_100,
    amountReversedPaise: 0,
    status: 'processed',
    errorCode: null,
    errorDescription: null,
    reference: 'TC-ABC234',
    ...over,
  });

  it('applyTransferEvent mirrors processed / failed (with the reason) / reversed, and refuses another amount', async () => {
    const { split, input, rowFor } = setup();
    const order = await split.createOrder(input);
    const store = new MemStore(rowFor(order.orderId));
    expect(await split.applyTransferEvent(store, store.row, event())).toBeNull();
    expect(
      await split.applyTransferEvent(
        store,
        store.row,
        event({ event: 'failed', errorCode: 'BAD_REQUEST_ERROR', errorDescription: 'inactive' }),
      ),
    ).toBeNull();
    expect(store.transfers.at(-1)).toMatchObject({
      status: 'failed',
      error: 'BAD_REQUEST_ERROR: inactive',
    });
    expect(
      await split.applyTransferEvent(store, store.row, event({ event: 'reversed' })),
    ).toBeNull();
    expect(store.transfers.at(-1)).toMatchObject({ status: 'reversed' });
    const before = store.transfers.length;
    expect(await split.applyTransferEvent(store, store.row, event({ amountPaise: 99 }))).toBe(
      'transfer_amount_mismatch',
    );
    expect(store.transfers).toHaveLength(before);
  });
});
