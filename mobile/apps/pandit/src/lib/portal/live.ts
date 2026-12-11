/**
 * Live-video join window (port of frontend/src/lib/live/window.ts): opens 15 min before the slot, closes 60 min after
 * it ends; the server decides, this only explains it. The mobile app has no LiveKit module installed, so joining
 * hands over to the web live page (`liveWebUrl`).
 */
import type { LiveInfo } from "../../api";

export type JoinWindow = { kind: "not-open"; msUntilOpen: number } | { kind: "open" } | { kind: "blocked" } | { kind: "closed" };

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
  if (opens !== null && nowMs < opens) return { kind: "not-open", msUntilOpen: opens - nowMs };
  return info.canJoin ? { kind: "open" } : { kind: "blocked" };
}

export function countdownParts(msLeft: number) {
  const total = Math.max(0, Math.ceil(msLeft / 1000));
  return { days: Math.floor(total / 86_400), hours: Math.floor((total % 86_400) / 3600), minutes: Math.floor((total % 3600) / 60), seconds: total % 60 };
}

/** "1d 02:03:04" / "12:03", locale-free digits. */
export function formatCountdownMs(msLeft: number): string {
  const { days, hours, minutes, seconds } = countdownParts(msLeft);
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = hours > 0 || days > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
}

export const JOINABLE_BOOKING_STATUSES = ["pandit_assigned", "pandit_en_route", "pandit_arrived", "in_progress"] as const;

/** The pandit job page offers the live card for an online booking in a joinable status (never once completed). */
export function showsLiveCard(args: { mode: string; status: string }): boolean {
  return args.mode === "online" && (JOINABLE_BOOKING_STATUSES as readonly string[]).includes(args.status);
}

/** Web pages the app hands over to for things that need a native module it does not have. `base` has no trailing slash. */
export function webUrl(base: string, locale: "hi" | "en", path: string): string {
  return `${base.replace(/\/+$/, "")}/${locale}${path.startsWith("/") ? path : `/${path}`}`;
}
export const liveWebPath = (bookingId: string) => `/pandit/jobs/${encodeURIComponent(bookingId)}/live`;
export const jobWebPath = (bookingId: string) => `/pandit/jobs/${encodeURIComponent(bookingId)}`;
