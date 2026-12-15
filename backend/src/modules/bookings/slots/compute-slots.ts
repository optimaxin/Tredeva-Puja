import type { BookingMode } from '../../../db/schema/bookings.js';
import { addMinutes, hhmmToMinutes, istInstant, istParts, minutesBetween } from '../ist.js';
import type { PricingConfigData } from '../pricing/config.js';
import type { HoldingBooking, SlotCandidate } from '../repositories/records.js';

/**
 * Slot availability, pure (docs/PHASE5_CONTRACT.md, "Slot availability"). A slot [start, start + duration] is
 * available when there is at least one free pandit AND free pandits outnumber the bookings that are already
 * competing for the same pool without a pandit yet.
 *
 * Free pandit: approved, lists the puja, serves the address (all decided by the candidate query), not blocked on
 * that IST date, a weekly window covers [start - travelBuffer, end], and no pandit-assigned booking overlaps the
 * same busy range the DB exclusion constraint uses: [start, end + buffer) against [scheduled, scheduled + duration + buffer).
 *
 * Competing demand (tightening of the contract, see Implementation notes 5a): bookings with NO pandit yet that hold
 * capacity (`confirmed`, plus unexpired `payment_pending` when `holds = 'all'`), for the same puja and, offline,
 * the same city (online: other online bookings), overlapping the same range. Without this, two customers could
 * both buy the last pandit's slot. The count of pandits itself is never exposed.
 */
export type SlotConfig = Pick<
  PricingConfigData,
  'slotStepMinutes' | 'dayStart' | 'dayEnd' | 'travelBufferMinutes' | 'minLeadMinutes'
>;

export interface SlotInput {
  /** IST calendar day, YYYY-MM-DD. */
  date: string;
  durationMinutes: number;
  mode: BookingMode;
  pujaTypeId: string;
  /** Normalised city of the address (offline); null for online. */
  poolCity: string | null;
  now: Date;
  config: SlotConfig;
  candidates: SlotCandidate[];
  holding: HoldingBooking[];
  /** `confirmed`: only confirmed bookings compete (used when payment is applied, see PaymentsService). */
  holds: 'all' | 'confirmed';
  /**
   * Re-verification of a slot that was already accepted (payment capture): the minimum lead time was checked when the
   * booking was made, so only "not in the past" applies now. Default false.
   */
  ignoreLeadTime?: boolean;
}

/** The Shubh Muhurat a slot starts inside (set by SlotAvailabilityService, not by the availability rules). */
export interface SlotMuhurat {
  id: string;
  nameEn: string;
  nameHi: string | null;
  premiumBps: number;
}

export interface Slot {
  startsAt: string;
  endsAt: string;
  available: boolean;
  /** Always null from computeSlots; the service fills it. */
  muhurat?: SlotMuhurat | null;
}

const busyEnd = (h: HoldingBooking) =>
  addMinutes(h.scheduledFor, h.durationMinutes + h.bufferMinutes);

export function covers(
  candidate: SlotCandidate,
  weekday: number,
  fromMin: number,
  toMin: number,
): boolean {
  return candidate.weekly.some(
    (w) =>
      w.weekday === weekday && hhmmToMinutes(w.start) <= fromMin && hhmmToMinutes(w.end) >= toMin,
  );
}

function competes(h: HoldingBooking, input: SlotInput): boolean {
  if (h.panditId !== null || h.pujaTypeId !== input.pujaTypeId) return false;
  const samePool =
    input.mode === 'online'
      ? h.mode === 'online'
      : h.mode === 'offline' && h.city === input.poolCity;
  if (!samePool) return false;
  if (h.status === 'confirmed') return true;
  if (h.status !== 'payment_pending' || input.holds !== 'all') return false;
  return h.quoteExpiresAt !== null && h.quoteExpiresAt > input.now;
}

export function slotAvailable(input: SlotInput, startMinute: number): Slot {
  const { config } = input;
  const startsAt = istInstant(input.date, startMinute);
  const endsAt = addMinutes(startsAt, input.durationMinutes);
  const rangeEnd = addMinutes(endsAt, config.travelBufferMinutes);
  const slot = (available: boolean): Slot => ({
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    available,
  });
  const minLead = input.ignoreLeadTime ? 0 : config.minLeadMinutes;
  if (minutesBetween(input.now, startsAt) < minLead) return slot(false);

  const { weekday } = istParts(startsAt);
  const endMinute = startMinute + input.durationMinutes;
  const eligible = input.candidates.filter(
    (c) =>
      !c.blockedDates.includes(input.date) &&
      covers(c, weekday, startMinute - config.travelBufferMinutes, endMinute),
  );
  const overlapping = input.holding.filter(
    (h) => h.scheduledFor < rangeEnd && busyEnd(h) > startsAt,
  );
  const busy = new Set(overlapping.filter((h) => h.panditId !== null).map((h) => h.panditId));
  const free = eligible.filter((c) => !busy.has(c.panditId)).length;
  const demand = overlapping.filter((h) => competes(h, input)).length;
  return slot(free > demand);
}

export function computeSlots(input: SlotInput): Slot[] {
  const { config } = input;
  const first = hhmmToMinutes(config.dayStart);
  const last = hhmmToMinutes(config.dayEnd);
  const slots: Slot[] = [];
  for (let m = first; m < last; m += config.slotStepMinutes) slots.push(slotAvailable(input, m));
  return slots;
}
