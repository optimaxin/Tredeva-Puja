import { customType } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/**
 * PostGIS `geography(Point,4326)`. Write-only from the app's point of view: values go in as
 * `ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography` and rows are read through the plain
 * latitude/longitude columns, so the (hex EWKB) driver value is never parsed.
 *
 * Note: drizzle-kit quotes custom type names (`"geography(Point,4326)"`), so do not ship its
 * generated SQL for this column; the hand-written migration declares `geography(Point, 4326)`.
 */
export const geographyPoint = customType<{ data: GeoPoint; driverData: string }>({
  dataType() {
    return 'geography(Point,4326)';
  },
  // drizzle accepts an SQL fragment here; the cast keeps the column's type exact.
  toDriver(value: GeoPoint) {
    return sql`ST_SetSRID(ST_MakePoint(${value.longitude}, ${value.latitude}), 4326)::geography`;
  },
});
