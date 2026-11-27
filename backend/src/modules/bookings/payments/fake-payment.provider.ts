/* eslint-disable @typescript-eslint/require-await -- in-process fake: async only to satisfy the PaymentProvider interface */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { FAKE_PROVIDER_KEY_ID } from '../constants.js';
import type {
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

/**
 * An in-process payment gateway with NO money behind it, for development and tests. It cannot exist in
 * staging/prod: env validation rejects PAYMENTS_PROVIDER=fake there, and the module factory throws as a second guard.
 * `simulateCapture` plays the customer completing checkout.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake' as const;
  readonly keyId = FAKE_PROVIDER_KEY_ID;
  private readonly orders = new Map<string, ProviderOrder & { receipt: string }>();
  private readonly payments = new Map<string, ProviderPayment>();
  private readonly refunds = new Map<string, ProviderRefund>();

  async createOrder(input: { receipt: string; amountPaise: number; currency: 'INR' }) {
    const order = {
      orderId: id('order'),
      amountPaise: input.amountPaise,
      currency: input.currency,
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
      capturedAt: new Date(),
      errorCode: null,
      errorDescription: null,
    };
    this.payments.set(payment.paymentId, payment);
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
