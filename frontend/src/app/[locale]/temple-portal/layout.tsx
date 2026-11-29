import type { Metadata } from "next";
import type { ReactNode } from "react";
import { noIndex } from "@/lib/seo";

// Every page under /temple-portal is private: also noindex at the layout, so a page that forgets its own metadata is still excluded.
export const metadata: Metadata = { robots: noIndex };

/**
 * Shared by the portal (gated, see (portal)/layout.tsx) and the public login page (sign-in/),
 * which must NOT sit behind the gate.
 */
export default function TemplePortalLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
