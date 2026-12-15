/**
 * Payouts (Phase 9b): the pandit's earnings and the admin payout console. Shapes follow
 * backend/src/modules/payouts (`pandit-earnings.controller.ts`, `payouts-admin.controller.ts`,
 * `payouts.service.ts`). All money is integer paise.
 */
import type { Page } from "./reviews";
import { createSender, enc, query, type ApiOptions } from "./send";

export type EarningKind = "earning" | "bonus";
export type EarningStatus =
  "held" | "payable" | "batched" | "paid" | "failed" | "cancelled";
export const EARNING_STATUSES: readonly EarningStatus[] = [
  "held",
  "payable",
  "batched",
  "paid",
  "failed",
  "cancelled",
];
export type BatchStatus = "draft" | "approved" | "completed" | "cancelled";
export const BATCH_STATUSES: readonly BatchStatus[] = [
  "draft",
  "approved",
  "completed",
  "cancelled",
];
export type PayoutStatus =
  | "scheduled"
  | "sending"
  | "queued"
  | "processing"
  | "processed"
  | "failed"
  | "reversed"
  | "cancelled";
export const PAYOUT_STATUSES: readonly PayoutStatus[] = [
  "scheduled",
  "sending",
  "queued",
  "processing",
  "processed",
  "failed",
  "reversed",
  "cancelled",
];
export type DeductionStatus = "open" | "recovered" | "waived";
export const DEDUCTION_STATUSES: readonly DeductionStatus[] = [
  "open",
  "recovered",
  "waived",
];

/** `GET /pandit/earnings` items (no customer data). */
export interface PanditEarningItem {
  id: string;
  bookingCode: string | null;
  pujaName: string | null;
  kind: EarningKind;
  amountPaise: number;
  status: EarningStatus;
  payableAt: string;
  createdAt: string;
}
export interface PanditEarnings extends Page<PanditEarningItem> {
  pendingPaise: number;
  paidPaise: number;
  deductionsOpenPaise: number;
  nextBatchAt: string;
}
export interface PanditPayoutItem {
  id: string;
  grossPaise: number;
  deductedPaise: number;
  netPaise: number;
  status: PayoutStatus;
  /** Only once processed. */
  utr: string | null;
  createdAt: string;
}

export interface PayoutConfigData {
  panditShareBps: number;
  holdHours: number;
  minPayoutPaise: number;
  bonus: null;
}
export interface PayoutConfigVersion {
  version: number;
  isActive: boolean;
  isPlaceholder: boolean;
  data: PayoutConfigData;
  createdAt: string;
  note: string | null;
}
export interface PayoutConfigAnswer {
  active: PayoutConfigVersion;
  isPlaceholder: boolean;
  versions: PayoutConfigVersion[];
  defaults: PayoutConfigData;
}
export interface PayoutConfigInput {
  panditShareBps: number;
  holdHours: number;
  minPayoutPaise: number;
  note?: string;
}

export interface PayoutBatch {
  id: string;
  batchKey: string;
  status: BatchStatus;
  payoutCount: number;
  totalNetPaise: number;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
}
export interface Payout {
  id: string;
  batchId: string;
  panditId: string;
  bankAccountId: string | null;
  grossPaise: number;
  deductedPaise: number;
  netPaise: number;
  status: PayoutStatus;
  provider: "fake" | "razorpay" | "none";
  providerPayoutId: string | null;
  utr: string | null;
  failureReason: string | null;
  keySeq: number;
  sendTries: number;
  ledgered: boolean;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface BatchDetail extends PayoutBatch {
  payouts: Payout[];
}
export interface AdminEarning {
  id: string;
  panditId: string;
  bookingId: string | null;
  bookingCode: string | null;
  pujaName: string | null;
  kind: EarningKind;
  status: EarningStatus;
  configVersion: number | null;
  taxablePaise: number | null;
  shareBps: number | null;
  amountPaise: number;
  payableAt: string;
  payoutId: string | null;
  createdAt: string;
}
export interface Deduction {
  id: string;
  panditId: string;
  amountPaise: number;
  recoveredPaise: number;
  reason: string;
  refType: string;
  refId: string;
  status: DeductionStatus;
  waivedBy: string | null;
  waiveReason: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface LedgerEntry {
  id: number;
  entryGroup: string;
  account: string;
  debitPaise: number;
  creditPaise: number;
  refType: string;
  refId: string;
  createdAt: string;
}
export interface LedgerBalance {
  accounts: {
    account: string;
    debitPaise: number;
    creditPaise: number;
    balancePaise: number;
  }[];
  totalDebitPaise: number;
  totalCreditPaise: number;
  balanced: boolean;
}

export function createPanditEarningsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    earnings: (params: { cursor?: string | null } = {}) =>
      send<PanditEarnings>("GET", `/pandit/earnings${query({ cursor: params.cursor })}`),
    payouts: (params: { cursor?: string | null } = {}) =>
      send<Page<PanditPayoutItem>>(
        "GET",
        `/pandit/earnings/payouts${query({ cursor: params.cursor })}`,
      ),
  };
}
export type PanditEarningsApi = ReturnType<typeof createPanditEarningsApi>;
export const panditEarningsApi: PanditEarningsApi = createPanditEarningsApi();

export function createAdminPayoutsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const base = "/admin/payouts";
  type Cur = { cursor?: string | null };
  return {
    config: () => send<PayoutConfigAnswer>("GET", `${base}/config`),
    saveConfig: (input: PayoutConfigInput) =>
      send<PayoutConfigVersion>("PUT", `${base}/config`, { json: input }),
    batches: (params: { status?: BatchStatus } & Cur = {}) =>
      send<Page<PayoutBatch>>("GET", `${base}/batches${query({ ...params })}`),
    /** 409 NOTHING_TO_PAY when nobody qualifies. */
    buildBatch: () => send<PayoutBatch>("POST", `${base}/batches`, { json: {} }),
    batch: (id: string) => send<BatchDetail>("GET", `${base}/batches/${enc(id)}`),
    /** Money moves only now. 409 BATCH_NOT_DRAFT. */
    approve: (id: string) =>
      send<BatchDetail>("POST", `${base}/batches/${enc(id)}/approve`, { json: {} }),
    cancel: (id: string, reason?: string) =>
      send<BatchDetail>("POST", `${base}/batches/${enc(id)}/cancel`, {
        json: reason?.trim() ? { reason: reason.trim() } : {},
      }),
    payouts: (
      params: { status?: PayoutStatus; panditId?: string; batchId?: string } & Cur = {},
    ) => send<Page<Payout>>("GET", `${base}/payouts${query({ ...params })}`),
    retry: (id: string) =>
      send<Payout>("POST", `${base}/payouts/${enc(id)}/retry`, { json: {} }),
    earnings: (
      params: {
        status?: EarningStatus;
        kind?: EarningKind;
        panditId?: string;
      } & Cur = {},
    ) => send<Page<AdminEarning>>("GET", `${base}/earnings${query({ ...params })}`),
    deductions: (params: { status?: DeductionStatus; panditId?: string } & Cur = {}) =>
      send<Page<Deduction>>("GET", `${base}/deductions${query({ ...params })}`),
    waive: (id: string, reason: string) =>
      send<Deduction>("POST", `${base}/deductions/${enc(id)}/waive`, {
        json: { reason },
      }),
    ledger: (params: { account?: string; refId?: string } & Cur = {}) =>
      send<Page<LedgerEntry>>("GET", `${base}/ledger${query({ ...params })}`),
    ledgerBalance: () => send<LedgerBalance>("GET", `${base}/ledger/balance`),
  };
}
export type AdminPayoutsApi = ReturnType<typeof createAdminPayoutsApi>;
export const adminPayoutsApi: AdminPayoutsApi = createAdminPayoutsApi();
