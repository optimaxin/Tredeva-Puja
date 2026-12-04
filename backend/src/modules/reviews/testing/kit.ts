import { randomUUID } from 'node:crypto';
import { PII_FIELDS } from '../../../common/crypto/pii-crypto.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { ADMIN_USER } from '../../bookings/testing/kit.js';
import type { LoyaltyCreditInput, LoyaltyPort } from '../../rewards/loyalty.port.js';
import { createRealtimeKit, type RealtimeKitOptions } from '../../realtime/testing/kit.js';
import type { RaiseFlagInput, TrustFlagPort } from '../../trust/trust-flag.port.js';
import { ReviewCallsService } from '../review-calls.service.js';
import { ReviewsAdminService } from '../reviews-admin.service.js';
import { ReviewsJobs } from '../reviews-jobs.service.js';
import { ReviewsService } from '../reviews.service.js';
import type { CompletedBookingRef } from '../reviews.repository.js';
import { InMemoryReviewsRepository } from './in-memory.js';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const META = { requestId: 'req-1', ip: '127.0.0.1' };
export const CALLER_PHONE = '+919876543210';

export class FakeLoyalty implements LoyaltyPort {
  readonly credits: LoyaltyCreditInput[] = [];
  failWith: Error | null = null;
  credit(input: LoyaltyCreditInput): Promise<{ applied: boolean }> {
    if (this.failWith) return Promise.reject(this.failWith);
    const dup = this.credits.some((c) => c.reason === input.reason && c.refType === input.refType && c.refId === input.refId);
    if (!dup) this.credits.push(input);
    return Promise.resolve({ applied: !dup });
  }
}

export class FakeTrust implements TrustFlagPort {
  readonly flags: (RaiseFlagInput & { flagId: string })[] = [];
  failWith: Error | null = null;
  raise(input: RaiseFlagInput): Promise<{ created: boolean; flagId: string }> {
    if (this.failWith) return Promise.reject(this.failWith);
    const dup = this.flags.find((f) => f.kind === input.kind && f.dedupeKey === input.dedupeKey);
    if (dup) return Promise.resolve({ created: false, flagId: dup.flagId });
    const flagId = randomUUID();
    this.flags.push({ ...input, flagId });
    return Promise.resolve({ created: true, flagId });
  }
}

export interface SentNotification {
  userId: string;
  template: string;
  data: object;
  dedupeKey?: string;
}
export class FakeNotifications {
  readonly sent: SentNotification[] = [];
  notify(userId: string, template: string, data: object, opts: { dedupeKey?: string } = {}): Promise<string | null> {
    if (opts.dedupeKey && this.sent.some((s) => s.dedupeKey === opts.dedupeKey)) return Promise.resolve('dup');
    this.sent.push({ userId, template, data, ...(opts.dedupeKey ? { dedupeKey: opts.dedupeKey } : {}) });
    return Promise.resolve(randomUUID());
  }
}

/** Reviews wired on the realtime kit (one fake clock, in-memory bookings / users / outbox) with fake loyalty, trust and notifications. */
export function createReviewsKit(opts: RealtimeKitOptions & { withPorts?: boolean } = {}) {
  const rt = createRealtimeKit(opts);
  const withPorts = opts.withPorts ?? true;
  const loyalty = new FakeLoyalty();
  const trust = new FakeTrust();
  const notifications = new FakeNotifications();
  const bookingsOf = (): CompletedBookingRef[] =>
    [...rt.repo.bookings.values()]
      .filter((b) => b.panditId && b.completedAt && (b.status === 'completed' || b.status === 'reviewed'))
      .map((b) => ({ bookingId: b.id, customerId: b.customerId, panditId: b.panditId!, completedAt: b.completedAt!, status: b.status }));
  const repo = new InMemoryReviewsRepository(rt.repo, {
    bookings: bookingsOf,
    context: async (bookingId, customerId, panditId) => {
      const cust = rt.identity.store.users.find((u) => u.id === customerId);
      return {
        bookingCode: rt.repo.bookings.get(bookingId)?.code ?? '',
        pujaNameEn: 'Satyanarayan Katha',
        pujaNameHi: 'सत्यनारायण कथा',
        customerName: cust?.displayName ?? null,
        customerPhoneEnc: cust?.phoneEnc ?? null,
        panditName: 'Pt. Ramesh Sharma',
        panditUserId: await rt.directory.userIdOf(panditId),
      };
    },
  });
  repo.now = rt.clock;
  const reviews = new ReviewsService(repo, rt.repo, rt.transitions, withPorts ? loyalty : undefined, rt.clock);
  const admin = new ReviewsAdminService(repo, rt.clock);
  const calls = new ReviewCallsService(repo, rt.crypto, withPorts ? trust : undefined, rt.clock);
  const jobs = new ReviewsJobs(repo, rt.repo, notifications as never, rt.clock);
  rt.observers.register((n) => jobs.onTransition(n));

  const staff = (): AuthUser => {
    const row = rt.identity.users.seedUser(`uid-${randomUUID()}`, ['staff']);
    return { id: row.id, firebaseUid: row.firebaseUid, roles: ['staff'], permissions: ['reviews.manage'], phoneVerified: true, mustChangePassword: false };
  };

  /** A completed booking (paid, assigned, run to `completed`); the customer gets a name and phone. */
  async function completed() {
    const s = await rt.assigned('completed');
    const cust = rt.identity.store.users.find((u) => u.id === s.customer.id)!;
    cust.displayName = 'Asha Verma';
    cust.phoneEnc = rt.crypto.encrypt(PII_FIELDS.userPhone, CALLER_PHONE);
    await rt.observers.idle();
    return s;
  }

  const outbox = (topic: string) => rt.repo.outbox.filter((o) => o.topic === topic);
  return { ...rt, loyalty, trust, notifications, reviewsRepo: repo, reviews, admin, calls, jobs, staff, completed, outbox, ADMIN_USER };
}
export type ReviewsKit = ReturnType<typeof createReviewsKit>;
