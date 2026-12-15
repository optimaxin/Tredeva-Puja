"use client";

import { StarIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { labelOr, UUID_RE, parseCount } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { PlaceholderBanner } from "@/components/phase9/placeholder-banner";
import { ReasonAction } from "@/components/phase9/reason-action";
import { shortId } from "@/components/phase9/short-id";
import { Tabs } from "@/components/phase9/tabs";
import { usePagedList } from "@/components/phase9/use-paged-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  adminReviewsApi,
  REVIEW_STATUSES,
  type AdminReview,
  type AdminReviewsApi,
  type ReviewStatus,
  type ReviewsConfig,
} from "@/lib/api/reviews";
import { formatDateTimeIst } from "@/lib/bookings/time";

type Api = Pick<AdminReviewsApi, "list" | "hide" | "restore" | "config" | "saveConfig">;

function ReviewsList({ api }: { api: Api }) {
  const t = useTranslations("adminReviews");
  const locale = useLocale();
  const [rating, setRating] = useState("");
  const [status, setStatus] = useState<ReviewStatus | "">("");
  const [pandit, setPandit] = useState("");
  const panditOk = pandit.trim() === "" || UUID_RE.test(pandit.trim());
  const key = `${rating}|${status}|${panditOk ? pandit.trim() : ""}`;
  const list = usePagedList<AdminReview>(key, (cursor) =>
    api.list({
      rating: rating ? Number(rating) : undefined,
      status: status || undefined,
      panditId: panditOk && pandit.trim() ? pandit.trim() : undefined,
      cursor,
    }),
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t("filter.rating")}>
          {(p) => (
            <Select {...p} value={rating} onChange={(e) => setRating(e.target.value)}>
              <option value="">{t("filter.any")}</option>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {t("stars", { count: n })}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("filter.status")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value as ReviewStatus | "")}
            >
              <option value="">{t("filter.any")}</option>
              {REVIEW_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label={t("filter.pandit")}
          error={panditOk ? undefined : t("filter.panditProblem")}
        >
          {(p) => (
            <Input {...p} value={pandit} onChange={(e) => setPandit(e.target.value)} />
          )}
        </Field>
      </div>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="reviews-list">
            {items.map((r) => (
              <li key={r.id}>
                <Card className="flex flex-col gap-3" data-testid={`review-${r.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="flex items-center gap-1 type-label text-ctx-heading">
                      <StarIcon
                        aria-hidden="true"
                        className="size-5 fill-saffron text-saffron"
                      />
                      {t("stars", { count: r.rating })}
                    </p>
                    <Badge variant={r.status === "published" ? "success" : "neutral"}>
                      {t(`status.${r.status}`)}
                    </Badge>
                  </div>
                  {r.tags.length > 0 ? (
                    <p className="type-body-sm text-ctx-body">
                      {r.tags.map((k) => labelOr(t, `tags.${k}`, k)).join(", ")}
                    </p>
                  ) : null}
                  {r.text ? (
                    <p className="type-body [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
                      {r.text}
                    </p>
                  ) : null}
                  <p className="type-body-sm text-ctx-muted">
                    {t("meta", {
                      pandit: shortId(r.panditId),
                      booking: shortId(r.bookingId),
                      date: formatDateTimeIst(r.createdAt, locale),
                    })}
                  </p>
                  {r.status === "hidden" && r.hiddenReason ? (
                    <p className="type-body-sm text-ctx-muted">
                      {t("hiddenReason", { reason: r.hiddenReason })}
                    </p>
                  ) : null}
                  <div>
                    {r.status === "published" ? (
                      <ReasonAction
                        label={t("hide")}
                        reasonLabel={t("hideReason")}
                        confirmText={t("hideConfirm")}
                        onSubmit={async (reason) => {
                          await api.hide(r.id, reason);
                          list.reload();
                        }}
                      />
                    ) : (
                      <ReasonAction
                        label={t("restore")}
                        reason="none"
                        confirmText={t("restoreConfirm")}
                        onSubmit={async () => {
                          await api.restore(r.id);
                          list.reload();
                        }}
                      />
                    )}
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

function ConfigTab({ api }: { api: Pick<AdminReviewsApi, "config" | "saveConfig"> }) {
  const t = useTranslations("adminReviews.config");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.config(), [api]);
  const { state, reload, refresh } = useResource<ReviewsConfig>(load);
  const [points, setPoints] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (state.status === "loading") return <ListSkeleton rows={1} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {describe(state.error)}
      </ErrorNotice>
    );
  const value = points ?? String(state.data.creditPoints);
  const parsed = parseCount(value, 100_000);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (parsed === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveConfig(parsed);
      await refresh();
      setPoints(null);
      setShown(false);
      setNotice(t("saved"));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {state.data.isPlaceholder ? (
        <PlaceholderBanner title={t("placeholderTitle")} body={t("placeholderBody")} />
      ) : null}
      <Card className="flex flex-col gap-4" data-testid="reviews-config">
        <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
        <p className="type-body-sm text-ctx-body">{t("body")}</p>
        <form onSubmit={save} noValidate className="flex flex-col gap-4 sm:max-w-xs">
          <Field
            label={t("points")}
            error={shown && parsed === null ? t("problem") : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={value}
                onChange={(e) => setPoints(e.target.value)}
              />
            )}
          </Field>
          {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
          <div>
            <Button
              type="submit"
              variant="primary-light"
              size="sm"
              loading={busy}
              loadingLabel={t("saving")}
            >
              {t("save")}
            </Button>
          </div>
        </form>
        <p className="type-body-sm text-ctx-muted">
          {t("version", { version: state.data.version })}
        </p>
        <SuccessNotice message={notice} />
      </Card>
    </div>
  );
}

/** /admin/reviews: every review with hide / restore (audited), and the points credited for a review (`reviews.manage`). */
export function ReviewsAdmin({ api = adminReviewsApi }: { api?: Api }) {
  const t = useTranslations("adminReviews");
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <Tabs
        label={t("tabs.label")}
        tabs={[
          {
            key: "reviews",
            label: t("tabs.reviews"),
            render: () => <ReviewsList api={api} />,
          },
          {
            key: "config",
            label: t("tabs.config"),
            render: () => <ConfigTab api={api} />,
          },
        ]}
      />
    </div>
  );
}
