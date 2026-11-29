import { HttpException } from '@nestjs/common';
import { linkedAccountError, routeUnavailable } from '../errors.js';
import {
  mapLinkedAccountStatus,
  type LinkedAccountInput,
  type LinkedAccountSnapshot,
  type ReversalResult,
  type RouteProvider,
  type RouteTransfer,
  type RouteTransferStatus,
  type SettlementInput,
  type StakeholderInput,
} from './route-provider.js';

export interface RazorpayRouteOptions {
  keyId: string;
  keySecret: string;
  /** Test seam; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /** Host root (the provider adds `/v1` or `/v2`). */
  baseUrl?: string;
  timeoutMs?: number;
  /** Extra attempts for GET (and the idempotent PATCH) on network errors, 429 and 5xx. */
  retries?: number;
  /** Test seam so retries do not wait. */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_BASE = 'https://api.razorpay.com';

interface RzpError {
  error?: { code?: string; description?: string };
}
interface RzpAccount {
  id: string;
  status?: string;
}
interface RzpProduct {
  id?: string;
  activation_status?: string;
  requirements?: { field_reference?: string; status?: string }[];
}
interface RzpTransfer {
  id: string;
  source?: string;
  recipient?: string;
  amount: number;
  amount_reversed?: number;
  /** The field table says `transfer_status`, the samples say `status`: both are read. */
  status?: string;
  transfer_status?: string;
  settlement_status?: string | null;
  error?: { code?: string; description?: string } | string | null;
}
interface RzpReversal {
  id?: string;
}

const TRANSFER_STATUSES: readonly RouteTransferStatus[] = [
  'created',
  'pending',
  'processed',
  'failed',
  'reversed',
  'partially_reversed',
];

const toTransfer = (t: RzpTransfer): RouteTransfer => {
  const raw = t.status ?? t.transfer_status ?? 'created';
  const err = typeof t.error === 'object' && t.error !== null ? t.error : null;
  return {
    transferId: t.id,
    source: t.source ?? '',
    recipient: t.recipient ?? '',
    amountPaise: t.amount,
    amountReversedPaise: t.amount_reversed ?? 0,
    status: (TRANSFER_STATUSES as readonly string[]).includes(raw)
      ? (raw as RouteTransferStatus)
      : 'pending',
    settlementStatus: t.settlement_status ?? null,
    errorCode: err?.code ?? null,
    errorDescription: err?.description ? clean(err.description) : null,
  };
};

/** Provider text is shown to admins: trimmed, and any long digit run (an account number echoed back) is masked. */
const clean = (text: string): string => text.replace(/\d{6,}/g, '***').slice(0, 200);

/**
 * Razorpay Route over its REST API with plain `fetch` and Basic auth (same transport rules as `RazorpayProvider`):
 * 10 s timeout, 2 retries for GET and for the idempotent PATCH, NEVER a retry for a create (they are not idempotent at
 * Razorpay). Secrets and bank numbers are never logged and never put in an error: 4xx answers become
 * LINKED_ACCOUNT_ERROR with a short code and a trimmed, digit-masked description.
 *
 * Endpoints (checked against razorpay.com/docs/api/payments/route, see the Phase 7a notes in docs/PHASE7_CONTRACT.md):
 * POST /v2/accounts, POST /v2/accounts/:id/stakeholders, POST /v2/accounts/:id/products,
 * PATCH /v2/accounts/:id/products/:pid, GET /v2/accounts/:id, GET /v2/accounts/:id/products/:pid,
 * GET /v1/payments/:id/transfers, GET /v1/transfers/:id, POST /v1/transfers/:id/reversals.
 *
 * Transfer reversals have no documented idempotency header, so `reverseTransfer` is idempotent by READING the transfer:
 * `amountPaise` is the target total reversed; what is already reversed is subtracted, and after an ambiguous failure the
 * transfer is read again before anything is retried.
 */
export class RazorpayRouteProvider implements RouteProvider {
  readonly name = 'razorpay' as const;
  private readonly auth: string;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: RazorpayRouteOptions) {
    this.auth = `Basic ${Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64')}`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE).replace(/\/$/, '');
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.retries = opts.retries ?? 2;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  // ------------------------------------------------------------------ linked accounts
  async createLinkedAccount(
    input: LinkedAccountInput,
  ): Promise<{ accountId: string; status: string }> {
    const body = {
      email: input.email,
      phone: input.phone,
      type: 'route',
      reference_id: input.referenceId,
      legal_business_name: input.legalBusinessName,
      business_type: input.businessType,
      contact_name: input.contactName,
      profile: {
        category: input.category,
        subcategory: input.subcategory,
        addresses: {
          registered: {
            street1: input.registeredAddress.street1,
            ...(input.registeredAddress.street2
              ? { street2: input.registeredAddress.street2 }
              : {}),
            city: input.registeredAddress.city,
            state: input.registeredAddress.state,
            postal_code: input.registeredAddress.postalCode,
            country: 'IN',
          },
        },
      },
      ...(input.pan || input.gst
        ? {
            legal_info: {
              ...(input.pan ? { pan: input.pan } : {}),
              ...(input.gst ? { gst: input.gst } : {}),
            },
          }
        : {}),
    };
    const a = await this.call<RzpAccount>('POST', '/v2/accounts', { body, retry: false });
    return { accountId: a.id, status: a.status ?? 'created' };
  }

  async addStakeholder(
    accountId: string,
    input: StakeholderInput,
  ): Promise<{ stakeholderId: string }> {
    const body = {
      name: input.name,
      email: input.email,
      ...(input.percentageOwnership !== undefined
        ? { percentage_ownership: input.percentageOwnership }
        : {}),
      ...(input.director !== undefined || input.executive !== undefined
        ? {
            relationship: {
              director: input.director ?? false,
              executive: input.executive ?? false,
            },
          }
        : {}),
      ...(input.phone ? { phone: { primary: Number(input.phone) } } : {}),
      ...(input.pan ? { kyc: { pan: input.pan } } : {}),
    };
    const s = await this.call<{ id: string }>(
      'POST',
      `/v2/accounts/${encodeURIComponent(accountId)}/stakeholders`,
      { body, retry: false },
    );
    return { stakeholderId: s.id };
  }

  async requestRouteProduct(
    accountId: string,
  ): Promise<{ productId: string; activationStatus: string }> {
    const p = await this.call<RzpProduct>(
      'POST',
      `/v2/accounts/${encodeURIComponent(accountId)}/products`,
      { body: { product_name: 'route', tnc_accepted: true }, retry: false },
    );
    if (!p.id) throw linkedAccountError('NO_PRODUCT_ID', 'the gateway returned no product id');
    return { productId: p.id, activationStatus: p.activation_status ?? 'requested' };
  }

  async updateSettlement(
    accountId: string,
    productId: string,
    input: SettlementInput,
  ): Promise<{ activationStatus: string }> {
    const p = await this.call<RzpProduct>(
      'PATCH',
      `/v2/accounts/${encodeURIComponent(accountId)}/products/${encodeURIComponent(productId)}`,
      {
        body: {
          settlements: {
            account_number: input.accountNumber,
            ifsc_code: input.ifsc,
            beneficiary_name: input.beneficiaryName,
          },
          tnc_accepted: true,
        },
        // Setting the same settlement twice is harmless: safe to retry.
        retry: true,
      },
    );
    return { activationStatus: p.activation_status ?? 'requested' };
  }

  async fetchLinkedAccount(
    accountId: string,
    productId?: string | null,
  ): Promise<LinkedAccountSnapshot> {
    const account = await this.call<RzpAccount>(
      'GET',
      `/v2/accounts/${encodeURIComponent(accountId)}`,
    );
    const product = productId
      ? await this.call<RzpProduct>(
          'GET',
          `/v2/accounts/${encodeURIComponent(accountId)}/products/${encodeURIComponent(productId)}`,
        )
      : null;
    const accountStatus = account.status ?? 'created';
    const activationStatus = product?.activation_status ?? null;
    return {
      accountId: account.id,
      accountStatus,
      productId: product?.id ?? productId ?? null,
      activationStatus,
      status: mapLinkedAccountStatus(accountStatus, activationStatus),
      requirements: (product?.requirements ?? [])
        .map((r) => r.field_reference)
        .filter((r): r is string => typeof r === 'string')
        .map((r) => r.slice(0, 80)),
    };
  }

  // ------------------------------------------------------------------ transfers
  async fetchTransfers(paymentId: string): Promise<RouteTransfer[]> {
    const res = await this.call<{ items?: RzpTransfer[] }>(
      'GET',
      `/v1/payments/${encodeURIComponent(paymentId)}/transfers`,
    );
    return (res.items ?? []).map(toTransfer);
  }

  private async fetchTransfer(transferId: string): Promise<RouteTransfer> {
    return toTransfer(
      await this.call<RzpTransfer>('GET', `/v1/transfers/${encodeURIComponent(transferId)}`),
    );
  }

  async reverseTransfer(
    transferId: string,
    amountPaise: number,
    idempotencyKey: string,
  ): Promise<ReversalResult> {
    const before = await this.fetchTransfer(transferId);
    if (amountPaise <= 0 || amountPaise > before.amountPaise) {
      throw linkedAccountError('INVALID_REVERSAL', 'the amount is outside the transfer amount');
    }
    if (before.amountReversedPaise >= amountPaise) {
      return {
        reversalId: null,
        transferId,
        amountReversedPaise: before.amountReversedPaise,
        alreadyReversed: true,
      };
    }
    const toReverse = amountPaise - before.amountReversedPaise;
    try {
      const r = await this.call<RzpReversal>(
        'POST',
        `/v1/transfers/${encodeURIComponent(transferId)}/reversals`,
        {
          // Our key rides in the notes (not an idempotency header: none is documented) so support can match the reversal.
          body: { amount: toReverse, notes: { idempotency_key: idempotencyKey.slice(0, 200) } },
          retry: false,
        },
      );
      return {
        reversalId: r.id ?? null,
        transferId,
        amountReversedPaise: before.amountReversedPaise + toReverse,
        alreadyReversed: false,
      };
    } catch (err) {
      if (!(err instanceof AmbiguousRouteError)) throw err;
      // The request may have reached Razorpay: read the transfer before anything is retried.
      const after = await this.fetchTransfer(transferId);
      if (after.amountReversedPaise >= amountPaise) {
        return {
          reversalId: null,
          transferId,
          amountReversedPaise: after.amountReversedPaise,
          alreadyReversed: false,
        };
      }
      throw err;
    }
  }

  // ------------------------------------------------------------------ transport
  private async call<T>(
    method: 'GET' | 'POST' | 'PATCH',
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
        if (!(err instanceof AmbiguousRouteError)) throw err;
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
      throw new AmbiguousRouteError();
    }
    if (res.status === 429 || res.status >= 500) throw new AmbiguousRouteError();
    const json = (await res.json().catch(() => ({}))) as T & RzpError;
    if (res.ok) return json;
    throw mapClientError(res.status, json);
  }
}

/** Network error, timeout, 429 or 5xx: safe to retry only when the call is idempotent. */
export class AmbiguousRouteError extends HttpException {
  constructor() {
    super(routeUnavailable().getResponse(), 503);
  }
}

function mapClientError(status: number, json: RzpError): HttpException {
  // 401/403 mean OUR keys are wrong: an operator problem; say nothing more.
  if (status === 401 || status === 403) return linkedAccountError('AUTH_FAILED', '');
  const code = json.error?.code ?? `HTTP_${status}`;
  const description = clean(json.error?.description ?? '');
  return linkedAccountError(code, description);
}
