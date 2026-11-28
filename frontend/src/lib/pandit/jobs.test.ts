import { describe, expect, it } from "vitest";
import type { Offer } from "@/lib/api/pandit-jobs";
import {
  addOffer,
  directionsUrl,
  formatCountdown,
  isCompleteOtp,
  isOfferLive,
  nextStep,
  offerFraction,
  otpDigits,
  secondsLeft,
  shouldTrack,
} from "./jobs";

const offer = (over: Partial<Offer> = {}): Offer => ({
  id: "o1",
  bookingId: "b1",
  status: "offered",
  expiresAt: "2026-12-01T03:01:00.000Z",
  puja: { slug: "ganesh", nameEn: "Ganesh Puja", nameHi: "गणेश पूजा" },
  mode: "offline",
  scheduledFor: "2026-12-02T03:30:00.000Z",
  durationMinutes: 90,
  area: { city: "Varanasi", pincode: "221001" },
  distanceKm: 3.2,
  ...over,
});

describe("offer countdown", () => {
  const start = new Date("2026-12-01T03:00:00.000Z");
  it("counts whole seconds up, never below zero", () => {
    expect(secondsLeft("2026-12-01T03:01:00.000Z", start)).toBe(60);
    expect(
      secondsLeft("2026-12-01T03:01:00.000Z", new Date(start.getTime() + 59_400)),
    ).toBe(1);
    expect(
      secondsLeft("2026-12-01T03:01:00.000Z", new Date(start.getTime() + 61_000)),
    ).toBe(0);
    expect(secondsLeft("not a date", start)).toBe(0);
  });
  it("formats m:ss and the bar fraction", () => {
    expect(formatCountdown(60)).toBe("1:00");
    expect(formatCountdown(5)).toBe("0:05");
    expect(formatCountdown(-3)).toBe("0:00");
    expect(offerFraction(30)).toBe(0.5);
    expect(offerFraction(90)).toBe(1);
    expect(offerFraction(-1)).toBe(0);
  });
  it("an offer is live only while offered and not expired", () => {
    expect(isOfferLive(offer(), start)).toBe(true);
    expect(isOfferLive(offer({ status: "accepted" }), start)).toBe(false);
    expect(isOfferLive(offer(), new Date("2026-12-01T03:02:00.000Z"))).toBe(false);
  });
  it("adds an offer once and drops it when it is no longer offered", () => {
    const a = offer();
    const b = offer({ id: "o2", expiresAt: "2026-12-01T03:00:30.000Z" });
    expect(addOffer([a], b).map((o) => o.id)).toEqual(["o2", "o1"]);
    expect(addOffer([a], a)).toHaveLength(1);
    expect(addOffer([a], { ...a, status: "expired" })).toEqual([]);
  });
});

describe("OTP input", () => {
  it("keeps four digits only", () => {
    expect(otpDigits("12 34-56")).toBe("1234");
    expect(otpDigits("ab")).toBe("");
    expect(isCompleteOtp("1234")).toBe(true);
    expect(isCompleteOtp("123")).toBe(false);
    expect(isCompleteOtp("12a4")).toBe(false);
  });
});

describe("job helpers", () => {
  it("tracks only offline jobs while en route or arrived", () => {
    expect(shouldTrack({ status: "pandit_en_route", mode: "offline" })).toBe(true);
    expect(shouldTrack({ status: "pandit_arrived", mode: "offline" })).toBe(true);
    expect(shouldTrack({ status: "pandit_assigned", mode: "offline" })).toBe(false);
    expect(shouldTrack({ status: "in_progress", mode: "offline" })).toBe(false);
    expect(shouldTrack({ status: "pandit_en_route", mode: "online" })).toBe(false);
  });
  it("picks the next step in lifecycle order", () => {
    const none = {
      canDepart: false,
      canArrive: false,
      canStart: false,
      canComplete: false,
    };
    expect(nextStep(none)).toBeNull();
    expect(nextStep({ ...none, canDepart: true })).toBe("depart");
    expect(nextStep({ ...none, canArrive: true })).toBe("arrive");
    expect(nextStep({ ...none, canStart: true })).toBe("start");
    expect(nextStep({ ...none, canComplete: true })).toBe("complete");
  });
  it("builds a directions link only with coordinates", () => {
    expect(directionsUrl(25.3, 82.9)).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=25.3,82.9",
    );
    expect(directionsUrl(null, 82.9)).toBeNull();
  });
});
