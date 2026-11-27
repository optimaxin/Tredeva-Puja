"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import {
  appendRow,
  blankRow,
  bpsToPercentText,
  getAt,
  humanize,
  isFixedList,
  isLockedField,
  kindOf,
  numberText,
  paiseToRupeesText,
  percentTextToBps,
  removeAt,
  rupeesTextToPaise,
  setAt,
  type ConfigKind,
  type ConfigPath,
} from "@/lib/admin/config-form";

type Root = Record<string, unknown>;

interface Ctx {
  root: Root;
  onChange: (next: Root) => void;
  /** Label for a key: the translated name when we have one, else a readable form of the key. */
  label: (key: string) => string;
}

const TO_TEXT: Record<"bps" | "paise" | "number", (n: number) => string> = {
  bps: bpsToPercentText,
  paise: paiseToRupeesText,
  number: String,
};
const FROM_TEXT: Record<"bps" | "paise" | "number", (s: string) => number | null> = {
  bps: percentTextToBps,
  paise: rupeesTextToPaise,
  number: numberText,
};
const UNIT: Record<"bps" | "paise" | "number", string | null> = {
  bps: "%",
  paise: "₹",
  number: null,
};

/** A number input that keeps what the person types ("1.") and only commits valid values. */
function NumberField({
  kind,
  value,
  label,
  onCommit,
}: {
  kind: "bps" | "paise" | "number";
  value: number;
  label: string;
  onCommit: (n: number) => void;
}) {
  const t = useTranslations("admin.pricing.editor");
  const [text, setText] = useState(TO_TEXT[kind](value));
  // Take outside changes (a reload, a reset) but never overwrite what is being typed.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (FROM_TEXT[kind](text) !== value) setText(TO_TEXT[kind](value));
  }
  const invalid = FROM_TEXT[kind](text) === null;
  const unit = UNIT[kind];
  return (
    <Field
      label={unit ? `${label} (${unit})` : label}
      error={
        invalid ? t(kind === "number" ? "invalidWhole" : "invalidNumber") : undefined
      }
    >
      {(p) => (
        <Input
          {...p}
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const n = FROM_TEXT[kind](e.target.value);
            if (n !== null) onCommit(n);
          }}
        />
      )}
    </Field>
  );
}

function Leaf({ ctx, path, kind }: { ctx: Ctx; path: ConfigPath; kind: ConfigKind }) {
  const key = String(path[path.length - 1]);
  const value = getAt(ctx.root, path);
  const set = (v: unknown) => ctx.onChange(setAt(ctx.root, path, v));
  const label =
    typeof path[path.length - 1] === "number"
      ? `#${Number(path[path.length - 1]) + 1}`
      : ctx.label(key);
  if (kind === "boolean") {
    return (
      <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
        <input
          type="checkbox"
          checked={value === true}
          onChange={(e) => set(e.target.checked)}
          className="size-5 accent-gold"
        />
        {label}
      </label>
    );
  }
  if (kind === "string") {
    return (
      <Field label={label}>
        {(p) => (
          <Input
            {...p}
            value={String(value)}
            readOnly={isLockedField(path)}
            onChange={(e) => set(e.target.value)}
          />
        )}
      </Field>
    );
  }
  return <NumberField kind={kind} value={value as number} label={label} onCommit={set} />;
}

function Node({ ctx, path, depth }: { ctx: Ctx; path: ConfigPath; depth: number }) {
  const t = useTranslations("admin.pricing.editor");
  const value = getAt(ctx.root, path);
  const key = path[path.length - 1];
  const kind = path.length > 0 ? kindOf(key!, value) : null;
  if (kind) return <Leaf ctx={ctx} path={path} kind={kind} />;

  if (Array.isArray(value)) {
    const title = ctx.label(String(key));
    const fixed = isFixedList(key);
    return (
      <fieldset className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4">
        <legend className="px-2 type-label text-ctx-heading">{title}</legend>
        {value.map((_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-md bg-ink/[0.03] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="type-label text-ctx-muted">#{i + 1}</span>
              {fixed ? null : (
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => ctx.onChange(removeAt(ctx.root, path, i))}
                >
                  <Trash2Icon aria-hidden="true" className="size-5" />
                  <span className="sr-only">{t("removeRow", { title, n: i + 1 })}</span>
                </Button>
              )}
            </div>
            <Node ctx={ctx} path={[...path, i]} depth={depth + 1} />
          </div>
        ))}
        {fixed ? null : (
          <Button
            size="sm"
            variant="secondary-light"
            className="self-start"
            disabled={blankRow(key, value) === undefined}
            onClick={() => ctx.onChange(appendRow(ctx.root, path))}
          >
            <PlusIcon aria-hidden="true" className="size-5" />
            {t("addRow", { title })}
          </Button>
        )}
      </fieldset>
    );
  }

  if (value && typeof value === "object") {
    const entries = Object.keys(value);
    const body = (
      <div className="grid gap-4 sm:grid-cols-2">
        {entries.map((k) => (
          <div key={k} className={isContainer((value as Root)[k]) ? "sm:col-span-2" : ""}>
            <Node ctx={ctx} path={[...path, k]} depth={depth + 1} />
          </div>
        ))}
      </div>
    );
    if (path.length === 0) return body;
    return (
      <fieldset className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4">
        <legend className="px-2 type-label text-ctx-heading">
          {ctx.label(String(key))}
        </legend>
        {body}
      </fieldset>
    );
  }
  return null;
}

const isContainer = (v: unknown) => typeof v === "object" && v !== null;

/**
 * Generic editor for a config document: sections for objects, rows for arrays, typed inputs for
 * leaves (`*Bps` as percent, `*Paise` as rupees). It edits a copy; the parent decides when to save.
 */
export function ConfigEditor({
  value,
  onChange,
}: {
  value: Root;
  onChange: (next: Root) => void;
}) {
  const t = useTranslations("admin.pricing");
  const label = (key: string) => {
    // Keys come from the backend's JSON, so they are not in the typed catalogue: cast for the lookup.
    const name = `fields.${key}` as "fields.gstBps";
    return t.has(name) ? t(name) : humanize(key);
  };
  return <Node ctx={{ root: value, onChange, label }} path={[]} depth={0} />;
}
