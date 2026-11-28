import { Logger } from '@nestjs/common';
import type { Env } from '../../config/env.schema.js';
import { haversineM, type LatLng } from './geo-math.js';
import { AVG_SPEED_KMH, ROAD_FACTOR } from './tracking.constants.js';

export type EtaSource = 'haversine' | 'routes';

export interface EtaResult {
  etaMinutes: number;
  distanceKm: number;
  source: EtaSource;
}

export interface EtaProvider {
  estimate(from: LatLng, to: LatLng): Promise<EtaResult>;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** `distance x 1.35 / 22 km/h`, at least one minute. Pure, free, computed on every ping. */
export class HaversineEtaProvider implements EtaProvider {
  estimate(from: LatLng, to: LatLng): Promise<EtaResult> {
    const roadKm = (haversineM(from, to) / 1000) * ROAD_FACTOR;
    return Promise.resolve({
      etaMinutes: Math.max(1, Math.round((roadKm / AVG_SPEED_KMH) * 60)),
      distanceKm: round1(roadKm),
      source: 'haversine',
    });
  }
}

interface RoutesResponse {
  Routes?: {
    Summary?: { Distance?: number; Duration?: number };
    Legs?: {
      VehicleLegDetails?: { Summary?: { Overview?: { Distance?: number; Duration?: number } } };
    }[];
  }[];
}

const REQUEST_TIMEOUT_MS = 4_000;

/** Sums distance (m) and duration (s) from an AWS Routes `CalculateRoutes` response; null when unusable. */
export function parseRoutes(body: RoutesResponse | null): { meters: number; seconds: number } | null {
  const route = body?.Routes?.[0];
  if (!route) return null;
  let meters = route.Summary?.Distance;
  let seconds = route.Summary?.Duration;
  if (meters === undefined || seconds === undefined) {
    const legs = route.Legs ?? [];
    meters = legs.reduce((s, l) => s + (l.VehicleLegDetails?.Summary?.Overview?.Distance ?? 0), 0);
    seconds = legs.reduce((s, l) => s + (l.VehicleLegDetails?.Summary?.Overview?.Duration ?? 0), 0);
  }
  return Number.isFinite(meters) && Number.isFinite(seconds) && seconds > 0 ? { meters, seconds } : null;
}

/**
 * AWS Location Routes v2 `CalculateRoutes` (API key auth, the same `AWS_LOCATION_API_KEY` as geocoding). Throws on any
 * failure: the caller falls back to haversine. Neither the URL (it carries the key) nor coordinates are logged.
 */
export class AwsRoutesEtaProvider implements EtaProvider {
  private readonly logger = new Logger('AwsRoutesEta');

  constructor(
    private readonly key: string,
    private readonly region: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async estimate(from: LatLng, to: LatLng): Promise<EtaResult> {
    const res = await this.fetcher(
      `https://routes.geo.${this.region}.amazonaws.com/v2/routes?key=${encodeURIComponent(this.key)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          Origin: [from.lng, from.lat],
          Destination: [to.lng, to.lat],
          TravelMode: 'Car',
          LegGeometryFormat: 'FlexiblePolyline',
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    ).catch((err: { name?: string }) => {
      this.logger.warn(`AWS Routes request failed: ${err.name ?? 'error'}`);
      throw new Error('routes request failed');
    });
    if (!res.ok) {
      this.logger.warn(`AWS Routes answered HTTP ${res.status}`);
      throw new Error(`routes http ${res.status}`);
    }
    const parsed = parseRoutes((await res.json().catch(() => null)) as RoutesResponse | null);
    if (!parsed) throw new Error('routes response unusable');
    return {
      etaMinutes: Math.max(1, Math.round(parsed.seconds / 60)),
      distanceKm: round1(parsed.meters / 1000),
      source: 'routes',
    };
  }
}

export const createRoutesProvider = (env: Env): AwsRoutesEtaProvider | null =>
  env.AWS_LOCATION_API_KEY ? new AwsRoutesEtaProvider(env.AWS_LOCATION_API_KEY, env.AWS_LOCATION_REGION) : null;
