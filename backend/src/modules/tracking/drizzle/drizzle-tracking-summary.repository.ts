import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { bookingTrackingSummary } from '../../../db/schema/realtime.js';
import type { TrackingSummary, TrackingSummaryRepository } from '../tracking-summary.repository.js';

@Injectable()
export class DrizzleTrackingSummaryRepository implements TrackingSummaryRepository {
  constructor(private readonly dbService: DbService) {}

  async insertOnce(s: TrackingSummary): Promise<boolean> {
    const rows = await this.dbService.client
      .insert(bookingTrackingSummary)
      .values(s)
      .onConflictDoNothing()
      .returning({ id: bookingTrackingSummary.bookingId });
    return rows.length > 0;
  }

  async find(bookingId: string): Promise<TrackingSummary | null> {
    const [row] = await this.dbService.client
      .select()
      .from(bookingTrackingSummary)
      .where(eq(bookingTrackingSummary.bookingId, bookingId));
    return row ?? null;
  }
}
