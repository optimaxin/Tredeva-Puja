import { describe, expect, it } from "vitest";
import {
  cancelReasonValid, completedAt, embeddableStreamUrl, formatCountdownMs, groupTags, joinWindow, notificationRoute, readNames,
  refundBannerFor, reviewClosesAt, reviewPromptFor, safeRecordingUrl, showChat, showDoorOtp, showsLiveCard, showTracking,
  streamPhase, timelineLabelKey, timelineOldestFirst, toggleTag,
} from "./booking-account";
import { INDIA_STATES, isIndiaState } from "./india-states";
import { accountStrings, makeAccountT } from "./strings-account";
import { endsInsteadOfRenews, isCancellable, perMonthPaise, pollUntilPremium, yearlySavingPercent } from "./subscription-state";
import { ADDRESS_LIMITS } from "./types-account";
import {
  addressToForm, canGeocode, emptyAddressForm, emptyFamilyForm, fieldErrorsFromDetails, isValidIsoDate, isValidReferralCode,
  labelKindOf, parseCoordinate, roundCoordinate, toAddressInput, toFamilyMemberInput, validateAddressForm, validateDisplayName,
  validateFamilyForm, type AddressFormValues,
} from "./validation-account";
import { webUrl } from "./web-url";

const valid: AddressFormValues = { ...emptyAddressForm(), label: "Home", line1: "12 MG Road", city: "Pune", state: "Maharashtra", pincode: "411001" };
const ev = (toStatus: string, at: string, event = "status_changed") => ({ event, fromStatus: null, toStatus, at, reason: null });

describe("address validation (ported from web)", () => {
  it("accepts a complete address", () => expect(validateAddressForm(valid)).toEqual({}));
  it("requires label, line1, state, city, pincode", () => {
    const e = validateAddressForm(emptyAddressForm());
    expect(e).toMatchObject({ label: "required", line1: "required", state: "pickState", city: "pickCity", pincode: "required" });
  });
  it("only accepts a listed state", () => {
    expect(validateAddressForm({ ...valid, state: "Atlantis" }).state).toBe("pickState");
    expect(INDIA_STATES).toHaveLength(36);
    expect(isIndiaState("Delhi")).toBe(true);
  });
  it("checks the PIN pattern (6 digits, no leading zero)", () => {
    expect(validateAddressForm({ ...valid, pincode: "011001" }).pincode).toBe("pincode");
    expect(validateAddressForm({ ...valid, pincode: "41100" }).pincode).toBe("pincode");
  });
  it("checks the PIN lookup context: state mismatch and city list", () => {
    expect(validateAddressForm(valid, { pincodeState: "Goa" }).state).toBe("stateMismatch");
    expect(validateAddressForm(valid, { cityOptions: ["Kothrud"] }).city).toBe("cityNotInList");
    expect(validateAddressForm(valid, { pincodeState: "Maharashtra", cityOptions: ["Pune"] })).toEqual({});
  });
  it("enforces length limits", () => {
    expect(validateAddressForm({ ...valid, line1: "x".repeat(ADDRESS_LIMITS.line1 + 1) }).line1).toBe("tooLong");
    expect(validateAddressForm({ ...valid, label: "x".repeat(41) }).label).toBe("tooLong");
    expect(validateAddressForm({ ...valid, landmark: "x".repeat(121) }).landmark).toBe("tooLong");
    expect(validateAddressForm({ ...valid, line2: "x".repeat(200) }).line2).toBeUndefined();
  });
  it("needs both coordinates or neither, in range", () => {
    expect(validateAddressForm({ ...valid, latitude: "18.5" }).longitude).toBe("coordinatesPair");
    expect(validateAddressForm({ ...valid, longitude: "73.8" }).latitude).toBe("coordinatesPair");
    expect(validateAddressForm({ ...valid, latitude: "91", longitude: "73" }).latitude).toBe("latitude");
    expect(validateAddressForm({ ...valid, latitude: "18", longitude: "-181" }).longitude).toBe("longitude");
    expect(validateAddressForm({ ...valid, latitude: "18.5", longitude: "73.8" })).toEqual({});
  });
  it("parses and rounds coordinates", () => {
    expect(parseCoordinate(" -12.5 ")).toBe(-12.5);
    expect(parseCoordinate(".5")).toBe(0.5);
    expect(parseCoordinate("abc")).toBeNull();
    expect(parseCoordinate("1e5")).toBeNull();
    expect(roundCoordinate(18.52043012345)).toBe("18.52043");
  });
  it("builds the API payload with nulls for blanks", () => {
    expect(toAddressInput({ ...valid, line2: " ", latitude: "18.5", longitude: "73.8", isDefault: true })).toEqual({
      label: "Home", line1: "12 MG Road", line2: null, landmark: null, city: "Pune", state: "Maharashtra", pincode: "411001",
      latitude: 18.5, longitude: 73.8, isDefault: true,
    });
  });
  it("round-trips through the form and classifies labels", () => {
    const a = { id: "1", label: "Parents", line1: "a", line2: null, landmark: "tank", city: "c", state: "Goa", pincode: "403001", latitude: null, longitude: 2, isDefault: false };
    expect(addressToForm(a)).toMatchObject({ line2: "", landmark: "tank", latitude: "", longitude: "2" });
    expect(labelKindOf("")).toBe("home");
    expect(labelKindOf("OFFICE")).toBe("office");
    expect(labelKindOf("Parents")).toBe("other");
  });
  it("geocodes only with line1 >= 3 chars, city, state and a full PIN", () => {
    expect(canGeocode(valid)).toBe(true);
    expect(canGeocode({ ...valid, line1: "ab" })).toBe(false);
    expect(canGeocode({ ...valid, pincode: "4110" })).toBe(false);
  });
});

describe("family and profile validation", () => {
  const ok = { ...emptyFamilyForm(), name: "Asha", relation: "mother" as const };
  it("requires name and relation", () => expect(validateFamilyForm(emptyFamilyForm())).toEqual({ name: "required", relation: "required" }));
  it("enforces limits", () => {
    expect(validateFamilyForm({ ...ok, name: "x".repeat(101) }).name).toBe("tooLong");
    expect(validateFamilyForm({ ...ok, gotra: "x".repeat(61) }).gotra).toBe("tooLong");
    expect(validateFamilyForm({ ...ok, nakshatra: "x".repeat(41) }).nakshatra).toBe("tooLong");
  });
  it("validates the date of birth", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2023-02-29")).toBe(false);
    expect(validateFamilyForm({ ...ok, dateOfBirth: "31/01/2000" }).dateOfBirth).toBe("dateInvalid");
    expect(validateFamilyForm({ ...ok, dateOfBirth: "2030-01-01" }, "2026-12-09").dateOfBirth).toBe("dateFuture");
    expect(validateFamilyForm({ ...ok, dateOfBirth: "2026-12-09" }, "2026-12-09")).toEqual({});
  });
  it("builds the payload", () => {
    expect(toFamilyMemberInput({ ...ok, gotra: " Kashyap ", dateOfBirth: "" })).toEqual({ name: "Asha", relation: "mother", gotra: "Kashyap", dateOfBirth: null, nakshatra: null });
  });
  it("validates the display name (max 80)", () => {
    expect(validateDisplayName("  ")).toBe("required");
    expect(validateDisplayName("x".repeat(81))).toBe("tooLong");
    expect(validateDisplayName("Asha")).toBeNull();
  });
  it("validates referral codes: 8 chars from A-HJ-NP-Z2-9, case-insensitive", () => {
    expect(isValidReferralCode("abcd2345")).toBe(true);
    expect(isValidReferralCode("ABCD234I")).toBe(false);
    expect(isValidReferralCode("ABCD0123")).toBe(false);
    expect(isValidReferralCode("ABC")).toBe(false);
  });
  it("extracts per-field server errors", () => {
    expect(fieldErrorsFromDetails({ line1: ["too short"], city: "bad" })).toEqual({ line1: "too short", city: "bad" });
    expect(fieldErrorsFromDetails([{ path: ["pincode"], message: "bad pin" }])).toEqual({ pincode: "bad pin" });
    expect(fieldErrorsFromDetails({ fieldErrors: { label: ["req"] } })).toEqual({ label: "req" });
    expect(fieldErrorsFromDetails(undefined)).toEqual({});
  });
});

describe("booking detail rules", () => {
  it("shows a refund banner only for closed bookings with an open refund", () => {
    const refunds = [{ id: "r", amountPaise: 100, status: "processing", createdAt: "" }];
    expect(refundBannerFor({ status: "cancelled", refunds, events: [ev("confirmed", "2026-01-01")] })).toBe("cancelled");
    expect(refundBannerFor({ status: "failed", refunds, events: [ev("created", "2026-01-01")] })).toBe("not-confirmed");
    expect(refundBannerFor({ status: "payment_pending", refunds, events: [ev("confirmed", "2026-01-01")] })).toBeNull();
    expect(refundBannerFor({ status: "confirmed", refunds, events: [] })).toBeNull();
    expect(refundBannerFor({ status: "cancelled", refunds: [{ ...refunds[0]!, status: "processed" }], events: [] })).toBeNull();
  });
  it("keeps the chat readable after a completed puja", () => {
    expect(showChat({ chatOpen: false, pandit: { firstName: "R" }, status: "completed" })).toBe(true);
    expect(showChat({ chatOpen: false, pandit: null, status: "completed" })).toBe(false);
    expect(showChat({ chatOpen: true, pandit: null, status: "confirmed" })).toBe(true);
  });
  it("shows the door OTP only before the puja starts", () => {
    expect(showDoorOtp("pandit_arrived", "1234")).toBe(true);
    expect(showDoorOtp("in_progress", "1234")).toBe(false);
    expect(showDoorOtp("pandit_assigned", null)).toBe(false);
    expect(showDoorOtp("pandit_assigned", "")).toBe(false);
    expect(showTracking("pandit_en_route", { enabled: true })).toBe(true);
    expect(showTracking("pandit_en_route", null)).toBe(false);
    expect(showTracking("confirmed", { enabled: true })).toBe(false);
  });
  it("orders the timeline oldest first and labels refund events on their own", () => {
    const events = [ev("completed", "2026-01-02"), ev("confirmed", "2026-01-01"), ev("cancelled", "2026-01-03", "refund_completed")];
    expect(timelineOldestFirst(events).map((e) => e.at)).toEqual(["2026-01-01", "2026-01-02", "2026-01-03"]);
    expect(timelineLabelKey(events[2]!, ["completed"])).toBe("booking.timelineEvent.refund_completed");
    expect(timelineLabelKey(events[0]!, ["completed"])).toBe("booking.status.completed");
    expect(timelineLabelKey(ev("weird", "x"), ["completed"])).toBeNull();
  });
  it("needs a non-blank cancel reason of at most 500 chars", () => {
    expect(cancelReasonValid("  ")).toBe(false);
    expect(cancelReasonValid("changed plans")).toBe(true);
    expect(cancelReasonValid("x".repeat(500))).toBe(true);
    expect(cancelReasonValid("x".repeat(501))).toBe(false);
  });
});

describe("review window (14 days from completion)", () => {
  const done = { status: "completed" as const, events: [ev("confirmed", "2026-01-01T00:00:00Z"), ev("completed", "2026-01-10T06:00:00Z")] };
  it("finds when the booking completed and when the window closes", () => {
    expect(completedAt(done)?.toISOString()).toBe("2026-01-10T06:00:00.000Z");
    expect(reviewClosesAt(done)?.toISOString()).toBe("2026-01-24T06:00:00.000Z");
    expect(reviewClosesAt({ events: [] })).toBeNull();
  });
  it("offers write inside the window, closed after it", () => {
    expect(reviewPromptFor(done, new Date("2026-01-24T05:59:59Z"))).toBe("write");
    expect(reviewPromptFor(done, new Date("2026-01-24T06:00:01Z"))).toBe("closed");
  });
  it("shows the review once reviewed, nothing before completion", () => {
    expect(reviewPromptFor({ status: "reviewed", events: done.events }, new Date("2030-01-01"))).toBe("view");
    expect(reviewPromptFor({ status: "confirmed", events: [] }, new Date())).toBe("none");
    expect(reviewPromptFor({ status: "completed", events: [] }, new Date())).toBe("write");
  });
  it("groups the review tags and toggles picks", () => {
    const g = groupTags([{ key: "punctual" }, { key: "late" }, { key: "novel" }]);
    expect(g.positive.map((x) => x.key)).toEqual(["punctual"]);
    expect(g.negative.map((x) => x.key)).toEqual(["late"]);
    expect(g.other.map((x) => x.key)).toEqual(["novel"]);
    expect(toggleTag(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleTag(["a", "b"], "a")).toEqual(["b"]);
  });
});

describe("live video window", () => {
  const base = { state: "scheduled" as const, opensAt: "2026-01-01T10:00:00Z", closesAt: "2026-01-01T12:00:00Z", canJoin: true };
  const at = (iso: string) => Date.parse(iso);
  it("is not open before opensAt, open inside, closed after", () => {
    expect(joinWindow(base, at("2026-01-01T09:00:00Z"))).toEqual({ kind: "not-open", msUntilOpen: 3_600_000 });
    expect(joinWindow(base, at("2026-01-01T10:30:00Z"))).toEqual({ kind: "open" });
    expect(joinWindow(base, at("2026-01-01T12:00:00Z"))).toEqual({ kind: "closed" });
  });
  it("is blocked when inside the window but not joinable, closed once ended", () => {
    expect(joinWindow({ ...base, canJoin: false }, at("2026-01-01T10:30:00Z"))).toEqual({ kind: "blocked" });
    expect(joinWindow({ ...base, state: "ended" }, at("2026-01-01T10:30:00Z"))).toEqual({ kind: "closed" });
    expect(joinWindow({ state: "open", opensAt: null, closesAt: null, canJoin: true }, 0)).toEqual({ kind: "open" });
  });
  it("formats countdowns", () => {
    expect(formatCountdownMs(65_000)).toBe("01:05");
    expect(formatCountdownMs(3_725_000)).toBe("01:02:05");
    expect(formatCountdownMs(90_061_000)).toBe("1d 01:01:01");
    expect(formatCountdownMs(-5)).toBe("00:00");
  });
  it("shows the live card for online bookings in a joinable or completed status", () => {
    expect(showsLiveCard({ mode: "online", status: "pandit_assigned" })).toBe(true);
    expect(showsLiveCard({ mode: "online", status: "completed" })).toBe(true);
    expect(showsLiveCard({ mode: "online", status: "confirmed" })).toBe(false);
    expect(showsLiveCard({ mode: "offline", status: "in_progress" })).toBe(false);
  });
});

describe("temple stream", () => {
  it("allows only https YouTube embeds or the configured host", () => {
    expect(embeddableStreamUrl("https://www.youtube.com/embed/abcdEFGH123")).toBe("https://www.youtube.com/embed/abcdEFGH123");
    expect(embeddableStreamUrl("https://www.youtube.com/watch?v=abc")).toBeNull();
    expect(embeddableStreamUrl("http://www.youtube.com/embed/abcdEFGH123")).toBeNull();
    expect(embeddableStreamUrl("https://evil.com/embed/abcdEFGH123")).toBeNull();
    expect(embeddableStreamUrl("https://live.example.com/room", "live.example.com")).toBe("https://live.example.com/room");
    expect(embeddableStreamUrl("https://u:p@www.youtube.com/embed/abcdEFGH123")).toBeNull();
    expect(embeddableStreamUrl(null)).toBeNull();
    expect(safeRecordingUrl("https://cdn.example.com/r.mp4")).toBe("https://cdn.example.com/r.mp4");
    expect(safeRecordingUrl("http://cdn.example.com/r.mp4")).toBeNull();
  });
  it("opens 30 minutes before and closes 3 hours after the slot", () => {
    const b = { viewingMode: "live" as const, status: "confirmed" as const, slot: { id: "s", startsAt: "2026-01-01T10:00:00Z", endsAt: "2026-01-01T11:00:00Z" } };
    expect(streamPhase(b, new Date("2026-01-01T09:29:00Z"))).toBe("waiting");
    expect(streamPhase(b, new Date("2026-01-01T09:31:00Z"))).toBe("open");
    expect(streamPhase(b, new Date("2026-01-01T14:01:00Z"))).toBe("ended");
    expect(streamPhase({ ...b, viewingMode: "recording" }, new Date())).toBe("not-live");
    expect(streamPhase({ ...b, status: "held" }, new Date())).toBe("not-live");
  });
  it("reads sankalp names from a string or array, de-duplicated and capped", () => {
    expect(readNames("Asha, asha ,Ravi\nMeera")).toEqual(["Asha", "Ravi", "Meera"]);
    expect(readNames(null)).toEqual([]);
    expect(readNames(Array.from({ length: 15 }, (_, i) => `n${i}`))).toHaveLength(10);
  });
});

describe("notification routing", () => {
  it("sends booking notifications to the booking, never to pandit-only targets", () => {
    expect(notificationRoute({ template: "booking_confirmed", data: { bookingId: "b1" } })).toBe("/bookings/b1");
    expect(notificationRoute({ template: "chat_message", data: { bookingId: "b1", fromRole: "customer" } })).toBeNull();
    expect(notificationRoute({ template: "x", data: { bookingId: "b1", audience: "pandit" } })).toBeNull();
    expect(notificationRoute({ template: "x", data: {} })).toBeNull();
  });
});

describe("subscription", () => {
  it("computes plan prices and savings", () => {
    expect(perMonthPaise("yearly", 120_000)).toBe(10_000);
    expect(perMonthPaise("monthly", 15_000)).toBe(15_000);
    expect(yearlySavingPercent(10_000, 100_000)).toBe(17);
    expect(yearlySavingPercent(10_000, 120_000)).toBe(0);
    expect(yearlySavingPercent(0, 100)).toBe(0);
  });
  it("offers cancel only for a live subscription not already cancelling", () => {
    expect(isCancellable({ status: "active" })).toBe(true);
    expect(isCancellable({ status: "active", cancelAtCycleEnd: true })).toBe(false);
    expect(isCancellable({ status: "cancelled" })).toBe(false);
    expect(isCancellable(undefined)).toBe(false);
    expect(endsInsteadOfRenews({ status: "halted" })).toBe(true);
    expect(endsInsteadOfRenews({ status: "active" })).toBe(false);
  });
  it("polls until premium, survives a failed poll and times out", async () => {
    let n = 0;
    const me = async () => { n += 1; if (n === 1) throw new Error("blip"); return { premium: n >= 3, source: "subscription" as const }; };
    const r = await pollUntilPremium({ me, sleep: async () => undefined, now: () => 0, intervalMs: 1, timeoutMs: 1000 });
    expect(r.kind).toBe("premium");
    let t = 0;
    const late = await pollUntilPremium({ me: async () => ({ premium: false, source: null }), sleep: async () => { t += 3000; }, now: () => t, timeoutMs: 9000 });
    expect(late.kind).toBe("timeout");
    expect((await pollUntilPremium({ me, signal: { aborted: true } })).kind).toBe("aborted");
  });
});

describe("web link and account strings", () => {
  it("builds locale-prefixed web URLs, nothing without a base", () => {
    expect(webUrl("hi", "/account/bookings/1", "https://example.com")).toBe("https://example.com/hi/account/bookings/1");
    expect(webUrl("en", "x", "https://example.com")).toBe("https://example.com/en/x");
    expect(webUrl("en", "/x", null)).toBeNull();
  });
  it("has the same keys in English and Hindi, and falls through for other keys", () => {
    expect(Object.keys(accountStrings.hi).sort()).toEqual(Object.keys(accountStrings.en).sort());
    const t = makeAccountT("hi", (k) => `base:${k}`);
    expect(t("ma.account.heading")).toBe("मेरा खाता");
    expect(t("account.title")).toBe("base:account.title");
    expect(makeAccountT("en", (k) => k)("ma.detail.reviewScore", { rating: 4 })).toBe("Rating: 4 of 5");
  });
});
