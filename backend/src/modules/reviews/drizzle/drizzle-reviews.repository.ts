import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, lt, lte, notExists, or, sql, gte, type SQL } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { bookings, outbox } from '../../../db/schema/bookings.js';
import { pujaTypes } from '../../../db/schema/catalog.js';
import { panditProfiles } from '../../../db/schema/pandits.js';
import {
  panditRatingStats,
  reviewCallScript,
  reviewCalls,
  reviews,
  reviewsConfig,
  type ReviewCallOutcomeRow,
  type ReviewCallRow,
  type ReviewRow,
  type ReviewStatus,
} from '../../../db/schema/reviews.js';
import { users } from '../../../db/schema/users.js';
import { pgErrorCode } from '../../catalog/drizzle/pg-errors.js';
import { redactPii } from '../../admin/pii-mask.js';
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

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];
type Q = Pick<Tx, 'insert' | 'select' | 'update' | 'delete' | 'execute'>;

const toReview = (r: ReviewRow): ReviewRecord => ({ ...r, tags: [...r.tags] });
const toCall = (r: ReviewCallRow): ReviewCallRecord => ({ ...r });

@Injectable()
export class DrizzleReviewsRepository implements ReviewsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(tx: Q, actorId: string | null, a: TxAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  /** Adds (+1) or removes (-1) one review of `rating` stars from the pandit's aggregate. */
  private async bump(tx: Q, panditId: string, rating: number, by: 1 | -1): Promise<void> {
    const star = sql.raw(`star${rating}`);
    if (by === 1) {
      await tx.execute(sql`
        insert into pandit_rating_stats (pandit_id, review_count, rating_sum, ${star})
        values (${panditId}, 1, ${rating}, 1)
        on conflict (pandit_id) do update set
          review_count = pandit_rating_stats.review_count + 1,
          rating_sum = pandit_rating_stats.rating_sum + ${rating},
          ${star} = pandit_rating_stats.${star} + 1,
          updated_at = now()`);
    } else {
      await tx.execute(sql`
        update pandit_rating_stats set
          review_count = review_count - 1,
          rating_sum = rating_sum - ${rating},
          ${star} = ${star} - 1,
          updated_at = now()
        where pandit_id = ${panditId}`);
    }
  }

  async insertReview(input: NewReview) {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(reviews)
          .values({ ...input, tags: input.tags })
          .returning();
        await this.bump(tx, input.panditId, input.rating, 1);
        return { ok: true as const, review: toReview(row!) };
      });
    } catch (e) {
      if (pgErrorCode(e) === '23505') return { ok: false as const, reason: 'exists' as const };
      throw e;
    }
  }

  async findReviewByBooking(bookingId: string) {
    const [r] = await this.db.select().from(reviews).where(eq(reviews.bookingId, bookingId));
    return r ? toReview(r) : null;
  }
  async findReviewById(id: string) {
    const [r] = await this.db.select().from(reviews).where(eq(reviews.id, id));
    return r ? toReview(r) : null;
  }

  setReviewStatus(
    id: string,
    to: ReviewStatus,
    input: { actorId: string; reason: string | null; at: Date; audit: (b: ReviewRecord, a: ReviewRecord) => TxAudit },
  ): Promise<SetStatusResult> {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(reviews).where(eq(reviews.id, id)).for('update');
      if (!cur) return { ok: false as const, reason: 'not_found' as const };
      if (cur.status === to) return { ok: true as const, review: toReview(cur), changed: false };
      const [row] = await tx
        .update(reviews)
        .set({
          status: to,
          hiddenReason: to === 'hidden' ? input.reason : null,
          hiddenBy: to === 'hidden' ? input.actorId : null,
          hiddenAt: to === 'hidden' ? input.at : null,
        })
        .where(eq(reviews.id, id))
        .returning();
      await this.bump(tx, cur.panditId, cur.rating, to === 'hidden' ? -1 : 1);
      await this.insertAudit(tx, input.actorId, input.audit(toReview(cur), toReview(row!)));
      return { ok: true as const, review: toReview(row!), changed: true };
    });
  }

  async getStats(panditId: string): Promise<RatingStatsRecord> {
    const [s] = await this.db.select().from(panditRatingStats).where(eq(panditRatingStats.panditId, panditId));
    return {
      panditId,
      reviewCount: s?.reviewCount ?? 0,
      ratingSum: s?.ratingSum ?? 0,
      stars: [s?.star1 ?? 0, s?.star2 ?? 0, s?.star3 ?? 0, s?.star4 ?? 0, s?.star5 ?? 0],
    };
  }

  async listPublishedForPandit(
    panditId: string,
    after: { at: string; id: string } | undefined,
    limit: number,
  ): Promise<PublicReviewRow[]> {
    const conds: SQL[] = [eq(reviews.panditId, panditId), eq(reviews.status, 'published')];
    if (after) {
      const at = new Date(after.at);
      conds.push(or(lt(reviews.createdAt, at), and(eq(reviews.createdAt, at), lt(reviews.id, after.id)))!);
    }
    const rows = await this.db
      .select({ review: reviews, customerName: users.displayName })
      .from(reviews)
      .innerJoin(users, eq(users.id, reviews.customerId))
      .where(and(...conds))
      .orderBy(desc(reviews.createdAt), desc(reviews.id))
      .limit(limit);
    return rows.map((r) => ({ review: toReview(r.review), customerName: r.customerName }));
  }

  async listForAdmin(q: AdminReviewQuery) {
    const conds: SQL[] = [];
    if (q.rating) conds.push(eq(reviews.rating, q.rating));
    if (q.status) conds.push(eq(reviews.status, q.status));
    if (q.panditId) conds.push(eq(reviews.panditId, q.panditId));
    if (q.after) {
      const at = new Date(q.after.at);
      conds.push(or(lt(reviews.createdAt, at), and(eq(reviews.createdAt, at), lt(reviews.id, q.after.id)))!);
    }
    const rows = await this.db
      .select()
      .from(reviews)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(reviews.createdAt), desc(reviews.id))
      .limit(q.limit);
    return rows.map(toReview);
  }

  async getConfig(): Promise<ReviewsConfigRecord> {
    const [c] = await this.db.select().from(reviewsConfig).where(eq(reviewsConfig.isActive, true));
    if (!c) throw new Error('reviews_config has no active row (migration 0021 not applied?)');
    return { version: c.version, creditPoints: c.creditPoints, isPlaceholder: c.isPlaceholder, createdAt: c.createdAt };
  }

  saveConfig(input: { creditPoints: number; actorId: string; audit: (b: ReviewsConfigRecord, a: ReviewsConfigRecord) => TxAudit }) {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(reviewsConfig).where(eq(reviewsConfig.isActive, true)).for('update');
      if (!cur) throw new Error('reviews_config has no active row');
      await tx.update(reviewsConfig).set({ isActive: false }).where(eq(reviewsConfig.version, cur.version));
      const [row] = await tx
        .insert(reviewsConfig)
        .values({ version: cur.version + 1, creditPoints: input.creditPoints, isPlaceholder: false, isActive: true, createdBy: input.actorId })
        .returning();
      const before = { version: cur.version, creditPoints: cur.creditPoints, isPlaceholder: cur.isPlaceholder, createdAt: cur.createdAt };
      const after = { version: row!.version, creditPoints: row!.creditPoints, isPlaceholder: row!.isPlaceholder, createdAt: row!.createdAt };
      await this.insertAudit(tx, input.actorId, input.audit(before, after));
      return after;
    });
  }

  async getScript(): Promise<ReviewScriptRecord> {
    const [c] = await this.db.select().from(reviewCallScript).where(eq(reviewCallScript.isActive, true));
    if (!c) throw new Error('review_call_script has no active row (migration 0021 not applied?)');
    return { version: c.version, textEn: c.textEn, textHi: c.textHi, createdAt: c.createdAt };
  }

  saveScript(input: { textEn: string; textHi: string; actorId: string; audit: (b: ReviewScriptRecord, a: ReviewScriptRecord) => TxAudit }) {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(reviewCallScript).where(eq(reviewCallScript.isActive, true)).for('update');
      if (!cur) throw new Error('review_call_script has no active row');
      await tx.update(reviewCallScript).set({ isActive: false }).where(eq(reviewCallScript.version, cur.version));
      const [row] = await tx
        .insert(reviewCallScript)
        .values({ version: cur.version + 1, textEn: input.textEn, textHi: input.textHi, isActive: true, createdBy: input.actorId })
        .returning();
      const pick = (r: typeof cur) => ({ version: r.version, textEn: r.textEn, textHi: r.textHi, createdAt: r.createdAt });
      await this.insertAudit(tx, input.actorId, input.audit(pick(cur), pick(row!)));
      return pick(row!);
    });
  }

  async ensureCall(input: NewReviewCall) {
    const inserted = await this.db.insert(reviewCalls).values(input).onConflictDoNothing().returning();
    if (inserted[0]) return { call: toCall(inserted[0]), created: true };
    const [row] = await this.db.select().from(reviewCalls).where(eq(reviewCalls.bookingId, input.bookingId));
    return { call: toCall(row!), created: false };
  }
  async findCall(id: string) {
    const [r] = await this.db.select().from(reviewCalls).where(eq(reviewCalls.id, id));
    return r ? toCall(r) : null;
  }

  async listCalls(q: ReviewCallQuery) {
    const conds: SQL[] = [];
    if (q.status) conds.push(eq(reviewCalls.status, q.status));
    if (q.assignee) conds.push(eq(reviewCalls.assignedTo, q.assignee));
    if (q.overdueAt) {
      conds.push(inArray(reviewCalls.status, ['pending', 'in_progress']), lt(reviewCalls.dueBy, q.overdueAt));
    }
    if (q.after) {
      const due = new Date(q.after.dueBy);
      conds.push(or(sql`${reviewCalls.dueBy} > ${due}`, and(eq(reviewCalls.dueBy, due), sql`${reviewCalls.id} > ${q.after.id}`))!);
    }
    const rows = await this.db
      .select()
      .from(reviewCalls)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(asc(reviewCalls.dueBy), asc(reviewCalls.id))
      .limit(q.limit);
    return rows.map(toCall);
  }

  async claimCall(id: string, actorId: string, scriptVersion: number, at: Date) {
    const [r] = await this.db
      .update(reviewCalls)
      .set({ status: 'in_progress', assignedTo: actorId, claimedAt: at, scriptVersion })
      .where(and(eq(reviewCalls.id, id), eq(reviewCalls.status, 'pending')))
      .returning();
    return r ? toCall(r) : null;
  }
  async releaseCall(id: string, actorId: string, _at: Date) {
    const [r] = await this.db
      .update(reviewCalls)
      .set({ status: 'pending', assignedTo: null, claimedAt: null })
      .where(and(eq(reviewCalls.id, id), eq(reviewCalls.status, 'in_progress'), eq(reviewCalls.assignedTo, actorId)))
      .returning();
    return r ? toCall(r) : null;
  }

  recordOutcome(id: string, actorId: string, outcome: ReviewCallOutcomeRow, at: Date, maxAttempts: number): Promise<OutcomeResult> {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(reviewCalls).where(eq(reviewCalls.id, id)).for('update');
      if (!cur) return { ok: false as const, reason: 'not_found' as const };
      if (cur.status !== 'in_progress') return { ok: false as const, reason: 'not_in_progress' as const };
      if (cur.assignedTo !== actorId) return { ok: false as const, reason: 'not_yours' as const };
      const attempts = outcome.reached ? cur.attempts : cur.attempts + 1;
      const patch: Partial<ReviewCallRow> = { outcomes: [...cur.outcomes, outcome], attempts };
      if (outcome.reached) Object.assign(patch, { status: 'done', completedAt: at });
      else if (attempts >= maxAttempts) Object.assign(patch, { status: 'unreachable', completedAt: at });
      else Object.assign(patch, { status: 'pending', assignedTo: null, claimedAt: null });
      const [row] = await tx.update(reviewCalls).set(patch).where(eq(reviewCalls.id, id)).returning();
      return { ok: true as const, call: toCall(row!) };
    });
  }

  async skipCall(id: string, _actorId: string, at: Date) {
    const [r] = await this.db
      .update(reviewCalls)
      .set({ status: 'skipped', completedAt: at })
      .where(and(eq(reviewCalls.id, id), inArray(reviewCalls.status, ['pending', 'in_progress'])))
      .returning();
    return r ? toCall(r) : null;
  }

  /** Index: bookings_status_completed_idx-style scan on status + completed_at bounded by `since`; NOT EXISTS probes review_calls_booking_key. */
  async listCompletedWithoutCall(since: Date, limit: number): Promise<CompletedBookingRef[]> {
    const rows = await this.db
      .select({ id: bookings.id, customerId: bookings.customerId, panditId: bookings.panditId, completedAt: bookings.completedAt, status: bookings.status })
      .from(bookings)
      .where(
        and(
          inArray(bookings.status, ['completed', 'reviewed']),
          isNotNull(bookings.panditId),
          isNotNull(bookings.completedAt),
          gte(bookings.completedAt, since),
          notExists(this.db.select({ x: sql`1` }).from(reviewCalls).where(eq(reviewCalls.bookingId, bookings.id))),
        ),
      )
      .orderBy(asc(bookings.completedAt))
      .limit(limit);
    return rows.map((r) => ({ bookingId: r.id, customerId: r.customerId, panditId: r.panditId!, completedAt: r.completedAt!, status: r.status }));
  }

  async listAwaitingReview(since: Date, limit: number): Promise<CompletedBookingRef[]> {
    const rows = await this.db
      .select({ id: bookings.id, customerId: bookings.customerId, panditId: bookings.panditId, completedAt: bookings.completedAt, status: bookings.status })
      .from(bookings)
      .where(and(eq(bookings.status, 'completed'), isNotNull(bookings.panditId), isNotNull(bookings.completedAt), gte(bookings.completedAt, since), lte(bookings.completedAt, new Date())))
      .orderBy(asc(bookings.completedAt))
      .limit(limit);
    return rows.map((r) => ({ bookingId: r.id, customerId: r.customerId, panditId: r.panditId!, completedAt: r.completedAt!, status: r.status }));
  }

  async bookingContext(bookingId: string, customerId: string, panditId: string): Promise<BookingContext> {
    const [b] = await this.db
      .select({ code: bookings.code, pujaNameEn: pujaTypes.nameEn, pujaNameHi: pujaTypes.nameHi })
      .from(bookings)
      .leftJoin(pujaTypes, eq(pujaTypes.id, bookings.pujaTypeId))
      .where(eq(bookings.id, bookingId));
    const [c] = await this.db.select({ name: users.displayName, phoneEnc: users.phoneEnc }).from(users).where(eq(users.id, customerId));
    const [p] = await this.db
      .select({ name: panditProfiles.fullName, userId: panditProfiles.userId })
      .from(panditProfiles)
      .where(eq(panditProfiles.id, panditId));
    return {
      bookingCode: b?.code ?? '',
      pujaNameEn: b?.pujaNameEn ?? null,
      pujaNameHi: b?.pujaNameHi ?? null,
      customerName: c?.name ?? null,
      customerPhoneEnc: c?.phoneEnc ?? null,
      panditName: p?.name ?? null,
      panditUserId: p?.userId ?? null,
    };
  }

  async enqueueOutbox(drafts: OutboxDraft[]): Promise<void> {
    if (drafts.length === 0) return;
    await this.db
      .insert(outbox)
      .values(
        drafts.map((d) => ({
          topic: d.topic,
          payload: d.payload,
          dedupeKey: d.dedupeKey ?? null,
          ...(d.availableAt ? { availableAt: d.availableAt } : {}),
        })),
      )
      .onConflictDoNothing();
  }
}
