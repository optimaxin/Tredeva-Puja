import type { z } from 'zod';
import { STREAM_CLOSES_AFTER_MS, STREAM_OPENS_BEFORE_MS } from './constants.js';
import type { bookingViewSchema } from './dto/schemas.js';
import type {
  BookingRecord,
  SlotRecord,
  TemplePujaRecord,
} from './repositories/temple-pujas.repository.js';

export type BookingView = z.infer<typeof bookingViewSchema>;

export type PublicSlotStatus = 'open' | 'full' | 'closed';

/** What a visitor sees of a puja. */
export const toPublicPuja = (p: TemplePujaRecord) => ({
  id: p.id,
  name: p.name,
  nameHi: p.nameHi,
  description: p.description,
  descriptionHi: p.descriptionHi,
  pricePaise: p.pricePaise,
  viewingModes: p.viewingModes,
  capacity: p.capacity,
});

export const toAdminPuja = (p: TemplePujaRecord) => ({
  id: p.id,
  pujaTypeId: p.pujaTypeId,
  name: p.name,
  nameHi: p.nameHi,
  description: p.description,
  descriptionHi: p.descriptionHi,
  pricePaise: p.pricePaise,
  viewingModes: p.viewingModes,
  capacity: p.capacity,
  isActive: p.isActive,
});

/**
 * A public slot: NO stream or recording link, ever (decision 10). `closed` = not open for booking (closed by the temple, or
 * it already started); `full` = open but no seat is left (held seats count as taken).
 */
export function toPublicSlot(s: SlotRecord, now: Date) {
  const closed = s.status !== 'open' || s.startsAt <= now;
  const status: PublicSlotStatus = closed ? 'closed' : s.booked >= s.capacity ? 'full' : 'open';
  return {
    id: s.id,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    capacity: s.capacity,
    seatsLeft: Math.max(0, s.capacity - s.booked),
    status,
  };
}

/** Admin slot: the normalised links, so the admin sees what customers will get. */
export const toAdminSlot = (s: SlotRecord) => ({
  id: s.id,
  startsAt: s.startsAt.toISOString(),
  endsAt: s.endsAt.toISOString(),
  capacity: s.capacity,
  booked: s.booked,
  streamUrl: s.streamUrl,
  recordingUrl: s.recordingUrl,
  status: s.status,
});

/**
 * The stream window (decision 10): a CONFIRMED, `live`-mode booking sees the stream from 30 min before the slot starts until
 * 3 h after it ends; recording-mode sees the recording link after the slot has ended. Everything else gets null. Pure.
 */
export function visibleLinks(
  b: Pick<
    BookingRecord,
    'status' | 'viewingMode' | 'slotStartsAt' | 'slotEndsAt' | 'slotStreamUrl' | 'slotRecordingUrl'
  >,
  now: Date,
): { streamUrl: string | null; recordingUrl: string | null } {
  if (b.status !== 'confirmed') return { streamUrl: null, recordingUrl: null };
  const t = now.getTime();
  const streamUrl =
    b.viewingMode === 'live' &&
    b.slotStreamUrl !== null &&
    t >= b.slotStartsAt.getTime() - STREAM_OPENS_BEFORE_MS &&
    t <= b.slotEndsAt.getTime() + STREAM_CLOSES_AFTER_MS
      ? b.slotStreamUrl
      : null;
  const recordingUrl =
    b.viewingMode === 'recording' && b.slotRecordingUrl !== null && t >= b.slotEndsAt.getTime()
      ? b.slotRecordingUrl
      : null;
  return { streamUrl, recordingUrl };
}

/** A hold that ran out but whose release job has not run yet already reads as `expired`. */
const effectiveStatus = (b: BookingRecord, now: Date): BookingView['status'] =>
  b.status === 'held' && b.holdExpiresAt !== null && b.holdExpiresAt <= now ? 'expired' : b.status;

/** What the booker sees: no transfer, no provider ids, no commission, no refund internals. */
const toBookingBase = (
  b: BookingRecord,
  now: Date,
): Omit<BookingView, 'streamUrl' | 'recordingUrl'> => ({
  id: b.id,
  reference: b.reference,
  status: effectiveStatus(b, now),
  viewingMode: b.viewingMode,
  temple: {
    id: b.templeId,
    slug: b.templeSlug,
    name: b.templeName,
    nameHi: b.templeNameHi,
    city: b.templeCity,
  },
  puja: { id: b.templePujaId, name: b.pujaName, nameHi: b.pujaNameHi },
  slot: {
    id: b.slotId,
    startsAt: b.slotStartsAt.toISOString(),
    endsAt: b.slotEndsAt.toISOString(),
  },
  pricePaise: b.pricePaise,
  sankalpNames: b.sankalpNames,
  holdExpiresAt: b.status === 'held' && b.holdExpiresAt ? b.holdExpiresAt.toISOString() : null,
  createdAt: b.createdAt.toISOString(),
});

export const toBookingView = (b: BookingRecord, now: Date): BookingView => ({
  ...toBookingBase(b, now),
  ...visibleLinks(b, now),
});

/** Admin row: the money trail, none of the devotee's contact details, and never the stream link. */
export function toAdminBooking(b: BookingRecord, now: Date) {
  return {
    ...toBookingBase(b, now),
    userId: b.userId,
    templeId: b.templeId,
    commissionBps: b.commissionBps,
    commissionPaise: b.commissionPaise,
    provider: b.provider,
    providerOrderId: b.providerOrderId,
    providerPaymentId: b.providerPaymentId,
    method: b.method,
    failureCode: b.failureCode,
    capturedAt: b.capturedAt ? b.capturedAt.toISOString() : null,
    cancelReason: b.cancelReason,
    transfer: {
      accountId: b.transferAccountId,
      transferId: b.transferId,
      amountPaise: b.transferPaise,
      status: b.transferStatus,
      error: b.transferError,
      reversedPaise: b.transferReversedPaise,
    },
    refund: {
      refundedPaise: b.refundedPaise,
      reason: b.refundReason,
      providerRefundId: b.refundProviderId,
      error: b.refundError,
      refundedAt: b.refundedAt ? b.refundedAt.toISOString() : null,
      refundedBy: b.refundedBy,
    },
  };
}
export type AdminBookingView = ReturnType<typeof toAdminBooking>;
