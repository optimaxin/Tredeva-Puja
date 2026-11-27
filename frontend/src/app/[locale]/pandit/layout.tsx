import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import type { ReactNode } from "react";
import { routing } from "@/i18n/routing";

export async function generateMetadata({
  params,
}: LayoutProps<"/[locale]/pandit">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  return {
    // One manifest per locale so the install scope (/en/pandit/) stays inside the portal.
    manifest: `/pandit-${locale}.webmanifest`,
    appleWebApp: { capable: true, title: "Tredeva Pandit", statusBarStyle: "default" },
  };
}

/**
 * Shared by the portal (gated, see (portal)/layout.tsx) and the public pandit login page
 * (sign-in/), which must NOT sit behind the gate.
 */
export default function PanditLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
