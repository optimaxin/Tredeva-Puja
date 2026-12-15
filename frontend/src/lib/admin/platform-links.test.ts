import { describe, expect, it } from "vitest";
import { absoluteUrl, matchesQuery, PLATFORM_LINKS } from "./platform-links";

describe("platform links", () => {
  it("builds the address with the language, and the home page without a trailing slash", () => {
    expect(absoluteUrl("https://x.in", "en", "/pandit/sign-in")).toBe(
      "https://x.in/en/pandit/sign-in",
    );
    expect(absoluteUrl("https://x.in", "hi", "/")).toBe("https://x.in/hi");
  });

  it("has unique ids and paths, none with an id placeholder or a locale", () => {
    expect(new Set(PLATFORM_LINKS.map((l) => l.id)).size).toBe(PLATFORM_LINKS.length);
    expect(new Set(PLATFORM_LINKS.map((l) => l.href)).size).toBe(PLATFORM_LINKS.length);
    for (const l of PLATFORM_LINKS) {
      expect(l.href.startsWith("/")).toBe(true);
      expect(l.href).not.toMatch(/\[|\/(en|hi)\//);
    }
  });

  it("matches a search on any part, ignoring case and spaces around it", () => {
    expect(
      matchesQuery(["Pandit application form", "/become-a-pandit/apply"], "  FORM "),
    ).toBe(true);
    expect(matchesQuery(["Pandit", "/x"], "temple")).toBe(false);
    expect(matchesQuery(["Pandit"], "")).toBe(true);
  });
});
