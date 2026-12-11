/**
 * Client-side rules for the new password (same as the web temple portal, lib/pandit/password.ts): at least 10
 * characters, with a letter and a digit, different from the temporary one, typed twice. Firebase enforces its own too.
 */
export const MIN_NEW_PASSWORD = 10;
export const MAX_NEW_PASSWORD = 128;

export type PasswordChangeErrors = Partial<
  Record<"current" | "next" | "confirm", "required" | "short" | "long" | "same" | "weak" | "mismatch">
>;

export function validatePasswordChange(v: { current: string; next: string; confirm: string }): PasswordChangeErrors {
  const e: PasswordChangeErrors = {};
  if (!v.current) e.current = "required";
  if (!v.next) e.next = "required";
  else if (v.next.length < MIN_NEW_PASSWORD) e.next = "short";
  else if (v.next.length > MAX_NEW_PASSWORD) e.next = "long";
  else if (!/[A-Za-z]/.test(v.next) || !/\d/.test(v.next)) e.next = "weak";
  else if (v.next === v.current) e.next = "same";
  if (!v.confirm) e.confirm = "required";
  else if (v.confirm !== v.next) e.confirm = "mismatch";
  return e;
}
