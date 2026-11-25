"use client";

import { CheckIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ErrorNotice, ListSkeleton } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { isIdentityApiError } from "@/lib/api/identity";
import type { HiringApplication } from "@/lib/api/hiring";
import type { DocumentSummary } from "@/lib/api/pandit";
import {
  computeMissing,
  firstIncompleteStep,
  HIRING_CHECKLIST_KEYS,
  HIRING_STEPS,
  isHiringEditable,
  normaliseMissing,
  STEP_FOR_ITEM,
  type HiringChecklistKey,
  type HiringStep,
} from "@/lib/hiring/application";
import { hiringApi } from "@/lib/hiring/client";
import {
  clearStoredHiring,
  loadStoredHiring,
  saveStoredHiring,
  type StoredHiring,
} from "@/lib/hiring/token-store";
import { cn } from "@/lib/utils";
import { HiringShell } from "./hiring-shell";
import {
  ContactStep,
  DocumentsStep,
  PersonalStep,
  ProfessionalStep,
  ScheduleStep,
  TravelStep,
  type HiringStepProps,
} from "./hiring-steps";
import { getTurnstileSiteKey, Turnstile } from "./turnstile";
import { useIdentityErrorMessage } from "@/components/account/feedback";

const STEP_COMPONENTS: Record<
  Exclude<HiringStep, "review">,
  (p: HiringStepProps) => React.ReactNode
> = {
  contact: ContactStep,
  personal: PersonalStep,
  documents: DocumentsStep,
  professional: ProfessionalStep,
  travel: TravelStep,
  schedule: ScheduleStep,
};

type Loaded =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "error"; error: unknown }
  | { kind: "ready"; app: HiringApplication };

/** /become-a-pandit/apply: the public, no-login hiring form. Resumes from this browser's token. */
export function HiringApply() {
  const t = useTranslations("hiring");
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<Loaded>({ kind: "loading" });

  const load = useCallback(async () => {
    const stored = loadStoredHiring();
    if (!stored) {
      setState({ kind: "none" });
      return;
    }
    setState({ kind: "loading" });
    try {
      setState({ kind: "ready", app: await hiringApi.getMine() });
    } catch (error) {
      if (isIdentityApiError(error) && error.code === "APPLICATION_NOT_FOUND") {
        // The token no longer matches anything: start over.
        clearStoredHiring();
        setState({ kind: "none" });
      } else {
        setState({ kind: "error", error });
      }
    }
  }, []);

  useEffect(() => {
    // Reading the browser's storage after mount is an external-system sync, not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <HiringShell title={t("apply.title")} lead={t("apply.lead")}>
      {state.kind === "loading" ? (
        <ListSkeleton rows={2} label={t("loading")} />
      ) : state.kind === "error" ? (
        <ErrorNotice onRetry={() => void load()} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : state.kind === "none" ? (
        <StartCard onStarted={(app) => setState({ kind: "ready", app })} />
      ) : (
        <Wizard initial={state.app} />
      )}
    </HiringShell>
  );
}

function StartCard({ onStarted }: { onStarted: (app: HiringApplication) => void }) {
  const t = useTranslations("hiring.start");
  const locale = useLocale();
  const siteKey = getTurnstileSiteKey();
  const { busy, error, run } = useApiAction();
  const [token, setToken] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState("");

  const needsChallenge = siteKey !== null;
  const canStart = !busy && (!needsChallenge || token !== null);

  async function start() {
    const result = await run(async () => {
      const draft = await hiringApi.createDraft({
        ...(token ? { turnstileToken: token } : {}),
        website: honeypot,
      });
      saveStoredHiring({
        id: draft.id,
        referenceCode: draft.referenceCode,
        accessToken: draft.accessToken,
      } satisfies StoredHiring);
      return hiringApi.getMine();
    });
    if (result.ok) onStarted(result.value);
  }

  return (
    <Card className="flex flex-col gap-5">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body text-ctx-body">{t("body")}</p>
      <ul className="list-disc pl-5 type-body-sm text-ctx-body">
        <li>{t("needs.documents")}</li>
        <li>{t("needs.schedule")}</li>
        <li>{t("needs.time")}</li>
      </ul>
      {/* Honeypot: hidden from people and assistive tech; bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </label>
      </div>
      {siteKey ? (
        <Turnstile siteKey={siteKey} language={locale} onToken={setToken} />
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!canStart} onClick={() => void start()}>
          {busy ? t("starting") : t("start")}
        </Button>
        <Button asChild variant="link">
          <Link href="/become-a-pandit/status">{t("haveCode")}</Link>
        </Button>
      </div>
    </Card>
  );
}

function Wizard({ initial }: { initial: HiringApplication }) {
  const t = useTranslations("hiring.form");
  const [app, setApp] = useState(initial);
  const [step, setStep] = useState<HiringStep>(() =>
    firstIncompleteStep(computeMissing(initial)),
  );
  const [highlight, setHighlight] = useState<HiringChecklistKey[]>([]);

  const index = HIRING_STEPS.indexOf(step);
  const goTo = useCallback((next: HiringStep) => {
    setStep(next);
    requestAnimationFrame(() => document.getElementById("hiring-heading")?.focus());
  }, []);

  if (app.status === "submitted" && !isHiringEditable(app.status)) {
    return <SubmittedView app={app} />;
  }
  if (!isHiringEditable(app.status)) return <LockedView app={app} />;

  const onDocuments = {
    uploaded: (doc: DocumentSummary) =>
      setApp((a) => ({
        ...a,
        documents: [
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
  const advance = (next: HiringApplication) => {
    setApp(next);
    goTo(HIRING_STEPS[Math.min(index + 1, HIRING_STEPS.length - 1)]);
  };

  return (
    <div className="flex flex-col gap-6">
      {app.status === "changes_requested" && app.reviewNote ? (
        <div
          role="status"
          className="rounded-lg border border-warning/50 bg-warning/10 p-4"
          data-testid="changes-note"
        >
          <p className="type-label text-ctx-heading">{t("changesRequested")}</p>
          <p className="mt-1 type-body-sm whitespace-pre-wrap text-ctx-body">
            {app.reviewNote}
          </p>
        </div>
      ) : null}
      <nav aria-label={t("stepsLabel")}>
        <ol className="flex flex-wrap gap-2">
          {HIRING_STEPS.map((s, i) => {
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
        {t("stepCount", { n: index + 1, total: HIRING_STEPS.length })}
      </p>
      <p className="type-body-sm text-ctx-muted">{t("autosave")}</p>

      <Card className="flex flex-col gap-6">
        <h2 id="hiring-heading" tabIndex={-1} className="sr-only">
          {t(`steps.${step}`)}
        </h2>
        {step === "review" ? (
          <ReviewStep
            app={app}
            highlight={highlight}
            onChanged={setApp}
            onJump={goTo}
            onIncomplete={setHighlight}
            onBack={() => goTo(HIRING_STEPS[index - 1])}
          />
        ) : (
          (() => {
            const Step = STEP_COMPONENTS[step];
            return (
              <Step
                key={step}
                app={app}
                onSaved={advance}
                onBack={index > 0 ? () => goTo(HIRING_STEPS[index - 1]) : undefined}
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
  onChanged,
  onJump,
  onIncomplete,
  onBack,
}: {
  app: HiringApplication;
  highlight: HiringChecklistKey[];
  onChanged: (app: HiringApplication) => void;
  onJump: (step: HiringStep) => void;
  onIncomplete: (keys: HiringChecklistKey[]) => void;
  onBack: () => void;
}) {
  const t = useTranslations("hiring.form");
  const { busy, error, setError, run } = useApiAction();
  const [consent, setConsent] = useState(app.consentAcceptedAt !== null);
  const [consentError, setConsentError] = useState(false);
  const [serverUnknown, setServerUnknown] = useState<string[]>([]);
  // The consent box counts as done in the checklist as soon as it is ticked.
  const missing = computeMissing(app).filter((k) => !(k === "consent" && consent));
  const others = missing.filter((k) => k !== "consent");

  async function submit() {
    setServerUnknown([]);
    if (!consent) {
      setConsentError(true);
      return;
    }
    setConsentError(false);
    const result = await run(async () => {
      const saved = app.consentAcceptedAt
        ? app
        : await hiringApi.update({ consent: true });
      onChanged(saved);
      return hiringApi.submit();
    });
    if (result.ok) {
      onChanged(result.value);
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
      // The state changed under us: show what is true now.
      const fresh = await hiringApi.getMine().catch(() => null);
      if (fresh) onChanged(fresh);
      setError(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <h2 className="type-h3 text-ctx-heading">{t("review.title")}</h2>
      <p className="type-body text-ctx-body">{t("review.intro")}</p>
      <ul className="flex flex-col gap-2" data-testid="checklist">
        {HIRING_CHECKLIST_KEYS.filter((k) => k !== "consent").map((key) => {
          const ok = !others.includes(key);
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

      <div className="flex flex-col gap-2 rounded-lg border border-ctx-line p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 size-5 shrink-0 accent-[var(--gold,#c9a227)]"
            checked={consent}
            aria-invalid={consentError || undefined}
            aria-describedby="hiring-consent-text"
            onChange={(e) => {
              setConsent(e.target.checked);
              setConsentError(false);
            }}
          />
          <span id="hiring-consent-text" className="type-body-sm text-ctx-body">
            {t("review.consent")}
          </span>
        </label>
        {consentError ? (
          <p role="alert" className="type-body-sm text-ctx-error">
            {t("review.consentRequired")}
          </p>
        ) : null}
      </div>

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
          disabled={busy || others.length > 0}
        >
          {busy ? t("review.submitting") : t("review.submit")}
        </Button>
      </div>
    </div>
  );
}

/** Shown right after a successful submit (and when reopening a submitted application). */
export function SubmittedView({ app }: { app: HiringApplication }) {
  const t = useTranslations("hiring.success");
  const stored = loadStoredHiring();
  const [copied, setCopied] = useState(false);
  const persisted = stored !== null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(app.referenceCode);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Card className="flex flex-col gap-5" data-testid="hiring-success">
      <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
      <p className="type-body text-ctx-body">{t("body")}</p>
      <div className="rounded-lg border border-ctx-accent bg-gold/10 p-4">
        <p className="type-body-sm text-ctx-muted">{t("referenceLabel")}</p>
        <p
          className="mt-1 font-mono text-2xl tracking-widest text-ctx-heading"
          data-testid="reference-code"
        >
          {app.referenceCode}
        </p>
        <Button
          type="button"
          variant="secondary-light"
          size="sm"
          className="mt-3"
          onClick={() => void copy()}
        >
          {copied ? t("copied") : t("copy")}
        </Button>
      </div>
      <p className="type-body-sm text-ctx-body">
        {persisted ? t("keepBrowser") : t("storageBlocked")}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/become-a-pandit/status">{t("checkStatus")}</Link>
        </Button>
        <Button asChild variant="secondary-light">
          <Link href="/">{t("home")}</Link>
        </Button>
      </div>
    </Card>
  );
}

function LockedView({ app }: { app: HiringApplication }) {
  const t = useTranslations("hiring.form");
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="type-h3 text-ctx-heading">{t("locked.title")}</h2>
      <p className="type-body text-ctx-body">{t(`locked.body.${app.status}`)}</p>
      <div>
        <Button asChild>
          <Link href="/become-a-pandit/status">{t("locked.cta")}</Link>
        </Button>
      </div>
    </Card>
  );
}
