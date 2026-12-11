/**
 * Booking-detail view logic ported from frontend/src/components/bookings/booking-detail.tsx, lib/reviews/window.ts,
 * lib/live/window.ts, components/bookings/live/{door-otp-card,tracking-panel}.tsx and lib/temples/stream.ts.
 */
import type { BookingDetail, BookingEvent, BookingStatus } from "./types";
import type { LiveInfo, TempleBookingView } from "./types-account";
import { CANCEL_REASON_MAX, REVIEW_WINDOW_DAYS } from "./types-account";

const DAY_MS = 86_400_000;
const OPEN_REFUND = new Set(["requested", "pending_approval", "approved", "processing"]);

/**
 * Which refund banner a booking needs: none unless it is closed (cancelled, failed or still pending after a capture
 * that could not confirm it) and a refund is on its way. A booking that never reached `confirmed` was refunded because
 * the payment could not confirm it.
 */
export function refundBannerFor(booking: Pick<BookingDetail, "status" | "refunds" | "events">): "not-confirmed" | "cancelled" | null {
  const closed = ["cancelled", "failed", "payment_pending"].includes(booking.status);
  if (!closed || !booking.refunds?.some((r) => OPEN_REFUND.has(r.status))) return null;
  const confirmed = booking.events.some((e) => e.toStatus === "confirmed");
  if (confirmed) return booking.status === "payment_pending" ? null : "cancelled";
  return "not-confirmed";
}

/** The chat is shown while open, and stays readable (closed) after a completed puja. */
export const showChat = (b: Pick<BookingDetail, "chatOpen" | "pandit" | "status">): boolean =>
  b.chatOpen || (b.pandit !== null && ["completed", "reviewed"].includes(b.status));

/** The only statuses in which the customer may be shown the door OTP. */
export const DOOR_OTP_STATUSES: readonly BookingStatus[] = ["pandit_assigned", "pandit_en_route", "pandit_arrived"];
export const showDoorOtp = (status: BookingStatus, otp: string | null | undefined): boolean =>
  typeof otp === "string" && otp !== "" && DOOR_OTP_STATUSES.includes(status);

export const TRACKING_STATUSES: readonly BookingStatus[] = ["pandit_en_route", "pandit_arrived"];
export const showTracking = (status: BookingStatus, tracking: unknown): boolean => TRACKING_STATUSES.includes(status) && tracking != null;

/** Timeline: oldest first, the latest entry is the current state (web BookingTimeline). */
export function timelineOldestFirst(events: readonly BookingEvent[]): BookingEvent[] {
  return [...events].sort((a, b) => a.at.localeCompare(b.at));
}
const OWN_EVENT_LABELS = new Set(["refund_rejected", "refund_completed"]);
export function timelineLabelKey(e: Pick<BookingEvent, "event" | "toStatus">, knownStatuses: readonly string[]): string | null {
  if (OWN_EVENT_LABELS.has(e.event)) return `booking.timelineEvent.${e.event}`;
  return knownStatuses.includes(e.toStatus) ? `booking.status.${e.toStatus}` : null;
}

// ---------------------------------------------------------------------------------------- cancel

/** The cancel button needs a non-blank reason (web CancelDialog), at most 500 characters. */
export const cancelReasonValid = (reason: string): boolean => reason.trim().length > 0 && reason.length <= CANCEL_REASON_MAX;

// ---------------------------------------------------------------------------------------- review window

export function completedAt(booking: Pick<BookingDetail, "events">): Date | null {
  const e = [...booking.events].reverse().find((x) => x.toStatus === "completed");
  if (!e) return null;
  const d = new Date(e.at);
  return Number.isNaN(d.getTime()) ? null : d;
}
export function reviewClosesAt(booking: Pick<BookingDetail, "events">): Date | null {
  const done = completedAt(booking);
  return done ? new Date(done.getTime() + REVIEW_WINDOW_DAYS * DAY_MS) : null;
}
export type ReviewPromptKind = "write" | "view" | "closed" | "none";
export function reviewPromptFor(booking: Pick<BookingDetail, "status" | "events">, now: Date): ReviewPromptKind {
  if (booking.status === "reviewed") return "view";
  if (booking.status !== "completed") return "none";
  const closes = reviewClosesAt(booking);
  if (closes && closes.getTime() < now.getTime()) return "closed";
  return "write";
}

export const REVIEW_TAG_KEYS = [
  "punctual", "knowledgeable", "respectful", "clean_rituals", "clear_explanation", "good_communication",
  "late", "unprofessional", "asked_extra_money", "shared_contact",
] as const;
/** The first six are praise, the last four are concerns. */
export const POSITIVE_TAGS: readonly string[] = REVIEW_TAG_KEYS.slice(0, 6);
export const NEGATIVE_TAGS: readonly string[] = REVIEW_TAG_KEYS.slice(6);

/** Splits the API's tag list into praise, concerns and anything else (web ReviewForm). */
export function groupTags<T extends { key: string }>(tags: readonly T[]): { positive: T[]; negative: T[]; other: T[] } {
  const known = new Set<string>([...POSITIVE_TAGS, ...NEGATIVE_TAGS]);
  return {
    positive: tags.filter((x) => POSITIVE_TAGS.includes(x.key)),
    negative: tags.filter((x) => NEGATIVE_TAGS.includes(x.key)),
    other: tags.filter((x) => !known.has(x.key)),
  };
}
export const toggleTag = (picked: readonly string[], key: string): string[] =>
  picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key];

// ---------------------------------------------------------------------------------------- live video

export type JoinWindow = { kind: "not-open"; msUntilOpen: number } | { kind: "open" } | { kind: "blocked" } | { kind: "closed" };
const ms = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
/** The join window as the page explains it: opens 15 min before the slot, closes 60 min after it ends (server decides). */
export function joinWindow(info: Pick<LiveInfo, "state" | "opensAt" | "closesAt" | "canJoin">, nowMs: number): JoinWindow {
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
/** "1d 02:03:04" / "12:03" style. */
export function formatCountdownMs(msLeft: number): string {
  const { days, hours, minutes, seconds } = countdownParts(msLeft);
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = hours > 0 || days > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  return days > 0 ? `${days}d ${clock}` : clock;
}
export const JOINABLE_BOOKING_STATUSES = ["pandit_assigned", "pandit_en_route", "pandit_arrived", "in_progress"] as const;
/** The live-video card: an online booking in a joinable status, or a completed online one (may have a recording). */
export function showsLiveCard(args: { mode: string; status: string }): boolean {
  if (args.mode !== "online") return false;
  return (JOINABLE_BOOKING_STATUSES as readonly string[]).includes(args.status) || args.status === "completed";
}

// ---------------------------------------------------------------------------------------- temple stream

const YOUTUBE_HOSTS = new Set(["www.youtube.com", "youtube.com", "www.youtube-nocookie.com"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
/** The stream URL when it passes the web's allowlist (https, YouTube /embed/<id>, or the configured LiveKit host). */
export function embeddableStreamUrl(raw: string | null | undefined, liveKitHost: string | null = null): string | null {
  if (!raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (YOUTUBE_HOSTS.has(host)) {
    const match = /^\/embed\/([^/]+)\/?$/.exec(url.pathname);
    return match && VIDEO_ID.test(match[1]!) ? url.toString() : null;
  }
  if (liveKitHost && host === liveKitHost) return url.toString();
  return null;
}
export function safeRecordingUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}
export const STREAM_OPENS_BEFORE_MS = 30 * 60_000;
export const STREAM_CLOSES_AFTER_MS = 3 * 3_600_000;
export type StreamPhase = "not-live" | "waiting" | "open" | "ended";
export function streamPhase(b: Pick<TempleBookingView, "viewingMode" | "status" | "slot">, now: Date): StreamPhase {
  if (b.viewingMode !== "live" || b.status !== "confirmed") return "not-live";
  const t = now.getTime();
  const start = new Date(b.slot.startsAt).getTime();
  const end = new Date(b.slot.endsAt).getTime();
  if (t < start - STREAM_OPENS_BEFORE_MS) return "waiting";
  if (t > end + STREAM_CLOSES_AFTER_MS) return "ended";
  return "open";
}

/** Names from a response (an array, or one comma/newline separated string), for display (web sankalp.readNames). */
export function readNames(value: string[] | string | null | undefined): string[] {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : value.split(/[,\n]/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    const name = r.trim().replace(/\s+/g, " ").slice(0, 80);
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length === 10) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------- notifications

/** Where a notification leads (web notificationHref, customer app: pandit/admin targets are not reachable here). */
export function notificationRoute(n: { template: string; data: Record<string, unknown> }): string | null {
  const bookingId = typeof n.data.bookingId === "string" ? n.data.bookingId : null;
  if (!bookingId) return null;
  const forPandit = n.data.audience === "pandit" || ((n.template === "chat_message" || n.template === "call_incoming") && n.data.fromRole === "customer");
  return forPandit ? null : `/bookings/${bookingId}`;
}
