"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { StatusBadge } from "@/components/bookings/status-badge";
import { useRealtimeEvent } from "@/components/realtime/realtime-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import {
  panditJobsApi as defaultApi,
  type JobScope,
  type JobSummary,
  type PanditJobsApi,
} from "@/lib/api/pandit-jobs";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";

const SCOPES: readonly JobScope[] = ["today", "upcoming", "past"];

type State =
  | { status: "loading" }
  | { status: "ready"; items: JobSummary[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

/** Today / upcoming / past jobs of the signed-in pandit. Refreshes when a booking status changes. */
export function ScheduleList({
  api = defaultApi,
  refreshKey = 0,
}: {
  api?: Pick<PanditJobsApi, "list">;
  /** Bumped by the parent (an offer was accepted) to re-read the list. */
  refreshKey?: number;
}) {
  const t = useTranslations("jobs.schedule");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [scope, setScope] = useState<JobScope>("today");
  const [state, setState] = useState<State>({ status: "loading" });
  const [version, setVersion] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.list({ scope }).then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, scope, version, refreshKey]);

  useRealtimeEvent("booking.status", () => setVersion((n) => n + 1));

  const choose = useCallback((next: JobScope) => {
    setState({ status: "loading" });
    setScope(next);
  }, []);

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    try {
      const page = await api.list({ scope, cursor: state.nextCursor });
      setState({
        status: "ready",
        items: [...state.items, ...page.items],
        nextCursor: page.nextCursor,
      });
    } catch (error) {
      setState({ status: "error", error });
    } finally {
      setMoreBusy(false);
    }
  }

  return (
    <section aria-labelledby="schedule-title" className="flex flex-col gap-4">
      <h2 id="schedule-title" className="type-h2 text-ctx-heading">
        {t("title")}
      </h2>
      <div role="group" aria-label={t("scopeLabel")} className="flex flex-wrap gap-2">
        {SCOPES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={scope === s}
            onClick={() => choose(s)}
            className={cn(
              "min-h-11 cursor-pointer rounded-pill border-2 px-5 font-ui text-base font-medium transition-colors",
              scope === s
                ? "border-indigo bg-indigo text-warm-white"
                : "border-ctx-line text-ctx-body hover:border-indigo",
            )}
          >
            {t(`scopes.${s}`)}
          </button>
        ))}
      </div>
      {state.status === "loading" ? <ListSkeleton rows={2} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice
          onRetry={() => {
            setState({ status: "loading" });
            setVersion((n) => n + 1);
          }}
          retryLabel={t("retry")}
        >
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <p className="type-body text-ctx-muted" data-testid="schedule-empty">
          {t(`empty.${scope}`)}
        </p>
      ) : null}
      {state.status === "ready" && state.items.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {state.items.map((job) => (
            <li key={job.bookingId}>
              <Card
                className="flex flex-wrap items-center justify-between gap-3"
                data-testid={`job-${job.code}`}
              >
                <div className="min-w-0">
                  <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                    {pickText(job.puja.nameEn, job.puja.nameHi, locale)} · {job.code}
                  </p>
                  <p className="type-body-sm text-ctx-muted">
                    {formatDateTimeIst(job.scheduledFor, locale)} · {job.city} ·{" "}
                    {job.customerFirstName}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={job.status} />
                  <Button asChild size="sm" variant="secondary-light">
                    <Link href={`/pandit/jobs/${job.bookingId}`}>{t("open")}</Link>
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
      {state.status === "ready" && state.nextCursor ? (
        <Button
          variant="secondary-light"
          className="self-center"
          onClick={() => void loadMore()}
          loading={moreBusy}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </section>
  );
}
