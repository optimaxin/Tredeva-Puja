import type { CandidateSnapshotRow } from '../../db/schema/dispatch.js';
import { DEFAULT_RATING, DISPATCH_TOP_N, MAX_RATING, W_DISTANCE, W_LOAD, W_RATING } from './constants.js';

/** An eligible pandit as the candidate SQL returns it. */
export interface RawCandidate {
  panditId: string;
  userId: string;
  /** Km from the booking; null for online bookings (no radius). */
  distanceKm: number | null;
  /** Jobs assigned or done in the last 7 days (and upcoming): the load figure. */
  jobsLast7d: number;
  /** null until reviews exist: treated as DEFAULT_RATING. */
  rating: number | null;
}

export interface RankedCandidate extends CandidateSnapshotRow {
  userId: string;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
/** `1 - value/max`, or 1 when nothing differs (max 0): equal candidates do not separate on that term. */
const inverse = (value: number, max: number) => (max > 0 ? 1 - value / max : 1);

/**
 * Pure ranking (decision 2): `score = 0.5*(1 - distance/maxDistance) + 0.3*(rating/5) + 0.2*(1 - jobsLast7d/maxJobs)`.
 * `maxDistance` and `maxJobs` are the maxima over the candidate set, so the nearest / least loaded candidate scores 1
 * on that term. Online bookings (all distances null) get the full distance term for everyone. Ties are broken by the
 * lowest `jobsLast7d`, then by pandit id, so the order is total and deterministic. Returns at most `topN` (default 5).
 */
export function rankCandidates(candidates: RawCandidate[], topN: number = DISPATCH_TOP_N): RankedCandidate[] {
  if (candidates.length === 0) return [];
  const maxDistance = Math.max(0, ...candidates.map((c) => c.distanceKm ?? 0));
  const maxJobs = Math.max(0, ...candidates.map((c) => c.jobsLast7d));
  return candidates
    .map((c) => {
      const rating = c.rating ?? DEFAULT_RATING;
      const distanceTerm = c.distanceKm === null ? 1 : inverse(c.distanceKm, maxDistance);
      const score =
        W_DISTANCE * distanceTerm +
        W_RATING * (Math.min(Math.max(rating, 0), MAX_RATING) / MAX_RATING) +
        W_LOAD * inverse(c.jobsLast7d, maxJobs);
      return {
        panditId: c.panditId,
        userId: c.userId,
        score: round6(score),
        distanceKm: c.distanceKm === null ? null : round6(c.distanceKm),
        jobsLast7d: c.jobsLast7d,
        rating,
      };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.jobsLast7d - b.jobsLast7d ||
        (a.panditId < b.panditId ? -1 : a.panditId > b.panditId ? 1 : 0),
    )
    .slice(0, topN);
}
