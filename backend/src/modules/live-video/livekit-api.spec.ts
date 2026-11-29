import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  LiveKitApiError,
  HttpLiveKitServerApi,
  UnconfiguredLiveKitApi,
  createLiveKitServerApi,
  toHttpUrl,
} from './livekit-api.js';
import { validateEnv } from '../../config/env.js';
import { signLiveKitServerToken } from '../calls/livekit-token.js';

const SECRET = 'a-very-long-livekit-api-secret-for-tests';
const NOW = new Date('2026-12-03T04:30:00Z');

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}
function stub(answer: () => Response) {
  const calls: Call[] = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string) as Record<string, unknown>,
    });
    return Promise.resolve(answer());
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}
const json = (o: object, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const claims = (auth: string) => {
  const [h, p, s] = auth.replace('Bearer ', '').split('.') as [string, string, string];
  const exp = createHmac('sha256', SECRET).update(`${h}.${p}`).digest();
  expect(timingSafeEqual(Buffer.from(s, 'base64url'), exp)).toBe(true);
  return JSON.parse(Buffer.from(p, 'base64url').toString()) as {
    iss: string;
    exp: number;
    nbf: number;
    video: Record<string, unknown>;
  };
};
const make = (fetchImpl: typeof fetch) =>
  new HttpLiveKitServerApi('wss://livekit.example.com/', 'APIkey123', SECRET, fetchImpl, () => NOW);

describe('HttpLiveKitServerApi (Twirp over HTTP)', () => {
  it('createRoom: POST /twirp/livekit.RoomService/CreateRoom with a roomCreate token and the documented fields', async () => {
    const { calls, fetchImpl } = stub(() => json({ sid: 'RM_1', name: 'booking-1' }));
    await make(fetchImpl).createRoom({
      name: 'booking-1',
      emptyTimeoutSeconds: 1800,
      departureTimeoutSeconds: 120,
      metadata: '{"bookingId":"1"}',
    });
    const c = calls[0]!;
    expect(c.url).toBe('https://livekit.example.com/twirp/livekit.RoomService/CreateRoom');
    expect(c.headers['Content-Type']).toBe('application/json');
    const t = claims(c.headers['Authorization']!);
    expect(t).toMatchObject({ iss: 'APIkey123', video: { roomCreate: true } });
    expect(t.exp - t.nbf).toBe(60);
    expect(t.video['roomRecord']).toBeUndefined();
    expect(c.body).toEqual({
      name: 'booking-1',
      empty_timeout: 1800,
      departure_timeout: 120,
      metadata: '{"bookingId":"1"}',
    });
  });

  it('createRoom treats an already-existing room as success but surfaces other failures', async () => {
    await expect(
      make(
        stub(() => json({ code: 'already_exists', msg: 'room exists' }, 409)).fetchImpl,
      ).createRoom({
        name: 'r',
        emptyTimeoutSeconds: 1,
        departureTimeoutSeconds: 1,
        metadata: '',
      }),
    ).resolves.toBeUndefined();
    await expect(
      make(stub(() => json({ code: 'unauthenticated' }, 401)).fetchImpl).createRoom({
        name: 'r',
        emptyTimeoutSeconds: 1,
        departureTimeoutSeconds: 1,
        metadata: '',
      }),
    ).rejects.toMatchObject({ status: 401, code: 'unauthenticated' });
  });

  it('startRoomRecording: StartRoomCompositeEgress with a roomRecord token and an S3 file output for R2', async () => {
    const { calls, fetchImpl } = stub(() => json({ egressId: 'EG_9', status: 'EGRESS_STARTING' }));
    const r = await make(fetchImpl).startRoomRecording({
      roomName: 'booking-1',
      key: 'recordings/b/r.mp4',
      target: {
        accessKeyId: 'AK',
        secretAccessKey: 'SK',
        bucket: 'private-recordings',
        endpoint: 'https://acct.r2.cloudflarestorage.com',
        region: 'auto',
      },
    });
    expect(r).toEqual({ egressId: 'EG_9' });
    const c = calls[0]!;
    expect(c.url).toBe('https://livekit.example.com/twirp/livekit.Egress/StartRoomCompositeEgress');
    expect(claims(c.headers['Authorization']!).video).toEqual({ roomRecord: true });
    expect(c.body).toEqual({
      room_name: 'booking-1',
      layout: 'speaker',
      audio_only: false,
      file_outputs: [
        {
          filepath: 'recordings/b/r.mp4',
          s3: {
            access_key: 'AK',
            secret: 'SK',
            region: 'auto',
            endpoint: 'https://acct.r2.cloudflarestorage.com',
            bucket: 'private-recordings',
            force_path_style: true,
          },
        },
      ],
    });
  });

  it('accepts egress_id in snake_case, refuses an answer with no id, and never leaks the storage secret in errors', async () => {
    expect(
      await make(stub(() => json({ egress_id: 'EG_2' })).fetchImpl).startRoomRecording({
        roomName: 'r',
        key: 'k',
        target: {
          accessKeyId: 'AK',
          secretAccessKey: 'SK-LEAK',
          bucket: 'b',
          endpoint: 'https://e',
          region: 'auto',
        },
      }),
    ).toEqual({ egressId: 'EG_2' });
    const bad = make(stub(() => json({ status: 'x' })).fetchImpl).startRoomRecording({
      roomName: 'r',
      key: 'k',
      target: {
        accessKeyId: 'AK',
        secretAccessKey: 'SK-LEAK',
        bucket: 'b',
        endpoint: 'https://e',
        region: 'auto',
      },
    });
    await expect(bad).rejects.toBeInstanceOf(LiveKitApiError);
    await expect(bad).rejects.not.toThrow(/SK-LEAK/);
    const down = make(() => Promise.reject(new Error('ECONNREFUSED SK-LEAK')));
    await expect(
      down.startRoomRecording({
        roomName: 'r',
        key: 'k',
        target: {
          accessKeyId: 'AK',
          secretAccessKey: 'SK-LEAK',
          bucket: 'b',
          endpoint: 'https://e',
          region: 'auto',
        },
      }),
    ).rejects.toThrow(/unreachable$/);
  });

  it('stopEgress: StopEgress { egress_id } with a roomRecord token', async () => {
    const { calls, fetchImpl } = stub(() => json({}));
    await make(fetchImpl).stopEgress('EG_1');
    expect(calls[0]!.url).toBe('https://livekit.example.com/twirp/livekit.Egress/StopEgress');
    expect(calls[0]!.body).toEqual({ egress_id: 'EG_1' });
    expect(claims(calls[0]!.headers['Authorization']!).video).toEqual({ roomRecord: true });
  });
});

describe('wiring', () => {
  it('maps ws(s) URLs to http(s) and drops trailing slashes', () => {
    expect(toHttpUrl('wss://x.example.com/')).toBe('https://x.example.com');
    expect(toHttpUrl('ws://localhost:7880')).toBe('http://localhost:7880');
    expect(toHttpUrl('https://x.example.com')).toBe('https://x.example.com');
  });

  it('is configured only with URL, key and secret; otherwise every call fails loudly', async () => {
    const full = validateEnv({
      LIVEKIT_URL: 'wss://x.example.com',
      LIVEKIT_API_KEY: 'k',
      LIVEKIT_API_SECRET: 's',
    });
    expect(createLiveKitServerApi(full)).toBeInstanceOf(HttpLiveKitServerApi);
    const none = createLiveKitServerApi(validateEnv({ LIVEKIT_URL: 'wss://x.example.com' }));
    expect(none).toBeInstanceOf(UnconfiguredLiveKitApi);
    expect(none.isConfigured()).toBe(false);
    await expect(
      none.createRoom({
        name: 'r',
        emptyTimeoutSeconds: 1,
        departureTimeoutSeconds: 1,
        metadata: '',
      }),
    ).rejects.toThrow(/not configured/);
  });

  it('server tokens carry only the one grant asked for', () => {
    const t = signLiveKitServerToken({
      apiKey: 'k',
      apiSecret: 's',
      grant: 'roomRecord',
      ttlSeconds: 60,
      now: NOW,
    });
    const p = JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString()) as {
      video: object;
      sub?: string;
    };
    expect(p.video).toEqual({ roomRecord: true });
    expect(p.sub).toBeUndefined();
  });
});
