import { describe, expect, it } from "vitest";
import { errorKey } from "./error-keys";
import { applyOptimistic, isOtpValid, nextAction, otpErrorKey, sanitizeOtp } from "./job-flow";
import { addressText, navigationCandidates, navigationLinks } from "./maps";
import { formatPaise } from "./money";
import { alertOffer, formatCountdown, liveOffers, secondsLeft, unseenOffers } from "./offers";
import { createScanGate } from "./kit-scan";

describe("maps", () => {
  it("uses coordinates when present", () => {
    const l = navigationLinks({ latitude: 28.61, longitude: 77.2 })!;
    expect(l.androidIntent).toBe("google.navigation:q=28.61,77.2&mode=d");
    expect(l.web).toContain("destination=28.61,77.2");
    expect(navigationCandidates(l, "android")[0]).toBe(l.androidIntent);
    expect(navigationCandidates(l, "ios")[0]).toBe(l.iosGoogleMaps);
    expect(navigationCandidates(l, "web")).toEqual([l.web]);
  });
  it("falls back to the text address, encoded, and ignores 0,0", () => {
    const l = navigationLinks({ latitude: 0, longitude: 0, line1: "12 MG Road", city: "Delhi", pincode: "110001", line2: null })!;
    expect(l.web).toContain(encodeURIComponent("12 MG Road, Delhi, 110001"));
  });
  it("returns null with nothing to go on", () => {
    expect(navigationLinks({ latitude: null, longitude: null })).toBeNull();
    expect(addressText({ latitude: null, longitude: null, line1: " a ", city: "" })).toBe("a");
  });
});

describe("money", () => {
  it("formats paise with Indian grouping", () => {
    expect(formatPaise(0)).toBe("₹0");
    expect(formatPaise(150)).toBe("₹1.50");
    expect(formatPaise(123456700)).toBe("₹12,34,567");
    expect(formatPaise(100000)).toBe("₹1,000");
    expect(formatPaise(-5005)).toBe("-₹50.05");
  });
});

describe("job flow", () => {
  it("picks the furthest allowed step", () => {
    const f = { canDepart: false, canArrive: false, canStart: false, canComplete: false };
    expect(nextAction(f)).toBeNull();
    expect(nextAction({ ...f, canDepart: true })).toBe("depart");
    expect(nextAction({ ...f, canArrive: true })).toBe("arrive");
    expect(nextAction({ ...f, canStart: true })).toBe("start");
    expect(nextAction({ ...f, canComplete: true })).toBe("complete");
  });
  it("sanitises and validates the door OTP", () => {
    expect(sanitizeOtp("12 34-56")).toBe("1234");
    expect(isOtpValid("1234")).toBe(true);
    expect(isOtpValid("123")).toBe(false);
    expect(otpErrorKey("OTP_INVALID", null)).toBe("otpInvalid");
    expect(otpErrorKey("OTP_LOCKED", null)).toBe("otpLocked");
    expect(otpErrorKey(undefined, { locked: true, attemptsLeft: 0 })).toBe("otpLocked");
    expect(otpErrorKey("X", null)).toBe("otpGeneric");
  });
});

describe("optimistic job view", () => {
  const base = { status: "pandit_assigned", canDepart: true, canArrive: false, canStart: false, canComplete: false };
  it("walks depart -> arrive -> complete", () => {
    const d = applyOptimistic(base, "depart");
    expect(d).toMatchObject({ status: "pandit_en_route", canDepart: false, canArrive: true });
    const a = applyOptimistic(d, "arrive");
    expect(a).toMatchObject({ status: "pandit_arrived", canStart: true, canArrive: false });
    expect(applyOptimistic({ ...a, canComplete: true }, "complete")).toMatchObject({ status: "completed", canComplete: false });
  });
});

describe("offers", () => {
  const now = Date.parse("2026-12-04T10:00:00Z");
  const o = (id: string, secs: number, status = "offered") => ({ id, bookingId: id, status, expiresAt: new Date(now + secs * 1000).toISOString() });
  it("keeps live offers sorted by expiry", () => {
    const live = liveOffers([o("a", 120), o("b", 30), o("c", -5), o("d", 60, "accepted")], now);
    expect(live.map((x) => x.id)).toEqual(["b", "a"]);
    expect(alertOffer(live)?.id).toBe("b");
    expect(alertOffer([])).toBeNull();
  });
  it("finds unseen offers", () => {
    expect(unseenOffers([o("a", 1), o("b", 1)], new Set(["a"])).map((x) => x.id)).toEqual(["b"]);
  });
  it("counts down", () => {
    expect(secondsLeft(o("a", 61).expiresAt, now)).toBe(61);
    expect(secondsLeft(o("a", -10).expiresAt, now)).toBe(0);
    expect(formatCountdown(125)).toBe("2:05");
    expect(formatCountdown(-1)).toBe("0:00");
  });
});

describe("kit scan gate", () => {
  it("ignores repeats within the cooldown only", () => {
    let t = 0;
    const g = createScanGate(4000, () => t);
    expect(g.accept(" CODE ")).toBe(true);
    t = 1000;
    expect(g.accept("CODE")).toBe(false);
    expect(g.accept("OTHER")).toBe(true);
    t = 6000;
    expect(g.accept("OTHER")).toBe(true); // 5000 ms since the last OTHER, past the 4000 cooldown
  });
  it("rejects empty and oversized payloads", () => {
    const g = createScanGate();
    expect(g.accept("   ")).toBe(false);
    expect(g.accept("x".repeat(201))).toBe(false);
  });
});

describe("error keys", () => {
  it("maps known codes and falls back", () => {
    expect(errorKey("OFFER_TAKEN")).toBe("errOfferTaken");
    expect(errorKey("KIT_ALREADY_TAKEN")).toBe("kitTaken");
    expect(errorKey(undefined, 429)).toBe("errRateLimited");
    expect(errorKey("NETWORK_ERROR", 0)).toBe("errNetwork");
    expect(errorKey("WHAT")).toBe("errGeneric");
  });
});
