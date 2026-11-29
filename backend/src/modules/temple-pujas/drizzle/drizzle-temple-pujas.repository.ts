import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { outbox } from '../../../db/schema/bookings.js';
import {
  templePujaBookings,
  templePujaSlots,
  templePujas,
  type TemplePujaBookingRow,
  type TemplePujaRow,
  type TemplePujaSlotRow,
  type ViewingMode,
} from '../../../db/schema/temple-pujas.js';
import { redactPii } from '../../admin/pii-mask.js';
import { pgErrorCode } from '../../catalog/drizzle/pg-errors.js';
import { uniqueViolationConstraint } from '../../pandits/drizzle/pg-errors.js';
import type {
  AdminListQuery,
  AuditBuilder,
  BookingRecord,
  CaptureInput,
  CreateHeldResult,
  NewBooking,
  NewSlot,
  NewTemplePuja,
  OutboxDraft,
  OwnedListQuery,
  SlotContext,
  SlotListQuery,
  SlotPatch,
  SlotRecord,
  TemplePujaPatch,
  TemplePujaRecord,
  TemplePujasRepository,
  TransferUpdate,
  TxAudit,
} from '../repositories/temple-pujas.repository.js';

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];
type Q = Pick<Tx, 'insert' | 'select' | 'update' | 'delete' | 'execute'>;

const toPuja = (r: TemplePujaRow): TemplePujaRecord => ({
  ...r,
  viewingModes: r.viewingModes as ViewingMode[],
});
const toSlot = (r: TemplePujaSlotRow): SlotRecord => ({ ...r });
const toBooking = (
  b: TemplePujaBookingRow,
  s: Pick<TemplePujaSlotRow, 'startsAt' | 'endsAt' | 'streamUrl' | 'recordingUrl'>,
): BookingRecord => ({
  ...b,
  slotStartsAt: s.startsAt,
  slotEndsAt: s.endsAt,
  slotStreamUrl: s.streamUrl,
  slotRecordingUrl: s.recordingUrl,
});

const slotCols = {
  startsAt: templePujaSlots.startsAt,
  endsAt: templePujaSlots.endsAt,
  streamUrl: templePujaSlots.streamUrl,
  recordingUrl: templePujaSlots.recordingUrl,
};

const newestFirstBefore = (after?: { at: string; id: string }): SQL | undefined =>
  after
    ? or(
        lt(templePujaBookings.createdAt, new Date(after.at)),
        and(
          eq(templePujaBookings.createdAt, new Date(after.at)),
          lt(templePujaBookings.id, after.id),
        ),
      )
    : undefined;

@Injectable()
export class DrizzleTemplePujasRepository implements TemplePujasRepository {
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
    await this.db.transaction((tx) => this.insertAudit(tx, actorId, audit));
  }

  /** The booking joined with its slot, read through `q` (so inside a transaction it sees the transaction's writes). */
  private async load(q: Q, where: SQL): Promise<BookingRecord | null> {
    const [row] = await q
      .select({ b: templePujaBookings, s: slotCols })
      .from(templePujaBookings)
      .innerJoin(templePujaSlots, eq(templePujaSlots.id, templePujaBookings.slotId))
      .where(where);
    return row ? toBooking(row.b, row.s) : null;
  }

  private async loadMany(
    where: SQL | undefined,
    order: SQL[],
    limit: number,
  ): Promise<BookingRecord[]> {
    const rows = await this.db
      .select({ b: templePujaBookings, s: slotCols })
      .from(templePujaBookings)
      .innerJoin(templePujaSlots, eq(templePujaSlots.id, templePujaBookings.slotId))
      .where(where)
      .orderBy(...order)
      .limit(limit);
    return rows.map((r) => toBooking(r.b, r.s));
  }

  private async releaseSeat(q: Q, slotId: string): Promise<void> {
    await q
      .update(templePujaSlots)
      .set({ booked: sql`${templePujaSlots.booked} - 1` })
      .where(and(eq(templePujaSlots.id, slotId), gt(templePujaSlots.booked, 0)));
  }

  // ===================================================================== pujas
  async listPujas(templeId: string, opts: { activeOnly?: boolean } = {}) {
    const rows = await this.db
      .select()
      .from(templePujas)
      .where(
        and(
          eq(templePujas.templeId, templeId),
          opts.activeOnly ? eq(templePujas.isActive, true) : undefined,
        ),
      )
      .orderBy(asc(templePujas.name), asc(templePujas.id));
    return rows.map(toPuja);
  }

  async findPuja(id: string) {
    const [row] = await this.db.select().from(templePujas).where(eq(templePujas.id, id));
    return row ? toPuja(row) : null;
  }

  async createPuja(input: NewTemplePuja, actorId: string, audit: AuditBuilder<TemplePujaRecord>) {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx.insert(templePujas).values(input).returning();
        const rec = toPuja(row!);
        await this.insertAudit(tx, actorId, audit(null, rec));
        return rec;
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'temple_pujas_temple_type_key')
        return 'exists' as const;
      throw err;
    }
  }

  async updatePuja(
    id: string,
    patch: TemplePujaPatch,
    actorId: string,
    audit: AuditBuilder<TemplePujaRecord>,
  ) {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(templePujas)
          .where(eq(templePujas.id, id))
          .for('update');
        if (!before) return null;
        const [after] = await tx
          .update(templePujas)
          .set({ ...patch, updatedAt: sql`now()` })
          .where(eq(templePujas.id, id))
          .returning();
        await this.insertAudit(tx, actorId, audit(toPuja(before), toPuja(after!)));
        return toPuja(after!);
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'temple_pujas_temple_type_key')
        return 'exists' as const;
      throw err;
    }
  }

  async deletePuja(id: string, actorId: string, audit: AuditBuilder<TemplePujaRecord>) {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx.delete(templePujas).where(eq(templePujas.id, id)).returning();
        if (!before) return 'not_found' as const;
        await this.insertAudit(tx, actorId, audit(toPuja(before), null));
        return 'deleted' as const;
      });
    } catch (err) {
      const code = pgErrorCode(err);
      if (code === '23001' || code === '23503') return 'in_use' as const;
      throw err;
    }
  }

  // ===================================================================== slots
  async listSlots(q: SlotListQuery) {
    const rows = await this.db
      .select()
      .from(templePujaSlots)
      .where(
        and(
          eq(templePujaSlots.templePujaId, q.templePujaId),
          q.hideCancelled ? ne(templePujaSlots.status, 'cancelled') : undefined,
          q.from ? gt(templePujaSlots.endsAt, q.from) : undefined,
          q.to ? lt(templePujaSlots.startsAt, q.to) : undefined,
        ),
      )
      .orderBy(asc(templePujaSlots.startsAt), asc(templePujaSlots.id))
      .limit(q.limit);
    return rows.map(toSlot);
  }

  async findSlot(id: string) {
    const [row] = await this.db.select().from(templePujaSlots).where(eq(templePujaSlots.id, id));
    return row ? toSlot(row) : null;
  }

  async findSlotContext(id: string): Promise<SlotContext | null> {
    const [row] = await this.db
      .select({ s: templePujaSlots, p: templePujas })
      .from(templePujaSlots)
      .innerJoin(templePujas, eq(templePujas.id, templePujaSlots.templePujaId))
      .where(eq(templePujaSlots.id, id));
    return row ? { slot: toSlot(row.s), puja: toPuja(row.p) } : null;
  }

  async createSlot(input: NewSlot, actorId: string, audit: AuditBuilder<SlotRecord>) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(templePujaSlots).values(input).returning();
      const rec = toSlot(row!);
      await this.insertAudit(tx, actorId, audit(null, rec));
      return rec;
    });
  }

  async updateSlot(id: string, patch: SlotPatch, actorId: string, audit: AuditBuilder<SlotRecord>) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(templePujaSlots)
        .where(eq(templePujaSlots.id, id))
        .for('update');
      if (!before) return null;
      // Guarded: the capacity can never drop below the seats already taken (the CHECK is the second line of defence).
      const [after] = await tx
        .update(templePujaSlots)
        .set({ ...patch, updatedAt: sql`now()` })
        .where(
          and(
            eq(templePujaSlots.id, id),
            patch.capacity !== undefined ? lte(templePujaSlots.booked, patch.capacity) : undefined,
          ),
        )
        .returning();
      if (!after) return 'capacity_below_booked' as const;
      await this.insertAudit(tx, actorId, audit(toSlot(before), toSlot(after)));
      return toSlot(after);
    });
  }

  async deleteSlot(id: string, actorId: string, audit: AuditBuilder<SlotRecord>) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(templePujaSlots)
        .where(eq(templePujaSlots.id, id))
        .for('update');
      if (!before) return 'not_found' as const;
      const rows = await tx
        .select({
          status: templePujaBookings.status,
          capturedAt: templePujaBookings.capturedAt,
        })
        .from(templePujaBookings)
        .where(eq(templePujaBookings.slotId, id));
      const live = rows.some(
        (b) =>
          b.status === 'held' ||
          b.status === 'confirmed' ||
          (b.capturedAt !== null && b.status !== 'refunded'),
      );
      if (live) return 'has_bookings' as const;
      if (rows.length === 0) {
        await tx.delete(templePujaSlots).where(eq(templePujaSlots.id, id));
        await this.insertAudit(tx, actorId, audit(toSlot(before), null));
        return 'deleted' as const;
      }
      const [after] = await tx
        .update(templePujaSlots)
        .set({ status: 'cancelled', updatedAt: sql`now()` })
        .where(eq(templePujaSlots.id, id))
        .returning();
      await this.insertAudit(tx, actorId, audit(toSlot(before), toSlot(after!)));
      return 'cancelled' as const;
    });
  }

  // ===================================================================== seats
  async createHeldBooking(
    input: NewBooking,
    hold: { now: Date; expiresAt: Date },
    drafts: OutboxDraft[],
  ): Promise<CreateHeldResult> {
    try {
      return await this.db.transaction(async (tx): Promise<CreateHeldResult> => {
        // THE guard: one statement, so two racing bookings can never both take the last seat.
        const [seat] = await tx
          .update(templePujaSlots)
          .set({ booked: sql`${templePujaSlots.booked} + 1`, updatedAt: sql`now()` })
          .where(
            and(
              eq(templePujaSlots.id, input.slotId),
              eq(templePujaSlots.status, 'open'),
              gt(templePujaSlots.startsAt, hold.now),
              sql`${templePujaSlots.booked} < ${templePujaSlots.capacity}`,
            ),
          )
          .returning({ id: templePujaSlots.id });
        if (!seat) {
          const [cur] = await tx
            .select()
            .from(templePujaSlots)
            .where(eq(templePujaSlots.id, input.slotId));
          if (!cur) return { ok: false, reason: 'slot_not_found' };
          if (cur.status !== 'open' || cur.startsAt <= hold.now) {
            return { ok: false, reason: 'slot_closed' };
          }
          return { ok: false, reason: 'slot_full' };
        }
        await tx
          .insert(templePujaBookings)
          .values({ ...input, status: 'held', holdExpiresAt: hold.expiresAt });
        await this.enqueueIn(tx, drafts);
        const booking = await this.load(tx, eq(templePujaBookings.id, input.id));
        return { ok: true, booking: booking! };
      });
    } catch (err) {
      // The whole transaction (seat included) rolled back.
      const c = uniqueViolationConstraint(err);
      if (c === 'temple_puja_bookings_reference_key')
        return { ok: false, reason: 'reference_taken' };
      if (c === 'temple_puja_bookings_user_slot_held_key') {
        return { ok: false, reason: 'already_held' };
      }
      throw err;
    }
  }

  async countActiveHolds(userId: string, now: Date) {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(templePujaBookings)
      .where(
        and(
          eq(templePujaBookings.userId, userId),
          eq(templePujaBookings.status, 'held'),
          gt(templePujaBookings.holdExpiresAt, now),
        ),
      );
    return row?.n ?? 0;
  }

  findHeldByUserSlot(userId: string, slotId: string) {
    return this.load(
      this.db,
      and(
        eq(templePujaBookings.userId, userId),
        eq(templePujaBookings.slotId, slotId),
        eq(templePujaBookings.status, 'held'),
      )!,
    );
  }

  async expireHold(id: string, now: Date) {
    return this.db.transaction(async (tx) => {
      const [won] = await tx
        .update(templePujaBookings)
        .set({ status: 'expired' })
        .where(
          and(
            eq(templePujaBookings.id, id),
            eq(templePujaBookings.status, 'held'),
            lte(templePujaBookings.holdExpiresAt, now),
          ),
        )
        .returning();
      if (!won) return null;
      await this.releaseSeat(tx, won.slotId);
      return this.load(tx, eq(templePujaBookings.id, id));
    });
  }

  listExpiredHolds(before: Date, limit: number) {
    return this.loadMany(
      and(eq(templePujaBookings.status, 'held'), lte(templePujaBookings.holdExpiresAt, before)),
      [asc(templePujaBookings.holdExpiresAt)],
      limit,
    );
  }

  async cancelHeld(
    id: string,
    reason: string,
    actorId: string,
    audit: AuditBuilder<BookingRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      const before = await this.load(tx, eq(templePujaBookings.id, id));
      const [won] = await tx
        .update(templePujaBookings)
        .set({ status: 'cancelled', cancelReason: reason })
        .where(and(eq(templePujaBookings.id, id), eq(templePujaBookings.status, 'held')))
        .returning();
      if (!won || !before) return null;
      await this.releaseSeat(tx, won.slotId);
      const after = await this.load(tx, eq(templePujaBookings.id, id));
      await this.insertAudit(tx, actorId, audit(before, after));
      return after;
    });
  }

  // ===================================================================== reads
  findBooking(id: string) {
    return this.load(this.db, eq(templePujaBookings.id, id));
  }
  findOwnedBooking(userId: string, id: string) {
    return this.load(
      this.db,
      and(eq(templePujaBookings.id, id), eq(templePujaBookings.userId, userId))!,
    );
  }
  findBookingByOrderId(orderId: string) {
    return this.load(this.db, eq(templePujaBookings.providerOrderId, orderId));
  }
  findBookingByPaymentId(paymentId: string) {
    return this.load(this.db, eq(templePujaBookings.providerPaymentId, paymentId));
  }
  findBookingByTransferId(transferId: string) {
    return this.load(this.db, eq(templePujaBookings.transferId, transferId));
  }
  findBookingByReference(reference: string) {
    return this.load(this.db, eq(templePujaBookings.reference, reference));
  }

  listOwned(q: OwnedListQuery) {
    return this.loadMany(
      and(eq(templePujaBookings.userId, q.userId), newestFirstBefore(q.after)),
      [desc(templePujaBookings.createdAt), desc(templePujaBookings.id)],
      q.limit,
    );
  }

  listForAdmin(q: AdminListQuery) {
    return this.loadMany(
      and(
        q.templeId ? eq(templePujaBookings.templeId, q.templeId) : undefined,
        q.status ? eq(templePujaBookings.status, q.status) : undefined,
        newestFirstBefore(q.after),
      ),
      [desc(templePujaBookings.createdAt), desc(templePujaBookings.id)],
      q.limit,
    );
  }

  // ===================================================================== payment
  async attachOrder(
    id: string,
    order: {
      provider: 'razorpay' | 'fake';
      providerOrderId: string;
      transferAccountId: string;
      transferId: string | null;
    },
  ) {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx
        .select()
        .from(templePujaBookings)
        .where(eq(templePujaBookings.id, id))
        .for('update');
      if (!cur) return null;
      if (cur.providerOrderId !== null) {
        return { booking: (await this.load(tx, eq(templePujaBookings.id, id)))!, changed: false };
      }
      if (cur.status !== 'held') return null;
      await tx
        .update(templePujaBookings)
        .set({
          provider: order.provider,
          providerOrderId: order.providerOrderId,
          transferAccountId: order.transferAccountId,
          transferId: order.transferId,
        })
        .where(eq(templePujaBookings.id, id));
      return { booking: (await this.load(tx, eq(templePujaBookings.id, id)))!, changed: true };
    });
  }

  async markCaptured(
    id: string,
    capture: CaptureInput,
    drafts: { onConfirmed: OutboxDraft[]; onOrphan: OutboxDraft[] },
  ) {
    try {
      return await this.db.transaction(async (tx) => {
        const [cur] = await tx
          .select()
          .from(templePujaBookings)
          .where(eq(templePujaBookings.id, id))
          .for('update');
        if (!cur) return null;
        const same = () => this.load(tx, eq(templePujaBookings.id, id));
        if (cur.providerPaymentId === capture.providerPaymentId && cur.capturedAt !== null) {
          return { booking: (await same())!, changed: false };
        }
        if (cur.providerPaymentId !== null) return null; // paid by ANOTHER payment
        const paid = {
          providerPaymentId: capture.providerPaymentId,
          method: capture.method,
          capturedAt: capture.capturedAt,
          failureCode: null,
          failureReason: null,
        };
        // A held seat was counted when it was held; an expired one took its seat back just above.
        const confirm = async () => {
          await tx
            .update(templePujaBookings)
            .set({ ...paid, status: 'confirmed' })
            .where(eq(templePujaBookings.id, id));
          await this.enqueueIn(tx, drafts.onConfirmed);
        };
        const orphan = async () => {
          await tx.update(templePujaBookings).set(paid).where(eq(templePujaBookings.id, id));
          await this.enqueueIn(tx, drafts.onOrphan);
        };
        if (cur.status === 'held') {
          await confirm();
        } else if (cur.status === 'expired') {
          const [seat] = await tx
            .update(templePujaSlots)
            .set({ booked: sql`${templePujaSlots.booked} + 1` })
            .where(
              and(
                eq(templePujaSlots.id, cur.slotId),
                eq(templePujaSlots.status, 'open'),
                sql`${templePujaSlots.booked} < ${templePujaSlots.capacity}`,
              ),
            )
            .returning({ id: templePujaSlots.id });
          if (seat) await confirm();
          else await orphan();
        } else if (cur.status === 'cancelled') {
          await orphan();
        } else {
          return null;
        }
        return { booking: (await same())!, changed: true };
      });
    } catch (err) {
      // The payment id already belongs to another row: never applied twice.
      if (uniqueViolationConstraint(err) === 'temple_puja_bookings_payment_key') return null;
      throw err;
    }
  }

  async markPaymentFailed(
    id: string,
    f: {
      providerPaymentId: string | null;
      method: string | null;
      code: string | null;
      reason: string | null;
    },
  ) {
    const [row] = await this.db
      .update(templePujaBookings)
      .set({
        method: f.method ?? sql`${templePujaBookings.method}`,
        failureCode: f.code,
        failureReason: f.reason,
      })
      .where(and(eq(templePujaBookings.id, id), sql`${templePujaBookings.capturedAt} is null`))
      .returning({ id: templePujaBookings.id });
    return row ? this.findBooking(id) : null;
  }

  async applyTransfer(id: string, u: TransferUpdate) {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx
        .select()
        .from(templePujaBookings)
        .where(eq(templePujaBookings.id, id))
        .for('update');
      if (!cur) return null;
      const status =
        cur.transferStatus !== 'reversed' || u.status === 'reversed'
          ? u.status
          : cur.transferStatus;
      const transferId = u.transferId && !cur.transferId ? u.transferId : cur.transferId;
      const error =
        u.status === 'processed' ? null : u.error !== undefined ? u.error : cur.transferError;
      if (
        status === cur.transferStatus &&
        transferId === cur.transferId &&
        error === cur.transferError
      ) {
        return { booking: (await this.load(tx, eq(templePujaBookings.id, id)))!, changed: false };
      }
      await tx
        .update(templePujaBookings)
        .set({ transferStatus: status, transferId, transferError: error })
        .where(eq(templePujaBookings.id, id));
      return { booking: (await this.load(tx, eq(templePujaBookings.id, id)))!, changed: true };
    });
  }

  // ===================================================================== refund
  private async mutateWithAudit(
    id: string,
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
    apply: (tx: Q, before: BookingRecord) => Promise<boolean>,
  ): Promise<BookingRecord | null> {
    return this.db.transaction(async (tx) => {
      await tx
        .select({ id: templePujaBookings.id })
        .from(templePujaBookings)
        .where(eq(templePujaBookings.id, id))
        .for('update');
      const before = await this.load(tx, eq(templePujaBookings.id, id));
      if (!before) return null;
      if (!(await apply(tx, before))) return null;
      const after = await this.load(tx, eq(templePujaBookings.id, id));
      await this.insertAudit(tx, actorId, audit(before, after));
      return after;
    });
  }

  recordTransferReversed(
    id: string,
    reversedPaise: number,
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ) {
    return this.mutateWithAudit(id, actorId, audit, async (tx) => {
      await tx
        .update(templePujaBookings)
        .set({
          transferStatus: 'reversed',
          transferReversedPaise: reversedPaise,
          refundError: null,
        })
        .where(eq(templePujaBookings.id, id));
      return true;
    });
  }

  recordRefundFailure(
    id: string,
    error: string,
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ) {
    return this.mutateWithAudit(id, actorId, audit, async (tx) => {
      await tx
        .update(templePujaBookings)
        .set({ refundError: error.slice(0, 500) })
        .where(eq(templePujaBookings.id, id));
      return true;
    });
  }

  completeRefund(
    id: string,
    refund: { providerRefundId: string; refundedPaise: number; reason: string; at: Date },
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ) {
    return this.mutateWithAudit(id, actorId, audit, async (tx, before) => {
      // Guarded like the SQL checks: a confirmed booking (or a captured orphan) whose transfer is back (reversed) or never left.
      const [after] = await tx
        .update(templePujaBookings)
        .set({
          status: 'refunded',
          refundedPaise: refund.refundedPaise,
          refundProviderId: refund.providerRefundId,
          refundReason: refund.reason,
          refundedAt: refund.at,
          refundedBy: actorId,
          refundError: null,
        })
        .where(
          and(
            eq(templePujaBookings.id, id),
            or(
              eq(templePujaBookings.status, 'confirmed'),
              and(
                inArray(templePujaBookings.status, ['expired', 'cancelled']),
                isNotNull(templePujaBookings.capturedAt),
              ),
            ),
            inArray(templePujaBookings.transferStatus, ['reversed', 'failed']),
          ),
        )
        .returning();
      if (!after) return false;
      if (before.status === 'confirmed') await this.releaseSeat(tx, after.slotId);
      return true;
    });
  }

  // ===================================================================== ops
  listOpenTransfers(capturedBefore: Date, limit: number) {
    return this.loadMany(
      and(
        eq(templePujaBookings.status, 'confirmed'),
        ne(templePujaBookings.transferStatus, 'processed'),
        ne(templePujaBookings.transferStatus, 'reversed'),
        lt(templePujaBookings.capturedAt, capturedBefore),
      ),
      [asc(templePujaBookings.capturedAt)],
      limit,
    );
  }

  listOrphanCaptures(limit: number) {
    return this.loadMany(
      and(
        inArray(templePujaBookings.status, ['expired', 'cancelled']),
        isNotNull(templePujaBookings.capturedAt),
      ),
      [asc(templePujaBookings.capturedAt)],
      limit,
    );
  }
}
