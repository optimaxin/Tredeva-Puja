import { describe, expect, it } from "vitest";
import robots from "./robots";

describe("robots.txt", () => {
  it("keeps /account/* (bookings) and /admin/* out of search in every locale", () => {
    const rule = [robots().rules].flat()[0]!;
    const disallow = [rule.disallow].flat();
    for (const locale of ["en", "hi"]) {
      expect(disallow).toContain(`/${locale}/account`);
      expect(disallow).toContain(`/${locale}/admin`);
    }
  });
});
