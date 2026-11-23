import type { ReactNode } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { RouteGate } from "@/components/auth/route-gate";

/**
 * /admin is open to admin, super_admin, and staff with at least one feature. Each section then
 * checks its own feature (UX gate only; the API enforces).
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <RouteGate require="staff-area">
      <AdminShell>{children}</AdminShell>
    </RouteGate>
  );
}
