import type { MaskedCallStatus } from '../../../db/schema/masked-calls.js';

export const MASKED_CALL_REPOSITORY = Symbol('MASKED_CALL_REPOSITORY');

export interface MaskedCallRecord {
  id: string;
  bookingId: string;
  initiatorUserId: string;
  initiatorParty: 'customer' | 'pandit';
  provider: 'exotel';
  providerCallId: string | null;
  status: MaskedCallStatus;
  durationSeconds: number | null;
  failureReason: string | null;
  requestedAt: Date;
  updatedAt: Date;
  endedAt: Date | null;
}

export const TERMINAL_STATUSES: readonly MaskedCallStatus[] = [
  'completed',
  'failed',
  'busy',
  'no_answer',
  'canceled',
];

export interface MaskedCallRepository {
  create(input: {
    bookingId: string;
    initiatorUserId: string;
    initiatorParty: 'customer' | 'pandit';
    provider: 'exotel';
    now: Date;
  }): Promise<MaskedCallRecord>;
  /** True when this booking has a call that is `requested` or `in_progress` and was requested at or after `since`. */
  hasInFlight(bookingId: string, since: Date): Promise<boolean>;
  setProviderCallId(id: string, providerCallId: string, now: Date): Promise<void>;
  markFailed(id: string, reason: string, now: Date): Promise<void>;
  /**
   * Applies a provider status to the row found by our id or the provider's call id. A terminal row is never changed, so a
   * replayed or reordered callback is harmless. Returns the row after the update, or null when none matches.
   */
  applyStatus(input: {
    id: string | null;
    providerCallId: string | null;
    status: MaskedCallStatus;
    durationSeconds: number | null;
    now: Date;
  }): Promise<MaskedCallRecord | null>;
}
