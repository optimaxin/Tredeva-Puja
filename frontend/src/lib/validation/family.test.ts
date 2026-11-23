import { describe, expect, it } from "vitest";
import {
  emptyFamilyForm,
  isValidIsoDate,
  toFamilyMemberInput,
  validateFamilyForm,
  type FamilyFormValues,
} from "./family";

const valid: FamilyFormValues = {
  name: "Ravi Sharma",
  relation: "father",
  gotra: "",
  dateOfBirth: "",
  nakshatra: "",
};
const check = (over: Partial<FamilyFormValues>, today = "2026-11-23") =>
  validateFamilyForm({ ...valid, ...over }, today);

describe("validateFamilyForm", () => {
  it("accepts name and relation only", () => {
    expect(check({})).toEqual({});
  });
  it("requires name and relation", () => {
    expect(validateFamilyForm(emptyFamilyForm())).toEqual({
      name: "required",
      relation: "required",
    });
  });
  it("enforces limits: name 100, gotra 60, nakshatra 40", () => {
    expect(check({ name: "x".repeat(101) }).name).toBe("tooLong");
    expect(check({ name: "x".repeat(100) }).name).toBeUndefined();
    expect(check({ gotra: "x".repeat(61) }).gotra).toBe("tooLong");
    expect(check({ nakshatra: "x".repeat(41) }).nakshatra).toBe("tooLong");
  });
  it("rejects a relation outside the contract list", () => {
    expect(check({ relation: "cousin" as never }).relation).toBe("required");
  });
  it("validates date of birth as a real, past YYYY-MM-DD date", () => {
    expect(check({ dateOfBirth: "1990-02-29" }).dateOfBirth).toBe("dateInvalid");
    expect(check({ dateOfBirth: "1992-02-29" }).dateOfBirth).toBeUndefined();
    expect(check({ dateOfBirth: "31/12/1990" }).dateOfBirth).toBe("dateInvalid");
    expect(check({ dateOfBirth: "2026-11-24" }).dateOfBirth).toBe("dateFuture");
    expect(check({ dateOfBirth: "2026-11-23" }).dateOfBirth).toBeUndefined();
  });
});

describe("isValidIsoDate", () => {
  it("checks calendar validity", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2023-02-29")).toBe(false);
    expect(isValidIsoDate("2023-13-01")).toBe(false);
    expect(isValidIsoDate("2023-1-1")).toBe(false);
  });
});

describe("toFamilyMemberInput", () => {
  it("trims and nulls empty optionals", () => {
    expect(
      toFamilyMemberInput({
        name: " Ravi ",
        relation: "father",
        gotra: " Kashyap ",
        dateOfBirth: "",
        nakshatra: " ",
      }),
    ).toEqual({
      name: "Ravi",
      relation: "father",
      gotra: "Kashyap",
      dateOfBirth: null,
      nakshatra: null,
    });
  });
});
