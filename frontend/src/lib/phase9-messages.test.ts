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
  "phase9",
  "reviews",
  "loyalty",
  "referral",
  "samagriKit",
  "panditEarnings",
  "panditRewards",
  "panditPenalties",
  "kitScan",
  "verify",
  "adminReviews",
  "adminReviewCalls",
  "adminPayouts",
  "adminTrustOps",
  "adminRewards",
  "adminSamagri",
];
const EXTRA = [
  "meta.accountReview",
  "meta.accountLoyalty",
  "meta.accountReferral",
  "meta.panditEarnings",
  "meta.panditRewards",
  "meta.panditPenalties",
  "meta.panditKitScan",
  "meta.verify",
  "meta.adminReviews",
  "meta.adminReviewCalls",
  "meta.adminPayouts",
  "meta.adminRewards",
  "meta.adminSamagri",
  "account.nav.loyalty",
  "account.nav.referral",
  "pandit.nav.earnings",
  "pandit.nav.rewards",
  "pandit.nav.penalties",
  "admin.nav.reviews",
  "admin.nav.reviewCalls",
  "admin.nav.payouts",
  "admin.nav.rewards",
  "admin.nav.samagri",
  "admin.trust.kind",
  "admin.trust.penalty",
  "jobs.detail.kit",
  "permissions.groups.operations",
  "permissions.items.reviews_manage",
  "permissions.items.payouts_manage",
  "permissions.items.rewards_manage",
  "permissions.items.samagri_manage",
];
const PHASE9_ERRORS = [
  "REVIEW_NOT_FOUND",
  "REVIEW_NOT_ALLOWED",
  "REVIEW_WINDOW_CLOSED",
  "REVIEW_EXISTS",
  "REVIEW_CALL_NOT_FOUND",
  "REVIEW_CALL_NOT_PENDING",
  "REVIEW_CALL_NOT_IN_PROGRESS",
  "REVIEW_CALL_NOT_YOURS",
  "PAYOUT_NOT_FOUND",
  "PAYOUT_BATCH_NOT_FOUND",
  "DEDUCTION_NOT_FOUND",
  "NOTHING_TO_PAY",
  "BATCH_NOT_DRAFT",
  "PAYOUT_NOT_RETRYABLE",
  "DEDUCTION_NOT_OPEN",
  "PAYOUTS_NOT_CONFIGURED",
  "PENALTY_NOT_FOUND",
  "MYSTERY_SHOP_NOT_FOUND",
  "SELF_APPROVAL",
  "FLAG_NOT_REVIEWED",
  "FLAG_NOT_ABOUT_PANDIT",
  "PENALTY_EXISTS",
  "PENALTY_NOT_PROPOSED",
  "MYSTERY_SHOP_NOT_ASSIGNED",
  "NOT_YOUR_SHOP",
  "SHOPPER_NOT_FOUND",
  "REFERRAL_CODE_INVALID",
  "REFERRAL_SELF",
  "REFERRAL_ALREADY_APPLIED",
  "REFERRAL_WINDOW_CLOSED",
  "REFERRAL_NOT_ELIGIBLE",
  "PANDIT_PROFILE_NOT_FOUND",
  "TIER_NOT_FOUND",
  "TIER_THRESHOLD_TAKEN",
  "INSUFFICIENT_POINTS",
  "KIT_SIGNING_NOT_CONFIGURED",
  "KIT_NOT_FOUND",
  "KIT_SKU_TAKEN",
  "KIT_NOT_ACTIVE",
  "PICKUP_POINT_NOT_FOUND",
  "PICKUP_POINT_INACTIVE",
  "PUJA_TYPE_NOT_FOUND",
  "INSUFFICIENT_STOCK",
  "KIT_UNIT_NOT_FOUND",
  "KIT_UNIT_NOT_VOIDABLE",
  "KIT_INVALID",
  "KIT_ALREADY_TAKEN",
  "KIT_MISMATCH",
  "BOOKING_HAS_KIT",
  "BOOKING_NOT_SCANNABLE",
];

const flatEn = flatten(en as unknown as Tree);
const flatHi = flatten(hi as unknown as Tree);
const owned = (key: string) =>
  NAMESPACES.some((n) => key === n || key.startsWith(`${n}.`)) ||
  EXTRA.some((p) => key === p || key.startsWith(`${p}.`)) ||
  PHASE9_ERRORS.some((c) => key === `identityErrors.${c}`);

describe("Phase 9 messages", () => {
  const keys = Object.keys(flatEn).filter(owned);

  it("has a substantial set of keys", () => {
    expect(keys.length).toBeGreaterThan(700);
  });

  it("every English key has a non-empty Hindi twin with the same placeholders, and vice versa", () => {
    for (const key of keys) {
      expect(flatHi[key], `hi is missing ${key}`).toBeTruthy();
      expect(flatEn[key], `en is empty ${key}`).toBeTruthy();
      expect(placeholders(flatHi[key]!), key).toEqual(placeholders(flatEn[key]!));
    }
    for (const key of Object.keys(flatHi).filter(owned))
      expect(flatEn[key], `en is missing ${key}`).toBeTruthy();
  });

  it("Hindi prose is not a copy of the English", () => {
    const same = keys.filter(
      (k) => flatHi[k] === flatEn[k] && /[a-z]{4}/i.test(flatEn[k]!),
    );
    expect(same.filter((k) => flatEn[k]!.split(" ").length > 3)).toEqual([]);
  });

  it("every new API error code and the four new permissions have messages", () => {
    for (const code of PHASE9_ERRORS) {
      expect(API_ERROR_CODES as readonly string[]).toContain(code);
      expect(flatEn[`identityErrors.${code}`]).toBeTruthy();
      expect(flatHi[`identityErrors.${code}`]).toBeTruthy();
    }
    for (const p of [
      "reviews.manage",
      "payouts.manage",
      "rewards.manage",
      "samagri.manage",
    ] as const) {
      expect(PERMISSIONS).toContain(p);
      const k = permissionMessageKey(p);
      expect(flatEn[`permissions.items.${k}.label`]).toBeTruthy();
      expect(flatHi[`permissions.items.${k}.description`]).toBeTruthy();
    }
  });

  it("carries the review tag catalogue in both languages", () => {
    for (const tag of ["punctual", "late", "shared_contact", "asked_extra_money"]) {
      expect(flatEn[`adminReviews.tags.${tag}`]).toBeTruthy();
      expect(flatHi[`adminReviews.tags.${tag}`]).toBeTruthy();
    }
  });
});
