import { RazorpayRouteProvider } from './razorpay-route.provider.js';
import { mapLinkedAccountStatus } from './route-provider.js';

const KEY_ID = 'rzp_test_routekey';
const KEY_SECRET = 'route_key_secret_for_tests';
const BASIC = `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`;

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A scripted fetch: each call takes the next reply (a Response, or a function that throws to simulate a network error). */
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

const make = (fetchImpl: typeof fetch, over: Record<string, unknown> = {}) =>
  new RazorpayRouteProvider({
    keyId: KEY_ID,
    keySecret: KEY_SECRET,
    fetchImpl,
    sleep: () => Promise.resolve(),
    baseUrl: 'https://rzp.test',
    ...over,
  });

const netError = () => {
  throw new TypeError('fetch failed');
};

const accountInput = {
  referenceId: 'temple-uuid',
  legalBusinessName: 'Shri Kashi Vishwanath Temple Trust',
  businessType: 'trust',
  email: 'trust@example.org',
  phone: '9876543210',
  contactName: 'Ramesh Pandey',
  category: 'others',
  subcategory: 'religious',
  registeredAddress: {
    street1: '1 Temple Road',
    city: 'Varanasi',
    state: 'UTTAR PRADESH',
    postalCode: '221001',
  },
  pan: 'AAATK1234F',
};

describe('RazorpayRouteProvider: linked account requests', () => {
  it('POST /v2/accounts with Basic auth and the documented body (type route, address under profile.addresses.registered)', async () => {
    const { impl, calls } = scripted([json(200, { id: 'acc_ABC', status: 'created' })]);
    const out = await make(impl).createLinkedAccount(accountInput);
    expect(out).toEqual({ accountId: 'acc_ABC', status: 'created' });
    expect(calls).toHaveLength(1);
    const c = calls[0]!;
    expect(c.method).toBe('POST');
    expect(c.url).toBe('https://rzp.test/v2/accounts');
    expect(c.headers['Authorization']).toBe(BASIC);
    expect(c.body).toEqual({
      email: 'trust@example.org',
      phone: '9876543210',
      type: 'route',
      reference_id: 'temple-uuid',
      legal_business_name: 'Shri Kashi Vishwanath Temple Trust',
      business_type: 'trust',
      contact_name: 'Ramesh Pandey',
      profile: {
        category: 'others',
        subcategory: 'religious',
        addresses: {
          registered: {
            street1: '1 Temple Road',
            city: 'Varanasi',
            state: 'UTTAR PRADESH',
            postal_code: '221001',
            country: 'IN',
          },
        },
      },
      legal_info: { pan: 'AAATK1234F' },
    });
  });

  it('POST /v2/accounts/:id/stakeholders', async () => {
    const { impl, calls } = scripted([json(200, { id: 'sth_1' })]);
    const out = await make(impl).addStakeholder('acc_ABC', {
      name: 'Ramesh Pandey',
      email: 'r@example.org',
      percentageOwnership: 51.5,
      phone: '9876543210',
      pan: 'ABCPE1234F',
      director: true,
    });
    expect(out).toEqual({ stakeholderId: 'sth_1' });
    expect(calls[0]!.url).toBe('https://rzp.test/v2/accounts/acc_ABC/stakeholders');
    expect(calls[0]!.body).toEqual({
      name: 'Ramesh Pandey',
      email: 'r@example.org',
      percentage_ownership: 51.5,
      relationship: { director: true, executive: false },
      phone: { primary: 9876543210 },
      kyc: { pan: 'ABCPE1234F' },
    });
  });

  it('POST /v2/accounts/:id/products asks for the route product and accepts the terms', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'acc_prd_1', activation_status: 'requested' }),
    ]);
    const out = await make(impl).requestRouteProduct('acc_ABC');
    expect(out).toEqual({ productId: 'acc_prd_1', activationStatus: 'requested' });
    expect(calls[0]!.url).toBe('https://rzp.test/v2/accounts/acc_ABC/products');
    expect(calls[0]!.body).toEqual({ product_name: 'route', tnc_accepted: true });
  });

  it('PATCH /v2/accounts/:id/products/:pid sets the settlement bank account', async () => {
    const { impl, calls } = scripted([json(200, { activation_status: 'under_review' })]);
    const out = await make(impl).updateSettlement('acc_ABC', 'acc_prd_1', {
      accountNumber: '123456789012',
      ifsc: 'HDFC0001234',
      beneficiaryName: 'Shri Kashi Vishwanath Temple Trust',
    });
    expect(out).toEqual({ activationStatus: 'under_review' });
    expect(calls[0]!.method).toBe('PATCH');
    expect(calls[0]!.url).toBe('https://rzp.test/v2/accounts/acc_ABC/products/acc_prd_1');
    expect(calls[0]!.body).toEqual({
      settlements: {
        account_number: '123456789012',
        ifsc_code: 'HDFC0001234',
        beneficiary_name: 'Shri Kashi Vishwanath Temple Trust',
      },
      tnc_accepted: true,
    });
  });

  it('a missing product id in the answer is an error, not a silent null', async () => {
    const { impl } = scripted([json(200, { activation_status: 'requested' })]);
    await expect(make(impl).requestRouteProduct('acc_ABC')).rejects.toMatchObject({ status: 502 });
  });

  it('fetchLinkedAccount reads the account and the product and mirrors the PRODUCT activation status', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'acc_ABC', status: 'created' }),
      json(200, {
        id: 'acc_prd_1',
        activation_status: 'needs_clarification',
        requirements: [{ field_reference: 'settlements.beneficiary_name', status: 'required' }],
      }),
    ]);
    const snap = await make(impl).fetchLinkedAccount('acc_ABC', 'acc_prd_1');
    expect(calls.map((c) => c.url)).toEqual([
      'https://rzp.test/v2/accounts/acc_ABC',
      'https://rzp.test/v2/accounts/acc_ABC/products/acc_prd_1',
    ]);
    expect(snap).toMatchObject({
      accountId: 'acc_ABC',
      accountStatus: 'created',
      productId: 'acc_prd_1',
      activationStatus: 'needs_clarification',
      status: 'needs_clarification',
      requirements: ['settlements.beneficiary_name'],
    });
  });

  it('a suspended ACCOUNT wins over an activated product; no product id means only the account is read', async () => {
    const a = scripted([
      json(200, { id: 'acc_ABC', status: 'suspended' }),
      json(200, { id: 'acc_prd_1', activation_status: 'activated' }),
    ]);
    expect((await make(a.impl).fetchLinkedAccount('acc_ABC', 'acc_prd_1')).status).toBe(
      'suspended',
    );
    const b = scripted([json(200, { id: 'acc_ABC', status: 'created' })]);
    const snap = await make(b.impl).fetchLinkedAccount('acc_ABC');
    expect(b.calls).toHaveLength(1);
    expect(snap).toMatchObject({ status: 'created', productId: null, activationStatus: null });
  });

  it('maps every provider state to ours', () => {
    expect(mapLinkedAccountStatus('created', 'activated')).toBe('activated');
    expect(mapLinkedAccountStatus('created', 'under_review')).toBe('under_review');
    expect(mapLinkedAccountStatus('created', 'needs_clarification')).toBe('needs_clarification');
    expect(mapLinkedAccountStatus('created', 'requested')).toBe('created');
    expect(mapLinkedAccountStatus('created', null)).toBe('created');
    expect(mapLinkedAccountStatus('created', 'suspended')).toBe('suspended');
    expect(mapLinkedAccountStatus('suspended', 'activated')).toBe('suspended');
  });
});

describe('RazorpayRouteProvider: transfers', () => {
  it('GET /v1/payments/:id/transfers maps both `status` and `transfer_status` spellings and the error object', async () => {
    const { impl, calls } = scripted([
      json(200, {
        entity: 'collection',
        items: [
          {
            id: 'trf_1',
            source: 'pay_1',
            recipient: 'acc_ABC',
            amount: 50100,
            amount_reversed: 0,
            status: 'processed',
            settlement_status: 'pending',
          },
          {
            id: 'trf_2',
            source: 'pay_1',
            recipient: 'acc_XYZ',
            amount: 100,
            transfer_status: 'partially_reversed',
            amount_reversed: 40,
          },
          {
            id: 'trf_3',
            source: 'pay_1',
            recipient: 'acc_ABC',
            amount: 5,
            status: 'failed',
            error: { code: 'BAD_REQUEST_ERROR', description: 'account 123456789012 is inactive' },
          },
        ],
      }),
    ]);
    const out = await make(impl).fetchTransfers('pay_1');
    expect(calls[0]!.url).toBe('https://rzp.test/v1/payments/pay_1/transfers');
    expect(out[0]).toMatchObject({
      transferId: 'trf_1',
      recipient: 'acc_ABC',
      amountPaise: 50100,
      status: 'processed',
      settlementStatus: 'pending',
    });
    expect(out[1]).toMatchObject({ status: 'partially_reversed', amountReversedPaise: 40 });
    expect(out[2]).toMatchObject({ status: 'failed', errorCode: 'BAD_REQUEST_ERROR' });
    // a long digit run in provider text (an account number) is masked
    expect(out[2]!.errorDescription).toBe('account *** is inactive');
  });

  it('reverseTransfer reads the transfer first, then POSTs the reversal for the amount still to reverse', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 0, status: 'processed' }),
      json(200, { id: 'rvrsl_1', entity: 'reversal', transfer_id: 'trf_1', amount: 50100 }),
    ]);
    const r = await make(impl).reverseTransfer('trf_1', 50100, 'chadawa-reversal:tx-1');
    expect(r).toEqual({
      reversalId: 'rvrsl_1',
      transferId: 'trf_1',
      amountReversedPaise: 50100,
      alreadyReversed: false,
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://rzp.test/v1/transfers/trf_1',
      'POST https://rzp.test/v1/transfers/trf_1/reversals',
    ]);
    expect(calls[1]!.body).toEqual({
      amount: 50100,
      notes: { idempotency_key: 'chadawa-reversal:tx-1' },
    });
  });

  it('reverseTransfer is idempotent: an already reversed transfer sends no second reversal', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 50100, status: 'reversed' }),
    ]);
    const r = await make(impl).reverseTransfer('trf_1', 50100, 'k');
    expect(r).toMatchObject({
      reversalId: null,
      alreadyReversed: true,
      amountReversedPaise: 50100,
    });
    expect(calls).toHaveLength(1);
  });

  it('a partial earlier reversal is topped up: only the difference is reversed (the amount is the TARGET)', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 100, status: 'partially_reversed' }),
      json(200, { id: 'rvrsl_2' }),
    ]);
    await make(impl).reverseTransfer('trf_1', 50100, 'k');
    expect((calls[1]!.body as { amount: number }).amount).toBe(50000);
  });

  it('an amount above the transfer, or zero, is refused before any reversal call', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 0 }),
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 0 }),
    ]);
    const p = make(impl);
    await expect(p.reverseTransfer('trf_1', 50101, 'k')).rejects.toMatchObject({ status: 502 });
    await expect(p.reverseTransfer('trf_1', 0, 'k')).rejects.toMatchObject({ status: 502 });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('after an AMBIGUOUS reversal failure it reads the transfer again and never blindly re-POSTs', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 0 }),
      netError, // the POST: may or may not have reached Razorpay
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 50100, status: 'reversed' }),
    ]);
    const r = await make(impl).reverseTransfer('trf_1', 50100, 'k');
    expect(r).toMatchObject({
      reversalId: null,
      amountReversedPaise: 50100,
      alreadyReversed: false,
    });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('an ambiguous reversal that did NOT happen surfaces as a retryable 503, with exactly one POST', async () => {
    const { impl, calls } = scripted([
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 0 }),
      () => json(503, {}),
      json(200, { id: 'trf_1', amount: 50100, amount_reversed: 0 }),
    ]);
    await expect(make(impl).reverseTransfer('trf_1', 50100, 'k')).rejects.toMatchObject({
      status: 503,
    });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
});

describe('RazorpayRouteProvider: retry rules and secret hygiene', () => {
  it('GET retries on a network error, 429 and 5xx (2 extra attempts) and then succeeds', async () => {
    const { impl, calls } = scripted([
      netError,
      () => json(429, {}),
      () => json(502, {}),
      json(200, { items: [] }),
    ]);
    // 3 attempts only: the 4th scripted reply is never consumed -> the third (502) fails
    await expect(make(impl).fetchTransfers('pay_1')).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(3);
    const ok = scripted([netError, () => json(500, {}), json(200, { items: [] })]);
    expect(await make(ok.impl).fetchTransfers('pay_1')).toEqual([]);
    expect(ok.calls).toHaveLength(3);
  });

  it('creates are NEVER retried (not idempotent at Razorpay): one attempt, a retryable 503', async () => {
    for (const run of [
      (p: RazorpayRouteProvider) => p.createLinkedAccount(accountInput),
      (p: RazorpayRouteProvider) =>
        p.addStakeholder('acc_ABC', { name: 'Ramesh Pandey', email: 'r@example.org' }),
      (p: RazorpayRouteProvider) => p.requestRouteProduct('acc_ABC'),
    ]) {
      const { impl, calls } = scripted([netError, json(200, { id: 'x' })]);
      await expect(run(make(impl))).rejects.toMatchObject({ status: 503 });
      expect(calls).toHaveLength(1);
    }
  });

  it('the settlement PATCH is idempotent and retries', async () => {
    const { impl, calls } = scripted([
      () => json(503, {}),
      json(200, { activation_status: 'activated' }),
    ]);
    const out = await make(impl).updateSettlement('acc_ABC', 'acc_prd_1', {
      accountNumber: '123456789012',
      ifsc: 'HDFC0001234',
      beneficiaryName: 'Trust',
    });
    expect(out.activationStatus).toBe('activated');
    expect(calls).toHaveLength(2);
  });

  it('a timeout is an ambiguous failure like a network error (the abort signal is passed to fetch)', async () => {
    let signal: AbortSignal | undefined;
    const impl = ((_url: string, init: RequestInit) => {
      signal = init.signal as AbortSignal;
      return Promise.reject(new DOMException('timed out', 'TimeoutError'));
    }) as unknown as typeof fetch;
    await expect(make(impl).requestRouteProduct('acc_ABC')).rejects.toMatchObject({ status: 503 });
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('401 / 403 (our keys) answer LINKED_ACCOUNT_ERROR / AUTH_FAILED with no provider text', async () => {
    const { impl } = scripted([
      json(401, { error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' } }),
    ]);
    try {
      await make(impl).requestRouteProduct('acc_ABC');
      expect.unreachable();
    } catch (err) {
      const body = (
        err as {
          getResponse(): {
            code: string;
            details: { providerCode: string; providerMessage: string };
          };
        }
      ).getResponse();
      expect(body.code).toBe('LINKED_ACCOUNT_ERROR');
      expect(body.details.providerCode).toBe('AUTH_FAILED');
      expect(body.details.providerMessage).toBe('');
    }
  });

  it('a 4xx becomes LINKED_ACCOUNT_ERROR with a short code and a trimmed, digit-masked description', async () => {
    const long = `bank account 987654321098 is invalid ${'x'.repeat(500)}`;
    const { impl } = scripted([
      json(400, { error: { code: 'BAD_REQUEST_ERROR', description: long } }),
    ]);
    try {
      await make(impl).updateSettlement('acc_ABC', 'acc_prd_1', {
        accountNumber: '987654321098',
        ifsc: 'HDFC0001234',
        beneficiaryName: 'T',
      });
      expect.unreachable();
    } catch (err) {
      const r = (err as { getResponse(): { details: { providerMessage: string } } }).getResponse();
      expect(r.details.providerMessage.length).toBeLessThanOrEqual(200);
      expect(r.details.providerMessage).not.toContain('987654321098');
      expect(r.details.providerMessage).toContain('bank account *** is invalid');
    }
  });

  it('neither the key secret, the Authorization header nor the bank number appears in any error or message', async () => {
    const failures = [
      scripted([netError]),
      scripted([() => json(500, { error: { description: `key ${KEY_SECRET}` } })]),
      scripted([json(400, { error: { code: 'X', description: 'bad 123456789012 request' } })]),
    ];
    for (const f of failures) {
      let text = '';
      try {
        await make(f.impl).updateSettlement('acc_ABC', 'acc_prd_1', {
          accountNumber: '123456789012',
          ifsc: 'HDFC0001234',
          beneficiaryName: 'T',
        });
      } catch (err) {
        text = JSON.stringify((err as { getResponse(): unknown }).getResponse()) + String(err);
      }
      expect(text).not.toContain(KEY_SECRET);
      expect(text).not.toContain(Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64'));
      expect(text).not.toContain('123456789012');
    }
  });
});
