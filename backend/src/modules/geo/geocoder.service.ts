import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { GeocodePrecision, GeocodeRequest, GeocodeResponse } from './dto/schemas.js';

const NOT_FOUND: GeocodeResponse = {
  found: false,
  latitude: null,
  longitude: null,
  precision: null,
  approximate: false,
  confidence: null,
  matchedTitle: null,
};

const REQUEST_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 1_000;
/** A full-address match below this score is not trusted; fall back to the PIN code area. */
const MIN_FULL_ADDRESS_SCORE = 0.5;
/** Below this score a result is flagged approximate even when it is street/address precision. */
const APPROXIMATE_BELOW = 0.75;
const MISSING_SCORE = 0.6;

const ADDRESS_TYPES = new Set([
  'PointAddress',
  'InterpolatedAddress',
  'SecondaryAddress',
  'InferredSecondaryAddress',
  'PointOfInterest',
]);
const STREET_TYPES = new Set(['Street', 'Intersection']);

/** Rough bounding box of India. Anything outside is a wrong match, never a pin we should drop. */
const inIndia = (lat: number, lng: number) => lat >= 6 && lat <= 37.6 && lng >= 68 && lng <= 97.5;

interface AwsResultItem {
  Title?: string;
  PlaceType?: string;
  Position?: [number, number];
  MatchScores?: { Overall?: number };
  Address?: { PostalCode?: string };
}

export function precisionOf(placeType: string | undefined): GeocodePrecision {
  if (placeType && ADDRESS_TYPES.has(placeType)) return 'address';
  if (placeType && STREET_TYPES.has(placeType)) return 'street';
  return 'area';
}

/**
 * Turns an address into coordinates with AWS Location Service (Places v2 Geocode, API key auth).
 * The key stays on the server. Results are cached per normalised query for 24 h, which also keeps
 * the bill down. Address text is never logged. Coordinates are stored by the app, so requests use
 * IntendedUse=Storage as AWS requires.
 */
@Injectable()
export class GeocoderService {
  private readonly logger = new Logger(GeocoderService.name);
  private readonly cache = new Map<string, { at: number; value: GeocodeResponse }>();
  private readonly key: string | undefined;
  private readonly region: string;

  constructor(@Inject(ENV) env: Env) {
    this.key = env.AWS_LOCATION_API_KEY;
    this.region = env.AWS_LOCATION_REGION;
    if (!this.key) {
      this.logger.warn(
        'AWS_LOCATION_API_KEY not set: POST /geo/geocode answers 503 GEOCODING_NOT_CONFIGURED (users can still place the pin by hand)',
      );
    }
  }

  isConfigured(): boolean {
    return Boolean(this.key);
  }

  async geocode(input: GeocodeRequest): Promise<GeocodeResponse> {
    if (!this.key) {
      throw new HttpException(
        { code: 'GEOCODING_NOT_CONFIGURED', message: 'Address lookup is not configured' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const full = [input.line1, input.line2, input.landmark, input.city, input.state, input.pincode]
      .filter(Boolean)
      .join(', ');
    const cached = this.fromCache(full);
    if (cached) return cached;

    const first = await this.lookup(full);
    let result: GeocodeResponse | null = null;
    if (first && (first.confidence ?? 0) >= MIN_FULL_ADDRESS_SCORE) {
      result = this.withPinCheck(first, input.pincode);
    } else {
      const area = await this.lookup(`${input.pincode}, ${input.city}, ${input.state}`);
      if (area) {
        result = { ...area, precision: 'area', approximate: true };
      }
    }
    const value = result ?? NOT_FOUND;
    this.toCache(full, value);
    return value;
  }

  /** One AWS call. Returns null when nothing usable came back; throws 502 when AWS is down. */
  private async lookup(queryText: string): Promise<GeocodeResponse | null> {
    let response: Response;
    try {
      response = await fetch(
        `https://places.geo.${this.region}.amazonaws.com/v2/geocode?key=${encodeURIComponent(this.key as string)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            QueryText: queryText,
            MaxResults: 1,
            Filter: { IncludeCountries: ['IND'] },
            Language: 'en',
            IntendedUse: 'Storage',
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch (error) {
      // Never log the URL (it carries the key) or the address.
      this.logger.error(
        `AWS Location request failed: ${(error as { name?: string }).name ?? 'error'}`,
      );
      throw this.unavailable();
    }

    if (response.status === 400) return null;
    if (!response.ok) {
      this.logger.error(`AWS Location answered HTTP ${response.status}`);
      throw this.unavailable();
    }

    const body = (await response.json().catch(() => null)) as {
      ResultItems?: AwsResultItem[];
    } | null;
    const item = body?.ResultItems?.[0];
    const position = item?.Position;
    if (!item || !position) return null;
    const [lng, lat] = position;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inIndia(lat, lng)) return null;

    const confidence = item.MatchScores?.Overall ?? MISSING_SCORE;
    const precision = precisionOf(item.PlaceType);
    return {
      found: true,
      latitude: Math.round(lat * 1e6) / 1e6,
      longitude: Math.round(lng * 1e6) / 1e6,
      precision,
      approximate: precision === 'area' || confidence < APPROXIMATE_BELOW,
      confidence,
      matchedTitle: item.Title ?? null,
    };
  }

  /** A result in a different PIN code than the user typed is only roughly right. */
  private withPinCheck(result: GeocodeResponse, pincode: string): GeocodeResponse {
    const title = result.matchedTitle ?? '';
    const match = /\b[1-9][0-9]{5}\b/.exec(title);
    return match && match[0] !== pincode ? { ...result, approximate: true } : result;
  }

  private unavailable(): HttpException {
    return new HttpException(
      { code: 'GEOCODING_UNAVAILABLE', message: 'Address lookup is temporarily unavailable' },
      HttpStatus.BAD_GATEWAY,
    );
  }

  private fromCache(query: string): GeocodeResponse | null {
    const hit = this.cache.get(query.toLowerCase());
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_TTL_MS) {
      this.cache.delete(query.toLowerCase());
      return null;
    }
    return hit.value;
  }

  private toCache(query: string, value: GeocodeResponse): void {
    if (this.cache.size >= CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(query.toLowerCase(), { at: Date.now(), value });
  }
}
