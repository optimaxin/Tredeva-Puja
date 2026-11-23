import type { ReactNode } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { RouteGate } from "@/components/auth/route-gate";

/** /admin needs the admin or super_admin role (UX gate; the API enforces). */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <RouteGate require="admin">
      <AdminShell>{children}</AdminShell>
    </RouteGate>
  );
}
