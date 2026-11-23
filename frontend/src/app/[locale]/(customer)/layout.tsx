import type { ReactNode } from "react";
import { RouteGate } from "@/components/auth/route-gate";

/** Everything in the (customer) group needs a signed-in user (UX gate; the API enforces). */
export default function CustomerLayout({ children }: { children: ReactNode }) {
  return <RouteGate require="signed-in">{children}</RouteGate>;
}
