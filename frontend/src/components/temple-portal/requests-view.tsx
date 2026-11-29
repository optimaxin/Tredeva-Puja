"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { ErrorNotice, SuccessNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { MAX_PENDING_REQUESTS, canWithdraw } from "@/lib/temple-portal/requests";
import {
  REQUEST_STATUSES,
  type PortalRequest,
  type RequestStatus,
} from "@/lib/temple-portal/types";
import { EmptyState, LoadBoundary, LoadMore, WriteNotice } from "./common";
import { useTemplePortal } from "./portal-context";
import { RequestSheet } from "./request-sheet";
import { RequestSummary } from "./request-card";
import { TempleShell } from "./temple-shell";
import { useLoad, usePaged } from "./use-load";

/** Withdraw button (pending requests of this temple; manager+). */
function WithdrawButton({
  request,
  onDone,
}: {
  request: PortalRequest;
  onDone: () => void;
}) {
  const t = useTranslations("templePortal.requests");
  const { api, caps, me } = useTemplePortal();
  const { busy, error, run } = useApiAction();
  if (request.status !== "pending" || !caps.canWriteNow) return null;
  if (!canWithdraw(me.user.portalRole, me.user.displayName, request.requestedByName))
    return null;
  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        variant="secondary-light"
        size="sm"
        loading={busy}
        loadingLabel={t("withdrawing")}
        onClick={async () => {
          const r = await run(() => api.requests.withdraw(request.id));
          if (r.ok) onDone();
        }}
      >
        {t("withdraw")}
      </Button>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
    </div>
  );
}

/** Requests are for managers and owners (the API refuses a viewer): a viewer gets the reason, not an error. */
function ViewerNote({ title }: { title: string }) {
  const t = useTranslations("templePortal.requests");
  return (
    <TempleShell title={title} wide={false}>
      <p
        data-testid="requests-viewer-note"
        className="rounded-lg border border-ctx-line bg-cream p-4 type-body-sm text-ctx-body"
      >
        {t("viewerNote")}
      </p>
    </TempleShell>
  );
}

/** /temple-portal/requests: track, file (profile change) and withdraw change requests. */
export function RequestsView() {
  const t = useTranslations("templePortal.requests");
  const { caps } = useTemplePortal();
  if (!caps.canDecide) return <ViewerNote title={t("title")} />;
  return <RequestsList />;
}

function RequestsList() {
  const t = useTranslations("templePortal.requests");
  const { api, caps } = useTemplePortal();
  const [status, setStatus] = useState<RequestStatus | "">("");
  const [filing, setFiling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fetchPage = useCallback(
    (cursor: string | null) => api.requests.list({ status, cursor }),
    [api, status],
  );
  const list = usePaged(fetchPage);
  const pending = list.items.filter((r) => r.status === "pending").length;

  return (
    <TempleShell
      title={t("title")}
      lead={t("lead")}
      actions={
        caps.canDecide ? (
          <Button
            variant="primary-light"
            disabled={!caps.canWriteNow}
            onClick={() => setFiling(true)}
          >
            {t("newProfile")}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-6">
        <WriteNotice />
        <SuccessNotice message={notice} />
        <p className="type-body-sm text-ctx-muted">
          {t("limits", { max: MAX_PENDING_REQUESTS })}
          {status === "" && pending > 0
            ? ` ${t("pendingCount", { count: pending })}`
            : ""}
        </p>
        <div className="max-w-xs">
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
        >
          {(items) =>
            items.length === 0 ? (
              <EmptyState>{t("empty")}</EmptyState>
            ) : (
              <ul className="flex max-w-3xl flex-col gap-4">
                {items.map((r) => (
                  <li key={r.id}>
                    <RequestSummary
                      request={r}
                      href={`/temple-portal/requests/${r.id}`}
                      actions={
                        <WithdrawButton
                          request={r}
                          onDone={() => {
                            setNotice(t("withdrawn"));
                            void list.refresh();
                          }}
                        />
                      }
                    />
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

      <RequestSheet
        open={filing}
        onOpenChange={setFiling}
        kind="profile_change"
        onFiled={() => {
          setNotice(t("filed"));
          void list.refresh();
        }}
      />
    </TempleShell>
  );
}

/** /temple-portal/requests/<id>. */
export function RequestDetailView({ id }: { id: string }) {
  const t = useTranslations("templePortal.requests");
  const { caps } = useTemplePortal();
  if (!caps.canDecide) return <ViewerNote title={t("detailTitle")} />;
  return <RequestDetail id={id} />;
}

function RequestDetail({ id }: { id: string }) {
  const t = useTranslations("templePortal.requests");
  const { api } = useTemplePortal();
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => api.requests.get(id), [api, id]);
  const { state, reload, refresh } = useLoad(load);
  return (
    <TempleShell title={t("detailTitle")} wide={false}>
      <div className="flex flex-col gap-4">
        <Link
          href="/temple-portal/requests"
          className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
        >
          {t("back")}
        </Link>
        <SuccessNotice message={notice} />
        <LoadBoundary state={state} onRetry={reload}>
          {(request) => (
            <RequestSummary
              request={request}
              actions={
                <WithdrawButton
                  request={request}
                  onDone={() => {
                    setNotice(t("withdrawn"));
                    void refresh();
                  }}
                />
              }
            />
          )}
        </LoadBoundary>
      </div>
    </TempleShell>
  );
}
