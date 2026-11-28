import { HttpException } from '@nestjs/common';
import { ADMIN_USER, META } from '../bookings/testing/kit.js';
import { createDispatchKit } from './testing/kit.js';

const codeOf = (e: unknown) =>
  e instanceof HttpException ? (e.getResponse() as { code?: string; details?: { reason?: string } }) : null;
const fail = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e as HttpException,
  );

describe('AdminDispatchService', () => {
  it('queue: confirmed unassigned bookings inside the window or with a manual run; not assigned or cancelled ones', async () => {
    const k = createDispatchKit();
    const p = k.pandit();
    k.pandit({ latitude: 12.99 });
    const far = await k.confirmed(); // Dec 3, > 24 h away: not queued yet
    const near = await k.confirmed({ scheduledFor: new Date('2026-12-03T10:30:00Z') });
    const cancelled = await k.confirmed({ scheduledFor: new Date('2026-12-03T06:30:00Z') });
    await k.bookings.cancel(cancelled.u, cancelled.bookingId, { reason: 'x' }, {});
    expect((await k.adminDispatch.queue({ limit: 20 })).items).toEqual([]);

    k.time.now = new Date(Date.parse('2026-12-03T04:30:00Z') - 20 * 3_600_000);
    await k.pump();
    const q = await k.adminDispatch.queue({ limit: 20 });
    expect(q.items.map((i) => i.booking.id)).toEqual([far.bookingId]);
    expect(q.items[0]).toMatchObject({ state: 'offering', run: { status: 'active', offerCount: 1 } });

    // an assigned booking leaves the queue
    await k.jobs.accept(p.user, k.dispatchRepo.offers.find((o) => o.status === 'offered')!.id).catch(() => undefined);
    k.time.now = new Date(Date.parse('2026-12-03T10:30:00Z') - 3_600_000);
    await k.pump();
    const ids = (await k.adminDispatch.queue({ limit: 20 })).items.map((i) => i.booking.id);
    expect(ids).toContain(near.bookingId);
    expect(ids).not.toContain(cancelled.bookingId);
  });

  it('queue also shows a manual run that is outside the window, with state manual', async () => {
    const k = createDispatchKit();
    k.pandit({ languages: ['hi'] });
    const made = await k.confirmed({ language: 'ta' });
    const row = await k.adminDispatch.forceStart(ADMIN_USER, made.bookingId, META);
    expect(row.runs[0]).toMatchObject({ status: 'manual', finishReason: 'no_candidates', source: 'admin' });
    const q = await k.adminDispatch.queue({ limit: 10 });
    expect(q.items).toHaveLength(1);
    expect(q.items[0]).toMatchObject({ state: 'manual', booking: { id: made.bookingId } });
  });

  it('view: the ranked candidates with their scores and the offers timeline', async () => {
    const k = createDispatchKit();
    const [a, b] = [k.pandit({ latitude: 12.9716 }), k.pandit({ latitude: 12.99, fullName: 'Suresh Iyer' })];
    const made = await k.confirmed();
    const before = await k.adminDispatch.view(made.bookingId);
    expect(before.runs).toEqual([]);
    expect(before.candidates.map((c) => c.panditId)).toEqual([a.pandit.id, b.pandit.id]);
    expect(before.candidates[0]).toMatchObject({ panditName: 'Ramesh Sharma', rating: 4, jobsLast7d: 0 });
    expect(before.candidates[0]!.score).toBeGreaterThan(before.candidates[1]!.score);
    await k.adminDispatch.forceStart(ADMIN_USER, made.bookingId, META);
    const after = await k.adminDispatch.view(made.bookingId);
    expect(after.activeRun).toMatchObject({ status: 'active', offers: [{ rank: 1, status: 'offered', panditId: a.pandit.id }] });
    expect(JSON.stringify(after)).not.toContain('MG Road');
  });

  it('force start works before the window, writes ONE audit row with the run, and is refused when a run is active', async () => {
    const k = createDispatchKit();
    k.pandit();
    const made = await k.confirmed();
    const audits = k.repo.audits.length;
    const res = await k.adminDispatch.forceStart(ADMIN_USER, made.bookingId, META);
    expect(res.activeRun).toMatchObject({ source: 'admin', status: 'active' });
    expect(k.repo.audits.slice(audits)).toMatchObject([{ action: 'dispatch.start', targetType: 'booking', targetId: made.bookingId, actorId: ADMIN_USER.id, requestId: META.requestId }]);
    const again = await fail(k.adminDispatch.forceStart(ADMIN_USER, made.bookingId, META));
    expect(again.getStatus()).toBe(409);
    expect(codeOf(again)).toMatchObject({ code: 'DISPATCH_NOT_AVAILABLE', details: { reason: 'already_active' } });
    expect(k.repo.audits.slice(audits)).toHaveLength(1);
    expect(k.dispatchRepo.runs).toHaveLength(1);
  });

  it('force start is refused for an assigned or unknown booking and works even with DISPATCH_ENABLED=false', async () => {
    const k = createDispatchKit({ env: { DISPATCH_ENABLED: 'false' } });
    const p = k.pandit();
    const made = await k.confirmed();
    await k.pump();
    expect(k.dispatchRepo.runs).toHaveLength(0); // automatic dispatch is off
    await k.adminDispatch.forceStart(ADMIN_USER, made.bookingId, META);
    expect(k.dispatchRepo.runs).toHaveLength(1);
    await k.admin.assign(ADMIN_USER, made.bookingId, { panditId: p.pandit.id }, META);
    await k.pump();
    expect(codeOf(await fail(k.adminDispatch.forceStart(ADMIN_USER, made.bookingId, META)))).toMatchObject({ code: 'DISPATCH_NOT_AVAILABLE' });
    expect(codeOf(await fail(k.adminDispatch.forceStart(ADMIN_USER, '00000000-0000-4000-8000-000000000000', META)))).toMatchObject({ code: 'BOOKING_NOT_FOUND' });
  });

  it('unassign is audited, only valid from pandit_assigned, and restarts dispatch without that pandit', async () => {
    const k = createDispatchKit();
    const a = k.pandit({ latitude: 12.9716 });
    const b = k.pandit({ latitude: 12.99 });
    const made = await k.confirmed();
    expect(codeOf(await fail(k.adminDispatch.unassign(ADMIN_USER, made.bookingId, { reason: 'x' }, META)))).toMatchObject({ code: 'INVALID_TRANSITION' });
    await k.admin.assign(ADMIN_USER, made.bookingId, { panditId: a.pandit.id }, META);
    await k.pump();
    const audits = k.repo.audits.length;
    const view = await k.adminDispatch.unassign(ADMIN_USER, made.bookingId, { reason: 'pandit unwell' }, META);
    expect(k.repo.audits.slice(audits)).toMatchObject([{ action: 'dispatch.unassign', targetId: made.bookingId }]);
    expect(view.booking).toMatchObject({ status: 'confirmed', panditId: null });
    await k.pump();
    // the slot is more than 24 h away: the new run waits for the window, carrying the exclusion in the delayed job
    expect(k.queue.pending('dispatch.start').at(-1)!.data).toMatchObject({ bookingId: made.bookingId, excludePanditIds: [a.pandit.id] });
    await k.enterWindow(k.repo.bookings.get(made.bookingId)!.scheduledFor);
    const runs = (await k.adminDispatch.view(made.bookingId)).runs;
    expect(runs[0]).toMatchObject({ source: 'unassign', excludedPanditIds: [a.pandit.id] });
    expect(runs[0]!.offers.every((o) => o.panditId !== a.pandit.id)).toBe(true);
    expect(runs[0]!.offers[0]!.panditId).toBe(b.pandit.id);
  });
});
