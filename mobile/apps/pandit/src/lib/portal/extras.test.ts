import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../../api";
import { canSend, charsLeft, mergeMessages } from "./chat";
import { earningTitle, earningTone, payoutTone } from "./earnings";
import { attemptsLeftFromDetails, formatLock, identityErrorKey, retryAfterFromDetails } from "./errors";
import { parseKitPayload } from "./kit";
import { countdownParts, formatCountdownMs, joinWindow, showsLiveCard, webUrl } from "./live";
import { notificationRoute } from "./notifications";

const msg = (id: string, at: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  bookingId: "b",
  senderRole: "pandit",
  body: id,
  flagged: false,
  masked: false,
  createdAt: at,
  mine: true,
  purged: false,
  ...extra,
});

describe("chat", () => {
  it("merges by id, oldest first, ties by id", () => {
    const out = mergeMessages([msg("b", "2026-01-01T10:00:02Z"), msg("a", "2026-01-01T10:00:01Z")], [msg("c", "2026-01-01T10:00:02Z"), msg("a", "2026-01-01T10:00:01Z")]);
    expect(out.map((m) => m.id)).toEqual(["a", "b", "c"]);
  });
  it("keeps the sender's notice when a later copy lacks it", () => {
    const notice = { code: "CONTACT_SHARING_NOT_ALLOWED" as const, message: "no" };
    const out = mergeMessages([msg("a", "2026-01-01T10:00:00Z", { notice })], [msg("a", "2026-01-01T10:00:00Z", { masked: true })]);
    expect(out[0]!.notice).toEqual(notice);
    expect(out[0]!.masked).toBe(true);
  });
  it("limits the composer to 1000 chars and rejects blanks", () => {
    expect(canSend("   ")).toBe(false);
    expect(canSend("namaste")).toBe(true);
    expect(canSend("x".repeat(1001))).toBe(false);
    expect(charsLeft("x".repeat(1200))).toBe(0);
    expect(charsLeft("abc")).toBe(997);
  });
});

describe("live window", () => {
  const base = { state: "scheduled" as const, opensAt: "2026-01-01T10:00:00Z", closesAt: "2026-01-01T12:00:00Z", canJoin: true, room: "r", recording: { enabled: false, customerConsent: false, panditConsent: false, state: "none" } };
  const t = (iso: string) => Date.parse(iso);
  it("is not-open before opensAt, open inside, closed after closesAt", () => {
    expect(joinWindow(base, t("2026-01-01T09:00:00Z"))).toEqual({ kind: "not-open", msUntilOpen: 3_600_000 });
    expect(joinWindow(base, t("2026-01-01T10:30:00Z"))).toEqual({ kind: "open" });
    expect(joinWindow(base, t("2026-01-01T12:00:00Z"))).toEqual({ kind: "closed" });
  });
  it("is blocked when the server says canJoin is false, closed once ended", () => {
    expect(joinWindow({ ...base, canJoin: false }, t("2026-01-01T10:30:00Z"))).toEqual({ kind: "blocked" });
    expect(joinWindow({ ...base, state: "ended" }, t("2026-01-01T10:30:00Z"))).toEqual({ kind: "closed" });
  });
  it("formats countdowns", () => {
    expect(formatCountdownMs(65_000)).toBe("01:05");
    expect(formatCountdownMs(3_725_000)).toBe("01:02:05");
    expect(formatCountdownMs(90_061_000)).toBe("1d 01:01:01");
    expect(countdownParts(-5)).toEqual({ days: 0, hours: 0, minutes: 0, seconds: 0 });
  });
  it("shows the live card only for online jobs in a joinable status", () => {
    expect(showsLiveCard({ mode: "online", status: "pandit_assigned" })).toBe(true);
    expect(showsLiveCard({ mode: "online", status: "completed" })).toBe(false);
    expect(showsLiveCard({ mode: "offline", status: "in_progress" })).toBe(false);
  });
  it("builds locale-prefixed web urls", () => {
    expect(webUrl("https://x.in/", "hi", "/pandit/jobs/a b/live")).toBe("https://x.in/hi/pandit/jobs/a b/live");
  });
});

describe("kit payload", () => {
  const sig = "A".repeat(86);
  it("accepts the TK1 format and rejects others", () => {
    expect(parseKitPayload(` TK1.ABCDEFGHJKMN.${sig} `)).toEqual({ code: "ABCDEFGHJKMN", signature: sig });
    expect(parseKitPayload("TK1.ABCDEFGHJKMN.short")).toBeNull();
    expect(parseKitPayload("TK1.ABCDEFGHJKMI." + sig)).toBeNull(); // I is not in the alphabet
    expect(parseKitPayload("hello")).toBeNull();
  });
});

describe("notification routes", () => {
  it("opens the job for pandit-audience, customer chat and untagged booking notifications", () => {
    const job = { pathname: "/job/[bookingId]", params: { bookingId: "b1" } };
    expect(notificationRoute({ template: "x", data: { bookingId: "b1", audience: "pandit" } })).toEqual(job);
    expect(notificationRoute({ template: "chat_message", data: { bookingId: "b1", fromRole: "customer" } })).toEqual(job);
    expect(notificationRoute({ template: "booking_x", data: { bookingId: "b1" } })).toEqual(job);
  });
  it("has no screen for customer-facing or admin ones", () => {
    expect(notificationRoute({ template: "x", data: { bookingId: "b1", audience: "customer" } })).toBeNull();
    expect(notificationRoute({ template: "trust_flag_high", data: {} })).toBeNull();
    expect(notificationRoute({ template: "offer_new", data: {} })).toEqual({ pathname: "/(tabs)/jobs" });
    expect(notificationRoute({ template: "x", data: {} })).toBeNull();
  });
});

describe("errors", () => {
  it("maps codes to catalogue keys", () => {
    expect(identityErrorKey("OTP_LOCKED")).toBe("identityErrors.OTP_LOCKED");
    expect(identityErrorKey(undefined, 0)).toBe("identityErrors.NETWORK_ERROR");
    expect(identityErrorKey(undefined)).toBe("identityErrors.UNKNOWN");
  });
  it("reads attempts left and retry after", () => {
    expect(attemptsLeftFromDetails("OTP_INVALID", { attemptsLeft: 2 })).toBe(2);
    expect(attemptsLeftFromDetails("OTP_LOCKED", { attemptsLeft: 2 })).toBeNull();
    expect(retryAfterFromDetails("OTP_LOCKED", { retryAfterSeconds: 90 })).toBe(90);
    expect(retryAfterFromDetails("OTP_RATE_LIMITED", {})).toBeNull();
    expect(formatLock(125)).toBe("2:05");
    expect(formatLock(3725)).toBe("1:02:05");
  });
});

describe("earnings display", () => {
  it("maps tones and titles", () => {
    expect(earningTone("paid")).toBe("ok");
    expect(earningTone("failed")).toBe("error");
    expect(payoutTone("reversed")).toBe("error");
    expect(payoutTone("zzz")).toBe("info");
    expect(earningTitle({ kind: "bonus", pujaName: "x", bookingCode: "y" })).toBe("bonus");
    expect(earningTitle({ kind: "puja", pujaName: "Katha", bookingCode: "TP-1" })).toBe("Katha · TP-1");
    expect(earningTitle({ kind: "puja", pujaName: null, bookingCode: null })).toBe("earning");
  });
});

import { isTransportFailureCode, showsContactNotice } from "./chat";
describe("chat notices", () => {
  it("shows the contact notice to the sender of a flagged message only", () => {
    expect(showsContactNotice(msg("a", "2026", { flagged: true }))).toBe(true);
    expect(showsContactNotice(msg("a", "2026", { notice: { code: "CONTACT_SHARING_NOT_ALLOWED", message: "x" } }))).toBe(true);
    expect(showsContactNotice(msg("a", "2026", { flagged: true, mine: false }))).toBe(false);
    expect(showsContactNotice(msg("a", "2026"))).toBe(false);
  });
  it("treats only not-connected and timeout as transport failures", () => {
    expect(isTransportFailureCode("NOT_CONNECTED")).toBe(true);
    expect(isTransportFailureCode("TIMEOUT")).toBe(true);
    expect(isTransportFailureCode("CHAT_CLOSED")).toBe(false);
  });
});

import { TIME_OPTIONS } from "./availability";
import { formatBytes, formatDate, stepTime } from "./format";
describe("format", () => {
  it("formats bare dates without shifting the day", () => {
    expect(formatDate("2026-12-01", "en")).toContain("1");
    expect(formatDate("not a date", "en")).toBe("not a date");
  });
  it("formats bytes", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
  it("steps times in 30-minute slots, clamped", () => {
    expect(stepTime(TIME_OPTIONS, "06:00", 1)).toBe("06:30");
    expect(stepTime(TIME_OPTIONS, "06:00", -1)).toBe("05:30");
    expect(stepTime(TIME_OPTIONS, "04:00", -3)).toBe("04:00");
    expect(stepTime(TIME_OPTIONS, "23:30", 5)).toBe("23:30");
  });
});

import { markdownToPlain } from "./format";
describe("markdownToPlain", () => {
  it("strips headings, bold, bullets and keeps links readable", () => {
    expect(markdownToPlain("# Title\n**bold** text\n- one\n* two\n[a](https://x)")).toBe("Title\nbold text\n• one\n• two\na (https://x)");
  });
});

import { mapAuthError } from "./auth-errors";
describe("auth errors", () => {
  it("maps firebase codes", () => {
    expect(mapAuthError({ code: "auth/wrong-password" })).toBe("invalidCredentials");
    expect(mapAuthError({ code: "auth/invalid-credential" })).toBe("invalidCredentials");
    expect(mapAuthError({ code: "auth/too-many-requests" })).toBe("tooManyRequests");
    expect(mapAuthError({ code: "auth/requires-recent-login" })).toBe("requiresRecentLogin");
    expect(mapAuthError({ code: "auth/network-request-failed" })).toBe("network");
    expect(mapAuthError(new Error("x"))).toBe("generic");
  });
});
