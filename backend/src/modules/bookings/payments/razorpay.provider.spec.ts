import { createHmac } from 'node:crypto';
import { RazorpayProvider, safeEqual } from './razorpay.provider.js';
import {
  RazorpayStub,
  STUB_KEY_ID,
  STUB_KEY_SECRET,
  STUB_WEBHOOK_SECRET,
} from '../testing/razorpay-stub.js';

const hex = (secret: string, data: string | Buffer) =>
  createHmac('sha256', secret).update(data).digest('hex');

const make = (fetchImpl?: typeof fetch, over: Record<string, unknown> = {}) =>
  new RazorpayProvider({
    keyId: STUB_KEY_ID,
    keySecret: STUB_KEY_SECRET,
    webhookSecret: STUB_WEBHOOK_SECRET,
    fetchImpl,
    sleep: () => Promise.resolve(),
    ...over,
  });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('RazorpayProvider signatures', () => {
  const p = make();

  it('accepts the checkout signature HMAC-SHA256(orderId|paymentId) with the key secret', () => {
    const sig = hex(STUB_KEY_SECRET, 'order_ABC|pay_XYZ');
    expect(p.verifySignature({ orderId: 'order_ABC', paymentId: 'pay_XYZ', signature: sig })).toBe(
      true,
    );
  });

  it('rejects wrong, tampered, swapped, empty and wrong-length signatures', () => {
    const good = hex(STUB_KEY_SECRET, 'order_ABC|pay_XYZ');
    const bad = (orderId: string, paymentId: string, signature: string) =>
      p.verifySignature({ orderId, paymentId, signature });
    expect(bad('order_ABC', 'pay_XYZ', good.replace(/.$/, good.endsWith('0') ? '1' : '0'))).toBe(
      false,
    );
    expect(bad('order_ABD', 'pay_XYZ', good)).toBe(false); // tampered order
    expect(bad('order_ABC', 'pay_XYY', good)).toBe(false); // tampered payment
    expect(bad('pay_XYZ', 'order_ABC', good)).toBe(false); // swapped
    expect(bad('order_ABC', 'pay_XYZ', '')).toBe(false);
    expect(bad('order_ABC', 'pay_XYZ', good.slice(0, 10))).toBe(false);
    expect(bad('order_ABC', 'pay_XYZ', hex('another-secret', 'order_ABC|pay_XYZ'))).toBe(false);
  });

  it('a signature for one payment cannot be replayed for another order/payment pair', () => {
    const sig = hex(STUB_KEY_SECRET, 'order_1|pay_1');
    expect(p.verifySignature({ orderId: 'order_2', paymentId: 'pay_1', signature: sig })).toBe(
      false,
    );
  });

  it('verifies the webhook HMAC over the exact raw bytes with the webhook secret (not the key secret)', () => {
    const body = Buffer.from('{"event":"payment.captured","payload":{}}');
    expect(p.verifyWebhook(body, hex(STUB_WEBHOOK_SECRET, body))).toBe(true);
    expect(p.verifyWebhook(body, hex(STUB_KEY_SECRET, body))).toBe(false);
    // One changed byte, and whitespace-only re-serialisation, both fail.
    const tampered = Buffer.from('{"event":"payment.captured","payload":{ }}');
    expect(p.verifyWebhook(tampered, hex(STUB_WEBHOOK_SECRET, body))).toBe(false);
    expect(p.verifyWebhook(body, '')).toBe(false);
  });

  it('safeEqual is length-safe', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });
});

describe('RazorpayProvider over HTTP (stub server)', () => {
  const stub = new RazorpayStub();
  beforeAll(() => stub.start());
  afterAll(() => stub.stop());
  beforeEach(() => {
    stub.failNext = null;
    stub.requests.length = 0;
  });

  it('creates an order with receipt = booking id, paise amount, INR and notes, using Basic auth', async () => {
    const order = await stub.provider().createOrder({
      receipt: 'booking-uuid-1',
      amountPaise: 123_456,
      currency: 'INR',
      notes: { bookingCode: 'TP-ABC123' },
    });
    expect(order).toEqual({
      orderId: expect.stringMatching(/^order_/),
      amountPaise: 123_456,
      currency: 'INR',
    });
    const stored = stub.orders.get(order.orderId)!;
    expect(stored).toMatchObject({
      receipt: 'booking-uuid-1',
      currency: 'INR',
      amount: 123_456,
      notes: { bookingCode: 'TP-ABC123' },
    });
  });

  it('fetches a payment and maps statuses (refunded counts as captured)', async () => {
    const p = stub.provider();
    const { orderId } = await p.createOrder({ receipt: 'b', amountPaise: 50_000, currency: 'INR' });
    const { payment } = stub.pay(orderId);
    const seen = await p.fetchPayment(payment.id);
    expect(seen).toMatchObject({
      paymentId: payment.id,
      orderId,
      status: 'captured',
      amountPaise: 50_000,
      method: 'upi',
      errorCode: null,
    });
    expect(seen.capturedAt).toBeInstanceOf(Date);
    payment.status = 'refunded';
    expect((await p.fetchPayment(payment.id)).status).toBe('captured');
    payment.status = 'created';
    expect((await p.fetchPayment(payment.id)).capturedAt).toBeNull();
    const failed = stub.pay(orderId, {
      status: 'failed',
      error_code: 'BAD_REQUEST_ERROR',
      error_description: 'bank declined',
    });
    expect(await p.fetchPayment(failed.payment.id)).toMatchObject({
      status: 'failed',
      errorCode: 'BAD_REQUEST_ERROR',
      errorDescription: 'bank declined',
      capturedAt: null,
    });
  });

  it('lists payments of a window across pages (100 per page) and never beyond `to`', async () => {
    const p = stub.provider();
    const { orderId } = await p.createOrder({
      receipt: 'win',
      amountPaise: 10_000,
      currency: 'INR',
    });
    const t0 = Math.floor(Date.now() / 1000) + 10_000;
    for (let i = 0; i < 230; i++) stub.pay(orderId, { created_at: t0 + i });
    const from = new Date(t0 * 1000);
    const listed = await p.listPayments({ from, to: new Date((t0 + 200) * 1000) });
    expect(listed).toHaveLength(200); // [from, to): the payment created exactly at `to` is excluded
    const pages = stub.requests.filter((r) => r.path.startsWith('/payments?'));
    expect(pages.map((r) => new URL(`http://x${r.path}`).searchParams.get('skip'))).toEqual([
      '0',
      '100',
      '200',
    ]);
  });

  it('refunds with the refund id as idempotency key and returns the same refund on a retry', async () => {
    const p = stub.provider();
    const { orderId } = await p.createOrder({ receipt: 'r', amountPaise: 80_000, currency: 'INR' });
    const { payment } = stub.pay(orderId);
    const a = await p.refund({
      paymentId: payment.id,
      amountPaise: 30_000,
      idempotencyKey: 'refund-row-1',
    });
    const b = await p.refund({
      paymentId: payment.id,
      amountPaise: 30_000,
      idempotencyKey: 'refund-row-1',
    });
    expect(a).toEqual(b);
    expect(a).toMatchObject({ paymentId: payment.id, amountPaise: 30_000, status: 'processed' });
    expect(stub.refunds.size).toBe(1);
    expect(
      stub.requests.filter((r) => r.method === 'POST' && r.idempotency === 'refund-row-1'),
    ).toHaveLength(2);
    expect(await p.fetchRefund(a.refundId)).toEqual(a);
  });

  it('answers a 4xx as a domain error and does not retry it', async () => {
    const p = stub.provider();
    await expect(
      p.createOrder({ receipt: 'x', amountPaise: 50, currency: 'INR' }),
    ).rejects.toMatchObject({
      status: 502,
      response: { code: 'PAYMENT_PROVIDER_ERROR', details: { providerCode: 'BAD_REQUEST_ERROR' } },
    });
    expect(stub.requests.filter((r) => r.method === 'POST')).toHaveLength(1);
    await expect(p.fetchPayment('pay_missing')).rejects.toMatchObject({
      response: { code: 'PAYMENT_NOT_FOUND' },
    });
    expect(stub.requests.filter((r) => r.path === '/payments/pay_missing')).toHaveLength(1);
  });

  it('wrong keys are a PAYMENT_PROVIDER_ERROR that does not echo the credentials', async () => {
    const p = stub.provider({ keySecret: 'wrong-secret-value' });
    const err = (await p.fetchPayment('pay_1').catch((e: unknown) => e)) as { response: unknown };
    expect(err.response).toMatchObject({
      code: 'PAYMENT_PROVIDER_ERROR',
      details: { providerCode: 'AUTH_FAILED' },
    });
    expect(JSON.stringify(err.response)).not.toContain('wrong-secret-value');
  });
});

describe('RazorpayProvider retries and timeouts (mocked fetch)', () => {
  it('retries a GET on 5xx and on network errors, then succeeds', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(503, {}))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(
        json(200, { id: 'pay_1', order_id: 'o1', status: 'authorized', amount: 100 }),
      );
    const p = make(fetchImpl);
    expect(await p.fetchPayment('pay_1')).toMatchObject({
      paymentId: 'pay_1',
      status: 'authorized',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('gives up after the bounded number of retries with 503 PAYMENT_PROVIDER_UNAVAILABLE', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(() => Promise.resolve(json(502, {})));
    await expect(make(fetchImpl, { retries: 2 }).fetchPayment('pay_1')).rejects.toMatchObject({
      status: 503,
      response: { code: 'PAYMENT_PROVIDER_UNAVAILABLE' },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('retries 429 (rate limited) like a 5xx', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(429, {}))
      .mockResolvedValueOnce(
        json(200, { id: 'rfnd_1', payment_id: 'p', amount: 5, status: 'pending' }),
      );
    expect(await make(fetchImpl).fetchRefund('rfnd_1')).toMatchObject({ status: 'pending' });
  });

  it('turns a timeout into the same unavailable error (the call carries an abort signal)', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation((_url, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return Promise.reject(
        new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
      );
    });
    await expect(
      make(fetchImpl, { retries: 1, timeoutMs: 5 }).fetchPayment('pay_1'),
    ).rejects.toMatchObject({
      response: { code: 'PAYMENT_PROVIDER_UNAVAILABLE' },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('really aborts a hung request after timeoutMs', async () => {
    const hung: typeof fetch = (_url, init) =>
      new Promise((_res, rej) =>
        init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))),
      );
    const started = Date.now();
    await expect(make(hung, { retries: 0, timeoutMs: 30 }).fetchPayment('p')).rejects.toMatchObject(
      {
        response: { code: 'PAYMENT_PROVIDER_UNAVAILABLE' },
      },
    );
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('NEVER retries createOrder blindly; after an ambiguous failure it reuses an unpaid order with the same receipt and amount', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(500, {})) // the create: did it land? unknown
      .mockResolvedValueOnce(
        json(200, {
          items: [
            { id: 'order_old', amount: 1, receipt: 'bk-1', status: 'created' },
            { id: 'order_paid', amount: 9_900, receipt: 'bk-1', status: 'paid' },
            { id: 'order_landed', amount: 9_900, receipt: 'bk-1', status: 'created' },
          ],
        }),
      );
    const order = await make(fetchImpl).createOrder({
      receipt: 'bk-1',
      amountPaise: 9_900,
      currency: 'INR',
    });
    expect(order).toEqual({ orderId: 'order_landed', amountPaise: 9_900, currency: 'INR' });
    const calls = fetchImpl.mock.calls.map(([url, init]) => `${init?.method} ${url as string}`);
    expect(calls[0]).toBe('POST https://api.razorpay.com/v1/orders');
    expect(calls).toHaveLength(2); // one POST only
    expect(calls[1]).toMatch(/^GET .*\/orders\?receipt=bk-1/);
  });

  it('when the lookup finds nothing, createOrder fails as unavailable and made exactly one POST', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(json(200, { items: [] }));
    await expect(
      make(fetchImpl).createOrder({ receipt: 'bk-2', amountPaise: 9_900, currency: 'INR' }),
    ).rejects.toMatchObject({ response: { code: 'PAYMENT_PROVIDER_UNAVAILABLE' } });
    expect(fetchImpl.mock.calls.filter(([, i]) => i?.method === 'POST')).toHaveLength(1);
  });

  it('retries the refund call (idempotent by header) on 5xx', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(500, {}))
      .mockResolvedValueOnce(
        json(200, { id: 'rfnd_1', payment_id: 'pay_1', amount: 700, status: 'processed' }),
      );
    const r = await make(fetchImpl).refund({
      paymentId: 'pay_1',
      amountPaise: 700,
      idempotencyKey: 'rid-1',
    });
    expect(r.status).toBe('processed');
    for (const [, init] of fetchImpl.mock.calls) {
      expect((init?.headers as Record<string, string>)['X-Refund-Idempotency']).toBe('rid-1');
    }
  });

  it('sends Basic auth and never puts the secret in the URL or body', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json(200, { id: 'o', amount: 1, status: 'created' }));
    await make(fetchImpl).createOrder({ receipt: 'r', amountPaise: 100, currency: 'INR' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from(`${STUB_KEY_ID}:${STUB_KEY_SECRET}`).toString('base64')}`,
    );
    expect(url as string).not.toContain(STUB_KEY_SECRET);
    expect(init?.body as string).not.toContain(STUB_KEY_SECRET);
  });
});
