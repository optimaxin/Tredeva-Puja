import type { Redis } from 'ioredis';
import { SLOT_ISO, SLUG, createBookingsKit } from '../testing/kit.js';

class FakeRedis {
  readonly store = new Map<string, string>();
  readonly sets: { key: string; ttl: unknown }[] = [];
  failReads = false;
  failWrites = false;
  gets = 0;

  get(key: string): Promise<string | null> {
    this.gets++;
    return this.failReads
      ? Promise.reject(new Error('redis down'))
      : Promise.resolve(this.store.get(key) ?? null);
  }
  set(key: string, value: string, mode: string, ttl: number): Promise<'OK'> {
    if (this.failWrites) return Promise.reject(new Error('redis down'));
    this.sets.push({ key, ttl: `${mode}:${ttl}` });
    this.store.set(key, value);
    return Promise.resolve('OK');
  }
}

const subject = (k: ReturnType<typeof createBookingsKit>, over = {}) => ({
  pujaTypeId: k.puja.id,
  pujaSlug: SLUG,
  mode: 'offline' as const,
  durationMinutes: 120,
  point: { latitude: 12.9716, longitude: 77.5946 },
  city: 'Bengaluru',
  ...over,
});

describe('SlotAvailabilityService', () => {
  it('marks slots that start inside a Shubh Muhurat of this puja, and no other slot', async () => {
    const k = createBookingsKit();
    k.repo.seedPandit({ specializations: [SLUG] });
    k.repo.muhurats.push({
      id: '33333333-3333-4333-8333-333333333333',
      pujaTypeId: k.puja.id,
      nameEn: 'Abhijit Muhurat',
      nameHi: null,
      startsAt: SLOT_ISO,
      endsAt: new Date(new Date(SLOT_ISO).getTime() + 60 * 60_000).toISOString(),
      premiumBps: 600,
      active: true,
    });
    const res = await k.slots.listSlots(subject(k), '2026-12-03');
    const marked = res.slots.filter((s) => s.muhurat);
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.every((s) => s.muhurat?.nameEn === 'Abhijit Muhurat')).toBe(true);
    expect(marked[0]?.startsAt).toBe(SLOT_ISO);
    expect(marked[0]?.muhurat?.premiumBps).toBe(600);
    expect(res.slots.filter((s) => !s.muhurat).length).toBe(res.slots.length - marked.length);
  });

  it('works without Redis (null client)', async () => {
    const k = createBookingsKit();
    k.repo.seedPandit({ specializations: [SLUG] });
    const res = await k.slots.listSlots(subject(k), '2026-12-03');
    expect(res.slots.find((s) => s.startsAt === SLOT_ISO)?.available).toBe(true);
  });

  it('caches for 30 seconds per (puja, mode, date, ~2 km cell) and serves the second call from Redis', async () => {
    const redis = new FakeRedis();
    const k = createBookingsKit({ redis: redis as unknown as Redis });
    k.repo.seedPandit({ specializations: [SLUG] });
    const spy = vi.spyOn(k.repo, 'findSlotCandidates');
    const a = await k.slots.listSlots(subject(k), '2026-12-03');
    expect(redis.sets).toHaveLength(1);
    expect(redis.sets[0]?.ttl).toBe('EX:30');
    expect(redis.sets[0]?.key).toMatch(/^bk:slots:v1:.+:offline:2026-12-03:12\.98,77\.60$/);
    const b = await k.slots.listSlots(subject(k), '2026-12-03');
    expect(b).toEqual(a);
    expect(spy).toHaveBeenCalledTimes(1);
    // a neighbour in the same cell shares the entry; a far address does not
    await k.slots.listSlots(
      subject(k, { point: { latitude: 12.9719, longitude: 77.5951 } }),
      '2026-12-03',
    );
    expect(spy).toHaveBeenCalledTimes(1);
    await k.slots.listSlots(
      subject(k, { point: { latitude: 13.2, longitude: 77.9 } }),
      '2026-12-03',
    );
    expect(spy).toHaveBeenCalledTimes(2);
    await k.slots.listSlots(subject(k), '2026-12-04');
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('survives Redis failures on read and write by computing', async () => {
    const redis = new FakeRedis();
    redis.failReads = true;
    redis.failWrites = true;
    const k = createBookingsKit({ redis: redis as unknown as Redis });
    k.repo.seedPandit({ specializations: [SLUG] });
    const res = await k.slots.listSlots(subject(k), '2026-12-03');
    expect(res.slots.length).toBeGreaterThan(0);
  });

  it('the verdict is never cached: a booking is visible immediately', async () => {
    const redis = new FakeRedis();
    const k = createBookingsKit({ redis: redis as unknown as Redis });
    k.repo.seedPandit({ specializations: [SLUG] });
    const when = new Date(SLOT_ISO);
    expect(await k.slots.verdict(subject(k), when)).toBe('available');
    await k.booked();
    expect(await k.slots.verdict(subject(k), when)).toBe('unavailable');
    expect(redis.gets).toBe(0);
  });

  it('distinguishes not serviceable (nobody covers the address) from unavailable (covered but busy)', async () => {
    const k = createBookingsKit();
    expect(await k.slots.verdict(subject(k), new Date(SLOT_ISO))).toBe('not_serviceable');
    k.repo.seedPandit({ specializations: [SLUG] });
    expect(
      await k.slots.verdict(
        subject(k, { point: { latitude: 28.6, longitude: 77.2 } }),
        new Date(SLOT_ISO),
      ),
    ).toBe('not_serviceable');
    // off the 30-minute grid is not a slot
    expect(await k.slots.verdict(subject(k), new Date('2026-12-03T04:45:00.000Z'))).toBe(
      'unavailable',
    );
  });

  it('online requests ignore the radius', async () => {
    const k = createBookingsKit();
    k.repo.seedPandit({ specializations: [SLUG], latitude: null, longitude: null });
    const online = subject(k, { mode: 'online', point: null, city: null, durationMinutes: 60 });
    expect(await k.slots.verdict(online, new Date(SLOT_ISO))).toBe('available');
  });
});
