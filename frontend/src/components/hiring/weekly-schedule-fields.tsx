"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import type { WeeklyWindow } from "@/lib/api/pandit";
import { TIME_OPTIONS, WEEKDAY_KEYS, WEEKDAY_ORDER } from "@/lib/pandit/availability";
import { LIMITS } from "@/lib/pandit-constants";

/**
 * A controlled weekly schedule editor (same rules as the pandit availability page: up to 3
 * windows per day, 30-minute steps). The parent owns the list and validates it.
 */
export function WeeklyScheduleFields({
  windows,
  onChange,
}: {
  windows: WeeklyWindow[];
  onChange: (windows: WeeklyWindow[]) => void;
}) {
  const t = useTranslations("pandit.availability");
  const update = (index: number, patch: Partial<WeeklyWindow>) =>
    onChange(windows.map((w, i) => (i === index ? { ...w, ...patch } : w)));

  return (
    <div className="flex flex-col gap-5">
      {WEEKDAY_ORDER.map((weekday) => {
        const day = windows
          .map((w, index) => ({ w, index }))
          .filter(({ w }) => w.weekday === weekday);
        const label = t(`days.${WEEKDAY_KEYS[weekday]}`);
        return (
          <fieldset
            key={weekday}
            className="flex flex-col gap-2 border-t border-ctx-line pt-4"
          >
            <legend className="type-label text-ctx-heading">{label}</legend>
            {day.length === 0 ? (
              <p className="type-body-sm text-ctx-muted">{t("dayOff")}</p>
            ) : null}
            {day.map(({ w, index }) => (
              <div key={index} className="flex flex-wrap items-end gap-3">
                <Field label={t("from")} className="min-w-32 flex-1">
                  {(p) => (
                    <Select
                      {...p}
                      value={w.start}
                      onChange={(e) => update(index, { start: e.target.value })}
                    >
                      {TIME_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={t("to")} className="min-w-32 flex-1">
                  {(p) => (
                    <Select
                      {...p}
                      value={w.end}
                      onChange={(e) => update(index, { end: e.target.value })}
                    >
                      {TIME_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("removeWindow", { day: label })}
                  onClick={() => onChange(windows.filter((_, i) => i !== index))}
                >
                  <Trash2Icon aria-hidden="true" className="size-4" />
                </Button>
              </div>
            ))}
            {day.length < LIMITS.windowsPerDay ? (
              <div>
                <Button
                  type="button"
                  variant="secondary-light"
                  size="sm"
                  onClick={() =>
                    onChange([...windows, { weekday, start: "06:00", end: "12:00" }])
                  }
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                  {t("addWindow", { day: label })}
                </Button>
              </div>
            ) : null}
          </fieldset>
        );
      })}
    </div>
  );
}
