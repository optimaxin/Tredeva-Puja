import { PayoutAmbiguousError, PayoutRejectedError } from '../errors.js';
import {
  mapPayoutStatus,
  payoutMode,
  RazorpayXPayoutProvider,
} from './razorpayx-payout.provider.js';

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function make(responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method!,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    const r = responses.shift()!;
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
  }) as unknown as typeof fetch;
  const p = new RazorpayXPayoutProvider({
    keyId: 'rzp_test_k',
    keySecret: 'secret-xyz',
    accountNumber: '2323230012345678',
    fetchImpl,
  });
  return { p, calls };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const input = {
  idempotencyKey: 'pay-1',
  amountPaise: 123_400,
  account: { holder: 'Ramesh Sharma', accountNumber: '50100123456789', ifsc: 'HDFC0001234' },
  reference: '0b7f3d1e-0000-4000-8000-000000000001',
  narration: 'x',
};

describe('RazorpayXPayoutProvider', () => {
  it('creates contact, fund account, then the payout with the idempotency header and our reference', async () => {
    const { p, calls } = make([
      json({ id: 'cont_1' }),
      json({ id: 'fa_1' }),
      json({ id: 'pout_1', status: 'queued', amount: 123_400, reference_id: input.reference }),
    ]);
    const r = await p.createPayout(input);
    expect(r).toMatchObject({
      payoutId: 'pout_1',
      status: 'queued',
      amountPaise: 123_400,
      reference: input.reference,
    });
    expect(
      calls.map((c) => `${c.method} ${c.url.replace('https://api.razorpay.com/v1', '')}`),
    ).toEqual(['POST /contacts', 'POST /fund_accounts', 'POST /payouts']);
    const pay = calls[2]!;
    expect(pay.headers['X-Payout-Idempotency']).toBe('pay-1');
    expect(pay.headers['Authorization']).toBe(
      `Basic ${Buffer.from('rzp_test_k:secret-xyz').toString('base64')}`,
    );
    expect(pay.body).toMatchObject({
      account_number: '2323230012345678',
      fund_account_id: 'fa_1',
      amount: 123_400,
      currency: 'INR',
      mode: 'IMPS',
      purpose: 'payout',
      queue_if_low_balance: false,
      reference_id: input.reference,
    });
    expect((pay.body as { narration: string }).narration).toMatch(/^[A-Za-z0-9 ]{1,30}$/);
    expect(calls[1]!.body).toMatchObject({
      contact_id: 'cont_1',
      account_type: 'bank_account',
      bank_account: {
        name: 'Ramesh Sharma',
        ifsc: 'HDFC0001234',
        account_number: '50100123456789',
      },
    });
  });

  it('a 4xx is a definitive rejection (digits masked); 5xx, 429 and network errors are ambiguous; creates are not retried', async () => {
    const a = make([
      json(
        { error: { code: 'BAD_REQUEST_ERROR', description: 'Account 50100123456789 invalid' } },
        400,
      ),
    ]);
    await expect(a.p.createPayout(input)).rejects.toMatchObject({
      code: 'BAD_REQUEST_ERROR',
      description: 'Account *** invalid',
    });
    expect(a.calls).toHaveLength(1);
    for (const r of [json({}, 502), json({}, 429), new Error('socket hang up')]) {
      const b = make([r]);
      await expect(b.p.createPayout(input)).rejects.toBeInstanceOf(PayoutAmbiguousError);
      expect(b.calls).toHaveLength(1);
    }
    const c = make([json({ id: 'cont_1' }), json({ id: 'fa_1' }), json({}, 503)]);
    await expect(c.p.createPayout(input)).rejects.toBeInstanceOf(PayoutAmbiguousError);
    expect(c.calls).toHaveLength(3);
    expect(PayoutRejectedError).toBeDefined();
  });

  it('fetches by id and maps status text without inventing success', async () => {
    const { p } = make([
      json({ id: 'pout_9', status: 'processed', amount: 500, utr: 'UTR9', reference_id: 'r' }),
    ]);
    expect(await p.fetchPayout('pout_9')).toMatchObject({ status: 'processed', utr: 'UTR9' });
    expect(mapPayoutStatus('pending')).toBe('queued');
    expect(mapPayoutStatus('rejected')).toBe('failed');
    expect(mapPayoutStatus('cancelled')).toBe('failed');
    expect(mapPayoutStatus('reversed')).toBe('reversed');
    expect(mapPayoutStatus('something_new')).toBe('queued');
    expect(mapPayoutStatus(undefined)).toBe('queued');
  });

  it('an unknown payout id answers 404 without an error object: definitive, code HTTP_404 (seen live)', async () => {
    const { p } = make([json({ message: 'no Route matched with those values' }, 404)]);
    await expect(p.fetchPayout('pout_nope')).rejects.toMatchObject({ code: 'HTTP_404' });
  });

  it('mode: IMPS up to Rs 2,00,000, NEFT above', () => {
    expect(payoutMode(20_000_000)).toBe('IMPS');
    expect(payoutMode(20_000_001)).toBe('NEFT');
  });
});
