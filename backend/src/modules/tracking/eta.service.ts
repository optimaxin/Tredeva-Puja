import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { REALTIME_KV, type RealtimeKv } from '../realtime/kv/realtime-kv.js';
import { createRoutesProvider, HaversineEtaProvider, type EtaProvider, type EtaResult } from './eta.js';
import type { LatLng } from './geo-math.js';
import { ETA_FAILURE_BACKOFF_MS, etaFailKey, etaKey } from './tracking.constants.js';

export const ROUTES_ETA_PROVIDER = Symbol('ROUTES_ETA_PROVIDER');

interface CachedEta {
  etaMinutes: number;
  distanceKm: number;
  at: number;
}

/**
 * Haversine on every ping; the road-based provider (AWS Routes) at most once per `TRACKING_ETA_REFRESH_SECONDS` per
 * booking, cached in the KV. Between refreshes the cached route ETA ticks down with elapsed time. ANY routes failure
 * falls back to haversine and is not retried for 30 s.
 */
@Injectable()
export class EtaService {
  private readonly logger = new Logger('Eta');
  private readonly clock: Clock;
  private readonly haversine = new HaversineEtaProvider();
  private readonly refreshMs: number;

  constructor(
    @Inject(REALTIME_KV) private readonly kv: RealtimeKv,
    @Inject(ENV) env: Env,
    @Optional() @Inject(ROUTES_ETA_PROVIDER) private readonly routes: EtaProvider | null = createRoutesProvider(env),
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
    this.refreshMs = env.TRACKING_ETA_REFRESH_SECONDS * 1000;
  }

  async estimate(bookingId: string, from: LatLng, to: LatLng): Promise<EtaResult> {
    const base = await this.haversine.estimate(from, to);
    if (!this.routes) return base;
    try {
      return (await this.cached(bookingId)) ?? (await this.refresh(bookingId, from, to)) ?? base;
    } catch (err) {
      this.logger.warn(`kv unavailable for eta cache: ${(err as Error).message}`);
      return base;
    }
  }

  private async cached(bookingId: string): Promise<EtaResult | null> {
    const raw = await this.kv.get(etaKey(bookingId));
    if (!raw) return null;
    const c = JSON.parse(raw) as CachedEta;
    const elapsedMin = Math.floor((this.clock().getTime() - c.at) / 60_000);
    return {
      etaMinutes: Math.max(1, c.etaMinutes - elapsedMin),
      distanceKm: c.distanceKm,
      source: 'routes',
    };
  }

  private async refresh(bookingId: string, from: LatLng, to: LatLng): Promise<EtaResult | null> {
    if (await this.kv.get(etaFailKey(bookingId))) return null;
    try {
      const r = await this.routes!.estimate(from, to);
      const entry: CachedEta = { etaMinutes: r.etaMinutes, distanceKm: r.distanceKm, at: this.clock().getTime() };
      await this.kv.set(etaKey(bookingId), JSON.stringify(entry), this.refreshMs);
      return { ...r, source: 'routes' };
    } catch {
      await this.kv.set(etaFailKey(bookingId), '1', ETA_FAILURE_BACKOFF_MS);
      return null;
    }
  }
}
