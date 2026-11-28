import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { PANDIT_DIRECTORY, type PanditDirectory } from './pandit-directory.js';

export type BookingParty = 'customer' | 'pandit' | 'admin';

export interface BookingAccess {
  booking: BookingRecord;
  party: BookingParty;
  /** The assigned pandit's USER id (null while unassigned). */
  panditUserId: string | null;
}

const isAdmin = (user: AuthUser): boolean =>
  user.roles.includes('admin') || user.roles.includes('super_admin');

/**
 * Who may see a booking's realtime surface (room, chat, tracking, calls): the customer who owns it, the pandit it is
 * assigned to, or an admin. Anyone else gets `null` and callers answer "not found", never "forbidden".
 */
@Injectable()
export class BookingAccessService {
  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(PANDIT_DIRECTORY) private readonly pandits: PanditDirectory,
  ) {}

  async resolve(user: AuthUser, bookingId: string): Promise<BookingAccess | null> {
    const booking = await this.bookings.findById(bookingId);
    if (!booking) return null;
    const panditUserId = booking.panditId ? await this.pandits.userIdOf(booking.panditId) : null;
    if (booking.customerId === user.id) return { booking, party: 'customer', panditUserId };
    if (panditUserId !== null && panditUserId === user.id && user.roles.includes('pandit')) {
      return { booking, party: 'pandit', panditUserId };
    }
    if (isAdmin(user)) return { booking, party: 'admin', panditUserId };
    return null;
  }

  /** Customer or assigned pandit only (admins excluded): chat, calls, tracking pings. */
  async resolveParticipant(user: AuthUser, bookingId: string): Promise<BookingAccess | null> {
    const access = await this.resolve(user, bookingId);
    return access && access.party !== 'admin' ? access : null;
  }
}
