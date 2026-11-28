/** Pure helpers for the pandit jobs screens (offers countdown, OTP entry, schedule). */
import type { BookingStatus } from "@/lib/api/bookings";
import type { JobDetail, Offer } from "@/lib/api/pandit-jobs";

/** Each offer is open for 60 s (docs/PHASE6_CONTRACT.md decision 3). */
export const OFFER_WINDOW_SECONDS = 60;

/** Whole seconds left until `expiresAt`, never below 0 (an unparsable date counts as expired). */
export function secondsLeft(expiresAt: string, now: Date): number {
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.ceil((end - now.getTime()) / 1000));
}

/** "0:42", "12:05". */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Share of the 60 s window still left, 0..1 (the countdown bar). */
export const offerFraction = (seconds: number): number =>
  Math.min(1, Math.max(0, seconds / OFFER_WINDOW_SECONDS));

export const isOfferLive = (offer: Offer, now: Date): boolean =>
  offer.status === "offered" && secondsLeft(offer.expiresAt, now) > 0;

/** Adds an offer (a socket event can repeat what the list already has). */
export function addOffer(offers: readonly Offer[], offer: Offer): Offer[] {
  if (offer.status !== "offered") return offers.filter((o) => o.id !== offer.id);
  return offers.some((o) => o.id === offer.id)
    ? offers.map((o) => (o.id === offer.id ? offer : o))
    : [...offers, offer].sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
}

export const OTP_LENGTH = 4;

/** Keeps digits only, at most four (the input may receive pasted text or non-Latin digits). */
export const otpDigits = (value: string): string =>
  value.replace(/\D/g, "").slice(0, OTP_LENGTH);

export const isCompleteOtp = (value: string): boolean =>
  new RegExp(`^\\d{${OTP_LENGTH}}$`).test(value);

/** The statuses in which a job is "live" for the pandit (tracking, chat and OTP entry apply). */
export const TRACKING_JOB_STATUSES: readonly BookingStatus[] = [
  "pandit_en_route",
  "pandit_arrived",
];

/** Location sharing runs only while travelling or at the door (also enforced by the server). */
export const shouldTrack = (job: Pick<JobDetail, "status" | "mode">): boolean =>
  job.mode === "offline" && TRACKING_JOB_STATUSES.includes(job.status);

/** The next lifecycle action the job offers, in order. */
export type JobStep = "depart" | "arrive" | "start" | "complete" | null;
export function nextStep(
  job: Pick<JobDetail, "canDepart" | "canArrive" | "canStart" | "canComplete">,
): JobStep {
  if (job.canDepart) return "depart";
  if (job.canArrive) return "arrive";
  if (job.canStart) return "start";
  if (job.canComplete) return "complete";
  return null;
}

/** Google Maps directions link for a pandit with coordinates (opens in a new tab, no API key). */
export function directionsUrl(lat: number | null, lng: number | null): string | null {
  if (lat === null || lng === null) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}
