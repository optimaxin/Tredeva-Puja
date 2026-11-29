"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { MAX_SANKALP_NAME_LENGTH, MAX_SANKALP_NAMES } from "@/lib/temples/sankalp";

/**
 * Sankalp names: whom the offering or puja is made in the name of. Optional. One input per name;
 * `names` always has at least one (possibly empty) row. Blank rows are dropped when sending.
 */
export function SankalpFields({
  names,
  onChange,
}: {
  names: string[];
  onChange: (next: string[]) => void;
}) {
  const t = useTranslations("temples.sankalp");
  const rows = names.length > 0 ? names : [""];
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="type-h3 text-ctx-heading">{t("title")}</legend>
      <p className="type-body-sm text-ctx-muted">{t("hint")}</p>
      {rows.map((name, i) => (
        <div key={i} className="flex items-end gap-2">
          <Field label={t("nameN", { n: i + 1 })} className="min-w-0 flex-1">
            {(p) => (
              <Input
                {...p}
                value={name}
                maxLength={MAX_SANKALP_NAME_LENGTH}
                autoComplete="off"
                onChange={(e) =>
                  onChange(rows.map((r, j) => (j === i ? e.target.value : r)))
                }
              />
            )}
          </Field>
          {rows.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("removeN", { n: i + 1 })}
              onClick={() => onChange(rows.filter((_, j) => j !== i))}
            >
              <Trash2Icon aria-hidden="true" className="size-5" />
            </Button>
          ) : null}
        </div>
      ))}
      {rows.length < MAX_SANKALP_NAMES ? (
        <Button
          type="button"
          variant="secondary-light"
          size="sm"
          className="self-start"
          onClick={() => onChange([...rows, ""])}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("add")}
        </Button>
      ) : null}
    </fieldset>
  );
}
