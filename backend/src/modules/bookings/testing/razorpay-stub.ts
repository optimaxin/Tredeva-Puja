import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { RazorpayProvider } from '../payments/razorpay.provider.js';

export const STUB_KEY_ID = 'rzp_test_stubkey';
export const STUB_KEY_SECRET = 'stub_key_secret_for_tests';
export const STUB_WEBHOOK_SECRET = 'stub_webhook_secret_for_tests';

interface Order {
  id: string;
  amount: number;
  currency: string;
  receipt: string | null;
  status: 'created' | 'paid';
  notes: Record<string, string>;
}
export interface StubPayment {
  id: string;
  order_id: string;
  status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';
  amount: number;
  currency: 'INR';
  method: string;
  created_at: number;
  error_code?: string | null;
  error_description?: string | null;
}
interface Refund {
  id: string;
  payment_id: string;
  amount: number;
  status: 'pending' | 'processed' | 'failed';
  receipt: string | null;
}

const hmac = (secret: string, data: string | Buffer) =>
  createHmac('sha256', secret).update(data).digest('hex');
const rid = (p: string) => `${p}_${randomBytes(7).toString('hex')}`;

/**
 * A tiny HTTP stand-in for api.razorpay.com (orders, payments, refunds) for tests: the REAL `RazorpayProvider` talks
 * to it over real HTTP with real Basic auth. Also signs checkout callbacks and webhooks the way Razorpay does.
 * Nothing here touches the real Razorpay API.
 */
export class RazorpayStub {
  readonly orders = new Map<string, Order>();
  readonly payments = new Map<string, StubPayment>();
  readonly refunds = new Map<string, Refund>();
  readonly requests: { method: string; path: string; idempotency: string | null }[] = [];
  /** Answer the next `count` requests with this status (to test 5xx / 4xx handling). */
  failNext: { status: number; count: number } | null = null;
  /** What a new refund reports: `pending` makes the test deliver the `refund.processed` webhook itself. */
  refundStatus: 'pending' | 'processed' = 'processed';
  private server: Server | null = null;
  baseUrl = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }

  provider(
    over: Partial<ConstructorParameters<typeof RazorpayProvider>[0]> = {},
  ): RazorpayProvider {
    return new RazorpayProvider({
      keyId: STUB_KEY_ID,
      keySecret: STUB_KEY_SECRET,
      webhookSecret: STUB_WEBHOOK_SECRET,
      baseUrl: this.baseUrl,
      sleep: () => Promise.resolve(),
      ...over,
    });
  }

  // ------------------------------------------------------------------ playing the customer / Razorpay
  /** The customer pays an order. Returns the payment and the checkout signature the browser would post. */
  pay(
    orderId: string,
    over: Partial<StubPayment> = {},
  ): { payment: StubPayment; signature: string } {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`unknown stub order ${orderId}`);
    const payment: StubPayment = {
      id: rid('pay'),
      order_id: orderId,
      status: 'captured',
      amount: order.amount,
      currency: 'INR',
      method: 'upi',
      created_at: Math.floor(Date.now() / 1000),
      ...over,
    };
    this.payments.set(payment.id, payment);
    if (payment.status === 'captured') order.status = 'paid';
    return { payment, signature: hmac(STUB_KEY_SECRET, `${orderId}|${payment.id}`) };
  }

  /** A signed webhook exactly as Razorpay sends it (with the payer's contact details, to prove we drop them). */
  webhook(
    event: string,
    entities: { payment?: Partial<StubPayment>; refund?: Partial<Refund>; order?: Partial<Order> },
    eventId = rid('evt'),
  ): { body: Buffer; headers: Record<string, string>; eventId: string } {
    const payload: Record<string, unknown> = {};
    if (entities.payment) {
      payload.payment = {
        entity: {
          entity: 'payment',
          email: 'payer@example.com',
          contact: '+919999999999',
          vpa: 'payer@upi',
          card: { last4: '4242', network: 'Visa' },
          notes: { secret: 'x' },
          ...entities.payment,
        },
      };
    }
    if (entities.refund) payload.refund = { entity: { entity: 'refund', ...entities.refund } };
    if (entities.order) payload.order = { entity: { entity: 'order', ...entities.order } };
    const body = Buffer.from(
      JSON.stringify({
        entity: 'event',
        account_id: 'acc_test',
        event,
        contains: Object.keys(payload),
        payload,
        created_at: Math.floor(Date.now() / 1000),
      }),
    );
    return {
      body,
      eventId,
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': hmac(STUB_WEBHOOK_SECRET, body),
        'x-razorpay-event-id': eventId,
      },
    };
  }

  // ------------------------------------------------------------------ HTTP
  private async readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://stub');
    const path = url.pathname.replace(/^\/v1/, '');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    this.requests.push({
      method: req.method ?? '',
      path: path + url.search,
      idempotency: (req.headers['x-refund-idempotency'] as string | undefined) ?? null,
    });
    const expected = `Basic ${Buffer.from(`${STUB_KEY_ID}:${STUB_KEY_SECRET}`).toString('base64')}`;
    if (req.headers.authorization !== expected) {
      return send(401, {
        error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' },
      });
    }
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--;
      return send(this.failNext.status, {
        error: { code: 'BAD_REQUEST_ERROR', description: 'injected failure' },
      });
    }
    const body = req.method === 'POST' ? await this.readBody(req) : {};
    this.route(req.method ?? 'GET', path, url, body, send);
  }

  private route(
    method: string,
    path: string,
    url: URL,
    body: Record<string, unknown>,
    send: (status: number, body: unknown) => void,
  ): void {
    const notFound = () =>
      send(404, { error: { code: 'BAD_REQUEST_ERROR', description: 'not found' } });
    if (method === 'POST' && path === '/orders') {
      const amount = body.amount;
      if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 100) {
        return send(400, {
          error: {
            code: 'BAD_REQUEST_ERROR',
            description: 'Order amount less than minimum amount allowed',
          },
        });
      }
      const order: Order = {
        id: rid('order'),
        amount,
        currency: String(body.currency),
        receipt: (body.receipt as string | undefined) ?? null,
        status: 'created',
        notes: (body.notes as Record<string, string> | undefined) ?? {},
      };
      this.orders.set(order.id, order);
      return send(200, { entity: 'order', ...order });
    }
    if (method === 'GET' && path === '/orders') {
      const receipt = url.searchParams.get('receipt');
      const items = [...this.orders.values()].filter((o) => !receipt || o.receipt === receipt);
      return send(200, { entity: 'collection', count: items.length, items });
    }
    const order = /^\/orders\/([^/]+)$/.exec(path);
    if (method === 'GET' && order) {
      const o = this.orders.get(order[1]!);
      return o ? send(200, { entity: 'order', ...o }) : notFound();
    }
    if (method === 'GET' && path === '/payments') {
      const from = Number(url.searchParams.get('from') ?? 0);
      const to = Number(url.searchParams.get('to') ?? Number.MAX_SAFE_INTEGER);
      const count = Number(url.searchParams.get('count') ?? 10);
      const skip = Number(url.searchParams.get('skip') ?? 0);
      const all = [...this.payments.values()].filter(
        (p) => p.created_at >= from && p.created_at <= to,
      );
      return send(200, {
        entity: 'collection',
        count: all.length,
        items: all.slice(skip, skip + count),
      });
    }
    const pay = /^\/payments\/([^/]+)$/.exec(path);
    if (method === 'GET' && pay) {
      const p = this.payments.get(pay[1]!);
      return p ? send(200, { entity: 'payment', ...p }) : notFound();
    }
    const refund = /^\/payments\/([^/]+)\/refund$/.exec(path);
    if (method === 'POST' && refund) return this.refund(refund[1]!, body, send);
    const getRefund = /^\/refunds\/([^/]+)$/.exec(path);
    if (method === 'GET' && getRefund) {
      const r = this.refunds.get(getRefund[1]!);
      return r ? send(200, { entity: 'refund', ...r }) : notFound();
    }
    notFound();
  }

  private refund(
    paymentId: string,
    body: Record<string, unknown>,
    send: (status: number, body: unknown) => void,
  ): void {
    const p = this.payments.get(paymentId);
    if (!p)
      return send(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'payment not found' } });
    const receipt = (body.receipt as string | undefined) ?? null;
    const dup = receipt ? [...this.refunds.values()].find((r) => r.receipt === receipt) : undefined;
    if (dup) return send(200, { entity: 'refund', ...dup });
    const r: Refund = {
      id: rid('rfnd'),
      payment_id: paymentId,
      amount: Number(body.amount),
      status: this.refundStatus,
      receipt,
    };
    this.refunds.set(r.id, r);
    send(200, { entity: 'refund', ...r });
  }
}
