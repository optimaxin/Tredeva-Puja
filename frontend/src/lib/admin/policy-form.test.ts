import { describe, expect, it } from "vitest";
import {
  BODY_MAX,
  emptyPolicyForm,
  formToPolicyInput,
  nextVersion,
  TITLE_MAX,
  validatePolicyForm,
} from "./policy-form";

describe("validatePolicyForm", () => {
  it("needs an English title and body; Hindi is optional", () => {
    expect(validatePolicyForm(emptyPolicyForm())).toEqual({
      titleEn: "required",
      bodyEn: "required",
    });
    expect(
      validatePolicyForm({
        ...emptyPolicyForm(),
        titleEn: "Agreement",
        bodyEn: "# Terms",
      }),
    ).toEqual({});
  });

  it("caps the lengths", () => {
    const f = {
      ...emptyPolicyForm(),
      titleEn: "x".repeat(TITLE_MAX + 1),
      titleHi: "x".repeat(TITLE_MAX + 1),
      bodyEn: "x".repeat(BODY_MAX + 1),
      bodyHi: "x".repeat(BODY_MAX + 1),
    };
    expect(validatePolicyForm(f)).toEqual({
      titleEn: "tooLong",
      titleHi: "tooLong",
      bodyEn: "tooLong",
      bodyHi: "tooLong",
    });
  });
});

describe("formToPolicyInput", () => {
  it("trims and omits empty Hindi fields", () => {
    expect(
      formToPolicyInput({
        kind: "privacy",
        titleEn: " Privacy ",
        titleHi: "  ",
        bodyEn: "  text  ",
        bodyHi: "",
        required: false,
      }),
    ).toEqual({ kind: "privacy", titleEn: "Privacy", bodyEn: "text", required: false });
  });

  it("keeps Hindi when given", () => {
    expect(
      formToPolicyInput({
        ...emptyPolicyForm("code_of_conduct"),
        titleEn: "T",
        titleHi: "शीर्षक",
        bodyEn: "B",
        bodyHi: "पाठ",
      }),
    ).toMatchObject({ titleHi: "शीर्षक", bodyHi: "पाठ" });
  });
});

describe("nextVersion", () => {
  it("is one more than the highest version of that kind", () => {
    const list = [
      { kind: "privacy" as const, version: 1 },
      { kind: "privacy" as const, version: 3 },
      { kind: "pandit_agreement" as const, version: 7 },
    ];
    expect(nextVersion(list, "privacy")).toBe(4);
    expect(nextVersion(list, "code_of_conduct")).toBe(1);
  });
});
