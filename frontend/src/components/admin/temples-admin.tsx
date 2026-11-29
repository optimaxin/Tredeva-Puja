"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { Link, useRouter } from "@/i18n/navigation";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import type { AdminTempleSummary, TempleStatus } from "@/lib/temples/types";
import { TempleForm } from "./temple-form";

const STATUSES: TempleStatus[] = ["draft", "onboarding", "active", "suspended"];
const STATUS_VARIANT = {
  active: "success",
  onboarding: "warning",
  draft: "neutral",
  suspended: "error",
} as const;

export function TempleStatusBadge({ status }: { status: TempleStatus }) {
  const t = useTranslations("adminTemples.status");
  return <Badge variant={STATUS_VARIANT[status] ?? "neutral"}>{t(status)}</Badge>;
}

type ListState =
  | { status: "loading" }
  | { status: "ready"; items: AdminTempleSummary[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

/** /admin/temples: every temple with its status, a filter, and "New temple" (`temples.manage`). */
export function TemplesAdmin({
  api = defaultApi,
}: {
  api?: Pick<AdminTemplesApi, "temples">;
}) {
  const t = useTranslations("adminTemples.list");
  const ts = useTranslations("adminTemples.status");
  const describe = useIdentityErrorMessage();
  const router = useRouter();
  const [status, setStatus] = useState<TempleStatus | "">("");
  const [q, setQ] = useState("");
  const [state, setState] = useState<ListState>({ status: "loading" });
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.temples.list({ status: status || undefined, q: q || undefined }).then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, status, q, version]);

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    try {
      const page = await api.temples.list({
        status: status || undefined,
        q: q || undefined,
        cursor: state.nextCursor,
      });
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
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
          <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
        </div>
        <Button
          variant="primary-light"
          onClick={() => setCreating((v) => !v)}
          aria-expanded={creating}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("new")}
        </Button>
      </header>

      {creating ? (
        <Card data-testid="new-temple">
          <h2 className="mb-4 type-h3 text-ctx-heading">{t("newTitle")}</h2>
          <TempleForm
            submitLabel={t("create")}
            onSubmit={async (values) => {
              const created = await api.temples.create(values);
              router.push(`/admin/temples/${created.id}`);
            }}
          />
        </Card>
      ) : null}

      <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
        <Field label={t("search")}>
          {(p) => (
            <Input
              {...p}
              type="search"
              value={q}
              onChange={(e) => {
                setState({ status: "loading" });
                setQ(e.target.value);
              }}
            />
          )}
        </Field>
        <Field label={t("statusFilter")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => {
                setState({ status: "loading" });
                setStatus((e.target.value as TempleStatus) || "");
              }}
            >
              <option value="">{t("allStatuses")}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ts(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {state.status === "loading" ? <ListSkeleton label={t("loading")} /> : null}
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
        <Card variant="cream" data-testid="temples-admin-empty">
          <p className="type-body text-ctx-body">{t("empty")}</p>
        </Card>
      ) : null}
      {state.status === "ready" && state.items.length > 0 ? (
        <ul className="flex max-w-3xl flex-col gap-4">
          {state.items.map((x) => (
            <li key={x.id}>
              <Card
                interactive
                className="flex flex-col gap-2"
                data-testid={`temple-${x.id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                    <Link
                      href={`/admin/temples/${x.id}`}
                      className="after:absolute after:inset-0 after:content-['']"
                    >
                      {x.name}
                    </Link>
                  </h2>
                  <TempleStatusBadge status={x.status} />
                </div>
                <p className="type-body-sm text-ctx-muted">
                  {[x.city, x.state].filter(Boolean).join(", ")} · {x.legalName}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
      {state.status === "ready" && state.nextCursor ? (
        <Button
          variant="secondary-light"
          className="self-start"
          onClick={() => void loadMore()}
          loading={moreBusy}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
