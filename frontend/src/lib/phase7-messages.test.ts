import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import hi from "../../messages/hi.json";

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

const PHASE7 = [
  "temples",
  "chadawa",
  "adminTemples",
  "meta.chadavaOffer",
  "meta.offerings",
  "meta.offeringDetail",
  "meta.templeBook",
  "meta.templeBookings",
  "meta.templeBooking",
  "meta.adminTemples",
  "meta.adminTemple",
  "meta.adminTempleOfferings",
  "meta.adminTemplePujas",
  "meta.adminChadawa",
  "meta.adminTempleBookings",
  "meta.adminChadawaConfig",
  "meta.adminSettlements",
  "admin.nav.temples",
  "admin.nav.chadawa",
  "admin.nav.templeBookings",
  "admin.nav.settlements",
  "nav.myOfferings",
  "nav.myTempleBookings",
  "account.nav.offerings",
  "account.nav.templeBookings",
  "permissions.groups.temples",
  "permissions.items.temples_manage",
  "permissions.items.temples_settlement",
  "permissions.items.chadawa_manage",
  "pages.temples.meta.titleLive",
  "pages.temples.meta.descriptionLive",
  "pages.temples.hero.badgeLive",
  "pages.temples.hero.leadLive",
  "pages.temples.hero.ctaLive",
  "pages.temples.how.leadLive",
  "pages.temples.list.liveTitle",
  "pages.temples.list.liveLead",
  "pages.temples.list.emptyTitle",
  "pages.temples.list.emptyBody",
  "pages.chadava.hero.badgeLive",
  "pages.chadava.hero.leadLive",
  "pages.chadava.hero.ctaLive",
  "pages.chadava.how.leadLive",
  "pages.chadava.list.liveTitle",
  "pages.chadava.list.liveLead",
  "pages.chadava.cta.titleLive",
  "pages.chadava.cta.bodyLive",
  "pages.chadava.cta.buttonLive",
  "identityErrors.TEMPLE_NOT_BOOKABLE",
  "identityErrors.TEMPLE_NOT_READY",
  "identityErrors.OFFERING_AMOUNT_INVALID",
  "identityErrors.TRANSFER_REVERSAL_FAILED",
  "identityErrors.SLOT_FULL",
  "identityErrors.SLOT_CLOSED",
  "identityErrors.STREAM_URL_REJECTED",
  "identityErrors.LINKED_ACCOUNT_ERROR",
];
const inScope = (key: string) => PHASE7.some((p) => key === p || key.startsWith(`${p}.`));

describe("Phase 7 copy (English and a Hindi DRAFT)", () => {
  const enFlat = flatten(en as Tree);
  const hiFlat = flatten(hi as Tree);
  const keys = Object.keys(enFlat).filter(inScope);

  it("covers the new areas", () => {
    expect(keys.length).toBeGreaterThan(400);
  });

  it("has every key in both languages, and nothing extra in Hindi", () => {
    for (const key of keys) expect(hiFlat[key], key).toBeTruthy();
    expect(Object.keys(hiFlat).filter(inScope).sort()).toEqual([...keys].sort());
  });

  it("uses the same ICU arguments in both languages", () => {
    for (const key of keys) {
      expect(placeholders(hiFlat[key]!), key).toEqual(placeholders(enFlat[key]!));
    }
  });

  it("Hindi is actually Hindi (Devanagari) for sentences, not a copy of the English", () => {
    const sentences = keys.filter((k) => enFlat[k]!.length > 40);
    for (const key of sentences) {
      expect(/[ऀ-ॿ]/.test(hiFlat[key]!), key).toBe(true);
    }
  });

  it("never mentions a secret or a bank number in a message", () => {
    for (const key of keys) {
      expect(enFlat[key], key).not.toMatch(/\b\d{9,18}\b/);
    }
  });
});
