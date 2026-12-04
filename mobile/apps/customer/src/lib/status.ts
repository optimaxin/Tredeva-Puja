import type { BookingStatus } from "./types";

export const BOOKING_STATUSES: readonly BookingStatus[] = [
  "created", "payment_pending", "confirmed", "pandit_assigned", "pandit_en_route", "pandit_arrived",
  "in_progress", "completed", "reviewed", "cancelled", "refunded", "failed",
];

const TERMINAL: ReadonlySet<BookingStatus> = new Set(["reviewed", "cancelled", "refunded", "failed"]);
export const isTerminalStatus = (s: BookingStatus): boolean => TERMINAL.has(s);

export type StatusTone = "neutral" | "info" | "success" | "warning" | "error";
export const STATUS_TONE: Record<BookingStatus, StatusTone> = {
  created: "neutral", payment_pending: "warning", confirmed: "info", pandit_assigned: "info",
  pandit_en_route: "info", pandit_arrived: "info", in_progress: "info", completed: "success",
  reviewed: "success", cancelled: "neutral", refunded: "neutral", failed: "error",
};

const PAID: ReadonlySet<BookingStatus> = new Set([
  "confirmed", "pandit_assigned", "pandit_en_route", "pandit_arrived", "in_progress", "completed", "reviewed",
]);
export const isPaidStatus = (s: BookingStatus): boolean => PAID.has(s);

/** The happy-path milestones shown as a progress rail. */
export const PROGRESS_STEPS: readonly BookingStatus[] = [
  "confirmed", "pandit_assigned", "pandit_en_route", "pandit_arrived", "in_progress", "completed",
];

export interface ProgressStep {
  status: BookingStatus;
  state: "done" | "current" | "todo";
}

/** Progress rail: a booking that never got confirmed (or was cancelled/failed) shows nothing done. */
export function progressSteps(status: BookingStatus): ProgressStep[] {
  const finished = status === "completed" || status === "reviewed";
  const idx = PROGRESS_STEPS.indexOf(status);
  return PROGRESS_STEPS.map((s, i) => ({
    status: s,
    state: finished ? "done" : idx === -1 ? "todo" : i < idx ? "done" : i === idx ? "current" : "todo",
  }));
}

/** Door OTP and live tracking are relevant only in these statuses. */
export const showsDoorOtp = (s: BookingStatus): boolean =>
  s === "pandit_assigned" || s === "pandit_en_route" || s === "pandit_arrived";
export const canTrack = (s: BookingStatus): boolean => s === "pandit_en_route" || s === "pandit_arrived";

export const BOOKING_POLL_MS = 10_000;
