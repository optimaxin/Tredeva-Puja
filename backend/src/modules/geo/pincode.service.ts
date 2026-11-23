import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { canonicalState } from '../../common/geo/india-states.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { PincodeSource } from '../../db/schema/pincode-cache.js';
import type { PincodeResponse } from './dto/schemas.js';
import { PincodeCache, type PincodeData } from './pincode-cache.js';

const REQUEST_TIMEOUT_MS = 5_000;
const DB_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MEMORY_TTL_MS = 60 * 60 * 1000;
const MEMORY_MAX = 500;

type Found = PincodeData & { source: PincodeSource };

/** Thrown inside the service when an upstream failed technically (as opposed to "no such PIN"). */
class UpstreamFailure extends Error {}

const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Unique (case-insensitive), trimmed, sorted case-insensitively. */
function uniqueSorted(values: (string | null)[]): string[] {
  const seen = new Map<string, string>();
  for (const v of values) {
    if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
  }
  return [...seen.values()].sort((a, b) => {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

interface PostOffice {
  Name?: unknown;
  District?: unknown;
  State?: unknown;
  Circle?: unknown;
}

interface AwsAddress {
  PostalCode?: string;
  Locality?: string;
  District?: string;
  SubDistrict?: string;
  Region?: { Name?: string };
  SubRegion?: { Name?: string };
}

/**
 * PIN code to state, district and post-office names, for the address form's dropdowns.
 * Order: in-memory LRU (1 h) -> database cache (90 days) -> India Post public API -> AWS Location
 * Places geocode of the PIN. A clean "unknown PIN" from India Post is authoritative (404, no AWS
 * call). The AWS key and request URLs are never logged or returned.
 */
@Injectable()
export class PincodeService {
  private readonly logger = new Logger(PincodeService.name);
  private readonly memory = new Map<string, { at: number; value: PincodeData }>();
  private readonly key: string | undefined;
  private readonly region: string;

  constructor(
    @Inject(ENV) env: Env,
    private readonly cache: PincodeCache,
  ) {
    this.key = env.AWS_LOCATION_API_KEY;
    this.region = env.AWS_LOCATION_REGION;
  }

  async lookup(pincode: string): Promise<PincodeResponse> {
    const mem = this.fromMemory(pincode);
    if (mem) return { pincode, ...mem, source: 'cache' };

    const cached = await this.cache.get(pincode);
    if (cached && Date.now() - cached.fetchedAt.getTime() < DB_TTL_MS) {
      const data = { state: cached.state, district: cached.district, places: cached.places };
      this.toMemory(pincode, data);
      return { pincode, ...data, source: 'cache' };
    }

    const found = await this.fetchUpstream(pincode);
    const { source, ...data } = found;
    this.toMemory(pincode, data);
    // Best effort: PincodeCache.put never throws.
    await this.cache.put(pincode, data, source);
    return { pincode, ...data, source };
  }

  private async fetchUpstream(pincode: string): Promise<Found> {
    let data: PincodeData | null;
    try {
      data = await this.fromIndiaPost(pincode);
    } catch (error) {
      if (error instanceof UpstreamFailure) return this.viaAws(pincode);
      throw error;
    }
    if (!data) throw this.notFound(); // authoritative: do not ask AWS
    return { ...data, source: 'indiapost' };
  }

  /** Fallback when India Post is technically unavailable. */
  private async viaAws(pincode: string): Promise<Found> {
    if (!this.key) {
      this.logger.warn('India Post failed and AWS_LOCATION_API_KEY is not set: no fallback');
      throw this.unavailable();
    }
    let data: PincodeData | null;
    try {
      data = await this.fromAws(pincode);
    } catch (error) {
      if (error instanceof UpstreamFailure) throw this.unavailable();
      throw error;
    }
    if (!data) throw this.notFound();
    return { ...data, source: 'aws' };
  }

  /** null = India Post cleanly says the PIN does not exist. Throws UpstreamFailure otherwise. */
  private async fromIndiaPost(pincode: string): Promise<PincodeData | null> {
    let response: Response;
    try {
      response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(
        `India Post request failed: ${(error as { name?: string }).name ?? 'error'}`,
      );
      throw new UpstreamFailure();
    }
    if (!response.ok) {
      this.logger.warn(`India Post answered HTTP ${response.status}`);
      throw new UpstreamFailure();
    }
    const body = (await response.json().catch(() => null)) as unknown;
    const first = Array.isArray(body)
      ? (body[0] as Record<string, unknown> | undefined)
      : undefined;
    if (!first || typeof first !== 'object' || typeof first.Status !== 'string') {
      this.logger.warn('India Post answered with an unexpected body');
      throw new UpstreamFailure();
    }
    if (first.Status === 'Error') return null;
    if (first.Status !== 'Success') {
      this.logger.warn('India Post answered with an unexpected status');
      throw new UpstreamFailure();
    }
    const offices = Array.isArray(first.PostOffice)
      ? (first.PostOffice as unknown[]).filter(
          (o): o is PostOffice => typeof o === 'object' && o !== null,
        )
      : [];
    if (offices.length === 0) return null;

    const head = offices[0] as PostOffice;
    const district = clean(head.District);
    const places = uniqueSorted([...offices.map((o) => clean(o.Name)), district]);
    return { state: canonicalState(clean(head.State) ?? clean(head.Circle)), district, places };
  }

  /** null = AWS has no result for the PIN. Throws UpstreamFailure when AWS is unusable. */
  private async fromAws(pincode: string): Promise<PincodeData | null> {
    let response: Response;
    try {
      response = await fetch(
        `https://places.geo.${this.region}.amazonaws.com/v2/geocode?key=${encodeURIComponent(this.key as string)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            QueryText: pincode,
            MaxResults: 5,
            Filter: { IncludeCountries: ['IND'] },
            Language: 'en',
            IntendedUse: 'Storage',
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch (error) {
      // Never log the URL: it carries the key.
      this.logger.error(
        `AWS Location request failed: ${(error as { name?: string }).name ?? 'error'}`,
      );
      throw new UpstreamFailure();
    }
    if (response.status === 400) return null;
    if (!response.ok) {
      this.logger.error(`AWS Location answered HTTP ${response.status}`);
      throw new UpstreamFailure();
    }
    const body = (await response.json().catch(() => null)) as {
      ResultItems?: { Address?: AwsAddress }[];
    } | null;
    if (!body || !Array.isArray(body.ResultItems)) throw new UpstreamFailure();

    const addresses = body.ResultItems.map((i) => i.Address).filter(
      (a): a is AwsAddress => a?.PostalCode === pincode,
    );
    const head = addresses[0];
    if (!head) return null;
    // AWS SubRegion is the administrative district (Mumbai); Address.District is a locality inside
    // it (Fort), so SubRegion is the better "district" and District is kept as a place option.
    const district = clean(head.SubRegion?.Name) ?? clean(head.District);
    const places = uniqueSorted(
      addresses.flatMap((a) => [
        clean(a.Locality),
        clean(a.District),
        clean(a.SubDistrict),
        clean(a.SubRegion?.Name),
      ]),
    );
    return { state: canonicalState(head.Region?.Name), district, places };
  }

  private notFound(): HttpException {
    return new HttpException(
      { code: 'PINCODE_NOT_FOUND', message: 'No such PIN code' },
      HttpStatus.NOT_FOUND,
    );
  }

  private unavailable(): HttpException {
    return new HttpException(
      { code: 'PINCODE_LOOKUP_UNAVAILABLE', message: 'PIN code lookup is temporarily unavailable' },
      HttpStatus.BAD_GATEWAY,
    );
  }

  private fromMemory(pincode: string): PincodeData | null {
    const hit = this.memory.get(pincode);
    if (!hit) return null;
    this.memory.delete(pincode);
    if (Date.now() - hit.at > MEMORY_TTL_MS) return null;
    this.memory.set(pincode, hit); // most recently used goes last
    return hit.value;
  }

  private toMemory(pincode: string, value: PincodeData): void {
    this.memory.delete(pincode);
    if (this.memory.size >= MEMORY_MAX) {
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) this.memory.delete(oldest);
    }
    this.memory.set(pincode, { at: Date.now(), value });
  }
}
