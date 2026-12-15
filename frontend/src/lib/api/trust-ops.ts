/**
 * Trust v1 operations (Phase 9c): anomaly rules and run, mystery shops, penalties, and the pandit's
 * own penalties. Shapes follow backend/src/modules/trust (`dto/ops-schemas.ts`,
 * `trust-ops-admin.controller.ts`, `pandit-penalties.controller.ts`).
 */
import type { Page } from "./reviews";
import { createSender, enc, query, type ApiOptions } from "./send";

export const TRUST_KINDS = [
  "contact_sharing",
  "review_call",
  "anomaly",
  "mystery_shop",
] as const;
export type TrustKind = (typeof TRUST_KINDS)[number];

export interface TrustRules {
  rejectWindowDays: number;
  rejectMinOffers: number;
  rejectRatioBps: number;
  repeatMinCompleted: number;
  repeatWindowDays: number;
  repeatGapDays: number;
  penaltyWindowDays: number;
  penaltyStep1Paise: number;
  penaltyStep2Paise: number;
}
export interface TrustRulesView extends TrustRules {
  version: number;
  isPlaceholder: boolean;
  createdBy: string | null;
  createdAt: string;
}
export interface AnomalyRunResult {
  day: string;
  onlineRejecting: { found: number; created: number };
  repeatThenDrop: { found: number; created: number };
}

export type ShopStatus = "assigned" | "done" | "cancelled";
export const SHOP_STATUSES: readonly ShopStatus[] = ["assigned", "done", "cancelled"];
export type ShopOutcome = "pass" | "fail" | "inconclusive";
export const SHOP_OUTCOMES: readonly ShopOutcome[] = ["pass", "fail", "inconclusive"];
export interface MysteryShop {
  id: string;
  panditId: string;
  bookingId: string | null;
  shopperUserId: string;
  dueDate: string;
  checklist: string;
  status: ShopStatus;
  outcome: ShopOutcome | null;
  notes: string | null;
  completedAt: string | null;
  flagId: string | null;
  createdBy: string;
  createdAt: string;
}
export interface CreateShopInput {
  panditId: string;
  bookingId?: string;
  shopperUserId: string;
  dueDate: string;
  checklist: string;
}

export type PenaltyStatus = "proposed" | "approved" | "rejected";
export const PENALTY_STATUSES: readonly PenaltyStatus[] = [
  "proposed",
  "approved",
  "rejected",
];
export type PenaltyKind = "warning" | "suspension" | "deactivation";
export interface Penalty {
  id: string;
  panditId: string;
  flagId: string;
  proposedBy: string;
  reason: string;
  status: PenaltyStatus;
  proposedStep: number;
  step: number | null;
  kind: PenaltyKind | null;
  deductionPaise: number | null;
  rulesVersion: number | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  appliedAt: string | null;
  createdAt: string;
}
/** What the pandit sees: the reason and the outcome, never who proposed or approved. */
export interface PanditPenalty {
  id: string;
  kind: PenaltyKind;
  step: number;
  reason: string;
  deductionPaise: number;
  decidedAt: string;
}

export function createTrustOpsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const base = "/admin/trust";
  type Cur = { cursor?: string | null };
  return {
    rules: () => send<TrustRulesView>("GET", `${base}/rules`),
    saveRules: (input: TrustRules) =>
      send<TrustRulesView>("PUT", `${base}/rules`, { json: input }),
    runAnomalies: () =>
      send<AnomalyRunResult>("POST", `${base}/anomalies/run`, { json: {} }),
    shops: (
      params: { status?: ShopStatus; shopper?: string; pandit?: string } & Cur = {},
    ) => send<Page<MysteryShop>>("GET", `${base}/mystery-shops${query({ ...params })}`),
    createShop: (input: CreateShopInput) =>
      send<MysteryShop>("POST", `${base}/mystery-shops`, { json: input }),
    /** 403 NOT_YOUR_SHOP, 409 MYSTERY_SHOP_NOT_ASSIGNED. */
    shopOutcome: (id: string, input: { outcome: ShopOutcome; notes?: string }) =>
      send<MysteryShop>("POST", `${base}/mystery-shops/${enc(id)}/outcome`, {
        json: input,
      }),
    cancelShop: (id: string) =>
      send<MysteryShop>("POST", `${base}/mystery-shops/${enc(id)}/cancel`, { json: {} }),
    penalties: (params: { status?: PenaltyStatus; pandit?: string } & Cur = {}) =>
      send<Page<Penalty>>("GET", `${base}/penalties${query({ ...params })}`),
    /** Needs `payouts.manage`. 403 SELF_APPROVAL for the proposer, 409 PENALTY_NOT_PROPOSED. */
    decide: (id: string, input: { decision: "approve" | "reject"; note?: string }) =>
      send<Penalty>("POST", `${base}/penalties/${enc(id)}/decide`, { json: input }),
    /** From a REVIEWED flag. 409 FLAG_NOT_REVIEWED | FLAG_NOT_ABOUT_PANDIT | PENALTY_EXISTS. */
    propose: (flagId: string, reason: string) =>
      send<Penalty>("POST", `${base}/flags/${enc(flagId)}/penalty`, { json: { reason } }),
  };
}
export type TrustOpsApi = ReturnType<typeof createTrustOpsApi>;
export const trustOpsApi: TrustOpsApi = createTrustOpsApi();

export function createPanditPenaltiesApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    list: (params: { cursor?: string | null } = {}) =>
      send<Page<PanditPenalty>>(
        "GET",
        `/pandit/penalties${query({ cursor: params.cursor })}`,
      ),
  };
}
export type PanditPenaltiesApi = ReturnType<typeof createPanditPenaltiesApi>;
export const panditPenaltiesApi: PanditPenaltiesApi = createPanditPenaltiesApi();
