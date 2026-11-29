import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import hi from "../../../messages/hi.json";
import { ROLES } from "@/lib/api/identity";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") out[`${prefix}${key}`] = value;
    else Object.assign(out, flatten(value, `${prefix}${key}.`));
  }
  return out;
}

/** ICU argument names, e.g. "{count, plural, ...}" -> count. */
const placeholders = (message: string): string[] =>
  [...new Set([...message.matchAll(/\{(\w+)(?:,|\})/g)].map((m) => m[1]!))].sort();

const SCOPE = [
  "templePortal",
  "adminTemplePortal",
  "auth.templeSignIn",
  "auth.menu.templePortal",
  "meta.templePortal",
  "admin.nav.templeRequests",
  "identityErrors.TEMPLE_ACCESS_DENIED",
  "identityErrors.TEMPLE_SUSPENDED",
  "identityErrors.PORTAL_USER_EXISTS",
  "identityErrors.PORTAL_USER_NOT_FOUND",
  "identityErrors.TEMPLE_REQUEST_NOT_FOUND",
  "identityErrors.TEMPLE_REQUEST_LIMIT",
  "identityErrors.TEMPLE_REQUEST_DUPLICATE",
  "identityErrors.TEMPLE_REQUEST_NOT_PENDING",
  "identityErrors.TEMPLE_REQUEST_NOT_APPLICABLE",
  "identityErrors.SLOT_NOT_EDITABLE",
  "identityErrors.SLOT_OVERLAP",
  "identityErrors.EXPORT_TOO_LARGE",
  "identityErrors.RANGE_TOO_LARGE",
];
const inScope = (key: string) => SCOPE.some((p) => key === p || key.startsWith(`${p}.`));

describe("Temple portal copy (English and a Hindi DRAFT, model-written, needs a native review)", () => {
  const enFlat = Object.fromEntries(
    Object.entries(flatten(en as Tree)).filter(([k]) => inScope(k)),
  );
  const hiFlat = Object.fromEntries(
    Object.entries(flatten(hi as Tree)).filter(([k]) => inScope(k)),
  );

  it("has a lot of strings (the scope matched something)", () => {
    expect(Object.keys(enFlat).length).toBeGreaterThan(500);
  });
  it("has exactly the same keys in en and hi", () => {
    expect(Object.keys(hiFlat).sort()).toEqual(Object.keys(enFlat).sort());
  });
  it("has no empty strings and Hindi differs from English where it should", () => {
    for (const [key, value] of Object.entries(hiFlat)) {
      expect(value.trim(), key).not.toBe("");
    }
    // A Hindi sentence is written in Devanagari (single words and brand names may match).
    const sentence = Object.entries(hiFlat).filter(([, v]) => v.split(/\s+/).length >= 5);
    for (const [key, value] of sentence) expect(/[ऀ-ॿ]/.test(value), key).toBe(true);
  });
  it("uses the same ICU arguments in both languages", () => {
    for (const key of Object.keys(enFlat)) {
      expect(placeholders(hiFlat[key]!), key).toEqual(placeholders(enFlat[key]!));
    }
  });
  it("never puts an unescaped single quote in a message (ICU would swallow text)", () => {
    for (const [key, value] of Object.entries({ ...enFlat })) {
      expect(value.includes("'"), key).toBe(false);
    }
  });
});

describe("the temple_admin role exists on the client", () => {
  it("is one of the known roles", () => {
    expect(ROLES).toContain("temple_admin");
  });
});
