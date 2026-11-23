import { Injectable, Logger } from '@nestjs/common';
import { canonicalState, type IndiaState } from '../../common/geo/india-states.js';
import { DbService } from '../../db/db.module.js';
import type { PincodeSource } from '../../db/schema/pincode-cache.js';

export interface PincodeData {
  state: IndiaState | null;
  district: string | null;
  places: string[];
}

export interface CachedPincode extends PincodeData {
  source: PincodeSource;
  fetchedAt: Date;
}

interface Row {
  state: string | null;
  district: string | null;
  places: unknown;
  source: string;
  fetched_at: Date | string;
}

/**
 * `public.pincode_cache` access through the raw postgres.js client. Best effort by design: with no
 * database configured (dev) or any database error, reads miss and writes are skipped, so a cache
 * problem never fails a lookup. PIN codes and place names are never logged.
 */
@Injectable()
export class PincodeCache {
  private readonly logger = new Logger(PincodeCache.name);

  constructor(private readonly db: DbService) {}

  async get(pincode: string): Promise<CachedPincode | null> {
    const sql = this.db.sql;
    if (!sql) return null;
    try {
      const rows = await sql<Row[]>`
        select state, district, places, source, fetched_at
        from pincode_cache where pincode = ${pincode}`;
      const row = rows[0];
      if (!row) return null;
      const fetchedAt = new Date(row.fetched_at);
      if (
        Number.isNaN(fetchedAt.getTime()) ||
        !Array.isArray(row.places) ||
        !row.places.every((p) => typeof p === 'string') ||
        (row.source !== 'indiapost' && row.source !== 'aws')
      ) {
        return null;
      }
      return {
        // Re-canonicalise so a spelling stored by an older version never leaks out.
        state: canonicalState(row.state),
        district: row.district,
        places: row.places as string[],
        source: row.source,
        fetchedAt,
      };
    } catch (error) {
      this.logger.warn(`pincode_cache read failed: ${(error as Error).name}`);
      return null;
    }
  }

  async put(pincode: string, data: PincodeData, source: PincodeSource): Promise<void> {
    const sql = this.db.sql;
    if (!sql) return;
    try {
      await sql`
        insert into pincode_cache (pincode, state, district, places, source, fetched_at)
        values (${pincode}, ${data.state}, ${data.district}, ${sql.json(data.places)}, ${source}, now())
        on conflict (pincode) do update set
          state = excluded.state,
          district = excluded.district,
          places = excluded.places,
          source = excluded.source,
          fetched_at = excluded.fetched_at`;
    } catch (error) {
      this.logger.warn(`pincode_cache write failed: ${(error as Error).name}`);
    }
  }
}
