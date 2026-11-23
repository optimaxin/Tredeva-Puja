"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ErrorNotice } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import type { HiringAction, HiringTransitionInput } from "@/lib/api/admin-hiring";
import type { HiringStatus } from "@/lib/api/hiring";
import {
  buildHiringTransition,
  DESTRUCTIVE,
  hiringActionsFor,
  NOTE_MAX,
  NOTE_REQUIRED,
  validateHiringTransition,
  type HiringTransitionErrors,
} from "@/lib/hiring/transitions";

export interface HiringTransitionPanelProps {
  status: HiringStatus;
  /** Performs the transition; resolve true on success. */
  onSubmit: (input: HiringTransitionInput) => Promise<boolean>;
  busy?: boolean;
  /** Server error from the last attempt (already translated). */
  error?: string | null;
  /** False when the person lacks `hiring.review`: actions are hidden. */
  allowed?: boolean;
  defaultMeetUrl?: string;
  now?: () => Date;
}

/** One button per legal action; the form asks for what it needs (note, interview slot). */
export function HiringTransitionPanel({
  status,
  onSubmit,
  busy = false,
  error = null,
  allowed = true,
  defaultMeetUrl = "",
  now = () => new Date(),
}: HiringTransitionPanelProps) {
  const t = useTranslations("admin.hiringActions");
  const possible = hiringActionsFor(status);
  const actions = allowed ? possible : [];
  const [selected, setSelected] = useState<HiringAction | null>(null);
  const [note, setNote] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [meetUrl, setMeetUrl] = useState(defaultMeetUrl);
  const [errors, setErrors] = useState<HiringTransitionErrors>({});

  if (actions.length === 0) {
    return (
      <p className="type-body-sm text-ctx-muted">
        {possible.length > 0 ? t("noPermission") : t("none")}
      </p>
    );
  }

  const reset = () => {
    setSelected(null);
    setNote("");
    setScheduledAt("");
    setErrors({});
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const values = { note, scheduledAt, meetUrl };
    const found = validateHiringTransition(selected, values, now());
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const ok = await onSubmit(buildHiringTransition(selected, values));
    if (ok) reset();
  }

  const lookup = t as unknown as (key: string) => string;
  const errorText = (key: keyof HiringTransitionErrors) =>
    errors[key] ? lookup(`errors.${key}.${errors[key]}`) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-wrap gap-3" aria-label={t("label")}>
        {actions.map((action) => (
          <li key={action}>
            <Button
              type="button"
              variant={DESTRUCTIVE.has(action) ? "secondary-light" : "primary-light"}
              size="sm"
              aria-pressed={selected === action}
              disabled={busy}
              onClick={() => {
                setErrors({});
                setSelected(action);
              }}
            >
              {t(`names.${action}`)}
            </Button>
          </li>
        ))}
      </ul>

      {selected ? (
        <form
          noValidate
          onSubmit={submit}
          className="flex flex-col gap-4 rounded-lg border border-ctx-line p-4"
        >
          <h3 className="type-h4 text-ctx-heading">{t(`names.${selected}`)}</h3>
          <p className="type-body-sm text-ctx-body">{t(`help.${selected}`)}</p>
          {selected === "schedule_interview" ? (
            <>
              <Field label={t("scheduledAt")} required error={errorText("scheduledAt")}>
                {(p) => (
                  <Input
                    {...p}
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                  />
                )}
              </Field>
              <Field
                label={t("meetUrl")}
                required
                error={errorText("meetUrl")}
                hint={t("meetUrlHint")}
              >
                {(p) => (
                  <Input
                    {...p}
                    type="url"
                    inputMode="url"
                    placeholder="https://meet.google.com/…"
                    value={meetUrl}
                    onChange={(e) => setMeetUrl(e.target.value)}
                  />
                )}
              </Field>
            </>
          ) : null}
          <Field
            label={NOTE_REQUIRED.has(selected) ? t("note") : t("noteOptional")}
            required={NOTE_REQUIRED.has(selected)}
            error={errorText("note")}
            hint={t(`noteHint.${NOTE_REQUIRED.has(selected) ? "required" : "optional"}`)}
          >
            {(p) => (
              <Textarea
                {...p}
                maxLength={NOTE_MAX + 100}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {error ? <ErrorNotice>{error}</ErrorNotice> : null}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? t("working") : t("confirm")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={reset}
              disabled={busy}
            >
              {t("cancel")}
            </Button>
          </div>
        </form>
      ) : error ? (
        <ErrorNotice>{error}</ErrorNotice>
      ) : null}
    </div>
  );
}
