"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import { ErrorNotice, SuccessNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { EmptyState, LoadBoundary, LoadMore } from "@/components/temple-portal/common";
import { RequestSummary } from "@/components/temple-portal/request-card";
import { useLoad, usePaged } from "@/components/temple-portal/use-load";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import {
  adminTemplePortalApi as defaultApi,
  type AdminTemplePortalApi,
} from "@/lib/api/admin-temple-portal";
import { adminTemplesApi, type AdminTemplesApi } from "@/lib/api/admin-temples";
import { REASON_MAX } from "@/lib/temple-portal/requests";
import {
  REQUEST_STATUSES,
  type AdminChangeRequest,
  type RequestStatus,
} from "@/lib/temple-portal/types";

type Api = Pick<AdminTemplePortalApi, "requests">;

/** The temple's name above a request summary (the inbox spans every temple). */
function Titled({ request, href }: { request: AdminChangeRequest; href?: string }) {
  const t = useTranslations("adminTemplePortal.requests");
  return (
    <div className="flex flex-col gap-2">
      <p
        className="type-label [overflow-wrap:anywhere] text-ctx-heading"
        data-testid="request-temple"
      >
        {t("fromTemple", { temple: request.templeName ?? request.templeId })}
      </p>
      <RequestSummary request={request} href={href} />
    </div>
  );
}

/** /admin/temple-requests: the inbox of change requests from every temple (permission `temples.manage`). */
export function TempleRequestsAdmin({
  api = defaultApi,
  templesApi = adminTemplesApi,
}: {
  api?: Api;
  templesApi?: Pick<AdminTemplesApi, "lookup">;
}) {
  const t = useTranslations("adminTemplePortal.requests");
  const [status, setStatus] = useState<RequestStatus | "">("pending");
  const [templeId, setTempleId] = useState("");
  const lookupLoad = useCallback(() => templesApi.lookup(), [templesApi]);
  const lookup = useLoad(lookupLoad);
  const fetchPage = useCallback(
    (cursor: string | null) =>
      api.requests.list({ status, templeId: templeId || undefined, cursor }),
    [api, status, templeId],
  );
  const list = usePaged(fetchPage);

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
        <Field label={t("statusFilter")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value as RequestStatus | "")}
            >
              <option value="">{t("allStatuses")}</option>
              {REQUEST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("templeFilter")}>
          {(p) => (
            <Select {...p} value={templeId} onChange={(e) => setTempleId(e.target.value)}>
              <option value="">{t("allTemples")}</option>
              {lookup.state.status === "ready"
                ? lookup.state.data.items.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))
                : null}
            </Select>
          )}
        </Field>
      </div>
      <LoadBoundary
        state={
          list.loading
            ? { status: "loading" }
            : list.error
              ? { status: "error", error: list.error }
              : { status: "ready", data: list.items }
        }
        onRetry={list.reload}
        rows={3}
      >
        {(items) =>
          items.length === 0 ? (
            <EmptyState>{t("empty")}</EmptyState>
          ) : (
            <ul className="flex max-w-3xl flex-col gap-4" data-testid="requests-list">
              {items.map((r) => (
                <li key={r.id}>
                  <Titled request={r} href={`/admin/temple-requests/${r.id}`} />
                </li>
              ))}
            </ul>
          )
        }
      </LoadBoundary>
      <LoadMore
        hasMore={list.hasMore}
        busy={list.moreBusy}
        error={list.moreError}
        onClick={() => void list.loadMore()}
      />
    </div>
  );
}

function DecisionForm({
  request,
  api,
  onDecided,
}: {
  request: AdminChangeRequest;
  api: Api;
  onDecided: (r: AdminChangeRequest) => void;
}) {
  const t = useTranslations("adminTemplePortal.requests");
  const { busy, error, run } = useApiAction();
  const [note, setNote] = useState("");
  const [needNote, setNeedNote] = useState(false);

  async function approve(e: FormEvent) {
    e.preventDefault();
    const r = await run(() => api.requests.approve(request.id, note.trim() || undefined));
    if (r.ok) onDecided(r.value);
  }
  async function reject() {
    if (note.trim().length < 3) {
      setNeedNote(true);
      return;
    }
    setNeedNote(false);
    const r = await run(() => api.requests.reject(request.id, note.trim()));
    if (r.ok) onDecided(r.value);
  }

  return (
    <Card className="flex flex-col gap-4" data-testid="decision-form">
      <h2 className="type-h3 text-ctx-heading">{t("decide")}</h2>
      <p className="type-body-sm text-ctx-muted">{t("decideExplain")}</p>
      <form noValidate onSubmit={approve} className="flex flex-col gap-4">
        <Field
          label={t("note")}
          hint={t("noteHint")}
          error={needNote ? t("noteRequired") : undefined}
        >
          {(f) => (
            <Textarea
              {...f}
              maxLength={REASON_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </Field>
        {error ? <ErrorNotice>{error}</ErrorNotice> : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? t("working") : t("approve")}
          </Button>
          <Button
            type="button"
            variant="secondary-light"
            disabled={busy}
            onClick={() => void reject()}
          >
            {t("reject")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** /admin/temple-requests/<id>: the request with its payload readable, and approve / reject with a note. */
export function TempleRequestDetail({ id, api = defaultApi }: { id: string; api?: Api }) {
  const t = useTranslations("adminTemplePortal.requests");
  const load = useCallback(() => api.requests.get(id), [api, id]);
  const { state, reload, refresh } = useLoad(load);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Link
        href="/admin/temple-requests"
        className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
      >
        {t("back")}
      </Link>
      <h1 className="type-h1 text-ctx-heading">{t("detailTitle")}</h1>
      <SuccessNotice message={notice} />
      <LoadBoundary state={state} onRetry={reload}>
        {(request) => (
          <div className="flex flex-col gap-4">
            <Titled request={request} />
            {request.status === "pending" ? (
              <DecisionForm
                request={request}
                api={api}
                onDecided={(r) => {
                  setNotice(r.status === "approved" ? t("approved") : t("rejected"));
                  void refresh().catch(() => undefined);
                }}
              />
            ) : null}
          </div>
        )}
      </LoadBoundary>
    </div>
  );
}
