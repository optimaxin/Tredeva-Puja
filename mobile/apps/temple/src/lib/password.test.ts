import { describe, expect, it } from "vitest";
import { validatePasswordChange } from "./password";

const ok = { current: "Temp0rary!x", next: "Newpassword1", confirm: "Newpassword1" };

describe("validatePasswordChange", () => {
  it("accepts a good change", () => {
    expect(validatePasswordChange(ok)).toEqual({});
  });
  it("requires every field", () => {
    expect(validatePasswordChange({ current: "", next: "", confirm: "" })).toEqual({ current: "required", next: "required", confirm: "required" });
  });
  it("enforces length, letters and digits", () => {
    expect(validatePasswordChange({ ...ok, next: "short1A", confirm: "short1A" }).next).toBe("short");
    expect(validatePasswordChange({ ...ok, next: "x".repeat(129), confirm: "x".repeat(129) }).next).toBe("long");
    expect(validatePasswordChange({ ...ok, next: "onlyletterslong", confirm: "onlyletterslong" }).next).toBe("weak");
    expect(validatePasswordChange({ ...ok, next: "1234567890123", confirm: "1234567890123" }).next).toBe("weak");
  });
  it("rejects reusing the temporary password and mismatches", () => {
    expect(validatePasswordChange({ ...ok, current: "Newpassword1" }).next).toBe("same");
    expect(validatePasswordChange({ ...ok, confirm: "Different12345" }).confirm).toBe("mismatch");
  });
});
