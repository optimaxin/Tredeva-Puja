"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Section } from "@/components/ui/section";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { useOptionalTemplePortal } from "./portal-context";

const TABS = [
  { href: "/temple-portal", key: "dashboard", exact: true },
  { href: "/temple-portal/chadawa", key: "chadawa", exact: false },
  { href: "/temple-portal/bookings", key: "bookings", exact: false },
  { href: "/temple-portal/slots", key: "slots", exact: false },
  { href: "/temple-portal/offerings", key: "offerings", exact: false },
  { href: "/temple-portal/pujas", key: "pujas", exact: false },
  { href: "/temple-portal/requests", key: "requests", exact: false },
  { href: "/temple-portal/settlements", key: "settlements", exact: false },
  { href: "/temple-portal/account", key: "account", exact: false },
] as const;

/**
 * Frame for the temple portal pages: the temple's name, the signed-in role, a suspended-temple
 * banner, the section tabs and the page. `wide` lets dashboards and tables use the full width.
 */
export function TempleShell({
  title,
  lead,
  actions,
  children,
  wide = true,
}: {
  title: string;
  lead?: string;
  actions?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const t = useTranslations("templePortal");
  const pathname = usePathname();
  const portal = useOptionalTemplePortal();
  const suspended = portal?.me.temple.status === "suspended";

  return (
    <Section variant="ivory" underNav size="compact" innerClassName="flex flex-col gap-6">
      {portal ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 type-body-sm text-ctx-muted">
          <span className="font-semibold [overflow-wrap:anywhere] text-ctx-heading">
            {portal.templeName}
          </span>
          <span aria-hidden="true">·</span>
          <span>{portal.me.temple.city}</span>
          <Badge variant="neutral" data-testid="role-badge">
            {t(`role.${portal.me.user.portalRole}`)}
          </Badge>
        </p>
      ) : null}

      {suspended ? (
        <div
          role="status"
          data-testid="suspended-banner"
          className="rounded-lg border border-warning/50 bg-warning/10 p-4 type-body-sm text-warning-ink"
        >
          <p className="font-semibold">{t("suspended.title")}</p>
          <p className="mt-1">{t("suspended.body")}</p>
        </div>
      ) : null}

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl min-w-0">
          <h1 className="type-h1 [overflow-wrap:anywhere] text-ctx-heading">{title}</h1>
          {lead ? <p className="mt-3 type-lead text-ctx-body">{lead}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-3">{actions}</div> : null}
      </header>

      {portal ? (
        <nav aria-label={t("nav.label")} className="-mx-1 overflow-x-auto px-1">
          <ul className="flex min-w-max gap-1 border-b border-ctx-line">
            {TABS.filter((tab) => tab.key !== "requests" || portal.caps.canDecide).map(
              (tab) => {
                const active = tab.exact
                  ? pathname === tab.href
                  : pathname.startsWith(tab.href);
                return (
                  <li key={tab.href}>
                    <Link
                      href={tab.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "-mb-px flex min-h-11 items-center border-b-2 px-3 font-ui text-base font-medium whitespace-nowrap transition-colors duration-200",
                        active
                          ? "border-ctx-accent text-ctx-heading"
                          : "border-transparent text-ctx-body hover:text-ctx-heading",
                      )}
                    >
                      {t(`nav.${tab.key}`)}
                    </Link>
                  </li>
                );
              },
            )}
          </ul>
        </nav>
      ) : null}

      <div className={cn("min-w-0", wide ? "" : "max-w-3xl")}>{children}</div>
    </Section>
  );
}
