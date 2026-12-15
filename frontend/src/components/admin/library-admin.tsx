"use client";

import { PlusIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useKeyedResource } from "@/components/account/use-keyed-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { Link, useRouter } from "@/i18n/navigation";
import { adminLibraryApi, type AdminLibraryApi } from "@/lib/api/admin-library";
import { catalogLookupApi, type CatalogLookupApi } from "@/lib/api/catalog-lookup";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { durationMinutes } from "@/lib/library/player/format";
import {
  VIDEO_STATUSES,
  type AdminVideoRow,
  type VideoStatus,
} from "@/lib/library/types";
import { LibraryMetadataForm } from "./library-metadata-form";

export const STATUS_VARIANT: Record<
  VideoStatus,
  "success" | "warning" | "error" | "neutral" | "gold"
> = {
  draft: "neutral",
  uploading: "warning",
  processing: "warning",
  ready: "gold",
  published: "success",
  failed: "error",
  archived: "neutral",
};

type Api = Pick<AdminLibraryApi, "list" | "create">;

/** /admin/library: every video in every status, a status filter, search, and "new video". */
export function LibraryAdmin({
  api = adminLibraryApi,
  catalog = catalogLookupApi,
}: {
  api?: Api;
  catalog?: Pick<CatalogLookupApi, "deities" | "festivals" | "pujas">;
}) {
  const t = useTranslations("adminLibrary");
  const ts = useTranslations("adminLibrary.status");
  const td = useTranslations("library.difficulty");
  const locale = useLocale();
  const router = useRouter();
  const describe = useIdentityErrorMessage();
  const [status, setStatus] = useState<VideoStatus | "">("");
  const [q, setQ] = useState("");
  // The search box is debounced into `query`, which is what the list is keyed on.
  const [query, setQuery] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setQuery(q), 300);
    return () => clearTimeout(id);
  }, [q]);
  const [creating, setCreating] = useState(false);
  const [more, setMore] = useState(false);
  const key = `${status}|${query}`;
  const { state: first, reload } = useKeyedResource(key, () =>
    api.list({ status: status || undefined, q: query }),
  );
  const [extra, setExtra] = useState<{
    key: string;
    items: AdminVideoRow[];
    nextCursor: string | null;
    error?: unknown;
  } | null>(null);
  const added = extra && extra.key === key ? extra : null;
  const state:
    | { status: "loading" }
    | { status: "ready"; items: AdminVideoRow[]; nextCursor: string | null }
    | { status: "error"; error: unknown } =
    first.status === "ready"
      ? {
          status: "ready",
          items: [...first.data.items, ...(added?.items ?? [])],
          nextCursor: added ? added.nextCursor : first.data.nextCursor,
        }
      : first;

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMore(true);
    try {
      const p = await api.list({
        status: status || undefined,
        q: query,
        cursor: state.nextCursor,
      });
      setExtra({
        key,
        items: [...(added?.items ?? []), ...p.items],
        nextCursor: p.nextCursor,
      });
    } catch (error) {
      setExtra({ key, items: added?.items ?? [], nextCursor: state.nextCursor, error });
    } finally {
      setMore(false);
    }
  }
  const load = reload;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="type-h2 text-ctx-heading">{t("title")}</h1>
        <Button variant="primary-light" size="sm" onClick={() => setCreating((v) => !v)}>
          <PlusIcon aria-hidden="true" className="size-5" />
          {t("new")}
        </Button>
      </div>
      <p className="max-w-2xl type-body text-ctx-body">{t("lead")}</p>

      {creating ? (
        <Card className="flex flex-col gap-4" data-testid="new-video">
          <h2 className="type-h3 text-ctx-heading">{t("newTitle")}</h2>
          <LibraryMetadataForm
            catalog={catalog}
            submitLabel={t("create")}
            onSubmit={async (fields) => {
              const created = await api.create(fields);
              router.push(`/admin/library/${created.id}`);
            }}
            onCancel={() => setCreating(false)}
          />
        </Card>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("filterStatus")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value as VideoStatus | "")}
            >
              <option value="">{t("all")}</option>
              {VIDEO_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ts(s)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("search")}>
          {(p) => (
            <Input
              {...p}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
        </Field>
      </div>

      {state.status === "loading" ? <ListSkeleton rows={3} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={load} retryLabel={t("retry")}>
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <p className="type-body text-ctx-body" data-testid="library-admin-empty">
          {t("empty")}
        </p>
      ) : null}
      {state.status === "ready" ? (
        <ul className="flex flex-col gap-3">
          {state.items.map((v) => (
            <li key={v.id}>
              <Card className="flex flex-col gap-2" data-testid={`video-${v.id}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h2 className="min-w-0 type-h3 [overflow-wrap:anywhere] text-ctx-heading">
                    <Link
                      href={`/admin/library/${v.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {v.titleEn || v.titleHi || t("untitled")}
                    </Link>
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant={STATUS_VARIANT[v.status]}>{ts(v.status)}</Badge>
                    <Badge variant={v.access === "premium" ? "gold" : "neutral"}>
                      {t(v.access === "premium" ? "premium" : "free")}
                    </Badge>
                  </div>
                </div>
                <p className="type-body-sm text-ctx-muted">
                  {td(v.difficulty)}
                  {v.durationSeconds
                    ? ` · ${t("minutes", { minutes: durationMinutes(v.durationSeconds) })}`
                    : ""}
                  {v.transcode ? ` · ${t(`transcode.${v.transcode.state}`)}` : ""}
                  {` · ${formatDateTimeIst(v.updatedAt, locale)}`}
                </p>
                {v.failureReason ? (
                  <p className="type-body-sm text-error-ink">{v.failureReason}</p>
                ) : null}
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
          loading={more}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
