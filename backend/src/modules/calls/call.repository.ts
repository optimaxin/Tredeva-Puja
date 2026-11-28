import type { ActorRole, BookingStatus } from '../../db/schema/bookings.js';

export const CALL_REPOSITORY = Symbol('CALL_REPOSITORY');

export interface CallIssuance {
  bookingId: string;
  userId: string;
  party: Extract<ActorRole, 'customer' | 'pandit'>;
  status: BookingStatus;
  issuedAt: Date;
  expiresAt: Date;
}

export interface CallRepository {
  /**
   * Writes the `call_sessions` row and, for the FIRST call of the booking only, a `booking_events` row
   * (`call_started`; unique per booking through its idempotency key), in one transaction. Returns whether it was the first.
   */
  recordIssuance(call: CallIssuance): Promise<{ firstCall: boolean }>;
}
