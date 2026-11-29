"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Pill } from "@/components/ui/badge";
import {
  MAX_RANGE_DAYS,
  RANGE_PRESETS,
  matchPreset,
  rangeForPreset,
  rangeProblem,
  type RangePreset,
} from "@/lib/temple-portal/range";
import type { DateRange } from "@/lib/temple-portal/types";

/**
 * Date range for stats and exports: presets (computed in IST) and a custom from/to. The range is
 * only handed up when it is valid (max 366 days, from not after to).
 */
export function DateRangePicker({
  value,
  onChange,
  now,
  maxDays = MAX_RANGE_DAYS,
  presets = RANGE_PRESETS,
}: {
  value: DateRange;
  onChange: (range: DateRange) => void;
  /** Injectable for tests. */
  now?: Date;
  /** The longest range the API accepts here (366 days, 92 for settlements). */
  maxDays?: number;
  /** Which presets to offer (settlements leave out the financial year: it can exceed 92 days). */
  presets?: readonly RangePreset[];
}) {
  const t = useTranslations("templePortal.range");
  const active = matchPreset(value, now);
  const [custom, setCustom] = useState<DateRange>(value);
  const [open, setOpen] = useState(false);
  const problem = rangeProblem(custom, maxDays);
  const [showProblem, setShowProblem] = useState(false);

  function pick(preset: RangePreset) {
    const next = rangeForPreset(preset, now);
    setCustom(next);
    setOpen(false);
    onChange(next);
  }

  function apply() {
    setShowProblem(true);
    if (problem) return;
    onChange(custom);
  }

  return (
    <div className="flex flex-col gap-3" data-testid="date-range">
      <div role="group" aria-label={t("presets")} className="flex flex-wrap gap-2">
        {presets.map((p) => (
          <Pill key={p} selected={active === p} onClick={() => pick(p)}>
            {t(`preset.${p}`)}
          </Pill>
        ))}
        <Pill selected={active === null || open} onClick={() => setOpen((v) => !v)}>
          {t("custom")}
        </Pill>
      </div>
      <p className="type-body-sm text-ctx-muted">
        {t("summary", { from: value.from, to: value.to })}
      </p>
      {open || active === null ? (
        <div className="grid max-w-xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label={t("from")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={custom.from}
                onChange={(e) => setCustom({ ...custom, from: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("to")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={custom.to}
                onChange={(e) => setCustom({ ...custom, to: e.target.value })}
              />
            )}
          </Field>
          <Button type="button" variant="secondary-light" onClick={apply}>
            {t("apply")}
          </Button>
          {showProblem && problem ? (
            <p role="alert" className="type-body-sm text-ctx-error sm:col-span-3">
              {t(`problem.${problem}`, { max: maxDays })}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
