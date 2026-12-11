import type { PortalRole, TempleStatus } from "./types";

/**
 * What the portal UI offers. UX only: the API enforces by role and by temple status on every call (contract
 * decisions 2 and 3).
 *
 * - viewer: every read endpoint (stats include money) but no CSV/PDF downloads and no decisions.
 * - manager / owner: viewer + direct decisions + filing requests + exports and receipts.
 * - A suspended temple keeps read-only stats; every write is refused (409 TEMPLE_SUSPENDED).
 */
export interface Capabilities {
  canRead: true;
  /** CSV exports, receipts. */
  canExport: boolean;
  /** The role allows decisions and requests... */
  canDecide: boolean;
  /** ...and the temple status lets them happen right now. */
  canWriteNow: boolean;
  blockedReason: "viewer" | "suspended" | null;
}

export const isPortalRole = (value: unknown): value is PortalRole =>
  value === "owner" || value === "manager" || value === "viewer";

export function capabilitiesFor(role: PortalRole, templeStatus: TempleStatus): Capabilities {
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
