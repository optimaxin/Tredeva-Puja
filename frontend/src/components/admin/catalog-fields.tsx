"use client";

import { PlusIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import type { Faq, ImageResult, PujaMode } from "@/lib/api/admin-catalog";
import { isIdentityApiError } from "@/lib/api/identity";
import { Pill } from "@/components/ui/badge";
import {
  checkImage,
  DURATION_PRESETS,
  IMAGE_TYPES,
  MAX_ALIAS_LENGTH,
  MAX_ALIASES,
  PUJA_MODES,
  type ModeError,
  type ModeForm,
} from "@/lib/admin/catalog-form";

/** A list of single-line texts (benefits): one Input per row, add and remove. */
export function StringListEditor({
  legend,
  lang,
  values,
  onChange,
}: {
  legend: string;
  lang?: "hi";
  values: string[];
  onChange: (next: string[]) => void;
}) {
  const t = useTranslations("admin.catalog.list");
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 type-label text-ctx-heading">{legend}</legend>
      {values.map((value, i) => (
        <div key={i} className="flex items-start gap-2">
          <Input
            lang={lang}
            aria-label={t("item", { legend, n: i + 1 })}
            value={value}
            onChange={(e) =>
              onChange(values.map((v, j) => (j === i ? e.target.value : v)))
            }
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-2"
            onClick={() => onChange(values.filter((_, j) => j !== i))}
          >
            <XIcon aria-hidden="true" className="size-4" />
            <span className="sr-only">{t("remove", { legend, n: i + 1 })}</span>
          </Button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="secondary-light"
          size="sm"
          onClick={() => onChange([...values, ""])}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("add")}
          <span className="sr-only"> {legend}</span>
        </Button>
      </div>
    </fieldset>
  );
}

/** Search spellings: Devanagari and transliterations, shown as removable chips. */
export function AliasEditor({
  aliases,
  onChange,
}: {
  aliases: string[];
  onChange: (next: string[]) => void;
}) {
  const t = useTranslations("admin.catalog.aliases");
  const [draft, setDraft] = useState("");
  const full = aliases.length >= MAX_ALIASES;

  function add() {
    const value = draft.trim().replace(/\s+/g, " ");
    if (!value || full) return;
    if (!aliases.some((a) => a.toLowerCase() === value.toLowerCase())) {
      onChange([...aliases, value]);
    }
    setDraft("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      // Enter adds the alias; it must not submit the surrounding puja form.
      e.preventDefault();
      add();
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Field label={t("label")} hint={t("hint", { max: MAX_ALIASES })}>
        {(p) => (
          <div className="flex items-start gap-2">
            <Input
              {...p}
              value={draft}
              maxLength={MAX_ALIAS_LENGTH}
              disabled={full}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <Button
              type="button"
              variant="secondary-light"
              className="min-h-14"
              disabled={full || !draft.trim()}
              onClick={add}
            >
              {t("add")}
            </Button>
          </div>
        )}
      </Field>
      {aliases.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={t("listLabel")}>
          {aliases.map((alias) => (
            <li
              key={alias}
              className="inline-flex min-h-9 items-center gap-1 rounded-pill border border-ctx-line pr-1 pl-4 type-label text-ctx-heading"
            >
              <span lang={/[ऀ-ॿ]/.test(alias) ? "hi" : undefined}>{alias}</span>
              <button
                type="button"
                className="inline-flex size-8 items-center justify-center rounded-pill hover:bg-ctx-line"
                onClick={() => onChange(aliases.filter((a) => a !== alias))}
              >
                <XIcon aria-hidden="true" className="size-4" />
                <span className="sr-only">{t("remove", { alias })}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-body-sm text-ctx-muted">{t("none")}</p>
      )}
    </div>
  );
}

/** Question and answer in both languages; a row is all four texts or nothing. */
export function FaqEditor({
  faqs,
  badRows,
  onChange,
}: {
  faqs: Faq[];
  badRows: number[];
  onChange: (next: Faq[]) => void;
}) {
  const t = useTranslations("admin.catalog.faqs");
  const set = (i: number, key: keyof Faq, value: string) =>
    onChange(faqs.map((f, j) => (j === i ? { ...f, [key]: value } : f)));
  return (
    <div className="flex flex-col gap-4">
      {faqs.length === 0 ? (
        <p className="type-body-sm text-ctx-muted">{t("none")}</p>
      ) : null}
      {faqs.map((faq, i) => {
        const bad = badRows.includes(i);
        return (
          <fieldset
            key={i}
            className="flex flex-col gap-4 rounded-lg border border-ctx-line p-4"
          >
            <legend className="px-2 type-label text-ctx-heading">
              {t("row", { n: i + 1 })}
            </legend>
            {bad ? (
              <p role="alert" className="type-body-sm text-error-ink">
                {t("incomplete")}
              </p>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("qEn")}>
                {(p) => (
                  <Input
                    {...p}
                    value={faq.qEn}
                    onChange={(e) => set(i, "qEn", e.target.value)}
                  />
                )}
              </Field>
              <Field label={t("qHi")}>
                {(p) => (
                  <Input
                    {...p}
                    lang="hi"
                    value={faq.qHi}
                    onChange={(e) => set(i, "qHi", e.target.value)}
                  />
                )}
              </Field>
              <Field label={t("aEn")}>
                {(p) => (
                  <Textarea
                    {...p}
                    className="min-h-24"
                    value={faq.aEn}
                    onChange={(e) => set(i, "aEn", e.target.value)}
                  />
                )}
              </Field>
              <Field label={t("aHi")}>
                {(p) => (
                  <Textarea
                    {...p}
                    lang="hi"
                    className="min-h-24"
                    value={faq.aHi}
                    onChange={(e) => set(i, "aHi", e.target.value)}
                  />
                )}
              </Field>
            </div>
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onChange(faqs.filter((_, j) => j !== i))}
              >
                {t("remove", { n: i + 1 })}
              </Button>
            </div>
          </fieldset>
        );
      })}
      <div>
        <Button
          type="button"
          variant="secondary-light"
          size="sm"
          onClick={() => onChange([...faqs, { qEn: "", qHi: "", aEn: "", aHi: "" }])}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("add")}
        </Button>
      </div>
    </div>
  );
}

/** One row per mode: offered?, duration (minutes), base price (rupees, empty = not priced). */
export function ModesEditor({
  modes,
  errors,
  onChange,
}: {
  modes: Record<PujaMode, ModeForm>;
  errors: Partial<Record<PujaMode, ModeError>>;
  onChange: (mode: PujaMode, next: ModeForm) => void;
}) {
  const t = useTranslations("admin.catalog.modes");
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {PUJA_MODES.map((mode) => {
        const m = modes[mode];
        const error = errors[mode];
        return (
          <fieldset
            key={mode}
            className="flex flex-col gap-4 rounded-lg border border-ctx-line p-4"
          >
            <legend className="px-2 type-label text-ctx-heading">
              {t(`mode.${mode}`)}
            </legend>
            <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
              <input
                type="checkbox"
                className="size-5 accent-[var(--color-gold)]"
                checked={m.enabled}
                onChange={(e) => onChange(mode, { ...m, enabled: e.target.checked })}
              />
              {t("offered", { mode: t(`mode.${mode}`) })}
            </label>
            <Field
              label={t("duration")}
              hint={t("durationHint")}
              error={error === "duration" ? t("errors.duration") : undefined}
              required={m.enabled}
            >
              {(p) => (
                <Input
                  {...p}
                  inputMode="numeric"
                  disabled={!m.enabled}
                  value={m.duration}
                  onChange={(e) => onChange(mode, { ...m, duration: e.target.value })}
                />
              )}
            </Field>
            <div
              role="group"
              aria-label={t("durationPresets")}
              className="-mt-2 flex flex-wrap gap-2"
            >
              {DURATION_PRESETS.map((minutes) => (
                <Pill
                  key={minutes}
                  disabled={!m.enabled}
                  selected={m.duration.trim() === String(minutes)}
                  onClick={() => onChange(mode, { ...m, duration: String(minutes) })}
                  className="min-h-9 px-3"
                >
                  {t("preset", { hours: minutes / 60 })}
                </Pill>
              ))}
            </div>
            <Field
              label={t("price")}
              hint={t("priceHint")}
              error={error === "price" ? t("errors.price") : undefined}
            >
              {(p) => (
                <Input
                  {...p}
                  inputMode="decimal"
                  disabled={!m.enabled}
                  value={m.price}
                  onChange={(e) => onChange(mode, { ...m, price: e.target.value })}
                />
              )}
            </Field>
          </fieldset>
        );
      })}
    </div>
  );
}

/**
 * Image picker with preview. The file is checked here (type, 2 MB) before it is sent; the API
 * checks again (magic bytes). Upload happens straight away, so the record must already exist.
 */
export function ImageField({
  imageUrl,
  canUpload,
  upload,
  onUploaded,
}: {
  imageUrl: string | null;
  /** false until the record is saved (nothing to attach the image to yet). */
  canUpload: boolean;
  upload: (file: File) => Promise<ImageResult>;
  onUploaded: (result: ImageResult) => void;
}) {
  const t = useTranslations("admin.catalog.image");
  const describe = useIdentityErrorMessage();
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    const problem = checkImage(file);
    if (problem) {
      setError(t(problem === "type" ? "errors.type" : "errors.size"));
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setBusy(true);
    try {
      onUploaded(await upload(file));
    } catch (e) {
      const code = isIdentityApiError(e) ? e.code : null;
      setError(
        code === "STORAGE_NOT_CONFIGURED"
          ? t("errors.notConfigured")
          : code === "FILE_TOO_LARGE"
            ? t("errors.size")
            : code === "UNSUPPORTED_FILE_TYPE"
              ? t("errors.type")
              : describe(e),
      );
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={canUpload ? id : undefined} className="type-label text-ctx-heading">
        {t("label")}
      </label>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- admin preview of a remote R2 URL
        <img
          src={imageUrl}
          alt={t("previewAlt")}
          className="max-h-48 w-auto max-w-full rounded-lg border border-ctx-line object-cover"
        />
      ) : (
        <p className="type-body-sm text-ctx-muted">{t("none")}</p>
      )}
      {canUpload ? (
        <>
          <input
            ref={inputRef}
            id={id}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            disabled={busy}
            aria-describedby={`${id}-hint`}
            className="block w-full type-body-sm text-ctx-body file:mr-4 file:min-h-11 file:rounded-md file:border file:border-ctx-line file:bg-transparent file:px-4"
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <p id={`${id}-hint`} className="type-body-sm text-ctx-muted">
            {busy ? t("uploading") : t("hint")}
          </p>
        </>
      ) : (
        <p className="type-body-sm text-ctx-muted">{t("saveFirst")}</p>
      )}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
    </div>
  );
}
