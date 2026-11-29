import { createHmac } from 'node:crypto';
import { RazorpaySubscriptionProvider } from './razorpay-subscription.provider.js';
import { mapProviderStatus } from './subscription-provider.js';

const KEY_ID = 'rzp_test_subkey';
const KEY_SECRET = 'sub_key_secret_for_tests_only';
const BASIC = `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`;

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function scripted(replies: (Response | (() => Response))[]) {
  const calls: Call[] = [];
  const impl = ((url: string, init: RequestInit) => {
    calls.push({
      method: init.method ?? 'GET',
      url,
      headers: init.headers as Record<string, string>,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    });
    const next = replies.shift();
    if (!next) throw new Error('no scripted reply left');
    return Promise.resolve(typeof next === 'function' ? next() : next);
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const make = (fetchImpl: typeof fetch) =>
  new RazorpaySubscriptionProvider({
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    fetchImpl,
    sleep: () => Promise.resolve(),
    baseUrl: 'https://rzp.test/v1',
  });

const netError = () => {
  throw new TypeError('fetch failed');
};

const SUB = {
  id: 'sub_00000000000001',
  plan_id: 'plan_00000000000001',
  status: 'active',
  current_start: 1_780_000_000,
  current_end: 1_782_592_000,
  charge_at: 1_782_592_000,
  start_at: 1_780_000_000,
  total_count: 120,
  paid_count: 1,
  remaining_count: 119,
  has_scheduled_changes: false,
};

describe('RazorpaySubscriptionProvider', () => {
  it('createPlan sends the documented body with Basic auth and never retries', async () => {
    const { impl, calls } = scripted([
      json(200, {
        id: 'plan_1',
        period: 'monthly',
        interval: 1,
        item: { amount: 9900, currency: 'INR' },
      }),
    ]);
    const plan = await make(impl).createPlan({
      code: 'premium_monthly',
      name: 'Tredeva Premium (monthly)',
      period: 'monthly',
      amountPaise: 9900,
      currency: 'INR',
    });
    expect(plan).toMatchObject({ planId: 'plan_1', period: 'monthly', amountPaise: 9900 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://rzp.test/v1/plans' });
    expect(calls[0]!.headers['Authorization']).toBe(BASIC);
    expect(calls[0]!.body).toEqual({
      period: 'monthly',
      interval: 1,
      item: { name: 'Tredeva Premium (monthly)', amount: 9900, currency: 'INR' },
      notes: { code: 'premium_monthly' },
    });
  });

  it('createPlan is not retried on a network error', async () => {
    const { impl, calls } = scripted([netError, json(200, { id: 'plan_2' })]);
    await expect(
      make(impl).createPlan({
        code: 'x_y_z',
        name: 'n',
        period: 'yearly',
        amountPaise: 100,
        currency: 'INR',
      }),
    ).rejects.toMatchObject({ response: { code: 'SUBSCRIPTION_PROVIDER_UNAVAILABLE' } });
    expect(calls).toHaveLength(1);
  });

  it('createSubscription sends plan_id, total_count, quantity, customer_notify, expire_by and notes', async () => {
    const { impl, calls } = scripted([json(200, { ...SUB, status: 'created', paid_count: 0 })]);
    const s = await make(impl).createSubscription({
      planId: 'plan_00000000000001',
      totalCount: 120,
      customerNotify: true,
      expireBy: new Date('2026-12-02T00:00:00Z'),
      notes: { user_id: 'u1', plan_code: 'premium_monthly' },
    });
    expect(s).toMatchObject({ subscriptionId: SUB.id, status: 'created', totalCount: 120 });
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://rzp.test/v1/subscriptions' });
    expect(calls[0]!.body).toEqual({
      plan_id: 'plan_00000000000001',
      total_count: 120,
      quantity: 1,
      customer_notify: true,
      expire_by: Math.floor(new Date('2026-12-02T00:00:00Z').getTime() / 1000),
      notes: { user_id: 'u1', plan_code: 'premium_monthly' },
    });
  });

  it('createSubscription is not retried on 5xx (it is not idempotent at Razorpay)', async () => {
    const { impl, calls } = scripted([json(502, {}), json(200, SUB)]);
    await expect(
      make(impl).createSubscription({ planId: 'plan_1', totalCount: 1, customerNotify: true }),
    ).rejects.toMatchObject({ response: { code: 'SUBSCRIPTION_PROVIDER_UNAVAILABLE' } });
    expect(calls).toHaveLength(1);
  });

  it('fetchSubscription retries GET on 5xx and a network error, then maps the entity', async () => {
    const { impl, calls } = scripted([json(503, {}), netError, json(200, SUB)]);
    const s = await make(impl).fetchSubscription(SUB.id);
    expect(calls).toHaveLength(3);
    expect(s).toMatchObject({
      subscriptionId: SUB.id,
      status: 'active',
      paidCount: 1,
      remainingCount: 119,
      hasScheduledChanges: false,
    });
    expect(s.currentEnd).toEqual(new Date(1_782_592_000 * 1000));
  });

  it('cancelSubscription sends cancel_at_cycle_end exactly as asked', async () => {
    const { impl, calls } = scripted([
      json(200, { ...SUB, status: 'active', has_scheduled_changes: true }),
      json(200, { ...SUB, status: 'cancelled', ended_at: 1_781_000_000 }),
    ]);
    const p = make(impl);
    const later = await p.cancelSubscription(SUB.id, { atCycleEnd: true });
    expect(later.hasScheduledChanges).toBe(true);
    const now = await p.cancelSubscription(SUB.id, { atCycleEnd: false });
    expect(now).toMatchObject({ status: 'cancelled' });
    expect(now.endedAt).toEqual(new Date(1_781_000_000 * 1000));
    expect(calls.map((c) => c.body)).toEqual([
      { cancel_at_cycle_end: true },
      { cancel_at_cycle_end: false },
    ]);
    expect(calls[0]!.url).toBe(`https://rzp.test/v1/subscriptions/${SUB.id}/cancel`);
  });

  it('after an ambiguous cancel it reads the subscription instead of cancelling twice', async () => {
    const { impl, calls } = scripted([netError, json(200, { ...SUB, status: 'cancelled' })]);
    const s = await make(impl).cancelSubscription(SUB.id, { atCycleEnd: false });
    expect(s.status).toBe('cancelled');
    expect(calls.map((c) => c.method)).toEqual(['POST', 'GET']);
  });

  it('a 4xx becomes SUBSCRIPTION_PROVIDER_ERROR with a trimmed, digit-masked description', async () => {
    const { impl } = scripted([
      json(400, {
        error: {
          code: 'BAD_REQUEST_ERROR',
          description: `The plan 1234567890123 ${'x'.repeat(400)}`,
        },
      }),
    ]);
    const err = await make(impl)
      .fetchPlan('plan_1')
      .catch(
        (e: unknown) =>
          e as { getResponse(): { code: string; details: { providerMessage: string } } },
      );
    const body = (
      err as { getResponse(): { code: string; details: { providerMessage: string } } }
    ).getResponse();
    expect(body.code).toBe('SUBSCRIPTION_PROVIDER_ERROR');
    expect(body.details.providerMessage.length).toBeLessThanOrEqual(200);
    expect(body.details.providerMessage).toContain('***');
    expect(body.details.providerMessage).not.toContain('1234567890123');
  });

  it('never puts the key secret into an error or a thrown message (401 and network failure)', async () => {
    for (const reply of [json(401, { error: { description: KEY_SECRET } }), netError]) {
      const { impl } = scripted([reply]);
      const err: unknown = await make(impl)
        .fetchPlan('plan_1')
        .catch((e: unknown) => e);
      expect(JSON.stringify(err)).not.toContain(KEY_SECRET);
      expect(String((err as Error).message)).not.toContain(KEY_SECRET);
    }
  });

  describe('checkout signature (payment_id|subscription_id, key secret)', () => {
    const sign = (data: string, secret = KEY_SECRET) =>
      createHmac('sha256', secret).update(data).digest('hex');
    const p = make(scripted([]).impl);

    it('accepts the documented order and secret', () => {
      expect(
        p.verifyCheckoutSignature({
          paymentId: 'pay_abc',
          subscriptionId: 'sub_xyz',
          signature: sign('pay_abc|sub_xyz'),
        }),
      ).toBe(true);
    });

    it('rejects the ORDER-style signature (order_id|payment_id order), another subscription, another secret and garbage', () => {
      const bad = [
        sign('sub_xyz|pay_abc'),
        sign('pay_abc|sub_other'),
        sign('pay_abc|sub_xyz', 'another-secret'),
        'deadbeef',
        '',
      ];
      for (const signature of bad) {
        expect(
          p.verifyCheckoutSignature({ paymentId: 'pay_abc', subscriptionId: 'sub_xyz', signature }),
        ).toBe(false);
      }
    });
  });

  it('maps statuses, leaving unknown ones null', () => {
    for (const s of [
      'created',
      'authenticated',
      'active',
      'pending',
      'halted',
      'paused',
      'cancelled',
      'completed',
      'expired',
    ]) {
      expect(mapProviderStatus(s)).toBe(s);
    }
    expect(mapProviderStatus('whatever')).toBeNull();
    expect(mapProviderStatus(undefined)).toBeNull();
  });
});
