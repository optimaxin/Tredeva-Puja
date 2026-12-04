/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
import type { ReviewCallOutcomeRow, ReviewStatus } from '../../../db/schema/reviews.js';
import type {
  AdminReviewQuery,
  BookingContext,
  CompletedBookingRef,
  NewReview,
  NewReviewCall,
  OutboxDraft,
  OutcomeResult,
  PublicReviewRow,
  RatingStatsRecord,
  ReviewCallQuery,
  ReviewCallRecord,
  ReviewRecord,
  ReviewScriptRecord,
  ReviewsConfigRecord,
  ReviewsRepository,
  SetStatusResult,
  TxAudit,
} from '../reviews.repository.js';

export interface OutboxSink {
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}
export interface InMemoryHooks {
  /** Completed or reviewed bookings (for the reconcile queries). */
  bookings?: () => CompletedBookingRef[];
  context?: (bookingId: string, customerId: string, panditId: string) => BookingContext | Promise<BookingContext>;
}

const emptyStats = (panditId: string): RatingStatsRecord => ({
  panditId,
  reviewCount: 0,
  ratingSum: 0,
  stars: [0, 0, 0, 0, 0],
});

/** In-memory reviews for unit and e2e tests (the Drizzle repository mirrors it, guard for guard). */
export class InMemoryReviewsRepository implements ReviewsRepository {
  readonly reviews = new Map<string, ReviewRecord>();
  readonly stats = new Map<string, RatingStatsRecord>();
  readonly calls = new Map<string, ReviewCallRecord>();
  readonly audits: ({ actorId: string } & TxAudit)[] = [];
  configs: ReviewsConfigRecord[] = [
    { version: 1, creditPoints: 50, isPlaceholder: true, createdAt: new Date(0) },
  ];
  scripts: ReviewScriptRecord[] = [
    { version: 1, textEn: 'Script v1', textHi: 'स्क्रिप्ट v1', createdAt: new Date(0) },
  ];
  now: () => Date = () => new Date();

  constructor(
    private readonly outbox: OutboxSink,
    private readonly hooks: InMemoryHooks = {},
  ) {}

  private bump(panditId: string, rating: number, by: 1 | -1): void {
    const s = this.stats.get(panditId) ?? emptyStats(panditId);
    s.reviewCount += by;
    s.ratingSum += by * rating;
    s.stars[rating - 1]! += by;
    this.stats.set(panditId, s);
  }

  async insertReview(input: NewReview) {
    if ([...this.reviews.values()].some((r) => r.bookingId === input.bookingId)) {
      return { ok: false as const, reason: 'exists' as const };
    }
    const now = this.now();
    const review: ReviewRecord = {
      id: randomUUID(),
      ...input,
      tags: [...input.tags],
      status: 'published',
      hiddenReason: null,
      hiddenBy: null,
      hiddenAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.reviews.set(review.id, review);
    this.bump(review.panditId, review.rating, 1);
    return { ok: true as const, review: { ...review } };
  }

  async findReviewByBooking(bookingId: string) {
    const r = [...this.reviews.values()].find((x) => x.bookingId === bookingId);
    return r ? { ...r } : null;
  }
  async findReviewById(id: string) {
    const r = this.reviews.get(id);
    return r ? { ...r } : null;
  }

  async setReviewStatus(
    id: string,
    to: ReviewStatus,
    input: { actorId: string; reason: string | null; at: Date; audit: (b: ReviewRecord, a: ReviewRecord) => TxAudit },
  ): Promise<SetStatusResult> {
    const r = this.reviews.get(id);
    if (!r) return { ok: false, reason: 'not_found' };
    if (r.status === to) return { ok: true, review: { ...r }, changed: false };
    const before = { ...r };
    r.status = to;
    r.hiddenReason = to === 'hidden' ? input.reason : null;
    r.hiddenBy = to === 'hidden' ? input.actorId : null;
    r.hiddenAt = to === 'hidden' ? input.at : null;
    r.updatedAt = input.at;
    this.bump(r.panditId, r.rating, to === 'hidden' ? -1 : 1);
    this.audits.push({ actorId: input.actorId, ...structuredClone(input.audit(before, { ...r })) });
    return { ok: true, review: { ...r }, changed: true };
  }

  async getStats(panditId: string) {
    const s = this.stats.get(panditId) ?? emptyStats(panditId);
    return { ...s, stars: [...s.stars] as RatingStatsRecord['stars'] };
  }

  listPublishedForPandit(panditId: string, after: { at: string; id: string } | undefined, limit: number): Promise<PublicReviewRow[]> {
    const rows = this.sorted([...this.reviews.values()].filter((r) => r.panditId === panditId && r.status === 'published'), after).slice(0, limit);
    return Promise.all(
      rows.map(async (review) => ({
        review: { ...review },
        customerName: (await this.hooks.context?.(review.bookingId, review.customerId, review.panditId))?.customerName ?? null,
      })),
    );
  }

  private sorted(rows: ReviewRecord[], after?: { at: string; id: string }): ReviewRecord[] {
    return rows
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
      .filter((r) => !after || r.createdAt.toISOString() < after.at || (r.createdAt.toISOString() === after.at && r.id < after.id));
  }

  async listForAdmin(q: AdminReviewQuery) {
    return this.sorted(
      [...this.reviews.values()].filter(
        (r) => (!q.rating || r.rating === q.rating) && (!q.status || r.status === q.status) && (!q.panditId || r.panditId === q.panditId),
      ),
      q.after,
    )
      .slice(0, q.limit)
      .map((r) => ({ ...r }));
  }

  async getConfig() {
    return { ...this.configs[this.configs.length - 1]! };
  }
  async saveConfig(input: { creditPoints: number; actorId: string; audit: (b: ReviewsConfigRecord, a: ReviewsConfigRecord) => TxAudit }) {
    const before = this.configs[this.configs.length - 1]!;
    const after: ReviewsConfigRecord = { version: before.version + 1, creditPoints: input.creditPoints, isPlaceholder: false, createdAt: this.now() };
    this.configs.push(after);
    this.audits.push({ actorId: input.actorId, ...structuredClone(input.audit({ ...before }, { ...after })) });
    return { ...after };
  }
  async getScript() {
    return { ...this.scripts[this.scripts.length - 1]! };
  }
  async saveScript(input: { textEn: string; textHi: string; actorId: string; audit: (b: ReviewScriptRecord, a: ReviewScriptRecord) => TxAudit }) {
    const before = this.scripts[this.scripts.length - 1]!;
    const after: ReviewScriptRecord = { version: before.version + 1, textEn: input.textEn, textHi: input.textHi, createdAt: this.now() };
    this.scripts.push(after);
    this.audits.push({ actorId: input.actorId, ...structuredClone(input.audit({ ...before }, { ...after })) });
    return { ...after };
  }

  async ensureCall(input: NewReviewCall) {
    const found = [...this.calls.values()].find((c) => c.bookingId === input.bookingId);
    if (found) return { call: { ...found }, created: false };
    const now = this.now();
    const call: ReviewCallRecord = {
      id: randomUUID(),
      ...input,
      status: 'pending',
      assignedTo: null,
      claimedAt: null,
      attempts: 0,
      scriptVersion: null,
      outcomes: [],
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.calls.set(call.id, call);
    return { call: { ...call }, created: true };
  }
  async findCall(id: string) {
    const c = this.calls.get(id);
    return c ? { ...c } : null;
  }
  async listCalls(q: ReviewCallQuery) {
    return [...this.calls.values()]
      .filter(
        (c) =>
          (!q.status || c.status === q.status) &&
          (!q.assignee || c.assignedTo === q.assignee) &&
          (!q.overdueAt || (['pending', 'in_progress'].includes(c.status) && c.dueBy.getTime() < q.overdueAt.getTime())),
      )
      .sort((a, b) => a.dueBy.getTime() - b.dueBy.getTime() || (a.id < b.id ? -1 : 1))
      .filter((c) => !q.after || c.dueBy.toISOString() > q.after.dueBy || (c.dueBy.toISOString() === q.after.dueBy && c.id > q.after.id))
      .slice(0, q.limit)
      .map((c) => ({ ...c }));
  }
  async claimCall(id: string, actorId: string, scriptVersion: number, at: Date) {
    const c = this.calls.get(id);
    if (!c || c.status !== 'pending') return null;
    Object.assign(c, { status: 'in_progress', assignedTo: actorId, claimedAt: at, scriptVersion, updatedAt: at });
    return { ...c };
  }
  async releaseCall(id: string, actorId: string, at: Date) {
    const c = this.calls.get(id);
    if (!c || c.status !== 'in_progress' || c.assignedTo !== actorId) return null;
    Object.assign(c, { status: 'pending', assignedTo: null, claimedAt: null, updatedAt: at });
    return { ...c };
  }
  async recordOutcome(id: string, actorId: string, outcome: ReviewCallOutcomeRow, at: Date, maxAttempts: number): Promise<OutcomeResult> {
    const c = this.calls.get(id);
    if (!c) return { ok: false, reason: 'not_found' };
    if (c.status !== 'in_progress') return { ok: false, reason: 'not_in_progress' };
    if (c.assignedTo !== actorId) return { ok: false, reason: 'not_yours' };
    c.outcomes = [...c.outcomes, structuredClone(outcome)];
    c.updatedAt = at;
    if (outcome.reached) {
      Object.assign(c, { status: 'done', completedAt: at });
    } else {
      c.attempts += 1;
      if (c.attempts >= maxAttempts) Object.assign(c, { status: 'unreachable', completedAt: at });
      else Object.assign(c, { status: 'pending', assignedTo: null, claimedAt: null });
    }
    return { ok: true, call: { ...c } };
  }
  async skipCall(id: string, actorId: string, at: Date) {
    const c = this.calls.get(id);
    if (!c || !['pending', 'in_progress'].includes(c.status)) return null;
    Object.assign(c, { status: 'skipped', completedAt: at, updatedAt: at, assignedTo: c.assignedTo ?? null });
    void actorId;
    return { ...c };
  }

  async listCompletedWithoutCall(since: Date, limit: number) {
    return (this.hooks.bookings?.() ?? [])
      .filter((b) => b.completedAt.getTime() >= since.getTime() && !this.calls.has(b.bookingId) && ![...this.calls.values()].some((c) => c.bookingId === b.bookingId))
      .slice(0, limit);
  }
  async listAwaitingReview(since: Date, limit: number) {
    return (this.hooks.bookings?.() ?? [])
      .filter((b) => b.status === 'completed' && b.completedAt.getTime() >= since.getTime())
      .slice(0, limit);
  }
  async bookingContext(bookingId: string, customerId: string, panditId: string): Promise<BookingContext> {
    return (
      (await this.hooks.context?.(bookingId, customerId, panditId)) ?? {
        bookingCode: bookingId.slice(0, 8),
        pujaNameEn: null,
        pujaNameHi: null,
        customerName: null,
        customerPhoneEnc: null,
        panditName: null,
        panditUserId: null,
      }
    );
  }
  enqueueOutbox(drafts: OutboxDraft[]) {
    return this.outbox.enqueueOutbox(drafts);
  }
}
