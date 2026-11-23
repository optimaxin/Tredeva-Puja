import { describe, expect, it } from "vitest";
import {
  circleRing,
  getMapStyle,
  OPENFREEMAP_STYLE_URL,
  ringBounds,
  serviceAreaGeoJson,
} from "./maps";

describe("getMapStyle", () => {
  it("uses OpenFreeMap when no AWS maps key is configured", () => {
    expect(getMapStyle({})).toEqual({
      provider: "openfreemap",
      styleUrl: OPENFREEMAP_STYLE_URL,
    });
    expect(getMapStyle({ NEXT_PUBLIC_AWS_MAPS_API_KEY: "   " }).provider).toBe(
      "openfreemap",
    );
  });

  it("uses the AWS Standard style with India's political view when a key is set", () => {
    const style = getMapStyle({ NEXT_PUBLIC_AWS_MAPS_API_KEY: "v1.public.abc" });
    expect(style.provider).toBe("aws");
    expect(style.styleUrl).toBe(
      "https://maps.geo.us-east-1.amazonaws.com/v2/styles/Standard/descriptor?key=v1.public.abc&color-scheme=Light&political-view=IND",
    );
  });

  it("honours a valid region and style, and ignores invalid ones", () => {
    const ok = getMapStyle({
      NEXT_PUBLIC_AWS_MAPS_API_KEY: "k",
      NEXT_PUBLIC_AWS_MAPS_REGION: "ap-south-1",
      NEXT_PUBLIC_AWS_MAPS_STYLE: "Monochrome",
    });
    expect(ok.styleUrl).toContain(
      "https://maps.geo.ap-south-1.amazonaws.com/v2/styles/Monochrome/",
    );
    expect(
      getMapStyle({
        NEXT_PUBLIC_AWS_MAPS_API_KEY: "k",
        NEXT_PUBLIC_AWS_MAPS_STYLE: "Nope",
      }).styleUrl,
    ).toContain("/styles/Standard/");
    // A malformed region must not turn into an arbitrary host.
    expect(
      getMapStyle({
        NEXT_PUBLIC_AWS_MAPS_API_KEY: "k",
        NEXT_PUBLIC_AWS_MAPS_REGION: "evil.com/x#",
      }).provider,
    ).toBe("openfreemap");
  });

  it("URL-encodes the key", () => {
    expect(getMapStyle({ NEXT_PUBLIC_AWS_MAPS_API_KEY: "a b&c" }).styleUrl).toContain(
      "key=a%20b%26c&",
    );
  });

  describe("transformRequest", () => {
    const { transformRequest } = getMapStyle({ NEXT_PUBLIC_AWS_MAPS_API_KEY: "KEY" });
    const host = "https://maps.geo.us-east-1.amazonaws.com";

    it("adds the key to AWS glyph and sprite requests that lack it", () => {
      expect(transformRequest?.(`${host}/v2/glyphs/Amazon%20Ember/0-255.pbf`)).toEqual({
        url: `${host}/v2/glyphs/Amazon%20Ember/0-255.pbf?key=KEY`,
      });
      expect(transformRequest?.(`${host}/v2/x?lang=en`)).toEqual({
        url: `${host}/v2/x?lang=en&key=KEY`,
      });
    });

    it("leaves requests that already carry a key, and other hosts, alone", () => {
      expect(
        transformRequest?.(`${host}/v2/tiles/vector.basemap/1/1/1?key=KEY`),
      ).toBeUndefined();
      expect(transformRequest?.("https://example.com/glyphs")).toBeUndefined();
      // The key must never be sent to a host that merely contains the AWS host in its path.
      expect(transformRequest?.(`https://evil.com/?u=${host}/v2/glyphs`)).toBeUndefined();
    });
  });
});

describe("service-area circle", () => {
  const haversineKm = (a: [number, number], b: [number, number]) => {
    const rad = Math.PI / 180;
    const dLat = (b[1] - a[1]) * rad;
    const dLng = (b[0] - a[0]) * rad;
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
  };

  it("every point of the ring is the radius away from the centre", () => {
    const ring = circleRing(28.6139, 77.209, 25);
    expect(ring).toHaveLength(65);
    for (const point of ring) {
      expect(haversineKm([77.209, 28.6139], point)).toBeCloseTo(25, 1);
    }
  });

  it("closes the ring", () => {
    const ring = circleRing(12.9716, 77.5946, 5, 16);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it("bounds contain the whole ring and the centre", () => {
    const ring = circleRing(19.076, 72.8777, 10);
    const [[west, south], [east, north]] = ringBounds(ring);
    expect(west).toBeLessThan(72.8777);
    expect(east).toBeGreaterThan(72.8777);
    expect(south).toBeLessThan(19.076);
    expect(north).toBeGreaterThan(19.076);
  });

  it("is a polygon feature, or empty when the pin or radius is missing", () => {
    const geo = serviceAreaGeoJson(28.6, 77.2, 10);
    expect(geo.features).toHaveLength(1);
    expect(geo.features[0]?.geometry.type).toBe("Polygon");
    expect(serviceAreaGeoJson(null, 77.2, 10).features).toEqual([]);
    expect(serviceAreaGeoJson(28.6, 77.2, null).features).toEqual([]);
    expect(serviceAreaGeoJson(28.6, 77.2, 0).features).toEqual([]);
    expect(serviceAreaGeoJson(28.6, 77.2, Number.NaN).features).toEqual([]);
  });
});
