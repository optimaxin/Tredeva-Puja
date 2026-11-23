import { describe, expect, it } from "vitest";
import { indexablePaths, isIndexable } from "./indexable";

describe("indexable paths", () => {
  it("production lists home, about and chadava, never the launching-soon pages", () => {
    expect(indexablePaths(false)).toEqual(["/", "/about", "/chadava"]);
    expect(isIndexable("/chadava", false)).toBe(true);
    expect(isIndexable("/temples", false)).toBe(false);
    expect(isIndexable("/pujas", false)).toBe(false);
  });

  it("sample builds list only the home page", () => {
    expect(indexablePaths(true)).toEqual(["/"]);
    expect(isIndexable("/chadava", true)).toBe(false);
    expect(isIndexable("/about", true)).toBe(false);
  });
});
