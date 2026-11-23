import type { ReactNode } from "react";
import { RouteGate } from "@/components/auth/route-gate";

/** /admin needs the admin or super_admin role (UX gate; the API enforces). */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <RouteGate require="admin">{children}</RouteGate>;
}
