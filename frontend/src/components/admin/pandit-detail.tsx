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
import { StatusBadge } from "@/components/pandit/status";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import {
  adminPanditsApi,
  type AdminPanditDetail,
  type TransitionInput,
} from "@/lib/api/admin-pandits";
import { isIdentityApiError } from "@/lib/api/identity";
import { CHECKLIST_KEYS, computeMissing } from "@/lib/pandit/application";
import { canPerformAction, hasPermission } from "@/lib/permissions";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { DocumentViewer } from "./document-viewer";
import { TransitionPanel } from "./transition-panel";

/** /admin/pandits/[id]: everything an admin needs to decide, and the actions to do it. */
export function PanditDetail({ id }: { id: string }) {
  const t = useTranslations("admin");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => adminPanditsApi.get(id), [id]);
  const { state, reload } = useResource<AdminPanditDetail>(load);

  return (
    <div className="flex flex-col gap-6">
      <Button asChild variant="link" size="sm">
        <Link href="/admin/pandits">
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {t("detail.back")}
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
  initial: AdminPanditDetail;
  reload: () => void;
}) {
  const t = useTranslations("admin.detail");
  const names = useTranslations("pandit.constants");
  const statusName = useTranslations("admin.status");
  const locale = useLocale();
  const [detail, setDetail] = useState(initial);
  const transition = useApiAction();
  const bank = useApiAction();
  const { permissions } = useSession();
  const canSeeDocuments = hasPermission(permissions, "pandits.documents");
  const canJudgeBank = hasPermission(permissions, "pandits.review");

  const missing = computeMissing(detail);

  async function onTransition(input: TransitionInput): Promise<boolean> {
    const r = await transition.run(() => adminPanditsApi.transition(detail.id, input));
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
          <StatusBadge status={detail.status} />
        </div>
        {detail.aadhaarDuplicateOf ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 type-body-sm text-warning-ink"
          >
            <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t("duplicateAadhaar")}
          </div>
        ) : null}
        <dl className="grid gap-4 sm:grid-cols-2">
          <Fact label={t("account")}>{detail.user.displayName ?? "—"}</Fact>
          <Fact label={t("contact")}>
            {[detail.user.phone, detail.user.email].filter(Boolean).join(" · ") || "—"}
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
          <Fact label={t("serviceArea")}>
            {detail.serviceRadiusKm !== null
              ? t("radius", {
                  km: detail.serviceRadiusKm,
                  text: detail.serviceAddressText ?? "",
                })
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
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("actionsTitle")}</h2>
        <TransitionPanel
          status={detail.status}
          busy={transition.busy}
          error={transition.error}
          canPerform={(action) => canPerformAction(permissions, action)}
          defaultMeetUrl={detail.interview?.meetUrl ?? ""}
          onSubmit={onTransition}
        />
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("checklistTitle")}</h2>
        <ul className="grid gap-2 sm:grid-cols-2" data-testid="admin-checklist">
          {CHECKLIST_KEYS.map((key) => {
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
        <p className="type-body-sm text-ctx-body">
          {t("trainingSummary", {
            passed: detail.training.modules.filter(
              (m) => m.videoCompleted && (m.quiz === null || m.quiz.passed),
            ).length,
            total: detail.training.modules.filter((m) => m.required).length,
            acked: detail.policies.items.filter((p) => p.acknowledgedAt).length,
            policies: detail.policies.items.filter((p) => p.required).length,
          })}
        </p>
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
                doc={doc}
                canView={canSeeDocuments}
                canReview={detail.status !== "deactivated"}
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

      <Card className="flex flex-col gap-3">
        <h2 className="type-h3 text-ctx-heading">{t("bankTitle")}</h2>
        {detail.bank ? (
          <>
            <p className="type-body text-ctx-heading">
              {detail.bank.accountHolder} · ••••
              {detail.bank.accountNumberLast4 ?? detail.bank.last4} · {detail.bank.ifsc}
              {detail.bank.bankName ? ` · ${detail.bank.bankName}` : ""}
            </p>
            <Badge
              variant={
                detail.bank.status === "verified"
                  ? "success"
                  : detail.bank.status === "failed"
                    ? "error"
                    : "neutral"
              }
            >
              {t(`bankStatus.${detail.bank.status}`)}
            </Badge>
            {detail.bank.statusNote ? (
              <p className="type-body-sm text-ctx-body">{detail.bank.statusNote}</p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              {(canJudgeBank ? (["verified", "failed"] as const) : []).map((status) => (
                <Button
                  key={status}
                  size="sm"
                  variant="secondary-light"
                  disabled={bank.busy || detail.bank?.status === status}
                  onClick={async () => {
                    const r = await bank.run(() =>
                      adminPanditsApi.setBankStatus(detail.id, { status }),
                    );
                    if (r.ok)
                      setDetail((d) => ({
                        ...d,
                        bank: d.bank ? { ...d.bank, ...r.value } : r.value,
                      }));
                  }}
                >
                  {t(`markBank.${status}`)}
                </Button>
              ))}
            </div>
            {bank.error ? <ErrorNotice>{bank.error}</ErrorNotice> : null}
          </>
        ) : (
          <p className="type-body-sm text-ctx-muted">{t("noBank")}</p>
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
                {e.fromStatus ? `${statusName(e.fromStatus)} → ` : ""}
                {statusName(e.toStatus)}
              </p>
              <p className="type-body-sm text-ctx-muted">
                {formatDateTime(e.createdAt, locale)} ·{" "}
                {e.actorUserId ? t("byAdmin") : t("byPandit")}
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
    </div>
  );
}
