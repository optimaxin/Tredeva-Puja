import { describe, expect, it } from "vitest";
import {
  buildLinkPatch,
  buildOfferingTextPatch,
  buildSlotCapacity,
  buildSlotCreate,
  slotEditable,
  slotReopenable,
} from "./direct";

const NOW = new Date("2026-11-30T00:00:00Z");

describe("buildOfferingTextPatch", () => {
  const initial = { name: "Flowers", nameHi: "फूल", description: "", descriptionHi: "" };
  it("sends only the fields that changed, blanks as null", () => {
    expect(
      buildOfferingTextPatch(initial, {
        ...initial,
        name: " Fresh flowers ",
        nameHi: "",
      }),
    ).toEqual({ ok: true, patch: { name: "Fresh flowers", nameHi: null } });
  });
  it("nothing changed is its own problem", () => {
    expect(buildOfferingTextPatch(initial, initial)).toEqual({
      ok: false,
      problem: "nothing",
    });
  });
  it("a name needs 2 to 120 characters; long text is refused", () => {
    expect(buildOfferingTextPatch(initial, { ...initial, name: "F" })).toEqual({
      ok: false,
      problem: "name",
    });
    expect(
      buildOfferingTextPatch(initial, { ...initial, description: "x".repeat(1001) }),
    ).toEqual({
      ok: false,
      problem: "long",
    });
  });
});

describe("buildSlotCreate", () => {
  const draft = { starts: "2026-12-01T06:30", ends: "2026-12-01T07:30", capacity: "20" };
  it("turns IST wall-clock times into instants", () => {
    expect(buildSlotCreate(draft, 50, NOW)).toEqual({
      ok: true,
      body: {
        startsAt: "2026-12-01T01:00:00.000Z",
        endsAt: "2026-12-01T02:00:00.000Z",
        capacity: 20,
      },
    });
  });
  it("must start in the future (IST), end after the start, and fit the puja capacity", () => {
    expect(
      buildSlotCreate(
        { ...draft, starts: "2026-11-30T05:00", ends: "2026-11-30T06:00" },
        50,
        NOW,
      ),
    ).toEqual({ ok: false, problem: "past" });
    // exactly 24 hours is fine, more is not
    expect(buildSlotCreate({ ...draft, ends: "2026-12-02T06:30" }, 50, NOW).ok).toBe(
      true,
    );
    expect(buildSlotCreate({ ...draft, ends: "2026-12-02T06:31" }, 50, NOW)).toEqual({
      ok: false,
      problem: "tooLong",
    });
    expect(buildSlotCreate({ ...draft, ends: "2026-12-01T06:30" }, 50, NOW)).toEqual({
      ok: false,
      problem: "order",
    });
    expect(buildSlotCreate({ ...draft, starts: "" }, 50, NOW)).toEqual({
      ok: false,
      problem: "times",
    });
    expect(buildSlotCreate({ ...draft, capacity: "0" }, 50, NOW)).toEqual({
      ok: false,
      problem: "capacity",
    });
    expect(buildSlotCreate({ ...draft, capacity: "51" }, 50, NOW)).toEqual({
      ok: false,
      problem: "tooMany",
    });
    expect(buildSlotCreate({ ...draft, capacity: "50" }, 50, NOW).ok).toBe(true);
  });
});

describe("buildSlotCapacity", () => {
  it("never below the seats already booked, never above the puja capacity", () => {
    expect(buildSlotCapacity("10", 4, 50)).toEqual({ ok: true, patch: { capacity: 10 } });
    expect(buildSlotCapacity("4", 4, 50).ok).toBe(true);
    expect(buildSlotCapacity("3", 4, 50)).toEqual({ ok: false, problem: "belowBooked" });
    expect(buildSlotCapacity("51", 4, 50)).toEqual({ ok: false, problem: "tooMany" });
    expect(buildSlotCapacity("51", 4, null).ok).toBe(true);
    expect(buildSlotCapacity("x", 4, 50)).toEqual({ ok: false, problem: "capacity" });
  });
});

describe("buildLinkPatch", () => {
  it("blank clears the link, an https URL sets it, anything else is refused", () => {
    expect(buildLinkPatch("streamUrl", "  ")).toEqual({
      ok: true,
      patch: { streamUrl: null },
    });
    expect(buildLinkPatch("recordingUrl", " https://youtu.be/abc ")).toEqual({
      ok: true,
      patch: { recordingUrl: "https://youtu.be/abc" },
    });
    expect(buildLinkPatch("streamUrl", "http://youtu.be/abc")).toEqual({
      ok: false,
      problem: "url",
    });
    expect(buildLinkPatch("streamUrl", "javascript:alert(1)")).toEqual({
      ok: false,
      problem: "url",
    });
    expect(buildLinkPatch("streamUrl", "not a url")).toEqual({
      ok: false,
      problem: "url",
    });
  });
});

describe("slotEditable and slotReopenable", () => {
  it("a past or cancelled slot is not editable", () => {
    expect(slotEditable({ status: "open", endsAt: "2026-12-01T02:00:00Z" }, NOW)).toBe(
      true,
    );
    expect(slotEditable({ status: "open", endsAt: "2026-11-29T02:00:00Z" }, NOW)).toBe(
      false,
    );
    expect(
      slotEditable({ status: "cancelled", endsAt: "2026-12-01T02:00:00Z" }, NOW),
    ).toBe(false);
  });
  it("only a closed slot that has not started can be reopened", () => {
    expect(
      slotReopenable({ status: "closed", startsAt: "2026-12-01T01:00:00Z" }, NOW),
    ).toBe(true);
    expect(
      slotReopenable({ status: "closed", startsAt: "2026-11-29T01:00:00Z" }, NOW),
    ).toBe(false);
    expect(
      slotReopenable({ status: "open", startsAt: "2026-12-01T01:00:00Z" }, NOW),
    ).toBe(false);
  });
});
