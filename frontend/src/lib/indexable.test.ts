import { describe, expect, it } from "vitest";
import { indexablePaths, isIndexable } from "./indexable";

describe("indexable paths", () => {
  it("production lists home, about, chadava and the hiring landing page, never the launching-soon pages", () => {
    expect(indexablePaths(false)).toEqual([
      "/",
      "/about",
      "/chadava",
      "/become-a-pandit",
    ]);
    expect(isIndexable("/chadava", false)).toBe(true);
    expect(isIndexable("/become-a-pandit", false)).toBe(true);
    expect(isIndexable("/become-a-pandit/apply", false)).toBe(false);
    expect(isIndexable("/temples", false)).toBe(false);
    expect(isIndexable("/pujas", false)).toBe(false);
  });

  it("sample builds list only the home page", () => {
    expect(indexablePaths(true)).toEqual(["/"]);
    expect(isIndexable("/chadava", true)).toBe(false);
    expect(isIndexable("/about", true)).toBe(false);
  });
});
