import { RazorpayProvider } from './razorpay.provider.js';
import { parseWebhookBody } from './webhook-payload.js';
import { STUB_KEY_ID, STUB_KEY_SECRET, STUB_WEBHOOK_SECRET } from '../testing/razorpay-stub.js';

interface Call {
  method: string;
  url: string;
  body: Record<string, unknown> | undefined;
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function scripted(replies: (Response | (() => Response))[]) {
  const calls: Call[] = [];
  const impl = ((url: string, init: RequestInit) => {
    calls.push({
      method: init.method ?? 'GET',
      url,
      body:
        typeof init.body === 'string'
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined,
    });
    const next = replies.shift();
    if (!next) throw new Error('no scripted reply left');
    return Promise.resolve(typeof next === 'function' ? next() : next);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const make = (fetchImpl: typeof fetch) =>
  new RazorpayProvider({
    keyId: STUB_KEY_ID,
    keySecret: STUB_KEY_SECRET,
    webhookSecret: STUB_WEBHOOK_SECRET,
    fetchImpl,
    sleep: () => Promise.resolve(),
    baseUrl: 'https://rzp.test/v1',
  });

const order = {
  receipt: 'tx-1',
  amountPaise: 51_603,
  currency: 'INR' as const,
  notes: { reference: 'TC-ABC234' },
};

describe('RazorpayProvider.createOrder with Route transfers (Phase 7)', () => {
  it('sends transfers[] exactly as Razorpay documents it: account, amount, currency, notes (and on_hold only when asked)', async () => {
    const { impl, calls } = scripted([
      json(200, {
        id: 'order_1',
        amount: 51_603,
        currency: 'INR',
        transfers: [{ id: 'trf_1', recipient: 'acc_ABC', amount: 50_100 }],
      }),
    ]);
    const out = await make(impl).createOrder({
      ...order,
      transfers: [{ account: 'acc_ABC', amountPaise: 50_100, notes: { reference: 'TC-ABC234' } }],
    });
    expect(calls[0]!.url).toBe('https://rzp.test/v1/orders');
    expect(calls[0]!.body).toEqual({
      amount: 51_603,
      currency: 'INR',
      receipt: 'tx-1',
      notes: { reference: 'TC-ABC234' },
      transfers: [
        { account: 'acc_ABC', amount: 50_100, currency: 'INR', notes: { reference: 'TC-ABC234' } },
      ],
    });
    expect(out).toEqual({
      orderId: 'order_1',
      amountPaise: 51_603,
      currency: 'INR',
      transfers: [{ transferId: 'trf_1', account: 'acc_ABC', amountPaise: 50_100 }],
    });
    const held = scripted([json(200, { id: 'order_2', amount: 51_603, currency: 'INR' })]);
    await make(held.impl).createOrder({
      ...order,
      transfers: [{ account: 'acc_ABC', amountPaise: 50_100, onHold: true }],
    });
    expect((held.calls[0]!.body!['transfers'] as { on_hold: boolean }[])[0]!.on_hold).toBe(true);
  });

  it('leaves the Phase 5 body untouched when there are no transfers (existing callers)', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'order_1', amount: 51_603, currency: 'INR' }),
    ]);
    const out = await make(impl).createOrder(order);
    expect(Object.keys(calls[0]!.body!).sort()).toEqual(['amount', 'currency', 'notes', 'receipt']);
    expect(out).toEqual({ orderId: 'order_1', amountPaise: 51_603, currency: 'INR' });
  });

  it('reports what the gateway says it created (a different recipient or amount is visible to the caller)', async () => {
    const { impl } = scripted([
      json(200, {
        id: 'order_1',
        amount: 51_603,
        currency: 'INR',
        transfers: [{ recipient: 'acc_OTHER', amount: 1 }],
      }),
    ]);
    const out = await make(impl).createOrder({
      ...order,
      transfers: [{ account: 'acc_ABC', amountPaise: 50_100 }],
    });
    expect(out.transfers).toEqual([{ transferId: null, account: 'acc_OTHER', amountPaise: 1 }]);
  });

  it('refuses an order that came back with a different NUMBER of transfers', async () => {
    const { impl } = scripted([
      json(200, {
        id: 'order_1',
        amount: 51_603,
        currency: 'INR',
        transfers: [{ recipient: 'a' }, { recipient: 'b' }],
      }),
    ]);
    await expect(
      make(impl).createOrder({
        ...order,
        transfers: [{ account: 'acc_ABC', amountPaise: 50_100 }],
      }),
    ).rejects.toMatchObject({ status: 502 });
  });

  it('is never retried (a network failure looks the order up by receipt ONCE, and only reuses one with the same split)', async () => {
    const netError = () => {
      throw new TypeError('fetch failed');
    };
    const wrong = scripted([
      netError,
      json(200, {
        items: [
          {
            id: 'order_9',
            receipt: 'tx-1',
            amount: 51_603,
            status: 'created',
            transfers: [{ recipient: 'acc_OTHER', amount: 50_100 }],
          },
        ],
      }),
    ]);
    await expect(
      make(wrong.impl).createOrder({
        ...order,
        transfers: [{ account: 'acc_ABC', amountPaise: 50_100 }],
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(wrong.calls.filter((c) => c.method === 'POST')).toHaveLength(1);

    const right = scripted([
      netError,
      json(200, {
        items: [
          {
            id: 'order_9',
            receipt: 'tx-1',
            amount: 51_603,
            status: 'created',
            transfers: [{ id: 'trf_9', recipient: 'acc_ABC', amount: 50_100 }],
          },
        ],
      }),
    ]);
    const out = await make(right.impl).createOrder({
      ...order,
      transfers: [{ account: 'acc_ABC', amountPaise: 50_100 }],
    });
    expect(out.orderId).toBe('order_9');
    expect(out.transfers).toEqual([
      { transferId: 'trf_9', account: 'acc_ABC', amountPaise: 50_100 },
    ]);
  });
});

describe('webhook payload minimisation for Route events', () => {
  const body = (payload: unknown, event: string) => Buffer.from(JSON.stringify({ event, payload }));

  it('keeps only ids, amounts and states of a transfer entity (+ our TC-/TB- reference, + a flattened error)', () => {
    const parsed = parseWebhookBody(
      body(
        {
          transfer: {
            entity: {
              id: 'trf_1',
              source: 'pay_1',
              recipient: 'acc_ABC',
              amount: 50_100,
              currency: 'INR',
              amount_reversed: 0,
              status: 'failed',
              settlement_status: 'pending',
              notes: { reference: 'TC-ABC234', email: 'x@example.org', other: 'dropped' },
              linked_account_notes: ['reference'],
              error: {
                code: 'BAD_REQUEST_ERROR',
                description: 'account inactive',
                metadata: { a: 1 },
              },
              fees: 5,
            },
          },
        },
        'transfer.failed',
      ),
    );
    expect(parsed?.transfer).toEqual({
      id: 'trf_1',
      source: 'pay_1',
      recipient: 'acc_ABC',
      amount: 50_100,
      currency: 'INR',
      amount_reversed: 0,
      status: 'failed',
      settlement_status: 'pending',
      error_code: 'BAD_REQUEST_ERROR',
      error_description: 'account inactive',
      note_reference: 'TC-ABC234',
    });
    expect(JSON.stringify(parsed)).not.toContain('example.org');
  });

  it('ignores a malformed reference in the notes and keeps merchant_product / account entities minimal', () => {
    const parsed = parseWebhookBody(
      body(
        {
          transfer: { entity: { id: 'trf_1', notes: { reference: 'not a reference <script>' } } },
          merchant_product: {
            entity: { id: 'acc_prd_1', merchant_id: 'acc_ABC', activation_status: 'activated' },
            data: [],
          },
          account: { entity: { id: 'acc_ABC', status: 'activated', email: 'secret@example.org' } },
        },
        'product.route.activated',
      ),
    );
    expect(parsed?.transfer).toEqual({ id: 'trf_1' });
    expect(parsed?.merchantProduct).toEqual({
      id: 'acc_prd_1',
      merchant_id: 'acc_ABC',
      activation_status: 'activated',
    });
    expect(parsed?.account).toEqual({ id: 'acc_ABC', status: 'activated' });
  });
});
