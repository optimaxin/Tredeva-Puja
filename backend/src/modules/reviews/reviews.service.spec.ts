import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { createReviewsKit, DAY, HOUR, META, type ReviewsKit } from './testing/kit.js';

let k: ReviewsKit;
beforeEach(() => {
  k = createReviewsKit();
});
const body = { rating: 5, tags: ['punctual', 'respectful'] as ('punctual' | 'respectful')[] };

describe('writing a review', () => {
  it('stores it, moves the booking to reviewed, updates the aggregate and credits points once', async () => {
    const s = await k.completed();
    const v = await k.reviews.create(s.customer, s.bookingId, { ...body, text: 'Wonderful, very clear explanation.' });
    expect(v).toMatchObject({ rating: 5, status: 'published', bookingId: s.bookingId });
    expect(k.repo.bookings.get(s.bookingId)!.status).toBe('reviewed');
    expect(await k.reviewsRepo.getStats(s.pandit.panditId)).toMatchObject({ reviewCount: 1, ratingSum: 5, stars: [0, 0, 0, 0, 1] });
    expect(k.loyalty.credits).toEqual([
      expect.objectContaining({ userId: s.customer.id, points: 50, reason: 'review', refType: 'review', refId: v.id }),
    ]);
    expect(await k.reviews.get(s.customer, s.bookingId)).toMatchObject({ id: v.id });
  });

  it('works without the loyalty port (points disabled) and survives a failing credit', async () => {
    const off = createReviewsKit({ withPorts: false });
    const a = await off.completed();
    await expect(off.reviews.create(a.customer, a.bookingId, body)).resolves.toBeDefined();
    const s = await k.completed();
    k.loyalty.failWith = new Error('ledger down');
    await expect(k.reviews.create(s.customer, s.bookingId, body)).resolves.toBeDefined();
  });

  it('refuses a second review, a booking that is not completed, someone else and a closed window', async () => {
    const s = await k.completed();
    await k.reviews.create(s.customer, s.bookingId, body);
    await expect(k.reviews.create(s.customer, s.bookingId, body)).rejects.toMatchObject({ response: { code: 'REVIEW_EXISTS' } });

    const t = await k.completed();
    await expect(k.reviews.create(k.user(), t.bookingId, body)).rejects.toMatchObject({ response: { code: 'BOOKING_NOT_FOUND' } });
    await expect(k.reviews.get(k.user(), s.bookingId)).rejects.toMatchObject({ response: { code: 'BOOKING_NOT_FOUND' } });

    const early = await k.assigned('in_progress');
    await expect(k.reviews.create(early.customer, early.bookingId, body)).rejects.toMatchObject({
      response: { code: 'REVIEW_NOT_ALLOWED', details: { status: 'in_progress' } },
    });

    k.advance(14 * DAY + HOUR);
    await expect(k.reviews.create(t.customer, t.bookingId, body)).rejects.toMatchObject({ response: { code: 'REVIEW_WINDOW_CLOSED' } });
    expect(await k.reviewsRepo.findReviewByBooking(t.bookingId)).toBeNull();
  });

  it('is still allowed just inside 14 days', async () => {
    const s = await k.completed();
    k.advance(14 * DAY - HOUR);
    await expect(k.reviews.create(s.customer, s.bookingId, body)).resolves.toBeDefined();
  });

  it('heals a booking left at completed (review stored, transition lost) on the next call, and returns 409', async () => {
    const s = await k.completed();
    await k.reviewsRepo.insertReview({ bookingId: s.bookingId, customerId: s.customer.id, panditId: s.pandit.panditId, rating: 4, tags: [], text: null });
    expect(k.repo.bookings.get(s.bookingId)!.status).toBe('completed');
    await expect(k.reviews.create(s.customer, s.bookingId, body)).rejects.toMatchObject({ response: { code: 'REVIEW_EXISTS' } });
    expect(k.repo.bookings.get(s.bookingId)!.status).toBe('reviewed');
  });

  it('serves the tag catalogue in both languages', () => {
    const { items } = k.reviews.tags();
    expect(items).toHaveLength(10);
    for (const t of items) expect(t.labelHi).not.toBe(t.labelEn);
  });
});

describe('moderation and the public list', () => {
  it('hide removes the review from the aggregate and the public list, restore brings it back, both audited; credit is not clawed back', async () => {
    const s = await k.completed();
    const v = await k.reviews.create(s.customer, s.bookingId, { ...body, text: 'Great puja overall, thank you.' });
    const admin = k.staff();
    const hidden = await k.admin.hide(admin, v.id, 'abusive', META);
    expect(hidden).toMatchObject({ status: 'hidden', hiddenReason: 'abusive' });
    expect(await k.reviewsRepo.getStats(s.pandit.panditId)).toMatchObject({ reviewCount: 0, ratingSum: 0 });
    expect((await k.reviews.publicList(s.pandit.panditId, { limit: 20 })).items).toHaveLength(0);
    expect(k.loyalty.credits).toHaveLength(1);

    await k.admin.hide(admin, v.id, 'again', META); // idempotent: no double decrement
    expect((await k.reviewsRepo.getStats(s.pandit.panditId)).reviewCount).toBe(0);

    await k.admin.restore(admin, v.id, META);
    expect(await k.reviewsRepo.getStats(s.pandit.panditId)).toMatchObject({ reviewCount: 1, ratingSum: 5 });
    expect(k.reviewsRepo.audits.map((a) => a.action)).toEqual(['review.hide', 'review.restore']);
    await expect(k.admin.hide(admin, '00000000-0000-4000-8000-000000000999', 'x', META)).rejects.toMatchObject({ response: { code: 'REVIEW_NOT_FOUND' } });
  });

  it('the public list shows the customer first name only, with the average and per-star counts', async () => {
    const a = await k.completed();
    await k.reviews.create(a.customer, a.bookingId, { rating: 5, tags: [], text: 'Lovely.' });
    const page = await k.reviews.publicList(a.pandit.panditId, { limit: 20 });
    expect(page.items).toEqual([expect.objectContaining({ customerFirstName: 'Asha', text: 'Lovely.' })]);
    expect(JSON.stringify(page)).not.toContain('Verma');
    expect(page.stats).toEqual({ count: 1, average: 5, stars: [0, 0, 0, 0, 1] });
  });

  it('the admin list filters by rating, status and pandit and paginates', async () => {
    const admin = k.staff();
    const made = [];
    for (const rating of [5, 2, 4]) {
      const s = await k.completed();
      made.push(await k.reviews.create(s.customer, s.bookingId, { rating, tags: [] }));
      k.advance(1000);
    }
    expect((await k.admin.list({ rating: 2, limit: 20 })).items).toHaveLength(1);
    const p1 = await k.admin.list({ limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await k.admin.list({ limit: 2, cursor: p1.nextCursor! });
    expect(p2.items).toHaveLength(1);
    await k.admin.hide(admin, made[0]!.id, 'r', META);
    expect((await k.admin.list({ status: 'hidden', limit: 20 })).items).toHaveLength(1);
  });

  it('config and script are versioned and audited', async () => {
    const admin = k.staff();
    expect(await k.admin.config()).toMatchObject({ version: 1, creditPoints: 50, isPlaceholder: true });
    expect(await k.admin.saveConfig(admin, { creditPoints: 80 }, META)).toMatchObject({ version: 2, creditPoints: 80, isPlaceholder: false });
    expect(await k.admin.saveScript(admin, { textEn: 'a', textHi: 'b' }, META)).toMatchObject({ version: 2 });
    expect(k.reviewsRepo.audits.map((a) => a.action)).toEqual(['reviews.config.update', 'review_call_script.update']);
    const s = await k.completed();
    await k.reviews.create(s.customer, s.bookingId, body);
    expect(k.loyalty.credits[0]!.points).toBe(80);
  });
});

describe('request jobs', () => {
  it('completion creates the call and the two delayed outbox rows once; the notification goes out only while unreviewed', async () => {
    const s = await k.completed();
    const done = k.repo.bookings.get(s.bookingId)!.completedAt!;
    expect(k.reviewsRepo.calls.size).toBe(1);
    expect([...k.reviewsRepo.calls.values()][0]!.dueBy).toEqual(new Date(done.getTime() + 24 * HOUR));
    expect(k.outbox(OUTBOX_TOPIC.reviewRequest)).toHaveLength(1);
    expect(k.outbox(OUTBOX_TOPIC.reviewRequest)[0]!.availableAt).toEqual(new Date(done.getTime() + 2 * HOUR));
    expect(k.outbox(OUTBOX_TOPIC.reviewReminder)[0]!.availableAt).toEqual(new Date(done.getTime() + 3 * DAY));
    await k.jobs.schedule({ bookingId: s.bookingId, customerId: s.customer.id, panditId: s.pandit.panditId, completedAt: done });
    expect(k.outbox(OUTBOX_TOPIC.reviewRequest)).toHaveLength(1);

    expect(await k.jobs.send(s.bookingId, 'request')).toBe(true);
    await k.jobs.send(s.bookingId, 'request');
    expect(k.notifications.sent.filter((n) => n.template === 'review_request')).toHaveLength(1);
    await k.reviews.create(s.customer, s.bookingId, body);
    expect(await k.jobs.send(s.bookingId, 'reminder')).toBe(false);
  });

  it('no reminder once the window closed; reconcile recreates a lost call', async () => {
    const s = await k.completed();
    k.reviewsRepo.calls.clear();
    k.repo.outbox.length = 0;
    expect(await k.jobs.reconcile()).toEqual({ callsCreated: 1, requestsQueued: 1 });
    expect(k.reviewsRepo.calls.size).toBe(1);
    expect(k.outbox(OUTBOX_TOPIC.reviewRequest)).toHaveLength(1);
    k.advance(15 * DAY);
    expect(await k.jobs.send(s.bookingId, 'reminder')).toBe(false);
  });
});
