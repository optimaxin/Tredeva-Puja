import type { AddressesRepository } from '../../users/repositories/addresses.repository.js';
import type { BookingRecord } from '../repositories/records.js';

export const UNKNOWN_PLACE_OF_SUPPLY = 'Not available (treated as inter-state)';

/**
 * The customer's state for GST: the booking's address state; an online booking without an address uses the customer's
 * default (else first) address state; null when there is none (the supply is then inter-state, IGST).
 */
export async function customerStateOf(
  addresses: AddressesRepository,
  booking: BookingRecord,
): Promise<string | null> {
  if (booking.state) return booking.state;
  const all = await addresses.list(booking.customerId);
  return (all.find((a) => a.isDefault) ?? all[0])?.state ?? null;
}
