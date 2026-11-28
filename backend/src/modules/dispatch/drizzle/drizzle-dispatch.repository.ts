import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, getTableColumns, inArray, sql, type SQL } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { PANDIT_ACTIVE_STATUSES, bookings, type BookingRow } from '../../../db/schema/bookings.js';
import {
  bookingOtps,
  dispatchOffers,
  dispatchRuns,
  type BookingOtpRow,
  type DispatchOfferRow,
  type DispatchRunRow,
} from '../../../db/schema/dispatch.js';
import {
  panditProfiles,
  panditWeeklyAvailability,
} from '../../../db/schema/pandits.js';
import { redactPii } from '../../admin/pii-mask.js';
import { pgErrorCode } from '../../catalog/drizzle/pg-errors.js';
import { addIstDays, istInstant, istParts } from '../../bookings/ist.js';
import type { BookingRecord } from '../../bookings/repositories/records.js';
import type { Quote } from '../../bookings/pricing/price-quote.js';
import { JOB_ACTIVE_STATUSES, JOB_LOAD_STATUSES, LOAD_WINDOW_DAYS } from '../constants.js';
import { planOtpAttempt } from '../otp-attempt.js';
import {
  type AuditInput,
  type CandidateQuery,
  type CandidateRow,
  type ClaimResult,
  type DispatchOfferRecord,
  type DispatchRepository,
  type DispatchRunRecord,
  type JobListQuery,
  type JobListRow,
  type NewOffer,
  type NewRun,
  type OtpAttemptResult,
  type OtpRecord,
  type PanditRef,
  type QueueQuery,
  type QueueRow,
} from '../repositories/dispatch.repository.js';

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

const { location: _location, ...bookingColumns } = getTableColumns(bookings);
void _location;
const toBooking = (r: Omit<BookingRow, 'location'>): BookingRecord => ({
  ...r,
  quote: r.quote as unknown as Quote,
});
const toRun = (r: DispatchRunRow): DispatchRunRecord => ({ ...r });
const toOffer = (r: DispatchOfferRow): DispatchOfferRecord => ({ ...r });
const toOtp = (r: BookingOtpRow): OtpRecord => ({ ...r });
const ts = (col: SQL | typeof bookings.scheduledFor) =>
  sql<string>`to_char((${col}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const statusList = (statuses: readonly string[]) =>
  sql.join(
    statuses.map((s) => sql`${s}`),
    sql`, `,
  );
const uuidArray = (ids: string[]) =>
  ids.length === 0
    ? sql`'{}'::uuid[]`
    : sql`array[${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}]::uuid[]`;
const hhmm = (t: string): string => t.slice(0, 5);

@Injectable()
export class DrizzleDispatchRepository implements DispatchRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(tx: Tx, a: AuditInput): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: a.actorId,
      action: a.entry.action,
      targetType: a.entry.targetType,
      targetId: a.entry.targetId,
      before: redactPii(a.entry.before),
      after: redactPii(a.entry.after),
      requestId: a.entry.requestId,
      ip: a.entry.ip,
    });
  }

  // ------------------------------------------------------------------ pandits
  async findPanditByUserId(userId: string): Promise<PanditRef | null> {
    const [r] = await this.db
      .select({
        id: panditProfiles.id,
        userId: panditProfiles.userId,
        status: panditProfiles.status,
        fullName: panditProfiles.fullName,
      })
      .from(panditProfiles)
      .where(eq(panditProfiles.userId, userId));
    return r ?? null;
  }

  async findPanditById(id: string): Promise<PanditRef | null> {
    const [r] = await this.db
      .select({
        id: panditProfiles.id,
        userId: panditProfiles.userId,
        status: panditProfiles.status,
        fullName: panditProfiles.fullName,
      })
      .from(panditProfiles)
      .where(eq(panditProfiles.id, id));
    return r ?? null;
  }

  // ------------------------------------------------------------------ candidates
  async findCandidates(q: CandidateQuery): Promise<CandidateRow[]> {
    const nowIso = q.now.toISOString();
    const startIso = q.scheduledFor.toISOString();
    const busyMinutes = q.durationMinutes + q.bufferMinutes;
    const point = q.point
      ? sql`ST_SetSRID(ST_MakePoint(${q.point.longitude}, ${q.point.latitude}), 4326)::geography`
      : null;
    const radius = point
      ? sql`and p.service_location is not null
            and ST_DWithin(p.service_location, ${point},
                  (case when p.travel_outside_city is true and p.travel_radius_km is not null
                        then greatest(p.travel_radius_km, p.service_radius_km)
                        else p.service_radius_km end) * 1000)`
      : sql``;
    const distance = point
      ? sql`ST_Distance(p.service_location, ${point}) / 1000.0`
      : sql`null::float8`;
    const found = (await this.db.execute(
      sql`select p.id as pandit_id, p.user_id, ${distance} as distance_km,
                 (select count(*)::int from bookings j
                   where j.pandit_id = p.id
                     and j.status in (${statusList(JOB_LOAD_STATUSES)})
                     and j.scheduled_for >= ${nowIso}::timestamptz - make_interval(days => ${LOAD_WINDOW_DAYS})
                 ) as jobs_last_7d
            from pandit_profiles p
           where p.status = 'approved'
             and p.specializations @> array[${q.pujaSlug}]::text[]
             and p.languages @> array[${q.language}]::text[]
             and not (p.id = any(${uuidArray(q.excludePanditIds)}))
             ${radius}
             ${q.requireOnline ? sql`and p.is_online` : sql``}
             and not exists (select 1 from pandit_blocked_dates d
                              where d.pandit_id = p.id and d.blocked_on = ${q.istDate}::date)
             and not exists (select 1 from bookings b
                              where b.pandit_id = p.id
                                and b.id <> ${q.bookingId}::uuid
                                and b.status in (${statusList(PANDIT_ACTIVE_STATUSES)})
                                and booking_busy_range(b.scheduled_for, b.duration_minutes + b.buffer_minutes)
                                    && booking_busy_range(${startIso}::timestamptz, ${busyMinutes}::int))`,
    )) as unknown as {
      pandit_id: string;
      user_id: string;
      distance_km: number | string | null;
      jobs_last_7d: number | string;
    }[];
    if (found.length === 0) return [];
    const ids = found.map((r) => r.pandit_id);
    const weekly = await this.db
      .select({
        panditId: panditWeeklyAvailability.panditId,
        weekday: panditWeeklyAvailability.weekday,
        start: panditWeeklyAvailability.startTime,
        end: panditWeeklyAvailability.endTime,
      })
      .from(panditWeeklyAvailability)
      .where(inArray(panditWeeklyAvailability.panditId, ids));
    return found.map((r) => ({
      panditId: r.pandit_id,
      userId: r.user_id,
      distanceKm: r.distance_km === null ? null : Number(r.distance_km),
      jobsLast7d: Number(r.jobs_last_7d),
      // No reviews table yet: the ranking applies the neutral default.
      rating: null,
      weekly: weekly
        .filter((w) => w.panditId === r.pandit_id)
        .map((w) => ({ weekday: w.weekday, start: hhmm(w.start), end: hhmm(w.end) })),
    }));
  }

  // ------------------------------------------------------------------ runs
  async createRun(
    run: NewRun,
    audit?: AuditInput,
  ): Promise<{ run: DispatchRunRecord; created: boolean }> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(dispatchRuns)
        .values({
          bookingId: run.bookingId,
          status: run.status,
          source: run.source,
          excludedPanditIds: run.excludedPanditIds,
          candidateSnapshot: run.candidateSnapshot,
          finishReason: run.finishReason,
          startedAt: run.now,
          finishedAt: run.status === 'active' ? null : run.now,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) {
        const [existing] = await tx
          .select()
          .from(dispatchRuns)
          .where(and(eq(dispatchRuns.bookingId, run.bookingId), eq(dispatchRuns.status, 'active')));
        if (!existing) throw new Error('dispatch run insert conflicted but no active run exists');
        return { run: toRun(existing), created: false };
      }
      if (audit) await this.insertAudit(tx, audit);
      return { run: toRun(row), created: true };
    });
  }

  async findRun(id: string): Promise<DispatchRunRecord | null> {
    const [r] = await this.db.select().from(dispatchRuns).where(eq(dispatchRuns.id, id));
    return r ? toRun(r) : null;
  }

  async findActiveRun(bookingId: string): Promise<DispatchRunRecord | null> {
    const [r] = await this.db
      .select()
      .from(dispatchRuns)
      .where(and(eq(dispatchRuns.bookingId, bookingId), eq(dispatchRuns.status, 'active')));
    return r ? toRun(r) : null;
  }

  async listRuns(bookingId: string): Promise<DispatchRunRecord[]> {
    const rows = await this.db
      .select()
      .from(dispatchRuns)
      .where(eq(dispatchRuns.bookingId, bookingId))
      .orderBy(desc(dispatchRuns.startedAt), desc(dispatchRuns.id));
    return rows.map(toRun);
  }

  async finishRun(
    runId: string,
    from: readonly DispatchRunRecord['status'][],
    to: Exclude<DispatchRunRecord['status'], 'active'>,
    reason: string,
    now: Date,
  ): Promise<DispatchRunRecord | null> {
    const [row] = await this.db
      .update(dispatchRuns)
      .set({ status: to, finishReason: reason, finishedAt: now })
      .where(and(eq(dispatchRuns.id, runId), inArray(dispatchRuns.status, [...from])))
      .returning();
    return row ? toRun(row) : null;
  }

  // ------------------------------------------------------------------ offers
  async createOffer(offer: NewOffer): Promise<DispatchOfferRecord | null> {
    try {
      const [row] = await this.db
        .insert(dispatchOffers)
        .values(offer)
        .onConflictDoNothing()
        .returning();
      return row ? toOffer(row) : null;
    } catch (err) {
      // 23505: the one-open-offer-per-run index (an ON CONFLICT without a target covers every unique index, but be safe).
      if (pgErrorCode(err) === '23505') return null;
      throw err;
    }
  }

  async findOffer(id: string): Promise<DispatchOfferRecord | null> {
    const [r] = await this.db.select().from(dispatchOffers).where(eq(dispatchOffers.id, id));
    return r ? toOffer(r) : null;
  }

  async listOffers(runId: string): Promise<DispatchOfferRecord[]> {
    const rows = await this.db
      .select()
      .from(dispatchOffers)
      .where(eq(dispatchOffers.runId, runId))
      .orderBy(asc(dispatchOffers.rank));
    return rows.map(toOffer);
  }

  async listOffersForBooking(bookingId: string): Promise<DispatchOfferRecord[]> {
    const rows = await this.db
      .select()
      .from(dispatchOffers)
      .where(eq(dispatchOffers.bookingId, bookingId))
      .orderBy(asc(dispatchOffers.offeredAt), asc(dispatchOffers.rank));
    return rows.map(toOffer);
  }

  async listLiveOffers(panditId: string, now: Date): Promise<DispatchOfferRecord[]> {
    const rows = await this.db
      .select()
      .from(dispatchOffers)
      .where(
        and(
          eq(dispatchOffers.panditId, panditId),
          eq(dispatchOffers.status, 'offered'),
          sql`${dispatchOffers.expiresAt} > ${now.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(asc(dispatchOffers.expiresAt));
    return rows.map(toOffer);
  }

  async claimOffer(offerId: string, panditId: string, now: Date): Promise<ClaimResult> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(dispatchOffers)
        .where(eq(dispatchOffers.id, offerId))
        .for('update');
      if (!row || row.panditId !== panditId) return { kind: 'not_found' } as const;
      if (row.status === 'accepted') return { kind: 'already', offer: toOffer(row) } as const;
      if (row.status === 'expired') return { kind: 'expired', offer: toOffer(row) } as const;
      if (row.status !== 'offered') return { kind: 'taken', offer: toOffer(row) } as const;
      if (row.expiresAt <= now) return { kind: 'expired', offer: toOffer(row) } as const;
      const [claimed] = await tx
        .update(dispatchOffers)
        .set({ status: 'accepted', respondedAt: now })
        .where(eq(dispatchOffers.id, offerId))
        .returning();
      return { kind: 'claimed', offer: toOffer(claimed!) } as const;
    });
  }

  async resolveOffer(
    id: string,
    from: readonly DispatchOfferRecord['status'][],
    to: Exclude<DispatchOfferRecord['status'], 'offered'>,
    now: Date,
    extras: { rejectReason?: DispatchOfferRecord['rejectReason']; rejectNote?: string | null } = {},
  ): Promise<DispatchOfferRecord | null> {
    const [row] = await this.db
      .update(dispatchOffers)
      .set({
        status: to,
        respondedAt: now,
        ...(extras.rejectReason ? { rejectReason: extras.rejectReason } : {}),
        ...(extras.rejectNote !== undefined ? { rejectNote: extras.rejectNote } : {}),
      })
      .where(and(eq(dispatchOffers.id, id), inArray(dispatchOffers.status, [...from])))
      .returning();
    return row ? toOffer(row) : null;
  }

  async cancelOpenOffers(runId: string, now: Date): Promise<DispatchOfferRecord[]> {
    const rows = await this.db
      .update(dispatchOffers)
      .set({ status: 'cancelled', respondedAt: now })
      .where(and(eq(dispatchOffers.runId, runId), eq(dispatchOffers.status, 'offered')))
      .returning();
    return rows.map(toOffer);
  }

  // ------------------------------------------------------------------ door OTP
  async findOtp(bookingId: string): Promise<OtpRecord | null> {
    const [r] = await this.db.select().from(bookingOtps).where(eq(bookingOtps.bookingId, bookingId));
    return r ? toOtp(r) : null;
  }

  async insertOtp(
    otp: { bookingId: string; otpEnc: string; otpHash: string },
    now: Date,
  ): Promise<{ otp: OtpRecord; created: boolean }> {
    const [row] = await this.db
      .insert(bookingOtps)
      .values({ ...otp, createdAt: now })
      .onConflictDoNothing()
      .returning();
    if (row) return { otp: toOtp(row), created: true };
    const existing = await this.findOtp(otp.bookingId);
    if (!existing) throw new Error('otp insert conflicted but no row exists');
    return { otp: existing, created: false };
  }

  async replaceOtp(
    bookingId: string,
    otp: { otpEnc: string; otpHash: string },
    now: Date,
    audit?: AuditInput,
  ): Promise<OtpRecord | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(bookingOtps)
        .set({
          ...otp,
          attempts: 0,
          lockedUntil: null,
          verifiedAt: null,
          regeneratedAt: now,
        })
        .where(eq(bookingOtps.bookingId, bookingId))
        .returning();
      if (!row) return null;
      if (audit) await this.insertAudit(tx, audit);
      return toOtp(row);
    });
  }

  async deleteOtp(bookingId: string): Promise<void> {
    await this.db.delete(bookingOtps).where(eq(bookingOtps.bookingId, bookingId));
  }

  async attemptOtp(bookingId: string, expectedHash: string, now: Date): Promise<OtpAttemptResult> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(bookingOtps)
        .where(eq(bookingOtps.bookingId, bookingId))
        .for('update');
      if (!row) return { kind: 'missing' } as const;
      const plan = planOtpAttempt(toOtp(row), expectedHash, now);
      await tx.update(bookingOtps).set(plan.next).where(eq(bookingOtps.bookingId, bookingId));
      return plan.result;
    });
  }

  // ------------------------------------------------------------------ lists
  async listPanditJobs(q: JobListQuery): Promise<JobListRow[]> {
    const today = istParts(q.now).date;
    const todayStart = istInstant(today, 0).toISOString();
    const tomorrowStart = istInstant(addIstDays(today, 1), 0).toISOString();
    const sched = bookings.scheduledFor;
    const ranges: Record<JobListQuery['scope'], SQL> = {
      today: sql`${sched} >= ${todayStart}::timestamptz and ${sched} < ${tomorrowStart}::timestamptz
                 and ${bookings.status} in (${statusList(JOB_LOAD_STATUSES)})`,
      upcoming: sql`${sched} >= ${tomorrowStart}::timestamptz
                    and ${bookings.status} in (${statusList(JOB_ACTIVE_STATUSES)})`,
      past: sql`${sched} < ${todayStart}::timestamptz
                and ${bookings.status} in (${statusList([...JOB_LOAD_STATUSES, 'cancelled', 'refunded'])})`,
    };
    const desc_ = q.scope === 'past';
    const after = q.after
      ? desc_
        ? sql`and (${sched}, ${bookings.id}) < (${q.after.ts}::timestamptz, ${q.after.id}::uuid)`
        : sql`and (${sched}, ${bookings.id}) > (${q.after.ts}::timestamptz, ${q.after.id}::uuid)`
      : sql``;
    const rows = await this.db
      .select({ row: bookingColumns, cursorTs: ts(sched) })
      .from(bookings)
      .where(sql`${bookings.panditId} = ${q.panditId}::uuid and ${ranges[q.scope]} ${after}`)
      .orderBy(...(desc_ ? [desc(sched), desc(bookings.id)] : [asc(sched), asc(bookings.id)]))
      .limit(q.limit);
    return rows.map((r) => ({ booking: toBooking(r.row), cursorTs: r.cursorTs }));
  }

  async listQueue(q: QueueQuery): Promise<QueueRow[]> {
    const until = new Date(q.now.getTime() + q.windowHours * 3_600_000).toISOString();
    const sched = bookings.scheduledFor;
    const latestIsManual = sql`(select r.status from dispatch_runs r where r.booking_id = ${bookings.id}
                                 order by r.started_at desc, r.id desc limit 1) = 'manual'`;
    const after = q.after
      ? sql`and (${sched}, ${bookings.id}) > (${q.after.ts}::timestamptz, ${q.after.id}::uuid)`
      : sql``;
    const rows = await this.db
      .select({ row: bookingColumns, cursorTs: ts(sched) })
      .from(bookings)
      .where(
        sql`${bookings.status} = 'confirmed' and ${bookings.panditId} is null
            and (${sched} <= ${until}::timestamptz or ${latestIsManual}) ${after}`,
      )
      .orderBy(asc(sched), asc(bookings.id))
      .limit(q.limit);
    const out: QueueRow[] = [];
    for (const r of rows) {
      const runs = await this.listRuns(r.row.id);
      out.push({ booking: toBooking(r.row), latestRun: runs[0] ?? null, cursorTs: r.cursorTs });
    }
    return out;
  }
}
