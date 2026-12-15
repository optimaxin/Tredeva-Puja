import { describe, expect, it } from "vitest";
import { indexablePaths, isIndexable } from "./indexable";

describe("indexable paths", () => {
  it("lists home, about, chadava and the hiring landing page, never the launching-soon pages", () => {
    expect(indexablePaths()).toEqual(["/", "/about", "/chadava", "/become-a-pandit"]);
    expect(isIndexable("/chadava")).toBe(true);
    expect(isIndexable("/become-a-pandit")).toBe(true);
    expect(isIndexable("/become-a-pandit/apply")).toBe(false);
    expect(isIndexable("/temples")).toBe(false);
    expect(isIndexable("/pujas")).toBe(false);
  });
});
