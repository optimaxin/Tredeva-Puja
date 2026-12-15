"use client";

import { NavigationIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { StatusBadge } from "@/components/bookings/status-badge";
import { CallPanel } from "@/components/live/call-panel";
import { LiveBookingCard } from "@/components/live/live-booking-card";
import { showsLiveCard } from "@/lib/live/window";
import { ChatPanel } from "@/components/live/chat-panel";
import { PanditShell } from "@/components/pandit/pandit-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { panditConversationApi, type ConversationApi } from "@/lib/api/conversation";
import {
  panditJobsApi as defaultApi,
  type JobDetail,
  type PanditJobsApi,
} from "@/lib/api/pandit-jobs";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { directionsUrl, nextStep, shouldTrack, type JobStep } from "@/lib/pandit/jobs";
import { OtpEntry } from "./otp-entry";
import { TrackingSender } from "./tracking-sender";
import { useJob } from "./use-job";

type Api = Pick<PanditJobsApi, "get" | "depart" | "arrive" | "start" | "complete">;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3">
      <dt className="text-ctx-muted">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere] text-ctx-heading">{children}</dd>
    </div>
  );
}

function Actions({
  job,
  api,
  onChanged,
}: {
  job: JobDetail;
  api: Api;
  onChanged: (job: JobDetail) => void;
}) {
  const t = useTranslations("jobs.detail.actions");
  const describe = useIdentityErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [confirmComplete, setConfirmComplete] = useState(false);
  const step: JobStep = nextStep(job);

  async function run(call: () => Promise<JobDetail>) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await call());
      setConfirmComplete(false);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (step === null) return <p className="type-body-sm text-ctx-muted">{t("none")}</p>;
  return (
    <div className="flex flex-col gap-4">
      {step === "depart" ? (
        <>
          <p className="type-body text-ctx-body">{t("departHint")}</p>
          <Button
            variant="primary-light"
            className="self-start"
            loading={busy}
            loadingLabel={t("working")}
            onClick={() => void run(() => api.depart(job.bookingId))}
          >
            {t("depart")}
          </Button>
        </>
      ) : null}
      {step === "arrive" ? (
        <>
          <p className="type-body text-ctx-body">{t("arriveHint")}</p>
          <Button
            variant="primary-light"
            className="self-start"
            loading={busy}
            loadingLabel={t("working")}
            onClick={() => void run(() => api.arrive(job.bookingId))}
          >
            {t("arrive")}
          </Button>
        </>
      ) : null}
      {step === "start" ? (
        <OtpEntry
          otp={job.otp}
          onSubmit={async (code) => onChanged(await api.start(job.bookingId, code))}
        />
      ) : null}
      {step === "complete" ? (
        confirmComplete ? (
          <div className="flex flex-col gap-3" data-testid="complete-confirm">
            <p className="type-body text-ctx-body">{t("completeConfirm")}</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button
                variant="primary-light"
                loading={busy}
                loadingLabel={t("working")}
                onClick={() => void run(() => api.complete(job.bookingId))}
              >
                {t("completeYes")}
              </Button>
              <Button
                variant="secondary-light"
                disabled={busy}
                onClick={() => setConfirmComplete(false)}
              >
                {t("completeNo")}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="primary-light"
            className="self-start"
            onClick={() => setConfirmComplete(true)}
          >
            {t("complete")}
          </Button>
        )
      ) : null}
      {error && step !== "start" ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
    </div>
  );
}

/** /pandit/jobs/[bookingId]: the job, its next step, tracking, chat and call. Never shows a phone number. */
export function JobDetailView({
  bookingId,
  api = defaultApi,
  conversationApi = panditConversationApi,
}: {
  bookingId: string;
  api?: Api;
  conversationApi?: Pick<ConversationApi, "messages" | "send" | "callToken">;
}) {
  const t = useTranslations("jobs.detail");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const { state, apply, reload, stale } = useJob(bookingId, api);

  let body: ReactNode;
  if (state.status === "loading") {
    body = <ListSkeleton rows={3} label={t("loading")} />;
  } else if (state.status === "error") {
    body = (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  } else {
    const job = state.data;
    const maps = directionsUrl(
      job.address?.latitude ?? null,
      job.address?.longitude ?? null,
    );
    body = (
      <div className="flex flex-col gap-6">
        <Link
          href="/pandit/jobs"
          className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
        >
          ← {t("back")}
        </Link>
        <Card className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="type-h2 [overflow-wrap:anywhere] text-ctx-heading">
                {pickText(job.puja.nameEn, job.puja.nameHi, locale)}
              </h2>
              <p className="type-body-sm text-ctx-muted">
                {t("code", { code: job.code })}
              </p>
            </div>
            <StatusBadge status={job.status} />
          </div>
          {stale ? (
            <p
              role="status"
              className="type-body-sm text-ctx-muted"
              data-testid="job-stale"
            >
              {t("stale")}
            </p>
          ) : null}
          <dl className="flex flex-col gap-2 type-body">
            <Row label={t("when")}>{formatDateTimeIst(job.scheduledFor, locale)}</Row>
            <Row label={t("duration")}>
              {t("minutes", { minutes: job.durationMinutes })}
            </Row>
            <Row label={t("mode")}>{t(`modes.${job.mode}`)}</Row>
            <Row label={t("customer")}>{job.customerFirstName}</Row>
            {job.address ? (
              <Row label={t("where")}>
                {job.address.line1}
                {job.address.line2 ? `, ${job.address.line2}` : ""}
                {job.address.landmark ? ` (${job.address.landmark})` : ""},{" "}
                {job.address.city}, {job.address.state} {job.address.pincode}
              </Row>
            ) : (
              <Row label={t("where")}>{job.city}</Row>
            )}
            {job.sankalpName ? <Row label={t("sankalp")}>{job.sankalpName}</Row> : null}
            {job.gotra ? <Row label={t("gotra")}>{job.gotra}</Row> : null}
            <Row label={t("language")}>
              {t.has(`languages.${job.language}` as "languages.hi")
                ? t(`languages.${job.language}` as "languages.hi")
                : job.language}
            </Row>
            {job.notes ? <Row label={t("notes")}>{job.notes}</Row> : null}
          </dl>
          {maps ? (
            <Button asChild variant="secondary-light" size="sm" className="self-start">
              <a href={maps} target="_blank" rel="noopener noreferrer">
                <NavigationIcon aria-hidden="true" className="size-5" />
                {t("directions")}
              </a>
            </Button>
          ) : null}
          <p className="type-body-sm text-ctx-muted">{t("noPhone")}</p>
        </Card>

        <Card className="flex flex-col gap-4" data-testid="job-actions">
          <h2 className="type-h3 text-ctx-heading">{t("nextTitle")}</h2>
          <Actions job={job} api={api} onChanged={apply} />
        </Card>

        {job.status === "pandit_assigned" || job.status === "pandit_en_route" ? (
          <Card className="flex flex-col gap-3" data-testid="kit-card">
            <h2 className="type-h3 text-ctx-heading">{t("kit.title")}</h2>
            <p className="type-body-sm text-ctx-body">{t("kit.body")}</p>
            <div>
              <Button asChild variant="secondary-light" size="sm">
                <Link href={`/pandit/jobs/${encodeURIComponent(job.bookingId)}/kit`}>
                  {t("kit.cta")}
                </Link>
              </Button>
            </div>
          </Card>
        ) : null}

        <TrackingSender bookingId={job.bookingId} active={shouldTrack(job)} />

        {job.chatOpen ? (
          <ChatPanel
            bookingId={job.bookingId}
            api={conversationApi}
            chatOpen={job.chatOpen}
            partyName={job.customerFirstName}
          />
        ) : null}
        {job.callAvailable ? (
          <CallPanel
            bookingId={job.bookingId}
            api={conversationApi}
            partyName={job.customerFirstName}
          />
        ) : null}
        {showsLiveCard({ mode: job.mode, status: job.status }) &&
        job.status !== "completed" ? (
          <LiveBookingCard role="pandit" bookingId={job.bookingId} />
        ) : null}
      </div>
    );
  }

  return <PanditShell title={t("title")}>{body}</PanditShell>;
}
