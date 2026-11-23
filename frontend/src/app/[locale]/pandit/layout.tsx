import type { ReactNode } from "react";
import { RouteGate } from "@/components/auth/route-gate";

/** /pandit needs the pandit role (UX gate; the API enforces). */
export default function PanditLayout({ children }: { children: ReactNode }) {
  return <RouteGate require="pandit">{children}</RouteGate>;
}
