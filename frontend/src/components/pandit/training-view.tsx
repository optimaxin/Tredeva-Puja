"use client";

import { CheckCircle2Icon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  panditApi,
  type PolicyView,
  type QuizQuestion,
  type QuizResult,
  type TrainingModuleView,
  type TrainingOverview,
} from "@/lib/api/pandit";
import { isDirectVideo, toAnswers, unansweredCount } from "@/lib/pandit/training";
import { MarkdownLite } from "@/components/ui/markdown-lite";
import { formatDateTime } from "./format";
import { PanditShell } from "./pandit-shell";
import { useApiAction } from "./use-api-action";

/** /pandit/training: videos, quizzes and policy acknowledgments (required before approval). */
export function TrainingView() {
  const t = useTranslations("pandit");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => panditApi.getTraining(), []);
  const { state, reload, refresh } = useResource<TrainingOverview>(load);

  return (
    <PanditShell title={t("training.title")} lead={t("training.lead")}>
      {state.status === "loading" ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : (
        <div className="flex flex-col gap-8">
          <Badge variant={state.data.prerequisitesMet ? "success" : "warning"}>
            {state.data.prerequisitesMet ? t("training.allDone") : t("training.notDone")}
          </Badge>

          <section aria-labelledby="modules-heading" className="flex flex-col gap-4">
            <h2 id="modules-heading" className="type-h3 text-ctx-heading">
              {t("training.modules")}
            </h2>
            {state.data.modules.length === 0 ? (
              <p className="type-body text-ctx-muted">{t("training.noModules")}</p>
            ) : (
              state.data.modules.map((m) => (
                <ModuleCard key={m.id} module={m} onChanged={() => void refresh()} />
              ))
            )}
          </section>

          <section aria-labelledby="policies-heading" className="flex flex-col gap-4">
            <h2 id="policies-heading" className="type-h3 text-ctx-heading">
              {t("training.policies")}
            </h2>
            {state.data.policies.length === 0 ? (
              <p className="type-body text-ctx-muted">{t("training.noPolicies")}</p>
            ) : (
              state.data.policies.map((p) => (
                <PolicyCard key={p.id} policy={p} onChanged={() => void refresh()} />
              ))
            )}
          </section>
        </div>
      )}
    </PanditShell>
  );
}

function ModuleCard({
  module: m,
  onChanged,
}: {
  module: TrainingModuleView;
  onChanged: () => void;
}) {
  const t = useTranslations("pandit.training");
  const { busy, error, run } = useApiAction();
  const [quizOpen, setQuizOpen] = useState(false);

  const markWatched = async () => {
    const result = await run(() => panditApi.completeVideo(m.id));
    if (result.ok) onChanged();
  };

  return (
    <Card className="flex flex-col gap-4" data-testid={`module-${m.slug}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="type-h4 text-ctx-heading">{m.title}</h3>
        <div className="flex gap-2">
          {m.required ? <Badge variant="neutral">{t("required")}</Badge> : null}
          {m.videoCompleted ? <Badge variant="success">{t("watched")}</Badge> : null}
          {m.quiz?.passed ? <Badge variant="success">{t("quizPassed")}</Badge> : null}
        </div>
      </div>
      {m.description ? (
        <p className="type-body-sm text-ctx-body">{m.description}</p>
      ) : null}

      {isDirectVideo(m.videoUrl) ? (
        <video
          controls
          preload="metadata"
          className="bg-black w-full rounded-lg"
          src={m.videoUrl}
          onEnded={() => {
            if (!m.videoCompleted) void markWatched();
          }}
        />
      ) : (
        <div>
          <Button asChild variant="secondary-light" size="sm">
            <a href={m.videoUrl} target="_blank" rel="noopener noreferrer">
              {t("openVideo")}
            </a>
          </Button>
        </div>
      )}
      {!m.videoCompleted ? (
        <div>
          <Button size="sm" onClick={() => void markWatched()} disabled={busy}>
            {t("markWatched")}
          </Button>
        </div>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}

      {m.quiz ? (
        <div className="flex flex-col gap-3 border-t border-ctx-line pt-4">
          <p className="type-body-sm text-ctx-body">
            {t("quizMeta", {
              count: m.quiz.questionCount,
              pass: m.quiz.passPercent,
              attempts: m.quiz.attempts,
            })}
            {m.quiz.bestScorePercent !== null
              ? ` ${t("bestScore", { score: m.quiz.bestScorePercent })}`
              : ""}
          </p>
          {!quizOpen && !m.quiz.passed ? (
            <div>
              <Button
                size="sm"
                onClick={() => setQuizOpen(true)}
                disabled={!m.videoCompleted}
              >
                {m.quiz.attempts > 0 ? t("retakeQuiz") : t("startQuiz")}
              </Button>
              {!m.videoCompleted ? (
                <p className="mt-2 type-body-sm text-ctx-muted">{t("watchFirst")}</p>
              ) : null}
            </div>
          ) : null}
          {quizOpen ? (
            <Quiz
              moduleId={m.id}
              onDone={() => {
                setQuizOpen(false);
                onChanged();
              }}
            />
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function Quiz({ moduleId, onDone }: { moduleId: string; onDone: () => void }) {
  const t = useTranslations("pandit.training");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => panditApi.getQuiz(moduleId), [moduleId]);
  const { state, reload } = useResource<QuizQuestion[]>(load);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const { busy, error, run } = useApiAction();

  if (state.status === "loading")
    return <ListSkeleton rows={1} label={t("loadingQuiz")} />;
  if (state.status === "error") {
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {describe(state.error)}
      </ErrorNotice>
    );
  }
  const questions = state.data;

  if (result) {
    return (
      <div className="flex flex-col gap-3" role="status">
        <p className="type-body text-ctx-heading">
          {result.passed
            ? t("resultPassed", { score: result.scorePercent })
            : t("resultFailed", { score: result.scorePercent })}
        </p>
        <div>
          <Button size="sm" onClick={onDone}>
            {t("close")}
          </Button>
        </div>
      </div>
    );
  }

  const left = unansweredCount(questions, answers);

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (left > 0) return;
        const r = await run(() => panditApi.submitQuiz(moduleId, toAnswers(answers)));
        if (r.ok) setResult(r.value);
      }}
    >
      {questions.map((q, i) => (
        <fieldset key={q.id} className="flex flex-col gap-2">
          <legend className="type-label text-ctx-heading">
            {i + 1}. {q.text}
          </legend>
          {q.options.map((option, idx) => (
            <label
              key={idx}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-ctx-line px-4 py-2 type-body-sm text-ctx-body"
            >
              <input
                type="radio"
                name={`q-${q.id}`}
                checked={answers[q.id] === idx}
                onChange={() => setAnswers((a) => ({ ...a, [q.id]: idx }))}
              />
              {option}
            </label>
          ))}
        </fieldset>
      ))}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || left > 0}>
          {busy ? t("submitting") : t("submitQuiz")}
        </Button>
        {left > 0 ? (
          <span className="type-body-sm text-ctx-muted">
            {t("unanswered", { count: left })}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function PolicyCard({
  policy,
  onChanged,
}: {
  policy: PolicyView;
  onChanged: () => void;
}) {
  const t = useTranslations("pandit.training");
  const locale = useLocale();
  const { busy, error, run } = useApiAction();
  const [message, setMessage] = useState<string | null>(null);

  return (
    <Card className="flex flex-col gap-3" data-testid={`policy-${policy.kind}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="type-h4 text-ctx-heading">
          {policy.title}{" "}
          <span className="type-body-sm text-ctx-muted">v{policy.version}</span>
        </h3>
        {policy.acknowledgedAt ? (
          <Badge variant="success">
            <CheckCircle2Icon aria-hidden="true" />
            {t("acknowledgedOn", { date: formatDateTime(policy.acknowledgedAt, locale) })}
          </Badge>
        ) : policy.required ? (
          <Badge variant="warning">{t("ackRequired")}</Badge>
        ) : null}
      </div>
      <details className="rounded-lg border border-ctx-line p-3">
        <summary className="cursor-pointer type-label text-ctx-heading">
          {t("readPolicy")}
        </summary>
        <MarkdownLite
          source={policy.bodyMarkdown}
          className="mt-3 max-h-80 overflow-y-auto"
        />
      </details>
      {!policy.acknowledgedAt ? (
        <div className="flex flex-col gap-2">
          <p className="type-body-sm text-ctx-muted">{t("ackNotice")}</p>
          <div>
            <Button
              size="sm"
              disabled={busy}
              onClick={async () => {
                const r = await run(() => panditApi.acknowledgePolicy(policy.id));
                if (r.ok) {
                  setMessage(t("ackDone"));
                  onChanged();
                }
              }}
            >
              {t("acknowledge")}
            </Button>
          </div>
        </div>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <SuccessNotice message={message} />
    </Card>
  );
}
