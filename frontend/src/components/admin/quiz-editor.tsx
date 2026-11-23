"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import {
  addOption,
  emptyQuestion,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  MIN_OPTIONS,
  removeOption,
  type QuestionErrors,
  type QuestionForm,
} from "@/lib/admin/training-form";

/**
 * Quiz questions for one training module. Each question has an English and optional Hindi text,
 * 2 to 6 options, and exactly one correct answer (a radio). Correct answers are only ever
 * shown here: pandits never receive them.
 */
export function QuizEditor({
  questions,
  onChange,
  errors,
  disabled = false,
}: {
  questions: QuestionForm[];
  onChange: (next: QuestionForm[]) => void;
  errors: (QuestionErrors | undefined)[];
  disabled?: boolean;
}) {
  const t = useTranslations("admin.training.quiz");
  const patch = (index: number, next: QuestionForm) =>
    onChange(questions.map((q, i) => (i === index ? next : q)));

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-4">
        {questions.map((q, qi) => {
          const e = errors[qi];
          return (
            <li
              key={qi}
              className="flex flex-col gap-4 rounded-lg border border-ctx-line p-4"
              data-testid={`question-${qi}`}
            >
              <div className="flex items-center justify-between gap-3">
                <h4 className="type-h4 text-ctx-heading">
                  {t("question", { n: qi + 1 })}
                </h4>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => onChange(questions.filter((_, i) => i !== qi))}
                >
                  <Trash2Icon aria-hidden="true" className="size-4" />
                  {t("removeQuestion")}
                  <span className="sr-only"> {qi + 1}</span>
                </Button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label={t("textEn", { n: qi + 1 })}
                  required
                  error={e?.text ? t("errors.textRequired") : undefined}
                >
                  {(p) => (
                    <Input
                      {...p}
                      value={q.textEn}
                      disabled={disabled}
                      onChange={(ev) => patch(qi, { ...q, textEn: ev.target.value })}
                    />
                  )}
                </Field>
                <Field label={t("textHi", { n: qi + 1 })}>
                  {(p) => (
                    <Input
                      {...p}
                      lang="hi"
                      value={q.textHi}
                      disabled={disabled}
                      onChange={(ev) => patch(qi, { ...q, textHi: ev.target.value })}
                    />
                  )}
                </Field>
              </div>
              {e?.id ? (
                <p role="alert" className="type-body-sm text-ctx-error">
                  {t(`errors.id.${e.id}`)}
                </p>
              ) : null}

              <fieldset className="flex flex-col gap-3" disabled={disabled}>
                <legend className="mb-1 type-label text-ctx-heading">
                  {t("options", { n: qi + 1 })}
                </legend>
                {q.options.map((o, oi) => (
                  <div
                    key={oi}
                    className="grid items-start gap-3 sm:grid-cols-[auto_1fr_1fr_auto]"
                  >
                    <label className="flex min-h-11 items-center gap-2 type-body-sm text-ctx-body">
                      <input
                        type="radio"
                        name={`correct-${qi}`}
                        className="size-5 accent-[var(--color-gold)]"
                        checked={q.correctIndex === oi}
                        onChange={() => patch(qi, { ...q, correctIndex: oi })}
                        aria-label={t("markCorrect", { n: oi + 1, q: qi + 1 })}
                      />
                      <span aria-hidden="true">{t("correct")}</span>
                    </label>
                    <Field
                      label={t("optionEn", { n: oi + 1 })}
                      error={
                        e?.emptyOptions?.includes(oi)
                          ? t("errors.optionRequired")
                          : undefined
                      }
                    >
                      {(p) => (
                        <Input
                          {...p}
                          value={o.en}
                          onChange={(ev) =>
                            patch(qi, {
                              ...q,
                              options: q.options.map((x, i) =>
                                i === oi ? { ...x, en: ev.target.value } : x,
                              ),
                            })
                          }
                        />
                      )}
                    </Field>
                    <Field label={t("optionHi", { n: oi + 1 })}>
                      {(p) => (
                        <Input
                          {...p}
                          lang="hi"
                          value={o.hi}
                          onChange={(ev) =>
                            patch(qi, {
                              ...q,
                              options: q.options.map((x, i) =>
                                i === oi ? { ...x, hi: ev.target.value } : x,
                              ),
                            })
                          }
                        />
                      )}
                    </Field>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="mt-7"
                      disabled={q.options.length <= MIN_OPTIONS}
                      onClick={() => patch(qi, removeOption(q, oi))}
                    >
                      <Trash2Icon aria-hidden="true" />
                      <span className="sr-only">
                        {t("removeOption", { n: oi + 1, q: qi + 1 })}
                      </span>
                    </Button>
                  </div>
                ))}
                {e?.optionCount ? (
                  <p role="alert" className="type-body-sm text-ctx-error">
                    {t("errors.optionCount", { min: MIN_OPTIONS, max: MAX_OPTIONS })}
                  </p>
                ) : null}
                {e?.correct ? (
                  <p role="alert" className="type-body-sm text-ctx-error">
                    {t("errors.correctRequired")}
                  </p>
                ) : null}
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary-light"
                    disabled={q.options.length >= MAX_OPTIONS}
                    onClick={() => patch(qi, addOption(q))}
                  >
                    <PlusIcon aria-hidden="true" className="size-4" />
                    {t("addOption")}
                    <span className="sr-only"> {qi + 1}</span>
                  </Button>
                </div>
              </fieldset>
            </li>
          );
        })}
      </ol>
      <div>
        <Button
          type="button"
          variant="secondary-light"
          disabled={disabled || questions.length >= MAX_QUESTIONS}
          onClick={() => onChange([...questions, emptyQuestion(questions)])}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("addQuestion")}
        </Button>
      </div>
    </div>
  );
}
