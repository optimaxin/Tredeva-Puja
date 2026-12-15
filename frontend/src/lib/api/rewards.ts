/**
 * Rewards (Phase 9d): loyalty ledger, referrals, pandit milestones and the admin console. Shapes
 * follow backend/src/modules/rewards (`rewards.controller.ts`, `loyalty.service.ts`,
 * `milestones.service.ts`, `rewards-admin.service.ts`, `dto/schemas.ts`).
 */
import type { Page } from "./reviews";
import { createSender, enc, query, type ApiOptions } from "./send";

export interface LoyaltyEntry {
  id: string;
  points: number;
  reason: string;
  refType: string;
  createdAt: string;
}
export interface MyLoyalty extends Page<LoyaltyEntry> {
  balance: number;
}
export interface MyReferral {
  code: string;
  shareText: string;
  rewardPoints: number;
  stats: { total: number; rewarded: number; pointsEarned: number };
  /** Whether this user already used somebody's code (never whose). */
  referredByMe: boolean;
}

export interface TierView {
  id: string;
  threshold: number;
  nameEn: string;
  nameHi: string;
  bonusPaise: number;
  perksEn: string;
  perksHi: string;
}
export interface AchievedTier extends TierView {
  achievedAt: string;
  bonusStatus: string | null;
}
export interface PanditRewards {
  completedBookings: number;
  currentTier: TierView | null;
  nextTier: TierView | null;
  remainingToNext: number;
  progressPercent: number;
  achieved: AchievedTier[];
  tiers: TierView[];
}

export interface AdminTier extends TierView {
  isActive: boolean;
}
export type TierPatch = Partial<Omit<AdminTier, "id">>;
export interface LoyaltyConfigVersion {
  version: number;
  paisePerPoint: number;
  referralPoints: number;
  isActive: boolean;
  isPlaceholder: boolean;
  createdAt: string;
}
export interface LoyaltyConfigAnswer {
  active: LoyaltyConfigVersion | null;
  isPlaceholder: boolean;
  versions: LoyaltyConfigVersion[];
}
export interface AdminReferral {
  id: string;
  referrerId: string;
  refereeId: string;
  status: "pending" | "rewarded";
  appliedAt: string;
  rewardedAt: string | null;
  rewardedBookingId: string | null;
}
export interface UserLedgerEntry extends LoyaltyEntry {
  refId: string;
  note: string | null;
  actorUserId: string | null;
}
export interface UserLedger extends Page<UserLedgerEntry> {
  userId: string;
  balance: number;
}

export function createRewardsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    loyalty: (params: { cursor?: string | null } = {}) =>
      send<MyLoyalty>("GET", `/me/loyalty${query({ cursor: params.cursor })}`),
    referral: () => send<MyReferral>("GET", "/me/referral"),
    /** Needs a verified phone. 404 REFERRAL_CODE_INVALID, 400 REFERRAL_SELF, 409 REFERRAL_*. */
    applyReferral: (code: string) =>
      send<{ status: "pending"; rewardPoints: number }>("POST", "/me/referral/apply", {
        json: { code: code.trim() },
      }),
    panditRewards: () => send<PanditRewards>("GET", "/pandit/rewards"),
  };
}
export type RewardsApi = ReturnType<typeof createRewardsApi>;
export const rewardsApi: RewardsApi = createRewardsApi();

export function createAdminRewardsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const base = "/admin/rewards";
  return {
    tiers: () => send<AdminTier[]>("GET", `${base}/tiers`),
    /** 409 TIER_THRESHOLD_TAKEN. */
    updateTier: (id: string, patch: TierPatch) =>
      send<AdminTier>("PATCH", `${base}/tiers/${enc(id)}`, { json: patch }),
    config: () => send<LoyaltyConfigAnswer>("GET", `${base}/config`),
    saveConfig: (input: { paisePerPoint: number; referralPoints: number }) =>
      send<LoyaltyConfigVersion>("POST", `${base}/config`, { json: input }),
    referrals: (
      params: {
        status?: "pending" | "rewarded";
        userId?: string;
        cursor?: string | null;
      } = {},
    ) => send<Page<AdminReferral>>("GET", `${base}/referrals${query({ ...params })}`),
    /** Needs an Idempotency-Key. 409 INSUFFICIENT_POINTS, 404 USER_NOT_FOUND. */
    adjust: (
      input: { userId: string; points: number; reason: string },
      idempotencyKey: string,
    ) =>
      send<{ applied: boolean; balance: number }>(
        "POST",
        `${base}/loyalty/adjust`,
        { json: input },
        { "Idempotency-Key": idempotencyKey },
      ),
    userLedger: (userId: string, params: { cursor?: string | null } = {}) =>
      send<UserLedger>(
        "GET",
        `${base}/loyalty/${enc(userId)}${query({ cursor: params.cursor })}`,
      ),
  };
}
export type AdminRewardsApi = ReturnType<typeof createAdminRewardsApi>;
export const adminRewardsApi: AdminRewardsApi = createAdminRewardsApi();
