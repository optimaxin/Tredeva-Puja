"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { formatDateTime } from "@/components/pandit/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { adminUsersApi, type AdminUserRow } from "@/lib/api/admin-users";
import { ROLES, type Role } from "@/lib/api/identity";

type Filter = Role | "all";

/** /admin/users: read-only user list with masked contact details. */
export function UsersList() {
  const t = useTranslations("admin.users");
  const roleNames = useTranslations("account.profile.roleNames");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [filter, setFilter] = useState<Filter>("all");
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<{
    key: string;
    rows: AdminUserRow[];
    cursor: string | null;
    error: unknown;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const key = `${filter}|${attempt}`;
  const loading = page?.key !== key;
  const rows = page?.rows ?? [];
  const cursor = page?.cursor ?? null;
  const error = page?.key === key ? page.error : null;
  const role = filter === "all" ? undefined : filter;

  useEffect(() => {
    let cancelled = false;
    adminUsersApi.list({ role, limit: 25 }).then(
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
  }, [key, role]);

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const next = await adminUsersApi.list({ role, cursor, limit: 25 });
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

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>

      <div className="max-w-xs">
        <Field label={t("filter")}>
          {(p) => (
            <Select
              {...p}
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
            >
              <option value="all">{t("allRoles")}</option>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {roleNames(r)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {loading ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : error ? (
        <ErrorNotice onRetry={() => setAttempt((n) => n + 1)} retryLabel={t("retry")}>
          {describe(error)}
        </ErrorNotice>
      ) : rows.length === 0 ? (
        <Card>
          <p className="type-body text-ctx-body">{t("empty")}</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" aria-label={t("listLabel")}>
          {rows.map((u) => (
            <li key={u.id}>
              <Card className="flex flex-col gap-2" data-testid={`user-${u.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="type-h4 text-ctx-heading">
                    {u.displayName ?? t("unnamed")}
                  </p>
                  <ul className="flex flex-wrap gap-2" aria-label={t("roles")}>
                    {u.roles.map((r) => (
                      <li key={r}>
                        <Badge variant={r === "customer" ? "neutral" : "gold"}>
                          {roleNames(r)}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="type-body-sm text-ctx-body">
                  {[u.phone, u.email].filter(Boolean).join(" · ") || "—"}
                </p>
                <p className="type-body-sm text-ctx-muted">
                  {t("joined", { date: formatDateTime(u.createdAt, locale) })}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {!loading && cursor ? (
        <div>
          <Button
            variant="secondary-light"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? t("loading") : t("loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
