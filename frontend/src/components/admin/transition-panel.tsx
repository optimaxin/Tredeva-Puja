"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ErrorNotice } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import type { TransitionInput } from "@/lib/api/admin-pandits";
import type { PanditStatus } from "@/lib/pandit-constants";
import {
  adminActionsFor,
  buildTransitionInput,
  DESTRUCTIVE,
  NOTE_MAX,
  NOTE_REQUIRED,
  validateTransition,
  type PanditAction,
  type TransitionErrors,
} from "@/lib/pandit/transitions";

export interface TransitionPanelProps {
  status: PanditStatus;
  /** Performs the transition. Reject (throw) or resolve; errors are shown via `error`. */
  onSubmit: (input: TransitionInput) => Promise<boolean>;
  busy?: boolean;
  /** Server error from the last attempt (already translated). */
  error?: string | null;
  /**
   * Which actions the signed-in person may use (feature permissions). Actions they may not use
   * are hidden. Defaults to everything; the API enforces the real permission.
   */
  canPerform?: (action: PanditAction) => boolean;
  /** Prefill for rescheduling. */
  defaultMeetUrl?: string;
  /** Injectable clock for tests. */
  now?: () => Date;
}

/** The admin's action panel: one button per legal action; the form asks for what it needs. */
export function TransitionPanel({
  status,
  onSubmit,
  busy = false,
  error = null,
  canPerform = () => true,
  defaultMeetUrl = "",
  now = () => new Date(),
}: TransitionPanelProps) {
  const t = useTranslations("admin.actions");
  const possible = adminActionsFor(status);
  const actions = possible.filter(canPerform);
  const [selected, setSelected] = useState<PanditAction | null>(null);
  const [note, setNote] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [meetUrl, setMeetUrl] = useState(defaultMeetUrl);
  const [errors, setErrors] = useState<TransitionErrors>({});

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
    const found = validateTransition(selected, values, now());
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const ok = await onSubmit(buildTransitionInput(selected, values));
    if (ok) reset();
  }

  // The message tree is errors.<field>.<problem>; not every field has every problem.
  const lookup = t as unknown as (key: string) => string;
  const errorText = (key: keyof TransitionErrors) =>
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
