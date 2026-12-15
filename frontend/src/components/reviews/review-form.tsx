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
import { StatusBadge } from "@/components/bookings/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { bookingsApi, type BookingDetail, type BookingsApi } from "@/lib/api/bookings";
import { IdentityApiError } from "@/lib/api/identity";
import {
  NEGATIVE_TAGS,
  POSITIVE_TAGS,
  reviewsApi,
  type ReviewTag,
  type ReviewView,
  type ReviewsApi,
} from "@/lib/api/reviews";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";

type Api = Pick<ReviewsApi, "tags" | "create" | "get">;
type BApi = Pick<BookingsApi, "get">;

interface Loaded {
  booking: BookingDetail;
  tags: ReviewTag[];
  review: ReviewView | null;
}

const MAX_TEXT = 1000;

function Stars({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange?: (n: number) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("reviews");
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-2 type-label text-ctx-heading">{t("rating")}</legend>
      <div className="flex gap-1" role="radiogroup" aria-label={t("rating")}>
        {[1, 2, 3, 4, 5].map((n) => (
          <label
            key={n}
            className={cn(
              "relative flex size-12 cursor-pointer items-center justify-center rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ctx-accent",
              disabled && "cursor-default",
            )}
          >
            <input
              type="radio"
              name="rating"
              value={n}
              checked={value === n}
              onChange={() => onChange?.(n)}
              className="sr-only"
              aria-label={t("starsLabel", { count: n })}
            />
            <StarIcon
              aria-hidden="true"
              className={cn(
                "size-8",
                n <= value ? "fill-saffron text-saffron" : "text-ctx-muted",
              )}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function TagGroup({
  title,
  tags,
  selected,
  onToggle,
  locale,
  disabled,
}: {
  title: string;
  tags: ReviewTag[];
  selected: readonly string[];
  onToggle: (key: string) => void;
  locale: string;
  disabled?: boolean;
}) {
  if (tags.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 type-label text-ctx-heading">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {tags.map((tag) => {
          const on = selected.includes(tag.key);
          return (
            <label
              key={tag.key}
              className={cn(
                "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-pill border px-4 type-body-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ctx-accent",
                on
                  ? "border-ctx-accent bg-gold/15 text-ctx-heading"
                  : "border-ctx-line text-ctx-body",
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={on}
                onChange={() => onToggle(tag.key)}
              />
              {pickText(tag.labelEn, tag.labelHi, locale)}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** A review that already exists: read only. */
function ExistingReview({ review, tags }: { review: ReviewView; tags: ReviewTag[] }) {
  const t = useTranslations("reviews");
  const locale = useLocale();
  const labelOf = (key: string) => {
    const tag = tags.find((x) => x.key === key);
    return tag ? pickText(tag.labelEn, tag.labelHi, locale) : key;
  };
  return (
    <Card className="flex flex-col gap-4" data-testid="existing-review">
      <h2 className="type-h3 text-ctx-heading">{t("yours")}</h2>
      <Stars value={review.rating} disabled />
      {review.tags.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {review.tags.map((k) => (
            <li key={k}>
              <Badge variant="neutral">{labelOf(k)}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {review.text ? (
        <p className="type-body [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
          {review.text}
        </p>
      ) : null}
      <p className="type-body-sm text-ctx-muted">
        {t("writtenOn", { date: formatDateTimeIst(review.createdAt, locale) })}
      </p>
    </Card>
  );
}

function Form({
  loaded,
  api,
  onSaved,
}: {
  loaded: Loaded;
  api: Api;
  onSaved: (r: ReviewView) => void;
}) {
  const t = useTranslations("reviews");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [rating, setRating] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const toggle = (key: string) =>
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));
  const byKeys = (keys: readonly string[]) =>
    loaded.tags.filter((x) => keys.includes(x.key));
  const known = new Set<string>([...POSITIVE_TAGS, ...NEGATIVE_TAGS]);
  const positive = byKeys(POSITIVE_TAGS);
  const negative = byKeys(NEGATIVE_TAGS);
  const other = loaded.tags.filter((x) => !known.has(x.key));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (rating < 1) return;
    setBusy(true);
    setError(null);
    try {
      const trimmed = text.trim();
      onSaved(
        await api.create(loaded.booking.id, {
          rating,
          tags: picked,
          ...(trimmed ? { text: trimmed } : {}),
        }),
      );
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-6"
      data-testid="review-form"
    >
      <Card className="flex flex-col gap-6">
        <div>
          <h2 className="type-h3 text-ctx-heading">
            {pickText(
              loaded.booking.pujaType.nameEn,
              loaded.booking.pujaType.nameHi,
              locale,
            )}
          </h2>
          <p className="type-body-sm text-ctx-muted">
            {t("code", { code: loaded.booking.code })}
          </p>
        </div>
        <div>
          <Stars value={rating} onChange={setRating} />
          {shown && rating < 1 ? (
            <p role="alert" className="mt-2 type-body-sm text-ctx-error">
              {t("ratingRequired")}
            </p>
          ) : null}
        </div>
        <TagGroup
          title={t("goodTags")}
          tags={positive}
          selected={picked}
          onToggle={toggle}
          locale={locale}
        />
        <TagGroup
          title={t("concernTags")}
          tags={negative}
          selected={picked}
          onToggle={toggle}
          locale={locale}
        />
        <TagGroup
          title={t("otherTags")}
          tags={other}
          selected={picked}
          onToggle={toggle}
          locale={locale}
        />
        <Field label={t("text")} hint={t("textHint", { max: MAX_TEXT })}>
          {(p) => (
            <Textarea
              {...p}
              rows={4}
              maxLength={MAX_TEXT}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </Field>
        <p className="type-body-sm text-ctx-muted">{t("pointsNote")}</p>
        {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
        <div>
          <Button
            type="submit"
            variant="primary-light"
            loading={busy}
            loadingLabel={t("sending")}
          >
            {t("submit")}
          </Button>
        </div>
      </Card>
    </form>
  );
}

/** /account/bookings/[id]/review: rate a completed puja (one review per booking, within 14 days). */
export function ReviewForm({
  bookingId,
  api = reviewsApi,
  bookings = bookingsApi,
}: {
  bookingId: string;
  api?: Api;
  bookings?: BApi;
}) {
  const t = useTranslations("reviews");
  const describe = useIdentityErrorMessage();
  const load = useCallback(async (): Promise<Loaded> => {
    const [booking, tags, review] = await Promise.all([
      bookings.get(bookingId),
      api.tags(),
      api.get(bookingId).catch((e: unknown) => {
        // 404 = no review yet, which is the normal case here.
        if (e instanceof IdentityApiError && e.status === 404) return null;
        throw e;
      }),
    ]);
    return { booking, tags, review };
  }, [api, bookings, bookingId]);
  const { state, reload } = useResource<Loaded>(load);
  const [saved, setSaved] = useState<ReviewView | null>(null);

  const back = (
    <Link
      href={`/account/bookings/${encodeURIComponent(bookingId)}`}
      className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
    >
      ← {t("back")}
    </Link>
  );

  if (state.status === "loading") return <ListSkeleton rows={3} label={t("loading")} />;
  if (state.status === "error")
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      </div>
    );

  const { booking, tags } = state.data;
  const review = saved ?? state.data.review;
  const canWrite = booking.status === "completed";
  return (
    <div className="flex flex-col gap-6">
      {back}
      {saved ? <SuccessNotice message={t("thanks")} /> : null}
      {review ? (
        <ExistingReview review={review} tags={tags} />
      ) : canWrite ? (
        <Form loaded={state.data} api={api} onSaved={setSaved} />
      ) : (
        <Card className="flex flex-col gap-3" data-testid="review-not-ready">
          <div className="flex items-center gap-3">
            <StatusBadge status={booking.status} />
          </div>
          <p className="type-body text-ctx-body">{t("notYet")}</p>
        </Card>
      )}
    </div>
  );
}
