/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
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
import type { TempleBookingStatus } from '../../../db/schema/temple-pujas.js';

/** Where outbox rows go: the bookings in-memory repository in the kit (one shared `outbox`, like production). */
export interface OutboxSink {
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

/** A booking row without the slot facts every read joins in. */
type StoredBooking = Omit<
  BookingRecord,
  'slotStartsAt' | 'slotEndsAt' | 'slotStreamUrl' | 'slotRecordingUrl'
>;

const newestFirst = (a: StoredBooking, b: StoredBooking) =>
  b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id);
const beforeCursor = (t: StoredBooking, after?: { at: string; id: string }) =>
  !after ||
  t.createdAt.toISOString() < after.at ||
  (t.createdAt.toISOString() === after.at && t.id < after.id);

/** In-memory temple pujas for unit and e2e tests (the Drizzle repository mirrors it). */
export class InMemoryTemplePujasRepository implements TemplePujasRepository {
  readonly pujas = new Map<string, TemplePujaRecord>();
  readonly slots = new Map<string, SlotRecord>();
  readonly bookings = new Map<string, StoredBooking>();
  readonly audits: ({ actorId: string | null } & TxAudit)[] = [];
  now: () => Date = () => new Date();

  constructor(private readonly outbox: OutboxSink) {}

  private audit(actorId: string | null, a: TxAudit) {
    this.audits.push({ actorId, ...structuredClone(a) });
  }

  private join(b: StoredBooking): BookingRecord {
    const s = this.slots.get(b.slotId)!;
    return structuredClone({
      ...b,
      slotStartsAt: s.startsAt,
      slotEndsAt: s.endsAt,
      slotStreamUrl: s.streamUrl,
      slotRecordingUrl: s.recordingUrl,
    });
  }

  // ------------------------------------------------------------------ pujas
  async listPujas(templeId: string, opts: { activeOnly?: boolean } = {}) {
    return [...this.pujas.values()]
      .filter((p) => p.templeId === templeId && (!opts.activeOnly || p.isActive))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((p) => structuredClone(p));
  }

  async findPuja(id: string) {
    const p = this.pujas.get(id);
    return p ? structuredClone(p) : null;
  }

  async createPuja(input: NewTemplePuja, actorId: string, audit: AuditBuilder<TemplePujaRecord>) {
    if (
      [...this.pujas.values()].some(
        (p) => p.templeId === input.templeId && p.pujaTypeId === input.pujaTypeId,
      )
    ) {
      return 'exists' as const;
    }
    const now = this.now();
    const row: TemplePujaRecord = {
      id: randomUUID(),
      ...structuredClone(input),
      createdAt: now,
      updatedAt: now,
    };
    this.pujas.set(row.id, row);
    this.audit(actorId, audit(null, structuredClone(row)));
    return structuredClone(row);
  }

  async updatePuja(
    id: string,
    patch: TemplePujaPatch,
    actorId: string,
    audit: AuditBuilder<TemplePujaRecord>,
  ) {
    const cur = this.pujas.get(id);
    if (!cur) return null;
    if (
      patch.pujaTypeId &&
      [...this.pujas.values()].some(
        (p) => p.id !== id && p.templeId === cur.templeId && p.pujaTypeId === patch.pujaTypeId,
      )
    ) {
      return 'exists' as const;
    }
    const before = structuredClone(cur);
    Object.assign(cur, structuredClone(patch), { updatedAt: this.now() });
    this.audit(actorId, audit(before, structuredClone(cur)));
    return structuredClone(cur);
  }

  async deletePuja(id: string, actorId: string, audit: AuditBuilder<TemplePujaRecord>) {
    const cur = this.pujas.get(id);
    if (!cur) return 'not_found' as const;
    if ([...this.slots.values()].some((s) => s.templePujaId === id)) return 'in_use' as const;
    this.pujas.delete(id);
    this.audit(actorId, audit(structuredClone(cur), null));
    return 'deleted' as const;
  }

  // ------------------------------------------------------------------ slots
  async listSlots(q: SlotListQuery) {
    return [...this.slots.values()]
      .filter(
        (s) =>
          s.templePujaId === q.templePujaId &&
          (!q.hideCancelled || s.status !== 'cancelled') &&
          (!q.from || s.endsAt > q.from) &&
          (!q.to || s.startsAt < q.to),
      )
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, q.limit)
      .map((s) => structuredClone(s));
  }

  async findSlot(id: string) {
    const s = this.slots.get(id);
    return s ? structuredClone(s) : null;
  }

  async findSlotContext(id: string): Promise<SlotContext | null> {
    const slot = this.slots.get(id);
    const puja = slot ? this.pujas.get(slot.templePujaId) : undefined;
    return slot && puja ? { slot: structuredClone(slot), puja: structuredClone(puja) } : null;
  }

  async createSlot(input: NewSlot, actorId: string, audit: AuditBuilder<SlotRecord>) {
    const now = this.now();
    const row: SlotRecord = {
      id: randomUUID(),
      ...structuredClone(input),
      booked: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.slots.set(row.id, row);
    this.audit(actorId, audit(null, structuredClone(row)));
    return structuredClone(row);
  }

  async updateSlot(id: string, patch: SlotPatch, actorId: string, audit: AuditBuilder<SlotRecord>) {
    const cur = this.slots.get(id);
    if (!cur) return null;
    // The SQL guard: capacity can never go below the seats taken.
    if (patch.capacity !== undefined && patch.capacity < cur.booked) {
      return 'capacity_below_booked' as const;
    }
    const before = structuredClone(cur);
    Object.assign(cur, structuredClone(patch), { updatedAt: this.now() });
    if (cur.endsAt <= cur.startsAt) throw new Error('temple_puja_slots_window_check');
    this.audit(actorId, audit(before, structuredClone(cur)));
    return structuredClone(cur);
  }

  async deleteSlot(id: string, actorId: string, audit: AuditBuilder<SlotRecord>) {
    const cur = this.slots.get(id);
    if (!cur) return 'not_found' as const;
    const rows = [...this.bookings.values()].filter((b) => b.slotId === id);
    const live = rows.some(
      (b) =>
        b.status === 'held' ||
        b.status === 'confirmed' ||
        (b.capturedAt !== null && b.status !== 'refunded'),
    );
    if (live) return 'has_bookings' as const;
    const before = structuredClone(cur);
    if (rows.length === 0) {
      this.slots.delete(id);
      this.audit(actorId, audit(before, null));
      return 'deleted' as const;
    }
    cur.status = 'cancelled';
    cur.updatedAt = this.now();
    this.audit(actorId, audit(before, structuredClone(cur)));
    return 'cancelled' as const;
  }

  // ------------------------------------------------------------------ seats
  async createHeldBooking(
    input: NewBooking,
    hold: { now: Date; expiresAt: Date },
    outbox: OutboxDraft[],
  ): Promise<CreateHeldResult> {
    const all = [...this.bookings.values()];
    if (all.some((b) => b.reference === input.reference)) {
      return { ok: false, reason: 'reference_taken' };
    }
    if (
      all.some((b) => b.userId === input.userId && b.slotId === input.slotId && b.status === 'held')
    ) {
      return { ok: false, reason: 'already_held' };
    }
    const slot = this.slots.get(input.slotId);
    if (!slot) return { ok: false, reason: 'slot_not_found' };
    // The guarded UPDATE, synchronous like one SQL statement: `where status = 'open' and starts_at > now and booked < capacity`.
    if (slot.status !== 'open' || slot.startsAt <= hold.now)
      return { ok: false, reason: 'slot_closed' };
    if (slot.booked >= slot.capacity) return { ok: false, reason: 'slot_full' };
    slot.booked += 1;
    slot.updatedAt = this.now();
    if (input.transferPaise + input.commissionPaise !== input.pricePaise) {
      slot.booked -= 1;
      throw new Error('temple_puja_bookings_transfer_check');
    }
    const now = this.now();
    const row: StoredBooking = {
      ...structuredClone(input),
      status: 'held',
      holdExpiresAt: hold.expiresAt,
      provider: null,
      providerOrderId: null,
      providerPaymentId: null,
      method: null,
      failureCode: null,
      failureReason: null,
      transferAccountId: null,
      transferId: null,
      transferStatus: 'pending',
      transferError: null,
      transferReversedPaise: 0,
      capturedAt: null,
      cancelReason: null,
      refundedPaise: 0,
      refundReason: null,
      refundProviderId: null,
      refundError: null,
      refundedAt: null,
      refundedBy: null,
      createdAt: now,
      updatedAt: now,
    };
    this.bookings.set(row.id, row);
    await this.outbox.enqueueOutbox(outbox);
    return { ok: true, booking: this.join(row) };
  }

  async countActiveHolds(userId: string, now: Date) {
    return [...this.bookings.values()].filter(
      (b) =>
        b.userId === userId &&
        b.status === 'held' &&
        b.holdExpiresAt !== null &&
        b.holdExpiresAt > now,
    ).length;
  }

  async findHeldByUserSlot(userId: string, slotId: string) {
    const b = [...this.bookings.values()].find(
      (x) => x.userId === userId && x.slotId === slotId && x.status === 'held',
    );
    return b ? this.join(b) : null;
  }

  private release(b: StoredBooking) {
    const slot = this.slots.get(b.slotId);
    if (slot && slot.booked > 0) slot.booked -= 1;
  }

  async expireHold(id: string, now: Date) {
    const b = this.bookings.get(id);
    if (!b || b.status !== 'held' || !b.holdExpiresAt || b.holdExpiresAt > now) return null;
    b.status = 'expired';
    b.updatedAt = this.now();
    this.release(b);
    return this.join(b);
  }

  async listExpiredHolds(before: Date, limit: number) {
    return [...this.bookings.values()]
      .filter((b) => b.status === 'held' && b.holdExpiresAt !== null && b.holdExpiresAt <= before)
      .sort((a, b) => a.holdExpiresAt!.getTime() - b.holdExpiresAt!.getTime())
      .slice(0, limit)
      .map((b) => this.join(b));
  }

  async cancelHeld(
    id: string,
    reason: string,
    actorId: string,
    audit: AuditBuilder<BookingRecord>,
  ) {
    const b = this.bookings.get(id);
    if (!b || b.status !== 'held') return null;
    const before = this.join(b);
    b.status = 'cancelled';
    b.cancelReason = reason;
    b.updatedAt = this.now();
    this.release(b);
    this.audit(actorId, audit(before, this.join(b)));
    return this.join(b);
  }

  // ------------------------------------------------------------------ reads
  private find(pred: (b: StoredBooking) => boolean) {
    const b = [...this.bookings.values()].find(pred);
    return b ? this.join(b) : null;
  }
  async findBooking(id: string) {
    return this.find((b) => b.id === id);
  }
  async findOwnedBooking(userId: string, id: string) {
    return this.find((b) => b.id === id && b.userId === userId);
  }
  async findBookingByOrderId(orderId: string) {
    return this.find((b) => b.providerOrderId === orderId);
  }
  async findBookingByPaymentId(paymentId: string) {
    return this.find((b) => b.providerPaymentId === paymentId);
  }
  async findBookingByTransferId(transferId: string) {
    return this.find((b) => b.transferId === transferId);
  }
  async findBookingByReference(reference: string) {
    return this.find((b) => b.reference === reference);
  }

  async listOwned(q: OwnedListQuery) {
    return [...this.bookings.values()]
      .filter((b) => b.userId === q.userId)
      .sort(newestFirst)
      .filter((b) => beforeCursor(b, q.after))
      .slice(0, q.limit)
      .map((b) => this.join(b));
  }

  async listForAdmin(q: AdminListQuery) {
    return [...this.bookings.values()]
      .filter(
        (b) => (!q.templeId || b.templeId === q.templeId) && (!q.status || b.status === q.status),
      )
      .sort(newestFirst)
      .filter((b) => beforeCursor(b, q.after))
      .slice(0, q.limit)
      .map((b) => this.join(b));
  }

  // ------------------------------------------------------------------ payment
  async attachOrder(
    id: string,
    order: {
      provider: 'razorpay' | 'fake';
      providerOrderId: string;
      transferAccountId: string;
      transferId: string | null;
    },
  ) {
    const b = this.bookings.get(id);
    if (!b) return null;
    if (b.providerOrderId !== null) return { booking: this.join(b), changed: false };
    if (b.status !== 'held') return null;
    b.provider = order.provider;
    b.providerOrderId = order.providerOrderId;
    b.transferAccountId = order.transferAccountId;
    b.transferId = order.transferId;
    b.updatedAt = this.now();
    return { booking: this.join(b), changed: true };
  }

  async markCaptured(
    id: string,
    capture: CaptureInput,
    outbox: { onConfirmed: OutboxDraft[]; onOrphan: OutboxDraft[] },
  ) {
    const b = this.bookings.get(id);
    if (!b) return null;
    if (b.providerPaymentId === capture.providerPaymentId && b.capturedAt !== null) {
      return { booking: this.join(b), changed: false };
    }
    if (b.providerPaymentId !== null) return null; // paid by ANOTHER payment
    const record = () => {
      b.providerPaymentId = capture.providerPaymentId;
      b.method = capture.method;
      b.capturedAt = capture.capturedAt;
      b.failureCode = null;
      b.failureReason = null;
      b.updatedAt = this.now();
    };
    if (b.status === 'held') {
      b.status = 'confirmed';
      record();
      await this.outbox.enqueueOutbox(outbox.onConfirmed);
      return { booking: this.join(b), changed: true };
    }
    if (b.status === 'expired') {
      const slot = this.slots.get(b.slotId)!;
      if (slot.status === 'open' && slot.booked < slot.capacity) {
        slot.booked += 1;
        b.status = 'confirmed';
        record();
        await this.outbox.enqueueOutbox(outbox.onConfirmed);
      } else {
        record();
        await this.outbox.enqueueOutbox(outbox.onOrphan);
      }
      return { booking: this.join(b), changed: true };
    }
    if (b.status === 'cancelled') {
      record();
      await this.outbox.enqueueOutbox(outbox.onOrphan);
      return { booking: this.join(b), changed: true };
    }
    return null;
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
    const b = this.bookings.get(id);
    if (!b || b.capturedAt !== null) return null;
    b.method = f.method ?? b.method;
    b.failureCode = f.code;
    b.failureReason = f.reason;
    b.updatedAt = this.now();
    return this.join(b);
  }

  async applyTransfer(id: string, u: TransferUpdate) {
    const b = this.bookings.get(id);
    if (!b) return null;
    const before = JSON.stringify([b.transferId, b.transferStatus, b.transferError]);
    if (b.transferStatus !== 'reversed' || u.status === 'reversed') b.transferStatus = u.status;
    if (u.transferId && !b.transferId) b.transferId = u.transferId;
    if (u.error !== undefined) b.transferError = u.error;
    if (u.status === 'processed') b.transferError = null;
    b.updatedAt = this.now();
    const changed = before !== JSON.stringify([b.transferId, b.transferStatus, b.transferError]);
    return { booking: this.join(b), changed };
  }

  // ------------------------------------------------------------------ refund
  async recordTransferReversed(
    id: string,
    reversedPaise: number,
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ) {
    const b = this.bookings.get(id);
    if (!b) return null;
    if (reversedPaise < 0 || reversedPaise > b.transferPaise) {
      throw new Error('temple_puja_bookings_reversed_check');
    }
    const before = this.join(b);
    b.transferStatus = 'reversed';
    b.transferReversedPaise = reversedPaise;
    b.refundError = null;
    b.updatedAt = this.now();
    this.audit(actorId, audit(before, this.join(b)));
    return this.join(b);
  }

  async recordRefundFailure(
    id: string,
    error: string,
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ) {
    const b = this.bookings.get(id);
    if (!b) return null;
    const before = this.join(b);
    b.refundError = error.slice(0, 500);
    b.updatedAt = this.now();
    this.audit(actorId, audit(before, this.join(b)));
    return this.join(b);
  }

  async completeRefund(
    id: string,
    refund: { providerRefundId: string; refundedPaise: number; reason: string; at: Date },
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ) {
    const b = this.bookings.get(id);
    if (!b) return null;
    const refundable =
      b.status === 'confirmed' ||
      ((b.status === 'expired' || b.status === 'cancelled') && b.capturedAt !== null);
    if (!refundable) return null;
    if (b.transferStatus !== 'reversed' && b.transferStatus !== 'failed') return null;
    if (refund.refundedPaise <= 0 || refund.refundedPaise > b.pricePaise) {
      throw new Error('temple_puja_bookings_refunded_check');
    }
    const before = this.join(b);
    const wasConfirmed = b.status === 'confirmed';
    b.status = 'refunded';
    b.refundedPaise = refund.refundedPaise;
    b.refundProviderId = refund.providerRefundId;
    b.refundReason = refund.reason;
    b.refundedAt = refund.at;
    b.refundedBy = actorId;
    b.refundError = null;
    b.updatedAt = this.now();
    if (wasConfirmed) this.release(b);
    this.audit(actorId, audit(before, this.join(b)));
    return this.join(b);
  }

  // ------------------------------------------------------------------ ops
  async listOpenTransfers(capturedBefore: Date, limit: number) {
    return [...this.bookings.values()]
      .filter(
        (b) =>
          b.status === 'confirmed' &&
          b.transferStatus !== 'processed' &&
          b.transferStatus !== 'reversed' &&
          b.capturedAt !== null &&
          b.capturedAt < capturedBefore,
      )
      .sort((a, b) => a.capturedAt!.getTime() - b.capturedAt!.getTime())
      .slice(0, limit)
      .map((b) => this.join(b));
  }

  async listOrphanCaptures(limit: number) {
    return [...this.bookings.values()]
      .filter((b) => (b.status === 'expired' || b.status === 'cancelled') && b.capturedAt !== null)
      .sort((a, b) => a.capturedAt!.getTime() - b.capturedAt!.getTime())
      .slice(0, limit)
      .map((b) => this.join(b));
  }

  async enqueueOutbox(drafts: OutboxDraft[]) {
    await this.outbox.enqueueOutbox(drafts);
  }

  async writeAudit(actorId: string | null, audit: TxAudit) {
    this.audit(actorId, audit);
  }

  /** Test helpers. */
  statusCounts(slotId: string): Record<TempleBookingStatus, number> {
    const out = { held: 0, confirmed: 0, cancelled: 0, refunded: 0, expired: 0 };
    for (const b of this.bookings.values()) if (b.slotId === slotId) out[b.status]++;
    return out;
  }
}
