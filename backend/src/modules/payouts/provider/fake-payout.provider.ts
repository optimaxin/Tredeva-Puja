import { randomUUID } from 'node:crypto';
import { PayoutRejectedError } from '../errors.js';
import type {
  CreatePayoutInput,
  PayoutProvider,
  ProviderPayout,
  ProviderPayoutStatus,
} from './payout-provider.js';

/** Dev/test payout gateway: in-process, idempotent on the key, status driven by `settle`. No money behind it. */
export class FakePayoutProvider implements PayoutProvider {
  readonly name = 'fake' as const;
  readonly byKey = new Map<string, ProviderPayout>();
  readonly byId = new Map<string, ProviderPayout>();
  /** How many real creations happened (idempotent replays do not count). */
  creations = 0;
  /** Calls including replays. */
  calls = 0;
  /** Set to make the next create throw (once). */
  failNext: Error | null = null;
  /** Status a new payout starts with. */
  initialStatus: ProviderPayoutStatus = 'queued';
  /** The last plaintext account seen (tests assert it is decrypted only here). */
  lastAccount: CreatePayoutInput['account'] | null = null;

  createPayout(input: CreatePayoutInput): Promise<ProviderPayout> {
    this.calls++;
    this.lastAccount = input.account;
    const existing = this.byKey.get(input.idempotencyKey);
    if (existing) return Promise.resolve({ ...existing });
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      return Promise.reject(e);
    }
    if (input.amountPaise < 100) {
      return Promise.reject(new PayoutRejectedError('BAD_REQUEST_ERROR', 'amount below minimum'));
    }
    const p: ProviderPayout = {
      payoutId: `pout_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      status: this.initialStatus,
      amountPaise: input.amountPaise,
      utr: null,
      failureReason: null,
      reference: input.reference,
    };
    this.creations++;
    this.byKey.set(input.idempotencyKey, p);
    this.byId.set(p.payoutId, p);
    return Promise.resolve({ ...p });
  }

  fetchPayout(payoutId: string): Promise<ProviderPayout> {
    const p = this.byId.get(payoutId);
    if (!p) return Promise.reject(new PayoutRejectedError('NOT_FOUND', 'no such payout'));
    return Promise.resolve({ ...p });
  }

  /** Test helper: moves a payout and returns the webhook-style entity. */
  settle(payoutId: string, status: ProviderPayoutStatus, failureReason: string | null = null) {
    const p = this.byId.get(payoutId);
    if (!p) throw new Error('unknown fake payout');
    p.status = status;
    if (status === 'processed') p.utr = `UTR${p.payoutId.slice(-8).toUpperCase()}`;
    p.failureReason = failureReason;
    return p;
  }
}
