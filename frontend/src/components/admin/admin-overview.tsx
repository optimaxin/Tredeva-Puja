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
import { PANDIT_STATUSES, type PanditStatus } from "@/lib/pandit-constants";

const HIGHLIGHT: PanditStatus[] = [
  "documents_submitted",
  "interview_scheduled",
  "trial_puja",
  "approved",
];

/** /admin: onboarding counts that link into the queue. */
export function AdminOverview() {
  const t = useTranslations("admin");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => adminPanditsApi.counts(), []);
  const { state, reload } = useResource(load);
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("overview.title")}</h1>
        <p className="mt-3 type-lead text-ctx-body">{t("overview.lead")}</p>
      </header>
      {state.status === "loading" ? (
        <ListSkeleton rows={2} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : (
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
      )}
    </div>
  );
}
