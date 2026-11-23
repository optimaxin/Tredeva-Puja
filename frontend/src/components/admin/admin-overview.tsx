"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { adminPanditsApi } from "@/lib/api/admin-pandits";
import { visibleNavItems } from "@/lib/admin/nav";
import { PANDIT_STATUSES, type PanditStatus } from "@/lib/pandit-constants";
import { hasPermission } from "@/lib/permissions";
import { useSession } from "@/lib/session";

const HIGHLIGHT: PanditStatus[] = [
  "documents_submitted",
  "interview_scheduled",
  "trial_puja",
  "approved",
];

/**
 * /admin: onboarding counts for people who may see pandits, and a short list of the sections
 * they can open (everyone else just sees the sections).
 */
export function AdminOverview() {
  const t = useTranslations("admin");
  const { roles, permissions } = useSession();
  const canSeePandits = hasPermission(permissions, "pandits.view");
  const sections = visibleNavItems({ roles, permissions }).filter(
    (i) => i.key !== "dashboard",
  );
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("overview.title")}</h1>
        <p className="mt-3 type-lead text-ctx-body">
          {canSeePandits ? t("overview.lead") : t("overview.leadSections")}
        </p>
      </header>
      {canSeePandits ? <PanditCounts /> : null}
      {!canSeePandits || sections.length > 0 ? (
        <section aria-labelledby="your-sections" className="flex flex-col gap-3">
          <h2 id="your-sections" className="type-h3 text-ctx-heading">
            {t("overview.sections")}
          </h2>
          {sections.length === 0 ? (
            <p className="type-body-sm text-ctx-muted">{t("overview.noSections")}</p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {sections.map((item) => (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    className="rounded-2xl block focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    <Card interactive>
                      <span className="type-label text-ctx-heading">
                        {t(`nav.${item.key}`)}
                      </span>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}

function PanditCounts() {
  const t = useTranslations("admin");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => adminPanditsApi.counts(), []);
  const { state, reload } = useResource(load);
  if (state.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (state.status === "error") {
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {describe(state.error)}
      </ErrorNotice>
    );
  }
  return (
    <ul className="grid gap-4 sm:grid-cols-2" aria-label={t("overview.countsLabel")}>
      {HIGHLIGHT.concat(PANDIT_STATUSES.filter((s) => !HIGHLIGHT.includes(s))).map(
        (status) => (
          <li key={status}>
            <Link
              href={`/admin/pandits?status=${status}`}
              className="rounded-2xl block focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <Card interactive className="flex items-center justify-between gap-4">
                <span className="type-label text-ctx-heading">
                  {t(`status.${status}`)}
                </span>
                <span className="type-h2 text-ctx-heading">
                  {state.data[status] ?? 0}
                </span>
              </Card>
            </Link>
          </li>
        ),
      )}
    </ul>
  );
}
