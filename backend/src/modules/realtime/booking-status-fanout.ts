import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { TransitionObservers, type TransitionNotice } from '../bookings/transition-observers.js';
import { PANDIT_DIRECTORY, type PanditDirectory } from './pandit-directory.js';
import { SERVER_EVENT } from './realtime.constants.js';
import { RealtimeGateway } from './realtime.gateway.js';
import { bookingRoom, userRoom } from './realtime-publisher.js';

/**
 * Publishes `booking.status { bookingId, status, at }` after EVERY committed booking transition (via the post-commit
 * observer hook of BookingTransitions: state-machine semantics are untouched) to `booking:<id>` and to both parties'
 * `user:` rooms. A pandit who is un-assigned or whose booking was cancelled is also taken out of the booking room, so
 * a stale socket cannot keep listening to a job it no longer has.
 */
@Injectable()
export class BookingStatusFanout implements OnModuleInit {
  constructor(
    private readonly observers: TransitionObservers,
    private readonly gateway: RealtimeGateway,
    @Inject(PANDIT_DIRECTORY) private readonly pandits: PanditDirectory,
  ) {}

  onModuleInit(): void {
    this.observers.register((n) => this.onTransition(n));
  }

  private async onTransition(n: TransitionNotice): Promise<void> {
    const current = n.after.panditId ? await this.pandits.userIdOf(n.after.panditId) : null;
    const previous = n.before.panditId ? await this.pandits.userIdOf(n.before.panditId) : null;
    const rooms = [bookingRoom(n.bookingId), userRoom(n.after.customerId)];
    for (const id of new Set([current, previous])) if (id) rooms.push(userRoom(id));
    this.gateway.emitToRooms(rooms, SERVER_EVENT.bookingStatus, {
      bookingId: n.bookingId,
      status: n.to,
      at: n.at.toISOString(),
    });
    const lostJob = previous && (previous !== current || n.to === 'cancelled');
    if (lostJob) this.gateway.removeUserFromBooking(previous, n.bookingId);
  }
}
