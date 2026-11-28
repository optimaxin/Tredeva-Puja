import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { BookingAccessService } from './booking-access.service.js';
import { ackError, InboundRegistry } from './inbound.js';
import { CLIENT_EVENT } from './realtime.constants.js';
import { bookingRoom } from './realtime-publisher.js';

const bookingIdPayload = z.strictObject({ bookingId: z.uuid() });
const LIMIT = { max: 60, windowMs: 60_000 };

/** `booking.join` / `booking.leave`: a stranger cannot enter `booking:<id>`, the answer is "not found". */
@Injectable()
export class BookingRooms implements OnModuleInit {
  constructor(
    private readonly registry: InboundRegistry,
    @Inject(BookingAccessService) private readonly access: BookingAccessService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      event: CLIENT_EVENT.bookingJoin,
      schema: bookingIdPayload,
      limit: LIMIT,
      handle: async (ctx, { bookingId }) => {
        const found = await this.access.resolve(ctx.user, bookingId);
        if (!found) return ackError('BOOKING_NOT_FOUND', 'Booking not found');
        await ctx.socket.join(bookingRoom(bookingId));
        return { ok: true, party: found.party };
      },
    });
    this.registry.register({
      event: CLIENT_EVENT.bookingLeave,
      schema: bookingIdPayload,
      limit: LIMIT,
      handle: async (ctx, { bookingId }) => {
        await ctx.socket.leave(bookingRoom(bookingId));
        return { ok: true };
      },
    });
  }
}
