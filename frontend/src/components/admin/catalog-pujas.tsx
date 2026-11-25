"use client";

import { PencilIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  adminCatalogApi,
  type AdminPujaListItem,
  type AdminTaxon,
  type PujaStatus,
} from "@/lib/api/admin-catalog";

const PAGE_SIZE = 25;
const STATUSES: readonly PujaStatus[] = ["draft", "published", "archived"];
const STATUS_VARIANT = {
  draft: "neutral",
  published: "success",
  archived: "warning",
} as const;

type Filters = { status: PujaStatus | ""; q: string };

/**
 * The Pujas tab: filter by status, search by name or short name, "Load more" with the API's
 * cursor. `version` changes after an edit elsewhere so the list reloads.
 */
export function PujasTab({
  categories,
  version,
  onNew,
  onOpen,
}: {
  categories: AdminTaxon[];
  version: number;
  onNew: () => void;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations("admin.catalog");
  const tp = useTranslations("admin.catalog.pujas");
  const describe = useIdentityErrorMessage();
  const [filters, setFilters] = useState<Filters>({ status: "", q: "" });
  const [draftQ, setDraftQ] = useState("");
  // One result per (version, filters) key. A different key means "loading": no setState in
  // an effect body, and a slow answer for an old key is simply ignored.
  const key = `${version}|${filters.status}|${filters.q}`;
  const [result, setResult] = useState<{
    key: string;
    items: AdminPujaListItem[];
    next: string | null;
    error: unknown;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    adminCatalogApi.pujas
      .list({ status: filters.status || undefined, q: filters.q, limit: PAGE_SIZE })
      .then(
        (page) => {
          if (!cancelled)
            setResult({ key, items: page.items, next: page.nextCursor, error: null });
        },
        (error: unknown) => {
          if (!cancelled) setResult({ key, items: [], next: null, error });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [key, filters, retry]);

  const current = result && result.key === key ? result : null;
  const loading = current === null;
  const items = current?.items ?? [];
  const next = current?.next ?? null;
  const error = current?.error ?? moreError;

  async function loadMore() {
    if (!next) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await adminCatalogApi.pujas.list({
        status: filters.status || undefined,
        q: filters.q,
        cursor: next,
        limit: PAGE_SIZE,
      });
      setResult((r) =>
        r && r.key === key
          ? { ...r, items: [...r.items, ...page.items], next: page.nextCursor }
          : r,
      );
    } catch (e) {
      setMoreError(e);
    } finally {
      setLoadingMore(false);
    }
  }

  function search(e: FormEvent) {
    e.preventDefault();
    setFilters((f) => ({ ...f, q: draftQ.trim() }));
  }

  const categoryName = (id: string | null) =>
    id ? (categories.find((c) => c.id === id)?.nameEn ?? null) : null;
  const filtered = filters.status !== "" || filters.q !== "";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <form
          role="search"
          aria-label={tp("filterLabel")}
          onSubmit={search}
          className="flex flex-wrap items-end gap-3"
        >
          <Field label={tp("searchLabel")} className="min-w-56">
            {(p) => (
              <Input
                {...p}
                type="search"
                value={draftQ}
                placeholder={tp("searchPlaceholder")}
                onChange={(e) => setDraftQ(e.target.value)}
              />
            )}
          </Field>
          <Field label={tp("statusFilter")}>
            {(p) => (
              <Select
                {...p}
                value={filters.status}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    status: e.target.value as Filters["status"],
                  }))
                }
              >
                <option value="">{tp("statusAll")}</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Button type="submit" variant="secondary-light" className="min-h-14">
            {tp("search")}
          </Button>
        </form>
        <Button onClick={onNew}>
          <PlusIcon aria-hidden="true" className="size-4" />
          {tp("newPuja")}
        </Button>
      </div>

      {loading ? (
        <ListSkeleton rows={4} label={t("loading")} />
      ) : error && items.length === 0 ? (
        <ErrorNotice
          onRetry={() => {
            setResult(null);
            setRetry((n) => n + 1);
          }}
          retryLabel={t("retry")}
        >
          {describe(error)}
        </ErrorNotice>
      ) : items.length === 0 ? (
        <Card>
          <p className="type-body text-ctx-body">
            {filtered ? tp("emptyFiltered") : tp("empty")}
          </p>
        </Card>
      ) : (
        <>
          <ul className="flex flex-col gap-3" aria-label={tp("listLabel")}>
            {items.map((p) => (
              <li key={p.id}>
                <Card
                  className="flex flex-wrap items-center justify-between gap-3"
                  data-testid={`puja-${p.slug}`}
                >
                  <div className="min-w-0">
                    <p className="type-h4 text-ctx-heading">{p.nameEn}</p>
                    <p lang="hi" className="type-body-sm text-ctx-muted">
                      {p.nameHi}
                    </p>
                    <p className="type-body-sm text-ctx-muted">
                      {p.slug}
                      {categoryName(p.categoryId)
                        ? ` · ${categoryName(p.categoryId)}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={STATUS_VARIANT[p.status]}>
                      {t(`status.${p.status}`)}
                    </Badge>
                    <Badge variant={p.priced ? "gold" : "neutral"}>
                      {p.priced ? tp("priced") : tp("unpriced")}
                    </Badge>
                    <Button
                      size="sm"
                      variant="secondary-light"
                      onClick={() => onOpen(p.id)}
                    >
                      <PencilIcon aria-hidden="true" className="size-4" />
                      <span>
                        {t("edit")}

                        <span className="sr-only"> {p.nameEn}</span>
                      </span>
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
          {next ? (
            <div>
              <Button
                variant="secondary-light"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? tp("loadingMore") : tp("loadMore")}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
