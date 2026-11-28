import { HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ADMIN_USER, META } from '../bookings/testing/kit.js';
import { DISPATCH_TOP_N, OFFER_TTL_SECONDS } from './constants.js';
import { createDispatchKit, HOUR, MINUTE, type DispatchKit } from './testing/kit.js';

const code = (e: unknown): string | undefined =>
  e instanceof HttpException ? (e.getResponse() as { code?: string }).code : undefined;
const expectCode = async (p: Promise<unknown>, c: string, status?: number) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(code(err)).toBe(c);
  if (status) expect((err as HttpException).getStatus()).toBe(status);
};

/** Nearest pandit first (0 km, ~2 km, ~5 km), so the ranking order is p0, p1, p2. */
async function world(n = 3, kitOpts: Parameters<typeof createDispatchKit>[0] = {}) {
  const k = createDispatchKit(kitOpts);
  const ps = [0, 0.02, 0.05]
    .slice(0, n)
    .map((off) => k.pandit({ latitude: 12.9716 + off, longitude: 77.5946 }));
  const b = await k.confirmed();
  const booking = () => k.repo.bookings.get(b.bookingId)!;
  await k.pump();
  return { k, ps, b, booking };
}
const liveOffers = (k: DispatchKit, bookingId: string) =>
  k.dispatchRepo.offers.filter((o) => o.bookingId === bookingId && o.status === 'offered');
const offerFor = (k: DispatchKit, panditId: string) =>
  k.dispatchRepo.offers.find((o) => o.panditId === panditId)!;

describe('when dispatch starts', () => {
  it('a booking more than 24 h away waits: a delayed dispatch.start at scheduled_for - 24 h, no run yet', async () => {
    const { k, b, booking } = await world();
    expect(k.dispatchRepo.runs).toHaveLength(0);
    const start = k.queue.named('dispatch.start');
    expect(start).toHaveLength(1);
    expect(start[0]!.dueAt).toBe(booking().scheduledFor.getTime() - 24 * HOUR);
    expect(start[0]!.opts.delayMs).toBe(start[0]!.dueAt - k.time.now.getTime());
    expect(booking().status).toBe('confirmed');
    expect(b.bookingId).toBe(booking().id);
  });

  it('entering the window starts one run and offers ONLY the best-ranked pandit', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const [run] = k.dispatchRepo.runs;
    expect(k.dispatchRepo.runs).toHaveLength(1);
    expect(run).toMatchObject({ status: 'active', source: 'scheduled' });
    expect(run!.candidateSnapshot.map((c) => c.panditId)).toEqual(ps.map((p) => p.pandit.id));
    expect(run!.candidateSnapshot[0]!.score).toBeGreaterThan(run!.candidateSnapshot[1]!.score);
    const live = liveOffers(k, booking().id);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ panditId: ps[0]!.pandit.id, rank: 1 });
    expect(live[0]!.expiresAt.getTime() - live[0]!.offeredAt.getTime()).toBe(OFFER_TTL_SECONDS * 1000);
  });

  it('a booking confirmed inside the window starts immediately (no delayed job)', async () => {
    const k = createDispatchKit();
    const p = k.pandit();
    k.time.now = new Date('2026-12-01T09:30:00Z');
    const made = await k.confirmed({ scheduledFor: new Date('2026-12-02T04:30:00Z') });
    await k.pump();
    expect(k.queue.named('dispatch.start')).toHaveLength(0);
    expect(liveOffers(k, made.bookingId)).toMatchObject([{ panditId: p.pandit.id, rank: 1 }]);
  });

  it('DISPATCH_ENABLED=false leaves bookings for the admin: no run, no job', async () => {
    const { k, booking } = await world(2, { env: { DISPATCH_ENABLED: 'false' } });
    await k.enterWindow(booking().scheduledFor);
    expect(k.dispatchRepo.runs).toHaveLength(0);
    expect(k.queue.named('dispatch.start')).toHaveLength(0);
  });

  it('starting twice (a retried job, a double click) leaves one run and one offer', async () => {
    const { k, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const again = await k.dispatch.start(booking().id, 'scheduled');
    expect(again.kind).toBe('exists');
    const runId = k.dispatchRepo.runs[0]!.id;
    await k.dispatch.advance(runId);
    await k.dispatch.advance(runId);
    expect(k.dispatchRepo.runs).toHaveLength(1);
    expect(k.dispatchRepo.offers).toHaveLength(1);
  });

  it('the offer is announced: in-app row + push queue, offer.new on the pandit socket, and no street address', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const first = ps[0]!;
    const row = k.notificationsRepo.notifications.find(
      (n) => n.userId === first.user.id && n.template === 'offer_new',
    )!;
    expect(row).toBeTruthy();
    expect(row.priority).toBe('urgent');
    const ev = k.realtime.of('offer.new');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ to: 'user', id: first.user.id });
    const offer = ev[0]!.payload as Record<string, unknown>;
    expect(offer['area']).toEqual({ city: 'Bengaluru', pincode: '560001' });
    expect(JSON.stringify(offer)).not.toContain('MG Road');
    expect(offer).not.toHaveProperty('address');
  });
});

describe('sequential offers and timeouts', () => {
  it('the timeout job (id offer-timeout:<offerId>) is queued with the 60 s delay', async () => {
    const { k, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    const job = k.queue.named('dispatch.offer-timeout')[0]!;
    expect(job.opts.jobId).toBe(`offer-timeout:${o.id}`);
    expect(job.opts.delayMs).toBe(60_000);
    expect(job.data).toEqual({ offerId: o.id });
  });

  it('an unanswered offer expires after 60 s and the next ranked pandit gets it', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    await k.advance(59_000);
    expect(liveOffers(k, booking().id)[0]!.panditId).toBe(ps[0]!.pandit.id);
    await k.advance(2_000);
    expect(offerFor(k, ps[0]!.pandit.id).status).toBe('expired');
    const live = liveOffers(k, booking().id);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ panditId: ps[1]!.pandit.id, rank: 2 });
    expect(k.realtime.of('offer.expired').map((e) => e.id)).toContain(ps[0]!.user.id);
  });

  it('there is never more than one open offer per run', async () => {
    const { k, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    for (let i = 0; i < DISPATCH_TOP_N; i++) {
      expect(liveOffers(k, booking().id).length).toBeLessThanOrEqual(1);
      await k.advance(61_000);
    }
  });

  it('a reject moves on at once with the reason stored', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    await k.jobs.reject(ps[0]!.user, o.id, { reason: 'too_far', note: 'rush hour' });
    expect(offerFor(k, ps[0]!.pandit.id)).toMatchObject({
      status: 'rejected',
      rejectReason: 'too_far',
      rejectNote: 'rush hour',
    });
    expect(liveOffers(k, booking().id)[0]!.panditId).toBe(ps[1]!.pandit.id);
  });

  it('rejecting twice is fine; rejecting someone else\'s offer is a 404; rejecting an accepted one is 409', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    await expectCode(k.jobs.reject(ps[1]!.user, o.id, { reason: 'busy' }), 'OFFER_NOT_FOUND', 404);
    await k.jobs.reject(ps[0]!.user, o.id, { reason: 'busy' });
    await k.jobs.reject(ps[0]!.user, o.id, { reason: 'busy' });
    const second = liveOffers(k, booking().id)[0]!;
    await k.jobs.accept(ps[1]!.user, second.id);
    await expectCode(k.jobs.reject(ps[1]!.user, second.id, { reason: 'busy' }), 'OFFER_TAKEN', 409);
  });

  it('a stale timeout job for an answered offer does not offer anything twice', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    await k.jobs.reject(ps[0]!.user, o.id, { reason: 'busy' });
    await k.advance(61_000); // the first offer's timer fires: nothing left to expire for it
    expect(k.dispatchRepo.offers.filter((x) => x.panditId === ps[1]!.pandit.id)).toHaveLength(1);
    expect(offerFor(k, ps[0]!.pandit.id).status).toBe('rejected');
  });

  it('a lost timer is healed: advance() re-queues the timeout for an open offer', async () => {
    const { k, booking } = await world();
    k.time.now = new Date(booking().scheduledFor.getTime() - 23 * HOUR);
    k.queue.failAdds = 1; // dispatch.start runs, creates the offer, but the timeout enqueue is lost
    await k.queue.runDue();
    expect(k.dispatchRepo.offers).toHaveLength(1);
    expect(k.queue.named('dispatch.offer-timeout')).toHaveLength(0);
    await k.dispatch.advance(k.dispatchRepo.runs[0]!.id);
    expect(k.queue.named('dispatch.offer-timeout')).toHaveLength(1);
  });
});

describe('accepting', () => {
  it('accept applies assign_pandit (system actor, meta.offerId), finishes the run and creates the door OTP', async () => {
    const { k, ps, b, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    const job = await k.jobs.accept(ps[0]!.user, o.id);
    expect(job).toMatchObject({ bookingId: b.bookingId, status: 'pandit_assigned', canDepart: true });
    expect(booking()).toMatchObject({ status: 'pandit_assigned', panditId: ps[0]!.pandit.id });
    const ev = k.repo.events.find((e) => e.event === 'assign_pandit')!;
    expect(ev).toMatchObject({ actorRole: 'system', actorUserId: null });
    expect(ev.meta).toMatchObject({ offerId: o.id, panditId: ps[0]!.pandit.id });
    expect(k.dispatchRepo.runs[0]).toMatchObject({ status: 'assigned', finishReason: 'offer_accepted' });
    expect(offerFor(k, ps[0]!.pandit.id).status).toBe('accepted');
    await k.pump();
    expect(await k.dispatchRepo.findOtp(b.bookingId)).not.toBeNull();
  });

  it('accept is idempotent: a repeat returns the current job, one event, one OTP', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    const a = await k.jobs.accept(ps[0]!.user, o.id);
    const again = await k.jobs.accept(ps[0]!.user, o.id);
    expect(again).toEqual(a);
    expect(k.repo.events.filter((e) => e.event === 'assign_pandit')).toHaveLength(1);
  });

  it('two simultaneous accepts of the same offer assign once', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    const [x, y] = await Promise.all([k.jobs.accept(ps[0]!.user, o.id), k.jobs.accept(ps[0]!.user, o.id)]);
    expect(x.status).toBe('pandit_assigned');
    expect(y.status).toBe('pandit_assigned');
    expect(k.repo.events.filter((e) => e.event === 'assign_pandit')).toHaveLength(1);
  });

  it('a late accept after the 60 s is 409 OFFER_EXPIRED and the booking moves on to the next pandit', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    k.time.now = new Date(k.time.now.getTime() + 61_000); // the timer has not been processed yet
    await expectCode(k.jobs.accept(ps[0]!.user, o.id), 'OFFER_EXPIRED', 409);
    expect(booking().status).toBe('confirmed');
    expect(liveOffers(k, booking().id)[0]!.panditId).toBe(ps[1]!.pandit.id);
  });

  it('accepting an offer the system already moved past is 409 OFFER_TAKEN; someone else\'s offer is 404', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const first = liveOffers(k, booking().id)[0]!;
    await k.advance(61_000);
    await expectCode(k.jobs.accept(ps[0]!.user, first.id), 'OFFER_EXPIRED', 409);
    const second = liveOffers(k, booking().id)[0]!;
    await expectCode(k.jobs.accept(ps[2]!.user, second.id), 'OFFER_NOT_FOUND', 404);
    await expectCode(k.jobs.accept(ps[0]!.user, randomUUID()), 'OFFER_NOT_FOUND', 404);
  });

  it('when the DB exclusion constraint refuses (the pandit got busy) the offer fails and the next pandit is offered', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    // Another booking took p0 for the same hours after the offer went out.
    const other = { ...booking(), id: randomUUID(), code: 'TP-OTHER1', status: 'pandit_assigned' as const, panditId: ps[0]!.pandit.id };
    k.repo.bookings.set(other.id, other);
    await expectCode(k.jobs.accept(ps[0]!.user, o.id), 'PANDIT_UNAVAILABLE', 409);
    expect(offerFor(k, ps[0]!.pandit.id).status).toBe('failed');
    expect(booking().status).toBe('confirmed');
    expect(liveOffers(k, booking().id)[0]).toMatchObject({ panditId: ps[1]!.pandit.id, rank: 2 });
  });

  it('a pandit who was suspended after the offer cannot take it', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    ps[0]!.pandit.status = 'suspended';
    await expectCode(k.jobs.accept(ps[0]!.user, o.id), 'PANDIT_NOT_APPROVED', 403);
  });
});

describe('running out of candidates', () => {
  it('after every offer lapses the run is manual and admins are notified once', async () => {
    const k = createDispatchKit();
    const ps = [k.pandit({ latitude: 12.9716 }), k.pandit({ latitude: 12.99 })];
    const admin = k.identity.users.seedUser('adm', ['admin']);
    const made = await k.confirmed();
    await k.pump();
    await k.enterWindow(k.repo.bookings.get(made.bookingId)!.scheduledFor);
    await k.advance(61_000);
    await k.advance(61_000);
    await k.advance(61_000);
    expect(k.dispatchRepo.runs[0]).toMatchObject({ status: 'manual', finishReason: 'exhausted' });
    expect(k.dispatchRepo.offers.map((o) => o.status)).toEqual(['expired', 'expired']);
    expect(ps).toHaveLength(2);
    const notes = k.notificationsRepo.notifications.filter((n) => n.template === 'dispatch_manual_needed');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ userId: admin.id, data: { code: made.detail.code, reason: 'exhausted' } });
    expect(k.repo.bookings.get(made.bookingId)!.status).toBe('confirmed');
  });

  it('no eligible pandit at all (nobody speaks the booking language) goes straight to manual', async () => {
    const k = createDispatchKit();
    k.pandit({ languages: ['hi'] });
    const admin = k.identity.users.seedUser('adm', ['admin']);
    const made = await k.confirmed({ language: 'ta' });
    await k.pump();
    await k.enterWindow(k.repo.bookings.get(made.bookingId)!.scheduledFor);
    expect(k.dispatchRepo.runs[0]).toMatchObject({ status: 'manual', finishReason: 'no_candidates' });
    expect(k.dispatchRepo.offers).toHaveLength(0);
    expect(
      k.notificationsRepo.notifications.filter((n) => n.userId === admin.id && n.template === 'dispatch_manual_needed'),
    ).toHaveLength(1);
  });

  it('only the top N (5) of a bigger pool are ever offered', async () => {
    const k = createDispatchKit();
    for (let i = 0; i < 7; i++) k.pandit({ latitude: 12.9716 + i * 0.01 });
    const made = await k.confirmed();
    await k.pump();
    await k.enterWindow(k.repo.bookings.get(made.bookingId)!.scheduledFor);
    for (let i = 0; i < 8; i++) await k.advance(61_000);
    expect(k.dispatchRepo.offers).toHaveLength(DISPATCH_TOP_N);
    expect(k.dispatchRepo.runs[0]).toMatchObject({ status: 'manual', finishReason: 'exhausted' });
  });
});

describe('other flows close the run', () => {
  it('an admin assigning by hand cancels the run and its open offer; a late accept is OFFER_TAKEN', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    await k.admin.assign(ADMIN_USER, booking().id, { panditId: ps[2]!.pandit.id }, META);
    await k.pump();
    expect(k.dispatchRepo.runs[0]).toMatchObject({ status: 'cancelled', finishReason: 'admin_assigned' });
    expect(k.dispatchRepo.offers.find((x) => x.id === o.id)!.status).toBe('cancelled');
    expect(k.realtime.of('offer.expired').some((e) => e.id === ps[0]!.user.id)).toBe(true);
    await expectCode(k.jobs.accept(ps[0]!.user, o.id), 'OFFER_TAKEN', 409);
    expect(booking().panditId).toBe(ps[2]!.pandit.id);
    // the admin-assigned pandit is told, and the OTP exists
    expect(
      k.notificationsRepo.notifications.some((n) => n.userId === ps[2]!.user.id && n.template === 'booking_assigned'),
    ).toBe(true);
    expect(await k.dispatchRepo.findOtp(booking().id)).not.toBeNull();
  });

  it('an accept that races an admin assign loses cleanly (INVALID_TRANSITION becomes OFFER_TAKEN)', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    await k.admin.assign(ADMIN_USER, booking().id, { panditId: ps[2]!.pandit.id }, META);
    // the outbox has not run yet: the offer still looks live
    await expectCode(k.jobs.accept(ps[0]!.user, o.id), 'OFFER_TAKEN', 409);
    expect(booking().panditId).toBe(ps[2]!.pandit.id);
  });

  it('cancelling the booking cancels the run and the open offer', async () => {
    const { k, ps, b, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    const o = liveOffers(k, booking().id)[0]!;
    await k.bookings.cancel(b.u, b.bookingId, { reason: 'plans changed' }, {});
    await k.pump();
    expect(k.dispatchRepo.runs[0]).toMatchObject({ status: 'cancelled', finishReason: 'booking_cancelled' });
    expect(k.dispatchRepo.offers.find((x) => x.id === o.id)!.status).toBe('cancelled');
    expect(k.realtime.of('offer.expired').some((e) => e.id === ps[0]!.user.id)).toBe(true);
    await expectCode(k.jobs.accept(ps[0]!.user, o.id), 'OFFER_TAKEN', 409);
    expect((await k.jobs.offers(ps[0]!.user)).items).toEqual([]);
  });

  it('a cancelled booking never starts dispatch from the delayed job', async () => {
    const { k, b, booking } = await world();
    await k.bookings.cancel(b.u, b.bookingId, { reason: 'x' }, {});
    await k.enterWindow(booking().scheduledFor);
    expect(k.dispatchRepo.runs).toHaveLength(0);
  });

  it('un-assigning starts a NEW run that excludes the previous pandit', async () => {
    const { k, ps, booking } = await world();
    await k.enterWindow(booking().scheduledFor);
    await k.jobs.accept(ps[0]!.user, liveOffers(k, booking().id)[0]!.id);
    await k.pump();
    expect(await k.dispatchRepo.findOtp(booking().id)).not.toBeNull();

    await k.adminDispatch.unassign(ADMIN_USER, booking().id, { reason: 'pandit unwell' }, META);
    await k.pump();
    expect(booking()).toMatchObject({ status: 'confirmed', panditId: null });
    expect(await k.dispatchRepo.findOtp(booking().id)).toBeNull();
    const runs = await k.dispatchRepo.listRuns(booking().id);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ status: 'active', source: 'unassign', excludedPanditIds: [ps[0]!.pandit.id] });
    const live = liveOffers(k, booking().id);
    expect(live).toHaveLength(1);
    expect(live[0]!.panditId).toBe(ps[1]!.pandit.id);
    expect(runs[0]!.candidateSnapshot.map((c) => c.panditId)).not.toContain(ps[0]!.pandit.id);
  });
});

describe('who is eligible (decision 1)', () => {
  const rankIds = async (k: DispatchKit, bookingId: string) =>
    (await k.dispatch.rank(k.repo.bookings.get(bookingId)!, [])).map((c) => c.panditId);

  it('filters on status, specialization, language, blocked date, radius and travel preference', async () => {
    const k = createDispatchKit();
    const ok = k.pandit();
    k.pandit({ status: 'pending' });
    k.pandit({ specializations: ['other-puja'] });
    k.pandit({ languages: ['en'] });
    const blocked = k.pandit({ blocked: ['2026-12-03'] });
    const far = k.pandit({ latitude: 13.4, longitude: 77.5946 }); // ~48 km, radius 25
    const travels = k.pandit({ latitude: 13.4, longitude: 77.5946, travelOutsideCity: true, travelRadiusKm: 80 });
    const made = await k.confirmed();
    const ids = await rankIds(k, made.bookingId);
    expect(ids).toContain(ok.pandit.id);
    expect(ids).toContain(travels.pandit.id);
    expect(ids).not.toContain(blocked.pandit.id);
    expect(ids).not.toContain(far.pandit.id);
    expect(ids).toHaveLength(2);
  });

  it('the weekly window must cover [start - buffer, end] (same rule as the slots)', async () => {
    const k = createDispatchKit();
    // booking 10:00-12:00 IST on a Thursday (weekday 4); buffer 45 -> needs 09:15 to 12:00
    const late = k.pandit({ weekly: [{ weekday: 4, start: '09:30', end: '21:00' }] });
    const early = k.pandit({ weekly: [{ weekday: 4, start: '09:00', end: '12:00' }] });
    const wrongDay = k.pandit({ weekly: [{ weekday: 2, start: '05:00', end: '21:00' }] });
    const made = await k.confirmed();
    const ids = await rankIds(k, made.bookingId);
    expect(ids).toEqual([early.pandit.id]);
    expect(ids).not.toContain(late.pandit.id);
    expect(ids).not.toContain(wrongDay.pandit.id);
  });

  it('a pandit with an overlapping active booking is excluded (same busy range as the DB constraint)', async () => {
    const k = createDispatchKit();
    const busy = k.pandit();
    const free = k.pandit({ latitude: 12.99 });
    const made = await k.confirmed();
    const b = k.repo.bookings.get(made.bookingId)!;
    k.repo.bookings.set('x', { ...b, id: 'x', code: 'TP-X', status: 'pandit_assigned', panditId: busy.pandit.id });
    expect(await rankIds(k, made.bookingId)).toEqual([free.pandit.id]);
    // just after the busy range (duration 120 + buffer 45) the pandit is free again
    k.repo.bookings.set('x', { ...b, id: 'x', code: 'TP-X', status: 'pandit_assigned', panditId: busy.pandit.id, scheduledFor: new Date(b.scheduledFor.getTime() - (120 + 45) * MINUTE) });
    expect((await rankIds(k, made.bookingId)).sort()).toEqual([busy.pandit.id, free.pandit.id].sort());
  });

  it('is_online matters only when the slot starts within 120 minutes', async () => {
    const k = createDispatchKit();
    const online = k.pandit({ isOnline: true });
    const offline = k.pandit({ isOnline: false });
    k.time.now = new Date('2026-12-01T00:00:00Z'); // 05:30 IST
    const soon = await k.confirmed({ scheduledFor: new Date('2026-12-01T02:00:00Z') }); // 07:30 IST: exactly 120 min
    expect(await rankIds(k, soon.bookingId)).toEqual([online.pandit.id]);
    const later = await k.confirmed({ scheduledFor: new Date('2026-12-03T04:30:00Z') });
    expect((await rankIds(k, later.bookingId)).sort()).toEqual([online.pandit.id, offline.pandit.id].sort());
  });

  it('excludePanditIds removes a pandit from the ranking', async () => {
    const k = createDispatchKit();
    const a = k.pandit();
    const b = k.pandit({ latitude: 12.99 });
    const made = await k.confirmed();
    const ranked = await k.dispatch.rank(k.repo.bookings.get(made.bookingId)!, [a.pandit.id]);
    expect(ranked.map((c) => c.panditId)).toEqual([b.pandit.id]);
  });

  it('an online booking skips the radius', async () => {
    const k = createDispatchKit();
    const faraway = k.pandit({ latitude: 28.6, longitude: 77.2 }); // Delhi
    const made = await k.confirmed({ mode: 'online', addressId: undefined });
    expect(await rankIds(k, made.bookingId)).toEqual([faraway.pandit.id]);
  });
});
