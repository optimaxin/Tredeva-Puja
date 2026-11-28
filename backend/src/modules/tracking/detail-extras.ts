import { Inject, Injectable, Optional } from '@nestjs/common';
import type {
  BookingDetailExtras,
  BookingDetailExtrasView,
} from '../bookings/booking-detail-extras.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { callAllowed } from '../calls/call-window.js';
import { chatWindow } from '../chat/chat-window.js';
import { TrackingService } from './tracking.service.js';

/** The 6b fields of `BookingDetail`, computed from pure window rules plus the Redis tracking snapshot. */
@Injectable()
export class RealtimeDetailExtras implements BookingDetailExtras {
  private readonly clock: Clock;

  constructor(
    private readonly tracking: TrackingService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async extras(b: BookingRecord): Promise<BookingDetailExtrasView> {
    const now = this.clock();
    const snap = await this.tracking.snapshot(b);
    return {
      chatOpen: chatWindow(b, now).open,
      callAvailable: callAllowed(b, now),
      tracking: snap && {
        enabled: snap.enabled,
        lastPoint: snap.lastPoint && { ...snap.lastPoint, ts: new Date(snap.lastPoint.ts).toISOString() },
        etaMinutes: snap.etaMinutes,
      },
    };
  }
}
