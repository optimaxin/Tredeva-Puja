import { createHash, createHmac } from 'node:crypto';
import { parseLiveKitEvent, verifyLiveKitWebhook } from './livekit-webhook.js';
import { signWebhook } from './testing/kit.js';

const KEY = 'APIkey123';
const SECRET = 'a-very-long-livekit-api-secret-for-tests';
const NOW = new Date('2026-12-03T04:30:00Z');
const body = { id: 'EV_1', event: 'room_finished', room: { name: 'booking-x' }, createdAt: 1 };
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
const jwt = (claims: object, o: { alg?: string; secret?: string } = {}) => {
  const unsigned = `${b64({ alg: o.alg ?? 'HS256', typ: 'JWT' })}.${b64(claims)}`;
  return `${unsigned}.${createHmac('sha256', o.secret ?? SECRET)
    .update(unsigned)
    .digest('base64url')}`;
};
const sha = (raw: Buffer, enc: 'base64' | 'hex' | 'base64url' = 'base64') =>
  createHash('sha256').update(raw).digest(enc);

describe('verifyLiveKitWebhook (vectors per LiveKit WebhookReceiver)', () => {
  const ok = (raw: Buffer, auth: string | undefined, now = NOW) =>
    verifyLiveKitWebhook(raw, auth, KEY, SECRET, now);

  it('accepts a body signed with the key: HS256 JWT whose sha256 claim is the STANDARD base64 of the raw body hash', () => {
    const s = signWebhook(body, { now: NOW });
    expect(ok(s.raw, s.auth)).toBe(true);
    expect(ok(s.raw, `Bearer ${s.auth}`)).toBe(true);
  });

  it('rejects a body changed by one byte, a hex hash, and a hash of another body', () => {
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(NOW.getTime() / 1000);
    const c = { iss: KEY, nbf: t, exp: t + 300 };
    expect(ok(raw, jwt({ ...c, sha256: sha(raw) }))).toBe(true);
    expect(ok(Buffer.from(`${raw.toString()} `), jwt({ ...c, sha256: sha(raw) }))).toBe(false);
    expect(ok(raw, jwt({ ...c, sha256: sha(raw, 'hex') }))).toBe(false);
    expect(ok(raw, jwt({ ...c, sha256: sha(Buffer.from('other')) }))).toBe(false);
    expect(ok(raw, jwt({ ...c }))).toBe(false); // no sha256 claim
  });

  it('rejects a wrong secret, a wrong issuer, a missing/garbled header, and alg none', () => {
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(NOW.getTime() / 1000);
    const c = { iss: KEY, nbf: t, exp: t + 300, sha256: sha(raw) };
    expect(ok(raw, jwt(c, { secret: 'another-secret' }))).toBe(false);
    expect(ok(raw, jwt({ ...c, iss: 'other-key' }))).toBe(false);
    expect(ok(raw, undefined)).toBe(false);
    expect(ok(raw, '')).toBe(false);
    expect(ok(raw, 'not.a.jwt')).toBe(false);
    expect(ok(raw, 'a.b')).toBe(false);
    const unsignedNone = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(c)}.`;
    expect(ok(raw, unsignedNone)).toBe(false);
    expect(ok(raw, jwt(c, { alg: 'HS512' }))).toBe(false);
  });

  it('enforces exp and nbf with a 60 s tolerance', () => {
    const raw = Buffer.from(JSON.stringify(body));
    const t = Math.floor(NOW.getTime() / 1000);
    const auth = jwt({ iss: KEY, nbf: t, exp: t + 300, sha256: sha(raw) });
    expect(ok(raw, auth, new Date(NOW.getTime() + (300 + 60) * 1000))).toBe(true);
    expect(ok(raw, auth, new Date(NOW.getTime() + (300 + 61) * 1000))).toBe(false);
    expect(ok(raw, auth, new Date(NOW.getTime() - 60 * 1000))).toBe(true);
    expect(ok(raw, auth, new Date(NOW.getTime() - 61 * 1000))).toBe(false);
  });
});

describe('parseLiveKitEvent', () => {
  const parse = (o: object) => parseLiveKitEvent(Buffer.from(JSON.stringify(o)));

  it('reads room, participant and the event id', () => {
    expect(
      parse({
        id: 'EV_1',
        event: 'participant_joined',
        room: { name: 'booking-1' },
        participant: { identity: 'u1' },
      }),
    ).toEqual({
      id: 'EV_1',
      event: 'participant_joined',
      roomName: 'booking-1',
      participantIdentity: 'u1',
      egress: null,
    });
  });

  it('reads an egress_ended in camelCase with protobuf JSON int64 strings (duration is nanoseconds)', () => {
    const e = parse({
      id: 'EV_2',
      event: 'egress_ended',
      egressInfo: {
        egressId: 'EG_1',
        roomName: 'booking-1',
        status: 'EGRESS_COMPLETE',
        fileResults: [{ filename: 'recordings/b/r.mp4', duration: '3600500000000', size: '10' }],
      },
    });
    expect(e?.roomName).toBe('booking-1');
    expect(e?.egress).toEqual({
      egressId: 'EG_1',
      roomName: 'booking-1',
      outcome: 'complete',
      durationSeconds: 3600,
      filename: 'recordings/b/r.mp4',
      error: null,
    });
  });

  it('reads snake_case and numeric statuses, and maps failure statuses', () => {
    const f = (status: unknown) =>
      parse({
        id: 'E',
        event: 'egress_ended',
        egress_info: { egress_id: 'EG', room_name: 'r', status, error: 'x' },
      })?.egress?.outcome;
    expect(f(3)).toBe('complete');
    expect(f(4)).toBe('failed');
    expect(f(5)).toBe('failed');
    expect(f(6)).toBe('failed');
    expect(f('EGRESS_FAILED')).toBe('failed');
    expect(f('EGRESS_ABORTED')).toBe('failed');
    expect(f('EGRESS_LIMIT_REACHED')).toBe('failed');
    expect(f('EGRESS_ACTIVE')).toBe('other');
    expect(f(1)).toBe('other');
  });

  it('refuses junk: not JSON, no id, no event, an array, an oversized id', () => {
    expect(parseLiveKitEvent(Buffer.from('nope'))).toBeNull();
    expect(parse({ event: 'x' })).toBeNull();
    expect(parse({ id: 'a' })).toBeNull();
    expect(parseLiveKitEvent(Buffer.from('[]'))).toBeNull();
    expect(parse({ id: 'x'.repeat(200), event: 'room_finished' })).toBeNull();
  });
});
