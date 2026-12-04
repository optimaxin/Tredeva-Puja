import { PayoutAmbiguousError, PayoutRejectedError } from '../errors.js';
import type {
  CreatePayoutInput,
  PayoutProvider,
  ProviderPayout,
  ProviderPayoutStatus,
} from './payout-provider.js';

export interface RazorpayXOptions {
  keyId: string;
  keySecret: string;
  /** The RazorpayX debit account number (`RAZORPAYX_ACCOUNT_NUMBER`; not the beneficiary's). */
  accountNumber: string;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

const DEFAULT_BASE = 'https://api.razorpay.com/v1';

interface RzpPayout {
  id: string;
  status?: string;
  amount?: number;
  utr?: string | null;
  reference_id?: string | null;
  status_details?: { description?: string | null; reason?: string | null } | null;
  failure_reason?: string | null;
}

/**
 * Razorpay status -> ours. `pending` (approval workflow) is treated as `queued`; `rejected` / `cancelled` as `failed`.
 * Unknown text -> `queued` (never invents a success).
 */
export function mapPayoutStatus(raw: string | undefined | null): ProviderPayoutStatus {
  switch (raw) {
    case 'processing':
    case 'initiated':
      return 'processing';
    case 'processed':
      return 'processed';
    case 'failed':
    case 'rejected':
    case 'cancelled':
      return 'failed';
    case 'reversed':
      return 'reversed';
    default:
      return 'queued';
  }
}

/** Provider text is shown to admins: trimmed, long digit runs masked (account numbers, UTR-like strings). */
export const cleanProviderText = (text: string): string =>
  text.replace(/\d{6,}/g, '***').slice(0, 200);

export function toProviderPayout(p: RzpPayout): ProviderPayout {
  const reason =
    p.status_details?.description ?? p.status_details?.reason ?? p.failure_reason ?? null;
  return {
    payoutId: p.id,
    status: mapPayoutStatus(p.status),
    amountPaise: p.amount ?? 0,
    utr: p.utr ?? null,
    failureReason: reason ? cleanProviderText(reason) : null,
    reference: p.reference_id ?? null,
  };
}

/** UNVERIFIED: IMPS ceiling (Rs 5,00,000 per the bank rails; we stay at Rs 2,00,000) and that NEFT is enabled on the account. */
export const payoutMode = (amountPaise: number): 'IMPS' | 'NEFT' =>
  amountPaise <= 20_000_000 ? 'IMPS' : 'NEFT';

/** Narration: <= 30 chars, a-z A-Z 0-9 and space only (docs); key text in the first 9 chars. */
export const NARRATION = 'Tredeva payout';

/**
 * RazorpayX Payouts over REST with plain `fetch` and Basic auth.
 *
 * Read from razorpay.com/docs/api/x/payouts/create and /fund-accounts/create/bank-account on 2026-12-04.
 * VERIFIED against the docs: `POST /v1/payouts` body `{account_number, fund_account_id, amount (paise, min 100), currency INR,
 * mode (NEFT|RTGS|IMPS, upper case), purpose, queue_if_low_balance (default false), reference_id (<= 40 chars), narration
 * (<= 30 chars, alphanumeric + space), notes}`; header `X-Payout-Idempotency`; statuses queued, pending, rejected, processing,
 * processed, cancelled, reversed, failed; `status_details{description, source, reason}`; `POST /v1/fund_accounts` body
 * `{contact_id, account_type: 'bank_account', bank_account{name (3..120), ifsc (11), account_number (5..35)}}` and an identical
 * fund account is returned instead of a duplicate.
 * VERIFIED LIVE against the Razorpay test API (rzp_test_ keys, 2026-12-04, synthetic data): `POST /v1/contacts` with
 * `{name, type: 'vendor', reference_id}` -> 201 and a repeat with the same reference_id -> 200 with the SAME contact id (so a
 * retry leaves no orphan contact); `POST /v1/fund_accounts` -> 201, an identical repeat -> 200 with the same `fa_` id, response
 * carries `bank_account.bank_name` resolved from the IFSC; `account_number` is REQUIRED on `POST /v1/payouts` and `GET /v1/payouts`
 * (400 BAD_REQUEST_ERROR, field account_number, reason input_validation_failed) and an unknown X account number gives 400
 * "The RazorpayX Account number is invalid."; the `X-Payout-Idempotency` header is honoured and RECORDS the first request body
 * even when it was refused with a 400: replaying the key with a different body -> 400 "Different request body sent for the
 * same Idempotency Header" (no error code), so a definitive refusal burns the key (we bump `key_seq` on admin retry, which is
 * why a retry after a 4xx must use a NEW key); an unknown payout id -> 404 with a body of `{message}` and no `error` object
 * (we map it to `HTTP_404`). Docs (razorpay.com/docs/webhooks/payloads/x/): events payout.pending|rejected|queued|initiated|
 * processed|updated|reversed|failed|downtime.started|downtime.resolved (there is NO `payout.processing` event; we keep the
 * case as a harmless alias); payout entity carries `status`, `utr`, `mode`, `status_details{description, source, reason}`;
 * the sample entities do not show `reference_id`, so matching uses the payout id first. Docs (payout idempotency page): the key
 * is mandatory on every `POST /v1/payouts` since 15 Mar 2025, the first response is stored and replayed, use the same key until
 * `processed` or `failed`, a new key after `failed`; do not use a new key while `processing`.
 * UNVERIFIED (needs an activated RazorpayX account number, so no payout could be created): the live success response of
 * `POST /v1/payouts` (status text on creation, `utr` presence); that replaying a key with an IDENTICAL body returns the original
 * payout; key length/format/expiry (docs silent); whether RazorpayX webhooks use the same `X-Razorpay-Signature` HMAC and the
 * same secret as the payments webhook (docs say the signature is HMAC-SHA256 of the raw body with the webhook secret and event
 * id header `x-razorpay-event-id`; whether the X dashboard has its own secret is not stated; we reuse `RAZORPAY_WEBHOOK_SECRET`);
 * the IMPS/NEFT mode split and that NEFT is enabled on the account; that every 4xx means "nothing created";
 * `fetch by reference_id` (not used: we fetch by id); the `payout.downtime.*` events (ignored by the processor).
 * A 4xx answer is a definitive refusal (PayoutRejectedError); network errors, timeouts, 429 and 5xx are ambiguous
 * (PayoutAmbiguousError): the caller retries with the SAME idempotency key. Creates are never retried inside this class.
 * The key secret and the account number never appear in a log or an error.
 */
export class RazorpayXPayoutProvider implements PayoutProvider {
  readonly name = 'razorpay' as const;
  private readonly auth: string;
  private readonly accountNumber: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(opts: RazorpayXOptions) {
    this.auth = `Basic ${Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64')}`;
    this.accountNumber = opts.accountNumber;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE).replace(/\/$/, '');
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  async createPayout(input: CreatePayoutInput): Promise<ProviderPayout> {
    const contact = await this.call<{ id: string }>('POST', '/contacts', {
      name: input.account.holder.slice(0, 50),
      type: 'vendor',
      reference_id: input.reference.slice(0, 40),
    });
    const fund = await this.call<{ id: string }>('POST', '/fund_accounts', {
      contact_id: contact.id,
      account_type: 'bank_account',
      bank_account: {
        name: input.account.holder,
        ifsc: input.account.ifsc,
        account_number: input.account.accountNumber,
      },
    });
    const p = await this.call<RzpPayout>(
      'POST',
      '/payouts',
      {
        account_number: this.accountNumber,
        fund_account_id: fund.id,
        amount: input.amountPaise,
        currency: 'INR',
        mode: payoutMode(input.amountPaise),
        purpose: 'payout',
        queue_if_low_balance: false,
        reference_id: input.reference.slice(0, 40),
        narration: NARRATION,
      },
      { 'X-Payout-Idempotency': input.idempotencyKey },
    );
    return toProviderPayout(p);
  }

  async fetchPayout(payoutId: string): Promise<ProviderPayout> {
    return toProviderPayout(
      await this.call<RzpPayout>('GET', `/payouts/${encodeURIComponent(payoutId)}`),
    );
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: this.auth,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...extra,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new PayoutAmbiguousError();
    }
    if (res.status === 429 || res.status >= 500) throw new PayoutAmbiguousError();
    const json = (await res.json().catch(() => ({}))) as T & {
      error?: { code?: string; description?: string };
    };
    if (res.ok) return json;
    throw new PayoutRejectedError(
      (json.error?.code ?? `HTTP_${res.status}`).slice(0, 80),
      cleanProviderText(json.error?.description ?? 'rejected'),
    );
  }
}
