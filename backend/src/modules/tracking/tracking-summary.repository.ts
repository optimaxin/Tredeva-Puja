export const TRACKING_SUMMARY_REPOSITORY = Symbol('TRACKING_SUMMARY_REPOSITORY');

export interface TrackingSummary {
  bookingId: string;
  distanceM: number;
  durationS: number;
  pingCount: number;
  startedAt: Date;
  endedAt: Date;
}

/** The only trace of live tracking in Postgres: one row per booking, no coordinates. */
export interface TrackingSummaryRepository {
  /** Inserts the row; an existing row for the booking is left as is (returns false). */
  insertOnce(summary: TrackingSummary): Promise<boolean>;
  find(bookingId: string): Promise<TrackingSummary | null>;
}
