"use client";

import { useLocale, useTranslations } from "next-intl";
import { ErrorNotice, ListSkeleton } from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import type { PanditApplication } from "@/lib/api/pandit";
import { computeMissing, CHECKLIST_KEYS } from "@/lib/pandit/application";
import { formatDateTime } from "./format";
import { PanditShell } from "./pandit-shell";
import { StatusBadge } from "./status";
import { StatusStepper } from "./status-stepper";
import { OnboardingChecklist } from "./onboarding-checklist";
import { useApplication } from "./use-application";
import { useIdentityErrorMessage } from "@/components/account/feedback";

/** /pandit: where the application stands and what to do next. */
export function PanditDashboard() {
  const t = useTranslations("pandit");
  const describe = useIdentityErrorMessage();
  const { state, reload } = useApplication();

  return (
    <PanditShell title={t("dashboard.title")} lead={t("dashboard.lead")}>
      {state.status === "loading" ? (
        <ListSkeleton rows={2} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : state.data === null ? (
        <StartCard />
      ) : (
        <ApplicationOverview app={state.data} />
      )}
    </PanditShell>
  );
}

/** No profile yet: pandit accounts come from the public hiring form, not from here. */
function StartCard() {
  const t = useTranslations("pandit.dashboard");
  return (
    <Card className="flex flex-col gap-4" data-testid="no-profile">
      <h2 className="type-h3 text-ctx-heading">{t("noProfileTitle")}</h2>
      <p className="type-body text-ctx-body">{t("noProfileBody")}</p>
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/become-a-pandit">{t("noProfileCta")}</Link>
        </Button>
        <Button asChild variant="secondary-light">
          <Link href="/become-a-pandit/status">{t("noProfileStatus")}</Link>
        </Button>
      </div>
    </Card>
  );
}

function ApplicationOverview({ app }: { app: PanditApplication }) {
  const t = useTranslations("pandit.dashboard");
  const locale = useLocale();
  const missing = computeMissing(app);
  const done = CHECKLIST_KEYS.length - missing.length;
  const offPath =
    app.status === "rejected" ||
    app.status === "suspended" ||
    app.status === "deactivated";

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="type-h3 text-ctx-heading">{t("statusHeading")}</h2>
          <StatusBadge status={app.status} />
        </div>
        <p className="type-body text-ctx-body">{t(`help.${app.status}`)}</p>
        {offPath ? null : <StatusStepper status={app.status} />}
        {app.reviewNote ? (
          <div
            className="rounded-lg border border-ctx-line bg-cream p-4"
            data-testid="review-note"
          >
            <p className="type-label text-ctx-heading">{t("reviewNote")}</p>
            <p className="mt-1 type-body-sm whitespace-pre-wrap text-ctx-body">
              {app.reviewNote}
            </p>
          </div>
        ) : null}
        {app.interview && app.status === "interview_scheduled" ? (
          <div className="rounded-lg border border-ctx-accent bg-gold/10 p-4">
            <p className="type-label text-ctx-heading">{t("interviewTitle")}</p>
            <p className="mt-1 type-body-sm text-ctx-body">
              {formatDateTime(app.interview.scheduledAt, locale)}
            </p>
            <Button asChild variant="primary-light" size="sm" className="mt-3">
              <a href={app.interview.meetUrl} target="_blank" rel="noopener noreferrer">
                {t("joinMeet")}
              </a>
            </Button>
          </div>
        ) : null}
      </Card>

      {app.status === "trial_puja" ? <OnboardingChecklist app={app} /> : null}

      {app.status === "pending" ? (
        <Card className="flex flex-col gap-4">
          <h2 className="type-h3 text-ctx-heading">{t("progressTitle")}</h2>
          <p className="type-body text-ctx-body">
            {t("progressCount", { done, total: CHECKLIST_KEYS.length })}
          </p>
          <progress
            className="h-2 w-full overflow-hidden rounded-pill accent-[var(--gold,#c9a227)]"
            max={CHECKLIST_KEYS.length}
            value={done}
            aria-label={t("progressTitle")}
          />
          <div>
            <Button asChild>
              <Link href="/pandit/apply">{done === 0 ? t("begin") : t("continue")}</Link>
            </Button>
          </div>
        </Card>
      ) : null}

      {app.status !== "pending" && app.status !== "deactivated" ? (
        <Card className="flex flex-col gap-3">
          <h2 className="type-h3 text-ctx-heading">{t("nextTitle")}</h2>
          <ul className="flex flex-wrap gap-3">
            <li>
              <Button asChild variant="secondary-light" size="sm">
                <Link href="/pandit/training">{t("goTraining")}</Link>
              </Button>
            </li>
            <li>
              <Button asChild variant="secondary-light" size="sm">
                <Link href="/pandit/availability">{t("goAvailability")}</Link>
              </Button>
            </li>
            {app.status === "approved" ? (
              <li>
                <Badge variant={app.isOnline ? "success" : "neutral"}>
                  {app.isOnline ? t("online") : t("offline")}
                </Badge>
              </li>
            ) : null}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
