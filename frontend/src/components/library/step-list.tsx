"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatClock } from "@/lib/library/player/format";
import { pickText } from "@/lib/library/format";
import type { StepMarker } from "@/lib/library/types";
import { cn } from "@/lib/utils";

/** The puja's steps as a tappable list: the current one is highlighted; tap or Enter seeks to it. */
export function StepList({
  steps,
  activeIndex,
  onSeek,
  onPrevious,
  onNext,
}: {
  /** Sorted by start. */
  steps: StepMarker[];
  activeIndex: number;
  onSeek: (ms: number) => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const t = useTranslations("library.steps");
  const locale = useLocale();
  if (steps.length === 0) return null;
  return (
    <Card className="flex flex-col gap-3" data-testid="step-list">
      <div className="flex items-center justify-between gap-2">
        <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={onPrevious}
            aria-label={t("previous")}
          >
            <ChevronLeftIcon aria-hidden="true" className="size-5" />
          </Button>
          <Button variant="ghost" size="icon" onClick={onNext} aria-label={t("next")}>
            <ChevronRightIcon aria-hidden="true" className="size-5" />
          </Button>
        </div>
      </div>
      <ol className="flex max-h-80 flex-col gap-1 overflow-y-auto">
        {steps.map((s, i) => {
          const active = i === activeIndex;
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onSeek(s.startMs)}
                aria-current={active ? "step" : undefined}
                className={cn(
                  "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-left type-body-sm transition-colors duration-200",
                  active
                    ? "bg-gold/15 font-medium text-ctx-heading"
                    : "text-ctx-body hover:bg-ctx-line",
                )}
              >
                <span className="w-6 shrink-0 text-ctx-muted tabular-nums">{i + 1}</span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {pickText(s.titleEn, s.titleHi, locale)}
                </span>
                <span className="shrink-0 text-ctx-muted tabular-nums">
                  {formatClock(s.startMs)}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="type-body-sm text-ctx-muted">{t("hint")}</p>
    </Card>
  );
}
