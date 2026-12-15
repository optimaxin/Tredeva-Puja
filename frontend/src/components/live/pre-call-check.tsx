"use client";

import { GaugeIcon, RefreshCwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { LiveApi } from "@/lib/api/live";
import { localVerdict, measureNetwork, recommendedFor } from "@/lib/live/network";
import type {
  NetworkCheckAnswer,
  NetworkMeasurement,
  RecommendedMode,
} from "@/lib/live/types";
import { cn } from "@/lib/utils";

export const PROBE_URL = "/api/live-probe";

export type Measure = (signal: AbortSignal) => Promise<NetworkMeasurement>;

export const defaultMeasure: Measure = (signal) =>
  measureNetwork({
    fetch: (...args) => fetch(...args),
    now: () => performance.now(),
    url: PROBE_URL,
    signal,
  });

type Phase =
  | { step: "running" }
  | {
      step: "done";
      m: NetworkMeasurement;
      answer: NetworkCheckAnswer;
      /** The server could not be reached: the verdict is the local one. */
      offline: boolean;
    };

/**
 * Pre-call network test (decision 3). Measures in the browser, posts the numbers to network-check,
 * shows the verdict and the recommended mode. The result never blocks joining: a poor line still
 * offers audio-only (the server only uses it as a hint).
 */
export function PreCallCheck({
  bookingId,
  api,
  onResult,
  measure = defaultMeasure,
  autoStart = true,
}: {
  bookingId: string;
  api: Pick<LiveApi, "networkCheck">;
  /** The recommended mode, or null while a (re)test runs. */
  onResult: (mode: RecommendedMode | null) => void;
  measure?: Measure;
  autoStart?: boolean;
}) {
  const t = useTranslations("liveVideo.check");
  // The test starts at once when `autoStart` is set, so the first state is already "running".
  const [phase, setPhase] = useState<Phase | { step: "idle" }>(
    autoStart ? { step: "running" } : { step: "idle" },
  );
  const ctl = useRef<AbortController | null>(null);

  const execute = useCallback(
    async (c: AbortController) => {
      try {
        const m = await measure(c.signal);
        if (c.signal.aborted) return;
        let answer: NetworkCheckAnswer;
        let offline = false;
        try {
          answer = await api.networkCheck(bookingId, m);
        } catch {
          const verdict = localVerdict(m);
          answer = { verdict, recommendedMode: recommendedFor(verdict) };
          offline = true;
        }
        if (c.signal.aborted) return;
        setPhase({ step: "done", m, answer, offline });
        onResult(answer.recommendedMode);
      } catch {
        if (c.signal.aborted) return;
        const m = { downKbps: 0, upKbps: 0, rttMs: 9999 };
        setPhase({
          step: "done",
          m,
          answer: { verdict: "poor", recommendedMode: "audio" },
          offline: true,
        });
        onResult("audio");
      }
    },
    [api, bookingId, measure, onResult],
  );

  const run = useCallback(() => {
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setPhase({ step: "running" });
    onResult(null);
    void execute(c);
  }, [execute, onResult]);

  useEffect(() => {
    if (!autoStart) return;
    const c = new AbortController();
    ctl.current = c;
    // Deferred a tick: the first state ("running") was set at mount, execute() only sets state on results.
    void Promise.resolve().then(() => execute(c));
    return () => c.abort();
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mbps = (kbps: number) => (kbps / 1000).toFixed(1);
  return (
    <section
      aria-labelledby="precall-title"
      className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4"
      data-testid="precall"
    >
      <h3
        id="precall-title"
        className="flex items-center gap-2 type-label text-ctx-heading"
      >
        <GaugeIcon aria-hidden="true" className="size-5 text-ctx-accent" />
        {t("title")}
      </h3>
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        {phase.step === "running" ? (
          <p className="type-body-sm text-ctx-body">{t("running")}</p>
        ) : null}
        {phase.step === "done" ? (
          <>
            <dl className="grid grid-cols-3 gap-2 text-center">
              {(
                [
                  ["down", `${mbps(phase.m.downKbps)} Mbps`],
                  ["up", `${mbps(phase.m.upKbps)} Mbps`],
                  ["rtt", `${phase.m.rttMs >= 9999 ? "—" : phase.m.rttMs} ms`],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="rounded-md bg-ctx-line/50 p-2">
                  <dt className="type-label text-ctx-muted">{t(`metric.${k}`)}</dt>
                  <dd className="type-body text-ctx-heading tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
            <p
              data-testid="verdict"
              data-verdict={phase.answer.verdict}
              className={cn(
                "rounded-lg border p-3 type-body-sm",
                phase.answer.verdict === "good" &&
                  "border-success/30 bg-success/10 text-success-ink",
                phase.answer.verdict === "audio_only" &&
                  "border-warning/40 bg-warning/10 text-warning-ink",
                phase.answer.verdict === "poor" &&
                  "border-error/30 bg-error/10 text-error-ink",
              )}
            >
              {t(`verdict.${phase.answer.verdict}`)}
            </p>
            {phase.offline ? (
              <p className="type-body-sm text-ctx-muted">{t("offline")}</p>
            ) : null}
          </>
        ) : null}
      </div>
      <Button
        variant="secondary-light"
        size="sm"
        className="self-start"
        onClick={run}
        disabled={phase.step === "running"}
      >
        <RefreshCwIcon aria-hidden="true" className="size-5" />
        {phase.step === "idle" ? t("start") : t("again")}
      </Button>
    </section>
  );
}
