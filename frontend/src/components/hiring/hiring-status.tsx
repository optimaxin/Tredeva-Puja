"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { formatDateTime } from "@/components/pandit/format";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { isIdentityApiError } from "@/lib/api/identity";
import type { HiringStatus, HiringStatusView } from "@/lib/api/hiring";
import { STATUS_TONE } from "@/lib/hiring/application";
import { hiringApi } from "@/lib/hiring/client";
import { loadStoredHiring } from "@/lib/hiring/token-store";
import { HiringShell } from "./hiring-shell";

type Loaded =
  | { kind: "loading" }
  | { kind: "form" }
  | { kind: "error"; error: unknown }
  | { kind: "ready"; view: HiringStatusView; reference: string; canEdit: boolean };

/** /become-a-pandit/status: where an application stands. Uses this browser's token, or a typed code. */
export function HiringStatusPage() {
  const t = useTranslations("hiring.status");
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<Loaded>({ kind: "loading" });

  const load = useCallback(async () => {
    const stored = loadStoredHiring();
    if (!stored) {
      setState({ kind: "form" });
      return;
    }
    setState({ kind: "loading" });
    try {
      const app = await hiringApi.getMine();
      setState({
        kind: "ready",
        reference: app.referenceCode,
        canEdit: app.status === "draft" || app.status === "changes_requested",
        view: {
          status: app.status,
          reviewNote: app.reviewNote,
          interview: app.interview,
        },
      });
    } catch (error) {
      if (isIdentityApiError(error) && error.code === "APPLICATION_NOT_FOUND") {
        setState({ kind: "form" });
      } else {
        setState({ kind: "error", error });
      }
    }
  }, []);

  useEffect(() => {
    // Reading the browser's storage after mount is an external-system sync, not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <HiringShell title={t("title")} lead={t("lead")}>
      {state.kind === "loading" ? (
        <ListSkeleton rows={1} label={t("loading")} />
      ) : state.kind === "error" ? (
        <ErrorNotice onRetry={() => void load()} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : state.kind === "form" ? (
        <LookupForm
          onFound={(view, reference) =>
            setState({ kind: "ready", view, reference, canEdit: false })
          }
        />
      ) : (
        <StatusCard
          view={state.view}
          reference={state.reference}
          canEdit={state.canEdit}
        />
      )}
    </HiringShell>
  );
}

function LookupForm({
  onFound,
}: {
  onFound: (view: HiringStatusView, reference: string) => void;
}) {
  const t = useTranslations("hiring.status");
  const [reference, setReference] = useState("");
  const [token, setToken] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, error, run } = useApiAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const ref = reference.trim().toUpperCase();
    const tok = token.trim();
    if (!ref || !tok) {
      setProblem(t("lookup.required"));
      return;
    }
    setProblem(null);
    const result = await run(() => hiringApi.status(ref, tok));
    if (result.ok) onFound(result.value, ref);
  }

  return (
    <Card className="flex flex-col gap-5">
      <h2 className="type-h3 text-ctx-heading">{t("lookup.title")}</h2>
      <p className="type-body-sm text-ctx-body">{t("lookup.body")}</p>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
        <Field label={t("lookup.reference")} required>
          {(f) => (
            <Input
              {...f}
              autoComplete="off"
              autoCapitalize="characters"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("lookup.token")} required hint={t("lookup.tokenHint")}>
          {(f) => (
            <Input
              {...f}
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          )}
        </Field>
        {problem ? <ErrorNotice>{problem}</ErrorNotice> : null}
        {error ? <ErrorNotice>{error}</ErrorNotice> : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? t("lookup.checking") : t("lookup.check")}
          </Button>
          <Button asChild variant="link">
            <Link href="/become-a-pandit/apply">{t("lookup.apply")}</Link>
          </Button>
          <Button asChild variant="link">
            <Link href="/pandit/sign-in">{t("panditLogin")}</Link>
          </Button>
        </div>
      </form>
    </Card>
  );
}

function StatusCard({
  view,
  reference,
  canEdit,
}: {
  view: HiringStatusView;
  reference: string;
  canEdit: boolean;
}) {
  const t = useTranslations("hiring.status");
  const names = useTranslations("hiring.statusNames");
  const locale = useLocale();
  const status: HiringStatus = view.status;
  return (
    <Card className="flex flex-col gap-5" data-testid="hiring-status">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-h3 text-ctx-heading">{t("statusHeading")}</h2>
        <Badge variant={STATUS_TONE[status]}>{names(status)}</Badge>
      </div>
      <p className="type-body-sm text-ctx-muted">
        {t("reference")} <span className="font-mono tracking-widest">{reference}</span>
      </p>
      <p className="type-body text-ctx-body">{t(`help.${status}`)}</p>
      {view.reviewNote ? (
        <div
          className="rounded-lg border border-ctx-line bg-cream p-4"
          data-testid="review-note"
        >
          <p className="type-label text-ctx-heading">{t("reviewNote")}</p>
          <p className="mt-1 type-body-sm whitespace-pre-wrap text-ctx-body">
            {view.reviewNote}
          </p>
        </div>
      ) : null}
      {view.interview && status === "interview_scheduled" ? (
        <div className="rounded-lg border border-ctx-accent bg-gold/10 p-4">
          <p className="type-label text-ctx-heading">{t("interviewTitle")}</p>
          <p className="mt-1 type-body-sm text-ctx-body">
            {formatDateTime(view.interview.scheduledAt, locale)}
          </p>
          <Button asChild variant="primary-light" size="sm" className="mt-3">
            <a href={view.interview.meetUrl} target="_blank" rel="noopener noreferrer">
              {t("joinMeet")}
            </a>
          </Button>
        </div>
      ) : null}
      {canEdit ? (
        <div>
          <Button asChild>
            <Link href="/become-a-pandit/apply">
              {status === "draft" ? t("continue") : t("edit")}
            </Link>
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
