"use client";

import { ClockIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useNow } from "@/components/bookings/use-now";
import { formatMoney } from "@/lib/bookings/money";
import { formatCountdown, secondsUntil } from "@/lib/bookings/time";
import { isConsistentQuote } from "@/lib/temples/amount";
import type { ChadawaQuote } from "@/lib/temples/types";

/**
 * The chadawa price, with the OFFERING and the CONVENIENCE FEE as two separate lines (decision 1)
 * and the total as their sum, plus the time left on the quote. The numbers are the API's; a quote
 * whose total is not offering + fee is refused here (`onInvalid`-style: nothing is offered to pay).
 */
export function ChadawaQuoteCard({
  quote,
  templeLabel,
  now,
  onRefresh,
}: {
  quote: ChadawaQuote;
  /** The temple's name, for the offering line. */
  templeLabel: string;
  /** Injectable for tests; defaults to a ticking clock. */
  now?: Date;
  onRefresh?: () => void;
}) {
  const t = useTranslations("chadawa.quote");
  const ticking = useNow(now === undefined);
  const clock = now ?? ticking;
  const left = secondsUntil(quote.expiresAt, clock);
  const expired = left === 0;
  const consistent = isConsistentQuote(quote);

  return (
    <div className="flex flex-col gap-4" data-testid="chadawa-quote">
      <dl className="flex flex-col gap-3">
        <div
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 type-body text-ctx-body"
          data-testid="quote-offering"
        >
          <dt className="min-w-0 flex-1 basis-44 [overflow-wrap:anywhere]">
            {t("offeringLine", { temple: templeLabel })}
          </dt>
          <dd className="ml-auto shrink-0 font-ui tabular-nums">
            {formatMoney(quote.offeringPaise)}
          </dd>
        </div>
        <div
          className="flex items-baseline justify-between gap-4 type-body text-ctx-body"
          data-testid="quote-fee"
        >
          <dt>{t("feeLine")}</dt>
          <dd className="shrink-0 font-ui tabular-nums">{formatMoney(quote.feePaise)}</dd>
        </div>
      </dl>
      {quote.feeGstPaise > 0 ? (
        <p className="type-body-sm text-ctx-muted" data-testid="quote-fee-gst">
          {t("feeGst", { gst: formatMoney(quote.feeGstPaise) })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-ctx-line pt-3">
        <span className="type-h3 text-ctx-heading">{t("total")}</span>
        <span
          className="ml-auto type-numeral text-3xl text-ctx-heading"
          data-testid="quote-total"
        >
          {formatMoney(quote.totalPaise)}
        </span>
      </div>
      <p className="type-body-sm text-ctx-muted">{t("principle")}</p>

      {!consistent ? (
        <p
          role="alert"
          data-testid="quote-inconsistent"
          className="flex gap-2 rounded-lg border border-error/30 bg-error/10 p-3 type-body-sm text-error-ink"
        >
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t("inconsistent")}
        </p>
      ) : null}

      {expired ? (
        <div
          role="alert"
          data-testid="quote-expired"
          className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink sm:flex-row sm:items-center sm:justify-between"
        >
          <p>{t("expired")}</p>
          {onRefresh ? (
            <Button size="sm" variant="secondary-light" onClick={onRefresh}>
              {t("refresh")}
            </Button>
          ) : null}
        </div>
      ) : (
        <p
          className="flex items-center gap-2 type-body-sm text-ctx-muted"
          data-testid="quote-countdown"
        >
          <ClockIcon aria-hidden="true" className="size-4 shrink-0" />
          {t("expiresIn", { time: formatCountdown(left) })}
        </p>
      )}
    </div>
  );
}

/** True when the quote can be paid right now: adds up, and has not expired. */
export function isPayable(quote: ChadawaQuote, now: Date): boolean {
  return isConsistentQuote(quote) && secondsUntil(quote.expiresAt, now) > 0;
}
