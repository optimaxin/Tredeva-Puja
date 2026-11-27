import type { PaymentProviderName } from '../../../db/schema/bookings.js';
import { paymentsNotConfigured } from '../errors.js';

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface ProviderOrder {
  orderId: string;
  amountPaise: number;
  currency: 'INR';
}

export interface ProviderPayment {
  paymentId: string;
  orderId: string;
  /** `created` = checkout opened, nothing paid yet. A refunded payment still reports `captured`. */
  status: 'created' | 'authorized' | 'captured' | 'failed';
  amountPaise: number;
  method: string | null;
  capturedAt: Date | null;
  errorCode: string | null;
  errorDescription: string | null;
}

export interface ProviderRefund {
  refundId: string;
  paymentId: string;
  amountPaise: number;
  status: 'pending' | 'processed' | 'failed';
}

/**
 * The payment gateway behind one interface (docs/PHASE5_CONTRACT.md, decision 6). `FakePaymentProvider` is dev/test only,
 * `RazorpayProvider` is the real one. Cashfree could implement it later.
 * Amounts are integer paise.
 */
export interface PaymentProvider {
  readonly name: PaymentProviderName;
  /** The public key the browser checkout needs (returned with the order). */
  readonly keyId: string;
  /** `receipt` is the booking id, so a retry can be matched to its booking at the provider. */
  createOrder(input: {
    receipt: string;
    amountPaise: number;
    currency: 'INR';
    notes?: Record<string, string>;
  }): Promise<ProviderOrder>;
  fetchPayment(paymentId: string): Promise<ProviderPayment>;
  /** Checkout callback signature over `orderId|paymentId`, compared in constant time. */
  verifySignature(input: { orderId: string; paymentId: string; signature: string }): boolean;
  /** HMAC of the RAW webhook body, compared in constant time. */
  verifyWebhook(rawBody: Buffer, signature: string): boolean;
  /** `idempotencyKey` is the refund row id: a retry never refunds twice. */
  refund(input: {
    paymentId: string;
    amountPaise: number;
    idempotencyKey: string;
    notes?: Record<string, string>;
  }): Promise<ProviderRefund>;
  fetchRefund(refundId: string): Promise<ProviderRefund>;
  listPayments(range: { from: Date; to: Date }): Promise<ProviderPayment[]>;
}

/** Used when PAYMENTS_PROVIDER=razorpay but the keys are missing (dev). Staging/prod validation refuses to boot that way. */
export class NotConfiguredPaymentProvider implements PaymentProvider {
  readonly name = 'razorpay' as const;
  readonly keyId = '';

  createOrder(): Promise<ProviderOrder> {
    return Promise.reject(paymentsNotConfigured());
  }
  fetchPayment(): Promise<ProviderPayment> {
    return Promise.reject(paymentsNotConfigured());
  }
  verifySignature(): boolean {
    throw paymentsNotConfigured();
  }
  verifyWebhook(): boolean {
    throw paymentsNotConfigured();
  }
  refund(): Promise<ProviderRefund> {
    return Promise.reject(paymentsNotConfigured());
  }
  fetchRefund(): Promise<ProviderRefund> {
    return Promise.reject(paymentsNotConfigured());
  }
  listPayments(): Promise<ProviderPayment[]> {
    return Promise.reject(paymentsNotConfigured());
  }
}
