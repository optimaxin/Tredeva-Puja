import type { Role } from '../../db/schema/enums.js';

export const ACCOUNT_DELETION_REPOSITORY = Symbol('ACCOUNT_DELETION_REPOSITORY');

/** What still ties the account to money or a live service. Any non-zero count blocks deletion. */
export interface DeletionBlockers {
  /** Paid bookings not yet completed (customer side) or jobs the pandit is on (pandit side). */
  activeBookings: number;
  /** An open (not cancelled/completed/expired) subscription: it would keep charging. */
  openSubscriptions: number;
  /** Pandit money not yet settled: held/payable/batched/failed earnings, in-flight payouts, open deductions. */
  pendingPayouts: number;
}

export const hasBlockers = (b: DeletionBlockers): boolean =>
  b.activeBookings > 0 || b.openSubscriptions > 0 || b.pendingPayouts > 0;

export interface AccountState {
  firebaseUid: string;
  roles: Role[];
  deletedAt: Date | null;
}

export interface AnonymiseResult {
  /** The Firebase uid the user had BEFORE the row was tombstoned (to delete the identity). */
  firebaseUid: string;
  /** KYC objects whose rows were deleted: remove them from private storage (best effort). */
  storagePaths: string[];
}

/** Thrown by `anonymise` when the blockers appear between the service's check and the locked recount. */
export class DeletionBlockedError extends Error {
  constructor(readonly blockers: DeletionBlockers) {
    super('account deletion blocked');
  }
}

export interface AccountDeletionRepository {
  findState(userId: string): Promise<AccountState | null>;
  findBlockers(userId: string): Promise<DeletionBlockers>;
  /**
   * One transaction: lock the user, recount blockers (throws DeletionBlockedError), then scrub. The `users` row is kept
   * (bookings, ledger and payout rows reference it and are retained for legal reasons) with every identifier removed:
   * name, email, phone, photo, firebase uid (tombstoned to `deleted:<id>`), roles. Addresses, family members, push
   * tokens and in-app notifications are deleted. A pandit's KYC documents, bank account, profile PII and availability are
   * deleted/scrubbed and the profile is set to `deactivated`. Append-only tables (ledger, bookings, audit) are untouched.
   */
  anonymise(userId: string, now: Date): Promise<AnonymiseResult>;
}
