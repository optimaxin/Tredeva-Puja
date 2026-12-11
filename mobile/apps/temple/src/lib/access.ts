import type { Me } from "@tredeva/shared";

export type GateTarget = "loading" | "sign-in" | "not-temple" | "change-password" | "app";

/**
 * Where the root Gate sends a session (mirrors the web TempleAccessGate): signed out -> sign-in; a signed-in account that
 * is not a temple_admin (or whose session failed) -> the "not a temple account" page; an admin-issued temporary password
 * -> the forced change-password page BEFORE any /temple/* call (the API answers 403 PASSWORD_CHANGE_REQUIRED until then);
 * else the app.
 */
export function gateTarget(
  status: "loading" | "anonymous" | "authenticated" | "forbidden" | "error",
  me: Pick<Me, "mustChangePassword"> | null,
): GateTarget {
  if (status === "loading") return "loading";
  if (status === "anonymous") return "sign-in";
  if (status === "forbidden" || status === "error") return "not-temple";
  return me?.mustChangePassword ? "change-password" : "app";
}

/** Pages that are not the app proper (the Gate moves a ready session off them). */
export const GATE_PAGES: readonly string[] = ["", "sign-in", "not-temple", "change-password"];
