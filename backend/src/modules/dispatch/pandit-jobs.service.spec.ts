import { HttpException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { ADMIN_USER, META } from '../bookings/testing/kit.js';
import { OTP_LOCK_MINUTES, OTP_MAX_ATTEMPTS, OTP_PANDIT_MAX_PER_HOUR } from './constants.js';
import { DoorOtpService } from './door-otp.service.js';
import { createDispatchKit, HOUR, MINUTE, type DispatchKit } from './testing/kit.js';

const codeOf = (e: unknown) =>
  e instanceof HttpException ? (e.getResponse() as { code?: string; details?: unknown }) : null;
const fail = async (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e as HttpException,
  );

/** A paid booking assigned to p0 through a real offer (so the OTP, notifications and socket events all happened). */
async function assigned() {
  const k = createDispatchKit();
  const p0 = k.pandit({ latitude: 12.9716 });
  const p1 = k.pandit({ latitude: 12.99, fullName: 'Suresh Iyer' });
  const made = await k.confirmed();
  k.withEmail(made.u);
  await k.pump();
  const booking = () => k.repo.bookings.get(made.bookingId)!;
  await k.enterWindow(booking().scheduledFor);
  const offer = k.dispatchRepo.offers.find((o) => o.status === 'offered')!;
  await k.jobs.accept(p0.user, offer.id);
  await k.pump();
  return { k, p0, p1, made, booking };
}
const otpOf = async (k: DispatchKit, bookingId: string) => (await k.otp.reveal(bookingId))!;
const goArrived = async (k: DispatchKit, user: Parameters<DispatchKit['jobs']['act']>[0], id: string) => {
  await k.jobs.act(user, id, 'depart');
  await k.jobs.act(user, id, 'arrive');
};

describe('door OTP lifecycle', () => {
  it('does not exist before the booking is pandit_assigned, then is 4 digits', async () => {
    const k = createDispatchKit();
    const p = k.pandit();
    const made = await k.confirmed();
    await k.pump();
    expect(await k.dispatchRepo.findOtp(made.bookingId)).toBeNull();
    const before = await k.customerView.detail(k.repo.bookings.get(made.bookingId)!);
    expect(before.doorOtp).toBeNull();
    await k.enterWindow(k.repo.bookings.get(made.bookingId)!.scheduledFor);
    expect(await k.dispatchRepo.findOtp(made.bookingId)).toBeNull(); // an open offer is not an assignment
    await k.jobs.accept(p.user, k.dispatchRepo.offers.find((o) => o.status === 'offered')!.id);
    await k.pump();
    expect(await otpOf(k, made.bookingId)).toMatch(/^\d{4}$/);
  });

  it('is stored encrypted + hashed (no plaintext in the row)', async () => {
    const { k, made } = await assigned();
    const row = (await k.dispatchRepo.findOtp(made.bookingId))!;
    const otp = await otpOf(k, made.bookingId);
    expect(row.otpEnc).not.toContain(otp);
    expect(row.otpEnc.length).toBeGreaterThan(20);
    expect(row.otpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.otpHash).toBe(k.crypto.otpHash(made.bookingId, otp));
    expect(row.otpHash).not.toBe(k.crypto.otpHash('another-booking', otp));
  });

  it('the customer sees it ONLY while assigned / en route / arrived, never after start and never as admin', async () => {
    const { k, p0, made, booking } = await assigned();
    const otp = await otpOf(k, made.bookingId);
    const seen = async () => (await k.customerView.detail(booking())).doorOtp;
    expect(await seen()).toBe(otp);
    await k.jobs.act(p0.user, made.bookingId, 'depart');
    expect(await seen()).toBe(otp);
    await k.jobs.act(p0.user, made.bookingId, 'arrive');
    expect(await seen()).toBe(otp);
    expect((await k.customerView.adminDetail(booking())).doorOtp).toBeNull();
    await k.jobs.act(p0.user, made.bookingId, 'start', { otp });
    expect(await seen()).toBeNull();
    await k.jobs.act(p0.user, made.bookingId, 'complete');
    expect(await seen()).toBeNull();
  });

  it('a regenerated OTP is shown instead of the old one', async () => {
    const { k, made, booking } = await assigned();
    const old = await otpOf(k, made.bookingId);
    let fresh = old;
    for (let i = 0; i < 20 && fresh === old; i++) {
      await k.otp.reset(made.bookingId);
      fresh = await otpOf(k, made.bookingId);
    }
    expect(fresh).not.toBe(old);
    expect((await k.customerView.detail(booking())).doorOtp).toBe(fresh);
  });
});

describe('verifying the OTP at start', () => {
  it('the right code starts the puja; the pandit screen reports attempts left but never the code', async () => {
    const { k, p0, made } = await assigned();
    await goArrived(k, p0.user, made.bookingId);
    const detail = await k.jobs.detail(p0.user, made.bookingId);
    expect(detail.otp).toEqual({ locked: false, attemptsLeft: OTP_MAX_ATTEMPTS });
    expect(JSON.stringify(detail)).not.toContain(await otpOf(k, made.bookingId));
    const started = await k.jobs.act(p0.user, made.bookingId, 'start', { otp: await otpOf(k, made.bookingId) });
    expect(started).toMatchObject({ status: 'in_progress', canComplete: true, otp: null });
  });

  it('counts wrong tries (409 OTP_INVALID with attemptsLeft) and the 5th locks it (423 with retryAfterSeconds)', async () => {
    const { k, p0, made } = await assigned();
    await goArrived(k, p0.user, made.bookingId);
    const real = await otpOf(k, made.bookingId);
    const wrong = real === '0000' ? '1111' : '0000';
    for (let left = OTP_MAX_ATTEMPTS - 1; left >= 1; left--) {
      const err = await fail(k.jobs.act(p0.user, made.bookingId, 'start', { otp: wrong }));
      expect(err.getStatus()).toBe(409);
      expect(codeOf(err)).toMatchObject({ code: 'OTP_INVALID', details: { attemptsLeft: left } });
    }
    const locked = await fail(k.jobs.act(p0.user, made.bookingId, 'start', { otp: wrong }));
    expect(locked.getStatus()).toBe(423);
    expect(codeOf(locked)).toMatchObject({ code: 'OTP_LOCKED', details: { retryAfterSeconds: OTP_LOCK_MINUTES * 60 } });
    // the right code does not help while locked
    const still = await fail(k.jobs.act(p0.user, made.bookingId, 'start', { otp: real }));
    expect(still.getStatus()).toBe(423);
    expect(k.repo.bookings.get(made.bookingId)!.status).toBe('pandit_arrived');
    expect(await k.jobs.detail(p0.user, made.bookingId)).toMatchObject({ otp: { locked: true, attemptsLeft: 0 } });
  });

  it('the lock lives in the table: a brand new service (a restart) still refuses, and it lifts after 15 minutes', async () => {
    const { k, p0, made } = await assigned();
    await goArrived(k, p0.user, made.bookingId);
    const real = await otpOf(k, made.bookingId);
    const wrong = real === '0000' ? '1111' : '0000';
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) await k.otp.verify(made.bookingId, p0.pandit.id, wrong).catch(() => undefined);
    const restarted = new DoorOtpService(k.dispatchRepo, k.crypto, null, k.clock);
    expect(codeOf(await fail(restarted.verify(made.bookingId, p0.pandit.id, real)))).toMatchObject({ code: 'OTP_LOCKED' });
    k.time.now = new Date(k.time.now.getTime() + OTP_LOCK_MINUTES * MINUTE + 1000);
    await expect(restarted.verify(made.bookingId, p0.pandit.id, real)).resolves.toBeUndefined();
  });

  it('an admin reset unlocks, clears the attempts and invalidates the old code (audited)', async () => {
    const { k, p0, made } = await assigned();
    await goArrived(k, p0.user, made.bookingId);
    const old = await otpOf(k, made.bookingId);
    const wrong = old === '0000' ? '1111' : '0000';
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) await k.otp.verify(made.bookingId, p0.pandit.id, wrong).catch(() => undefined);
    await k.adminDispatch.resetOtp(ADMIN_USER, made.bookingId, { reason: 'customer misread it' }, META);
    const row = (await k.dispatchRepo.findOtp(made.bookingId))!;
    expect(row).toMatchObject({ attempts: 0, lockedUntil: null });
    expect(row.regeneratedAt).not.toBeNull();
    expect(k.repo.audits.at(-1)).toMatchObject({
      action: 'bookings.otp.reset',
      targetType: 'booking',
      targetId: made.bookingId,
      actorId: ADMIN_USER.id,
    });
    const fresh = await otpOf(k, made.bookingId);
    if (fresh !== old) {
      expect(codeOf(await fail(k.jobs.act(p0.user, made.bookingId, 'start', { otp: old })))).toMatchObject({ code: 'OTP_INVALID' });
    }
    expect((await k.jobs.act(p0.user, made.bookingId, 'start', { otp: fresh })).status).toBe('in_progress');
  });

  it('a reset is refused while no OTP is live (409 DISPATCH_NOT_AVAILABLE)', async () => {
    const { k, p0, made } = await assigned();
    await goArrived(k, p0.user, made.bookingId);
    await k.jobs.act(p0.user, made.bookingId, 'start', { otp: await otpOf(k, made.bookingId) });
    expect(codeOf(await fail(k.adminDispatch.resetOtp(ADMIN_USER, made.bookingId, {}, META)))).toMatchObject({ code: 'DISPATCH_NOT_AVAILABLE' });
  });

  it('an extra limit caps one pandit at 10 tries per hour across bookings (in-process fallback without Redis)', async () => {
    const { k, p0, made } = await assigned();
    const wrong = (await otpOf(k, made.bookingId)) === '0000' ? '1111' : '0000';
    for (let i = 0; i < OTP_PANDIT_MAX_PER_HOUR; i++) await k.otp.verify(made.bookingId, p0.pandit.id, wrong).catch(() => undefined);
    const err = await fail(k.otp.verify('any-other-booking', p0.pandit.id, wrong));
    expect(err.getStatus()).toBe(429);
    expect(codeOf(err)).toMatchObject({ code: 'OTP_RATE_LIMITED' });
    // another pandit is unaffected, and the window slides
    expect(codeOf(await fail(k.otp.verify(made.bookingId, 'other-pandit', wrong)))).not.toMatchObject({ code: 'OTP_RATE_LIMITED' });
    k.time.now = new Date(k.time.now.getTime() + HOUR + 1000);
    expect(codeOf(await fail(k.otp.verify(made.bookingId, p0.pandit.id, wrong)))).not.toMatchObject({ code: 'OTP_RATE_LIMITED' });
  });

  it('with Redis the same limit uses INCR + a one hour EXPIRE; a Redis failure falls back to the in-process counter', async () => {
    const { k, p0, made } = await assigned();
    const counts = new Map<string, number>();
    const expires: [string, number][] = [];
    const redis = {
      incr: (key: string) => Promise.resolve(counts.set(key, (counts.get(key) ?? 0) + 1).get(key)!),
      expire: (key: string, s: number) => (expires.push([key, s]), Promise.resolve(1)),
    } as unknown as Redis;
    const svc = new DoorOtpService(k.dispatchRepo, k.crypto, redis, k.clock);
    const wrong = (await otpOf(k, made.bookingId)) === '0000' ? '1111' : '0000';
    for (let i = 0; i < OTP_PANDIT_MAX_PER_HOUR; i++) await svc.verify(made.bookingId, p0.pandit.id, wrong).catch(() => undefined);
    expect(codeOf(await fail(svc.verify(made.bookingId, p0.pandit.id, wrong)))).toMatchObject({ code: 'OTP_RATE_LIMITED' });
    expect(expires).toEqual([[`otp:try:${p0.pandit.id}`, 3600]]);
    const broken = new DoorOtpService(
      k.dispatchRepo,
      k.crypto,
      { incr: () => Promise.reject(new Error('down')), expire: () => Promise.resolve(1) } as unknown as Redis,
      k.clock,
    );
    expect(codeOf(await fail(broken.verify(made.bookingId, p0.pandit.id, wrong)))).not.toMatchObject({ code: 'OTP_RATE_LIMITED' });
  });
});

describe('the lifecycle buttons', () => {
  it('depart, arrive, start, complete walk the state machine with actor role pandit and are idempotent', async () => {
    const { k, p0, made } = await assigned();
    const id = made.bookingId;
    expect(await k.jobs.act(p0.user, id, 'depart')).toMatchObject({ status: 'pandit_en_route', canArrive: true });
    expect(await k.jobs.act(p0.user, id, 'depart')).toMatchObject({ status: 'pandit_en_route' });
    expect(await k.jobs.act(p0.user, id, 'arrive')).toMatchObject({ status: 'pandit_arrived', canStart: true });
    expect(await k.jobs.act(p0.user, id, 'arrive')).toMatchObject({ status: 'pandit_arrived' });
    const otp = await otpOf(k, id);
    expect(await k.jobs.act(p0.user, id, 'start', { otp })).toMatchObject({ status: 'in_progress' });
    // repeating start after success needs no OTP and is not an error
    expect(await k.jobs.act(p0.user, id, 'start', { otp: '9999' })).toMatchObject({ status: 'in_progress' });
    expect(await k.jobs.act(p0.user, id, 'complete')).toMatchObject({ status: 'completed' });
    expect(await k.jobs.act(p0.user, id, 'complete')).toMatchObject({ status: 'completed' });
    expect(await k.jobs.act(p0.user, id, 'depart')).toMatchObject({ status: 'completed' });
    const events = k.repo.events.filter((e) => ['pandit_depart', 'pandit_arrive', 'start', 'complete'].includes(e.event));
    expect(events.map((e) => [e.event, e.actorRole, e.actorUserId])).toEqual([
      ['pandit_depart', 'pandit', p0.user.id],
      ['pandit_arrive', 'pandit', p0.user.id],
      ['start', 'pandit', p0.user.id],
      ['complete', 'pandit', p0.user.id],
    ]);
    expect(k.repo.bookings.get(id)!.completedAt).not.toBeNull();
  });

  it('out-of-order steps are 409 INVALID_TRANSITION', async () => {
    const { k, p0, made } = await assigned();
    expect(codeOf(await fail(k.jobs.act(p0.user, made.bookingId, 'arrive')))).toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(codeOf(await fail(k.jobs.act(p0.user, made.bookingId, 'complete')))).toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('two simultaneous departs leave one event', async () => {
    const { k, p0, made } = await assigned();
    const [a, b] = await Promise.all([k.jobs.act(p0.user, made.bookingId, 'depart'), k.jobs.act(p0.user, made.bookingId, 'depart')]);
    expect([a.status, b.status]).toEqual(['pandit_en_route', 'pandit_en_route']);
    expect(k.repo.events.filter((e) => e.event === 'pandit_depart')).toHaveLength(1);
  });

  it('another pandit, or a booking nobody holds, is a 404 JOB_NOT_FOUND', async () => {
    const { k, p1, made } = await assigned();
    for (const call of [
      () => k.jobs.detail(p1.user, made.bookingId),
      () => k.jobs.act(p1.user, made.bookingId, 'depart'),
    ]) {
      const err = await fail(call());
      expect(err.getStatus()).toBe(404);
      expect(codeOf(err)).toMatchObject({ code: 'JOB_NOT_FOUND' });
    }
    const other = await k.confirmed();
    expect(codeOf(await fail(k.jobs.detail(p1.user, other.bookingId)))).toMatchObject({ code: 'JOB_NOT_FOUND' });
  });

  it('a non-pandit or unapproved pandit is 403', async () => {
    const { k, p0, made } = await assigned();
    expect(codeOf(await fail(k.jobs.detail(made.u, made.bookingId)))).toMatchObject({ code: 'PANDIT_NOT_APPROVED' });
    p0.pandit.status = 'suspended';
    expect(codeOf(await fail(k.jobs.detail(p0.user, made.bookingId)))).toMatchObject({ code: 'PANDIT_NOT_APPROVED' });
  });

  it('an un-assign that races a button press cannot be acted on by the old pandit', async () => {
    const { k, p0, made } = await assigned();
    await k.adminDispatch.unassign(ADMIN_USER, made.bookingId, { reason: 'x' }, META);
    expect(codeOf(await fail(k.jobs.act(p0.user, made.bookingId, 'depart')))).toMatchObject({ code: 'JOB_NOT_FOUND' });
  });
});

describe('what the pandit sees (decision 7)', () => {
  it('first name, address while the job is live, language and notes; never a phone number', async () => {
    const { k, p0, made } = await assigned();
    const d = await k.jobs.detail(p0.user, made.bookingId);
    expect(d.customerFirstName).toBe('Asha');
    expect(d.address).toMatchObject({ line1: '12 MG Road', line2: 'Flat 4', city: 'Bengaluru', pincode: '560001', latitude: 12.9716, longitude: 77.5946 });
    expect(d).toMatchObject({ language: 'hi', code: made.detail.code, puja: { slug: 'satyanarayan-katha' }, chatOpen: true, callAvailable: false });
    expect(JSON.stringify(d).toLowerCase()).not.toMatch(/phone|mobile|email|contact/);
    await goArrived(k, p0.user, made.bookingId);
    await k.jobs.act(p0.user, made.bookingId, 'start', { otp: await otpOf(k, made.bookingId) });
    await k.jobs.act(p0.user, made.bookingId, 'complete');
    expect((await k.jobs.detail(p0.user, made.bookingId)).address).toBeNull();
  });

  it('chat is open from assignment; a call only inside [start - 30 min, start + duration + 120 min] (same rules as the customer)', async () => {
    const { k, p0, made, booking } = await assigned();
    expect(await k.jobs.detail(p0.user, made.bookingId)).toMatchObject({ chatOpen: true, callAvailable: false });
    k.time.now = new Date(booking().scheduledFor.getTime() - 29 * 60_000);
    expect(await k.jobs.detail(p0.user, made.bookingId)).toMatchObject({ chatOpen: true, callAvailable: true });
    k.time.now = new Date(booking().scheduledFor.getTime() + (booking().durationMinutes + 121) * 60_000);
    expect(await k.jobs.detail(p0.user, made.bookingId)).toMatchObject({ callAvailable: false });
  });

  it('lists: upcoming before the day, today on the day, past after it, with a stable cursor', async () => {
    const { k, p0, made, booking } = await assigned();
    const scheduled = booking().scheduledFor;
    k.time.now = new Date(scheduled.getTime() - 20 * HOUR); // the day before (IST)
    expect((await k.jobs.list(p0.user, { scope: 'upcoming', limit: 10 })).items.map((j) => j.bookingId)).toEqual([made.bookingId]);
    expect((await k.jobs.list(p0.user, { scope: 'today', limit: 10 })).items).toEqual([]);
    k.time.now = new Date(scheduled.getTime() - 2 * HOUR);
    expect((await k.jobs.list(p0.user, { scope: 'today', limit: 10 })).items).toHaveLength(1);
    expect((await k.jobs.list(p0.user, { scope: 'upcoming', limit: 10 })).items).toEqual([]);
    k.time.now = new Date(scheduled.getTime() + 30 * HOUR);
    const past = await k.jobs.list(p0.user, { scope: 'past', limit: 10 });
    expect(past.items.map((j) => j.bookingId)).toEqual([made.bookingId]);
    expect(past.nextCursor).toBeNull();
    // someone else's list is empty
    expect((await k.jobs.list(k.pandit().user, { scope: 'upcoming', limit: 10 })).items).toEqual([]);
  });

  it('paginates with a cursor', async () => {
    const k = createDispatchKit();
    const p = k.pandit();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const made = await k.confirmed({ scheduledFor: new Date(Date.parse('2026-12-03T04:30:00Z') + i * 4 * HOUR) });
      await k.admin.assign(ADMIN_USER, made.bookingId, { panditId: p.pandit.id }, META);
      ids.push(made.bookingId);
    }
    k.time.now = new Date('2026-12-02T10:00:00Z');
    const page1 = await k.jobs.list(p.user, { scope: 'upcoming', limit: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await k.jobs.list(p.user, { scope: 'upcoming', limit: 2, cursor: page1.nextCursor! });
    expect(page2.items).toHaveLength(1);
    expect([...page1.items, ...page2.items].map((j) => j.bookingId)).toEqual(ids);
  });
});

describe('lifecycle notifications and socket events', () => {
  it('every pandit step tells the customer (in-app, with the right urgency) and pushes booking.status', async () => {
    const { k, p0, made } = await assigned();
    const mine = (t: string) => k.notificationsRepo.notifications.filter((n) => n.userId === made.u.id && n.template === t);
    expect(mine('booking_assigned')).toHaveLength(1);
    expect(mine('otp_ready')).toHaveLength(1);
    expect(mine('otp_ready')[0]!.priority).toBe('urgent');
    expect(JSON.stringify(mine('otp_ready')[0]!.data)).not.toContain(await otpOf(k, made.bookingId));
    await k.jobs.act(p0.user, made.bookingId, 'depart');
    await k.jobs.act(p0.user, made.bookingId, 'arrive');
    await k.pump();
    await k.jobs.act(p0.user, made.bookingId, 'start', { otp: await otpOf(k, made.bookingId) });
    await k.jobs.act(p0.user, made.bookingId, 'complete');
    await k.pump();
    expect(mine('pandit_en_route')).toHaveLength(1);
    expect(mine('pandit_arrived')[0]!.priority).toBe('urgent');
    expect(mine('booking_started')).toHaveLength(1);
    expect(mine('booking_completed')).toHaveLength(1);
    const statuses = k.realtime.of('booking.status').filter((e) => e.to === 'booking').map((e) => (e.payload as { status: string }).status);
    expect(statuses).toEqual(expect.arrayContaining(['pandit_assigned', 'pandit_en_route', 'pandit_arrived', 'in_progress', 'completed']));
    expect(k.realtime.of('booking.status').some((e) => e.to === 'user' && e.id === made.u.id)).toBe(true);
    expect(k.realtime.of('booking.status').some((e) => e.to === 'user' && e.id === p0.user.id)).toBe(true);
  });

  it('a retried outbox job never notifies twice', async () => {
    const { k, made } = await assigned();
    await k.lifecycle.onAssigned(made.bookingId);
    await k.lifecycle.onAssigned(made.bookingId);
    expect(k.notificationsRepo.notifications.filter((n) => n.userId === made.u.id && n.template === 'booking_assigned')).toHaveLength(1);
    expect(k.notificationsRepo.notifications.filter((n) => n.userId === made.u.id && n.template === 'otp_ready')).toHaveLength(1);
  });

  it('the pandit offers list shows live offers only, in the Offer shape', async () => {
    const k = createDispatchKit();
    const p0 = k.pandit({ latitude: 12.9716 });
    k.pandit({ latitude: 12.99 });
    const made = await k.confirmed();
    await k.pump();
    await k.enterWindow(k.repo.bookings.get(made.bookingId)!.scheduledFor);
    const { items } = await k.jobs.offers(p0.user);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      status: 'offered',
      bookingId: made.bookingId,
      mode: 'offline',
      durationMinutes: 120,
      area: { city: 'Bengaluru', pincode: '560001' },
      puja: { slug: 'satyanarayan-katha', nameEn: 'Satyanarayan Katha' },
    });
    expect(items[0]!.distanceKm).toBeCloseTo(0, 1);
    await k.advance(61_000);
    expect((await k.jobs.offers(p0.user)).items).toEqual([]);
  });
});
