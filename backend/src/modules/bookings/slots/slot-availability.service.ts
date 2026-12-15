import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { BookingMode } from '../../../db/schema/bookings.js';
import { REDIS_CLIENT } from '../../../redis/redis.module.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../clock.js';
import {
  SLOT_CACHE_CELL_DEGREES,
  SLOT_CACHE_PREFIX,
  SLOT_CACHE_TTL_SECONDS,
} from '../constants.js';
import { addIstDays, istInstant, istParts } from '../ist.js';
import { normaliseCity } from '../pricing/config.js';
import { findMuhurat } from '../pricing/price-quote.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
  type SlotReads,
} from '../repositories/bookings.repository.js';
import { computeSlots, type Slot } from './compute-slots.js';

/** What the slot rules need to know about the puja being booked (resolved by the caller from the catalog). */
export interface SlotSubject {
  pujaTypeId: string;
  /** Pandit specializations are puja slugs (Phase 3 / 4 contract). */
  pujaSlug: string;
  mode: BookingMode;
  durationMinutes: number;
  /** Offline: the address point and city. Online: both null. */
  point: { latitude: number; longitude: number } | null;
  city: string | null;
}

export type SlotVerdict = 'available' | 'unavailable' | 'not_serviceable';

export interface VerdictOptions {
  /** The booking being confirmed, which must not compete with itself. */
  excludeBookingId?: string;
  holds?: 'all' | 'confirmed';
  /** Skip the minimum lead time (re-checking a slot that was accepted earlier, e.g. at payment capture). */
  ignoreLeadTime?: boolean;
  /**
   * Run the reads through this (e.g. the transaction that holds the slot-day lock) instead of the shared pool, so no pool
   * query is issued while a connection is parked on an advisory lock.
   */
  reads?: SlotReads;
}

@Injectable()
export class SlotAvailabilityService {
  private readonly logger = new Logger(SlotAvailabilityService.name);
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** The slots of one IST day. Cached 30 s per (puja, mode, date, ~2 km cell). */
  async listSlots(subject: SlotSubject, date: string): Promise<{ date: string; slots: Slot[] }> {
    const key = this.cacheKey(subject, date);
    const cached = await this.readCache(key);
    if (cached) return { date, slots: cached };
    const slots = (await this.compute(subject, date, { holds: 'all' })).slots;
    await this.writeCache(key, slots);
    return { date, slots };
  }

  /**
   * Is the slot starting at `scheduledFor` bookable right now (always fresh, never cached)? `not_serviceable`
   * means no approved pandit covers the address for this puja at any time.
   */
  async verdict(
    subject: SlotSubject,
    scheduledFor: Date,
    options: VerdictOptions = {},
  ): Promise<SlotVerdict> {
    const { slots, candidateCount } = await this.compute(
      subject,
      istParts(scheduledFor).date,
      options,
    );
    if (candidateCount === 0) return 'not_serviceable';
    const match = slots.find((s) => s.startsAt === scheduledFor.toISOString());
    return match?.available ? 'available' : 'unavailable';
  }

  private async compute(
    subject: SlotSubject,
    date: string,
    options: VerdictOptions,
  ): Promise<{ slots: Slot[]; candidateCount: number }> {
    const reads: SlotReads = options.reads ?? this.repo;
    const [pricing, candidates, holding] = await Promise.all([
      reads.getActivePricing(),
      reads.findSlotCandidates({
        specializationSlug: subject.pujaSlug,
        point: subject.mode === 'offline' ? subject.point : null,
        fromDate: date,
        toDate: date,
      }),
      // A booking starting the day before can still run into this day; durations are at most one day.
      reads.listHoldingBookings({
        from: istInstant(addIstDays(date, -1), 0),
        to: istInstant(addIstDays(date, 2), 0),
        excludeBookingId: options.excludeBookingId,
      }),
    ]);
    const slots = computeSlots({
      date,
      durationMinutes: subject.durationMinutes,
      mode: subject.mode,
      pujaTypeId: subject.pujaTypeId,
      poolCity: subject.mode === 'offline' && subject.city ? normaliseCity(subject.city) : null,
      now: this.clock(),
      config: pricing.data,
      candidates,
      holding,
      holds: options.holds ?? 'all',
      ignoreLeadTime: options.ignoreLeadTime,
    });
    // Highlight (and later price) the slots that start inside an admin-defined Shubh Muhurat of this puja.
    const marked = slots.map((slot) => {
      const m = findMuhurat(pricing.shubhMuhurats, subject.pujaTypeId, new Date(slot.startsAt));
      return {
        ...slot,
        muhurat: m
          ? { id: m.id, nameEn: m.nameEn, nameHi: m.nameHi, premiumBps: m.premiumBps }
          : null,
      };
    });
    return { slots: marked, candidateCount: candidates.length };
  }

  // ------------------------------------------------------------------ Redis cache (optional)
  private cacheKey(s: SlotSubject, date: string): string {
    const cell =
      s.mode === 'offline' && s.point
        ? [s.point.latitude, s.point.longitude]
            .map((v) =>
              (Math.round(v / SLOT_CACHE_CELL_DEGREES) * SLOT_CACHE_CELL_DEGREES).toFixed(2),
            )
            .join(',')
        : 'online';
    return `${SLOT_CACHE_PREFIX}:${s.pujaTypeId}:${s.mode}:${date}:${cell}`;
  }

  private async readCache(key: string): Promise<Slot[] | null> {
    if (!this.redis) return null;
    try {
      const raw = await this.redis.get(key);
      return raw ? (JSON.parse(raw) as Slot[]) : null;
    } catch (err) {
      this.logger.warn({ err }, 'slot cache read failed; computing');
      return null;
    }
  }

  private async writeCache(key: string, slots: Slot[]): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.set(key, JSON.stringify(slots), 'EX', SLOT_CACHE_TTL_SECONDS);
    } catch (err) {
      this.logger.warn({ err }, 'slot cache write failed');
    }
  }
}
