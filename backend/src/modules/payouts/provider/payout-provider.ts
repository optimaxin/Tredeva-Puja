import { payoutsNotConfigured } from '../errors.js';
import type { PayoutProviderName } from '../constants.js';

export const PAYOUT_PROVIDER = Symbol('PAYOUT_PROVIDER');

export type ProviderPayoutStatus = 'queued' | 'processing' | 'processed' | 'failed' | 'reversed';

export interface ProviderPayout {
  payoutId: string;
  status: ProviderPayoutStatus;
  amountPaise: number;
  utr: string | null;
  /** Short, digit-masked provider text; never an account number. */
  failureReason: string | null;
  /** Our `reference_id` echoed back (the `payouts.id`). */
  reference: string | null;
}

export interface CreatePayoutInput {
  /** `payouts.id` (and `<id>-r<n>` after an admin retry of a failed one): a retry never pays twice. */
  idempotencyKey: string;
  amountPaise: number;
  /** Plaintext account number: decrypted only for this call, never logged. */
  account: { holder: string; accountNumber: string; ifsc: string };
  /** The `payouts.id`. */
  reference: string;
  narration: string;
}

/**
 * The payout gateway behind one interface (Phase 9b), like `PaymentProvider`. `FakePayoutProvider` is dev/test only,
 * `RazorpayXPayoutProvider` is the real one. Errors: `PayoutRejectedError` (definitive, nothing created) and
 * `PayoutAmbiguousError` (retry with the same key).
 */
export interface PayoutProvider {
  readonly name: PayoutProviderName;
  createPayout(input: CreatePayoutInput): Promise<ProviderPayout>;
  fetchPayout(payoutId: string): Promise<ProviderPayout>;
}

/** PAYOUTS_PROVIDER=razorpay without keys (dev only: staging/prod validation refuses to boot that way). */
export class NotConfiguredPayoutProvider implements PayoutProvider {
  readonly name = 'razorpay' as const;
  createPayout(): Promise<ProviderPayout> {
    return Promise.reject(payoutsNotConfigured());
  }
  fetchPayout(): Promise<ProviderPayout> {
    return Promise.reject(payoutsNotConfigured());
  }
}
