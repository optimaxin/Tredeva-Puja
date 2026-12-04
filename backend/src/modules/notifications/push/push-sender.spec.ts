import { describe, expect, it, vi } from 'vitest';
import {
  ExpoPushSender,
  RecordingPushSender,
  RoutingPushSender,
  type PushMessage,
} from './push-sender.js';

const msg: PushMessage = { title: 't', body: 'b', data: { template: 'x' } };
const expoTok = (n: number) => `ExponentPushToken[${String(n).padStart(22, 'a')}]`;
const fcmTok = (n: number) => `fcm-token-${String(n).padStart(20, '0')}`;

const okFetch = (tickets: unknown[], status = 200) =>
  vi.fn(() =>
    Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve({ data: tickets }) }),
  );

describe('ExpoPushSender', () => {
  it('does nothing when disabled', async () => {
    const f = okFetch([]);
    const s = new ExpoPushSender({ enabled: false }, f);
    expect(s.configured).toBe(false);
    expect(await s.send([expoTok(1)], msg)).toEqual({ sent: 0, failed: 0, invalidTokens: [] });
    expect(f).not.toHaveBeenCalled();
  });

  it('maps tickets in request order and reports DeviceNotRegistered as dead', async () => {
    const f = okFetch([
      { status: 'ok' },
      { status: 'error', details: { error: 'DeviceNotRegistered' } },
      { status: 'error', details: { error: 'MessageRateExceeded' } },
    ]);
    const s = new ExpoPushSender({ enabled: true, accessToken: 'secret' }, f);
    const res = await s.send([expoTok(1), expoTok(2), expoTok(3)], msg);
    expect(res).toEqual({ sent: 1, failed: 2, invalidTokens: [expoTok(2)] });
    const call = f.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string }];
    expect(call[1].headers['authorization']).toBe('Bearer secret');
    const body = JSON.parse(call[1].body) as { to: string; priority: string }[];
    expect(body.map((b) => b.to)).toEqual([expoTok(1), expoTok(2), expoTok(3)]);
    expect(body[0]?.priority).toBe('high');
  });

  it('batches by 100', async () => {
    const f = okFetch(Array.from({ length: 100 }, () => ({ status: 'ok' })));
    const s = new ExpoPushSender({ enabled: true }, f);
    const tokens = Array.from({ length: 150 }, (_, i) => expoTok(i));
    const res = await s.send(tokens, msg);
    expect(f).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ sent: 150, failed: 0, invalidTokens: [] });
  });

  it('counts an HTTP failure and a network failure as failed, never throws', async () => {
    const s1 = new ExpoPushSender({ enabled: true }, okFetch([], 500));
    expect(await s1.send([expoTok(1)], msg)).toMatchObject({ sent: 0, failed: 1, error: 'expo_http_500' });
    const s2 = new ExpoPushSender({ enabled: true }, vi.fn(async () => Promise.reject(new Error('boom'))));
    expect(await s2.send([expoTok(1)], msg)).toMatchObject({ sent: 0, failed: 1, error: 'expo_error' });
  });
});

describe('RoutingPushSender', () => {
  it('routes Expo tokens to Expo and the rest to FCM, merging results', async () => {
    const fcm = new RecordingPushSender();
    const expo = new RecordingPushSender();
    expo.dead.add(expoTok(2));
    const r = new RoutingPushSender(fcm, expo);
    const res = await r.send([fcmTok(1), expoTok(1), expoTok(2)], msg);
    expect(fcm.sent[0]?.tokens).toEqual([fcmTok(1)]);
    expect(expo.sent[0]?.tokens).toEqual([expoTok(1)]);
    expect(res).toEqual({ sent: 2, failed: 1, invalidTokens: [expoTok(2)] });
  });

  it('is configured when either provider is, and only calls the one that has tokens', async () => {
    const fcm = new RecordingPushSender();
    fcm.configured = false;
    const expo = new RecordingPushSender();
    const r = new RoutingPushSender(fcm, expo);
    expect(r.configured).toBe(true);
    await r.send([expoTok(1)], msg);
    expect(fcm.sent).toHaveLength(0);
  });

  it('surfaces an error only when nothing was sent', async () => {
    const fcm = new RecordingPushSender();
    fcm.failWith = 'fcm_down';
    const expo = new RecordingPushSender();
    const r = new RoutingPushSender(fcm, expo);
    expect((await r.send([fcmTok(1), expoTok(1)], msg)).error).toBeUndefined();
    expect((await r.send([fcmTok(1)], msg)).error).toBe('fcm_down');
  });
});
