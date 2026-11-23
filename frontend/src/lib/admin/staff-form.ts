import { type Permission } from "@/lib/permissions";

export type StaffFormErrors = Partial<
  Record<"email" | "permissions", "required" | "invalid" | "none">
>;

// Deliberately simple: the API (and the person's actual sign-in) is the real check.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Add-staff form. At least one feature is required to add; editing may leave none. */
export function validateStaffForm(
  values: { email: string; permissions: readonly Permission[] },
  mode: "add" | "edit" = "add",
): StaffFormErrors {
  const errors: StaffFormErrors = {};
  if (mode === "add") {
    const email = values.email.trim();
    if (email === "") errors.email = "required";
    else if (email.length > 254 || !EMAIL.test(email)) errors.email = "invalid";
    if (values.permissions.length === 0) errors.permissions = "none";
  }
  return errors;
}

/** Same members, regardless of order. */
export function samePermissions(
  a: readonly Permission[],
  b: readonly Permission[],
): boolean {
  return a.length === b.length && a.every((p) => b.includes(p));
}
