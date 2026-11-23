"use client";

import { SearchIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { adminPanditsApi, type AdminPanditRow } from "@/lib/api/admin-pandits";
import { formatDateTime } from "@/components/pandit/format";
import { StatusBadge } from "@/components/pandit/status";
import { PANDIT_STATUSES, type PanditStatus } from "@/lib/pandit-constants";
import { cn } from "@/lib/utils";

type Filter = PanditStatus | "all";
const isStatus = (v: string | null): v is PanditStatus =>
  v !== null && (PANDIT_STATUSES as readonly string[]).includes(v);

/** /admin/pandits: onboarding queue with a status tab per state and live counts. */
export function PanditQueue() {
  const t = useTranslations("admin");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [filter, setFilter] = useState<Filter>(() => {
    if (typeof window === "undefined") return "documents_submitted";
    const fromUrl = new URLSearchParams(window.location.search).get("status");
    return isStatus(fromUrl) ? fromUrl : "documents_submitted";
  });
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<{
    key: string;
    rows: AdminPanditRow[];
    cursor: string | null;
    error: unknown;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [counts, setCounts] = useState<Record<PanditStatus, number> | null>(null);

  const fetchPage = useCallback(
    (after: string | null) =>
      adminPanditsApi.list({
        status: filter === "all" ? undefined : filter,
        q: applied,
        cursor: after,
        limit: 25,
      }),
    [filter, applied],
  );

  // `loading` is derived: the page on screen belongs to an older filter/search/attempt.
  const key = `${filter}|${applied}|${attempt}`;
  const loading = page?.key !== key;
  const rows = page?.rows ?? [];
  const cursor = page?.cursor ?? null;
  const error = page?.key === key ? page.error : null;

  useEffect(() => {
    let cancelled = false;
    fetchPage(null).then(
      (first) => {
        if (!cancelled)
          setPage({ key, rows: first.items, cursor: first.nextCursor, error: null });
      },
      (e: unknown) => {
        if (!cancelled) setPage({ key, rows: [], cursor: null, error: e });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fetchPage, key]);

  useEffect(() => {
    let cancelled = false;
    adminPanditsApi.counts().then(
      (c) => !cancelled && setCounts(c),
      () => undefined, // counts are a convenience; the list shows real errors
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = (next: Filter) => {
    setFilter(next);
    window.history.replaceState(null, "", next === "all" ? "?" : `?status=${next}`);
  };

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const next = await fetchPage(cursor);
      setPage((p) =>
        p && p.key === key
          ? { ...p, rows: [...p.rows, ...next.items], cursor: next.nextCursor }
          : p,
      );
    } catch (e) {
      setPage((p) => (p && p.key === key ? { ...p, error: e } : p));
    } finally {
      setLoadingMore(false);
    }
  }

  const tabs: Filter[] = ["all", ...PANDIT_STATUSES];
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : null;

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("queue.title")}</h1>
        <p className="mt-3 type-lead text-ctx-body">{t("queue.lead")}</p>
      </header>

      <div
        role="tablist"
        aria-label={t("queue.tabsLabel")}
        className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
      >
        {tabs.map((tab) => {
          const count = tab === "all" ? total : counts?.[tab];
          const active = tab === filter;
          return (
            <button
              key={tab}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => choose(tab)}
              className={cn(
                "flex min-h-11 items-center gap-2 rounded-pill border px-4 type-label whitespace-nowrap transition-colors",
                active
                  ? "border-ctx-accent bg-gold/15 text-ctx-heading"
                  : "border-ctx-line text-ctx-body hover:border-ctx-accent",
              )}
            >
              {tab === "all" ? t("queue.all") : t(`status.${tab}`)}
              {count !== undefined && count !== null ? (
                <span
                  className="rounded-pill bg-ctx-line px-2 text-xs"
                  data-testid={`count-${tab}`}
                >
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <form
        role="search"
        className="flex items-end gap-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setApplied(search.trim());
        }}
      >
        <Field label={t("queue.search")} className="flex-1">
          {(p) => (
            <Input
              {...p}
              type="search"
              placeholder={t("queue.searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="secondary-light"
          aria-label={t("queue.searchButton")}
        >
          <SearchIcon aria-hidden="true" className="size-5" />
        </Button>
      </form>

      {loading ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : error ? (
        <ErrorNotice onRetry={() => setAttempt((n) => n + 1)} retryLabel={t("retry")}>
          {describe(error)}
        </ErrorNotice>
      ) : rows.length === 0 ? (
        <p className="type-body text-ctx-muted">{t("queue.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={`/admin/pandits/${row.id}`} className="rounded-2xl block">
                <Card interactive className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="type-h4 text-ctx-heading">
                      {row.fullName ?? t("queue.unnamed")}
                    </span>
                    <StatusBadge status={row.status} />
                  </div>
                  <p className="type-body-sm text-ctx-body">
                    {row.serviceAddressText ? `${row.serviceAddressText} · ` : ""}
                    {t("queue.documents", {
                      accepted: row.documentsAccepted,
                      total: row.documentsTotal,
                    })}
                  </p>
                  <p className="type-body-sm text-ctx-muted">
                    {row.submittedAt
                      ? t("queue.submitted", {
                          date: formatDateTime(row.submittedAt, locale),
                        })
                      : t("queue.notSubmitted")}
                  </p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {cursor && !loading ? (
        <div>
          <Button
            variant="secondary-light"
            onClick={() => void loadMore()}
            disabled={loadingMore}
          >
            {loadingMore ? t("loading") : t("queue.loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
