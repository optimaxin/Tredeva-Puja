"use client";

import { CalendarIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { templesApi as defaultApi, type TemplesApi } from "@/lib/api/temples";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickName, templeName } from "@/lib/temples/format";
import type { ChadawaStatus, ChadawaView } from "@/lib/temples/types";
import { ChadawaLines } from "./chadawa-lines";
import { ReceiptPanel } from "./receipt-panel";

const STATUS_VARIANT: Record<ChadawaStatus, "success" | "warning" | "error" | "neutral"> =
  {
    paid: "success",
    created: "warning",
    failed: "error",
    refunded: "neutral",
  };

export function OfferingStatusBadge({ status }: { status: ChadawaStatus }) {
  const t = useTranslations("chadawa.status");
  return <Badge variant={STATUS_VARIANT[status] ?? "neutral"}>{t(status)}</Badge>;
}

function OfferingCard({ view }: { view: ChadawaView }) {
  const t = useTranslations("chadawa.list");
  const locale = useLocale();
  return (
    <Card interactive className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
            <Link
              href={`/account/offerings/${view.id}`}
              className="after:absolute after:inset-0 after:content-['']"
            >
              {pickName(view.offering.name, view.offering.nameHi, locale)} ·{" "}
              {templeName(view.temple, locale)}
            </Link>
          </h2>
          <p className="type-body-sm text-ctx-muted">
            {t("reference", { reference: view.reference })}
          </p>
        </div>
        <OfferingStatusBadge status={view.status} />
      </div>
      <p className="flex items-center gap-2 type-body text-ctx-body">
        <CalendarIcon aria-hidden="true" className="size-4 shrink-0" />
        {formatDateTimeIst(view.paidAt ?? view.createdAt, locale)}
      </p>
      <p className="type-numeral text-2xl text-ctx-heading">
        {formatMoney(view.totalPaise)}
      </p>
    </Card>
  );
}

type ListState =
  | { status: "loading" }
  | { status: "ready"; items: ChadawaView[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

/** /account/offerings: the customer's chadawa, newest first, "Load more" follows the cursor. */
export function MyOfferings({
  api = defaultApi,
}: {
  api?: Pick<TemplesApi, "offeringsMine">;
}) {
  const t = useTranslations("chadawa.list");
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.offeringsMine().then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, attempt]);

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const page = await api.offeringsMine({ cursor: state.nextCursor });
      setState({
        status: "ready",
        items: [...state.items, ...page.items],
        nextCursor: page.nextCursor,
      });
    } catch (e) {
      setMoreError(describe(e));
    } finally {
      setMoreBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {state.status === "loading" ? <ListSkeleton label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice
          onRetry={() => {
            setState({ status: "loading" });
            setAttempt((n) => n + 1);
          }}
          retryLabel={t("retry")}
        >
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <Card
          variant="cream"
          className="flex flex-col items-start gap-3"
          data-testid="offerings-empty"
        >
          <h2 className="type-h3 text-ctx-heading">{t("emptyTitle")}</h2>
          <p className="type-body text-ctx-body">{t("emptyBody")}</p>
          <Button asChild variant="primary-light">
            <Link href="/chadava">{t("browse")}</Link>
          </Button>
        </Card>
      ) : null}
      {state.status === "ready" && state.items.length > 0 ? (
        <>
          <ul aria-label={t("listLabel")} className="flex flex-col gap-4">
            {state.items.map((v) => (
              <li key={v.id}>
                <OfferingCard view={v} />
              </li>
            ))}
          </ul>
          {moreError ? <ErrorNotice>{moreError}</ErrorNotice> : null}
          {state.nextCursor ? (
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
        </>
      ) : null}
    </div>
  );
}

/** /account/offerings/<id>: one chadawa with its amounts, status and the receipt. */
export function OfferingDetail({
  id,
  api = defaultApi,
}: {
  id: string;
  api?: Pick<TemplesApi, "offering" | "receipt">;
}) {
  const t = useTranslations("chadawa.detail");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; view: ChadawaView }
    | { status: "error"; error: unknown }
  >({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.offering(id).then(
      (view) => !cancelled && setState({ status: "ready", view }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, id, attempt]);

  return (
    <div className="flex flex-col gap-6">
      <Button asChild variant="link" size="sm">
        <Link href="/account/offerings">{t("back")}</Link>
      </Button>
      {state.status === "loading" ? <ListSkeleton rows={1} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice
          onRetry={() => {
            setState({ status: "loading" });
            setAttempt((n) => n + 1);
          }}
          retryLabel={t("retry")}
        >
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" ? (
        <Card className="flex flex-col gap-6" data-testid="offering-detail">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="type-h2 text-ctx-heading">
                {t("title", { reference: state.view.reference })}
              </h2>
              <p className="type-body-sm text-ctx-muted">
                {formatDateTimeIst(state.view.paidAt ?? state.view.createdAt, locale)}
              </p>
            </div>
            <OfferingStatusBadge status={state.view.status} />
          </div>
          <ChadawaLines view={state.view} />
          {state.view.status === "refunded" ? (
            <p className="type-body-sm text-ctx-muted" data-testid="refunded-note">
              {t("refundedNote")}
            </p>
          ) : null}
          <ReceiptPanel view={state.view} api={api} />
        </Card>
      ) : null}
    </div>
  );
}
