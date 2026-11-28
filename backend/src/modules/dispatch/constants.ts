import type { BookingStatus } from '../../db/schema/bookings.js';

/** Offers go to the top N ranked candidates, one at a time (docs/PHASE6_CONTRACT.md, decisions 2 and 3). */
export const DISPATCH_TOP_N = 5;
/** How long a pandit has to accept (the delayed `dispatch.offer-timeout` job fires at this mark). */
export const OFFER_TTL_SECONDS = 60;
/** Dispatch starts when the slot is within this many hours (earlier bookings wait for a delayed `dispatch.start`). */
export const DISPATCH_WINDOW_HOURS = 24;
/** A pandit must be `is_online` only when the slot starts within this many minutes. */
export const ONLINE_REQUIRED_WITHIN_MINUTES = 120;
/** Neutral rating until reviews exist (a later phase): constant, so it never changes the order today. */
export const DEFAULT_RATING = 4.0;

/** Ranking weights: score = W_DISTANCE*(1 - d/maxD) + W_RATING*(rating/5) + W_LOAD*(1 - jobs/maxJobs). Sum to 1. */
export const W_DISTANCE = 0.5;
export const W_RATING = 0.3;
export const W_LOAD = 0.2;
export const MAX_RATING = 5;

/** Queue jobs (the offer-timeout job id is `offer-timeout:<offerId>`, per the contract). */
export const DISPATCH_JOB = {
  start: 'dispatch.start',
  offerTimeout: 'dispatch.offer-timeout',
  onConfirmed: 'dispatch.on-confirmed',
  onCancelled: 'dispatch.on-cancelled',
} as const;
export const offerTimeoutJobId = (offerId: string) => `offer-timeout:${offerId}`;
export const startJobId = (bookingId: string, atMs: number) => `dispatch-start:${bookingId}:${atMs}`;

/** Door OTP (decision 6). */
export const OTP_LENGTH = 4;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_LOCK_MINUTES = 15;
/** Extra Redis limit: this many tries per pandit per hour across bookings. */
export const OTP_PANDIT_MAX_PER_HOUR = 10;
export const OTP_PANDIT_WINDOW_SECONDS = 3600;
/** The customer sees the OTP only in these statuses. */
export const OTP_VISIBLE_STATUSES: readonly BookingStatus[] = [
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
];

/** Statuses in which the assigned pandit works the booking (job lists, lifecycle buttons). */
export const JOB_ACTIVE_STATUSES: readonly BookingStatus[] = [
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
];
/** Statuses that count as a job done or in the pandit's history for the 7 day load figure. */
export const JOB_LOAD_STATUSES: readonly BookingStatus[] = [
  ...JOB_ACTIVE_STATUSES,
  'completed',
  'reviewed',
];
/** The pandit sees the customer's address only while the job is live. */
export const ADDRESS_VISIBLE_STATUSES: readonly BookingStatus[] = JOB_ACTIVE_STATUSES;

export const JOBS_DEFAULT_LIMIT = 20;
export const JOBS_MAX_LIMIT = 50;
export const LOAD_WINDOW_DAYS = 7;
