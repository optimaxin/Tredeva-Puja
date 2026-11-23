import { describe, expect, it } from "vitest";
import { getMapStyle, OPENFREEMAP_STYLE_URL } from "./maps";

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
