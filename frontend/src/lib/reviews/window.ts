import type { BookingDetail } from "@/lib/api/bookings";
import { REVIEW_WINDOW_DAYS } from "@/lib/api/reviews";

const DAY_MS = 86_400_000;

/** When the booking became `completed` (from its events), or null. */
export function completedAt(booking: Pick<BookingDetail, "events">): Date | null {
  const e = [...booking.events].reverse().find((x) => x.toStatus === "completed");
  if (!e) return null;
  const d = new Date(e.at);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The moment the review window closes, or null when the booking never completed. */
export function reviewClosesAt(booking: Pick<BookingDetail, "events">): Date | null {
  const done = completedAt(booking);
  return done ? new Date(done.getTime() + REVIEW_WINDOW_DAYS * DAY_MS) : null;
}

export type ReviewPrompt = "write" | "view" | "closed" | "none";

/**
 * What the booking page should offer: write a review (completed and inside the 14 day window),
 * view it (already reviewed), or nothing. The API decides for real (REVIEW_WINDOW_CLOSED).
 */
export function reviewPromptFor(
  booking: Pick<BookingDetail, "status" | "events">,
  now: Date,
): ReviewPrompt {
  if (booking.status === "reviewed") return "view";
  if (booking.status !== "completed") return "none";
  const closes = reviewClosesAt(booking);
  if (closes && closes.getTime() < now.getTime()) return "closed";
  return "write";
}
