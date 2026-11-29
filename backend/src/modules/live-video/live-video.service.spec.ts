import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types.js';
import { signLiveKitToken } from '../calls/livekit-token.js';
import { LIVE_TOKEN_TTL_SECONDS } from './live-session.js';
import {
  createLiveKit,
  LIVE_ENV,
  MINUTE,
  START_MS,
  DURATION,
  type LiveKit,
} from './testing/kit.js';

let k: LiveKit;
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return (e as { getResponse(): { code: string } }).getResponse().code;
  }
};
const details = async (p: Promise<unknown>) => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return (e as { getResponse(): { details?: Record<string, unknown> } }).getResponse().details;
  }
};
interface Jwt {
  payload: {
    iss: string;
    sub: string;
    iat: number;
    nbf: number;
    exp: number;
    video: Record<string, unknown>;
  };
  signatureOk: boolean;
}
function decode(token: string): Jwt {
  const [h, p, s] = token.split('.') as [string, string, string];
  const expected = createHmac('sha256', LIVE_ENV.LIVEKIT_API_SECRET).update(`${h}.${p}`).digest();
  const actual = Buffer.from(s, 'base64url');
  return {
    payload: JSON.parse(Buffer.from(p, 'base64url').toString()),
    signatureOk: actual.length === expected.length && timingSafeEqual(actual, expected),
  };
}
const stranger = (): AuthUser => k.user();

beforeEach(() => {
  k = createLiveKit();
});

describe('video token: the join window', () => {
  it('is LIVE_NOT_OPEN with details.opensAt before the window, and issues exactly from 15 min before the slot', async () => {
    const { customer, bookingId } = await k.onlineAssigned();
    k.at(START_MS - 15 * MINUTE - 1);
    expect(await code(k.live.issueToken(customer, bookingId, 'customer', false))).toBe(
      'LIVE_NOT_OPEN',
    );
    expect(await details(k.live.issueToken(customer, bookingId, 'customer', false))).toEqual({
      opensAt: new Date(START_MS - 15 * MINUTE).toISOString(),
      closesAt: new Date(START_MS + (DURATION + 60) * MINUTE).toISOString(),
    });
    k.at(START_MS - 15 * MINUTE);
    const t = await k.live.issueToken(customer, bookingId, 'customer', false);
    expect(t.room).toBe(`booking-${bookingId}`);
  });

  it('closes 60 min after the slot ends, inclusive', async () => {
    const { customer, bookingId } = await k.onlineAssigned();
    k.at(START_MS + (DURATION + 60) * MINUTE);
    await expect(k.live.issueToken(customer, bookingId, 'customer', false)).resolves.toBeDefined();
    k.at(START_MS + (DURATION + 60) * MINUTE + 1);
    expect(await code(k.live.issueToken(customer, bookingId, 'customer', false))).toBe(
      'LIVE_NOT_OPEN',
    );
  });

  it('needs a live status: a paid booking without a pandit is not open, with one it is', async () => {
    const waiting = await k.onlineAssigned('confirmed');
    k.at(START_MS);
    expect(
      await code(k.live.issueToken(waiting.customer, waiting.bookingId, 'customer', false)),
    ).toBe('LIVE_NOT_OPEN');
    k = createLiveKit();
    const ready = await k.onlineAssigned('in_progress');
    k.at(START_MS);
    expect(
      (await k.live.issueToken(ready.customer, ready.bookingId, 'customer', false)).audioOnly,
    ).toBe(false);
  });

  it('is LIVE_NOT_ONLINE_BOOKING for an offline booking (only to its own participants)', async () => {
    const { customer, bookingId } = await k.assigned();
    k.at(START_MS);
    expect(await code(k.live.issueToken(customer, bookingId, 'customer', false))).toBe(
      'LIVE_NOT_ONLINE_BOOKING',
    );
    expect(await code(k.live.issueToken(stranger(), bookingId, 'customer', false))).toBe(
      'BOOKING_NOT_FOUND',
    );
  });

  it('is 503 LIVE_NOT_CONFIGURED without LiveKit, after the window check', async () => {
    k = createLiveKit({ env: { LIVEKIT_API_SECRET: '' } });
    const { customer, bookingId } = await k.onlineAssigned();
    k.at(START_MS);
    expect(await code(k.live.issueToken(customer, bookingId, 'customer', false))).toBe(
      'LIVE_NOT_CONFIGURED',
    );
    k.at(START_MS - 60 * MINUTE);
    expect(await code(k.live.issueToken(customer, bookingId, 'customer', false))).toBe(
      'LIVE_NOT_OPEN',
    );
  });
});

describe('video token: who and what', () => {
  it('only the customer and the assigned pandit get a token; anyone else gets a 404, and the party must match the route', async () => {
    const { customer, pandit, bookingId } = await k.onlineAssigned();
    k.at(START_MS);
    await expect(k.live.issueToken(customer, bookingId, 'customer', false)).resolves.toBeDefined();
    await expect(
      k.live.issueToken(pandit!.user, bookingId, 'pandit', false),
    ).resolves.toBeDefined();
    expect(await code(k.live.issueToken(stranger(), bookingId, 'customer', false))).toBe(
      'BOOKING_NOT_FOUND',
    );
    expect(await code(k.live.issueToken(k.panditUser().user, bookingId, 'pandit', false))).toBe(
      'JOB_NOT_FOUND',
    );
    expect(await code(k.live.issueToken(pandit!.user, bookingId, 'customer', false))).toBe(
      'BOOKING_NOT_FOUND',
    );
    expect(await code(k.live.issueToken(customer, bookingId, 'pandit', false))).toBe(
      'JOB_NOT_FOUND',
    );
    const admin: AuthUser = { ...stranger(), roles: ['admin'] };
    expect(await code(k.live.issueToken(admin, bookingId, 'customer', false))).toBe(
      'BOOKING_NOT_FOUND',
    );
  });

  it('video token: THIS room only, microphone + camera, subscribe, 30 min, no data/admin/record', async () => {
    const { customer, bookingId } = await k.onlineAssigned();
    k.at(START_MS);
    const t = await k.live.issueToken(customer, bookingId, 'customer', false);
    expect(t.url).toBe('wss://livekit.example.com');
    expect(t.audioOnly).toBe(false);
    expect(t.expiresAt).toBe(new Date(START_MS + LIVE_TOKEN_TTL_SECONDS * 1000).toISOString());
    const j = decode(t.token);
    expect(j.signatureOk).toBe(true);
    expect(j.payload).toMatchObject({ iss: LIVE_ENV.LIVEKIT_API_KEY, sub: customer.id });
    expect(j.payload.exp - j.payload.iat).toBe(30 * 60);
    expect(j.payload.nbf).toBe(j.payload.iat);
    expect(j.payload.video).toEqual({
      room: `booking-${bookingId}`,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canPublishSources: ['microphone', 'camera'],
      roomAdmin: false,
      roomCreate: false,
      roomList: false,
      roomRecord: false,
      hidden: false,
    });
  });

  it('audioOnly: the same token without the camera source', async () => {
    const { pandit, bookingId } = await k.onlineAssigned();
    k.at(START_MS);
    const t = await k.live.issueToken(pandit!.user, bookingId, 'pandit', true);
    expect(t.audioOnly).toBe(true);
    expect(decode(t.token).payload.video['canPublishSources']).toEqual(['microphone']);
  });

  it('the Phase 6 audio signer is unchanged: microphone only by default', () => {
    const token = signLiveKitToken({
      apiKey: 'k',
      apiSecret: 's',
      identity: 'u',
      room: 'r',
      ttlSeconds: 900,
      now: new Date(),
    });
    const p = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
      video: { canPublishSources: string[] };
    };
    expect(p.video.canPublishSources).toEqual(['microphone']);
  });

  it('creates the session row and logs the token; rate limits a flood', async () => {
    const { customer, bookingId } = await k.onlineAssigned();
    k.at(START_MS);
    expect(k.liveRepo.sessions.has(bookingId)).toBe(false);
    await k.live.issueToken(customer, bookingId, 'customer', false);
    expect(k.liveRepo.sessions.get(bookingId)?.state).toBe('scheduled');
    expect(k.liveRepo.events.map((e) => e.kind)).toEqual(['token_issued']);
    for (let i = 0; i < 9; i++) await k.live.issueToken(customer, bookingId, 'customer', false);
    expect(await code(k.live.issueToken(customer, bookingId, 'customer', false))).toBe(
      'RATE_LIMITED',
    );
  });
});

describe('status', () => {
  it('shows state, window, canJoin, room and recording consent to both participants and nobody else', async () => {
    const { customer, pandit, bookingId } = await k.onlineAssigned();
    k.at(START_MS - 20 * MINUTE);
    const before = await k.live.status(customer, bookingId);
    expect(before).toEqual({
      state: 'scheduled',
      opensAt: new Date(START_MS - 15 * MINUTE).toISOString(),
      closesAt: new Date(START_MS + (DURATION + 60) * MINUTE).toISOString(),
      canJoin: false,
      room: `booking-${bookingId}`,
      recording: { customerConsent: false, panditConsent: false, state: 'none', enabled: true },
    });
    k.at(START_MS);
    expect((await k.live.status(pandit!.user, bookingId)).canJoin).toBe(true);
    expect(await code(k.live.status(stranger(), bookingId))).toBe('BOOKING_NOT_FOUND');
    expect(k.liveRepo.sessions.size).toBe(0); // a read never creates the row
  });

  it('canJoin is false when LiveKit is not configured; offline bookings are LIVE_NOT_ONLINE_BOOKING', async () => {
    const off = await k.assigned();
    expect(await code(k.live.status(off.customer, off.bookingId))).toBe('LIVE_NOT_ONLINE_BOOKING');
    k = createLiveKit({ env: { LIVEKIT_API_KEY: '' } });
    const { customer, bookingId } = await k.onlineAssigned();
    k.at(START_MS);
    expect((await k.live.status(customer, bookingId)).canJoin).toBe(false);
  });
});

describe('network check', () => {
  it('stores the probe and answers verdict + recommended mode, for either participant', async () => {
    const { customer, pandit, bookingId } = await k.onlineAssigned();
    expect(
      await k.live.networkCheck(customer, bookingId, { downKbps: 4000, upKbps: 2000, rttMs: 40 }),
    ).toEqual({
      verdict: 'good',
      recommendedMode: 'video',
    });
    expect(
      await k.live.networkCheck(pandit!.user, bookingId, {
        downKbps: 800,
        upKbps: 300,
        rttMs: 500,
      }),
    ).toEqual({
      verdict: 'audio_only',
      recommendedMode: 'audio',
    });
    expect(
      await k.live.networkCheck(customer, bookingId, { downKbps: 50, upKbps: 50, rttMs: 900 }),
    ).toEqual({
      verdict: 'poor',
      recommendedMode: 'audio',
    });
    expect(k.liveRepo.checks.map((c) => [c.userId === customer.id ? 'c' : 'p', c.verdict])).toEqual(
      [
        ['c', 'good'],
        ['p', 'audio_only'],
        ['c', 'poor'],
      ],
    );
  });

  it('keeps at most 20 per booking but still answers after that; strangers get a 404', async () => {
    const { customer, bookingId } = await k.onlineAssigned();
    for (let i = 0; i < 25; i++) {
      k.advance(10_000); // the limiter allows 12 per minute
      expect(
        (
          await k.live.networkCheck(customer, bookingId, {
            downKbps: 2000,
            upKbps: 2000,
            rttMs: 20,
          })
        ).verdict,
      ).toBe('good');
    }
    expect(k.liveRepo.checks).toHaveLength(20);
    expect(
      await code(k.live.networkCheck(stranger(), bookingId, { downKbps: 1, upKbps: 1, rttMs: 1 })),
    ).toBe('BOOKING_NOT_FOUND');
  });

  it('is rate limited per user', async () => {
    const { customer, bookingId } = await k.onlineAssigned();
    for (let i = 0; i < 12; i++)
      await k.live.networkCheck(customer, bookingId, { downKbps: 1, upKbps: 1, rttMs: 1 });
    expect(
      await code(k.live.networkCheck(customer, bookingId, { downKbps: 1, upKbps: 1, rttMs: 1 })),
    ).toBe('RATE_LIMITED');
  });
});

describe('recording consent', () => {
  it('stores each party separately with who gave it, and is idempotent (the first time is kept)', async () => {
    const { customer, pandit, bookingId } = await k.onlineAssigned();
    const v1 = await k.live.setConsent(customer, bookingId, 'customer', { consent: true });
    expect(v1.recording).toMatchObject({ customerConsent: true, panditConsent: false });
    const first = k.liveRepo.sessions.get(bookingId)!.recordingConsentAt;
    k.advance(MINUTE);
    await k.live.setConsent(customer, bookingId, 'customer', { consent: true });
    expect(k.liveRepo.sessions.get(bookingId)!.recordingConsentAt).toEqual(first);
    expect(k.liveRepo.sessions.get(bookingId)!.recordingConsentBy).toBe(customer.id);
    const v2 = await k.live.setConsent(pandit!.user, bookingId, 'pandit', { consent: true });
    expect(v2.recording).toMatchObject({ customerConsent: true, panditConsent: true });
    expect(k.liveRepo.sessions.get(bookingId)!.panditRecordingConsentBy).toBe(pandit!.user.id);
    expect(k.liveRepo.events.map((e) => e.kind)).toEqual([
      'recording_consent_granted',
      'recording_consent_granted',
    ]);
  });

  it('can be withdrawn before the session starts (clears it and logs an event); withdrawing nothing is a no-op', async () => {
    const { customer, bookingId } = await k.onlineAssigned();
    await k.live.setConsent(customer, bookingId, 'customer', { consent: false });
    expect(k.liveRepo.events).toHaveLength(0);
    await k.live.setConsent(customer, bookingId, 'customer', { consent: true });
    const v = await k.live.setConsent(customer, bookingId, 'customer', { consent: false });
    expect(v.recording.customerConsent).toBe(false);
    expect(k.liveRepo.sessions.get(bookingId)).toMatchObject({
      recordingConsentAt: null,
      recordingConsentBy: null,
    });
    expect(k.liveRepo.events.map((e) => e.kind)).toEqual([
      'recording_consent_granted',
      'recording_consent_withdrawn',
    ]);
  });

  it('is LIVE_ALREADY_STARTED once the session is live (or over): neither giving nor withdrawing', async () => {
    const { customer, pandit, bookingId } = await k.onlineAssigned();
    await k.live.setConsent(customer, bookingId, 'customer', { consent: true });
    k.at(START_MS);
    await k.joined(bookingId, customer.id);
    await k.joined(bookingId, pandit!.user.id);
    expect(k.liveRepo.sessions.get(bookingId)!.state).toBe('live');
    expect(await code(k.live.setConsent(customer, bookingId, 'customer', { consent: false }))).toBe(
      'LIVE_ALREADY_STARTED',
    );
    expect(
      await code(k.live.setConsent(pandit!.user, bookingId, 'pandit', { consent: true })),
    ).toBe('LIVE_ALREADY_STARTED');
    expect(k.liveRepo.sessions.get(bookingId)!.recordingConsentAt).not.toBeNull();
  });

  it('the pandit cannot consent for the customer through the other route, strangers get 404s, offline is refused', async () => {
    const { customer, pandit, bookingId } = await k.onlineAssigned();
    expect(
      await code(k.live.setConsent(pandit!.user, bookingId, 'customer', { consent: true })),
    ).toBe('BOOKING_NOT_FOUND');
    expect(await code(k.live.setConsent(customer, bookingId, 'pandit', { consent: true }))).toBe(
      'JOB_NOT_FOUND',
    );
    expect(
      await code(k.live.setConsent(stranger(), bookingId, 'customer', { consent: true })),
    ).toBe('BOOKING_NOT_FOUND');
    const off = await k.assigned();
    expect(
      await code(k.live.setConsent(off.customer, off.bookingId, 'customer', { consent: true })),
    ).toBe('LIVE_NOT_ONLINE_BOOKING');
  });

  it('is refused while recording is switched off (granting only), and after the booking is over', async () => {
    k = createLiveKit({ env: { LIVE_RECORDING_ENABLED: 'false' } });
    const { customer, bookingId } = await k.onlineAssigned();
    expect(await code(k.live.setConsent(customer, bookingId, 'customer', { consent: true }))).toBe(
      'LIVE_RECORDING_DISABLED',
    );
    await expect(
      k.live.setConsent(customer, bookingId, 'customer', { consent: false }),
    ).resolves.toBeDefined();
    k = createLiveKit();
    const o = await k.onlineAssigned('in_progress');
    await k.transitions.apply(o.bookingId, 'complete', {
      userId: o.pandit!.user.id,
      role: 'pandit',
    });
    expect(
      await code(k.live.setConsent(o.customer, o.bookingId, 'customer', { consent: true })),
    ).toBe('LIVE_NOT_OPEN');
  });
});

describe('recording link', () => {
  async function ready() {
    const s = await k.onlineAssigned();
    await k.liveRepo.ensureSession(s.bookingId, `booking-${s.bookingId}`);
    const raw = k.liveRepo.sessions.get(s.bookingId)!;
    k.liveRepo.sessions.set(s.bookingId, {
      ...raw,
      state: 'ended',
      endedAt: new Date(),
      recordingConsentAt: new Date(),
      recordingConsentBy: s.customer.id,
      panditRecordingConsentAt: new Date(),
      panditRecordingConsentBy: s.pandit!.user.id,
      recordingState: 'ready',
      egressId: 'EG_1',
      recordingKey: `recordings/${s.bookingId}/r1.mp4`,
      recordingExpiresAt: new Date(k.time.now.getTime() + 86_400_000),
    });
    return s;
  }

  it('is a 15-minute signed link for the customer only, never the pandit or a stranger', async () => {
    const s = await ready();
    const r = await k.live.recordingLink(s.customer, s.bookingId);
    expect(r.url).toContain(`recordings/${s.bookingId}/r1.mp4`);
    expect(r.url).toContain('X-Amz-Expires=900');
    expect(r.expiresAt).toBe(new Date(k.time.now.getTime() + 900_000).toISOString());
    expect(await code(k.live.recordingLink(s.pandit!.user, s.bookingId))).toBe('BOOKING_NOT_FOUND');
    expect(await code(k.live.recordingLink(stranger(), s.bookingId))).toBe('BOOKING_NOT_FOUND');
  });

  it('is RECORDING_NOT_AVAILABLE unless the recording is ready, unexpired and not deleted', async () => {
    const none = await k.onlineAssigned();
    expect(await code(k.live.recordingLink(none.customer, none.bookingId))).toBe(
      'RECORDING_NOT_AVAILABLE',
    );
    const s = await ready();
    for (const recordingState of ['processing', 'failed', 'deleted'] as const) {
      k.liveRepo.sessions.set(s.bookingId, {
        ...k.liveRepo.sessions.get(s.bookingId)!,
        recordingState,
      });
      expect(await code(k.live.recordingLink(s.customer, s.bookingId))).toBe(
        'RECORDING_NOT_AVAILABLE',
      );
    }
    k.liveRepo.sessions.set(s.bookingId, {
      ...k.liveRepo.sessions.get(s.bookingId)!,
      recordingState: 'ready',
    });
    k.advance(2 * 86_400_000);
    expect(await code(k.live.recordingLink(s.customer, s.bookingId))).toBe(
      'RECORDING_NOT_AVAILABLE',
    );
  });

  it('is 503 LIVE_NOT_CONFIGURED when the private bucket is not configured', async () => {
    const s = await ready();
    k.storage.configured = false;
    expect(await code(k.live.recordingLink(s.customer, s.bookingId))).toBe('LIVE_NOT_CONFIGURED');
  });
});
