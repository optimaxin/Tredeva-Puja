import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateEnv } from '../../../config/env.js';
import { SLOT_ISO } from '../../bookings/testing/kit.js';
import { createRealtimeKit, type RealtimeKit } from '../../realtime/testing/kit.js';
import { FakeMaskedCallProvider, InMemoryMaskedCallRepository } from '../testing/in-memory-masked-call.js';
import { ExotelMaskedCallProvider } from './exotel.provider.js';
import { MaskedCallProviderError } from './masked-call.provider.js';
import { IN_FLIGHT_WINDOW_MS, MaskedCallsService, mapExotelStatus } from './masked-calls.service.js';
import type { CallPartyPhones } from './party-phones.js';

const TOKEN = 'a-long-webhook-token-0123456789abcdef';
const EXOTEL = {
  EXOTEL_ENABLED: 'true',
  EXOTEL_ACCOUNT_SID: 'tredeva1',
  EXOTEL_API_KEY: 'key',
  EXOTEL_API_TOKEN: 'secret-api-token',
  EXOTEL_CALLER_ID: '08012345678',
  EXOTEL_WEBHOOK_TOKEN: TOKEN,
  EXOTEL_STATUS_CALLBACK_URL: 'https://api.example.com/api/v1/webhooks/exotel/call-status',
};
const START = new Date(SLOT_ISO).getTime();
const MIN = 60_000;
const CUSTOMER_PHONE = '+919811100001';
const PANDIT_PHONE = '+919822200002';
const code = (e: unknown) => (e as { getResponse(): { code: string } }).getResponse().code;

class MapPhones implements CallPartyPhones {
  readonly byUser = new Map<string, string>();
  phoneOf(id: string) {
    return Promise.resolve(this.byUser.get(id) ?? null);
  }
}

let kit: RealtimeKit;
let repo: InMemoryMaskedCallRepository;
let provider: FakeMaskedCallProvider;
let phones: MapPhones;
let svc: MaskedCallsService;
const at = (ms: number) => {
  kit.time.now = new Date(ms);
};

async function setup(env: Record<string, string> = EXOTEL) {
  kit = createRealtimeKit({ env });
  repo = new InMemoryMaskedCallRepository();
  provider = new FakeMaskedCallProvider();
  phones = new MapPhones();
  svc = new MaskedCallsService(kit.env, repo, provider, phones, kit.access, kit.limiter, kit.clock);
  const j = await kit.assigned();
  phones.byUser.set(j.customer.id, CUSTOMER_PHONE);
  phones.byUser.set(j.pandit.user.id, PANDIT_PHONE);
  at(START - 10 * MIN);
  return j;
}

describe('MaskedCallsService.request', () => {
  it('bridges the initiator to the other party, records a row, and returns only an id', async () => {
    const { customer, pandit, bookingId } = await setup();
    const out = await svc.request(customer, bookingId, 'customer');
    expect(out.status).toBe('requested');
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]).toMatchObject({ from: CUSTOMER_PHONE, to: PANDIT_PHONE, customField: out.callId });
    expect(provider.requests[0]!.statusCallbackUrl).toBe(`${EXOTEL.EXOTEL_STATUS_CALLBACK_URL}?token=${TOKEN}`);
    expect(repo.rows[0]).toMatchObject({ bookingId, initiatorUserId: customer.id, initiatorParty: 'customer', providerCallId: 'fake-call-1' });
    // The pandit side dials the other way round.
    at(START - 1 * MIN + IN_FLIGHT_WINDOW_MS + 1);
    await svc.request(pandit.user, bookingId, 'pandit');
    expect(provider.requests[1]).toMatchObject({ from: PANDIT_PHONE, to: CUSTOMER_PHONE });
    // Neither number appears in anything stored or returned.
    expect(JSON.stringify([out, repo.rows])).not.toMatch(/\+91|9811100001|9822200002/);
  });

  it('is invisible to strangers (404), to the wrong party route, and to the wrong role', async () => {
    const { customer, pandit, bookingId } = await setup();
    const stranger = kit.panditUser().user;
    await expect(svc.request(stranger, bookingId, 'pandit')).rejects.toSatisfy((e) => code(e) === 'JOB_NOT_FOUND');
    await expect(svc.request(pandit.user, bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'BOOKING_NOT_FOUND');
    await expect(svc.request(customer, bookingId, 'pandit')).rejects.toSatisfy((e) => code(e) === 'JOB_NOT_FOUND');
    expect(provider.requests).toHaveLength(0);
  });

  it('only inside the call window', async () => {
    const { customer, bookingId } = await setup();
    at(START - 31 * MIN);
    await expect(svc.request(customer, bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'CALL_NOT_ALLOWED');
    at(START + 120 * MIN + 121 * MIN);
    await expect(svc.request(customer, bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'CALL_NOT_ALLOWED');
  });

  it('only for an active booking: a completed one is refused', async () => {
    kit = createRealtimeKit({ env: EXOTEL });
    repo = new InMemoryMaskedCallRepository();
    provider = new FakeMaskedCallProvider();
    phones = new MapPhones();
    svc = new MaskedCallsService(kit.env, repo, provider, phones, kit.access, kit.limiter, kit.clock);
    const done = await kit.assigned('completed');
    phones.byUser.set(done.customer.id, CUSTOMER_PHONE);
    at(START);
    await expect(svc.request(done.customer, done.bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'CALL_NOT_ALLOWED');
    expect(provider.requests).toHaveLength(0);
  });

  it('is 503 MASKED_CALLS_DISABLED when off (the default) or when the provider is not configured', async () => {
    const { customer, bookingId } = await setup({});
    await expect(svc.request(customer, bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'MASKED_CALLS_DISABLED');
    const j = await setup();
    provider.configured = false;
    await expect(svc.request(j.customer, j.bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'MASKED_CALLS_DISABLED');
    expect(repo.rows).toHaveLength(0);
  });

  it('409 CALL_NUMBER_UNAVAILABLE with the same answer whichever side has no number', async () => {
    const { customer, pandit, bookingId } = await setup();
    phones.byUser.delete(pandit.user.id);
    const a = (await svc.request(customer, bookingId, 'customer').catch((e: unknown) => e)) as { getResponse(): unknown };
    phones.byUser.set(pandit.user.id, PANDIT_PHONE);
    phones.byUser.delete(customer.id);
    const b = (await svc.request(customer, bookingId, 'customer').catch((e: unknown) => e)) as { getResponse(): unknown };
    expect(code(a)).toBe('CALL_NUMBER_UNAVAILABLE');
    expect(a.getResponse()).toEqual(b.getResponse());
    expect(provider.requests).toHaveLength(0);
  });

  it('rate limits per booking and user (3 per 10 minutes), and blocks a second call while one is in flight', async () => {
    const { customer, bookingId } = await setup();
    await svc.request(customer, bookingId, 'customer');
    await expect(svc.request(customer, bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'CALL_IN_PROGRESS');
    // Finish the first call, then the limiter is what stops attempts 4+.
    for (let i = 0; i < 2; i++) {
      await svc.onStatus({ CallSid: `fake-call-${i + 1}`, Status: 'completed' });
      await svc.request(customer, bookingId, 'customer');
    }
    await svc.onStatus({ CallSid: 'fake-call-3', Status: 'completed' });
    await expect(svc.request(customer, bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'RATE_LIMITED');
  });

  it('a provider failure marks the row failed, answers 502 and logs no number or provider body', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const { customer, bookingId } = await setup();
    provider.failWith = new MaskedCallProviderError(400, 'rejected');
    await expect(svc.request(customer, bookingId, 'customer')).rejects.toSatisfy((e) => code(e) === 'CALL_PROVIDER_ERROR');
    expect(repo.rows[0]).toMatchObject({ status: 'failed', failureReason: 'rejected' });
    const logged = JSON.stringify([...warn.mock.calls, ...log.mock.calls]);
    expect(logged).not.toMatch(/\+91|98\d{8}|secret-api-token/);
    // A failed call does not block a retry.
    await svc.request(customer, bookingId, 'customer');
    warn.mockRestore();
    log.mockRestore();
  });
});

describe('MaskedCallsService status callback', () => {
  afterEach(() => vi.restoreAllMocks());
  const request = async () => {
    const j = await setup();
    const out = await svc.request(j.customer, j.bookingId, 'customer');
    return { out, sid: 'fake-call-1' };
  };

  it('maps Exotel statuses and ignores unknown ones', () => {
    expect(mapExotelStatus('completed')).toBe('completed');
    expect(mapExotelStatus('no-answer')).toBe('no_answer');
    expect(mapExotelStatus('Busy')).toBe('busy');
    expect(mapExotelStatus('in-progress')).toBe('in_progress');
    expect(mapExotelStatus('something-new')).toBeNull();
  });

  it('completes the call by provider sid with its duration', async () => {
    const { sid } = await request();
    await svc.onStatus({ CallSid: sid, Status: 'completed', ConversationDuration: '42' });
    expect(repo.rows[0]).toMatchObject({ status: 'completed', durationSeconds: 42 });
    expect(repo.rows[0]!.endedAt).not.toBeNull();
  });

  it('finds the call by our custom field when the sid is missing', async () => {
    const { out } = await request();
    await svc.onStatus({ CustomField: out.callId, Status: 'busy' });
    expect(repo.rows[0]!.status).toBe('busy');
  });

  it('a terminal call is never changed by a replayed or reordered callback', async () => {
    const { sid } = await request();
    await svc.onStatus({ CallSid: sid, Status: 'completed', Duration: 30 });
    await svc.onStatus({ CallSid: sid, Status: 'in-progress' });
    await svc.onStatus({ CallSid: sid, Status: 'failed' });
    expect(repo.rows[0]).toMatchObject({ status: 'completed', durationSeconds: 30 });
  });

  it('acknowledges junk, unknown statuses and unknown calls without error', async () => {
    await request();
    for (const body of [null, 'x', {}, { Status: 'completed' }, { CallSid: 'nope', Status: 'completed' }, { CallSid: 'fake-call-1', Status: 'weird' }]) {
      await expect(svc.onStatus(body)).resolves.toEqual({ status: 'ok' });
    }
    expect(repo.rows[0]!.status).toBe('requested');
  });

  it('checks the webhook token in constant time and refuses a missing or wrong one', async () => {
    await setup();
    expect(svc.verifyToken(TOKEN)).toBe(true);
    expect(svc.verifyToken(`${TOKEN}x`)).toBe(false);
    expect(svc.verifyToken('')).toBe(false);
    expect(svc.verifyToken(undefined)).toBe(false);
  });
});

describe('ExotelMaskedCallProvider', () => {
  const env = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', ...EXOTEL });
  const req = { from: CUSTOMER_PHONE, to: PANDIT_PHONE, customField: 'id-1', statusCallbackUrl: 'https://x/cb?token=t' };

  it('posts form fields with basic auth to the account connect endpoint and returns the Call Sid', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify({ Call: { Sid: 'abc123' } }), { status: 200 }));
    }) as unknown as typeof fetch;
    const out = await new ExotelMaskedCallProvider(env, fetchFn).connect(req);
    expect(out).toEqual({ providerCallId: 'abc123' });
    expect(calls[0]!.url).toBe('https://api.exotel.com/v1/Accounts/tredeva1/Calls/connect.json');
    const form = new URLSearchParams(calls[0]!.init.body as URLSearchParams);
    expect(Object.fromEntries(form)).toMatchObject({
      From: CUSTOMER_PHONE,
      To: PANDIT_PHONE,
      CallerId: '08012345678',
      CallType: 'trans',
      CustomField: 'id-1',
      StatusCallback: 'https://x/cb?token=t',
    });
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from('key:secret-api-token').toString('base64')}`);
  });

  it('maps HTTP errors, network errors and a bad body to number-free provider errors', async () => {
    const mk = (f: () => Promise<Response>) => new ExotelMaskedCallProvider(env, f as unknown as typeof fetch).connect(req).catch((e: Error) => e);
    const http = (await mk(() => Promise.resolve(new Response(`bad number ${CUSTOMER_PHONE}`, { status: 400 })))) as MaskedCallProviderError;
    expect(http).toMatchObject({ httpStatus: 400, reason: 'rejected' });
    expect(http.message).not.toContain('+91');
    expect(await mk(() => Promise.reject(new Error(`ECONNRESET ${CUSTOMER_PHONE}`)))).toMatchObject({ reason: 'unreachable', httpStatus: null });
    expect(await mk(() => Promise.resolve(new Response('{}', { status: 200 })))).toMatchObject({ reason: 'rejected' });
  });

  it('is configured only with the flag and every value, and the env refuses a half setup', () => {
    expect(new ExotelMaskedCallProvider(env).isConfigured()).toBe(true);
    const off = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test' });
    expect(new ExotelMaskedCallProvider(off).isConfigured()).toBe(false);
    expect(() => validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', EXOTEL_ENABLED: 'true' })).toThrow();
  });
});
