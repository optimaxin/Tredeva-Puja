"use client";

import {
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  MinusIcon,
  SparklesIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import {
  capPercent,
  computeDelta,
  deltaLabel,
  deltaTone,
  MAX_PERCENT_SHOWN,
} from "@/lib/temple-portal/delta";
import { cn } from "@/lib/utils";

const TONE = {
  good: "text-success-ink",
  bad: "text-error-ink",
  neutral: "text-ctx-muted",
} as const;

/**
 * One number with an optional change against the previous period. `upIsGood`: true when more is
 * better (money received), false when more is worse (failed transfers, refunds), null when it
 * is only information (average). The change always has a sign, an arrow and words: never colour alone.
 */
export function StatCard({
  label,
  value,
  current,
  previous,
  upIsGood,
  hint,
  testId,
}: {
  label: string;
  /** The formatted headline value. */
  value: ReactNode;
  /** The raw numbers behind the delta (omit `previous` when not comparing). */
  current: number;
  previous?: number | null;
  upIsGood: boolean | null;
  hint?: ReactNode;
  testId?: string;
}) {
  const t = useTranslations("templePortal.stat");
  const delta = capPercent(computeDelta(current, previous));
  const tone = deltaTone(delta, upIsGood);
  const capped = delta.percent === MAX_PERCENT_SHOWN;
  const Icon =
    delta.direction === "up"
      ? ArrowUpRightIcon
      : delta.direction === "down"
        ? ArrowDownRightIcon
        : delta.direction === "new"
          ? SparklesIcon
          : MinusIcon;
  return (
    <Card flush className="flex flex-col gap-1 p-5" data-testid={testId}>
      <p className="type-body-sm text-ctx-muted">{label}</p>
      <p className="type-h2 [overflow-wrap:anywhere] text-ctx-heading tabular-nums">
        {value}
      </p>
      {delta.direction !== "none" ? (
        <p
          className={cn(
            "flex flex-wrap items-center gap-1 type-body-sm font-medium",
            TONE[tone],
          )}
          data-testid={testId ? `${testId}-delta` : undefined}
        >
          <Icon aria-hidden="true" className="size-4" />
          <span>
            {delta.direction === "new"
              ? t("new")
              : `${deltaLabel(delta)}${capped ? "+" : ""}`}
          </span>
          <span className="font-normal text-ctx-muted">{t("vsPrevious")}</span>
        </p>
      ) : null}
      {hint ? <p className="type-body-sm text-ctx-muted">{hint}</p> : null}
    </Card>
  );
}
