import { describe, expect, it } from "vitest";
import { API_ERROR_CODES } from "@/lib/api/identity";
import { PERMISSIONS, permissionMessageKey } from "@/lib/permissions";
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
const placeholders = (m: string): string[] =>
  [...new Set([...m.matchAll(/\{(\w+)(?:,|\})/g)].map((x) => x[1]!))].sort();

const NAMESPACES = [
  "library",
  "premium",
  "subscription",
  "liveVideo",
  "adminLibrary",
  "adminSubscriptions",
  "adminLive",
] as const;
const EXTRA = [
  "meta.adminLibrary",
  "meta.adminLibraryVideo",
  "meta.adminSubscriptions",
  "meta.adminSubscription",
  "meta.adminLiveSessions",
  "meta.adminLiveSession",
  "meta.accountSubscription",
  "meta.bookingLive",
  "meta.panditJobLive",
  "nav.library",
  "account.nav.subscription",
  "admin.nav.library",
  "admin.nav.subscriptions",
  "admin.nav.liveSessions",
  "permissions.groups.library",
  "permissions.items.library_manage",
  "permissions.items.subscriptions_manage",
];
const PHASE8_ERRORS = [
  "LIVE_NOT_OPEN",
  "LIVE_NOT_ONLINE_BOOKING",
  "LIVE_ALREADY_STARTED",
  "LIVE_NOT_CONFIGURED",
  "RECORDING_NOT_AVAILABLE",
  "VIDEO_NOT_FOUND",
  "VIDEO_NOT_READY",
  "PREMIUM_REQUIRED",
  "UPLOAD_TOO_LARGE",
  "UPLOAD_TYPE_UNSUPPORTED",
  "MARKERS_INVALID",
  "BOOKMARK_LIMIT",
  "LIBRARY_NOT_CONFIGURED",
  "PLAN_NOT_AVAILABLE",
  "SUBSCRIPTION_EXISTS",
  "SUBSCRIPTION_NOT_FOUND",
  "SUBSCRIPTIONS_NOT_CONFIGURED",
  "LIVE_RECORDING_DISABLED",
  "RECORDING_STORAGE_UNAVAILABLE",
  "LIVE_SESSION_NOT_FOUND",
];

const flatEn = flatten(en as unknown as Tree);
const flatHi = flatten(hi as unknown as Tree);
const owned = (key: string) =>
  NAMESPACES.some((n) => key === n || key.startsWith(`${n}.`)) ||
  EXTRA.some((p) => key === p || key.startsWith(`${p}.`)) ||
  PHASE8_ERRORS.some((c) => key === `identityErrors.${c}`);

describe("Phase 8 messages", () => {
  const keys = Object.keys(flatEn).filter(owned);

  it("has a substantial set of keys", () => {
    expect(keys.length).toBeGreaterThan(450);
  });

  it("every English key has a non-empty Hindi twin with the same placeholders, and vice versa", () => {
    for (const key of keys) {
      expect(flatHi[key], `hi is missing ${key}`).toBeTruthy();
      expect(placeholders(flatHi[key]!), key).toEqual(placeholders(flatEn[key]!));
    }
    for (const key of Object.keys(flatHi).filter(owned))
      expect(flatEn[key], `en is missing ${key}`).toBeTruthy();
  });

  it("Hindi strings are not just copies of the English", () => {
    const same = keys.filter(
      (k) => flatHi[k] === flatEn[k] && /[a-z]{4}/i.test(flatEn[k]!),
    );
    // Proper names and technical words may match (MP4, Razorpay, ...); prose must not.
    expect(same.filter((k) => flatEn[k]!.split(" ").length > 3)).toEqual([]);
  });

  it("every new API error code and both new permissions have messages", () => {
    for (const code of PHASE8_ERRORS) {
      expect(API_ERROR_CODES as readonly string[]).toContain(code);
      expect(flatEn[`identityErrors.${code}`]).toBeTruthy();
      expect(flatHi[`identityErrors.${code}`]).toBeTruthy();
    }
    for (const p of ["library.manage", "subscriptions.manage"] as const) {
      expect(PERMISSIONS).toContain(p);
      const k = permissionMessageKey(p);
      expect(flatEn[`permissions.items.${k}.label`]).toBeTruthy();
      expect(flatHi[`permissions.items.${k}.description`]).toBeTruthy();
    }
  });
});
