import type { ReactNode } from "react";
import { TempleAccessGate } from "@/components/temple-portal/temple-access-gate";

/**
 * The temple portal (everything under /temple-portal except /temple-portal/sign-in). Accounts
 * are issued by an administrator (role `temple_admin` + a membership of one temple), so this
 * gates on that role, then on the first-login password change, then on the membership. UX only:
 * the API resolves the temple from the membership on every call and enforces the role.
 */
export default function TemplePortalGateLayout({ children }: { children: ReactNode }) {
  return <TempleAccessGate>{children}</TempleAccessGate>;
}
