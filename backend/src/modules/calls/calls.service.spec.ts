import { createHmac, timingSafeEqual } from 'node:crypto';
import { SLOT_ISO } from '../bookings/testing/kit.js';
import { createRealtimeKit, type RealtimeKit } from '../realtime/testing/kit.js';
import {
  callAllowed,
  CALL_CLOSES_AFTER_MS,
  CALL_OPENS_BEFORE_MS,
  CALL_TOKEN_TTL_SECONDS,
} from './call-window.js';
import { callRoom, signLiveKitToken, toWsUrl } from './livekit-token.js';

const LIVEKIT = {
  LIVEKIT_URL: 'https://livekit.example.com',
  LIVEKIT_API_KEY: 'APIkey123',
  LIVEKIT_API_SECRET: 'a-very-long-livekit-api-secret-for-tests',
};
const SECRET = LIVEKIT.LIVEKIT_API_SECRET;
const START = new Date(SLOT_ISO).getTime();
const MIN = 60_000;
const DURATION = 120; // the kit's offline puja

let kit: RealtimeKit;
const code = (e: unknown) => (e as { getResponse(): { code: string } }).getResponse().code;
const at = (ms: number) => {
  kit.time.now = new Date(ms);
};

interface Jwt {
  header: { alg: string; typ: string };
  payload: {
    iss: string;
    sub: string;
    iat: number;
    nbf: number;
    exp: number;
    video: Record<string, unknown>;
  };
  signatureOk(secret: string): boolean;
}
/** Decodes the token and verifies its HS256 signature independently of the implementation. */
function decode(token: string): Jwt {
  const [h, p, s] = token.split('.') as [string, string, string];
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString()),
    payload: JSON.parse(Buffer.from(p, 'base64url').toString()),
    signatureOk: (secret) => {
      const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest();
      const actual = Buffer.from(s, 'base64url');
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    },
  };
}

beforeEach(() => {
  kit = createRealtimeKit({ env: LIVEKIT });
});

describe('callAllowed (pure window)', () => {
  const input = (status: Parameters<typeof callAllowed>[0]['status'] = 'pandit_assigned') => ({
    status,
    scheduledFor: new Date(START),
    durationMinutes: DURATION,
  });

  it('opens 30 min before the slot and closes 120 min after it ends, inclusive', () => {
    expect(CALL_OPENS_BEFORE_MS).toBe(30 * MIN);
    expect(CALL_CLOSES_AFTER_MS).toBe(120 * MIN);
    expect(callAllowed(input(), new Date(START - 30 * MIN - 1))).toBe(false);
    expect(callAllowed(input(), new Date(START - 30 * MIN))).toBe(true);
    expect(callAllowed(input(), new Date(START + (DURATION + 120) * MIN))).toBe(true);
    expect(callAllowed(input(), new Date(START + (DURATION + 120) * MIN + 1))).toBe(false);
  });

  it('allows exactly the four live statuses', () => {
    const now = new Date(START);
    for (const s of [
      'pandit_assigned',
      'pandit_en_route',
      'pandit_arrived',
      'in_progress',
    ] as const) {
      expect(callAllowed(input(s), now)).toBe(true);
    }
    for (const s of [
      'created',
      'payment_pending',
      'confirmed',
      'completed',
      'cancelled',
      'reviewed',
      'failed',
      'refunded',
    ] as const) {
      expect(callAllowed(input(s), now)).toBe(false);
    }
  });
});

describe('signLiveKitToken', () => {
  const now = new Date('2026-12-03T04:00:00Z');
  const sign = () =>
    signLiveKitToken({
      apiKey: 'K',
      apiSecret: SECRET,
      identity: 'user-1',
      room: 'booking-x',
      ttlSeconds: 900,
      now,
    });

  it('is a verifiable HS256 JWT and fails verification with any other secret', () => {
    const jwt = decode(sign());
    expect(jwt.header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(jwt.signatureOk(SECRET)).toBe(true);
    expect(jwt.signatureOk('another-secret')).toBe(false);
    const tampered = sign().replace(
      /\.[^.]+\./,
      `.${Buffer.from('{"sub":"admin"}').toString('base64url')}.`,
    );
    expect(decode(tampered).signatureOk(SECRET)).toBe(false);
  });

  it('carries issuer, identity and an exact 15 min lifetime', () => {
    const { payload } = decode(sign());
    const iat = Math.floor(now.getTime() / 1000);
    expect(payload).toMatchObject({ iss: 'K', sub: 'user-1', iat, nbf: iat, exp: iat + 900 });
  });

  it('grants joining this room only, microphone audio and subscribe: no video, data or admin', () => {
    const { video } = decode(sign()).payload;
    expect(video).toMatchObject({
      room: 'booking-x',
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canPublishSources: ['microphone'],
      roomAdmin: false,
      roomCreate: false,
      roomList: false,
      roomRecord: false,
    });
  });

  it('names rooms booking-<id> and maps http(s) urls to ws(s)', () => {
    expect(callRoom('abc')).toBe('booking-abc');
    expect(toWsUrl('https://x.example.com')).toBe('wss://x.example.com');
    expect(toWsUrl('http://localhost:7880')).toBe('ws://localhost:7880');
    expect(toWsUrl('wss://x.example.com')).toBe('wss://x.example.com');
  });
});

describe('CallsService.issueToken', () => {
  it('issues a signed 15 min token for the customer and the assigned pandit, scoped to the booking room', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    at(START - 10 * MIN);
    for (const [who, expected] of [
      [customer, 'customer'],
      [pandit.user, 'pandit'],
    ] as const) {
      const out = await kit.calls.issueToken(who, bookingId, expected);
      expect(out.url).toBe('wss://livekit.example.com');
      expect(out.room).toBe(`booking-${bookingId}`);
      expect(out.expiresAt).toBe(
        new Date(START - 10 * MIN + CALL_TOKEN_TTL_SECONDS * 1000).toISOString(),
      );
      const jwt = decode(out.token);
      expect(jwt.signatureOk(SECRET)).toBe(true);
      expect(jwt.payload).toMatchObject({ iss: LIVEKIT.LIVEKIT_API_KEY, sub: who.id });
      expect(jwt.payload.video).toMatchObject({
        room: out.room,
        roomJoin: true,
        canPublishData: false,
        roomAdmin: false,
      });
      expect(jwt.payload.exp - jwt.payload.nbf).toBe(900);
      expect(jwt.payload.exp * 1000).toBe(new Date(out.expiresAt).getTime());
    }
  });

  it('answers "not found" to strangers, admins, other pandits and the wrong route role', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    at(START);
    const admin = { ...kit.user(), roles: ['admin' as const] };
    for (const who of [kit.user(), admin, kit.panditUser().user]) {
      await expect(kit.calls.issueToken(who, bookingId, 'customer')).rejects.toSatisfy(
        (e) => code(e) === 'BOOKING_NOT_FOUND',
      );
    }
    await expect(kit.calls.issueToken(customer, bookingId, 'pandit')).rejects.toSatisfy(
      (e) => code(e) === 'JOB_NOT_FOUND',
    );
    await expect(kit.calls.issueToken(pandit.user, bookingId, 'customer')).rejects.toSatisfy(
      (e) => code(e) === 'BOOKING_NOT_FOUND',
    );
    expect(kit.callRepo.sessions).toHaveLength(0);
  });

  it('is CALL_NOT_ALLOWED (403) one millisecond before and after the window, allowed on both edges', async () => {
    const { customer, bookingId } = await kit.assigned();
    at(START - 30 * MIN - 1);
    await expect(kit.calls.issueToken(customer, bookingId, 'customer')).rejects.toMatchObject({
      status: 403,
    });
    at(START - 30 * MIN);
    await expect(kit.calls.issueToken(customer, bookingId, 'customer')).resolves.toBeDefined();
    at(START + (DURATION + 120) * MIN);
    await expect(kit.calls.issueToken(customer, bookingId, 'customer')).resolves.toBeDefined();
    at(START + (DURATION + 120) * MIN + 1);
    await expect(kit.calls.issueToken(customer, bookingId, 'customer')).rejects.toSatisfy(
      (e) => code(e) === 'CALL_NOT_ALLOWED',
    );
  });

  it('is CALL_NOT_ALLOWED for a booking without a pandit yet', async () => {
    const { u, detail } = await kit.booked();
    at(START);
    await expect(kit.calls.issueToken(u, detail.id, 'customer')).rejects.toSatisfy(
      (e) => code(e) === 'CALL_NOT_ALLOWED',
    );
  });

  it('is CALL_NOT_ALLOWED once the booking is completed', async () => {
    const done = await kit.assigned('completed');
    at(START);
    await expect(kit.calls.issueToken(done.customer, done.bookingId, 'customer')).rejects.toSatisfy(
      (e) => code(e) === 'CALL_NOT_ALLOWED',
    );
  });

  it('is CALL_NOT_ALLOWED once the booking is cancelled', async () => {
    const c = await kit.assigned();
    await kit.transitions.apply(
      c.bookingId,
      'cancel',
      { userId: c.customer.id, role: 'customer' },
      { reason: 'x' },
    );
    at(START);
    await expect(kit.calls.issueToken(c.customer, c.bookingId, 'customer')).rejects.toSatisfy(
      (e) => code(e) === 'CALL_NOT_ALLOWED',
    );
  });

  it('works for every live status', async () => {
    const all = [];
    for (const to of [
      'pandit_assigned',
      'pandit_en_route',
      'pandit_arrived',
      'in_progress',
    ] as const) {
      all.push(await kit.assigned(to));
    }
    at(START);
    for (const a of all) {
      await expect(
        kit.calls.issueToken(a.pandit.user, a.bookingId, 'pandit'),
      ).resolves.toBeDefined();
    }
  });

  it('records a session per issuance and a call_started event for the first call only', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    at(START);
    await kit.calls.issueToken(customer, bookingId, 'customer');
    await kit.calls.issueToken(pandit.user, bookingId, 'pandit');
    expect(
      kit.callRepo.sessions.map((s) => ({
        userId: s.userId,
        party: s.party,
        bookingId: s.bookingId,
      })),
    ).toEqual([
      { userId: customer.id, party: 'customer', bookingId },
      { userId: pandit.user.id, party: 'pandit', bookingId },
    ]);
    expect(
      kit.callRepo.sessions[0]!.expiresAt.getTime() - kit.callRepo.sessions[0]!.issuedAt.getTime(),
    ).toBe(15 * MIN);
    expect(kit.callRepo.startedEvents).toEqual([bookingId]);
  });

  it('rings the OTHER party: call.incoming over the socket and an urgent notification, never with the token', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    at(START);
    const out = await kit.calls.issueToken(customer, bookingId, 'customer');
    const rings = kit.gateway.of('call.incoming');
    expect(rings).toHaveLength(1);
    expect(rings[0]).toMatchObject({
      rooms: [`user:${pandit.user.id}`],
      payload: { bookingId, from: 'customer' },
    });
    expect(kit.notifier.calls).toHaveLength(1);
    expect(kit.notifier.calls[0]).toMatchObject({
      userId: pandit.user.id,
      data: { bookingId, fromRole: 'customer' },
    });
    expect(JSON.stringify([rings, kit.notifier.calls])).not.toContain(out.token);

    await kit.calls.issueToken(pandit.user, bookingId, 'pandit');
    expect(kit.gateway.of('call.incoming')[1]).toMatchObject({
      rooms: [`user:${customer.id}`],
      payload: { from: 'pandit' },
    });
  });

  it('a failing notification does not fail the issuance', async () => {
    const { customer, bookingId } = await kit.assigned();
    at(START);
    kit.notifier.failWith = new Error('push down');
    await expect(kit.calls.issueToken(customer, bookingId, 'customer')).resolves.toMatchObject({
      room: `booking-${bookingId}`,
    });
  });

  it('limits repeated attempts per booking and user (6 per 10 minutes)', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    at(START);
    for (let i = 0; i < 6; i++) await kit.calls.issueToken(customer, bookingId, 'customer');
    await expect(kit.calls.issueToken(customer, bookingId, 'customer')).rejects.toMatchObject({
      status: 429,
    });
    await expect(kit.calls.issueToken(pandit.user, bookingId, 'pandit')).resolves.toBeDefined();
    kit.advance(10 * MIN + 1);
    await expect(kit.calls.issueToken(customer, bookingId, 'customer')).resolves.toBeDefined();
  });
});

describe('without LiveKit configuration', () => {
  it.each([
    ['nothing set', {}],
    ['url missing', { LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's'.repeat(32) }],
    ['key missing', { LIVEKIT_URL: LIVEKIT.LIVEKIT_URL, LIVEKIT_API_SECRET: 's'.repeat(32) }],
    ['secret missing', { LIVEKIT_URL: LIVEKIT.LIVEKIT_URL, LIVEKIT_API_KEY: 'k' }],
  ])('answers 503 CALLS_NOT_CONFIGURED (%s) and records nothing', async (_n, env) => {
    const k = createRealtimeKit({ env });
    expect(k.calls.isConfigured()).toBe(false);
    const { customer, bookingId } = await k.assigned();
    k.time.now = new Date(START);
    const err = await k.calls.issueToken(customer, bookingId, 'customer').catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 503 });
    expect(code(err)).toBe('CALLS_NOT_CONFIGURED');
    expect(k.callRepo.sessions).toHaveLength(0);
    expect(k.gateway.of('call.incoming')).toHaveLength(0);
  });

  it('still hides the booking from a stranger (404 before 503)', async () => {
    const k = createRealtimeKit();
    const { bookingId } = await k.assigned();
    k.time.now = new Date(START);
    await expect(k.calls.issueToken(k.user(), bookingId, 'customer')).rejects.toSatisfy(
      (e) => code(e) === 'BOOKING_NOT_FOUND',
    );
  });

  it('is configured when all three variables are present', () => {
    expect(kit.calls.isConfigured()).toBe(true);
  });
});
