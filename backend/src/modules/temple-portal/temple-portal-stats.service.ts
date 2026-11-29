import { Inject, Injectable, Optional } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { MAX_RANGE_DAYS, STATS_CACHE_MAX_ENTRIES, STATS_CACHE_TTL_MS } from './constants.js';
import type { OverviewQuery, RangeQuery, TimeseriesQuery } from './dto/schemas.js';
import { bucketStarts, previousRange, resolveRange, type ResolvedRange } from './range.js';
import {
  TEMPLE_PORTAL_REPOSITORY,
  type TemplePortalRepository,
  type UpcomingStatsRow,
} from './repositories/temple-portal.repository.js';
import type { TempleScope } from './temple-scope.guard.js';

export const TEMPLE_PORTAL_STATS_TTL = Symbol('TEMPLE_PORTAL_STATS_TTL');

type Block = Awaited<ReturnType<TemplePortalStatsService['block']>>;
/** `GET /temple/stats/overview`. `previous` is present only with `compare=true`. */
export type Overview = Block & {
  range: { from: string; to: string };
  upcoming: UpcomingStatsRow;
  previous?: Block & { range: { from: string; to: string }; upcoming: UpcomingStatsRow };
};

const ratioBps = (part: number, whole: number): number =>
  whole > 0 ? Math.round((10_000 * part) / whole) : 0;

/**
 * The portal's numbers, computed server side by SQL from the real tables (no client side aggregation of raw rows), over
 * inclusive IST day ranges (default: the last 30 days; at most 366). Definitions:
 *
 * - chadawa "received" = status `paid` offerings whose payment was CAPTURED in the range (`refunded` ones are reported
 *   separately, `created` / `failed` never count). The convenience fee is not part of any figure (it is Trideva's).
 *   `transferredPaise` = paid offerings whose Route transfer is `processed`; `pendingTransferPaise` = `pending`;
 *   `reversedPaise` = money taken back from the temple by a transfer reversal; `refundedPaise` = the OFFERING part of
 *   refunded offerings.
 * - puja money (`bookingsConfirmed`, `grossPaise`, `commissionPaise`, `netPaise`) = bookings with status `confirmed` captured
 *   in the range. `cancelledCount` / `refundedPaise` = captured bookings later cancelled / refunded. (There is no
 *   "completed" booking status: a confirmed booking stays `confirmed` after the puja.)
 * - puja seats (`seatsSold`, `seatsOffered`, `fillRateBps`) are measured on the slots that START in the range and are not
 *   cancelled: offered = their capacity, sold = their confirmed bookings, fill rate in basis points.
 * - `upcoming` = non-cancelled slots that start after now, and their confirmed seats (independent of the range).
 *
 * A 30 s in-process cache is keyed by temple + range, so one temple's figures are never served to another.
 */
@Injectable()
export class TemplePortalStatsService {
  private readonly clock: Clock;
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    @Inject(TEMPLE_PORTAL_REPOSITORY) private readonly repo: TemplePortalRepository,
    @Optional()
    @Inject(TEMPLE_PORTAL_STATS_TTL)
    private readonly ttlMs: number = STATS_CACHE_TTL_MS,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private async cached<T>(templeId: string, key: string, compute: () => Promise<T>): Promise<T> {
    if (this.ttlMs <= 0) return compute();
    const full = `${templeId}|${key}`;
    const nowMs = Date.now();
    const hit = this.cache.get(full);
    if (hit && nowMs - hit.at < this.ttlMs) return hit.value as T;
    const value = await compute();
    if (this.cache.size >= STATS_CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(full, { at: nowMs, value });
    return value;
  }

  async block(templeId: string, range: ResolvedRange) {
    const [c, p] = await Promise.all([
      this.repo.chadawaStats(templeId, range),
      this.repo.pujaStats(templeId, range),
    ]);
    return {
      chadawa: {
        receivedCount: c.receivedCount,
        offeringPaise: c.offeringPaise,
        transferredPaise: c.transferredPaise,
        pendingTransferPaise: c.pendingTransferPaise,
        failedTransferCount: c.failedTransferCount,
        reversedPaise: c.reversedPaise,
        refundedCount: c.refundedCount,
        refundedPaise: c.refundedPaise,
        avgOfferingPaise: c.receivedCount > 0 ? Math.round(c.offeringPaise / c.receivedCount) : 0,
        uniqueDevotees: c.uniqueDevotees,
      },
      pujas: {
        bookingsConfirmed: p.bookingsConfirmed,
        grossPaise: p.grossPaise,
        commissionPaise: p.commissionPaise,
        netPaise: p.netPaise,
        seatsSold: p.seatsSold,
        seatsOffered: p.seatsOffered,
        fillRateBps: ratioBps(p.seatsSold, p.seatsOffered),
        cancelledCount: p.cancelledCount,
        refundedPaise: p.refundedPaise,
      },
    };
  }

  async overview(scope: TempleScope, q: OverviewQuery): Promise<Overview> {
    const range = resolveRange(q, this.clock(), MAX_RANGE_DAYS);
    const key = `overview|${range.from}|${range.to}|${q.compare}`;
    return this.cached(scope.templeId, key, async () => {
      const upcoming = await this.repo.upcomingStats(scope.templeId, this.clock());
      const current = await this.block(scope.templeId, range);
      const base = { range: { from: range.from, to: range.to }, ...current, upcoming };
      if (!q.compare) return base;
      const prev = previousRange(range);
      const previous = await this.block(scope.templeId, prev);
      return {
        ...base,
        previous: { range: { from: prev.from, to: prev.to }, ...previous, upcoming },
      };
    });
  }

  async timeseries(scope: TempleScope, q: TimeseriesQuery) {
    const range = resolveRange(q, this.clock(), MAX_RANGE_DAYS);
    const key = `series|${range.from}|${range.to}|${q.metric}|${q.bucket}`;
    return this.cached(scope.templeId, key, async () => {
      const rows = await this.repo.timeseries(scope.templeId, q.metric, q.bucket, range);
      const byBucket = new Map(rows.map((r) => [r.bucket, r.value]));
      return {
        points: bucketStarts(range.from, range.to, q.bucket).map((bucket) => ({
          bucket,
          value: byBucket.get(bucket) ?? 0,
        })),
      };
    });
  }

  async offerings(scope: TempleScope, q: RangeQuery) {
    const range = resolveRange(q, this.clock(), MAX_RANGE_DAYS);
    return this.cached(scope.templeId, `offerings|${range.from}|${range.to}`, async () => {
      const rows = await this.repo.offeringBreakdown(scope.templeId, range);
      const total = rows.reduce((n, r) => n + r.offeringPaise, 0);
      return {
        range: { from: range.from, to: range.to },
        items: rows.map((r) => ({
          offeringId: r.offeringId,
          name: r.name,
          nameHi: r.nameHi,
          count: r.count,
          offeringPaise: r.offeringPaise,
          shareBps: ratioBps(r.offeringPaise, total),
          avgPaise: r.count > 0 ? Math.round(r.offeringPaise / r.count) : 0,
          isActive: r.isActive,
        })),
      };
    });
  }

  async pujas(scope: TempleScope, q: RangeQuery) {
    const range = resolveRange(q, this.clock(), MAX_RANGE_DAYS);
    return this.cached(scope.templeId, `pujas|${range.from}|${range.to}`, async () => {
      const rows = await this.repo.pujaBreakdown(scope.templeId, range);
      return {
        range: { from: range.from, to: range.to },
        items: rows.map((r) => ({
          templePujaId: r.templePujaId,
          name: r.name,
          nameHi: r.nameHi,
          bookings: r.bookings,
          grossPaise: r.grossPaise,
          seatsSold: r.seatsSold,
          seatsOffered: r.seatsOffered,
          fillRateBps: ratioBps(r.seatsSold, r.seatsOffered),
          isActive: r.isActive,
        })),
      };
    });
  }
}
