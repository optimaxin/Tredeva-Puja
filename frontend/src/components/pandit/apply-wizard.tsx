"use client";

import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link, useRouter } from "@/i18n/navigation";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  panditApi,
  type DocumentSummary,
  type PanditApplication,
} from "@/lib/api/pandit";
import {
  computeMissing,
  firstIncompleteStep,
  isEditable,
  normaliseMissing,
  STEP_FOR_ITEM,
  WIZARD_STEPS,
  type ChecklistKey,
  type WizardStep,
} from "@/lib/pandit/application";
import { cn } from "@/lib/utils";
import { PanditShell } from "./pandit-shell";
import { StatusBadge } from "./status";
import { useApiAction } from "./use-api-action";
import { useApplication, loadApplication } from "./use-application";
import {
  AreaStep,
  BankStep,
  ExperienceStep,
  ExpertiseStep,
  IdentityStep,
  PersonalStep,
  type StepProps,
} from "./wizard-steps";

const STEP_COMPONENTS: Record<
  Exclude<WizardStep, "review">,
  (p: StepProps) => React.ReactNode
> = {
  personal: PersonalStep,
  identity: IdentityStep,
  experience: ExperienceStep,
  expertise: ExpertiseStep,
  area: AreaStep,
  bank: BankStep,
};

/** /pandit/apply: the multi-step application. Resumable: it opens at the first unfinished step. */
export function ApplyWizard() {
  const t = useTranslations("pandit");
  const describe = useIdentityErrorMessage();
  const { state, reload } = useApplication();

  return (
    <PanditShell title={t("apply.title")} lead={t("apply.lead")}>
      {state.status === "loading" ? (
        <ListSkeleton rows={2} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : state.data === null ? (
        <NoApplication />
      ) : (
        <Wizard initial={state.data} />
      )}
    </PanditShell>
  );
}

function NoApplication() {
  const t = useTranslations("pandit.dashboard");
  const { busy, error, run } = useApiAction();
  const [started, setStarted] = useState<PanditApplication | null>(null);
  if (started) return <Wizard initial={started} />;
  return (
    <Card className="flex flex-col gap-4">
      <p className="type-body text-ctx-body">{t("startBody")}</p>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div>
        <Button
          disabled={busy}
          onClick={async () => {
            const result = await run(() => panditApi.startApplication());
            if (result.ok) setStarted(result.value);
          }}
        >
          {busy ? t("starting") : t("start")}
        </Button>
      </div>
    </Card>
  );
}

function Wizard({ initial }: { initial: PanditApplication }) {
  const t = useTranslations("pandit.apply");
  const [app, setApp] = useState(initial);
  const [step, setStep] = useState<WizardStep>(() => firstIncompleteStep(initial));
  const [highlight, setHighlight] = useState<ChecklistKey[]>([]);

  const index = WIZARD_STEPS.indexOf(step);
  const goTo = useCallback((next: WizardStep) => {
    setStep(next);
    requestAnimationFrame(() => document.getElementById("wizard-heading")?.focus());
  }, []);

  if (!isEditable(app.status)) return <LockedView app={app} />;

  const onDocuments = {
    uploaded: (doc: DocumentSummary) =>
      setApp((a) => ({
        ...a,
        documents: [
          // single-document kinds are replaced by the API
          ...a.documents.filter(
            (d) =>
              !(d.kind === doc.kind && ["photo", "aadhaar", "pan"].includes(doc.kind)),
          ),
          doc,
        ],
      })),
    deleted: (id: string) =>
      setApp((a) => ({ ...a, documents: a.documents.filter((d) => d.id !== id) })),
  };

  const missing = computeMissing(app);
  const advance = (next: PanditApplication) => {
    setApp(next);
    goTo(WIZARD_STEPS[Math.min(index + 1, WIZARD_STEPS.length - 1)]);
  };

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label={t("stepsLabel")}>
        <ol className="flex flex-wrap gap-2">
          {WIZARD_STEPS.map((s, i) => {
            const stepMissing = missing.some((k) => STEP_FOR_ITEM[k] === s);
            const done = s !== "review" && !stepMissing;
            return (
              <li key={s}>
                <button
                  type="button"
                  onClick={() => goTo(s)}
                  aria-current={s === step ? "step" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-pill border px-4 type-label transition-colors",
                    s === step
                      ? "border-ctx-accent bg-gold/10 text-ctx-heading"
                      : "border-ctx-line text-ctx-body hover:border-ctx-accent",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-5 items-center justify-center rounded-full text-xs",
                      done ? "text-white bg-success" : "border border-ctx-line",
                    )}
                  >
                    {done ? <CheckIcon className="size-3" /> : i + 1}
                  </span>
                  {t(`steps.${s}`)}
                  <span className="sr-only">{done ? t("stepDone") : ""}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <p className="type-body-sm text-ctx-muted">
        {t("stepCount", { n: index + 1, total: WIZARD_STEPS.length })}
      </p>

      <Card className="flex flex-col gap-6">
        {/* Focus target after each step change (screen readers hear the new step). */}
        <h2 id="wizard-heading" tabIndex={-1} className="sr-only">
          {t(`steps.${step}`)}
        </h2>
        {step === "review" ? (
          <ReviewStep
            app={app}
            highlight={highlight}
            onSubmitted={setApp}
            onJump={goTo}
            onIncomplete={(keys) => setHighlight(keys)}
            onBack={() => goTo(WIZARD_STEPS[index - 1])}
          />
        ) : (
          (() => {
            const Step = STEP_COMPONENTS[step];
            return (
              <Step
                key={step}
                app={app}
                onSaved={advance}
                onBack={index > 0 ? () => goTo(WIZARD_STEPS[index - 1]) : undefined}
                onDocuments={onDocuments}
              />
            );
          })()
        )}
      </Card>
    </div>
  );
}

function ReviewStep({
  app,
  highlight,
  onSubmitted,
  onJump,
  onIncomplete,
  onBack,
}: {
  app: PanditApplication;
  highlight: ChecklistKey[];
  onSubmitted: (app: PanditApplication) => void;
  onJump: (step: WizardStep) => void;
  onIncomplete: (keys: ChecklistKey[]) => void;
  onBack: () => void;
}) {
  const t = useTranslations("pandit.apply");
  const router = useRouter();
  const { busy, error, setError, run } = useApiAction();
  const [serverUnknown, setServerUnknown] = useState<string[]>([]);
  const missing = computeMissing(app);
  const items = Object.keys(STEP_FOR_ITEM) as ChecklistKey[];

  async function submit() {
    setServerUnknown([]);
    const result = await run(() => panditApi.submit());
    if (result.ok) {
      onSubmitted(result.value);
      router.push("/pandit");
      return;
    }
    const e = result.error;
    if (isIdentityApiError(e) && e.code === "APPLICATION_INCOMPLETE") {
      const raw = (e.details as { missing?: unknown } | undefined)?.missing;
      const list = Array.isArray(raw)
        ? raw.filter((x): x is string => typeof x === "string")
        : [];
      const { keys, unknown } = normaliseMissing(list);
      onIncomplete(keys);
      setServerUnknown(unknown);
    } else if (isIdentityApiError(e) && e.code === "APPLICATION_LOCKED") {
      // Someone (admin) changed the state under us: reload what is true now.
      const fresh = await loadApplication().catch(() => null);
      if (fresh) onSubmitted(fresh);
      setError(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <h2 className="type-h3 text-ctx-heading">{t("review.title")}</h2>
      <p className="type-body text-ctx-body">{t("review.intro")}</p>
      <ul className="flex flex-col gap-2" data-testid="checklist">
        {items.map((key) => {
          const ok = !missing.includes(key);
          const flagged = highlight.includes(key);
          return (
            <li
              key={key}
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3",
                ok
                  ? "border-ctx-line"
                  : flagged
                    ? "border-error bg-error/10"
                    : "border-warning/50",
              )}
            >
              <span className="flex items-center gap-2 type-body-sm text-ctx-heading">
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full text-xs",
                    ok ? "text-white bg-success" : "border border-ctx-line",
                  )}
                >
                  {ok ? <CheckIcon className="size-3" /> : "!"}
                </span>
                {t(`review.items.${key}`)}
                <span className="sr-only">
                  {ok ? t("review.done") : t("review.missing")}
                </span>
              </span>
              {!ok ? (
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => onJump(STEP_FOR_ITEM[key])}
                >
                  {t("review.fix")}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {serverUnknown.length > 0 ? (
        <ErrorNotice>
          {t("review.serverMissing", { items: serverUnknown.join(", ") })}
        </ErrorNotice>
      ) : null}
      {highlight.length > 0 && missing.length === 0 ? (
        <ErrorNotice>{t("review.serverDisagrees")}</ErrorNotice>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <p className="type-body-sm text-ctx-muted">{t("review.lockNotice")}</p>
      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="secondary-light" onClick={onBack} disabled={busy}>
          {t("back")}
        </Button>
        <Button
          type="button"
          onClick={() => void submit()}
          disabled={busy || missing.length > 0}
        >
          {busy ? t("review.submitting") : t("review.submit")}
        </Button>
      </div>
    </div>
  );
}

function LockedView({ app }: { app: PanditApplication }) {
  const t = useTranslations("pandit.apply");
  return (
    <Card className="flex flex-col gap-4" data-testid="locked">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="type-h3 text-ctx-heading">{t("locked.title")}</h2>
        <StatusBadge status={app.status} />
      </div>
      <p className="type-body text-ctx-body">{t("locked.body")}</p>
      <div>
        <Button asChild>
          <Link href="/pandit">{t("locked.back")}</Link>
        </Button>
      </div>
    </Card>
  );
}
