import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import type { ReactNode } from "react";
import { PanditPwa } from "@/components/pandit/pandit-pwa";
import { PhoneGate } from "@/components/auth/phone-gate";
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
 * The pandit portal. Applicants are ordinary signed-in users (the `pandit` role is granted on
 * approval), so this gates on sign-in plus a verified phone number, not on the role. UX only:
 * the API enforces every call.
 */
export default function PanditLayout({ children }: { children: ReactNode }) {
  return (
    <PhoneGate>
      <PanditPwa />
      {children}
    </PhoneGate>
  );
}
