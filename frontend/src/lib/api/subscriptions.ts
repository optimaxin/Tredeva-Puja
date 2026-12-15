/**
 * Subscriptions API (Phase 8c, docs/PHASE8_CONTRACT.md "Endpoints > Subscriptions"). Plans are
 * public; the rest needs sign-in. Shapes: lib/subscriptions/types.ts (ASSUMED parts flagged).
 */
import type {
  AdminPlanRow,
  AdminSubscriptionDetail,
  CheckoutPayment,
  AdminSubscriptionPage,
  ChargeList,
  CreatedSubscription,
  MySubscription,
  Plan,
  PlanSyncAnswer,
  PremiumGrant,
  SubscriptionStatus,
  SubscriptionView,
} from "@/lib/subscriptions/types";
import { createSender, enc, query, type ApiOptions } from "./send";

export function createSubscriptionsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    /** ASSUMED to answer a bare array (contract: `[{ code, period, ... }]`); `{ items }` is tolerated. */
    plans: async (): Promise<Plan[]> => {
      const r = await send<Plan[] | { items: Plan[] }>("GET", "/subscriptions/plans");
      return Array.isArray(r) ? r : r.items;
    },
    me: () => send<MySubscription>("GET", "/subscriptions/me"),
    /** Needs a verified phone (PHONE_NOT_VERIFIED) and a REQUIRED Idempotency-Key. */
    subscribe: (planCode: string, idempotencyKey: string) =>
      send<CreatedSubscription>(
        "POST",
        "/subscriptions",
        { json: { planCode } },
        { "Idempotency-Key": idempotencyKey },
      ),
    /**
     * Checks the Checkout signature (payment_id|subscription_id) and answers the real state. A hint
     * only. ASSUMED body `{ razorpayPaymentId, razorpaySubscriptionId, razorpaySignature }`.
     */
    verify: (id: string, payment: CheckoutPayment) =>
      send<SubscriptionView>("POST", `/subscriptions/${enc(id)}/verify`, {
        json: payment,
      }),
    cancel: (id: string, atCycleEnd = true) =>
      send<MySubscription["subscription"]>("POST", `/subscriptions/${enc(id)}/cancel`, {
        json: { atCycleEnd },
      }),
    charges: () => send<ChargeList>("GET", "/subscriptions/me/charges"),
  };
}
export type SubscriptionsApi = ReturnType<typeof createSubscriptionsApi>;
export const subscriptionsApi: SubscriptionsApi = createSubscriptionsApi();

export function createAdminSubscriptionsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    syncPlans: () =>
      send<PlanSyncAnswer>("POST", "/admin/subscriptions/plans/sync", { json: {} }),
    list: (
      params: {
        status?: SubscriptionStatus;
        userId?: string;
        cursor?: string | null;
      } = {},
    ) => send<AdminSubscriptionPage>("GET", `/admin/subscriptions${query(params)}`),
    get: (id: string) =>
      send<AdminSubscriptionDetail>("GET", `/admin/subscriptions/${enc(id)}`),
    cancel: (id: string, atCycleEnd = true) =>
      send<AdminSubscriptionDetail>("POST", `/admin/subscriptions/${enc(id)}/cancel`, {
        json: { atCycleEnd },
      }),
    grant: (input: { userId: string; until: string; reason: string }) =>
      send<PremiumGrant>("POST", "/admin/premium-grants", { json: input }),
    revokeGrant: (id: string) => send<void>("DELETE", `/admin/premium-grants/${enc(id)}`),
    /** ASSUMED to answer `{ items }` (a bare array is tolerated). */
    grants: async (): Promise<PremiumGrant[]> => {
      const r = await send<PremiumGrant[] | { items: PremiumGrant[] }>(
        "GET",
        "/admin/premium-grants",
      );
      return Array.isArray(r) ? r : r.items;
    },
    /** The plan rows with their Razorpay sync state. ASSUMED `{ items }` or a bare array. */
    plans: async (): Promise<AdminPlanRow[]> => {
      const r = await send<AdminPlanRow[] | { items: AdminPlanRow[] }>(
        "GET",
        "/admin/subscriptions/plans",
      );
      return Array.isArray(r) ? r : r.items;
    },
  };
}
export type AdminSubscriptionsApi = ReturnType<typeof createAdminSubscriptionsApi>;
export const adminSubscriptionsApi: AdminSubscriptionsApi = createAdminSubscriptionsApi();
