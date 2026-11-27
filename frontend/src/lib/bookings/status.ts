import type { BookingStatus } from "@/lib/api/bookings";

/** Every booking status, in lifecycle order (docs/PHASE5_CONTRACT.md decision 4). */
export const BOOKING_STATUSES = [
  "created",
  "payment_pending",
  "confirmed",
  "pandit_assigned",
  "pandit_en_route",
  "pandit_arrived",
  "in_progress",
  "completed",
  "reviewed",
  "cancelled",
  "refunded",
  "failed",
] as const satisfies readonly BookingStatus[];

export const isBookingStatus = (value: unknown): value is BookingStatus =>
  typeof value === "string" && (BOOKING_STATUSES as readonly string[]).includes(value);

/** Nothing more will happen to the booking: polling stops. */
const TERMINAL: ReadonlySet<BookingStatus> = new Set([
  "reviewed",
  "cancelled",
  "refunded",
  "failed",
]);
export const isTerminalStatus = (status: BookingStatus): boolean => TERMINAL.has(status);

export type StatusTone = "neutral" | "info" | "success" | "warning" | "error";

/** Badge colour per status. Warning = waiting on someone, error = money not taken or lost. */
export const STATUS_TONE: Record<BookingStatus, StatusTone> = {
  created: "neutral",
  payment_pending: "warning",
  confirmed: "info",
  pandit_assigned: "info",
  pandit_en_route: "info",
  pandit_arrived: "info",
  in_progress: "info",
  completed: "success",
  reviewed: "success",
  cancelled: "neutral",
  refunded: "neutral",
  failed: "error",
};

/** Maps a tone to the shared Badge variant. */
export const TONE_BADGE = {
  neutral: "neutral",
  info: "gold",
  success: "success",
  warning: "warning",
  error: "error",
} as const satisfies Record<StatusTone, string>;

export const badgeVariantFor = (status: BookingStatus) => TONE_BADGE[STATUS_TONE[status]];

/** Statuses an admin can cancel from (an assigned pandit can still be released). */
const ADMIN_CANCELLABLE: ReadonlySet<BookingStatus> = new Set([
  "payment_pending",
  "confirmed",
  "pandit_assigned",
  "pandit_en_route",
  "pandit_arrived",
]);
export const adminCanCancel = (status: BookingStatus): boolean =>
  ADMIN_CANCELLABLE.has(status);

/** Only a `confirmed` booking can be given a pandit in Phase 5 (contract). */
export const adminCanAssign = (status: BookingStatus): boolean => status === "confirmed";

/** Poll while the tab is visible and the booking can still change (Phase 5 live status). */
export const BOOKING_POLL_MS = 10_000;
