import { describe, expect, it } from "vitest";
import { samePermissions, validateStaffForm } from "./staff-form";

describe("validateStaffForm (add)", () => {
  it("accepts an email and at least one feature", () => {
    expect(validateStaffForm({ email: "a@b.in", permissions: ["users.view"] })).toEqual(
      {},
    );
  });
  it("asks for the email", () => {
    expect(validateStaffForm({ email: "  ", permissions: ["users.view"] })).toEqual({
      email: "required",
    });
  });
  it("rejects malformed emails", () => {
    for (const bad of ["nope", "a@b", "a b@c.in", "@c.in", "a@@c.in"]) {
      expect(
        validateStaffForm({ email: bad, permissions: ["users.view"] }).email,
        bad,
      ).toBe("invalid");
    }
  });
  it("needs at least one feature", () => {
    expect(validateStaffForm({ email: "a@b.in", permissions: [] })).toEqual({
      permissions: "none",
    });
  });
  it("reports both problems together", () => {
    expect(validateStaffForm({ email: "", permissions: [] })).toEqual({
      email: "required",
      permissions: "none",
    });
  });
});

describe("validateStaffForm (edit)", () => {
  it("allows emptying the set (parks the person with no access)", () => {
    expect(validateStaffForm({ email: "", permissions: [] }, "edit")).toEqual({});
  });
});

describe("samePermissions", () => {
  it("ignores order", () => {
    expect(
      samePermissions(["users.view", "pandits.view"], ["pandits.view", "users.view"]),
    ).toBe(true);
    expect(samePermissions(["users.view"], ["users.view", "pandits.view"])).toBe(false);
    expect(samePermissions([], [])).toBe(true);
  });
});
