import type { TrackingSummary, TrackingSummaryRepository } from '../tracking-summary.repository.js';

export class InMemoryTrackingSummaryRepository implements TrackingSummaryRepository {
  readonly rows = new Map<string, TrackingSummary>();

  insertOnce(s: TrackingSummary): Promise<boolean> {
    if (this.rows.has(s.bookingId)) return Promise.resolve(false);
    this.rows.set(s.bookingId, { ...s });
    return Promise.resolve(true);
  }

  find(bookingId: string): Promise<TrackingSummary | null> {
    return Promise.resolve(this.rows.get(bookingId) ?? null);
  }
}
