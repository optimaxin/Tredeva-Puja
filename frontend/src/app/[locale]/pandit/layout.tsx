import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import type { ReactNode } from "react";
import { PanditAccessGate } from "@/components/pandit/pandit-access-gate";
import { PanditPwa } from "@/components/pandit/pandit-pwa";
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
 * The pandit portal. Accounts are created by an admin from a passed hiring application (the
 * `pandit` role is granted then), so this gates on sign-in and on the first-login password
 * change, not on the role or a verified phone. UX only: the API enforces every call.
 */
export default function PanditLayout({ children }: { children: ReactNode }) {
  return (
    <PanditAccessGate>
      <PanditPwa />
      {children}
    </PanditAccessGate>
  );
}
