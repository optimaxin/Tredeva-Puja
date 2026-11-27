import type { ReactNode } from "react";
import { PanditAccessGate } from "@/components/pandit/pandit-access-gate";
import { PanditPwa } from "@/components/pandit/pandit-pwa";

/**
 * The pandit portal (everything under /pandit except /pandit/sign-in, which is public). Accounts
 * are created by an admin from a passed hiring application (the `pandit` role is granted then),
 * so this gates on sign-in and on the first-login password change, not on the role or a
 * verified phone. Signed-out visitors are sent to /pandit/sign-in. UX only: the API enforces
 * every call.
 */
export default function PanditPortalLayout({ children }: { children: ReactNode }) {
  return (
    <PanditAccessGate>
      <PanditPwa />
      {children}
    </PanditAccessGate>
  );
}
