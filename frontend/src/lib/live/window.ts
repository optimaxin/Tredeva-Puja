/**
 * The join window as the page shows it (decision 2: opens 15 min before the slot, closes 60 min
 * after it ends; the server decides, this only explains it to the viewer).
 */
import type { LiveInfo } from "./types";

export type JoinWindow =
  | { kind: "not-open"; msUntilOpen: number }
  | { kind: "open" }
  /** Inside the window but the booking is not in a joinable status yet (e.g. pandit not assigned). */
  | { kind: "blocked" }
  | { kind: "closed" };

const ms = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

export function joinWindow(info: LiveInfo, nowMs: number): JoinWindow {
  if (info.state === "ended" || info.state === "failed") return { kind: "closed" };
  const closes = ms(info.closesAt);
  if (closes !== null && nowMs >= closes) return { kind: "closed" };
  const opens = ms(info.opensAt);
  if (opens !== null && nowMs < opens)
    return { kind: "not-open", msUntilOpen: opens - nowMs };
  return info.canJoin ? { kind: "open" } : { kind: "blocked" };
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

export function countdownParts(msLeft: number): CountdownParts {
  const total = Math.max(0, Math.ceil(msLeft / 1000));
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

/** "1d 02:03:04" / "12:03" style, locale-free digits. */
export function formatCountdown(msLeft: number): string {
  const { days, hours, minutes, seconds } = countdownParts(msLeft);
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock =
    hours > 0 || days > 0
      ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
      : `${pad(minutes)}:${pad(seconds)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
}

/** The booking statuses that allow a token (decision 2). */
export const JOINABLE_BOOKING_STATUSES = [
  "pandit_assigned",
  "pandit_en_route",
  "pandit_arrived",
  "in_progress",
] as const;

/**
 * Whether the booking page should offer the live-video card: an online booking in a joinable
 * status, or any online booking that may have a recording to show afterwards.
 */
export function showsLiveCard(args: { mode: string; status: string }): boolean {
  if (args.mode !== "online") return false;
  return (
    (JOINABLE_BOOKING_STATUSES as readonly string[]).includes(args.status) ||
    args.status === "completed"
  );
}
