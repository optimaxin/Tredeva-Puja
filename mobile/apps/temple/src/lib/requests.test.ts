import { describe, expect, it } from "vitest";
import {
  KIND_TARGET,
  buildOfferingChangeAmount,
  buildOfferingCreate,
  buildProfileChange,
  buildPujaChangePrice,
  buildPujaCreate,
  buildSlotCancel,
  canWithdraw,
  reasonProblem,
  toCreateInput,
} from "./requests";
import { REQUEST_KINDS } from "./types";

const fixed = { mode: "fixed" as const, amount: "501", min: "", max: "" };

describe("reasonProblem", () => {
  it("needs 3 to 1000 characters after trimming", () => {
    expect(reasonProblem("ab")).toBe("reasonShort");
    expect(reasonProblem("  a  ")).toBe("reasonShort");
    expect(reasonProblem("abc")).toBeNull();
    expect(reasonProblem("x".repeat(1000))).toBeNull();
    expect(reasonProblem("x".repeat(1001))).toBe("reasonLong");
  });
});

describe("buildOfferingCreate", () => {
  const base = {
    ...fixed,
    name: " Rudra Abhishek ",
    nameHi: "",
    description: "",
    descriptionHi: " हिंदी ",
  };
  it("builds a fixed-amount payload with a slug from the name, blanks as null", () => {
    expect(buildOfferingCreate(base)).toEqual({
      ok: true,
      payload: {
        slug: "rudra-abhishek",
        name: "Rudra Abhishek",
        nameHi: null,
        description: null,
        descriptionHi: "हिंदी",
        amountPaise: 50_100,
      },
    });
  });
  it("a custom amount sends null amount with min and max", () => {
    expect(
      buildOfferingCreate({ ...base, mode: "custom", min: "101", max: "5,000" }),
    ).toMatchObject({
      ok: true,
      payload: { amountPaise: null, minPaise: 10_100, maxPaise: 500_000 },
    });
  });
  it("reports the first problem", () => {
    expect(buildOfferingCreate({ ...base, name: "A" })).toEqual({
      ok: false,
      problem: "name",
    });
    expect(buildOfferingCreate({ ...base, name: "दान" })).toEqual({
      ok: false,
      problem: "slug",
    });
    expect(buildOfferingCreate({ ...base, amount: "0" })).toEqual({
      ok: false,
      problem: "amount",
    });
    expect(buildOfferingCreate({ ...base, amount: "12.345" })).toEqual({
      ok: false,
      problem: "amount",
    });
    expect(
      buildOfferingCreate({ ...base, mode: "custom", min: "500", max: "100" }),
    ).toEqual({
      ok: false,
      problem: "range",
    });
  });
});

describe("buildOfferingChangeAmount", () => {
  it("fixed and custom", () => {
    expect(buildOfferingChangeAmount(fixed)).toEqual({
      ok: true,
      payload: { amountPaise: 50_100 },
    });
    expect(
      buildOfferingChangeAmount({ mode: "custom", amount: "", min: "10", max: "20" }),
    ).toEqual({
      ok: true,
      payload: { amountPaise: null, minPaise: 1000, maxPaise: 2000 },
    });
    expect(buildOfferingChangeAmount({ ...fixed, amount: "" })).toEqual({
      ok: false,
      problem: "amount",
    });
  });
});

describe("buildPujaCreate", () => {
  const base = {
    pujaTypeId: "pt-1",
    price: "1500",
    capacity: "50",
    modes: ["recording", "live"] as ("live" | "in_person" | "recording")[],
    description: " ",
    descriptionHi: "",
  };
  it("orders the modes canonically and nulls blank text", () => {
    expect(buildPujaCreate(base)).toEqual({
      ok: true,
      payload: {
        pujaTypeId: "pt-1",
        pricePaise: 150_000,
        viewingModes: ["live", "recording"],
        capacity: 50,
        description: null,
        descriptionHi: null,
      },
    });
  });
  it("problems", () => {
    expect(buildPujaCreate({ ...base, pujaTypeId: "" })).toEqual({
      ok: false,
      problem: "puja",
    });
    expect(buildPujaCreate({ ...base, price: "abc" })).toEqual({
      ok: false,
      problem: "price",
    });
    expect(buildPujaCreate({ ...base, capacity: "0" })).toEqual({
      ok: false,
      problem: "capacity",
    });
    expect(buildPujaCreate({ ...base, capacity: "1.5" })).toEqual({
      ok: false,
      problem: "capacity",
    });
    expect(buildPujaCreate({ ...base, modes: [] })).toEqual({
      ok: false,
      problem: "modes",
    });
  });
});

describe("buildPujaChangePrice, buildSlotCancel, buildProfileChange", () => {
  it("price in rupees to paise", () => {
    expect(buildPujaChangePrice("251.50")).toEqual({
      ok: true,
      payload: { pricePaise: 25_150 },
    });
    expect(buildPujaChangePrice("")).toEqual({ ok: false, problem: "price" });
  });
  it("slot cancel has an empty payload", () => {
    expect(buildSlotCancel()).toEqual({ ok: true, payload: {} });
  });
  it("profile change needs one language and sends only what is filled", () => {
    expect(
      buildProfileChange({ description: " Old temple ", descriptionHi: "" }),
    ).toEqual({
      ok: true,
      payload: { description: "Old temple" },
    });
    expect(buildProfileChange({ description: "", descriptionHi: " " })).toEqual({
      ok: false,
      problem: "empty",
    });
    expect(
      buildProfileChange({ description: "x".repeat(1001), descriptionHi: "" }),
    ).toEqual({
      ok: false,
      problem: "long",
    });
  });
});

describe("toCreateInput", () => {
  it("sends targetId only for kinds that have a target, and trims the reason", () => {
    expect(
      toCreateInput("puja_change_price", { pricePaise: 1 }, "  because  ", "p1"),
    ).toEqual({
      kind: "puja_change_price",
      targetId: "p1",
      payload: { pricePaise: 1 },
      reason: "because",
    });
    expect(toCreateInput("offering_create", { name: "x" }, "reason", "ignored")).toEqual({
      kind: "offering_create",
      payload: { name: "x" },
      reason: "reason",
    });
  });
  it("every kind is mapped", () => {
    expect(Object.keys(KIND_TARGET).sort()).toEqual([...REQUEST_KINDS].sort());
  });
});

describe("canWithdraw", () => {
  it("an owner withdraws any, a manager their own, a viewer none", () => {
    expect(canWithdraw("owner", "Asha", "Ravi")).toBe(true);
    expect(canWithdraw("manager", "Asha", "Asha")).toBe(true);
    expect(canWithdraw("manager", " Asha ", "Asha")).toBe(true);
    expect(canWithdraw("manager", "Asha", "Ravi")).toBe(false);
    expect(canWithdraw("viewer", "Asha", "Asha")).toBe(false);
  });
  it("when a name is unknown the API decides (the button is offered)", () => {
    expect(canWithdraw("manager", null, "Ravi")).toBe(true);
    expect(canWithdraw("manager", "Asha", null)).toBe(true);
  });
});
