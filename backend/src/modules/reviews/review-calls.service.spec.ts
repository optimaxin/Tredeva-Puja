import { createReviewsKit, DAY, HOUR, type ReviewsKit } from './testing/kit.js';

let k: ReviewsKit;
beforeEach(() => {
  k = createReviewsKit();
});
const full = { reached: true, satisfaction: 4, onTime: true, contactSharedOffPlatform: false, askedExtraMoney: false } as const;

async function callFor() {
  const s = await k.completed();
  const call = [...k.reviewsRepo.calls.values()].find((c) => c.bookingId === s.bookingId)!;
  return { s, call };
}

describe('the queue', () => {
  it('sorts by due_by, filters by status, overdue and assignee, and hides the customer until claimed', async () => {
    const a = await callFor();
    k.advance(2 * HOUR);
    const b = await callFor();
    const me = k.staff();
    const other = k.staff();
    const list = await k.calls.list(me, { limit: 20 });
    expect(list.items.map((c) => c.id)).toEqual([a.call.id, b.call.id]);
    expect(list.items[0]).toMatchObject({ puja: { nameEn: 'Satyanarayan Katha' }, pandit: { name: 'Pt. Ramesh Sharma' }, customer: null, overdue: false });

    await k.calls.claim(me, a.call.id);
    const mine = await k.calls.list(me, { assignee: 'me', limit: 20 });
    expect(mine.items).toHaveLength(1);
    expect(mine.items[0]!.customer).toEqual({ firstName: 'Asha', maskedPhone: '+91******3210' });
    expect(JSON.stringify(mine)).not.toContain('9876543210');
    expect((await k.calls.list(other, { assignee: me.id, limit: 20 })).items[0]!.customer).toBeNull();
    expect((await k.calls.list(me, { status: 'pending', limit: 20 })).items).toHaveLength(1);

    k.advance(25 * HOUR);
    expect((await k.calls.list(me, { overdue: 'true', limit: 20 })).items).toHaveLength(2);
    const p1 = await k.calls.list(me, { limit: 1 });
    expect(p1.nextCursor).not.toBeNull();
    expect((await k.calls.list(me, { limit: 1, cursor: p1.nextCursor! })).items[0]!.id).toBe(b.call.id);
  });

  it('claim is a compare-and-set: of two simultaneous claims exactly one wins, and it stamps the script version', async () => {
    const { call } = await callFor();
    const x = k.staff();
    const y = k.staff();
    const results = await Promise.allSettled([k.calls.claim(x, call.id), k.calls.claim(y, call.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ response: { code: 'REVIEW_CALL_NOT_PENDING' } });
    expect((await k.reviewsRepo.findCall(call.id))!.scriptVersion).toBe(1);
    await expect(k.calls.claim(x, '00000000-0000-4000-8000-000000000999')).rejects.toMatchObject({ response: { code: 'REVIEW_CALL_NOT_FOUND' } });
  });

  it('release puts it back; only the assignee may release', async () => {
    const { call } = await callFor();
    const x = k.staff();
    await k.calls.claim(x, call.id);
    await expect(k.calls.release(k.staff(), call.id)).rejects.toMatchObject({ response: { code: 'REVIEW_CALL_NOT_YOURS' } });
    expect(await k.calls.release(x, call.id)).toMatchObject({ status: 'pending', assignedTo: null });
    await expect(k.calls.release(x, call.id)).rejects.toMatchObject({ response: { code: 'REVIEW_CALL_NOT_IN_PROGRESS' } });
  });
});

describe('outcome', () => {
  it('only the assigned caller may submit, and only once', async () => {
    const { call } = await callFor();
    const x = k.staff();
    await expect(k.calls.outcome(x, call.id, full)).rejects.toMatchObject({ response: { code: 'REVIEW_CALL_NOT_IN_PROGRESS' } });
    await k.calls.claim(x, call.id);
    await expect(k.calls.outcome(k.staff(), call.id, full)).rejects.toMatchObject({ response: { code: 'REVIEW_CALL_NOT_YOURS' } });
    const done = await k.calls.outcome(x, call.id, { ...full, notes: 'all good' });
    expect(done).toMatchObject({ status: 'done', customer: null, outcomes: [expect.objectContaining({ satisfaction: 4, scriptVersion: 1 })] });
    await expect(k.calls.outcome(x, call.id, full)).rejects.toMatchObject({ response: { code: 'REVIEW_CALL_NOT_IN_PROGRESS' } });
    expect(k.trust.flags).toHaveLength(0);
  });

  it('contact shared off platform raises a high flag, extra money a normal one, both idempotent and against the pandit user, ids only', async () => {
    const { s, call } = await callFor();
    const x = k.staff();
    await k.calls.claim(x, call.id);
    await k.calls.outcome(x, call.id, { ...full, contactSharedOffPlatform: true, askedExtraMoney: true, notes: 'private words' });
    expect(k.trust.flags).toHaveLength(2);
    expect(k.trust.flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'review_call', severity: 'high', userId: s.pandit.user.id, bookingId: s.bookingId, dedupeKey: `review-call:${call.id}:contact_shared` }),
        expect.objectContaining({ kind: 'review_call', severity: 'normal', dedupeKey: `review-call:${call.id}:extra_money` }),
      ]),
    );
    expect(JSON.stringify(k.trust.flags)).not.toContain('private words');
  });

  it('a failing flag leaves the call in progress, so the retry raises it without doubling', async () => {
    const { call } = await callFor();
    const x = k.staff();
    await k.calls.claim(x, call.id);
    k.trust.failWith = new Error('down');
    await expect(k.calls.outcome(x, call.id, { ...full, askedExtraMoney: true })).rejects.toThrow('down');
    expect((await k.reviewsRepo.findCall(call.id))!.status).toBe('in_progress');
    k.trust.failWith = null;
    await k.calls.outcome(x, call.id, { ...full, askedExtraMoney: true });
    expect(k.trust.flags).toHaveLength(1);
  });

  it('works without the trust port (flags off)', async () => {
    const off = createReviewsKit({ withPorts: false });
    const s = await off.completed();
    const call = [...off.reviewsRepo.calls.values()][0]!;
    const x = off.staff();
    await off.calls.claim(x, call.id);
    await expect(off.calls.outcome(x, call.id, { ...full, contactSharedOffPlatform: true })).resolves.toMatchObject({ status: 'done' });
    expect(s.bookingId).toBeDefined();
  });

  it('three unreached attempts end the call unreachable; each attempt returns it to the queue', async () => {
    const { call } = await callFor();
    const x = k.staff();
    for (let i = 1; i <= 2; i++) {
      await k.calls.claim(x, call.id);
      expect(await k.calls.outcome(x, call.id, { reached: false })).toMatchObject({ status: 'pending', attempts: i, assignedTo: null });
    }
    await k.calls.claim(x, call.id);
    expect(await k.calls.outcome(x, call.id, { reached: false })).toMatchObject({ status: 'unreachable', attempts: 3 });
    await expect(k.calls.claim(x, call.id)).rejects.toMatchObject({ response: { code: 'REVIEW_CALL_NOT_PENDING' } });
    expect(k.trust.flags).toHaveLength(0);
  });

  it('skip ends a pending call', async () => {
    const { call } = await callFor();
    expect(await k.calls.skip(k.staff(), call.id)).toMatchObject({ status: 'skipped' });
    await expect(k.calls.skip(k.staff(), call.id)).rejects.toMatchObject({ response: { code: 'REVIEW_CALL_NOT_PENDING' } });
    expect(DAY).toBeGreaterThan(0);
  });
});
