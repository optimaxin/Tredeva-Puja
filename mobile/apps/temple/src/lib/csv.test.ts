import { describe, expect, it } from "vitest";
import { exportFilename, exportPath } from "./csv";

describe("exportPath", () => {
  it("puts the IST range in the query", () => {
    expect(exportPath("chadawa", { from: "2026-11-01", to: "2026-11-30" })).toBe(
      "/temple/export/chadawa?from=2026-11-01&to=2026-11-30",
    );
    expect(exportPath("settlements", { from: "2026-11-01", to: "2026-11-30" })).toBe(
      "/temple/export/settlements?from=2026-11-01&to=2026-11-30",
    );
    expect(exportPath("bookings", { from: "2026-11-01", to: "2026-11-30" })).toContain(
      "/temple/export/bookings?",
    );
  });
  it("a roster takes the slot id (encoded) and no range", () => {
    expect(exportPath("roster", undefined, "abc-123")).toBe(
      "/temple/export/roster/abc-123",
    );
    expect(exportPath("roster", undefined, "a/b")).toBe("/temple/export/roster/a%2Fb");
  });
});

describe("exportFilename", () => {
  it("follows tredeva-<slug>-<what>-<from>_<to>.csv", () => {
    expect(
      exportFilename("kashi-vishwanath", "chadawa", {
        from: "2026-11-01",
        to: "2026-11-30",
      }),
    ).toBe("tredeva-kashi-vishwanath-chadawa-2026-11-01_2026-11-30.csv");
  });
  it("never lets a slug put a path or odd characters in the name", () => {
    const name = exportFilename("../Evil Temple/%00", "roster", {
      from: "2026-11-01",
      to: "2026-11-01",
    });
    expect(name).toBe("tredeva-evil-temple-00-roster-2026-11-01_2026-11-01.csv");
    expect(name).not.toMatch(/[/\\]|\.\./);
  });
});
