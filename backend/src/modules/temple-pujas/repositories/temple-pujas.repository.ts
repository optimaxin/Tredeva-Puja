import type { TransferStatus } from '../../../db/schema/temples.js';
import type {
  SlotStatus,
  TempleBookingStatus,
  ViewingMode,
} from '../../../db/schema/temple-pujas.js';
import type { AuditBuilder } from '../../bookings/repositories/bookings.repository.js';
import type { OutboxDraft, TxAudit } from '../../bookings/repositories/records.js';

export const TEMPLE_PUJAS_REPOSITORY = Symbol('TEMPLE_PUJAS_REPOSITORY');
export type { AuditBuilder, OutboxDraft, TxAudit };

export interface TemplePujaRecord {
  id: string;
  templeId: string;
  pujaTypeId: string;
  name: string;
  nameHi: string | null;
  description: string | null;
  descriptionHi: string | null;
  pricePaise: number;
  viewingModes: ViewingMode[];
  capacity: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export type NewTemplePuja = Omit<TemplePujaRecord, 'id' | 'createdAt' | 'updatedAt'>;
export type TemplePujaPatch = Partial<Omit<NewTemplePuja, 'templeId'>>;

export interface SlotRecord {
  id: string;
  templePujaId: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  booked: number;
  /** Normalised. Never in a public response. */
  streamUrl: string | null;
  recordingUrl: string | null;
  status: SlotStatus;
  createdAt: Date;
  updatedAt: Date;
}
export type NewSlot = Pick<
  SlotRecord,
  'templePujaId' | 'startsAt' | 'endsAt' | 'capacity' | 'streamUrl' | 'recordingUrl' | 'status'
>;
export type SlotPatch = Partial<Omit<NewSlot, 'templePujaId'>>;

/** A slot with the puja and temple it belongs to (what booking needs). */
export interface SlotContext {
  slot: SlotRecord;
  puja: TemplePujaRecord;
}

/**
 * A booking as stored, plus the slot facts every read joins in (`slot*`): the times and links are always the CURRENT ones, not
 * snapshots. Order fields are null until `pay` creates the order.
 */
export interface BookingRecord {
  id: string;
  reference: string;
  userId: string;
  templeId: string;
  templePujaId: string;
  slotId: string;
  viewingMode: ViewingMode;
  templeSlug: string;
  templeName: string;
  templeNameHi: string | null;
  templeCity: string;
  templeLegalName: string;
  pujaName: string;
  pujaNameHi: string | null;
  devoteeName: string | null;
  sankalpNames: string | null;
  pricePaise: number;
  commissionBps: number;
  commissionPaise: number;
  status: TempleBookingStatus;
  holdExpiresAt: Date | null;
  provider: 'razorpay' | 'fake' | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  method: string | null;
  failureCode: string | null;
  failureReason: string | null;
  transferAccountId: string | null;
  transferId: string | null;
  transferPaise: number;
  transferStatus: TransferStatus;
  transferError: string | null;
  transferReversedPaise: number;
  capturedAt: Date | null;
  cancelReason: string | null;
  refundedPaise: number;
  refundReason: string | null;
  refundProviderId: string | null;
  refundError: string | null;
  refundedAt: Date | null;
  refundedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  // joined from the slot
  slotStartsAt: Date;
  slotEndsAt: Date;
  slotStreamUrl: string | null;
  slotRecordingUrl: string | null;
}

export type NewBooking = Pick<
  BookingRecord,
  | 'id'
  | 'reference'
  | 'userId'
  | 'templeId'
  | 'templePujaId'
  | 'slotId'
  | 'viewingMode'
  | 'templeSlug'
  | 'templeName'
  | 'templeNameHi'
  | 'templeCity'
  | 'templeLegalName'
  | 'pujaName'
  | 'pujaNameHi'
  | 'devoteeName'
  | 'sankalpNames'
  | 'pricePaise'
  | 'commissionBps'
  | 'commissionPaise'
  | 'transferPaise'
>;

export type CreateHeldResult =
  | { ok: true; booking: BookingRecord }
  | {
      ok: false;
      reason: 'slot_not_found' | 'slot_full' | 'slot_closed' | 'reference_taken' | 'already_held';
    };

export interface CaptureInput {
  providerPaymentId: string;
  method: string | null;
  capturedAt: Date;
}

export interface TransferUpdate {
  transferId?: string | null;
  status: TransferStatus;
  error?: string | null;
}

export interface OwnedListQuery {
  userId: string;
  after?: { at: string; id: string };
  limit: number;
}

export interface AdminListQuery {
  templeId?: string;
  status?: TempleBookingStatus;
  after?: { at: string; id: string };
  limit: number;
}

export interface SlotListQuery {
  templePujaId: string;
  from?: Date;
  to?: Date;
  /** Public: no cancelled slots. */
  hideCancelled?: boolean;
  limit: number;
}

/**
 * Persistence for temple pujas, slots and bookings. Everything that changes seats or money is ONE guarded statement (two
 * racing callers produce one winner), and writes its outbox rows in the SAME transaction. Tests use
 * `InMemoryTemplePujasRepository`.
 */
export interface TemplePujasRepository {
  // ----------------------------------------------------------- pujas
  listPujas(templeId: string, opts?: { activeOnly?: boolean }): Promise<TemplePujaRecord[]>;
  findPuja(id: string): Promise<TemplePujaRecord | null>;
  /** `'exists'` when the temple already offers that puja type. */
  createPuja(
    input: NewTemplePuja,
    actorId: string,
    audit: AuditBuilder<TemplePujaRecord>,
  ): Promise<TemplePujaRecord | 'exists'>;
  updatePuja(
    id: string,
    patch: TemplePujaPatch,
    actorId: string,
    audit: AuditBuilder<TemplePujaRecord>,
  ): Promise<TemplePujaRecord | 'exists' | null>;
  /** `in_use` once it has slots (deactivate instead). */
  deletePuja(
    id: string,
    actorId: string,
    audit: AuditBuilder<TemplePujaRecord>,
  ): Promise<'deleted' | 'in_use' | 'not_found'>;

  // ----------------------------------------------------------- slots
  listSlots(query: SlotListQuery): Promise<SlotRecord[]>;
  findSlot(id: string): Promise<SlotRecord | null>;
  findSlotContext(id: string): Promise<SlotContext | null>;
  createSlot(input: NewSlot, actorId: string, audit: AuditBuilder<SlotRecord>): Promise<SlotRecord>;
  /** `capacity_below_booked` when the new capacity is under the seats taken (guarded in SQL). */
  updateSlot(
    id: string,
    patch: SlotPatch,
    actorId: string,
    audit: AuditBuilder<SlotRecord>,
  ): Promise<SlotRecord | 'capacity_below_booked' | null>;
  /** No booking ever: deleted. Only closed ones: `cancelled`. Held / confirmed seats: `has_bookings`. */
  deleteSlot(
    id: string,
    actorId: string,
    audit: AuditBuilder<SlotRecord>,
  ): Promise<'deleted' | 'cancelled' | 'has_bookings' | 'not_found'>;

  // ----------------------------------------------------------- bookings: seats
  /**
   * ONE transaction: the guarded seat UPDATE (`booked = booked + 1 ... where status = 'open' and starts_at > now and
   * booked < capacity`), the held booking and its outbox rows. A failed seat update rolls everything back.
   */
  createHeldBooking(
    input: NewBooking,
    hold: { now: Date; expiresAt: Date },
    outbox: OutboxDraft[],
  ): Promise<CreateHeldResult>;
  countActiveHolds(userId: string, now: Date): Promise<number>;
  findHeldByUserSlot(userId: string, slotId: string): Promise<BookingRecord | null>;
  /**
   * `held -> expired` as one guarded update (only when the hold has run out) and the seat released in the same transaction.
   * Null when it is not an expired hold (paid meanwhile, already released).
   */
  expireHold(id: string, now: Date): Promise<BookingRecord | null>;
  listExpiredHolds(before: Date, limit: number): Promise<BookingRecord[]>;
  /** Admin: `held -> cancelled`, seat released, audited. Null when it is not `held`. */
  cancelHeld(
    id: string,
    reason: string,
    actorId: string,
    audit: AuditBuilder<BookingRecord>,
  ): Promise<BookingRecord | null>;

  // ----------------------------------------------------------- bookings: reads
  findBooking(id: string): Promise<BookingRecord | null>;
  findOwnedBooking(userId: string, id: string): Promise<BookingRecord | null>;
  findBookingByOrderId(orderId: string): Promise<BookingRecord | null>;
  findBookingByPaymentId(paymentId: string): Promise<BookingRecord | null>;
  findBookingByTransferId(transferId: string): Promise<BookingRecord | null>;
  findBookingByReference(reference: string): Promise<BookingRecord | null>;
  listOwned(query: OwnedListQuery): Promise<BookingRecord[]>;
  listForAdmin(query: AdminListQuery): Promise<BookingRecord[]>;

  // ----------------------------------------------------------- bookings: payment
  /**
   * Stores the order on a `held` booking that has none. `changed` false = it already had one (a concurrent `pay` won): the
   * returned record is that winner's. Null when the booking is not `held`.
   */
  attachOrder(
    id: string,
    order: {
      provider: 'razorpay' | 'fake';
      providerOrderId: string;
      transferAccountId: string;
      transferId: string | null;
    },
  ): Promise<{ booking: BookingRecord; changed: boolean } | null>;
  /**
   * The capture, ONE guarded update with `outbox` written in the same transaction:
   * - `held -> confirmed` (the seat is already counted);
   * - `expired` -> try to take a seat again (guarded): `confirmed`, else only the payment is recorded and `onOrphan` is queued
   *   (the money must go back: late refund);
   * - `cancelled` -> the payment is recorded and `onOrphan` is queued.
   * `changed` is false for a replay of the same payment. Null when it cannot be captured (refunded, or paid by ANOTHER payment).
   */
  markCaptured(
    id: string,
    capture: CaptureInput,
    outbox: { onConfirmed: OutboxDraft[]; onOrphan: OutboxDraft[] },
  ): Promise<{ booking: BookingRecord; changed: boolean } | null>;
  /** Records a failed payment attempt for ops. The booking stays `held` (the same order can be retried). */
  markPaymentFailed(
    id: string,
    failure: {
      providerPaymentId: string | null;
      method: string | null;
      code: string | null;
      reason: string | null;
    },
  ): Promise<BookingRecord | null>;
  /** Mirrors the provider's transfer. Never moves a `reversed` transfer back. `changed` false for a replay. */
  applyTransfer(
    id: string,
    update: TransferUpdate,
  ): Promise<{ booking: BookingRecord; changed: boolean } | null>;

  // ----------------------------------------------------------- refund (decision 9 + 8)
  recordTransferReversed(
    id: string,
    reversedPaise: number,
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ): Promise<BookingRecord | null>;
  recordRefundFailure(
    id: string,
    error: string,
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ): Promise<BookingRecord | null>;
  /**
   * `confirmed -> refunded` (or a captured `expired | cancelled` orphan -> `refunded`), guarded: only with a fully reversed or
   * failed transfer. A confirmed seat is released in the same transaction.
   */
  completeRefund(
    id: string,
    refund: { providerRefundId: string; refundedPaise: number; reason: string; at: Date },
    actorId: string | null,
    audit: AuditBuilder<BookingRecord>,
  ): Promise<BookingRecord | null>;

  // ----------------------------------------------------------- ops
  /** Captured bookings whose transfer is not settled and was captured before `capturedBefore` (oldest first). */
  listOpenTransfers(capturedBefore: Date, limit: number): Promise<BookingRecord[]>;
  /** Captured but not confirmed or refunded (`expired | cancelled`): money to give back. */
  listOrphanCaptures(limit: number): Promise<BookingRecord[]>;
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
  writeAudit(actorId: string | null, audit: TxAudit): Promise<void>;
}
