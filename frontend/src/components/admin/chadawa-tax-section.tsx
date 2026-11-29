"use client";

import { ReceiptTextIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/field";
import {
  gstBpsToPercent,
  gstPercentToBps,
  readTaxFields,
  RECEIPT_TAX_NOTE_MAX,
  TAX_NOTES_MAX,
  withOptionalText,
} from "@/lib/temples/tax";

/**
 * "GST & tax": its own card, apart from the fee numbers. The GST percentage on the fee, the wording printed on
 * every receipt (with the default as the hint and a preview of how it prints), and an INTERNAL record of the
 * decision. It edits the same `data` document as the fee editor; the panel's one Save creates one new version.
 * Blank text is left out of `data`, never sent as an empty string.
 */
export function ChadawaTaxSection({
  data,
  onChange,
  isPlaceholder,
  onValidChange,
}: {
  data: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  /** The active version is still a placeholder: the tax treatment has not been confirmed. */
  isPlaceholder: boolean;
  /** Told whether the GST entry is valid, so the panel can keep Save off while it is not. */
  onValidChange?: (valid: boolean) => void;
}) {
  const t = useTranslations("adminTemples.config.tax");
  const fields = readTaxFields(data);
  // What is typed stays as typed (spaces included); `data` gets the trimmed text, or no key when it is blank.
  const [gstText, setGstText] = useState(fields.gstPercent);
  const [note, setNote] = useState(fields.receiptTaxNote);
  const [internal, setInternal] = useState(fields.taxNotes);
  const gstBps = gstPercentToBps(gstText);
  const defaultNote = t("defaultNote");
  const noteTrimmed = note.trim();

  return (
    <Card variant="cream" className="flex flex-col gap-5" data-testid="tax-section">
      <section aria-labelledby="tax-heading" className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <h2
            id="tax-heading"
            className="flex items-center gap-2 type-h2 text-ctx-heading"
          >
            <ReceiptTextIcon aria-hidden="true" className="size-6 text-gold-ink" />
            {t("title")}
          </h2>
          <p className="type-body text-ctx-body">{t("lead")}</p>
          <p className="type-body-sm text-ctx-muted">{t("versioning")}</p>
        </div>

        {isPlaceholder ? (
          <div
            role="status"
            data-testid="tax-placeholder"
            className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink"
          >
            <p>{t("placeholder")}</p>
            <p className="mt-1">{t("confirmHint")}</p>
          </div>
        ) : null}

        <Field
          label={t("gstLabel")}
          hint={t("gstHint")}
          error={gstBps === null ? t("gstInvalid") : undefined}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              className="max-w-40"
              value={gstText}
              onChange={(e) => {
                setGstText(e.target.value);
                const bps = gstPercentToBps(e.target.value);
                onValidChange?.(bps !== null);
                // Only a valid value is committed; what is typed stays visible with its error.
                if (bps !== null) onChange({ ...data, gstOnFeeBps: bps });
              }}
              onBlur={() => {
                if (gstBps !== null) setGstText(gstBpsToPercent(gstBps));
              }}
            />
          )}
        </Field>

        <Field label={t("noteLabel")} hint={t("noteHint", { default: defaultNote })}>
          {(p) => (
            <>
              <Textarea
                {...p}
                value={note}
                maxLength={RECEIPT_TAX_NOTE_MAX}
                placeholder={defaultNote}
                onChange={(e) => {
                  setNote(e.target.value);
                  onChange(withOptionalText(data, "receiptTaxNote", e.target.value));
                }}
              />
              <p
                aria-live="polite"
                className="mt-2 type-body-sm text-ctx-muted"
                data-testid="note-counter"
              >
                {t("counter", { count: note.length, max: RECEIPT_TAX_NOTE_MAX })}
              </p>
            </>
          )}
        </Field>

        <figure
          className="m-0 rounded-md border border-dashed border-ctx-line bg-warm-white p-4"
          data-testid="note-preview"
        >
          <figcaption className="type-label text-ctx-heading">
            {t("previewTitle")} · {noteTrimmed ? t("previewCustom") : t("previewDefault")}
          </figcaption>
          <p className="mt-2 type-body-sm [overflow-wrap:anywhere] whitespace-pre-line text-ctx-body">
            {noteTrimmed || defaultNote}
          </p>
        </figure>

        <Field label={t("internalLabel")} hint={t("internalHint")}>
          {(p) => (
            <>
              <Textarea
                {...p}
                value={internal}
                maxLength={TAX_NOTES_MAX}
                onChange={(e) => {
                  setInternal(e.target.value);
                  onChange(withOptionalText(data, "taxNotes", e.target.value));
                }}
              />
              <p
                aria-live="polite"
                className="mt-2 type-body-sm text-ctx-muted"
                data-testid="internal-counter"
              >
                {t("counter", { count: internal.length, max: TAX_NOTES_MAX })}
              </p>
            </>
          )}
        </Field>
      </section>
    </Card>
  );
}
