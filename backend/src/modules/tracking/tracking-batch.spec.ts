import { createRealtimeKit, type RealtimeKit } from '../realtime/testing/kit.js';
import { locationBatchSchema } from './ping.schema.js';
import { BATCH_MAX_POINTS, aggKey, trackKey } from './tracking.constants.js';

const FAR = { lat: 12.9916, lng: 77.5946 };
const FARTHER = { lat: 13.0016, lng: 77.5946 };

let kit: RealtimeKit;
const code = (e: unknown) => (e as { getResponse(): { code: string } }).getResponse().code;
const at = (offsetMs: number) => new Date(kit.clock().getTime() + offsetMs).toISOString();
const pt = (offsetMs: number, over: object = {}) => ({ ...FAR, recordedAt: at(offsetMs), ...over });
const upload = (user: Parameters<RealtimeKit['tracking']['handleBatch']>[0], id: string, points: object[]) =>
  kit.tracking.handleBatch(user, id, { points } as never);

beforeEach(() => {
  kit = createRealtimeKit();
  kit.wire();
});

describe('batch payload', () => {
  const ok = { points: [{ lat: 12.9, lng: 77.5, recordedAt: '2026-12-04T10:00:00.000Z' }] };
  it('accepts a well-formed batch', () => expect(locationBatchSchema.safeParse(ok).success).toBe(true));
  it.each([
    ['empty batch', { points: [] }],
    ['more than the cap', { points: Array.from({ length: BATCH_MAX_POINTS + 1 }, () => ok.points[0]) }],
    ['bad latitude', { points: [{ ...ok.points[0], lat: 91 }] }],
    ['non ISO time', { points: [{ ...ok.points[0], recordedAt: 'yesterday' }] }],
    ['epoch ms instead of ISO', { points: [{ ...ok.points[0], recordedAt: 1764842400000 }] }],
    ['extra point field', { points: [{ ...ok.points[0], speed: 3 }] }],
    ['extra body field', { ...ok, bookingId: 'x' }],
  ])('rejects %s', (_n, body) => expect(locationBatchSchema.safeParse(body).success).toBe(false));
});

describe('handleBatch', () => {
  it('refuses before departure and after the puja started (TRACKING_NOT_ACTIVE)', async () => {
    for (const status of ['pandit_assigned', 'in_progress'] as const) {
      const { pandit, bookingId } = await kit.assigned(status);
      await expect(upload(pandit.user, bookingId, [pt(-1000)])).rejects.toSatisfy(
        (e) => code(e) === 'TRACKING_NOT_ACTIVE',
      );
    }
  });

  it('is owner-only: the customer and another pandit get a 404', async () => {
    const { customer, bookingId } = await kit.assigned('pandit_en_route');
    for (const who of [customer, kit.panditUser().user]) {
      await expect(upload(who, bookingId, [pt(-1000)])).rejects.toSatisfy((e) => code(e) === 'BOOKING_NOT_FOUND');
    }
  });

  it('keeps ordered points 2 s apart, broadcasts only the newest and updates the stored point', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    // Sent out of order on purpose; 1 s apart pair collapses to one.
    const res = await upload(pandit.user, bookingId, [
      pt(-5000, FARTHER),
      pt(-20_000),
      pt(-10_000),
      pt(-9_000),
    ]);
    expect(res).toEqual({ accepted: 3, duplicates: 0, rejected: 1 });
    const loc = kit.gateway.of('tracking.location');
    expect(loc).toHaveLength(1);
    expect(loc[0]!.payload).toMatchObject({ bookingId, lat: FARTHER.lat, lng: FARTHER.lng });
    expect(await kit.kv.hgetall(trackKey(bookingId))).toMatchObject({ lat: String(FARTHER.lat) });
    expect(await kit.kv.hgetall(aggKey(bookingId))).toMatchObject({ pings: '3' });
  });

  it('is idempotent: replaying the same batch changes nothing and says duplicates', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    const points = [pt(-8000), pt(-4000)];
    expect(await upload(pandit.user, bookingId, points)).toEqual({ accepted: 2, duplicates: 0, rejected: 0 });
    expect(await upload(pandit.user, bookingId, points)).toEqual({ accepted: 0, duplicates: 2, rejected: 0 });
    expect(kit.gateway.of('tracking.location')).toHaveLength(1);
    expect(await kit.kv.hgetall(aggKey(bookingId))).toMatchObject({ pings: '2' });
  });

  it('a newer live socket ping stops older buffered points from rewinding the map', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    await kit.tracking.handlePing(pandit.user, { bookingId, ...FARTHER, ts: kit.clock().getTime() });
    expect(await upload(pandit.user, bookingId, [pt(-30_000)])).toEqual({ accepted: 0, duplicates: 1, rejected: 0 });
    expect(await kit.kv.hgetall(trackKey(bookingId))).toMatchObject({ lat: String(FARTHER.lat) });
  });

  it('rejects points older than 30 minutes or more than 60 s in the future', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    const res = await upload(pandit.user, bookingId, [pt(-31 * 60_000), pt(61_000), pt(-1000)]);
    expect(res).toEqual({ accepted: 1, duplicates: 0, rejected: 2 });
  });

  it('broadcasts an ETA for the newest point like a socket ping', async () => {
    const { pandit, bookingId } = await kit.assigned('pandit_en_route');
    const NEAR = { lat: 12.9719, lng: 77.5946 };
    await upload(pandit.user, bookingId, [pt(-9000, NEAR), pt(-6000, NEAR)]);
    expect(kit.gateway.of('tracking.eta').length).toBeGreaterThan(0);
  });
});
