import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { outbox } from '../../../db/schema/bookings.js';
import {
  templeChangeRequests,
  templeUsers,
  type PortalMemberStatus,
  type PortalRole,
  type TempleChangeRequestRow,
  type TempleUserRow,
} from '../../../db/schema/temple-portal.js';
import {
  templePujaBookings,
  templePujaSlots,
  templePujas,
  type ViewingMode,
} from '../../../db/schema/temple-pujas.js';
import { chadawaReceipts, chadawaTransactions, temples } from '../../../db/schema/temples.js';
import { userRoles, users } from '../../../db/schema/users.js';
import type { Role } from '../../../db/schema/enums.js';
import { redactPii } from '../../admin/pii-mask.js';
import { uniqueViolationConstraint } from '../../pandits/drizzle/pg-errors.js';
import type { SlotRecord } from '../../temple-pujas/repositories/temple-pujas.repository.js';
import { MAX_PENDING_REQUESTS } from '../constants.js';
import type { Bucket } from '../range.js';
import type {
  ApproveInput,
  AuditBuilder,
  BookingFilter,
  CancelSlotInput,
  CancelSlotResult,
  ChadawaFilter,
  ChadawaStatsRow,
  CreateAccountInput,
  CreateAccountResult,
  CreateRequestResult,
  DecideInput,
  DecideResult,
  InstantRange,
  Keyset,
  MarkPasswordIssuedInput,
  MemberAdminRow,
  MemberRecord,
  NewRequest,
  OfferingBreakdownRow,
  OutboxDraft,
  PendingRef,
  PortalBookingRecord,
  PortalChadawaRecord,
  PortalSlotRecord,
  PujaBreakdownRow,
  PujaStatsRow,
  PujaWithCounts,
  RequestListQuery,
  RequestRecord,
  RequestRow,
  RosterRecord,
  ScopeRecord,
  SeriesMetric,
  SeriesRow,
  SlotQuery,
  TemplePortalRepository,
  TxAudit,
  UpcomingStatsRow,
} from '../repositories/temple-portal.repository.js';

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];
type Q = Pick<Tx, 'insert' | 'select' | 'update' | 'delete' | 'execute'>;

const num = (v: unknown): number => Number(v ?? 0);
/** A timestamptz literal from an instant (an ISO string parameter, cast in SQL). */
const ts = (d: Date): SQL => sql`${d.toISOString()}::timestamptz`;
const escapeLike = (v: string): string => v.replace(/[\\%_]/g, '\\$&');

const toMember = (r: TempleUserRow): MemberRecord => ({ ...r });
const toRequest = (r: TempleChangeRequestRow): RequestRecord => ({
  ...r,
  payload: r.payload,
});
const asRows = <T>(res: unknown): T[] => res as T[];

const decider = alias(users, 'decider');

/** `(captured_at, id)` strictly before the cursor, for a newest-first list. */
const beforeKeyset = (
  at: typeof chadawaTransactions.capturedAt | typeof templePujaBookings.capturedAt,
  id: typeof chadawaTransactions.id | typeof templePujaBookings.id,
  after?: Keyset,
): SQL | undefined =>
  after
    ? or(lt(at, new Date(after.at)), and(eq(at, new Date(after.at)), lt(id, after.id)))
    : undefined;

@Injectable()
export class DrizzleTemplePortalRepository implements TemplePortalRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(q: Q, actorId: string | null, a: TxAudit): Promise<void> {
    await q.insert(adminAuditLog).values({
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

  private async enqueueIn(q: Q, drafts: OutboxDraft[]): Promise<void> {
    if (drafts.length === 0) return;
    await q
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

  enqueueOutbox(drafts: OutboxDraft[]) {
    return this.enqueueIn(this.db, drafts);
  }

  async writeAudit(actorId: string | null, audit: TxAudit): Promise<void> {
    await this.insertAudit(this.db, actorId, audit);
  }

  // ===================================================================== membership
  async findScope(userId: string): Promise<ScopeRecord | null> {
    const [row] = await this.db
      .select({ m: templeUsers, templeStatus: temples.status })
      .from(templeUsers)
      .innerJoin(temples, eq(temples.id, templeUsers.templeId))
      .where(eq(templeUsers.userId, userId))
      .limit(1);
    return row ? { ...toMember(row.m), templeStatus: row.templeStatus } : null;
  }

  async touchLastSeen(userId: string, now: Date, olderThan: Date): Promise<void> {
    await this.db
      .update(templeUsers)
      .set({ lastSeenAt: now })
      .where(
        and(
          eq(templeUsers.userId, userId),
          or(isNull(templeUsers.lastSeenAt), lt(templeUsers.lastSeenAt, olderThan)),
        ),
      );
  }

  private memberAdminSelect() {
    return this.db
      .select({
        m: templeUsers,
        loginEmailEnc: users.emailEnc,
        mustChangePassword: users.mustChangePassword,
      })
      .from(templeUsers)
      .innerJoin(users, eq(users.id, templeUsers.userId));
  }

  async listMembers(templeId: string): Promise<MemberAdminRow[]> {
    const rows = await this.memberAdminSelect()
      .where(eq(templeUsers.templeId, templeId))
      .orderBy(asc(templeUsers.createdAt), asc(templeUsers.userId));
    return rows.map((r) => ({
      ...toMember(r.m),
      loginEmailEnc: r.loginEmailEnc,
      mustChangePassword: r.mustChangePassword,
    }));
  }

  async findMember(templeId: string, userId: string): Promise<MemberAdminRow | null> {
    const [r] = await this.memberAdminSelect()
      .where(and(eq(templeUsers.templeId, templeId), eq(templeUsers.userId, userId)))
      .limit(1);
    return r
      ? {
          ...toMember(r.m),
          loginEmailEnc: r.loginEmailEnc,
          mustChangePassword: r.mustChangePassword,
        }
      : null;
  }

  async createAccount(input: CreateAccountInput): Promise<CreateAccountResult> {
    try {
      return await this.db.transaction(async (tx): Promise<CreateAccountResult> => {
        const [temple] = await tx
          .select({ id: temples.id })
          .from(temples)
          .where(eq(temples.id, input.templeId))
          .limit(1);
        if (!temple) return { ok: false, reason: 'temple_not_found' };
        const [taken] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            or(eq(users.emailHash, input.loginEmailHash), eq(users.firebaseUid, input.firebaseUid)),
          )
          .limit(1);
        if (taken) return { ok: false, reason: 'email_in_use' };
        const [user] = await tx
          .insert(users)
          .values({
            firebaseUid: input.firebaseUid,
            displayName: input.displayName,
            emailEnc: input.loginEmailEnc,
            emailHash: input.loginEmailHash,
            mustChangePassword: true,
            passwordBaselineAt: input.passwordBaselineAt,
          })
          .returning({ id: users.id });
        if (!user) throw new Error('user insert returned no row');
        const roles: Role[] = ['customer', 'temple_admin'];
        await tx
          .insert(userRoles)
          .values(roles.map((role) => ({ userId: user.id, role, grantedBy: input.actorUserId })));
        await tx.insert(templeUsers).values({
          userId: user.id,
          templeId: input.templeId,
          portalRole: input.portalRole,
          status: 'active',
          displayName: input.displayName,
          createdBy: input.actorUserId,
        });
        await this.insertAudit(tx, input.actorUserId, {
          ...input.audit,
          targetId: user.id,
        });
        return { ok: true, userId: user.id, roles };
      });
    } catch (err) {
      const c = uniqueViolationConstraint(err);
      if (c === 'temple_users_pkey') return { ok: false, reason: 'already_member' };
      if (c !== undefined) return { ok: false, reason: 'email_in_use' };
      throw err;
    }
  }

  async markPasswordIssued(input: MarkPasswordIssuedInput): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(users)
        .set({ mustChangePassword: true, passwordBaselineAt: input.baselineAt })
        .where(eq(users.id, input.userId))
        .returning({ id: users.id });
      if (rows.length === 0) return false;
      await this.insertAudit(tx, input.actorUserId, input.audit);
      return true;
    });
  }

  async updateMember(
    templeId: string,
    userId: string,
    patch: { portalRole?: PortalRole; displayName?: string },
    actorId: string,
    audit: AuditBuilder<MemberRecord>,
  ): Promise<MemberRecord | null> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(templeUsers)
        .where(and(eq(templeUsers.templeId, templeId), eq(templeUsers.userId, userId)))
        .for('update');
      if (!before) return null;
      const [after] = await tx
        .update(templeUsers)
        .set({
          ...(patch.portalRole !== undefined ? { portalRole: patch.portalRole } : {}),
          ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        })
        .where(eq(templeUsers.userId, userId))
        .returning();
      if (patch.displayName !== undefined) {
        await tx.update(users).set({ displayName: patch.displayName }).where(eq(users.id, userId));
      }
      await this.insertAudit(tx, actorId, audit(toMember(before), toMember(after!)));
      return toMember(after!);
    });
  }

  async setMemberStatus(
    templeId: string,
    userId: string,
    status: PortalMemberStatus,
    actorId: string,
    now: Date,
    audit: AuditBuilder<MemberRecord>,
  ): Promise<MemberRecord | null> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(templeUsers)
        .where(and(eq(templeUsers.templeId, templeId), eq(templeUsers.userId, userId)))
        .for('update');
      if (!before) return null;
      const [after] = await tx
        .update(templeUsers)
        .set({ status, disabledAt: status === 'disabled' ? now : null })
        .where(eq(templeUsers.userId, userId))
        .returning();
      await this.insertAudit(tx, actorId, audit(toMember(before), toMember(after!)));
      return toMember(after!);
    });
  }

  // ===================================================================== stats
  // Every aggregate runs in SQL. A "day" is an IST day: the service turns the inclusive IST range into the half-open UTC
  // instants [start, end); the time series buckets with `at time zone 'Asia/Kolkata'`. Money is integer paise (bigint sums
  // are cast and converted with Number(): paise totals stay far below 2^53).

  async chadawaStats(templeId: string, r: InstantRange): Promise<ChadawaStatsRow> {
    const rows = asRows<Record<string, unknown>>(
      await this.db.execute(sql`
        select
          (count(*) filter (where status = 'paid'))::int as received_count,
          coalesce(sum(offering_paise) filter (where status = 'paid'), 0)::bigint as offering_paise,
          coalesce(sum(transfer_paise) filter (where status = 'paid' and transfer_status = 'processed'), 0)::bigint as transferred_paise,
          coalesce(sum(transfer_paise) filter (where status = 'paid' and transfer_status = 'pending'), 0)::bigint as pending_paise,
          (count(*) filter (where status = 'paid' and transfer_status = 'failed'))::int as failed_transfer_count,
          coalesce(sum(transfer_reversed_paise), 0)::bigint as reversed_paise,
          (count(*) filter (where status = 'refunded'))::int as refunded_count,
          coalesce(sum(offering_paise) filter (where status = 'refunded'), 0)::bigint as refunded_paise,
          (count(distinct user_id) filter (where status = 'paid'))::int as unique_devotees
        from chadawa_transactions
        where temple_id = ${templeId}::uuid
          and status in ('paid', 'refunded')
          and captured_at >= ${ts(r.start)} and captured_at < ${ts(r.end)}`),
    );
    const x = rows[0] ?? {};
    return {
      receivedCount: num(x['received_count']),
      offeringPaise: num(x['offering_paise']),
      transferredPaise: num(x['transferred_paise']),
      pendingTransferPaise: num(x['pending_paise']),
      failedTransferCount: num(x['failed_transfer_count']),
      reversedPaise: num(x['reversed_paise']),
      refundedCount: num(x['refunded_count']),
      refundedPaise: num(x['refunded_paise']),
      uniqueDevotees: num(x['unique_devotees']),
    };
  }

  async pujaStats(templeId: string, r: InstantRange): Promise<PujaStatsRow> {
    const money = asRows<Record<string, unknown>>(
      await this.db.execute(sql`
        select
          (count(*) filter (where status = 'confirmed'))::int as bookings_confirmed,
          coalesce(sum(price_paise) filter (where status = 'confirmed'), 0)::bigint as gross_paise,
          coalesce(sum(commission_paise) filter (where status = 'confirmed'), 0)::bigint as commission_paise,
          coalesce(sum(transfer_paise) filter (where status = 'confirmed'), 0)::bigint as net_paise,
          (count(*) filter (where status in ('cancelled', 'refunded')))::int as cancelled_count,
          coalesce(sum(price_paise) filter (where status = 'refunded'), 0)::bigint as refunded_paise
        from temple_puja_bookings
        where temple_id = ${templeId}::uuid
          and captured_at >= ${ts(r.start)} and captured_at < ${ts(r.end)}`),
    );
    // Seats are measured on the slots that START in the range (not cancelled): offered = capacity, sold = confirmed bookings.
    const seats = asRows<Record<string, unknown>>(
      await this.db.execute(sql`
        select
          coalesce(sum(s.capacity), 0)::bigint as seats_offered,
          coalesce(sum(c.n), 0)::bigint as seats_sold
        from temple_puja_slots s
        join temple_pujas p on p.id = s.temple_puja_id
        left join lateral (
          select count(*)::int as n from temple_puja_bookings b
           where b.slot_id = s.id and b.status = 'confirmed') c on true
        where p.temple_id = ${templeId}::uuid
          and s.status <> 'cancelled'
          and s.starts_at >= ${ts(r.start)} and s.starts_at < ${ts(r.end)}`),
    );
    const m = money[0] ?? {};
    const s = seats[0] ?? {};
    return {
      bookingsConfirmed: num(m['bookings_confirmed']),
      grossPaise: num(m['gross_paise']),
      commissionPaise: num(m['commission_paise']),
      netPaise: num(m['net_paise']),
      seatsSold: num(s['seats_sold']),
      seatsOffered: num(s['seats_offered']),
      cancelledCount: num(m['cancelled_count']),
      refundedPaise: num(m['refunded_paise']),
    };
  }

  async upcomingStats(templeId: string, now: Date): Promise<UpcomingStatsRow> {
    const rows = asRows<Record<string, unknown>>(
      await this.db.execute(sql`
        select count(*)::int as slots, coalesce(sum(c.n), 0)::bigint as seats_booked
        from temple_puja_slots s
        join temple_pujas p on p.id = s.temple_puja_id
        left join lateral (
          select count(*)::int as n from temple_puja_bookings b
           where b.slot_id = s.id and b.status = 'confirmed') c on true
        where p.temple_id = ${templeId}::uuid
          and s.status <> 'cancelled'
          and s.starts_at > ${ts(now)}`),
    );
    const x = rows[0] ?? {};
    return { slots: num(x['slots']), seatsBooked: num(x['seats_booked']) };
  }

  async timeseries(
    templeId: string,
    metric: SeriesMetric,
    bucket: Bucket,
    r: InstantRange,
  ): Promise<SeriesRow[]> {
    const chadawa = metric === 'chadawa_offering' || metric === 'chadawa_count';
    const value =
      metric === 'chadawa_offering'
        ? sql`coalesce(sum(offering_paise), 0)::bigint`
        : metric === 'puja_gross'
          ? sql`coalesce(sum(price_paise), 0)::bigint`
          : sql`count(*)::bigint`;
    const rows = asRows<{ bucket: string; value: unknown }>(
      await this.db.execute(
        chadawa
          ? sql`
        select date_trunc(${bucket}::text, captured_at at time zone 'Asia/Kolkata')::date::text as bucket, ${value} as value
        from chadawa_transactions
        where temple_id = ${templeId}::uuid and status = 'paid'
          and captured_at >= ${ts(r.start)} and captured_at < ${ts(r.end)}
        group by 1 order by 1`
          : sql`
        select date_trunc(${bucket}::text, captured_at at time zone 'Asia/Kolkata')::date::text as bucket, ${value} as value
        from temple_puja_bookings
        where temple_id = ${templeId}::uuid and status = 'confirmed'
          and captured_at >= ${ts(r.start)} and captured_at < ${ts(r.end)}
        group by 1 order by 1`,
      ),
    );
    return rows.map((x) => ({ bucket: x.bucket, value: num(x.value) }));
  }

  async offeringBreakdown(templeId: string, r: InstantRange): Promise<OfferingBreakdownRow[]> {
    const rows = asRows<Record<string, unknown>>(
      await this.db.execute(sql`
        select o.id, o.name, o.name_hi, o.is_active,
               coalesce(t.cnt, 0)::int as cnt, coalesce(t.paise, 0)::bigint as paise
        from chadawa_offerings o
        left join (
          select offering_id, count(*)::int as cnt, sum(offering_paise)::bigint as paise
            from chadawa_transactions
           where temple_id = ${templeId}::uuid and status = 'paid'
             and captured_at >= ${ts(r.start)} and captured_at < ${ts(r.end)}
           group by offering_id) t on t.offering_id = o.id
        where o.temple_id = ${templeId}::uuid
        order by o.sort, o.name, o.id`),
    );
    return rows.map((x) => ({
      offeringId: String(x['id']),
      name: String(x['name']),
      nameHi: (x['name_hi'] as string | null) ?? null,
      isActive: Boolean(x['is_active']),
      count: num(x['cnt']),
      offeringPaise: num(x['paise']),
    }));
  }

  async pujaBreakdown(templeId: string, r: InstantRange): Promise<PujaBreakdownRow[]> {
    const rows = asRows<Record<string, unknown>>(
      await this.db.execute(sql`
        select p.id, p.name, p.name_hi, p.is_active,
               coalesce(b.bookings, 0)::int as bookings, coalesce(b.gross, 0)::bigint as gross,
               coalesce(sl.sold, 0)::bigint as sold, coalesce(sl.offered, 0)::bigint as offered
        from temple_pujas p
        left join (
          select temple_puja_id, count(*)::int as bookings, sum(price_paise)::bigint as gross
            from temple_puja_bookings
           where temple_id = ${templeId}::uuid and status = 'confirmed'
             and captured_at >= ${ts(r.start)} and captured_at < ${ts(r.end)}
           group by temple_puja_id) b on b.temple_puja_id = p.id
        left join (
          select s.temple_puja_id, sum(s.capacity)::bigint as offered, sum(c.n)::bigint as sold
            from temple_puja_slots s
            join temple_pujas pp on pp.id = s.temple_puja_id
            left join lateral (
              select count(*)::int as n from temple_puja_bookings bb
               where bb.slot_id = s.id and bb.status = 'confirmed') c on true
           where pp.temple_id = ${templeId}::uuid and s.status <> 'cancelled'
             and s.starts_at >= ${ts(r.start)} and s.starts_at < ${ts(r.end)}
           group by s.temple_puja_id) sl on sl.temple_puja_id = p.id
        where p.temple_id = ${templeId}::uuid
        order by p.name, p.id`),
    );
    return rows.map((x) => ({
      templePujaId: String(x['id']),
      name: String(x['name']),
      nameHi: (x['name_hi'] as string | null) ?? null,
      isActive: Boolean(x['is_active']),
      bookings: num(x['bookings']),
      grossPaise: num(x['gross']),
      seatsSold: num(x['sold']),
      seatsOffered: num(x['offered']),
    }));
  }

  // ===================================================================== lists
  private chadawaWhere(templeId: string, f: ChadawaFilter): SQL[] {
    const t = chadawaTransactions;
    const conds: (SQL | undefined)[] = [
      eq(t.templeId, templeId),
      f.status ? eq(t.status, f.status) : inArray(t.status, ['paid', 'refunded']),
      f.transferStatus ? eq(t.transferStatus, f.transferStatus) : undefined,
      f.offeringId ? eq(t.offeringId, f.offeringId) : undefined,
      f.range ? gte(t.capturedAt, f.range.start) : undefined,
      f.range ? lt(t.capturedAt, f.range.end) : undefined,
      f.q
        ? or(
            sql`${t.reference} ilike ${`${escapeLike(f.q)}%`}`,
            sql`${t.devoteeName} ilike ${`%${escapeLike(f.q)}%`}`,
          )
        : undefined,
    ];
    return conds.filter((c): c is SQL => c !== undefined);
  }

  private chadawaSelect() {
    const t = chadawaTransactions;
    return this.db
      .select({
        id: t.id,
        reference: t.reference,
        createdAt: t.createdAt,
        capturedAt: t.capturedAt,
        offeringName: t.offeringName,
        offeringNameHi: t.offeringNameHi,
        offeringPaise: t.offeringPaise,
        devoteeName: t.devoteeName,
        sankalpNames: t.sankalpNames,
        status: t.status,
        transferStatus: t.transferStatus,
        transferReversedPaise: t.transferReversedPaise,
        receiptNumber: chadawaReceipts.number,
      })
      .from(t)
      .leftJoin(chadawaReceipts, eq(chadawaReceipts.transactionId, t.id));
  }

  private toChadawa(
    r: Awaited<ReturnType<DrizzleTemplePortalRepository['chadawaSelect']>>[number],
  ): PortalChadawaRecord {
    return { ...r, capturedAt: r.capturedAt! };
  }

  async listChadawa(
    templeId: string,
    filter: ChadawaFilter,
    after: Keyset | undefined,
    limit: number,
  ) {
    const t = chadawaTransactions;
    const rows = await this.chadawaSelect()
      .where(and(...this.chadawaWhere(templeId, filter), beforeKeyset(t.capturedAt, t.id, after)))
      .orderBy(desc(t.capturedAt), desc(t.id))
      .limit(limit);
    return rows.map((r) => this.toChadawa(r));
  }

  async countChadawa(templeId: string, filter: ChadawaFilter): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(chadawaTransactions)
      .where(and(...this.chadawaWhere(templeId, filter)));
    return row?.n ?? 0;
  }

  async findChadawa(templeId: string, id: string): Promise<PortalChadawaRecord | null> {
    const t = chadawaTransactions;
    const [row] = await this.chadawaSelect()
      .where(and(eq(t.id, id), ...this.chadawaWhere(templeId, {})))
      .limit(1);
    return row ? this.toChadawa(row) : null;
  }

  async findChadawaReceiptKey(templeId: string, id: string) {
    const [row] = await this.db
      .select({ storageKey: chadawaReceipts.storageKey, number: chadawaReceipts.number })
      .from(chadawaReceipts)
      .innerJoin(chadawaTransactions, eq(chadawaTransactions.id, chadawaReceipts.transactionId))
      .where(
        and(
          eq(chadawaTransactions.id, id),
          eq(chadawaTransactions.templeId, templeId),
          inArray(chadawaTransactions.status, ['paid', 'refunded']),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  private bookingWhere(templeId: string, f: BookingFilter): SQL[] {
    const b = templePujaBookings;
    const conds: (SQL | undefined)[] = [
      eq(b.templeId, templeId),
      // Only bookings whose payment was captured: an unpaid hold is nobody's business but the devotee's.
      isNotNull(b.capturedAt),
      f.status ? eq(b.status, f.status) : undefined,
      f.pujaId ? eq(b.templePujaId, f.pujaId) : undefined,
      f.slotId ? eq(b.slotId, f.slotId) : undefined,
      f.range ? gte(b.capturedAt, f.range.start) : undefined,
      f.range ? lt(b.capturedAt, f.range.end) : undefined,
      f.q
        ? or(
            sql`${b.reference} ilike ${`${escapeLike(f.q)}%`}`,
            sql`${b.devoteeName} ilike ${`%${escapeLike(f.q)}%`}`,
          )
        : undefined,
    ];
    return conds.filter((c): c is SQL => c !== undefined);
  }

  async listBookings(
    templeId: string,
    filter: BookingFilter,
    after: Keyset | undefined,
    limit: number,
  ) {
    const b = templePujaBookings;
    const rows = await this.db
      .select({
        id: b.id,
        reference: b.reference,
        createdAt: b.createdAt,
        capturedAt: b.capturedAt,
        templePujaId: b.templePujaId,
        pujaName: b.pujaName,
        pujaNameHi: b.pujaNameHi,
        slotId: b.slotId,
        slotStartsAt: templePujaSlots.startsAt,
        viewingMode: b.viewingMode,
        devoteeName: b.devoteeName,
        sankalpNames: b.sankalpNames,
        pricePaise: b.pricePaise,
        commissionPaise: b.commissionPaise,
        netPaise: b.transferPaise,
        status: b.status,
        transferStatus: b.transferStatus,
      })
      .from(b)
      .innerJoin(templePujaSlots, eq(templePujaSlots.id, b.slotId))
      .where(and(...this.bookingWhere(templeId, filter), beforeKeyset(b.capturedAt, b.id, after)))
      .orderBy(desc(b.capturedAt), desc(b.id))
      .limit(limit);
    return rows.map((r): PortalBookingRecord => ({ ...r, capturedAt: r.capturedAt! }));
  }

  async countBookings(templeId: string, filter: BookingFilter): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(templePujaBookings)
      .where(and(...this.bookingWhere(templeId, filter)));
    return row?.n ?? 0;
  }

  private slotSelect() {
    const s = templePujaSlots;
    return this.db
      .select({
        id: s.id,
        templePujaId: s.templePujaId,
        pujaName: templePujas.name,
        pujaNameHi: templePujas.nameHi,
        pujaCapacity: templePujas.capacity,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        capacity: s.capacity,
        booked: s.booked,
        status: s.status,
        streamUrl: s.streamUrl,
        recordingUrl: s.recordingUrl,
      })
      .from(s)
      .innerJoin(templePujas, eq(templePujas.id, s.templePujaId));
  }

  async listSlots(templeId: string, q: SlotQuery): Promise<PortalSlotRecord[]> {
    const s = templePujaSlots;
    return this.slotSelect()
      .where(
        and(
          eq(templePujas.templeId, templeId),
          gte(s.startsAt, q.range.start),
          lt(s.startsAt, q.range.end),
          q.pujaId ? eq(s.templePujaId, q.pujaId) : undefined,
          q.status ? eq(s.status, q.status) : undefined,
        ),
      )
      .orderBy(asc(s.startsAt), asc(s.id))
      .limit(q.limit);
  }

  async findSlot(templeId: string, slotId: string): Promise<PortalSlotRecord | null> {
    const [row] = await this.slotSelect()
      .where(and(eq(templePujaSlots.id, slotId), eq(templePujas.templeId, templeId)))
      .limit(1);
    return row ?? null;
  }

  async listRoster(templeId: string, slotId: string, limit: number): Promise<RosterRecord[]> {
    const b = templePujaBookings;
    const rows = await this.db
      .select({
        reference: b.reference,
        devoteeName: b.devoteeName,
        sankalpNames: b.sankalpNames,
        viewingMode: b.viewingMode,
        status: b.status,
      })
      .from(b)
      .where(and(eq(b.templeId, templeId), eq(b.slotId, slotId), eq(b.status, 'confirmed')))
      .orderBy(asc(b.capturedAt), asc(b.id))
      .limit(limit);
    return rows.map((r) => ({ ...r, viewingMode: r.viewingMode }));
  }

  async countRoster(templeId: string, slotId: string): Promise<number> {
    const b = templePujaBookings;
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(b)
      .where(and(eq(b.templeId, templeId), eq(b.slotId, slotId), eq(b.status, 'confirmed')));
    return row?.n ?? 0;
  }

  async listPujasWithCounts(templeId: string, now: Date): Promise<PujaWithCounts[]> {
    const pujas = await this.db
      .select()
      .from(templePujas)
      .where(eq(templePujas.templeId, templeId))
      .orderBy(asc(templePujas.name), asc(templePujas.id));
    if (pujas.length === 0) return [];
    const counts = await this.db
      .select({ pujaId: templePujaSlots.templePujaId, n: sql<number>`count(*)::int` })
      .from(templePujaSlots)
      .where(
        and(
          inArray(
            templePujaSlots.templePujaId,
            pujas.map((p) => p.id),
          ),
          gt(templePujaSlots.startsAt, now),
          sql`${templePujaSlots.status} <> 'cancelled'`,
        ),
      )
      .groupBy(templePujaSlots.templePujaId);
    const byPuja = new Map(counts.map((c) => [c.pujaId, c.n]));
    return pujas.map((p) => ({
      ...p,
      viewingModes: p.viewingModes as ViewingMode[],
      upcomingSlots: byPuja.get(p.id) ?? 0,
    }));
  }

  async listPendingRefs(templeId: string): Promise<PendingRef[]> {
    const r = templeChangeRequests;
    return this.db
      .select({ id: r.id, kind: r.kind, targetId: r.targetId })
      .from(r)
      .where(and(eq(r.templeId, templeId), eq(r.status, 'pending')))
      .limit(200);
  }

  // ===================================================================== requests
  private requestSelect(q: Q = this.db) {
    const r = templeChangeRequests;
    return q
      .select({
        r,
        templeName: temples.name,
        requestedByName: templeUsers.displayName,
        decidedByName: decider.displayName,
      })
      .from(r)
      .innerJoin(temples, eq(temples.id, r.templeId))
      .leftJoin(templeUsers, eq(templeUsers.userId, r.requestedBy))
      .leftJoin(decider, eq(decider.id, r.decidedBy));
  }

  private toRow(x: {
    r: TempleChangeRequestRow;
    templeName: string;
    requestedByName: string | null;
    decidedByName: string | null;
  }): RequestRow {
    return {
      ...toRequest(x.r),
      templeName: x.templeName,
      requestedByName: x.requestedByName,
      decidedByName: x.decidedByName,
    };
  }

  private async loadRow(q: Q, id: string): Promise<RequestRow | null> {
    const [row] = await this.requestSelect(q).where(eq(templeChangeRequests.id, id)).limit(1);
    return row ? this.toRow(row) : null;
  }

  async createRequest(
    input: NewRequest,
    maxPending: number,
    audit: AuditBuilder<RequestRecord>,
    outboxFor: (r: RequestRecord) => OutboxDraft[],
  ): Promise<CreateRequestResult> {
    const max = maxPending || MAX_PENDING_REQUESTS;
    try {
      return await this.db.transaction(async (tx): Promise<CreateRequestResult> => {
        // Serialises the count-then-insert of one temple, so the cap cannot be beaten by parallel requests.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`temple-requests:${input.templeId}`}))`,
        );
        const [c] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(templeChangeRequests)
          .where(
            and(
              eq(templeChangeRequests.templeId, input.templeId),
              eq(templeChangeRequests.status, 'pending'),
            ),
          );
        if ((c?.n ?? 0) >= max) return { ok: false, reason: 'limit' };
        const [row] = await tx.insert(templeChangeRequests).values(input).returning();
        const rec = toRequest(row!);
        await this.insertAudit(tx, input.requestedBy, audit(null, rec));
        await this.enqueueIn(tx, outboxFor(rec));
        return { ok: true, request: rec };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'temple_change_requests_one_pending_key') {
        return { ok: false, reason: 'duplicate' };
      }
      throw err;
    }
  }

  findRequest(templeId: string | null, id: string): Promise<RequestRow | null> {
    return this.requestSelect()
      .where(
        and(
          eq(templeChangeRequests.id, id),
          templeId ? eq(templeChangeRequests.templeId, templeId) : undefined,
        ),
      )
      .limit(1)
      .then((rows) => (rows[0] ? this.toRow(rows[0]) : null));
  }

  async listRequests(q: RequestListQuery): Promise<RequestRow[]> {
    const r = templeChangeRequests;
    const keyset = q.after
      ? q.oldestFirst
        ? or(
            gt(r.createdAt, new Date(q.after.at)),
            and(eq(r.createdAt, new Date(q.after.at)), gt(r.id, q.after.id)),
          )
        : or(
            lt(r.createdAt, new Date(q.after.at)),
            and(eq(r.createdAt, new Date(q.after.at)), lt(r.id, q.after.id)),
          )
      : undefined;
    const rows = await this.requestSelect()
      .where(
        and(
          q.templeId ? eq(r.templeId, q.templeId) : undefined,
          q.status ? eq(r.status, q.status) : undefined,
          keyset,
        ),
      )
      .orderBy(...(q.oldestFirst ? [asc(r.createdAt), asc(r.id)] : [desc(r.createdAt), desc(r.id)]))
      .limit(q.limit);
    return rows.map((x) => this.toRow(x));
  }

  async withdrawRequest(
    templeId: string,
    id: string,
    input: { byUserId: string; now: Date; audit: AuditBuilder<RequestRecord> },
  ): Promise<DecideResult> {
    return this.db.transaction(async (tx): Promise<DecideResult> => {
      const [before] = await tx
        .select()
        .from(templeChangeRequests)
        .where(and(eq(templeChangeRequests.id, id), eq(templeChangeRequests.templeId, templeId)))
        .for('update');
      if (!before) return { ok: false, reason: 'not_found' };
      if (before.status !== 'pending')
        return { ok: false, reason: 'not_pending', status: before.status };
      const [after] = await tx
        .update(templeChangeRequests)
        .set({ status: 'withdrawn', decidedBy: input.byUserId, decidedAt: input.now })
        .where(eq(templeChangeRequests.id, id))
        .returning();
      await this.insertAudit(tx, input.byUserId, input.audit(toRequest(before), toRequest(after!)));
      return { ok: true, request: (await this.loadRow(tx, id))! };
    });
  }

  async rejectRequest(id: string, input: DecideInput): Promise<DecideResult> {
    return this.db.transaction(async (tx): Promise<DecideResult> => {
      const [before] = await tx
        .select()
        .from(templeChangeRequests)
        .where(eq(templeChangeRequests.id, id))
        .for('update');
      if (!before) return { ok: false, reason: 'not_found' };
      if (before.status !== 'pending')
        return { ok: false, reason: 'not_pending', status: before.status };
      const [after] = await tx
        .update(templeChangeRequests)
        .set({
          status: 'rejected',
          decidedBy: input.decidedBy,
          decidedAt: input.now,
          decisionNote: input.note,
        })
        .where(eq(templeChangeRequests.id, id))
        .returning();
      const rec = toRequest(after!);
      await this.insertAudit(tx, input.decidedBy, input.audit(toRequest(before), rec));
      await this.enqueueIn(tx, input.outbox(rec));
      return { ok: true, request: (await this.loadRow(tx, id))! };
    });
  }

  async approveRequest(id: string, input: ApproveInput): Promise<DecideResult> {
    return this.db.transaction(async (tx): Promise<DecideResult> => {
      // The row lock serialises two admins approving at once: the second waits, then finds it decided.
      const [before] = await tx
        .select()
        .from(templeChangeRequests)
        .where(eq(templeChangeRequests.id, id))
        .for('update');
      if (!before) return { ok: false, reason: 'not_found' };
      if (before.status !== 'pending')
        return { ok: false, reason: 'not_pending', status: before.status };
      // Apply through the existing admin services (their own transactions). A throw here rolls this transaction back:
      // the request is untouched and stays pending.
      await input.apply(toRequest(before));
      const [after] = await tx
        .update(templeChangeRequests)
        .set({
          status: 'approved',
          decidedBy: input.decidedBy,
          decidedAt: input.now,
          decisionNote: input.note,
          appliedAt: input.now,
        })
        .where(eq(templeChangeRequests.id, id))
        .returning();
      const rec = toRequest(after!);
      await this.insertAudit(tx, input.decidedBy, input.audit(toRequest(before), rec));
      await this.enqueueIn(tx, input.outbox(rec));
      return { ok: true, request: (await this.loadRow(tx, id))! };
    });
  }

  async cancelSlot(slotId: string, input: CancelSlotInput): Promise<CancelSlotResult> {
    return this.db.transaction(async (tx): Promise<CancelSlotResult> => {
      const [row] = await tx
        .select({ s: templePujaSlots })
        .from(templePujaSlots)
        .innerJoin(templePujas, eq(templePujas.id, templePujaSlots.templePujaId))
        .where(and(eq(templePujaSlots.id, slotId), eq(templePujas.templeId, input.templeId)))
        .for('update', { of: templePujaSlots });
      if (!row) return { ok: false, reason: 'not_found' };
      if (row.s.status === 'cancelled') return { ok: false, reason: 'already_cancelled' };
      if (row.s.startsAt <= input.now) return { ok: false, reason: 'past' };
      const [after] = await tx
        .update(templePujaSlots)
        .set({ status: 'cancelled', updatedAt: sql`now()` })
        .where(eq(templePujaSlots.id, slotId))
        .returning();
      const [c] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(templePujaBookings)
        .where(
          and(eq(templePujaBookings.slotId, slotId), eq(templePujaBookings.status, 'confirmed')),
        );
      const slot: SlotRecord = { ...after! };
      await this.insertAudit(tx, input.actorId, input.audit({ ...row.s }, slot));
      await this.enqueueIn(tx, input.outbox);
      return { ok: true, slot, confirmedBookings: c?.n ?? 0 };
    });
  }

  async listConfirmedBookingIds(slotId: string, limit: number): Promise<string[]> {
    const rows = await this.db
      .select({ id: templePujaBookings.id })
      .from(templePujaBookings)
      .where(and(eq(templePujaBookings.slotId, slotId), eq(templePujaBookings.status, 'confirmed')))
      .orderBy(asc(templePujaBookings.capturedAt), asc(templePujaBookings.id))
      .limit(limit);
    return rows.map((r) => r.id);
  }
}
