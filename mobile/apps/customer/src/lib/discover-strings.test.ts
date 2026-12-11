import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mobileStrings } from "./strings";

/**
 * Every translation key the discovery screens use must exist: `m.*` in the mobile dictionary (en + hi), the rest in the
 * synced web catalogues (en + hi). Template keys (`a.${x}.b`) must match at least one catalogue key.
 */
const SRC = resolve(__dirname, "..");
const GEN = resolve(__dirname, "../../../../packages/shared/src/i18n/generated");
const FILES = [
  "app/(tabs)/explore.tsx", "app/(tabs)/index.tsx", "app/pujas/[slug].tsx", "app/book/[slug].tsx", "app/puja-category", "app/deity",
  "app/festivals", "app/temples", "app/chadava", "app/library", "app/premium.tsx", "app/verify", "app/about.tsx", "app/become-a-pandit.tsx",
  "components/discover.tsx", "components/taxon-list.tsx", "components/sankalp-fields.tsx", "components/kit-result.tsx",
];

function collect(path: string): string[] {
  const full = join(SRC, path);
  if (statSync(full).isDirectory()) return readdirSync(full).flatMap((f) => collect(join(path, f)));
  return [full];
}
function flatten(o: unknown, prefix = "", out: Set<string> = new Set()): Set<string> {
  if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) flatten(v, prefix + k + ".", out);
  else out.add(prefix.slice(0, -1));
  return out;
}

const haveCatalogues = existsSync(join(GEN, "en.json")) && existsSync(join(GEN, "hi.json"));
const catalogue = (l: "en" | "hi") => flatten(JSON.parse(readFileSync(join(GEN, `${l}.json`), "utf8")));

describe.skipIf(!haveCatalogues)("discovery translation keys", () => {
  const used = new Set<string>();
  for (const f of FILES) {
    for (const file of collect(f)) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/\bt\(\s*(["`])((?:\\.|(?!\1).)*)\1/g)) used.add(m[2]!);
    }
  }
  const mobile = [...used].filter((k) => k.startsWith("m."));
  const shared = [...used].filter((k) => !k.startsWith("m."));

  it("finds the keys", () => expect(used.size).toBeGreaterThan(100));
  for (const l of ["en", "hi"] as const) {
    it(`has every m.* key in ${l}`, () => {
      const dict = mobileStrings[l];
      const miss = mobile.filter((k) => (k.includes("${") ? ![...Object.keys(dict)].some((x) => new RegExp(`^${k.replace(/[.]/g, "\\.").replace(/\$\{[^}]*\}/g, "[^.]+")}$`).test(x)) : !(k in dict)));
      expect(miss).toEqual([]);
    });
    it(`has every shared key in ${l}`, () => {
      const cat = catalogue(l);
      const miss = shared.filter((k) => {
        if (!k.includes("${")) return !cat.has(k);
        const re = new RegExp(`^${k.replace(/[.]/g, "\\.").replace(/\$\{[^}]*\}/g, "[^.]+")}$`);
        return ![...cat].some((x) => re.test(x));
      });
      expect(miss).toEqual([]);
    });
  }
});
