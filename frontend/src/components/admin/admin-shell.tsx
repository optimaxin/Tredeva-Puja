"use client";

import { LayoutDashboardIcon, UserCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Section } from "@/components/ui/section";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

const ITEMS = [
  { href: "/admin", key: "dashboard", exact: true, Icon: LayoutDashboardIcon },
  { href: "/admin/pandits", key: "pandits", exact: false, Icon: UserCheckIcon },
] as const;

/** Sidebar layout for /admin (a top scroller on phones). Role gating is done by the layout. */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations("admin");
  const pathname = usePathname();
  return (
    <Section
      variant="ivory"
      underNav
      size="compact"
      innerClassName="flex flex-col gap-6 lg:flex-row"
    >
      <nav
        aria-label={t("nav.label")}
        className="lg:sticky lg:top-24 lg:w-56 lg:shrink-0 lg:self-start"
      >
        <ul className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
          {ITEMS.map(({ href, key, exact, Icon }) => {
            const active = exact ? pathname === href : pathname.startsWith(href);
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-lg px-4 font-ui text-base font-medium whitespace-nowrap transition-colors",
                    active
                      ? "bg-gold/15 text-ctx-heading"
                      : "text-ctx-body hover:bg-ctx-line hover:text-ctx-heading",
                  )}
                >
                  <Icon aria-hidden="true" className="size-5" />
                  {t(`nav.${key}`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </Section>
  );
}
