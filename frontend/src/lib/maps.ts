/**
 * Which basemap the address pin picker uses.
 *
 * With NEXT_PUBLIC_AWS_MAPS_API_KEY set it is Amazon Location Service Maps (India's official
 * political view, the same provider as the address lookup). Otherwise, or when AWS cannot load,
 * it is OpenFreeMap (free, OpenStreetMap data).
 *
 * The AWS key ends up in the browser. It MUST be a separate key that is allowed only the map
 * actions (GetTile, GetStyleDescriptor, GetGlyphs, GetSprites) and restricted to your domains.
 * Never put the server-side geocoding key here.
 */
export const OPENFREEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

export const AWS_MAP_STYLES = ["Standard", "Monochrome", "Hybrid", "Satellite"] as const;
export type AwsMapStyle = (typeof AWS_MAP_STYLES)[number];

export interface MapsEnv {
  NEXT_PUBLIC_AWS_MAPS_API_KEY?: string;
  NEXT_PUBLIC_AWS_MAPS_REGION?: string;
  NEXT_PUBLIC_AWS_MAPS_STYLE?: string;
}

export interface MapStyleConfig {
  provider: "aws" | "openfreemap";
  styleUrl: string;
  /** MapLibre transformRequest: adds the key to AWS sprite/glyph requests that lack it. */
  transformRequest?: (url: string) => { url: string } | undefined;
}

const REGION_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d$/;

/** Next.js only inlines NEXT_PUBLIC_* vars written out literally, so list them one by one. */
export function readProcessMapsEnv(): MapsEnv {
  return {
    NEXT_PUBLIC_AWS_MAPS_API_KEY: process.env.NEXT_PUBLIC_AWS_MAPS_API_KEY,
    NEXT_PUBLIC_AWS_MAPS_REGION: process.env.NEXT_PUBLIC_AWS_MAPS_REGION,
    NEXT_PUBLIC_AWS_MAPS_STYLE: process.env.NEXT_PUBLIC_AWS_MAPS_STYLE,
  };
}

export const openFreeMapStyle = (): MapStyleConfig => ({
  provider: "openfreemap",
  styleUrl: OPENFREEMAP_STYLE_URL,
});

export function getMapStyle(env: MapsEnv = readProcessMapsEnv()): MapStyleConfig {
  const key = env.NEXT_PUBLIC_AWS_MAPS_API_KEY?.trim();
  if (!key) return openFreeMapStyle();

  const region = env.NEXT_PUBLIC_AWS_MAPS_REGION?.trim() || "us-east-1";
  if (!REGION_PATTERN.test(region)) return openFreeMapStyle();
  const requested = env.NEXT_PUBLIC_AWS_MAPS_STYLE?.trim();
  const style = (AWS_MAP_STYLES as readonly string[]).includes(requested ?? "")
    ? (requested as AwsMapStyle)
    : "Standard";

  const host = `https://maps.geo.${region}.amazonaws.com/`;
  const encodedKey = encodeURIComponent(key);
  return {
    provider: "aws",
    // political-view=IND draws India's official boundaries.
    styleUrl: `${host}v2/styles/${style}/descriptor?key=${encodedKey}&color-scheme=Light&political-view=IND`,
    transformRequest: (url) => {
      if (!url.startsWith(host) || /[?&]key=/.test(url)) return undefined;
      return { url: `${url}${url.includes("?") ? "&" : "?"}key=${encodedKey}` };
    },
  };
}

// ---------------------------------------------------------------------------------------
// Service-area circle
// ---------------------------------------------------------------------------------------

const EARTH_RADIUS_KM = 6371.0088;

export type LngLat = [longitude: number, latitude: number];

/**
 * A closed ring of `steps` points on the great-circle `radiusKm` around a point, for drawing a
 * service area as a GeoJSON polygon. Accurate to a few metres at the distances used here (1 to
 * 100 km); the ring is returned as [lng, lat] pairs, first point repeated at the end.
 */
export function circleRing(
  latitude: number,
  longitude: number,
  radiusKm: number,
  steps = 64,
): LngLat[] {
  const toRad = Math.PI / 180;
  const lat1 = latitude * toRad;
  const lng1 = longitude * toRad;
  const angular = radiusKm / EARTH_RADIUS_KM;
  const ring: LngLat[] = [];
  for (let i = 0; i < steps; i += 1) {
    const bearing = (2 * Math.PI * i) / steps;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angular) +
        Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
    );
    const lng2 =
      lng1 +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
        Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
      );
    ring.push([(((lng2 / toRad + 540) % 360) - 180) as number, lat2 / toRad]);
  }
  ring.push(ring[0]!);
  return ring;
}

/** `[[west, south], [east, north]]` of a ring, for `fitBounds`. */
export function ringBounds(ring: readonly LngLat[]): [LngLat, LngLat] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of ring) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [
    [west, south],
    [east, north],
  ];
}

/** GeoJSON for the service-area circle (an empty collection when there is nothing to draw). */
export function serviceAreaGeoJson(
  latitude: number | null,
  longitude: number | null,
  radiusKm: number | null | undefined,
) {
  if (
    latitude === null ||
    longitude === null ||
    radiusKm === null ||
    radiusKm === undefined ||
    !Number.isFinite(radiusKm) ||
    radiusKm <= 0
  ) {
    return { type: "FeatureCollection" as const, features: [] };
  }
  return {
    type: "FeatureCollection" as const,
    features: [
      {
        type: "Feature" as const,
        properties: {},
        geometry: {
          type: "Polygon" as const,
          coordinates: [circleRing(latitude, longitude, radiusKm)],
        },
      },
    ],
  };
}
