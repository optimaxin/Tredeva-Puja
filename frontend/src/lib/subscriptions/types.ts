/**
 * Phase 8 subscription types (docs/PHASE8_CONTRACT.md decisions 11-13, "Endpoints > Subscriptions").
 * The contract gives the endpoint list and the `plans` row; every other shape here is ASSUMED
 * until slice 8c lands. Money is integer paise.
 */

export type PlanPeriod = "monthly" | "yearly";
export type PlanCode = "premium_monthly" | "premium_yearly";
export const PLAN_CODES: readonly PlanCode[] = ["premium_monthly", "premium_yearly"];

/** GET /subscriptions/plans (contract). */
export interface Plan {
  code: string;
  period: PlanPeriod;
  amountPaise: number;
  currency: string;
  perks: string[];
}

/** ASSUMED: Razorpay's subscription statuses (decision 12 lists the webhook events). */
export type SubscriptionStatus =
  | "created"
  | "authenticated"
  | "active"
  | "pending"
  | "halted"
  | "cancelled"
  | "completed"
  | "paused";

export interface SubscriptionView {
  id: string;
  planCode: string;
  period?: PlanPeriod;
  amountPaise?: number;
  status: SubscriptionStatus;
  /** ISO. The paid period is honoured until here, also after cancelling. */
  currentPeriodEnd: string | null;
  /** True once a cancel at cycle end was requested. */
  cancelAtCycleEnd?: boolean;
  startedAt?: string | null;
  cancelledAt?: string | null;
}

/** GET /subscriptions/me (contract: `{ premium, subscription?, source, currentPeriodEnd? }`). */
export interface MySubscription {
  premium: boolean;
  subscription?: SubscriptionView;
  source: "subscription" | "grant" | null;
  currentPeriodEnd?: string;
}

/**
 * What Checkout's success callback hands back (Razorpay subscription mode). Only a hint: it is sent
 * to POST /subscriptions/:id/verify, which checks the signature over `payment_id|subscription_id`
 * and answers the real state; the page still waits for the webhook-driven state (poll).
 */
export interface CheckoutPayment {
  razorpayPaymentId: string;
  razorpaySubscriptionId: string;
  razorpaySignature: string;
}

/** POST /subscriptions (contract). Needs a verified phone and an `Idempotency-Key` header (8c). */
export interface CreatedSubscription {
  subscriptionId: string;
  providerSubscriptionId: string;
  keyId: string;
}

/** GET /subscriptions/me/charges rows. ASSUMED. */
export interface SubscriptionCharge {
  id: string;
  amountPaise: number;
  currency: string;
  status: "captured" | "failed" | "refunded" | "pending" | string;
  paidAt: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
}
export interface ChargeList {
  items: SubscriptionCharge[];
}

// ---------------------------------------------------------------------------------------
// Admin (8c). ASSUMED.
// ---------------------------------------------------------------------------------------

export interface AdminSubscriptionRow {
  id: string;
  userId: string;
  userName?: string | null;
  planCode: string;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  createdAt: string;
}
export interface AdminSubscriptionPage {
  items: AdminSubscriptionRow[];
  nextCursor: string | null;
}
export interface AdminSubscriptionDetail extends AdminSubscriptionRow {
  providerSubscriptionId: string | null;
  cancelAtCycleEnd: boolean;
  cancelledAt: string | null;
  charges: SubscriptionCharge[];
  grants?: PremiumGrant[];
}
/** GET /admin/subscriptions/plans rows (8c report). ASSUMED field names. */
export interface AdminPlanRow {
  code: string;
  period: PlanPeriod;
  amountPaise: number;
  razorpayPlanId: string | null;
}

export interface PremiumGrant {
  id: string;
  userId: string;
  until: string;
  reason: string;
  grantedBy?: string | null;
  createdAt?: string;
}
/** POST /admin/subscriptions/plans/sync. ASSUMED: the plans after the sync. */
export interface PlanSyncAnswer {
  plans: { code: string; razorpayPlanId: string | null; synced: boolean }[];
}
