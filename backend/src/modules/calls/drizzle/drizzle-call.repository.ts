import { Injectable } from '@nestjs/common';
import { DbService } from '../../../db/db.module.js';
import { bookingEvents } from '../../../db/schema/bookings.js';
import { callSessions } from '../../../db/schema/realtime.js';
import type { CallIssuance, CallRepository } from '../call.repository.js';

export const CALL_STARTED_EVENT = 'call_started';

@Injectable()
export class DrizzleCallRepository implements CallRepository {
  constructor(private readonly dbService: DbService) {}

  recordIssuance(c: CallIssuance): Promise<{ firstCall: boolean }> {
    return this.dbService.client.transaction(async (tx) => {
      await tx.insert(callSessions).values({
        bookingId: c.bookingId,
        userId: c.userId,
        issuedAt: c.issuedAt,
        expiresAt: c.expiresAt,
      });
      const first = await tx
        .insert(bookingEvents)
        .values({
          bookingId: c.bookingId,
          fromStatus: c.status,
          toStatus: c.status,
          event: CALL_STARTED_EVENT,
          actorUserId: c.userId,
          actorRole: c.party,
          idempotencyKey: CALL_STARTED_EVENT,
        })
        .onConflictDoNothing()
        .returning({ id: bookingEvents.id });
      return { firstCall: first.length > 0 };
    });
  }
}
