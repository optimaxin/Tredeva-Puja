"use client";

import { ClockIcon, InfoIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { errorCode, type RefundPolicy } from "@/lib/api/bookings";
import type { BookablePuja } from "@/lib/bookings/bookable";
import { formatBps } from "@/lib/bookings/money";
import type { BookingDraft } from "@/lib/bookings/stepper";
import { formatCountdown, formatDateTimeIst, secondsUntil } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";
import { isSlotError, type QuoteState } from "./use-booking-flow";
import { QuoteLines } from "./quote-lines";
import { useRefundPolicy } from "./use-refund-policy";

/** Flags the API may attach to a quote that we have copy for. Unknown flags are not shown. */
const KNOWN_FLAGS = ["city_band_default"] as const;

/**
 * The cancellation summary. With a confirmed `policy` it states the refund percentages; without
 * one (loading, failed, or still a placeholder) it stays numberless.
 */
export function CancellationPolicySummary({
  policy = null,
}: {
  policy?: RefundPolicy | null;
}) {
  const t = useTranslations("booking.flow.review.policy");
  return (
    <Card
      variant="cream"
      className="flex flex-col gap-2"
      data-testid="cancellation-policy"
    >
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 type-body-sm text-ctx-body">
        {policy ? (
          <>
            <li>
              {t("beforeAssignmentN", { percent: formatBps(policy.beforeAssignmentBps) })}
            </li>
            <li>
              {policy.freeCancelHoursBefore > 0
                ? t("afterAssignmentWindowN", {
                    before: formatBps(policy.beforeAssignmentBps),
                    hours: policy.freeCancelHoursBefore,
                    after: formatBps(policy.afterAssignmentBps),
                  })
                : t("afterAssignmentN", {
                    percent: formatBps(policy.afterAssignmentBps),
                  })}
            </li>
            <li>
              {t("afterDispatchN", { percent: formatBps(policy.afterDispatchBps) })}
            </li>
            <li>{t("afterStartN", { percent: formatBps(policy.afterStartBps) })}</li>
          </>
        ) : (
          <>
            <li>{t("beforeAssignment")}</li>
            <li>{t("afterAssignment")}</li>
            <li>{t("afterStart")}</li>
          </>
        )}
        <li>{t("exact")}</li>
      </ul>
    </Card>
  );
}

/** Step 5: what you are booking, the itemised quote with its countdown, and the cancellation policy. */
export function StepReview({
  puja,
  draft,
  quote,
  addressText,
  now,
  onRefresh,
  onChangeSlot,
}: {
  puja: BookablePuja;
  draft: BookingDraft;
  quote: QuoteState;
  addressText: string | null;
  now: Date;
  onRefresh: () => void;
  onChangeSlot: () => void;
}) {
  const t = useTranslations("booking.flow.review");
  const tm = useTranslations("booking.flow.mode");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const policy = useRefundPolicy();

  const rows: [string, string | null][] = [
    [t("puja"), pickText(puja.nameEn, puja.nameHi, locale)],
    [
      t("how"),
      draft.mode
        ? `${tm(`${draft.mode}.title`)}${draft.mode === "offline" ? ` · ${tm(`${draft.tier}.title`)}` : ""}`
        : null,
    ],
    [
      t("when"),
      draft.slotStartsAt ? formatDateTimeIst(draft.slotStartsAt, locale) : null,
    ],
    [t("where"), draft.mode === "offline" ? addressText : null],
    [t("devotee"), draft.sankalpName.trim() || null],
    [t("gotra"), draft.gotra.trim() || null],
  ];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
        <p className="mt-2 type-body text-ctx-body">{t("lead")}</p>
      </div>

      <dl className="flex flex-col gap-2 type-body">
        {rows
          .filter((r): r is [string, string] => r[1] !== null)
          .map(([k, v]) => (
            <div key={k} className="grid grid-cols-[7rem_1fr] gap-3">
              <dt className="text-ctx-muted">{k}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere] text-ctx-heading">{v}</dd>
            </div>
          ))}
      </dl>

      {quote.status === "loading" || quote.status === "idle" ? (
        <ListSkeleton rows={1} label={t("quoting")} />
      ) : null}

      {quote.status === "error" && errorCode(quote.error) === "PUJA_NOT_BOOKABLE" ? (
        <div className="flex flex-col gap-3" data-testid="review-not-bookable">
          <ErrorNotice>{describe(quote.error)}</ErrorNotice>
          <Button asChild variant="secondary-light" className="self-start">
            <Link href={`/pujas/${puja.slug}`}>{t("backToPuja")}</Link>
          </Button>
        </div>
      ) : null}

      {quote.status === "error" && errorCode(quote.error) !== "PUJA_NOT_BOOKABLE" ? (
        <ErrorNotice
          onRetry={isSlotError(quote.error) ? onChangeSlot : onRefresh}
          retryLabel={isSlotError(quote.error) ? t("changeSlot") : t("retry")}
        >
          {describe(quote.error)}
        </ErrorNotice>
      ) : null}

      {quote.status === "ready" ? (
        <QuoteSection quote={quote} now={now} onRefresh={onRefresh} />
      ) : null}

      <CancellationPolicySummary policy={policy} />
    </div>
  );
}

function QuoteSection({
  quote,
  now,
  onRefresh,
}: {
  quote: Extract<QuoteState, { status: "ready" }>;
  now: Date;
  onRefresh: () => void;
}) {
  const t = useTranslations("booking.flow.review");
  const left = secondsUntil(quote.quote.expiresAt, now);
  const flags = quote.quote.flags.filter((f): f is (typeof KNOWN_FLAGS)[number] =>
    (KNOWN_FLAGS as readonly string[]).includes(f),
  );
  return (
    <Card className="flex flex-col gap-4">
      {quote.changed ? (
        <p
          role="status"
          className="rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink"
        >
          {t("priceChanged")}
        </p>
      ) : null}
      <QuoteLines quote={quote.quote} />
      {flags.map((f) => (
        <p key={f} className="flex gap-2 type-body-sm text-ctx-muted">
          <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t(`flags.${f}`)}
        </p>
      ))}
      {left > 0 ? (
        <p
          className="flex items-center gap-2 type-body-sm text-ctx-muted"
          data-testid="quote-countdown"
        >
          <ClockIcon aria-hidden="true" className="size-4" />
          {t("expiresIn", { time: formatCountdown(left) })}
        </p>
      ) : (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="type-body-sm text-warning-ink">{t("expired")}</p>
          <Button size="sm" variant="secondary-light" onClick={onRefresh}>
            {t("refresh")}
          </Button>
        </div>
      )}
    </Card>
  );
}
