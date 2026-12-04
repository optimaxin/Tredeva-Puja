/** Phase 9 cross-slice port. Owner: 9d (rewards) provides the implementation; 9a (reviews) and referrals consume it. */
export const LOYALTY_PORT = Symbol('LOYALTY_PORT');

export interface LoyaltyCreditInput {
  userId: string;
  /** Positive integer points. */
  points: number;
  reason:
    'review' | 'booking_completed' | 'referral_referrer' | 'referral_referee' | 'admin_adjustment';
  refType: 'review' | 'booking' | 'referral' | 'admin';
  refId: string;
}

export interface LoyaltyPort {
  /** Idempotent on (reason, refType, refId): a repeat returns `{ applied: false }` and writes nothing. */
  credit(input: LoyaltyCreditInput): Promise<{ applied: boolean }>;
}
