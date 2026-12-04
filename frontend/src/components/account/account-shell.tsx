"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Section } from "@/components/ui/section";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/account", key: "profile", exact: true },
  { href: "/account/addresses", key: "addresses", exact: false },
  { href: "/account/family", key: "family", exact: false },
  { href: "/account/bookings", key: "bookings", exact: false },
  { href: "/account/offerings", key: "offerings", exact: false },
  { href: "/account/temple-bookings", key: "templeBookings", exact: false },
  { href: "/account/subscription", key: "subscription", exact: false },
  { href: "/account/loyalty", key: "loyalty", exact: false },
  { href: "/account/referral", key: "referral", exact: false },
  { href: "/account/notifications", key: "notifications", exact: false },
] as const;

/**
 * Shared frame for the account pages: eyebrow-less page heading, a tab-style sub navigation
 * (real links, `aria-current` on the active one) and a light content area.
 */
export function AccountShell({
  title,
  lead,
  children,
}: {
  title: string;
  lead?: string;
  children: ReactNode;
}) {
  const t = useTranslations("account");
  const pathname = usePathname();

  return (
    <Section variant="ivory" underNav size="compact" innerClassName="flex flex-col gap-8">
      <header className="max-w-2xl">
        <h1 className="type-h1 text-ctx-heading">{title}</h1>
        {lead ? <p className="mt-4 type-lead text-ctx-body">{lead}</p> : null}
      </header>

      <nav aria-label={t("nav.label")} className="-mx-1 overflow-x-auto px-1">
        <ul className="flex min-w-max gap-2 border-b border-ctx-line">
          {TABS.map((tab) => {
            const active = tab.exact
              ? pathname === tab.href
              : pathname.startsWith(tab.href);
            return (
              <li key={tab.href}>
                <Link
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "-mb-px flex min-h-11 items-center border-b-2 px-4 font-ui text-base font-medium transition-colors duration-200",
                    active
                      ? "border-ctx-accent text-ctx-heading"
                      : "border-transparent text-ctx-body hover:text-ctx-heading",
                  )}
                >
                  {t(`nav.${tab.key}`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="max-w-3xl">{children}</div>
    </Section>
  );
}
