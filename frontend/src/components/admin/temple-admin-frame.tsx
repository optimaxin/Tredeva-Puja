"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState, type ReactNode } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Link, usePathname } from "@/i18n/navigation";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import type { AdminTempleDetail } from "@/lib/temples/types";
import { cn } from "@/lib/utils";
import { TempleStatusBadge } from "./temples-admin";

const TABS = [
  { key: "overview", suffix: "" },
  { key: "offerings", suffix: "/offerings" },
  { key: "pujas", suffix: "/pujas" },
] as const;

/**
 * Header and tabs shared by the temple admin pages (overview + onboarding, offerings, pujas). Loads the
 * temple once and hands it, with a setter, to the page body.
 */
export function TempleAdminFrame({
  id,
  api = defaultApi,
  children,
}: {
  id: string;
  api?: Pick<AdminTemplesApi, "temples">;
  children: (
    temple: AdminTempleDetail,
    setTemple: (next: AdminTempleDetail) => void,
  ) => ReactNode;
}) {
  const t = useTranslations("adminTemples.frame");
  const describe = useIdentityErrorMessage();
  const pathname = usePathname();
  const load = useCallback(() => api.temples.get(id), [api, id]);
  const { state, reload } = useResource<AdminTempleDetail>(load);
  const [override, setOverride] = useState<AdminTempleDetail | null>(null);

  if (state.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  const temple = override && override.id === state.data.id ? override : state.data;
  const base = `/admin/temples/${id}`;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <Link
          href="/admin/temples"
          className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
        >
          {t("back")}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="type-h1 [overflow-wrap:anywhere] text-ctx-heading">
            {temple.name}
          </h1>
          <TempleStatusBadge status={temple.status} />
        </div>
        <p className="type-body-sm text-ctx-muted">{temple.legalName}</p>
      </header>
      <nav aria-label={t("tabs")} className="-mx-1 overflow-x-auto px-1">
        <ul className="flex min-w-max gap-2 border-b border-ctx-line">
          {TABS.map((tab) => {
            const href = `${base}${tab.suffix}`;
            const active =
              tab.suffix === "" ? pathname === base : pathname.startsWith(href);
            return (
              <li key={tab.key}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "-mb-px flex min-h-11 items-center border-b-2 px-4 font-ui text-base font-medium transition-colors",
                    active
                      ? "border-ctx-accent text-ctx-heading"
                      : "border-transparent text-ctx-body hover:text-ctx-heading",
                  )}
                >
                  {t(`tab.${tab.key}`)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {children(temple, setOverride)}
    </div>
  );
}
