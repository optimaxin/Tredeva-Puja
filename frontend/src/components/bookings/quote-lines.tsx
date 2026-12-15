"use client";

import { useLocale, useTranslations } from "next-intl";
import type { Quote } from "@/lib/api/bookings";
import { formatMoney } from "@/lib/bookings/money";
import { quoteLineLabel } from "@/lib/bookings/quote";
import { cn } from "@/lib/utils";

/**
 * The itemised price: one row per line, the price before GST, GST as its own row (added on top, never
 * included in the lines), then the total to pay. The total is the API's `totalPaise`, never recomputed here.
 */
export function QuoteLines({ quote, className }: { quote: Quote; className?: string }) {
  const t = useTranslations("booking.quote");
  const locale = useLocale();
  return (
    <div className={cn("flex flex-col gap-3", className)} data-testid="quote-lines">
      <dl className="flex flex-col gap-2">
        {quote.lines.map((line) => (
          <div
            key={line.code}
            className="flex items-baseline justify-between gap-4 type-body text-ctx-body"
            data-testid={`quote-line-${line.code}`}
          >
            <dt>{quoteLineLabel(line, locale)}</dt>
            <dd className="shrink-0 font-ui tabular-nums">
              {formatMoney(line.amountPaise)}
            </dd>
          </div>
        ))}
      </dl>
      <dl className="flex flex-col gap-2 border-t border-ctx-line pt-3">
        <div
          className="flex items-baseline justify-between gap-4 type-body text-ctx-body"
          data-testid="quote-before-gst"
        >
          <dt>{t("beforeGst")}</dt>
          <dd className="shrink-0 font-ui tabular-nums">
            {formatMoney(quote.taxablePaise)}
          </dd>
        </div>
        <div
          className="flex items-baseline justify-between gap-4 type-body text-ctx-body"
          data-testid="quote-gst"
        >
          <dt>{t("gst", { percent: String(quote.gstBps / 100) })}</dt>
          <dd className="shrink-0 font-ui tabular-nums">{formatMoney(quote.gstPaise)}</dd>
        </div>
      </dl>
      <div className="flex items-baseline justify-between gap-4 border-t border-ctx-line pt-3">
        <span className="type-h3 text-ctx-heading">{t("total")}</span>
        <span
          className="type-numeral text-3xl text-ctx-heading"
          data-testid="quote-total"
        >
          {formatMoney(quote.totalPaise)}
        </span>
      </div>
    </div>
  );
}
