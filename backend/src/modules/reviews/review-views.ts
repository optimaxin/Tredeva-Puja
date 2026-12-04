import type { ReviewRecord, RatingStatsRecord } from './reviews.repository.js';

export interface ReviewView {
  id: string;
  bookingId: string;
  rating: number;
  tags: string[];
  text: string | null;
  status: string;
  createdAt: string;
}
export const toReviewView = (r: ReviewRecord): ReviewView => ({
  id: r.id,
  bookingId: r.bookingId,
  rating: r.rating,
  tags: r.tags,
  text: r.text,
  status: r.status,
  createdAt: r.createdAt.toISOString(),
});

export interface StatsView {
  count: number;
  /** One decimal place, 0 when there are no reviews. */
  average: number;
  /** Index 0 = one star. */
  stars: number[];
}
export const toStatsView = (s: RatingStatsRecord): StatsView => ({
  count: s.reviewCount,
  average: s.reviewCount === 0 ? 0 : Math.round((s.ratingSum / s.reviewCount) * 10) / 10,
  stars: [...s.stars],
});

/** First word of a display name, nothing else (the public page never shows more of a customer). */
export const firstName = (name: string | null | undefined): string | null => {
  const w = name?.trim().split(/\s+/)[0];
  return w ? w : null;
};
