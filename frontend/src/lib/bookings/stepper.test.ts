import { describe, expect, it } from "vitest";
import {
  applyChange,
  createInputFor,
  emptyDraft,
  firstIncompleteStep,
  isStepComplete,
  nextStep,
  previousStep,
  quoteInputFor,
  stepsFor,
  validateDetails,
  type BookingDraft,
} from "./stepper";

const SLOT = "2026-12-01T03:30:00.000Z";
const offline = (over: Partial<BookingDraft> = {}): BookingDraft => ({
  ...emptyDraft("en"),
  mode: "offline",
  addressId: "a1",
  date: "2026-12-01",
  slotStartsAt: SLOT,
  ...over,
});

describe("steps", () => {
  it("offline runs all six steps in order", () => {
    expect(stepsFor("offline")).toEqual([
      "mode",
      "address",
      "slot",
      "details",
      "review",
      "pay",
    ]);
    expect(stepsFor(null)).toEqual(stepsFor("offline"));
  });

  it("online skips the address step", () => {
    expect(stepsFor("online")).toEqual(["mode", "slot", "details", "review", "pay"]);
    expect(nextStep("online", "mode")).toBe("slot");
    expect(previousStep("online", "slot")).toBe("mode");
  });

  it("moves forward and back, stopping at the ends", () => {
    expect(nextStep("offline", "mode")).toBe("address");
    expect(nextStep("offline", "pay")).toBe("pay");
    expect(previousStep("offline", "mode")).toBe("mode");
    expect(previousStep("offline", "review")).toBe("details");
  });
});

describe("isStepComplete", () => {
  it("needs a mode to leave the first step", () => {
    expect(isStepComplete("mode", emptyDraft())).toBe(false);
    expect(isStepComplete("mode", offline())).toBe(true);
  });

  it("needs an address only for offline", () => {
    expect(isStepComplete("address", offline({ addressId: null }))).toBe(false);
    expect(isStepComplete("address", offline())).toBe(true);
    expect(isStepComplete("address", offline({ mode: "online", addressId: null }))).toBe(
      true,
    );
  });

  it("needs a chosen slot", () => {
    expect(isStepComplete("slot", offline({ slotStartsAt: null }))).toBe(false);
    expect(isStepComplete("slot", offline())).toBe(true);
  });

  it("details are optional but length-limited", () => {
    expect(isStepComplete("details", offline())).toBe(true);
    expect(isStepComplete("details", offline({ notes: "x".repeat(501) }))).toBe(false);
    expect(validateDetails(offline({ gotra: "g".repeat(61) }))).toEqual({
      gotra: "tooLong",
    });
    expect(validateDetails(offline({ sankalpName: "  ok  " }))).toEqual({});
  });
});

describe("firstIncompleteStep", () => {
  it("points at the first missing piece, else review", () => {
    expect(firstIncompleteStep(emptyDraft())).toBe("mode");
    expect(firstIncompleteStep(offline({ addressId: null }))).toBe("address");
    expect(firstIncompleteStep(offline({ slotStartsAt: null }))).toBe("slot");
    expect(firstIncompleteStep(offline())).toBe("review");
  });
});

describe("applyChange", () => {
  it("clears the slot when the date, address, tier or mode changes", () => {
    expect(applyChange(offline(), { date: "2026-12-02" }).slotStartsAt).toBeNull();
    expect(applyChange(offline(), { addressId: "a2" }).slotStartsAt).toBeNull();
    expect(applyChange(offline(), { tier: "senior" }).slotStartsAt).toBeNull();
    expect(applyChange(offline(), { mode: "online" }).slotStartsAt).toBeNull();
  });

  it("keeps the slot when something else changes or the same value is set", () => {
    expect(applyChange(offline(), { sankalpName: "Asha" }).slotStartsAt).toBe(SLOT);
    expect(applyChange(offline(), { addressId: "a1" }).slotStartsAt).toBe(SLOT);
    expect(applyChange(offline(), { date: "2026-12-01" }).slotStartsAt).toBe(SLOT);
  });

  it("lets a patch set the date and the slot together", () => {
    const next = applyChange(offline({ slotStartsAt: null }), {
      date: "2026-12-02",
      slotStartsAt: "2026-12-02T04:00:00.000Z",
    });
    expect(next.slotStartsAt).toBe("2026-12-02T04:00:00.000Z");
  });

  it("going online forgets the address and the senior tier", () => {
    const next = applyChange(offline({ tier: "senior" }), { mode: "online" });
    expect(next.addressId).toBeNull();
    expect(next.tier).toBe("standard");
  });
});

describe("request bodies", () => {
  it("quote input: offline carries address and tier, online carries neither", () => {
    expect(quoteInputFor(offline({ tier: "senior" }), "p1")).toEqual({
      pujaTypeId: "p1",
      mode: "offline",
      scheduledFor: SLOT,
      addressId: "a1",
      tier: "senior",
    });
    expect(quoteInputFor(offline({ mode: "online", addressId: null }), "p1")).toEqual({
      pujaTypeId: "p1",
      mode: "online",
      scheduledFor: SLOT,
    });
  });

  it("is null until the draft can be priced", () => {
    expect(quoteInputFor(emptyDraft(), "p1")).toBeNull();
    expect(quoteInputFor(offline({ slotStartsAt: null }), "p1")).toBeNull();
    expect(quoteInputFor(offline({ addressId: null }), "p1")).toBeNull();
    expect(createInputFor(emptyDraft(), "p1")).toBeNull();
  });

  it("create input adds the devotee details, trimmed, dropping blanks", () => {
    const body = createInputFor(
      offline({
        sankalpName: " Asha Rao ",
        gotra: "  ",
        notes: "",
        familyMemberId: "f1",
        language: "hi",
      }),
      "p1",
    );
    expect(body).toMatchObject({
      pujaTypeId: "p1",
      familyMemberId: "f1",
      sankalpName: "Asha Rao",
      gotra: undefined,
      notes: undefined,
      language: "hi",
    });
  });
});
