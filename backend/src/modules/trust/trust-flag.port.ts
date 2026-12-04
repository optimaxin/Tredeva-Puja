/** Phase 9 cross-slice port. Owner: 9c (trust) provides it; 9a (review calls) consumes it. */
export const TRUST_FLAG_PORT = Symbol('TRUST_FLAG_PORT');

export interface RaiseFlagInput {
  kind: 'review_call' | 'anomaly' | 'mystery_shop';
  /** The user the flag is about (a pandit's user id for pandit-side flags). */
  userId: string;
  bookingId: string | null;
  severity: 'normal' | 'high';
  evidence: Record<string, unknown>;
  /** Idempotency: the same (kind, dedupeKey) never creates a second flag. */
  dedupeKey: string;
}

export interface TrustFlagPort {
  raise(input: RaiseFlagInput): Promise<{ created: boolean; flagId: string }>;
}
