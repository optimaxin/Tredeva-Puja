import type { LinkedAccountStatus } from '../../../db/schema/temples.js';
import { routeNotConfigured } from '../errors.js';

export const ROUTE_PROVIDER = Symbol('ROUTE_PROVIDER');

/** Razorpay's own transfer states (`partially_reversed` and `created` are kept so nothing is lost in translation). */
export type RouteTransferStatus =
  'created' | 'pending' | 'processed' | 'failed' | 'reversed' | 'partially_reversed';

export interface RouteTransfer {
  transferId: string;
  /** The payment (or order) the transfer came from. */
  source: string;
  /** Linked account id `acc_...`. */
  recipient: string;
  amountPaise: number;
  amountReversedPaise: number;
  status: RouteTransferStatus;
  /** pending | on_hold | settled, when the provider says. */
  settlementStatus: string | null;
  errorCode: string | null;
  errorDescription: string | null;
}

export interface LinkedAccountInput {
  /** Our own id for the account (the temple id): Razorpay `reference_id`. */
  referenceId: string;
  legalBusinessName: string;
  /** Razorpay `business_type`: trust, society, ngo, ... (see the Route integration guide for the allowed list). */
  businessType: string;
  email: string;
  phone: string;
  contactName: string;
  /** Razorpay `profile.category` / `profile.subcategory`. */
  category: string;
  subcategory: string;
  registeredAddress: {
    street1: string;
    street2?: string;
    city: string;
    state: string;
    postalCode: string;
  };
  pan?: string;
  gst?: string;
}

export interface StakeholderInput {
  name: string;
  email: string;
  percentageOwnership?: number;
  phone?: string;
  pan?: string;
  director?: boolean;
  executive?: boolean;
}

export interface SettlementInput {
  /** The PLAIN account number. Handed to the provider and dropped: never stored, logged or returned by us. */
  accountNumber: string;
  ifsc: string;
  beneficiaryName: string;
}

export interface LinkedAccountSnapshot {
  accountId: string;
  /** Razorpay account `status` (`created` or `suspended`). */
  accountStatus: string;
  productId: string | null;
  /** Razorpay product `activation_status` (requested, needs_clarification, under_review, activated, suspended). */
  activationStatus: string | null;
  /** The status we mirror (`mapLinkedAccountStatus`). */
  status: LinkedAccountStatus;
  /** Open requirements (field references only), for the admin screen. */
  requirements: string[];
}

export interface ReversalResult {
  /** Null when nothing had to be done (the amount was already reversed). */
  reversalId: string | null;
  transferId: string;
  /** Total reversed on the transfer after this call. */
  amountReversedPaise: number;
  alreadyReversed: boolean;
}

/**
 * Razorpay Route (marketplace split) behind one interface. A SEPARATE interface from `PaymentProvider`: onboarding and
 * reversals are not payment operations, and Cashfree Easy Split (the documented fallback, not built) would implement
 * it differently. Amounts are integer paise. Implementations: `RazorpayRouteProvider`, `FakeRouteProvider` (dev/test only).
 *
 * The transfer itself is created by `PaymentProvider.createOrder({ transfers })`; this interface only onboards the
 * recipient and manages transfers afterwards.
 */
export interface RouteProvider {
  readonly name: 'razorpay' | 'fake';
  createLinkedAccount(input: LinkedAccountInput): Promise<{ accountId: string; status: string }>;
  addStakeholder(accountId: string, input: StakeholderInput): Promise<{ stakeholderId: string }>;
  /** Asks for the Route product on the account. The product id is needed for settlement and status. */
  requestRouteProduct(accountId: string): Promise<{ productId: string; activationStatus: string }>;
  /** Sets the settlement bank account (PATCH of the product) and accepts the provider's terms. */
  updateSettlement(
    accountId: string,
    productId: string,
    input: SettlementInput,
  ): Promise<{ activationStatus: string }>;
  fetchLinkedAccount(accountId: string, productId?: string | null): Promise<LinkedAccountSnapshot>;
  /** The transfers created for a captured payment. Empty until the provider creates them. */
  fetchTransfers(paymentId: string): Promise<RouteTransfer[]>;
  /**
   * Takes `amountPaise` back from the linked account. IDEMPOTENT by contract: the same `idempotencyKey` (or a transfer
   * that already shows the amount reversed) never reverses twice.
   */
  reverseTransfer(
    transferId: string,
    amountPaise: number,
    idempotencyKey: string,
  ): Promise<ReversalResult>;
}

/**
 * Provider status -> ours. The ACCOUNT being `suspended` wins; otherwise the Route product's `activation_status`
 * decides (the account object itself only says created/suspended). No product yet = `created`.
 */
export function mapLinkedAccountStatus(
  accountStatus: string | null | undefined,
  activationStatus: string | null | undefined,
): LinkedAccountStatus {
  if (accountStatus === 'suspended') return 'suspended';
  switch (activationStatus) {
    case 'activated':
      return 'activated';
    case 'under_review':
      return 'under_review';
    case 'needs_clarification':
      return 'needs_clarification';
    case 'suspended':
      return 'suspended';
    case 'rejected':
      return 'rejected';
    default:
      return 'created';
  }
}

/** Used when Razorpay is selected but its keys are missing (dev). Staging/prod validation refuses to boot that way. */
export class NotConfiguredRouteProvider implements RouteProvider {
  readonly name = 'razorpay' as const;
  createLinkedAccount(): Promise<never> {
    return Promise.reject(routeNotConfigured());
  }
  addStakeholder(): Promise<never> {
    return Promise.reject(routeNotConfigured());
  }
  requestRouteProduct(): Promise<never> {
    return Promise.reject(routeNotConfigured());
  }
  updateSettlement(): Promise<never> {
    return Promise.reject(routeNotConfigured());
  }
  fetchLinkedAccount(): Promise<never> {
    return Promise.reject(routeNotConfigured());
  }
  fetchTransfers(): Promise<never> {
    return Promise.reject(routeNotConfigured());
  }
  reverseTransfer(): Promise<never> {
    return Promise.reject(routeNotConfigured());
  }
}
