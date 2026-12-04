"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Section } from "@/components/ui/section";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/pandit", key: "dashboard", exact: true },
  { href: "/pandit/jobs", key: "jobs", exact: false },
  { href: "/pandit/apply", key: "apply", exact: false },
  { href: "/pandit/earnings", key: "earnings", exact: false },
  { href: "/pandit/rewards", key: "rewards", exact: false },
  { href: "/pandit/penalties", key: "penalties", exact: false },
  { href: "/pandit/bank", key: "bank", exact: false },
  { href: "/pandit/training", key: "training", exact: false },
  { href: "/pandit/availability", key: "availability", exact: false },
  { href: "/pandit/notifications", key: "notifications", exact: false },
] as const;

/** Frame for the pandit portal pages: heading, tab navigation, content. */
export function PanditShell({
  title,
  lead,
  children,
}: {
  title: string;
  lead?: string;
  children: ReactNode;
}) {
  const t = useTranslations("pandit");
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
