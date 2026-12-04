import { describe, expect, it } from "vitest";
import { applyChange, createInputFor, emptyDraft, isStepComplete, nextStep, previousStep, quoteInputFor, stepsFor, validateDetails } from "./booking-draft";
import { mergeMessages, canSend } from "./chat";
import { routeForNotificationData, routeForUrl } from "./deep-link";
import { createIdempotencyKeys, stableStringify } from "./idempotency";
import { formatBps, formatMoney, groupIndian } from "./money";
import { progressSteps, isTerminalStatus, canTrack, showsDoorOtp } from "./status";
import { formatCountdown, istDateKey, secondsUntil, upcomingDates } from "./time";
import { timelineRows } from "./timeline";
import { ageLabel, initialTracking, isStale, STALE_AFTER_MS, trackingReducer } from "./tracking";
import { makeT, mobileStrings } from "./strings";
import { pick, bookableModes } from "./format";
import type { ChatMessage } from "./types";

const ID = "3f2c1b6e-1111-4222-8333-444455556666";

describe("money", () => {
  it("formats paise with Indian grouping", () => {
    expect(groupIndian("12345678")).toBe("1,23,45,678");
    expect(formatMoney(249900)).toBe("₹2,499");
    expect(formatMoney(249950)).toBe("₹2,499.50");
    expect(formatMoney(-50000)).toBe("-₹500");
    expect(formatMoney(NaN)).toBe("₹0");
    expect(formatBps(1850)).toBe("18.5%");
    expect(formatBps(10000)).toBe("100%");
  });
});

describe("time (IST)", () => {
  it("uses the IST calendar day, not UTC", () => {
    // 20:00 UTC on 24 Nov is already 25 Nov in India.
    expect(istDateKey(new Date("2026-11-24T20:00:00Z"))).toBe("2026-11-25");
    expect(upcomingDates(new Date("2026-11-24T20:00:00Z"), 3)).toEqual(["2026-11-25", "2026-11-26", "2026-11-27"]);
  });
  it("counts down without going negative", () => {
    const now = new Date("2026-11-25T10:00:00Z");
    expect(secondsUntil("2026-11-25T10:01:30Z", now)).toBe(90);
    expect(secondsUntil("2026-11-25T09:00:00Z", now)).toBe(0);
    expect(formatCountdown(90)).toBe("01:30");
  });
});

describe("idempotency keys", () => {
  it("reuses the key for an equal body and changes it for a different one", () => {
    let n = 0;
    const keys = createIdempotencyKeys(() => `k${++n}`);
    expect(keys.keyFor("create", { a: 1, b: 2 })).toBe("k1");
    expect(keys.keyFor("create", { b: 2, a: 1 })).toBe("k1");
    expect(keys.keyFor("create", { a: 2 })).toBe("k2");
    keys.rotate("create");
    expect(keys.keyFor("create", { a: 2 })).toBe("k3");
    keys.reset();
    expect(keys.keyFor("pay", "x")).toBe("k4");
  });
  it("stringifies stably and ignores undefined", () => {
    expect(stableStringify({ b: [1, { z: 1, y: undefined }], a: null })).toBe('{"a":null,"b":[1,{"z":1}]}');
  });
});

describe("booking draft", () => {
  it("skips the address step for online bookings", () => {
    expect(stepsFor("online")).toEqual(["mode", "slot", "details", "review"]);
    expect(stepsFor("offline")).toEqual(["mode", "address", "slot", "details", "review"]);
    expect(nextStep("online", "mode")).toBe("slot");
    expect(previousStep("online", "slot")).toBe("mode");
    expect(nextStep("offline", "review")).toBe("review");
  });
  it("drops the slot when its inputs change, so a stale slot is never paid for", () => {
    let d = applyChange(emptyDraft("en"), { mode: "offline", addressId: "a1", date: "2026-11-25" });
    d = applyChange(d, { slotStartsAt: "2026-11-25T04:00:00Z" });
    expect(d.slotStartsAt).not.toBeNull();
    expect(applyChange(d, { addressId: "a2" }).slotStartsAt).toBeNull();
    expect(applyChange(d, { tier: "senior" }).slotStartsAt).toBeNull();
    expect(applyChange(d, { date: "2026-11-26" }).slotStartsAt).toBeNull();
    expect(applyChange(d, { notes: "x" }).slotStartsAt).not.toBeNull();
    const online = applyChange(d, { mode: "online" });
    expect(online.addressId).toBeNull();
    expect(online.tier).toBe("standard");
  });
  it("builds quote and create bodies only when complete", () => {
    const d = applyChange(emptyDraft("hi"), { mode: "offline", addressId: "a1", date: "d" });
    expect(quoteInputFor(d, "p1")).toBeNull();
    const full = applyChange(d, { slotStartsAt: "2026-11-25T04:00:00Z", sankalpName: "  Ram  ", gotra: " ", tier: "senior" });
    expect(quoteInputFor(full, "p1")).toEqual({ pujaTypeId: "p1", mode: "offline", scheduledFor: "2026-11-25T04:00:00Z", addressId: "a1", tier: "senior" });
    expect(createInputFor(full, "p1")).toMatchObject({ sankalpName: "Ram", gotra: undefined, language: "hi" });
    const online = applyChange(emptyDraft("en"), { mode: "online", slotStartsAt: "2026-11-25T04:00:00Z" });
    expect(quoteInputFor(online, "p1")).toEqual({ pujaTypeId: "p1", mode: "online", scheduledFor: "2026-11-25T04:00:00Z" });
  });
  it("validates detail lengths and step completeness", () => {
    const d = { ...emptyDraft("en"), notes: "x".repeat(501) };
    expect(validateDetails(d)).toEqual({ notes: "tooLong" });
    expect(isStepComplete("details", d)).toBe(false);
    expect(isStepComplete("mode", emptyDraft())).toBe(false);
    expect(isStepComplete("address", { ...emptyDraft(), mode: "online" })).toBe(true);
    expect(isStepComplete("address", { ...emptyDraft(), mode: "offline" })).toBe(false);
  });
});

describe("status", () => {
  it("builds the progress rail", () => {
    expect(progressSteps("pandit_en_route").map((s) => s.state)).toEqual(["done", "done", "current", "todo", "todo", "todo"]);
    expect(progressSteps("payment_pending").every((s) => s.state === "todo")).toBe(true);
    expect(progressSteps("reviewed").every((s) => s.state === "done")).toBe(true);
  });
  it("knows terminal, tracking and door-otp statuses", () => {
    expect(isTerminalStatus("cancelled")).toBe(true);
    expect(isTerminalStatus("confirmed")).toBe(false);
    expect(canTrack("pandit_en_route")).toBe(true);
    expect(canTrack("confirmed")).toBe(false);
    expect(showsDoorOtp("pandit_arrived")).toBe(true);
    expect(showsDoorOtp("in_progress")).toBe(false);
  });
});

describe("tracking reducer", () => {
  const base = initialTracking({ enabled: true, lastPoint: { lat: 1, lng: 1, ts: "2026-11-25T10:00:00.000Z" }, etaMinutes: 12 });
  it("seeds from the booking and applies eta", () => {
    expect(base.etaMinutes).toBe(12);
    expect(trackingReducer(base, { type: "eta", etaMinutes: 5, distanceKm: 2.5 })).toMatchObject({ etaMinutes: 5, distanceKm: 2.5 });
  });
  it("ignores an older point and clears the stale flag on a newer one", () => {
    const stale = trackingReducer(base, { type: "stale" });
    expect(stale.staleFlag).toBe(true);
    expect(trackingReducer(stale, { type: "location", lat: 9, lng: 9, ts: "2026-11-25T09:00:00.000Z" })).toBe(stale);
    const fresh = trackingReducer(stale, { type: "location", lat: 2, lng: 2, ts: "2026-11-25T10:00:30.000Z" });
    expect(fresh.point).toEqual({ lat: 2, lng: 2, ts: "2026-11-25T10:00:30.000Z" });
    expect(fresh.staleFlag).toBe(false);
  });
  it("is stale by flag or by age", () => {
    const t0 = Date.parse("2026-11-25T10:00:00.000Z");
    expect(isStale(base, t0 + STALE_AFTER_MS)).toBe(false);
    expect(isStale(base, t0 + STALE_AFTER_MS + 1)).toBe(true);
    expect(isStale(trackingReducer(base, { type: "stale" }), t0)).toBe(true);
    expect(isStale(initialTracking(null), t0)).toBe(false);
    expect(ageLabel(45_000)).toEqual({ unit: "seconds", value: 45 });
    expect(ageLabel(150_000)).toEqual({ unit: "minutes", value: 2 });
  });
});

describe("chat merge", () => {
  const m = (id: string, at: string, over: Partial<ChatMessage> = {}): ChatMessage => ({
    id, bookingId: "b", senderRole: "customer", body: id, flagged: false, masked: false, createdAt: at, mine: true, purged: false, ...over,
  });
  it("dedupes by id, sorts oldest first and keeps the sender's notice", () => {
    const notice = { code: "CONTACT_SHARING_NOT_ALLOWED" as const, message: "no" };
    const a = mergeMessages([], [m("2", "2026-01-01T00:00:02Z", { notice }), m("1", "2026-01-01T00:00:01Z")]);
    expect(a.map((x) => x.id)).toEqual(["1", "2"]);
    const b = mergeMessages(a, [m("2", "2026-01-01T00:00:02Z")]);
    expect(b).toHaveLength(2);
    expect(b[1]!.notice).toEqual(notice);
  });
  it("only sends non-empty bodies within the limit", () => {
    expect(canSend("  ")).toBe(false);
    expect(canSend("hi")).toBe(true);
    expect(canSend("x".repeat(1001))).toBe(false);
  });
});

describe("deep links", () => {
  it("maps custom-scheme and web URLs to routes", () => {
    expect(routeForUrl(`tredevacustomer://bookings/${ID}`)).toBe(`/bookings/${ID}`);
    expect(routeForUrl(`https://puja.example.com/bookings/${ID}/track?x=1`)).toBe(`/bookings/${ID}/track`);
    expect(routeForUrl(`https://puja.example.com/bookings/${ID}/chat`)).toBe(`/bookings/${ID}/chat`);
    expect(routeForUrl("https://puja.example.com/pujas/satyanarayan")).toBe("/pujas/satyanarayan");
    expect(routeForUrl("tredevacustomer://notifications")).toBe("/notifications");
  });
  it("rejects anything that is not a known route (no open redirects or path tricks)", () => {
    expect(routeForUrl("https://evil.example/bookings/not-a-uuid")).toBeNull();
    expect(routeForUrl("https://evil.example/pujas/../../admin")).toBeNull();
    expect(routeForUrl("javascript:alert(1)")).toBeNull();
    expect(routeForUrl("")).toBeNull();
  });
  it("routes a tapped notification by url or bookingId", () => {
    expect(routeForNotificationData({ bookingId: ID })).toBe(`/bookings/${ID}`);
    expect(routeForNotificationData({ url: `https://x.test/bookings/${ID}` })).toBe(`/bookings/${ID}`);
    expect(routeForNotificationData({ bookingId: "nope" })).toBeNull();
    expect(routeForNotificationData(undefined)).toBeNull();
  });
});

describe("timeline", () => {
  it("lists newest first and labels refund events with their own copy", () => {
    const rows = timelineRows([
      { event: "confirmed", fromStatus: "payment_pending", toStatus: "confirmed", at: "2026-01-01T00:00:01Z", reason: null },
      { event: "refund_completed", fromStatus: null, toStatus: "cancelled", at: "2026-01-01T00:00:09Z", reason: null },
    ]);
    expect(rows.map((r) => r.labelKey)).toEqual(["booking.timelineEvent.refund_completed", "booking.status.confirmed"]);
  });
});

describe("strings and format", () => {
  it("serves m.* keys from the mobile dictionary and falls back to the shared translator", () => {
    const shared = (k: string) => `shared:${k}`;
    expect(makeT("hi", shared)("m.tabs.bookings")).toBe("बुकिंग");
    expect(makeT("en", shared)("booking.status.confirmed")).toBe("shared:booking.status.confirmed");
    expect(makeT("en", shared)("m.unknown.key")).toBe("m.unknown.key");
  });
  it("has the same mobile keys in English and Hindi, none empty", () => {
    expect(Object.keys(mobileStrings.hi).sort()).toEqual(Object.keys(mobileStrings.en).sort());
    for (const l of ["en", "hi"] as const) for (const v of Object.values(mobileStrings[l])) expect(v.trim()).not.toBe("");
  });
  it("picks the locale text with a fallback to the other language", () => {
    expect(pick("hi", "Puja", "पूजा")).toBe("पूजा");
    expect(pick("hi", "Puja", "")).toBe("Puja");
    expect(pick("en", null, "पूजा")).toBe("पूजा");
    expect(bookableModes({ modes: [{ mode: "offline", basePricePaise: null }, { mode: "online", basePricePaise: 100 }] })).toHaveLength(1);
  });
});
