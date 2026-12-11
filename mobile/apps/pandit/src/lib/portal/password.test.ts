import { describe, expect, it } from "vitest";
import { validatePasswordChange } from "./password";

describe("validatePasswordChange", () => {
  const ok = {
    current: "Temp-pass-9876",
    next: "Brand-new-pass1",
    confirm: "Brand-new-pass1",
  };

  it("accepts a good change", () => {
    expect(validatePasswordChange(ok)).toEqual({});
  });

  it("requires every field", () => {
    expect(validatePasswordChange({ current: "", next: "", confirm: "" })).toEqual({
      current: "required",
      next: "required",
      confirm: "required",
    });
  });

  it("enforces length, letters and digits, and a different password", () => {
    expect(
      validatePasswordChange({ ...ok, next: "short1", confirm: "short1" }).next,
    ).toBe("short");
    expect(
      validatePasswordChange({ ...ok, next: "x".repeat(129), confirm: "x".repeat(129) })
        .next,
    ).toBe("long");
    expect(
      validatePasswordChange({
        ...ok,
        next: "onlylettersnodigits",
        confirm: "onlylettersnodigits",
      }).next,
    ).toBe("weak");
    expect(
      validatePasswordChange({ ...ok, next: "1234567890123", confirm: "1234567890123" })
        .next,
    ).toBe("weak");
    expect(
      validatePasswordChange({
        current: "Same-pass-12345",
        next: "Same-pass-12345",
        confirm: "Same-pass-12345",
      }).next,
    ).toBe("same");
  });

  it("requires the two new passwords to match", () => {
    expect(validatePasswordChange({ ...ok, confirm: "Different-pass2" })).toEqual({
      confirm: "mismatch",
    });
  });
});
