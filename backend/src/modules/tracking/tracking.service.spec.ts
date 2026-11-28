import { createRealtimeKit, type RealtimeKit } from '../realtime/testing/kit.js';
import type { EtaProvider, EtaResult } from './eta.js';
import { pingSchema } from './ping.schema.js';
import { LOCATION_TTL_MS, STALE_AFTER_MS, TRACK_ACTIVE_KEY, TRACK_GEO_KEY, aggKey, trackKey } from './tracking.constants.js';

// The booking is at 12.9716, 77.5946 (the kit's address). ~0.0045 degrees of latitude is about 500 m.
const HOME = { lat: 12.9716, lng: 77.5946 };
const NEAR = { lat: 12.9719, lng: 77.5946 }; // ~33 m
const FAR = { lat: 12.9916, lng: 77.5946 }; // ~2.2 km

let kit: RealtimeKit;
const code = (e: unknown) => (e as { getResponse(): { code: string } }).getResponse().code;
const ping = (k: RealtimeKit, user: Parameters<RealtimeKit['tracking']['handlePing']>[0], bookingId: string, at = FAR, over = {}) =>
  k.tracking.handlePing(user, { bookingId, ...at, ts: k.clock().getTime(), ...over });

beforeEach(() => {
  kit = createRealtimeKit();
  kit.wire();
});

describe('ping payload', () => {
  const ok = { bookingId: '00000000-0000-4000-8000-000000000001', lat: 12.9, lng: 77.5, ts: 1 };
  it('accepts a well-formed ping', () => expect(pingSchema.safeParse(ok).success).toBe(true));
  it.each([
    ['latitude out of range', { lat: 91 }],
    ['longitude out of range', { lng: -181 }],
    ['accuracy above 500 m', { accuracy: 501 }],
    ['negative accuracy', { accuracy: -1 }],
    ['non numeric lat', { lat: '12.9' }],
    ['NaN', { lng: Number.NaN }],
    ['missing ts', { ts: undefined }],
    ['extra field', { speed: 3 }],
    ['non uuid booking id', { bookingId: 'abc' }],
  ])('rejects %s', (_n, over) => {
    expect(pingSchema.safeParse({ ...ok, ...over }).success).toBe(false);
  });
});

describe('state gating and authorization', () => {
  it('refuses pings before the pandit departed (TRACKING_NOT_ACTIVE)', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_assigned');
    await expect(ping(kit, pandit.user, bookingId)).rejects.toSatisfy((e) => code(e) === 'TRACKING_NOT_ACTIVE');
  });

  it('refuses pings once the puja started', async () => {
    const { pandit, bookingId } = await kit.assigned('in_progress');
    await expect(ping(kit, pandit.user, bookingId)).rejects.toSatisfy((e) => code(e) === 'TRACKING_NOT_ACTIVE');
  });

  it('only the assigned pandit may ping: the customer, a stranger and another pandit get "not found"', async () => {
    const { customer, bookingId } = await kit.assigned('pandit_en_route');
    const other = kit.panditUser();
    for (const who of [customer, other.user]) {
      await expect(ping(kit, who, bookingId)).rejects.toSatisfy((e) => code(e) === 'BOOKING_NOT_FOUND');
    }
  });

  it('accepts the assigned pandit while en route and while arrived', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    expect(await ping(kit, pandit.user, bookingId)).toEqual({ ok: true });
    await kit.transitions.apply(bookingId, 'pandit_arrive', { userId: pandit.user.id, role: 'pandit' });
    kit.advance(3000);
    expect(await ping(kit, pandit.user, bookingId, NEAR)).toEqual({ ok: true });
  });
});

describe('storage, rate limit and broadcast', () => {
  it('stores the latest point with a 120 s TTL, a GEO entry, and broadcasts it to the booking room only', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId, FAR, { accuracy: 12 });
    const hash = await kit.kv.hgetall(trackKey(bookingId));
    expect(hash).toMatchObject({ lat: String(FAR.lat), lng: String(FAR.lng), acc: '12' });
    expect(kit.kv.ttlMs(trackKey(bookingId))).toBe(LOCATION_TTL_MS);
    expect(kit.kv.geo.get(TRACK_GEO_KEY)?.get(bookingId)).toEqual([FAR.lng, FAR.lat]);
    const loc = kit.gateway.of('tracking.location');
    expect(loc).toHaveLength(1);
    expect(loc[0]!.rooms).toEqual([`booking:${bookingId}`]);
    expect(loc[0]!.payload).toMatchObject({ bookingId, lat: FAR.lat, lng: FAR.lng });
  });

  it('the point expires after 120 s without pings', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId);
    kit.advance(LOCATION_TTL_MS + 1);
    expect(await kit.kv.hgetall(trackKey(bookingId))).toBeNull();
  });

  it('drops a ping closer than 2 s to the previous one, and takes the next one after 2 s', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    expect(await ping(kit, pandit.user, bookingId)).toEqual({ ok: true });
    kit.advance(1000);
    expect(await ping(kit, pandit.user, bookingId)).toEqual({ ok: true, dropped: true });
    expect(kit.gateway.of('tracking.location')).toHaveLength(1);
    kit.advance(1100);
    expect(await ping(kit, pandit.user, bookingId)).toEqual({ ok: true });
    expect(kit.gateway.of('tracking.location')).toHaveLength(2);
  });

  it('rejects a timestamp more than 60 s away from the server clock', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    const ts = kit.clock().getTime() - 61_000;
    await expect(ping(kit, pandit.user, bookingId, FAR, { ts })).rejects.toSatisfy((e) => code(e) === 'VALIDATION_ERROR');
    expect(await kit.kv.hgetall(trackKey(bookingId))).toBeNull();
  });

  it('broadcasts a haversine ETA with every ping', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId, FAR);
    const eta = kit.gateway.of('tracking.eta')[0]!.payload as EtaResult & { bookingId: string };
    expect(eta).toMatchObject({ bookingId, source: 'haversine' });
    // 2.2 km straight line x 1.35 / 22 km/h is about 8 minutes.
    expect(eta.etaMinutes).toBeGreaterThanOrEqual(7);
    expect(eta.etaMinutes).toBeLessThanOrEqual(9);
  });

  it('never writes a coordinate to Postgres before completion', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId);
    expect(kit.summaries.rows.size).toBe(0);
  });
});

describe('geofence', () => {
  it('two consecutive pings within 100 m while en route make the system mark the pandit arrived', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId, NEAR);
    expect((await kit.repo.findById(bookingId))!.status).toBe('pandit_en_route');
    kit.advance(3000);
    await ping(kit, pandit.user, bookingId, HOME);
    const booking = await kit.repo.findById(bookingId);
    expect(booking!.status).toBe('pandit_arrived');
    const event = kit.repo.events.find((e) => e.bookingId === bookingId && e.event === 'pandit_arrive');
    expect(event).toMatchObject({ actorRole: 'system', actorUserId: null, reason: 'geofence' });
  });

  it('a ping outside the fence between two near ones resets the count', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId, NEAR);
    kit.advance(3000);
    await ping(kit, pandit.user, bookingId, FAR);
    kit.advance(3000);
    await ping(kit, pandit.user, bookingId, NEAR);
    expect((await kit.repo.findById(bookingId))!.status).toBe('pandit_en_route');
  });

  it('is harmless when the pandit tapped "arrived" first', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId, NEAR);
    await kit.transitions.apply(bookingId, 'pandit_arrive', { userId: pandit.user.id, role: 'pandit' });
    kit.advance(3000);
    await expect(ping(kit, pandit.user, bookingId, NEAR)).resolves.toEqual({ ok: true });
    expect((await kit.repo.findById(bookingId))!.status).toBe('pandit_arrived');
  });
});

describe('stale detection', () => {
  it('flags a pandit silent for more than 90 s once, to the booking room, and clears on the next ping', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId);
    kit.advance(STALE_AFTER_MS - 1000);
    expect(await kit.tracking.sweepStale(STALE_AFTER_MS)).toEqual([]);
    kit.advance(2000);
    expect(await kit.tracking.sweepStale(STALE_AFTER_MS)).toEqual([bookingId]);
    expect(kit.gateway.of('tracking.stale')).toEqual([
      { rooms: [`booking:${bookingId}`], event: 'tracking.stale', payload: { bookingId } },
    ]);
    expect(await kit.tracking.sweepStale(STALE_AFTER_MS)).toEqual([]);
    await ping(kit, pandit.user, bookingId);
    kit.advance(STALE_AFTER_MS + 1000);
    expect(await kit.tracking.sweepStale(STALE_AFTER_MS)).toEqual([bookingId]);
  });

  it('counts silence from the departure when no ping ever arrived', async () => {
    const { bookingId } = await kit.assigned('pandit_en_route');
    kit.advance(STALE_AFTER_MS + 1000);
    expect(await kit.tracking.sweepStale(STALE_AFTER_MS)).toEqual([bookingId]);
  });

  it('stops watching once the pandit arrived', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await kit.transitions.apply(bookingId, 'pandit_arrive', { userId: pandit.user.id, role: 'pandit' });
    await kit.observers.idle();
    expect(await kit.kv.smembers(TRACK_ACTIVE_KEY)).toEqual([]);
    kit.advance(STALE_AFTER_MS * 2);
    expect(await kit.tracking.sweepStale(STALE_AFTER_MS)).toEqual([]);
  });
});

describe('completion summary', () => {
  it('writes ONE summary row (no coordinates) at completion and purges every Redis key', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId, FAR);
    kit.advance(60_000);
    await ping(kit, pandit.user, bookingId, NEAR);
    const actor = { userId: pandit.user.id, role: 'pandit' } as const;
    await kit.transitions.apply(bookingId, 'pandit_arrive', actor);
    await kit.transitions.apply(bookingId, 'start', actor);
    await kit.transitions.apply(bookingId, 'complete', actor);
    await kit.observers.idle();

    const row = kit.summaries.rows.get(bookingId)!;
    expect(row).toMatchObject({ bookingId, pingCount: 2, durationS: 60 });
    expect(row.distanceM).toBeGreaterThan(2000);
    expect(Object.keys(row).sort()).toEqual(['bookingId', 'distanceM', 'durationS', 'endedAt', 'pingCount', 'startedAt']);
    expect(await kit.kv.hgetall(trackKey(bookingId))).toBeNull();
    expect(await kit.kv.hgetall(aggKey(bookingId))).toBeNull();
    expect(kit.kv.geo.get(TRACK_GEO_KEY)?.has(bookingId)).toBeFalsy();
    expect(await kit.kv.smembers(TRACK_ACTIVE_KEY)).toEqual([]);
  });

  it('writes nothing when no ping was ever received', async () => {
    await kit.assigned('completed');
    expect(kit.summaries.rows.size).toBe(0);
  });

  it('a cancelled booking drops its tracking state without a summary', async () => {
    const { pandit, customer, bookingId } = await kit.assigned('pandit_en_route');
    await ping(kit, pandit.user, bookingId);
    await kit.transitions.apply(bookingId, 'cancel', { userId: customer.id, role: 'customer' });
    await kit.observers.idle();
    expect(await kit.kv.hgetall(trackKey(bookingId))).toBeNull();
    expect(kit.summaries.rows.size).toBe(0);
  });
});

describe('snapshot for BookingDetail.tracking', () => {
  it('is null outside en_route / arrived, and carries the last point and ETA inside', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_assigned');
    expect(await kit.tracking.snapshot((await kit.repo.findById(bookingId))!)).toBeNull();
    await kit.transitions.apply(bookingId, 'pandit_depart', { userId: pandit.user.id, role: 'pandit' });
    await ping(kit, pandit.user, bookingId, FAR);
    const snap = await kit.tracking.snapshot((await kit.repo.findById(bookingId))!);
    expect(snap).toMatchObject({ enabled: true, lastPoint: { lat: FAR.lat, lng: FAR.lng } });
    expect(snap!.etaMinutes).toBeGreaterThan(0);
  });
});

describe('ETA providers', () => {
  const routesResult = (etaMinutes: number): EtaResult => ({ etaMinutes, distanceKm: 3.2, source: 'routes' });

  function withRoutes(impl: () => Promise<EtaResult>) {
    const calls = { n: 0 };
    const routes: EtaProvider = {
      estimate: () => {
        calls.n++;
        return impl();
      },
    };
    return { routes, calls };
  }

  it('uses the road provider and refreshes it at most every 150 s per booking', async () => {
    const { routes, calls } = withRoutes(() => Promise.resolve(routesResult(20)));
    const k = createRealtimeKit({ routes });
    k.wire();
    const { pandit, bookingId } = await k.assigned('pandit_en_route');
    await ping(k, pandit.user, bookingId);
    k.advance(10_000);
    await ping(k, pandit.user, bookingId);
    k.advance(100_000);
    await ping(k, pandit.user, bookingId);
    expect(calls.n).toBe(1);
    k.advance(41_000);
    await ping(k, pandit.user, bookingId);
    expect(calls.n).toBe(2);
    const sources = k.gateway.of('tracking.eta').map((e) => (e.payload as EtaResult).source);
    expect(sources).toEqual(['routes', 'routes', 'routes', 'routes']);
  });

  it('ticks the cached route ETA down as time passes', async () => {
    const { routes } = withRoutes(() => Promise.resolve(routesResult(20)));
    const k = createRealtimeKit({ routes });
    k.wire();
    const { pandit, bookingId } = await k.assigned('pandit_en_route');
    await ping(k, pandit.user, bookingId);
    k.advance(125_000);
    await ping(k, pandit.user, bookingId);
    const last = k.gateway.of('tracking.eta').at(-1)!.payload as EtaResult;
    expect(last.etaMinutes).toBe(18);
  });

  it('falls back to haversine on any provider error and does not hammer it for 30 s', async () => {
    const { routes, calls } = withRoutes(() => Promise.reject(new Error('boom')));
    const k = createRealtimeKit({ routes });
    k.wire();
    const { pandit, bookingId } = await k.assigned('pandit_en_route');
    await ping(k, pandit.user, bookingId);
    k.advance(5000);
    await ping(k, pandit.user, bookingId);
    expect(calls.n).toBe(1);
    expect(k.gateway.of('tracking.eta').map((e) => (e.payload as EtaResult).source)).toEqual(['haversine', 'haversine']);
    k.advance(31_000);
    await ping(k, pandit.user, bookingId);
    expect(calls.n).toBe(2);
  });
});
