"use client";

import { AlertTriangleIcon, ArrowLeftIcon, CheckIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { formatDate, formatDateTime } from "@/components/pandit/format";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import {
  adminHiringApi,
  type AdminHiringDetail,
  type HiringTransitionInput,
} from "@/lib/api/admin-hiring";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  computeMissing,
  HIRING_CHECKLIST_KEYS,
  STATUS_TONE,
} from "@/lib/hiring/application";
import { hasPermission } from "@/lib/permissions";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { CreateAccountSheet } from "./create-account-sheet";
import { DocumentViewer } from "./document-viewer";
import { HiringTransitionPanel } from "./hiring-transition-panel";
import { ResetPasswordSheet } from "./reset-password-sheet";

/** /admin/hiring/[id]: everything needed to decide on an application, and the actions to do it. */
export function HiringDetail({ id }: { id: string }) {
  const t = useTranslations("admin.hiringDetail");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => adminHiringApi.get(id), [id]);
  const { state, reload } = useResource<AdminHiringDetail>(load);

  return (
    <div className="flex flex-col gap-6">
      <Button asChild variant="link" size="sm">
        <Link href="/admin/hiring">
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {t("back")}
        </Link>
      </Button>
      {state.status === "loading" ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : (
        <DetailBody initial={state.data} reload={reload} />
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="type-body-sm text-ctx-muted">{label}</dt>
      <dd className="type-body text-ctx-heading">{children}</dd>
    </div>
  );
}

function DetailBody({
  initial,
  reload,
}: {
  initial: AdminHiringDetail;
  reload: () => void;
}) {
  const t = useTranslations("admin.hiringDetail");
  const names = useTranslations("pandit.constants");
  const statusNames = useTranslations("hiring.statusNames");
  const locale = useLocale();
  const yesNo = (v: boolean | null) =>
    v === null ? t("notAnswered") : t(v ? "yes" : "no");
  const [detail, setDetail] = useState(initial);
  const [accountOpen, setAccountOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const transition = useApiAction();
  const { permissions } = useSession();
  const canSeeDocuments = hasPermission(permissions, "hiring.documents");
  const canReview = hasPermission(permissions, "hiring.review");
  const canAccounts = hasPermission(permissions, "hiring.accounts");

  const missing = computeMissing(detail);

  async function onTransition(input: HiringTransitionInput): Promise<boolean> {
    const r = await transition.run(() => adminHiringApi.transition(detail.id, input));
    if (r.ok) {
      setDetail(r.value);
      return true;
    }
    // Someone else moved the application: show what is true now.
    if (isIdentityApiError(r.error) && r.error.code === "STATE_CHANGED") reload();
    return false;
  }

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="type-h2 text-ctx-heading">{detail.fullName ?? t("unnamed")}</h1>
          <Badge variant={STATUS_TONE[detail.status]}>{statusNames(detail.status)}</Badge>
        </div>
        <p className="type-body-sm text-ctx-muted">
          {t("reference")}{" "}
          <span className="font-mono tracking-widest">{detail.referenceCode}</span>
        </p>
        {detail.aadhaarDuplicate ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 type-body-sm text-warning-ink"
          >
            <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t("duplicateAadhaar")}
          </div>
        ) : null}
        <dl className="grid gap-4 sm:grid-cols-2">
          <Fact label={t("contact")}>
            {[detail.phone, detail.email].filter(Boolean).join(" · ") || "—"}
          </Fact>
          <Fact label={t("location")}>
            {[detail.city, detail.state].filter(Boolean).join(", ") || "—"}
          </Fact>
          <Fact label={t("dateOfBirth")}>
            {detail.dateOfBirth ? formatDate(detail.dateOfBirth, locale) : "—"}
          </Fact>
          <Fact label={t("experience")}>
            {detail.experienceYears === null
              ? "—"
              : t("years", { count: detail.experienceYears })}
          </Fact>
          <Fact label={t("pan")}>
            {detail.panLast4 ? `••••••${detail.panLast4}` : "—"}
          </Fact>
          <Fact label={t("aadhaar")}>{detail.aadhaarProvided ? t("provided") : "—"}</Fact>
          <Fact label={t("gender")}>
            {detail.gender ? t(`genders.${detail.gender}`) : "—"}
          </Fact>
          <Fact label={t("travelOutsideCity")}>{yesNo(detail.travelOutsideCity)}</Fact>
          <Fact label={t("travelOutsideIndia")}>{yesNo(detail.travelOutsideIndia)}</Fact>
          <Fact label={t("travelRadius")}>
            {detail.travelRadiusKm !== null
              ? t("km", { km: detail.travelRadiusKm })
              : "—"}
          </Fact>
          <Fact label={t("submitted")}>
            {detail.submittedAt ? formatDateTime(detail.submittedAt, locale) : "—"}
          </Fact>
        </dl>
        <div className="flex flex-wrap gap-2">
          {detail.specializations.map((s) => (
            <Badge key={s} variant="gold">
              {names(`specializations.${s as "havan"}`)}
            </Badge>
          ))}
          {detail.languages.map((l) => (
            <Badge key={l} variant="neutral">
              {names(`languages.${l as "hi"}`)}
            </Badge>
          ))}
        </div>
        {detail.education.length > 0 ? (
          <ul className="list-disc pl-5 type-body-sm text-ctx-body">
            {detail.education.map((e, i) => (
              <li key={i}>
                {e.degree}, {e.institution} ({e.year})
              </li>
            ))}
          </ul>
        ) : null}
        {detail.bio ? (
          <p className="type-body-sm whitespace-pre-wrap text-ctx-body">{detail.bio}</p>
        ) : null}
        {detail.weeklyAvailability.length > 0 ? (
          <p className="type-body-sm text-ctx-body">
            {t("scheduleSummary", { count: detail.weeklyAvailability.length })}
          </p>
        ) : null}
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("actionsTitle")}</h2>
        <HiringTransitionPanel
          status={detail.status}
          busy={transition.busy}
          error={transition.error}
          allowed={canReview}
          defaultMeetUrl={detail.interview?.meetUrl ?? ""}
          onSubmit={onTransition}
        />
        {detail.status === "passed" ? (
          <div className="flex flex-col gap-3 border-t border-ctx-line pt-4">
            <h3 className="type-h4 text-ctx-heading">{t("account.title")}</h3>
            <p className="type-body-sm text-ctx-body">{t("account.passedHelp")}</p>
            {canAccounts ? (
              <div>
                <Button onClick={() => setAccountOpen(true)}>
                  {t("account.create")}
                </Button>
              </div>
            ) : (
              <p className="type-body-sm text-ctx-muted">{t("account.noPermission")}</p>
            )}
          </div>
        ) : null}
        {detail.status === "account_created" ? (
          <div className="flex flex-col gap-3 border-t border-ctx-line pt-4">
            <h3 className="type-h4 text-ctx-heading">{t("account.createdTitle")}</h3>
            <p className="type-body-sm text-ctx-body">{t("account.createdHelp")}</p>
            {canAccounts ? (
              <div>
                <Button variant="secondary-light" onClick={() => setResetOpen(true)}>
                  {t("account.reset")}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("checklistTitle")}</h2>
        <ul className="grid gap-2 sm:grid-cols-2" data-testid="admin-checklist">
          {HIRING_CHECKLIST_KEYS.map((key) => {
            const ok = !missing.includes(key);
            return (
              <li
                key={key}
                className={cn(
                  "flex items-center gap-2 type-body-sm",
                  ok ? "text-ctx-heading" : "text-warning-ink",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full text-xs",
                    ok ? "text-white bg-success" : "border border-warning",
                  )}
                >
                  {ok ? <CheckIcon className="size-3" /> : "!"}
                </span>
                {t(`items.${key}`)}
                <span className="sr-only">{ok ? t("done") : t("missing")}</span>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("documentsTitle")}</h2>
        {detail.documents.length === 0 ? (
          <p className="type-body-sm text-ctx-muted">{t("noDocuments")}</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {detail.documents.map((doc) => (
              <DocumentViewer
                key={doc.id}
                panditId={detail.id}
                source={adminHiringApi}
                doc={doc}
                canView={canSeeDocuments}
                canReview={detail.status !== "account_created"}
                onReviewed={(updated) =>
                  setDetail((d) => ({
                    ...d,
                    documents: d.documents.map((x) =>
                      x.id === updated.id ? updated : x,
                    ),
                  }))
                }
              />
            ))}
          </ul>
        )}
      </Card>

      {detail.interviews.length > 0 ? (
        <Card className="flex flex-col gap-3">
          <h2 className="type-h3 text-ctx-heading">{t("interviewsTitle")}</h2>
          <ul className="flex flex-col gap-2">
            {detail.interviews.map((i) => (
              <li key={i.id} className="type-body-sm text-ctx-body">
                {formatDateTime(i.scheduledAt, locale)} · {t(`outcome.${i.outcome}`)} ·{" "}
                <a
                  href={i.meetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {t("meetLink")}
                </a>
                {i.note ? ` · ${i.note}` : ""}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="flex flex-col gap-3">
        <h2 className="type-h3 text-ctx-heading">{t("timelineTitle")}</h2>
        <ol className="flex flex-col gap-3" data-testid="timeline">
          {detail.events.map((e) => (
            <li key={e.id} className="border-l-2 border-ctx-line pl-4">
              <p className="type-label text-ctx-heading">
                {e.fromStatus ? `${statusNames(e.fromStatus)} → ` : ""}
                {statusNames(e.toStatus)}
              </p>
              <p className="type-body-sm text-ctx-muted">
                {formatDateTime(e.createdAt, locale)} ·{" "}
                {e.actorUserId ? t("byAdmin") : t("byApplicant")}
              </p>
              {e.note ? (
                <p className="mt-1 type-body-sm whitespace-pre-wrap text-ctx-body">
                  {e.note}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </Card>

      <CreateAccountSheet
        open={accountOpen}
        onOpenChange={setAccountOpen}
        applicationId={detail.id}
        applicantName={detail.fullName}
        maskedEmail={detail.email}
        onCreated={() => setDetail((d) => ({ ...d, status: "account_created" }))}
      />
      <ResetPasswordSheet
        open={resetOpen}
        onOpenChange={setResetOpen}
        applicationId={detail.id}
        applicantName={detail.fullName}
      />
    </div>
  );
}
