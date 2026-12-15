"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";

/**
 * A button that opens a small inline form asking for a reason (or just a confirmation when
 * `reason="none"`) before it runs `onSubmit`. Used for every irreversible or audited admin action.
 */
export function ReasonAction({
  label,
  reasonLabel,
  confirmText,
  submitLabel,
  minLength = 3,
  maxLength = 500,
  reason = "required",
  variant = "secondary-light",
  onSubmit,
}: {
  label: string;
  reasonLabel?: string;
  /** Shown above the buttons, e.g. "This sends money." */
  confirmText?: string;
  submitLabel?: string;
  minLength?: number;
  maxLength?: number;
  reason?: "required" | "optional" | "none";
  variant?: "primary-light" | "secondary-light" | "ghost";
  onSubmit: (reason: string) => Promise<unknown>;
}) {
  const t = useTranslations("phase9");
  const describe = useIdentityErrorMessage();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const trimmed = text.trim();
  const needsText = reason === "required";
  const bad = needsText && trimmed.length < minLength;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (bad) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      setOpen(false);
      setText("");
      setShown(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <Button variant={variant} size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex w-full flex-col gap-3 rounded-lg border border-ctx-line p-4"
      aria-label={label}
    >
      {confirmText ? <p className="type-body-sm text-ctx-body">{confirmText}</p> : null}
      {reason !== "none" ? (
        <Field
          label={reasonLabel ?? t("reason")}
          error={shown && bad ? t("reasonProblem", { min: minLength }) : undefined}
          required={needsText}
        >
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              maxLength={maxLength}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary-light"
          size="sm"
          loading={busy}
          loadingLabel={t("saving")}
        >
          {submitLabel ?? label}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
