/* eslint-disable @typescript-eslint/require-await -- in-process fake: async only to satisfy the PaymentProvider interface */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { FAKE_PROVIDER_KEY_ID } from '../constants.js';
import type {
  OrderTransferInput,
  PaymentProvider,
  ProviderOrder,
  ProviderPayment,
  ProviderRefund,
} from './payment-provider.js';

const SECRET = 'fake-provider-secret-never-used-outside-dev';

const hmac = (data: string | Buffer) => createHmac('sha256', SECRET).update(data).digest('hex');
const equal = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const id = (prefix: string) => `${prefix}_fake_${randomBytes(8).toString('hex')}`;

/** A Route transfer as the fake gateway keeps it (shared with `FakeRouteProvider`, which mutates it). */
export interface FakeTransfer {
  id: string;
  /** The order, then (after capture) the payment it came from. */
  orderId: string;
  paymentId: string | null;
  recipient: string;
  amountPaise: number;
  amountReversedPaise: number;
  status: 'created' | 'pending' | 'processed' | 'failed' | 'reversed' | 'partially_reversed';
  notes: Record<string, string>;
}

/**
 * An in-process payment gateway with NO money behind it, for development and tests. It cannot exist in
 * staging/prod: env validation rejects PAYMENTS_PROVIDER=fake there, and the module factory throws as a second guard.
 * `simulateCapture` plays the customer completing checkout.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake' as const;
  readonly keyId = FAKE_PROVIDER_KEY_ID;
  /** "Now" for capture times. Tests that run on a fake clock point this at it (default: the real clock). */
  clock: () => Date = () => new Date();
  private readonly orders = new Map<string, ProviderOrder & { receipt: string }>();
  private readonly payments = new Map<string, ProviderPayment>();
  private readonly refunds = new Map<string, ProviderRefund>();
  /** Route transfers by id (Phase 7). */
  readonly transfers = new Map<string, FakeTransfer>();
  /** Every order request as received, so tests can assert what would have been sent to the gateway. */
  readonly orderRequests: {
    receipt: string;
    amountPaise: number;
    transfers: OrderTransferInput[];
  }[] = [];

  async createOrder(input: {
    receipt: string;
    amountPaise: number;
    currency: 'INR';
    transfers?: OrderTransferInput[];
  }) {
    const requested = input.transfers ?? [];
    const sum = requested.reduce((n, t) => n + t.amountPaise, 0);
    if (sum > input.amountPaise) throw new Error('fake gateway: transfers exceed the order amount');
    this.orderRequests.push({
      receipt: input.receipt,
      amountPaise: input.amountPaise,
      transfers: structuredClone(requested),
    });
    const orderId = id('order');
    const created = requested.map((t): FakeTransfer => {
      const transfer: FakeTransfer = {
        id: id('trf'),
        orderId,
        paymentId: null,
        recipient: t.account,
        amountPaise: t.amountPaise,
        amountReversedPaise: 0,
        status: 'created',
        notes: { ...t.notes },
      };
      this.transfers.set(transfer.id, transfer);
      return transfer;
    });
    const order = {
      orderId,
      amountPaise: input.amountPaise,
      currency: input.currency,
      ...(requested.length > 0
        ? {
            transfers: created.map((t) => ({
              // Like Razorpay, the transfer id is only known once the payment is captured.
              transferId: null,
              account: t.recipient,
              amountPaise: t.amountPaise,
            })),
          }
        : {}),
    };
    this.orders.set(order.orderId, { ...order, receipt: input.receipt });
    return order;
  }

  /** The customer pays the order: returns the captured payment and its checkout signature. */
  simulateCapture(
    orderId: string,
    method = 'upi',
  ): { payment: ProviderPayment; signature: string } {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`unknown fake order ${orderId}`);
    const payment: ProviderPayment = {
      paymentId: id('pay'),
      orderId,
      status: 'captured',
      amountPaise: order.amountPaise,
      method,
      capturedAt: this.clock(),
      errorCode: null,
      errorDescription: null,
    };
    this.payments.set(payment.paymentId, payment);
    // Capture is what creates the order's transfers at the gateway (then they settle: `processed`).
    for (const t of this.transfers.values()) {
      if (t.orderId === orderId && t.paymentId === null) {
        t.paymentId = payment.paymentId;
        t.status = 'processed';
      }
    }
    return { payment, signature: hmac(`${orderId}|${payment.paymentId}`) };
  }

  async fetchPayment(paymentId: string) {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`unknown fake payment ${paymentId}`);
    return { ...p };
  }

  verifySignature(input: { orderId: string; paymentId: string; signature: string }) {
    return equal(hmac(`${input.orderId}|${input.paymentId}`), input.signature);
  }

  verifyWebhook(rawBody: Buffer, signature: string) {
    return equal(hmac(rawBody), signature);
  }

  signWebhook(rawBody: Buffer): string {
    return hmac(rawBody);
  }

  async refund(input: { paymentId: string; amountPaise: number; idempotencyKey: string }) {
    const existing = this.refunds.get(input.idempotencyKey);
    if (existing) return { ...existing };
    const refund: ProviderRefund = {
      refundId: id('rfnd'),
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      status: 'processed',
    };
    this.refunds.set(input.idempotencyKey, refund);
    return { ...refund };
  }

  async fetchRefund(refundId: string) {
    const r = [...this.refunds.values()].find((x) => x.refundId === refundId);
    if (!r) throw new Error(`unknown fake refund ${refundId}`);
    return { ...r };
  }

  async listPayments(range: { from: Date; to: Date }) {
    return [...this.payments.values()].filter(
      (p) => p.capturedAt && p.capturedAt >= range.from && p.capturedAt < range.to,
    );
  }
}
