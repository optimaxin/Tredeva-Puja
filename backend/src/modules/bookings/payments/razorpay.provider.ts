import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { paymentNotFound, paymentProviderError, paymentProviderUnavailable } from '../errors.js';
import type {
  OrderTransferInput,
  PaymentProvider,
  ProviderOrder,
  ProviderPayment,
  ProviderRefund,
} from './payment-provider.js';

export interface RazorpayOptions {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  /** Test seam; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  /** Extra attempts for GET and idempotent calls on network errors, 429 and 5xx. */
  retries?: number;
  /** Test seam so retries do not wait. */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_BASE = 'https://api.razorpay.com/v1';
const PAGE_SIZE = 100;
/** Hard stop so a runaway window cannot loop forever (100 x 100 = 10 000 payments). */
const MAX_PAGES = 100;

interface RzpError {
  error?: { code?: string; description?: string };
}
interface RzpOrder {
  id: string;
  amount: number;
  currency: string;
  receipt?: string | null;
  status?: string;
  transfers?: { id?: string | null; recipient?: string; amount?: number }[];
}
interface RzpPayment {
  id: string;
  order_id: string | null;
  status: string;
  amount: number;
  method?: string | null;
  created_at?: number;
  error_code?: string | null;
  error_description?: string | null;
}
interface RzpRefund {
  id: string;
  payment_id: string;
  amount: number;
  status: string;
}
interface RzpCollection<T> {
  items?: T[];
}

const hmacHex = (secret: string, data: string | Buffer) =>
  createHmac('sha256', secret).update(data).digest('hex');

/** Constant-time string compare (lengths of two hex digests are not secret). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const toPayment = (p: RzpPayment): ProviderPayment => {
  // `refunded` / `partially refunded` payments were captured first.
  const status =
    p.status === 'refunded' || p.status === 'captured'
      ? 'captured'
      : p.status === 'authorized' || p.status === 'failed'
        ? p.status
        : 'created';
  return {
    paymentId: p.id,
    orderId: p.order_id ?? '',
    status,
    amountPaise: p.amount,
    method: p.method ?? null,
    capturedAt: status === 'captured' && p.created_at ? new Date(p.created_at * 1000) : null,
    errorCode: p.error_code ?? null,
    errorDescription: p.error_description ?? null,
  };
};

const toRefund = (r: RzpRefund): ProviderRefund => ({
  refundId: r.id,
  paymentId: r.payment_id,
  amountPaise: r.amount,
  status: r.status === 'processed' ? 'processed' : r.status === 'failed' ? 'failed' : 'pending',
});

/**
 * Razorpay over its REST API with plain `fetch` and Basic auth. No SDK: it would add a dependency for seven
 * endpoints, hide timeouts and retries, and make the mocked-fetch tests impossible.
 *
 * Retry rules: GET calls and the refund call (idempotent through the refund id) retry on network errors, timeouts,
 * 429 and 5xx. `createOrder` is NOT idempotent at Razorpay, so it is never replayed: after an ambiguous failure it
 * looks the order up by `receipt` (the booking id) once and reuses it if the amount matches.
 * Secrets are never logged and never put in an error message. 4xx answers become domain errors.
 */
export class RazorpayProvider implements PaymentProvider {
  readonly name = 'razorpay' as const;
  readonly keyId: string;
  private readonly auth: string;
  private readonly webhookSecret: string;
  private readonly keySecret: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: RazorpayOptions) {
    this.keyId = opts.keyId;
    this.keySecret = opts.keySecret;
    this.webhookSecret = opts.webhookSecret;
    this.auth = `Basic ${Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64')}`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE).replace(/\/$/, '');
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.retries = opts.retries ?? 2;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  // ------------------------------------------------------------------ signatures
  verifySignature(input: { orderId: string; paymentId: string; signature: string }): boolean {
    return safeEqual(
      hmacHex(this.keySecret, `${input.orderId}|${input.paymentId}`),
      input.signature,
    );
  }

  verifyWebhook(rawBody: Buffer, signature: string): boolean {
    return safeEqual(hmacHex(this.webhookSecret, rawBody), signature);
  }

  // ------------------------------------------------------------------ orders
  async createOrder(input: {
    receipt: string;
    amountPaise: number;
    currency: 'INR';
    notes?: Record<string, string>;
    transfers?: OrderTransferInput[];
  }): Promise<ProviderOrder> {
    const body = {
      amount: input.amountPaise,
      currency: input.currency,
      receipt: input.receipt,
      notes: input.notes ?? {},
      // Razorpay Route: `transfers[]` on the order. Only sent when asked for, so the Phase 5 body is unchanged.
      ...(input.transfers && input.transfers.length > 0
        ? {
            transfers: input.transfers.map((t) => ({
              account: t.account,
              amount: t.amountPaise,
              currency: 'INR',
              notes: t.notes ?? {},
              ...(t.onHold !== undefined ? { on_hold: t.onHold } : {}),
            })),
          }
        : {}),
    };
    try {
      const o = await this.call<RzpOrder>('POST', '/orders', { body, retry: false });
      if (input.transfers && o.transfers && o.transfers.length !== input.transfers.length) {
        throw paymentProviderError(
          'ORDER_SPLIT_MISMATCH',
          'the gateway created a different number of transfers',
        );
      }
      return {
        orderId: o.id,
        amountPaise: o.amount,
        currency: 'INR',
        ...(input.transfers && input.transfers.length > 0
          ? {
              // What the gateway reports back (falling back to what we asked for when it omits a field), so a gateway that
              // created another split is visible to the caller.
              transfers: input.transfers.map((t, i) => ({
                transferId: o.transfers?.[i]?.id ?? null,
                account: o.transfers?.[i]?.recipient ?? t.account,
                amountPaise: o.transfers?.[i]?.amount ?? t.amountPaise,
              })),
            }
          : {}),
      };
    } catch (err) {
      if (!isAmbiguous(err)) throw err;
      const found = await this.findOrderByReceipt(
        input.receipt,
        input.amountPaise,
        input.transfers,
      );
      if (found) return found;
      throw err;
    }
  }

  /** One recovery lookup after an ambiguous create failure: an unpaid order for this receipt and amount. */
  private async findOrderByReceipt(
    receipt: string,
    amountPaise: number,
    transfers?: OrderTransferInput[],
  ): Promise<ProviderOrder | null> {
    const q = new URLSearchParams({ receipt, count: '10' });
    const res = await this.call<RzpCollection<RzpOrder>>('GET', `/orders?${q.toString()}`);
    // A recovered order must carry exactly the split we asked for: never reuse one that would send money elsewhere.
    const sameSplit = (o: RzpOrder): boolean =>
      !transfers ||
      transfers.length === 0 ||
      (o.transfers?.length === transfers.length &&
        transfers.every(
          (t, i) =>
            o.transfers?.[i]?.recipient === t.account && o.transfers[i]?.amount === t.amountPaise,
        ));
    const match = (res.items ?? []).find(
      (o) =>
        o.receipt === receipt && o.amount === amountPaise && o.status === 'created' && sameSplit(o),
    );
    if (!match) return null;
    return {
      orderId: match.id,
      amountPaise: match.amount,
      currency: 'INR',
      ...(transfers && transfers.length > 0
        ? {
            transfers: transfers.map((t, i) => ({
              transferId: match.transfers?.[i]?.id ?? null,
              account: t.account,
              amountPaise: t.amountPaise,
            })),
          }
        : {}),
    };
  }

  /** Not on the PaymentProvider interface: used by the reconciliation job to read an order's state. */
  async fetchOrder(
    orderId: string,
  ): Promise<{ orderId: string; amountPaise: number; status: string }> {
    const o = await this.call<RzpOrder>('GET', `/orders/${encodeURIComponent(orderId)}`);
    return { orderId: o.id, amountPaise: o.amount, status: o.status ?? 'unknown' };
  }

  // ------------------------------------------------------------------ payments
  async fetchPayment(paymentId: string): Promise<ProviderPayment> {
    return toPayment(
      await this.call<RzpPayment>('GET', `/payments/${encodeURIComponent(paymentId)}`),
    );
  }

  /** Payments created in [from, to), paged 100 at a time (Razorpay filters by creation time, in seconds). */
  async listPayments(range: { from: Date; to: Date }): Promise<ProviderPayment[]> {
    const out: ProviderPayment[] = [];
    const from = Math.floor(range.from.getTime() / 1000);
    // Razorpay's `to` is inclusive: stop one second earlier to keep [from, to).
    const to = Math.floor(range.to.getTime() / 1000) - 1;
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = new URLSearchParams({
        from: String(from),
        to: String(to),
        count: String(PAGE_SIZE),
        skip: String(page * PAGE_SIZE),
      });
      const res = await this.call<RzpCollection<RzpPayment>>('GET', `/payments?${q.toString()}`);
      const items = res.items ?? [];
      out.push(...items.map(toPayment));
      if (items.length < PAGE_SIZE) return out;
    }
    throw paymentProviderError('PAGINATION_LIMIT', 'too many payments in the window');
  }

  // ------------------------------------------------------------------ refunds
  async refund(input: {
    paymentId: string;
    amountPaise: number;
    idempotencyKey: string;
    notes?: Record<string, string>;
  }): Promise<ProviderRefund> {
    const r = await this.call<RzpRefund>(
      'POST',
      `/payments/${encodeURIComponent(input.paymentId)}/refund`,
      {
        body: {
          amount: input.amountPaise,
          speed: 'normal',
          receipt: input.idempotencyKey,
          notes: input.notes ?? {},
        },
        headers: { 'X-Refund-Idempotency': input.idempotencyKey },
        retry: true,
      },
    );
    return toRefund(r);
  }

  async fetchRefund(refundId: string): Promise<ProviderRefund> {
    return toRefund(await this.call<RzpRefund>('GET', `/refunds/${encodeURIComponent(refundId)}`));
  }

  // ------------------------------------------------------------------ transport
  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    opts: { body?: unknown; headers?: Record<string, string>; retry?: boolean } = {},
  ): Promise<T> {
    const retry = opts.retry ?? method === 'GET';
    const attempts = retry ? this.retries + 1 : 1;
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await this.sleep(200 * 2 ** (i - 1));
      try {
        return await this.once<T>(method, path, opts);
      } catch (err) {
        last = err;
        if (!isAmbiguous(err)) throw err;
      }
    }
    throw last;
  }

  private async once<T>(
    method: 'GET' | 'POST',
    path: string,
    opts: { body?: unknown; headers?: Record<string, string> },
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: this.auth,
          Accept: 'application/json',
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...opts.headers,
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // Network failure or timeout: the request may or may not have reached Razorpay.
      throw new AmbiguousProviderError();
    }
    if (res.status === 429 || res.status >= 500) throw new AmbiguousProviderError();
    const json = (await res.json().catch(() => ({}))) as T & RzpError;
    if (res.ok) return json;
    throw mapClientError(res.status, json);
  }
}

/** Network error, timeout, 429 or 5xx: safe to retry only when the call is idempotent. */
class AmbiguousProviderError extends HttpException {
  constructor() {
    super(paymentProviderUnavailable().getResponse(), 503);
  }
}

const isAmbiguous = (err: unknown): boolean => err instanceof AmbiguousProviderError;

function mapClientError(status: number, json: RzpError): HttpException {
  const code = json.error?.code ?? `HTTP_${status}`;
  const description = json.error?.description ?? '';
  if (status === 404) return paymentNotFound();
  // 401/403 mean OUR keys are wrong: an operator problem, not something the customer can fix.
  if (status === 401 || status === 403) return paymentProviderError('AUTH_FAILED', '');
  return paymentProviderError(code, description);
}
