import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { BookingStatus } from '../../db/schema/bookings.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { BookingTransitions } from '../bookings/booking-transitions.service.js';
import type { TransitionNotice } from '../bookings/transition-observers.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { BookingAccessService } from '../realtime/booking-access.service.js';
import type { Ack } from '../realtime/inbound.js';
import { REALTIME_KV, type RealtimeKv } from '../realtime/kv/realtime-kv.js';
import { SERVER_EVENT } from '../realtime/realtime.constants.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { bookingRoom } from '../realtime/realtime-publisher.js';
import { EtaService } from './eta.service.js';
import { haversineM, type LatLng } from './geo-math.js';
import type { LocationBatch, LocationBatchResult, PingPayload } from './ping.schema.js';
import {
  AGG_TTL_MS,
  BATCH_MAX_AGE_MS,
  lastTsKey,
  aggKey,
  etaLastKey,
  fenceKey,
  GEOFENCE_PINGS,
  GEOFENCE_RADIUS_M,
  LOCATION_TTL_MS,
  MAX_TS_SKEW_MS,
  MIN_PING_INTERVAL_MS,
  pingGateKey,
  staleKey,
  TRACK_ACTIVE_KEY,
  TRACK_GEO_KEY,
  trackKey,
} from './tracking.constants.js';
import {
  TRACKING_SUMMARY_REPOSITORY,
  type TrackingSummaryRepository,
} from './tracking-summary.repository.js';

const TRACKABLE: readonly BookingStatus[] = ['pandit_en_route', 'pandit_arrived'];

const reject = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ code, message }, status);

interface Aggregate {
  startedAt: number;
  lastRxAt: number;
  lastLat: number | null;
  lastLng: number | null;
  distanceM: number;
  pings: number;
  departedAt: number | null;
}

const parseAgg = (h: Record<string, string> | null): Aggregate | null =>
  h
    ? {
        startedAt: Number(h.startedAt),
        lastRxAt: Number(h.lastRxAt),
        lastLat: h.lastLat ? Number(h.lastLat) : null,
        lastLng: h.lastLng ? Number(h.lastLng) : null,
        distanceM: Number(h.distanceM ?? 0),
        pings: Number(h.pings ?? 0),
        departedAt: h.departedAt ? Number(h.departedAt) : null,
      }
    : null;

const dumpAgg = (a: Aggregate): Record<string, string> => ({
  startedAt: String(a.startedAt),
  lastRxAt: String(a.lastRxAt),
  lastLat: a.lastLat === null ? '' : String(a.lastLat),
  lastLng: a.lastLng === null ? '' : String(a.lastLng),
  distanceM: String(a.distanceM),
  pings: String(a.pings),
  departedAt: a.departedAt === null ? '' : String(a.departedAt),
});

/**
 * Live tracking (docs/PHASE6_CONTRACT.md, decision 10). Coordinates live ONLY in the KV (Redis): the latest point
 * (TTL 120 s), a GEO entry for admin maps and a per-booking aggregate; Postgres gets one summary row at completion.
 * Coordinates, tokens and bodies are never logged.
 */
@Injectable()
export class TrackingService {
  private readonly logger = new Logger('Tracking');
  private readonly clock: Clock;

  constructor(
    @Inject(REALTIME_KV) private readonly kv: RealtimeKv,
    private readonly access: BookingAccessService,
    private readonly eta: EtaService,
    private readonly gateway: RealtimeGateway,
    private readonly transitions: BookingTransitions,
    @Inject(TRACKING_SUMMARY_REPOSITORY) private readonly summaries: TrackingSummaryRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async handlePing(user: AuthUser, p: PingPayload): Promise<Ack> {
    const found = await this.access.resolveParticipant(user, p.bookingId);
    if (found?.party !== 'pandit') throw reject(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking not found');
    const booking = found.booking;
    if (!TRACKABLE.includes(booking.status)) {
      throw reject(HttpStatus.CONFLICT, 'TRACKING_NOT_ACTIVE', 'Tracking is not active for this booking');
    }
    const now = this.clock().getTime();
    if (Math.abs(now - p.ts) > MAX_TS_SKEW_MS) {
      throw reject(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Ping timestamp is too far from server time');
    }
    if (!(await this.kv.setIfAbsent(pingGateKey(booking.id), '1', MIN_PING_INTERVAL_MS))) {
      return { ok: true, dropped: true };
    }
    await this.store(booking.id, p, now);
    await this.kv.set(lastTsKey(booking.id), String(p.ts), AGG_TTL_MS);
    this.gateway.emitToRooms([bookingRoom(booking.id)], SERVER_EVENT.trackingLocation, {
      bookingId: booking.id,
      lat: p.lat,
      lng: p.lng,
      ts: new Date(p.ts).toISOString(),
    });
    await this.afterPing(booking, { lat: p.lat, lng: p.lng });
    return { ok: true };
  }

  /**
   * HTTP upload of buffered points (the pandit app with the screen off or no socket). Same access rules and the same
   * storage/ETA/geofence path as `handlePing`, but tolerant of age (up to 30 min) and of being retried:
   *  - points at or before the newest accepted point of this booking are `duplicates` (a replayed batch is a no-op, and a
   *    live socket ping also moves the mark, so stale buffered points never rewind the map);
   *  - points closer than 2 s to the previous kept point, in the future, or too old are `rejected`;
   *  - only the newest accepted point is broadcast (the room does not need the backlog), but every kept point feeds the
   *    distance aggregate.
   */
  async handleBatch(user: AuthUser, bookingId: string, batch: LocationBatch): Promise<LocationBatchResult> {
    const found = await this.access.resolveParticipant(user, bookingId);
    if (found?.party !== 'pandit') throw reject(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking not found');
    const booking = found.booking;
    if (!TRACKABLE.includes(booking.status)) {
      throw reject(HttpStatus.CONFLICT, 'TRACKING_NOT_ACTIVE', 'Tracking is not active for this booking');
    }
    const now = this.clock().getTime();
    const points = batch.points
      .map((p) => ({ ...p, ts: Date.parse(p.recordedAt) }))
      .sort((a, b) => a.ts - b.ts);
    const mark = Number((await this.kv.get(lastTsKey(booking.id))) ?? 0);
    let last = mark;
    let accepted = 0;
    let duplicates = 0;
    let rejected = 0;
    let newest: (typeof points)[number] | null = null;
    for (const p of points) {
      if (p.ts <= mark) duplicates += 1;
      else if (p.ts - now > MAX_TS_SKEW_MS || now - p.ts > BATCH_MAX_AGE_MS) rejected += 1;
      else if (p.ts - last < MIN_PING_INTERVAL_MS && last > 0) rejected += 1;
      else {
        await this.store(booking.id, { bookingId, lat: p.lat, lng: p.lng, accuracy: p.accuracy, ts: p.ts }, now);
        last = p.ts;
        accepted += 1;
        newest = p;
      }
    }
    if (newest) {
      await this.kv.set(lastTsKey(booking.id), String(newest.ts), AGG_TTL_MS);
      this.gateway.emitToRooms([bookingRoom(booking.id)], SERVER_EVENT.trackingLocation, {
        bookingId: booking.id,
        lat: newest.lat,
        lng: newest.lng,
        ts: new Date(newest.ts).toISOString(),
      });
      await this.afterPing(booking, { lat: newest.lat, lng: newest.lng });
    }
    return { accepted, duplicates, rejected };
  }

  private async store(bookingId: string, p: PingPayload, now: number): Promise<void> {
    await this.kv.hset(
      trackKey(bookingId),
      { lat: String(p.lat), lng: String(p.lng), acc: p.accuracy === undefined ? '' : String(p.accuracy), ts: String(p.ts) },
      LOCATION_TTL_MS,
    );
    await this.kv.geoAdd(TRACK_GEO_KEY, p.lng, p.lat, bookingId);
    await this.kv.sadd(TRACK_ACTIVE_KEY, bookingId);
    await this.kv.del(staleKey(bookingId));
    const prev = parseAgg(await this.kv.hgetall(aggKey(bookingId)));
    const agg: Aggregate = prev ?? { startedAt: now, lastRxAt: now, lastLat: null, lastLng: null, distanceM: 0, pings: 0, departedAt: null };
    if (agg.lastLat !== null && agg.lastLng !== null) {
      agg.distanceM += haversineM({ lat: agg.lastLat, lng: agg.lastLng }, p);
    }
    Object.assign(agg, { lastRxAt: now, lastLat: p.lat, lastLng: p.lng, pings: agg.pings + 1 });
    await this.kv.hset(aggKey(bookingId), dumpAgg(agg), AGG_TTL_MS);
  }

  /** ETA broadcast and geofence: only for bookings with a location (offline). Failures never fail the ping. */
  private async afterPing(booking: BookingRecord, at: LatLng): Promise<void> {
    if (booking.latitude === null || booking.longitude === null) return;
    const target = { lat: booking.latitude, lng: booking.longitude };
    try {
      const eta = await this.eta.estimate(booking.id, at, target);
      await this.kv.set(etaLastKey(booking.id), String(eta.etaMinutes), LOCATION_TTL_MS);
      this.gateway.emitToRooms([bookingRoom(booking.id)], SERVER_EVENT.trackingEta, {
        bookingId: booking.id,
        etaMinutes: eta.etaMinutes,
        distanceKm: eta.distanceKm,
        source: eta.source,
      });
      if (booking.status === 'pandit_en_route') await this.geofence(booking.id, haversineM(at, target));
    } catch (err) {
      this.logger.warn(`post-ping step failed: ${(err as Error).message}`);
    }
  }

  /** Two consecutive pings within 100 m while en route: the system marks the pandit arrived. */
  private async geofence(bookingId: string, distanceM: number): Promise<void> {
    if (distanceM > GEOFENCE_RADIUS_M) {
      await this.kv.del(fenceKey(bookingId));
      return;
    }
    const count = Number((await this.kv.get(fenceKey(bookingId))) ?? 0) + 1;
    await this.kv.set(fenceKey(bookingId), String(count), LOCATION_TTL_MS);
    if (count < GEOFENCE_PINGS) return;
    try {
      await this.transitions.apply(
        bookingId,
        'pandit_arrive',
        { userId: null, role: 'system' },
        { reason: 'geofence', idempotencyKey: `geofence-arrive:${bookingId}` },
      );
    } catch (err) {
      // The pandit may have tapped "arrived" a moment earlier: nothing to do.
      if ((err as { getResponse?: () => { code?: string } }).getResponse?.().code !== 'INVALID_TRANSITION') throw err;
    }
    await this.kv.del(fenceKey(bookingId));
  }

  // ------------------------------------------------------------------ lifecycle (transition observers)
  /** Registered on BookingTransitions: keeps the KV state and the completion summary in step with the booking. */
  async onTransition(n: TransitionNotice): Promise<void> {
    switch (n.event) {
      case 'pandit_depart':
        return this.onDeparted(n.bookingId, n.at);
      case 'pandit_arrive':
        return this.onArrived(n.bookingId);
      case 'start':
        return this.onStarted(n.bookingId);
      case 'complete':
        return this.onCompleted(n.bookingId);
      case 'cancel':
      case 'unassign_pandit':
        return this.purge(n.bookingId);
      default:
    }
  }

  async onDeparted(bookingId: string, at: Date): Promise<void> {
    const t = at.getTime();
    const agg: Aggregate = { startedAt: t, lastRxAt: t, lastLat: null, lastLng: null, distanceM: 0, pings: 0, departedAt: t };
    await this.kv.hset(aggKey(bookingId), dumpAgg(agg), AGG_TTL_MS);
    await this.kv.sadd(TRACK_ACTIVE_KEY, bookingId);
  }

  /** Arrived: no more stale checks; the pandit's last point stays until it expires. */
  async onArrived(bookingId: string): Promise<void> {
    await this.kv.srem(TRACK_ACTIVE_KEY, bookingId);
    await this.kv.del(fenceKey(bookingId), staleKey(bookingId));
  }

  async onStarted(bookingId: string): Promise<void> {
    await this.kv.del(trackKey(bookingId), etaLastKey(bookingId));
    await this.kv.geoRemove(TRACK_GEO_KEY, bookingId);
    await this.kv.srem(TRACK_ACTIVE_KEY, bookingId);
  }

  /** The one Postgres write: a summary (no coordinates), then everything in the KV is dropped. */
  async onCompleted(bookingId: string): Promise<void> {
    const agg = parseAgg(await this.kv.hgetall(aggKey(bookingId)));
    if (agg && agg.pings > 0) {
      await this.summaries.insertOnce({
        bookingId,
        distanceM: Math.round(agg.distanceM),
        durationS: Math.max(0, Math.round((agg.lastRxAt - agg.startedAt) / 1000)),
        pingCount: agg.pings,
        startedAt: new Date(agg.startedAt),
        endedAt: new Date(agg.lastRxAt),
      });
    }
    await this.purge(bookingId);
  }

  async purge(bookingId: string): Promise<void> {
    await this.kv.del(
      trackKey(bookingId),
      aggKey(bookingId),
      etaLastKey(bookingId),
      fenceKey(bookingId),
      staleKey(bookingId),
      pingGateKey(bookingId),
      lastTsKey(bookingId),
    );
    await this.kv.geoRemove(TRACK_GEO_KEY, bookingId);
    await this.kv.srem(TRACK_ACTIVE_KEY, bookingId);
  }

  // ------------------------------------------------------------------ stale detection (repeatable job)
  /** Runs on exactly one worker at a time (a BullMQ job scheduler), every 30 s. Returns the bookings flagged. */
  async sweepStale(staleAfterMs: number): Promise<string[]> {
    const flagged: string[] = [];
    const now = this.clock().getTime();
    for (const id of await this.kv.smembers(TRACK_ACTIVE_KEY)) {
      const agg = parseAgg(await this.kv.hgetall(aggKey(id)));
      const lastSeen = agg?.lastRxAt ?? agg?.departedAt ?? null;
      if (lastSeen === null || now - lastSeen <= staleAfterMs) continue;
      // An observer that missed the arrival must not leave a finished leg flagged forever.
      if ((await this.bookings.findById(id))?.status !== 'pandit_en_route') {
        await this.kv.srem(TRACK_ACTIVE_KEY, id);
        continue;
      }
      if (!(await this.kv.setIfAbsent(staleKey(id), '1', 5 * 60_000))) continue;
      this.gateway.emitToRooms([bookingRoom(id)], SERVER_EVENT.trackingStale, { bookingId: id });
      this.logger.warn(`tracking stale: booking=${id} silentSeconds=${Math.round((now - lastSeen) / 1000)}`);
      flagged.push(id);
    }
    return flagged;
  }

  /** Customer / admin view for BookingDetail.tracking. */
  async snapshot(booking: BookingRecord): Promise<{
    enabled: boolean;
    lastPoint: { lat: number; lng: number; ts: number } | null;
    etaMinutes: number | null;
  } | null> {
    if (!TRACKABLE.includes(booking.status)) return null;
    try {
      const point = await this.kv.hgetall(trackKey(booking.id));
      const eta = await this.kv.get(etaLastKey(booking.id));
      return {
        enabled: true,
        lastPoint: point ? { lat: Number(point.lat), lng: Number(point.lng), ts: Number(point.ts) } : null,
        etaMinutes: eta === null ? null : Number(eta),
      };
    } catch {
      return { enabled: true, lastPoint: null, etaMinutes: null };
    }
  }
}
