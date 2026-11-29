import type {
  SubscriptionChargeStatus,
  SubscriptionPeriod,
  SubscriptionProviderName,
  SubscriptionStatus,
} from '../../../db/schema/subscriptions.js';
import type { AuditBuilder } from '../../bookings/repositories/bookings.repository.js';
import type { OutboxDraft, TxAudit } from '../../bookings/repositories/records.js';

export const SUBSCRIPTIONS_REPOSITORY = Symbol('SUBSCRIPTIONS_REPOSITORY');
export type { AuditBuilder, OutboxDraft, TxAudit };

export interface PlanRecord {
  id: string;
  code: string;
  name: string;
  period: SubscriptionPeriod;
  amountPaise: number;
  currency: 'INR';
  totalCount: number;
  razorpayPlanId: string | null;
  syncedAt: Date | null;
  isActive: boolean;
  sort: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubscriptionRecord {
  id: string;
  userId: string;
  planId: string;
  provider: SubscriptionProviderName;
  providerSubscriptionId: string;
  status: SubscriptionStatus;
  totalCount: number;
  paidCount: number;
  remainingCount: number | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  chargeAt: Date | null;
  startedAt: Date | null;
  endedAt: Date | null;
  expireBy: Date | null;
  cancelAtCycleEnd: boolean;
  cancelRequestedAt: Date | null;
  cancelledBy: string | null;
  lastEventAt: Date | null;
  lastSyncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewSubscription {
  userId: string;
  planId: string;
  provider: SubscriptionProviderName;
  providerSubscriptionId: string;
  status: SubscriptionStatus;
  totalCount: number;
  paidCount: number;
  remainingCount: number | null;
  expireBy: Date | null;
}

/** The columns a state change may touch (the state machine in `subscription-state.ts` builds one). */
export type SubscriptionPatch = Partial<
  Pick<
    SubscriptionRecord,
    | 'status'
    | 'paidCount'
    | 'remainingCount'
    | 'currentPeriodStart'
    | 'currentPeriodEnd'
    | 'chargeAt'
    | 'startedAt'
    | 'endedAt'
    | 'cancelAtCycleEnd'
    | 'cancelRequestedAt'
    | 'cancelledBy'
    | 'lastEventAt'
    | 'lastSyncedAt'
  >
>;

export interface ChargeRecord {
  id: string;
  subscriptionId: string;
  userId: string;
  providerPaymentId: string;
  amountPaise: number;
  currency: 'INR';
  status: SubscriptionChargeStatus;
  method: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  paidAt: Date;
  providerEventId: string | null;
  receiptEmailedAt: Date | null;
  createdAt: Date;
}
export type NewCharge = Omit<ChargeRecord, 'id' | 'createdAt' | 'receiptEmailedAt'>;

export interface GrantRecord {
  id: string;
  userId: string;
  grantedUntil: Date;
  reason: string;
  grantedBy: string;
  revokedAt: Date | null;
  revokedBy: string | null;
  createdAt: Date;
}
export type NewGrant = Pick<GrantRecord, 'userId' | 'grantedUntil' | 'reason'>;

export interface WebhookEventRow {
  eventId: string;
  eventType: string;
  providerSubscriptionId: string | null;
  eventCreatedAt: Date | null;
  receivedAt: Date;
  processedAt: Date | null;
  outcome: string | null;
  attempts: number;
  lastError: string | null;
}

export interface AdminListQuery {
  status?: SubscriptionStatus;
  userId?: string;
  planCode?: string;
  after?: { at: string; id: string };
  limit: number;
}

export interface ChargeListQuery {
  after?: { at: string; id: string };
  limit: number;
}

/**
 * Persistence of subscriptions (plans, subscriptions, charges, webhook dedupe, complimentary grants). The Drizzle
 * implementation mirrors the in-memory one used by tests. Every admin write takes an audit builder and commits the audit row
 * in the SAME transaction as the change.
 */
export interface SubscriptionsRepository {
  /** Rows to `outbox` (receipt e-mails, ...), outside a state change. */
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;

  // ----------------------------------------------------------- plans
  listPlans(opts?: { activeOnly?: boolean }): Promise<PlanRecord[]>;
  findPlanByCode(code: string): Promise<PlanRecord | null>;
  findPlanById(id: string): Promise<PlanRecord | null>;
  /**
   * Records the Razorpay plan id of a plan that had none (guarded: a plan that is already synced is left alone).
   * `'already_synced'` when it had one; null when the plan does not exist.
   */
  markPlanSynced(
    id: string,
    razorpayPlanId: string,
    at: Date,
    actorId: string,
    audit: AuditBuilder<PlanRecord>,
  ): Promise<PlanRecord | 'already_synced' | null>;

  // ----------------------------------------------------------- subscriptions
  /** `'open_exists'`: the unique partial index (one non-terminal subscription per user) refused it. */
  createSubscription(input: NewSubscription): Promise<SubscriptionRecord | 'open_exists'>;
  findSubscription(id: string): Promise<SubscriptionRecord | null>;
  findOwnedSubscription(userId: string, id: string): Promise<SubscriptionRecord | null>;
  findByProviderId(providerSubscriptionId: string): Promise<SubscriptionRecord | null>;
  /** The user's non-terminal subscription, if any. */
  findOpenForUser(userId: string): Promise<SubscriptionRecord | null>;
  /** Newest first. */
  listForUser(userId: string, limit: number): Promise<SubscriptionRecord[]>;
  listForAdmin(q: AdminListQuery): Promise<SubscriptionRecord[]>;
  /** Non-terminal subscriptions not synced since `before` (reconcile candidates), oldest first. */
  listStaleOpen(before: Date, limit: number): Promise<SubscriptionRecord[]>;
  /**
   * Reads the row under a row lock, lets `decide` turn it into a patch (null = nothing to write) and writes the patch (and
   * the audit row, when given) in one transaction. Null when the row does not exist. The pure state machine runs inside
   * `decide`, so two concurrent events for one subscription are applied one after the other, never interleaved.
   */
  mutate(
    id: string,
    decide: (current: SubscriptionRecord) => SubscriptionPatch | null,
    audit?: { actorId: string; build: AuditBuilder<SubscriptionRecord> },
  ): Promise<{ before: SubscriptionRecord; after: SubscriptionRecord } | null>;

  // ----------------------------------------------------------- charges
  /** Idempotent on the provider payment id; the outbox rows are written only when the charge is new, in the same transaction. */
  insertCharge(
    input: NewCharge,
    outbox: (chargeId: string) => OutboxDraft[],
  ): Promise<{ charge: ChargeRecord; inserted: boolean }>;
  findCharge(id: string): Promise<ChargeRecord | null>;
  /** Newest first (keyset on `(paid_at, id)`). */
  listChargesForUser(userId: string, q: ChargeListQuery): Promise<ChargeRecord[]>;
  listChargesForSubscription(subscriptionId: string, limit: number): Promise<ChargeRecord[]>;
  markReceiptEmailed(id: string, at: Date): Promise<void>;
  /** Captured charges created between `from` and `before` whose receipt e-mail was never recorded. */
  listChargesWithoutReceipt(from: Date, before: Date, limit: number): Promise<ChargeRecord[]>;

  // ----------------------------------------------------------- webhook dedupe
  /**
   * Claims the provider event id. `claimed` is false when this event was already PROCESSED (a redelivery: do nothing);
   * a row that exists but was never finished (a failed first try) is claimed again.
   */
  claimWebhookEvent(input: {
    eventId: string;
    eventType: string;
    providerSubscriptionId: string | null;
    eventCreatedAt: Date | null;
  }): Promise<{ claimed: boolean }>;
  finishWebhookEvent(eventId: string, outcome: string, at: Date): Promise<void>;
  failWebhookEvent(eventId: string, error: string): Promise<void>;
  findWebhookEvent(eventId: string): Promise<WebhookEventRow | null>;

  // ----------------------------------------------------------- complimentary grants
  createGrant(
    input: NewGrant,
    actorId: string,
    audit: AuditBuilder<GrantRecord>,
  ): Promise<GrantRecord>;
  findGrant(id: string): Promise<GrantRecord | null>;
  /** `'already_revoked'` when it was revoked before; null when it does not exist. */
  revokeGrant(
    id: string,
    at: Date,
    actorId: string,
    audit: AuditBuilder<GrantRecord>,
  ): Promise<GrantRecord | 'already_revoked' | null>;
  /** Not revoked and `granted_until > now`, longest first. */
  listActiveGrants(userId: string, now: Date): Promise<GrantRecord[]>;
  /** Newest first, revoked ones included. */
  listGrants(opts: { userId?: string; limit: number }): Promise<GrantRecord[]>;
}
