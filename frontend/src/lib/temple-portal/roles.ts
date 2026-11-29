import type { PortalRole, TempleStatus } from "./types";

/**
 * What the portal UI offers. UX only: the API enforces by role and by temple status on every
 * call (docs/TEMPLE_PORTAL_CONTRACT.md decisions 2 and 3).
 *
 * - viewer: every read endpoint (stats include money) but no CSV/PDF downloads and no decisions.
 * - manager: viewer + direct decisions + filing requests + exports and receipts.
 * - owner: manager.
 * - A suspended temple keeps read-only stats; every write is refused (409 TEMPLE_SUSPENDED), so
 *   the UI disables writes and says why.
 */
export interface Capabilities {
  /** Read stats, lists and settlements. */
  canRead: true;
  /** CSV exports, receipts. */
  canExport: boolean;
  /** Pause/resume, edit text, slot changes, filing and withdrawing requests: the role allows it... */
  canDecide: boolean;
  /** ...and the temple status lets it happen right now. */
  canWriteNow: boolean;
  /** The reason a write control is disabled, for a visible explanation. */
  blockedReason: "viewer" | "suspended" | null;
}

export const isPortalRole = (value: unknown): value is PortalRole =>
  value === "owner" || value === "manager" || value === "viewer";

export function capabilitiesFor(
  role: PortalRole,
  templeStatus: TempleStatus,
): Capabilities {
  const manager = role === "owner" || role === "manager";
  const suspended = templeStatus === "suspended";
  return {
    canRead: true,
    canExport: manager,
    canDecide: manager,
    canWriteNow: manager && !suspended,
    blockedReason: !manager ? "viewer" : suspended ? "suspended" : null,
  };
}
