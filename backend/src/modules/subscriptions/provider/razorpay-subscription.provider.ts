import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { SubscriptionPeriod } from '../../../db/schema/subscriptions.js';
import { subscriptionProviderError, subscriptionProviderUnavailable } from '../errors.js';
import {
  mapProviderStatus,
  type ProviderPlan,
  type ProviderSubscription,
  type SubscriptionProvider,
} from './subscription-provider.js';

export interface RazorpaySubscriptionOptions {
  keyId: string;
  keySecret: string;
  /** Test seam; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  /** Extra attempts for GET on network errors, 429 and 5xx. Creates and cancels are never retried blindly. */
  retries?: number;
  /** Test seam so retries do not wait. */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_BASE = 'https://api.razorpay.com/v1';

interface RzpError {
  error?: { code?: string; description?: string };
}
interface RzpPlan {
  id: string;
  period?: string;
  interval?: number;
  item?: { amount?: number; currency?: string };
}
interface RzpSubscription {
  id: string;
  plan_id?: string | null;
  status?: string;
  current_start?: number | null;
  current_end?: number | null;
  charge_at?: number | null;
  start_at?: number | null;
  end_at?: number | null;
  ended_at?: number | null;
  expire_by?: number | null;
  total_count?: number | null;
  paid_count?: number | null;
  remaining_count?: number | null;
  has_scheduled_changes?: boolean;
}

const date = (v: number | null | undefined): Date | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? new Date(v * 1000) : null;
const count = (v: number | null | undefined): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;

/** Razorpay subscription entity (REST response or webhook `payload.subscription.entity`) -> ours. */
export function toProviderSubscription(s: RzpSubscription): ProviderSubscription {
  const raw = s.status ?? '';
  return {
    subscriptionId: s.id,
    planId: s.plan_id ?? null,
    status: mapProviderStatus(raw),
    rawStatus: raw.slice(0, 40),
    currentStart: date(s.current_start),
    currentEnd: date(s.current_end),
    chargeAt: date(s.charge_at),
    startAt: date(s.start_at),
    endAt: date(s.end_at),
    endedAt: date(s.ended_at),
    expireBy: date(s.expire_by),
    totalCount: count(s.total_count),
    paidCount: count(s.paid_count),
    remainingCount: count(s.remaining_count),
    hasScheduledChanges: s.has_scheduled_changes === true,
  };
}

const toPlan = (p: RzpPlan): ProviderPlan => ({
  planId: p.id,
  // `quarterly` exists at Razorpay but is not a plan we sell.
  period: p.period === 'monthly' || p.period === 'yearly' ? p.period : null,
  interval: p.interval ?? 1,
  amountPaise: p.item?.amount ?? 0,
  currency: p.item?.currency ?? 'INR',
});

/** Provider text is shown to admins: trimmed, and any long digit run is masked. */
const clean = (text: string): string => text.replace(/\d{6,}/g, '***').slice(0, 200);

/**
 * Razorpay Subscriptions over its REST API with plain `fetch` and Basic auth (same transport rules as `RazorpayProvider`
 * and `RazorpayRouteProvider`): 10 s timeout, GET retried on network errors / 429 / 5xx, creates and cancels NEVER retried
 * blindly (not idempotent at Razorpay). The key secret never appears in a log or an error: 4xx answers become
 * SUBSCRIPTION_PROVIDER_ERROR with a short code and a trimmed, digit-masked description.
 *
 * Endpoints (read from razorpay.com/docs/api/payments/subscriptions on 2026-11-29): POST /v1/plans, GET /v1/plans/:id,
 * POST /v1/subscriptions, GET /v1/subscriptions/:id, POST /v1/subscriptions/:id/cancel.
 *
 * VERIFIED against the docs: plan body `{period, interval, item{name, amount, currency, description}, notes}`; subscription
 * body `{plan_id, total_count, quantity, customer_notify, start_at, expire_by, addons, offer_id, notes}`; cancel body
 * `{cancel_at_cycle_end}` (false = now, true = at the end of the current cycle; true fails for created/authenticated and in the
 * final cycle); statuses created, authenticated, active, pending, halted, cancelled, completed, expired (paused in events).
 * UNVERIFIED (no live account here): that `expire_by` has a minimum lead time (we send 24 h), that `customer_notify` as a boolean
 * is accepted (docs also show 1/0), the exact response of a cycle-end cancel (we do not rely on it: the next webhook / fetch
 * decides) and the field `has_scheduled_changes` as the signal of a pending cycle-end cancel (docs list both
 * `change_scheduled_at` and `schedule_change_at`).
 */
export class RazorpaySubscriptionProvider implements SubscriptionProvider {
  readonly name = 'razorpay' as const;
  readonly keyId: string;
  private readonly keySecret: string;
  private readonly auth: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: RazorpaySubscriptionOptions) {
    this.keyId = opts.keyId;
    this.keySecret = opts.keySecret;
    this.auth = `Basic ${Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64')}`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE).replace(/\/$/, '');
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.retries = opts.retries ?? 2;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async createPlan(input: {
    code: string;
    name: string;
    period: SubscriptionPeriod;
    amountPaise: number;
    currency: 'INR';
  }): Promise<ProviderPlan> {
    const p = await this.call<RzpPlan>('POST', '/plans', {
      body: {
        period: input.period,
        interval: 1,
        item: { name: input.name, amount: input.amountPaise, currency: input.currency },
        notes: { code: input.code },
      },
      retry: false,
    });
    return toPlan(p);
  }

  async fetchPlan(planId: string): Promise<ProviderPlan> {
    return toPlan(await this.call<RzpPlan>('GET', `/plans/${encodeURIComponent(planId)}`));
  }

  async createSubscription(input: {
    planId: string;
    totalCount: number;
    customerNotify: boolean;
    expireBy?: Date;
    notes?: Record<string, string>;
  }): Promise<ProviderSubscription> {
    const s = await this.call<RzpSubscription>('POST', '/subscriptions', {
      body: {
        plan_id: input.planId,
        total_count: input.totalCount,
        quantity: 1,
        customer_notify: input.customerNotify,
        ...(input.expireBy ? { expire_by: Math.floor(input.expireBy.getTime() / 1000) } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
      },
      retry: false,
    });
    return toProviderSubscription(s);
  }

  async fetchSubscription(subscriptionId: string): Promise<ProviderSubscription> {
    return toProviderSubscription(
      await this.call<RzpSubscription>(
        'GET',
        `/subscriptions/${encodeURIComponent(subscriptionId)}`,
      ),
    );
  }

  async cancelSubscription(
    subscriptionId: string,
    opts: { atCycleEnd: boolean },
  ): Promise<ProviderSubscription> {
    try {
      const s = await this.call<RzpSubscription>(
        'POST',
        `/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
        { body: { cancel_at_cycle_end: opts.atCycleEnd }, retry: false },
      );
      return toProviderSubscription(s);
    } catch (err) {
      if (!(err instanceof AmbiguousSubscriptionError)) throw err;
      // The request may have reached Razorpay: look before anything is retried (a second cancel would fail loudly anyway).
      const after = await this.fetchSubscription(subscriptionId);
      if (after.status === 'cancelled' || (opts.atCycleEnd && after.hasScheduledChanges)) {
        return after;
      }
      throw err;
    }
  }

  verifyCheckoutSignature(input: {
    paymentId: string;
    subscriptionId: string;
    signature: string;
  }): boolean {
    const expected = createHmac('sha256', this.keySecret)
      .update(`${input.paymentId}|${input.subscriptionId}`)
      .digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(input.signature);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  // ------------------------------------------------------------------ transport
  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    opts: { body?: unknown; retry?: boolean } = {},
  ): Promise<T> {
    const retry = opts.retry ?? method === 'GET';
    const attempts = retry ? this.retries + 1 : 1;
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await this.sleep(200 * 2 ** (i - 1));
      try {
        return await this.once<T>(method, path, opts.body);
      } catch (err) {
        last = err;
        if (!(err instanceof AmbiguousSubscriptionError)) throw err;
      }
    }
    throw last;
  }

  private async once<T>(method: string, path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: this.auth,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // Network failure or timeout: the request may or may not have reached Razorpay. Nothing of it is kept.
      throw new AmbiguousSubscriptionError();
    }
    if (res.status === 429 || res.status >= 500) throw new AmbiguousSubscriptionError();
    const json = (await res.json().catch(() => ({}))) as T & RzpError;
    if (res.ok) return json;
    // 401/403 mean OUR keys are wrong: an operator problem; say nothing more.
    if (res.status === 401 || res.status === 403)
      return Promise.reject(subscriptionProviderError('AUTH_FAILED', ''));
    return Promise.reject(
      subscriptionProviderError(
        json.error?.code ?? `HTTP_${res.status}`,
        clean(json.error?.description ?? ''),
      ),
    );
  }
}

/** Network error, timeout, 429 or 5xx: safe to retry only when the call is idempotent. */
export class AmbiguousSubscriptionError extends HttpException {
  constructor() {
    super(subscriptionProviderUnavailable().getResponse(), 503);
  }
}
