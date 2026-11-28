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

const PHASE6 = [
  "live",
  "jobs",
  "notifications",
  "admin.dispatch",
  "admin.trust",
  "meta.panditJobs",
  "meta.panditJob",
  "meta.panditNotifications",
  "meta.accountNotifications",
  "meta.adminDispatch",
  "meta.adminTrust",
  "permissions.items.dispatch_manage",
  "permissions.items.trust_review",
  "identityErrors.OFFER_EXPIRED",
  "identityErrors.OTP_LOCKED",
  "identityErrors.CALL_NOT_ALLOWED",
];
const inScope = (key: string) => PHASE6.some((p) => key === p || key.startsWith(`${p}.`));

describe("Phase 6 copy", () => {
  const en6 = Object.entries(flatten(en as Tree)).filter(([k]) => inScope(k));
  const hiFlat = flatten(hi as Tree);

  it("exists in both languages for every key", () => {
    expect(en6.length).toBeGreaterThan(200);
    const missing = en6.map(([k]) => k).filter((k) => !(k in hiFlat));
    expect(missing).toEqual([]);
  });

  it("is never empty and Hindi is not left in English", () => {
    for (const [key, value] of en6) {
      expect(value.trim(), key).not.toBe("");
      expect(hiFlat[key]!.trim(), key).not.toBe("");
      if (/[A-Za-z]{4,}/.test(value) && !/^[\W\d_]*$/.test(value)) {
        expect(hiFlat[key], key).not.toBe(value);
      }
    }
  });

  it("uses the same placeholders in English and Hindi", () => {
    for (const [key, value] of en6) {
      expect(placeholders(hiFlat[key]!), key).toEqual(placeholders(value));
    }
  });

  it("has a message for every new API error code", () => {
    const flatEn = flatten(en as Tree);
    for (const code of [
      "OFFER_NOT_FOUND",
      "OFFER_EXPIRED",
      "OFFER_TAKEN",
      "JOB_NOT_FOUND",
      "OTP_INVALID",
      "OTP_LOCKED",
      "OTP_RATE_LIMITED",
      "PANDIT_NOT_APPROVED",
      "TRACKING_NOT_ACTIVE",
      "CHAT_CLOSED",
      "CHAT_RATE_LIMITED",
      "CALL_NOT_ALLOWED",
      "CALLS_NOT_CONFIGURED",
      "FLAG_NOT_FOUND",
      "DISPATCH_NOT_AVAILABLE",
    ]) {
      expect(flatEn[`identityErrors.${code}`], code).toBeTruthy();
    }
  });
});
