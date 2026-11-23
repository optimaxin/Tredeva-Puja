"use client";

import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/field";
import { adminTrainingApi, type AdminTrainingModule } from "@/lib/api/admin-training";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  emptyModuleForm,
  emptyQuestion,
  formToInput,
  hasModuleErrors,
  moduleToForm,
  validateModuleForm,
  MAX_QUESTIONS,
  type ModuleForm,
  type ModuleFormErrors,
} from "@/lib/admin/training-form";
import { QuizEditor } from "./quiz-editor";

type Mode = { kind: "list" } | { kind: "form"; module: AdminTrainingModule | null };

/** /admin/training: the videos and quizzes pandits complete before approval. */
export function TrainingAdmin() {
  const t = useTranslations("admin.training");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => adminTrainingApi.list(), []);
  const { state, reload, refresh } = useResource<AdminTrainingModule[]>(load);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const del = useApiAction();

  const nextPosition =
    state.status === "ready"
      ? state.data.reduce((max, m) => Math.max(max, m.position), 0) + 1
      : 1;

  async function doDelete(m: AdminTrainingModule) {
    const r = await del.run(() => adminTrainingApi.remove(m.id));
    if (r.ok) {
      setConfirmDelete(null);
      setNotice(t("deleted", { title: m.titleEn }));
      try {
        await refresh();
      } catch {
        reload();
      }
    }
  }

  if (mode.kind === "form") {
    return (
      <ModuleEditor
        key={mode.module?.id ?? "new"}
        module={mode.module}
        defaultPosition={nextPosition}
        onCancel={() => setMode({ kind: "list" })}
        onSaved={async (saved, created) => {
          setNotice(t(created ? "created" : "saved", { title: saved.titleEn }));
          setMode({ kind: "list" });
          try {
            await refresh();
          } catch {
            reload();
          }
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
          <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
        </div>
        <Button
          onClick={() => {
            setNotice(null);
            setMode({ kind: "form", module: null });
          }}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("newModule")}
        </Button>
      </header>
      <SuccessNotice message={notice} />

      {state.status === "loading" ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : state.data.length === 0 ? (
        <Card>
          <p className="type-body text-ctx-body">{t("empty")}</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-4" aria-label={t("listLabel")}>
          {[...state.data]
            .sort((a, b) => a.position - b.position)
            .map((m) => (
              <li key={m.id}>
                <Card className="flex flex-col gap-3" data-testid={`module-${m.slug}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="type-h4 text-ctx-heading">{m.titleEn}</p>
                      {m.titleHi ? (
                        <p lang="hi" className="type-body-sm text-ctx-muted">
                          {m.titleHi}
                        </p>
                      ) : null}
                      <p className="type-body-sm text-ctx-muted">
                        {m.slug} · {t("positionLabel", { n: m.position })}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary-light"
                        onClick={() => {
                          setNotice(null);
                          setMode({ kind: "form", module: m });
                        }}
                      >
                        <PencilIcon aria-hidden="true" className="size-4" />
                        {t("edit")}
                        <span className="sr-only"> {m.titleEn}</span>
                      </Button>
                      {m.active !== false ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            del.setError(null);
                            setConfirmDelete(m.id);
                          }}
                        >
                          <Trash2Icon aria-hidden="true" className="size-4" />
                          {t("delete")}
                          <span className="sr-only"> {m.titleEn}</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant={m.required ? "gold" : "neutral"}>
                      {m.required ? t("required") : t("optional")}
                    </Badge>
                    <Badge variant="neutral">
                      {m.quiz && m.quiz.length > 0
                        ? t("questions", { count: m.quiz.length })
                        : t("noQuiz")}
                    </Badge>
                    {m.quiz && m.quiz.length > 0 ? (
                      <Badge variant="neutral">
                        {t("passAt", { percent: m.passPercent })}
                      </Badge>
                    ) : null}
                    {m.active === false ? (
                      <Badge variant="warning">{t("inactive")}</Badge>
                    ) : null}
                  </div>
                  {confirmDelete === m.id ? (
                    <div
                      role="alertdialog"
                      aria-label={t("deleteTitle", { title: m.titleEn })}
                      className="flex flex-col gap-3 rounded-lg border border-error/30 bg-error/10 p-4"
                    >
                      <p className="type-label text-ctx-heading">
                        {t("deleteTitle", { title: m.titleEn })}
                      </p>
                      <p className="type-body-sm text-ctx-body">{t("deleteBody")}</p>
                      {del.error ? <ErrorNotice>{del.error}</ErrorNotice> : null}
                      <div className="flex flex-wrap gap-3">
                        <Button
                          size="sm"
                          disabled={del.busy}
                          onClick={() => void doDelete(m)}
                        >
                          {del.busy ? t("deleting") : t("confirmDelete")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={del.busy}
                          onClick={() => setConfirmDelete(null)}
                        >
                          {t("cancel")}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </Card>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

function ModuleEditor({
  module,
  defaultPosition,
  onCancel,
  onSaved,
}: {
  module: AdminTrainingModule | null;
  defaultPosition: number;
  onCancel: () => void;
  onSaved: (saved: AdminTrainingModule, created: boolean) => void | Promise<void>;
}) {
  const t = useTranslations("admin.training");
  const action = useApiAction();
  const [form, setForm] = useState<ModuleForm>(() =>
    module ? moduleToForm(module) : emptyModuleForm(defaultPosition),
  );
  const [errors, setErrors] = useState<ModuleFormErrors | null>(null);
  const [slugTaken, setSlugTaken] = useState(false);
  const set = <K extends keyof ModuleForm>(key: K, value: ModuleForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validateModuleForm(form);
    setErrors(found);
    setSlugTaken(false);
    if (hasModuleErrors(found)) return;
    const input = formToInput(form);
    const r = await action.run(() => {
      if (!module) return adminTrainingApi.create(input);
      // The slug is the module's identity in links and progress: it is not edited here.
      const { slug: _slug, ...rest } = input;
      void _slug;
      return adminTrainingApi.update(module.id, rest);
    });
    if (r.ok) await onSaved(r.value, !module);
    else if (isIdentityApiError(r.error) && r.error.code === "SLUG_TAKEN")
      setSlugTaken(true);
  }

  const fieldError = (
    key: "slug" | "titleEn" | "videoUrl" | "position" | "passPercent",
  ) => {
    const code = errors?.[key];
    return code ? t(`errors.${key}.${code}` as "errors.slug.required") : undefined;
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">
          {module ? t("editTitle", { title: module.titleEn }) : t("newTitle")}
        </h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("formLead")}</p>
      </header>

      <Card className="flex flex-col gap-5">
        <Field
          label={t("slug")}
          required
          hint={module ? t("slugLocked") : t("slugHint")}
          error={slugTaken ? t("errors.slugTaken") : fieldError("slug")}
        >
          {(p) => (
            <Input
              {...p}
              value={form.slug}
              readOnly={module !== null}
              disabled={action.busy}
              autoCapitalize="none"
              onChange={(e) => set("slug", e.target.value)}
            />
          )}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("titleEn")} required error={fieldError("titleEn")}>
            {(p) => (
              <Input
                {...p}
                value={form.titleEn}
                onChange={(e) => set("titleEn", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("titleHi")}>
            {(p) => (
              <Input
                {...p}
                lang="hi"
                value={form.titleHi}
                onChange={(e) => set("titleHi", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("descriptionEn")}>
            {(p) => (
              <Textarea
                {...p}
                value={form.descriptionEn}
                onChange={(e) => set("descriptionEn", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("descriptionHi")}>
            {(p) => (
              <Textarea
                {...p}
                lang="hi"
                value={form.descriptionHi}
                onChange={(e) => set("descriptionHi", e.target.value)}
              />
            )}
          </Field>
        </div>
        <Field
          label={t("videoUrl")}
          required
          hint={t("videoUrlHint")}
          error={fieldError("videoUrl")}
        >
          {(p) => (
            <Input
              {...p}
              type="url"
              inputMode="url"
              placeholder="https://…"
              value={form.videoUrl}
              onChange={(e) => set("videoUrl", e.target.value)}
            />
          )}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label={t("position")}
            hint={t("positionHint")}
            error={fieldError("position")}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={form.position}
                onChange={(e) => set("position", e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("passPercent")}
            hint={t("passPercentHint")}
            error={fieldError("passPercent")}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={form.passPercent}
                onChange={(e) => set("passPercent", e.target.value)}
              />
            )}
          </Field>
        </div>
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            className="size-5 accent-[var(--color-gold)]"
            checked={form.required}
            onChange={(e) => set("required", e.target.checked)}
          />
          {t("requiredLabel")}
        </label>
      </Card>

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("quiz.title")}</h2>
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            className="size-5 accent-[var(--color-gold)]"
            checked={form.hasQuiz}
            onChange={(e) => {
              set("hasQuiz", e.target.checked);
              if (e.target.checked && form.questions.length === 0) {
                // Start with one blank question so the editor is not empty.
                setForm((f) => ({ ...f, hasQuiz: true, questions: [emptyQuestion([])] }));
              }
            }}
          />
          {t("quiz.enable")}
        </label>
        {form.hasQuiz ? (
          <>
            <p className="type-body-sm text-ctx-muted">
              {t("quiz.help", { max: MAX_QUESTIONS })}
            </p>
            {errors?.quiz ? (
              <p role="alert" className="type-body-sm text-ctx-error">
                {t(`quiz.errors.${errors.quiz}` as "quiz.errors.empty", {
                  max: MAX_QUESTIONS,
                })}
              </p>
            ) : null}
            <QuizEditor
              questions={form.questions}
              onChange={(questions) => set("questions", questions)}
              errors={errors?.questions ?? []}
              disabled={action.busy}
            />
          </>
        ) : (
          <p className="type-body-sm text-ctx-muted">{t("quiz.disabledHelp")}</p>
        )}
      </Card>

      {action.error && !slugTaken ? <ErrorNotice>{action.error}</ErrorNotice> : null}
      {errors && hasModuleErrors(errors) ? (
        <p role="alert" className="type-body-sm text-ctx-error">
          {t("fixErrors")}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={action.busy}>
          {action.busy ? t("saving") : module ? t("save") : t("create")}
        </Button>
        <Button type="button" variant="ghost" disabled={action.busy} onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
