"use client";

import { useTranslations } from "next-intl";
import { useCallback, useId, useState, type KeyboardEvent, type ReactNode } from "react";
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
import { Field, Input } from "@/components/ui/field";
import {
  adminBookingsApi,
  type ConfigResponse,
  type SaveConfigInput,
} from "@/lib/api/admin-bookings";
import { IdentityApiError } from "@/lib/api/identity";
import { configIssues, sameConfig } from "@/lib/admin/config-form";
import { useLocale } from "next-intl";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { cn } from "@/lib/utils";
import { ConfigEditor } from "./config-editor";
import { CityBandsPanel, FestivalSurgesPanel, ShubhMuhuratPanel } from "./pricing-tables";

const TABS = [
  "config",
  "refundPolicy",
  "cityBands",
  "festivalSurges",
  "shubhMuhurat",
] as const;
type Tab = (typeof TABS)[number];

/** Shown on every tab while an active config row is still a seeded placeholder. */
export function PlaceholderBanner({ which }: { which: ("config" | "refundPolicy")[] }) {
  const t = useTranslations("admin.pricing.placeholder");
  if (which.length === 0) return null;
  return (
    <div
      role="alert"
      data-testid="placeholder-banner"
      className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink"
    >
      <p className="type-label">{t("title")}</p>
      <p className="mt-1">{t("body")}</p>
      <ul className="mt-2 list-disc pl-5">
        {which.map((w) => (
          <li key={w}>{t(`items.${w}`)}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One versioned config (pricing or refund policy): the generic editor, a note, and the
 * "confirmed by business" tick that is the only way to clear the placeholder flag.
 */
export function ConfigPanel({
  response,
  save,
  onSaved,
  hiddenKeys,
  renderExtra,
  saveBlocked = false,
}: {
  response: ConfigResponse;
  save: (input: SaveConfigInput) => Promise<ConfigResponse>;
  onSaved: (next: ConfigResponse) => void;
  /** Top-level keys the generic editor leaves out (a screen edits them itself in `renderExtra`). */
  hiddenKeys?: readonly string[];
  /** Extra editors for the hidden keys, shown between the generic editor and the note. */
  renderExtra?: (
    data: Record<string, unknown>,
    setData: (next: Record<string, unknown>) => void,
  ) => ReactNode;
  /** An extra editor holds an invalid entry: Save stays off until it is fixed. */
  saveBlocked?: boolean;
}) {
  const current = response.active;
  const t = useTranslations("admin.pricing");
  const describe = useIdentityErrorMessage();
  const [data, setData] = useState(current.data);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const dirty = !sameConfig(data, current.data) || (current.isPlaceholder && confirmed);

  async function submit() {
    setBusy(true);
    setError(null);
    setIssues([]);
    setNotice(null);
    try {
      const saved = await save({
        data,
        note: note.trim() || undefined,
        confirmedByBusiness: confirmed,
      });
      onSaved(saved);
      setData(saved.active.data);
      setNote("");
      setConfirmed(false);
      setNotice(t("saved", { version: saved.active.version }));
    } catch (e) {
      setError(describe(e));
      // The backend lists every rule the document broke ({ path, message }).
      if (e instanceof IdentityApiError) setIssues(configIssues(e.details));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="neutral">{t("version", { version: current.version })}</Badge>
        {current.isPlaceholder ? (
          <Badge variant="warning">{t("isPlaceholder")}</Badge>
        ) : (
          <Badge variant="success">{t("confirmed")}</Badge>
        )}
      </div>
      <ConfigEditor
        value={
          hiddenKeys
            ? Object.fromEntries(
                Object.entries(data).filter(([k]) => !hiddenKeys.includes(k)),
              )
            : data
        }
        onChange={(next) =>
          setData(
            hiddenKeys
              ? {
                  ...Object.fromEntries(
                    Object.entries(data).filter(([k]) => hiddenKeys.includes(k)),
                  ),
                  ...next,
                }
              : next,
          )
        }
      />
      {renderExtra?.(data, setData)}
      <Field label={t("note")} hint={t("noteHint")}>
        {(p) => (
          <Input
            {...p}
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </Field>
      {/* Each save is a new version and is a placeholder unless it ticks "confirmed by business",
          even when the previous version was confirmed. */}
      <label className="flex items-start gap-3 type-body text-ctx-heading">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
          className="mt-1 size-5 accent-gold"
        />
        <span>
          {t("confirmLabel")}
          <span className="block type-body-sm text-ctx-muted">{t("confirmHint")}</span>
        </span>
      </label>
      {dirty && !current.isPlaceholder && !confirmed ? (
        <p className="type-body-sm text-warning-ink" data-testid="confirm-warning">
          {t("confirmedWarning")}
        </p>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      {issues.length > 0 ? (
        <ul
          className="list-disc pl-5 type-body-sm text-error-ink"
          data-testid="config-issues"
        >
          {issues.map((issue) => (
            <li key={issue} className="[overflow-wrap:anywhere]">
              {issue}
            </li>
          ))}
        </ul>
      ) : null}
      <SuccessNotice message={notice} />
      <Button
        variant="primary-light"
        className="self-start"
        onClick={submit}
        loading={busy}
        loadingLabel={t("saving")}
        disabled={!dirty || saveBlocked}
      >
        {t("save")}
      </Button>
      <VersionHistory history={response.history} />
    </div>
  );
}

/** Recent versions, newest first (GET/PUT answer `{ active, history[] }`). */
function VersionHistory({ history }: { history: ConfigResponse["history"] }) {
  const t = useTranslations("admin.pricing.history");
  const locale = useLocale();
  if (history.length === 0) return null;
  return (
    <section aria-label={t("title")} className="flex flex-col gap-2">
      <h3 className="type-label text-ctx-heading">{t("title")}</h3>
      <ul className="flex flex-col gap-1 type-body-sm text-ctx-body">
        {history.map((v) => (
          <li key={v.version} className="[overflow-wrap:anywhere]">
            {t("row", {
              version: v.version,
              at: formatDateTimeIst(v.createdAt, locale),
              state: v.isPlaceholder ? t("placeholder") : t("confirmed"),
            })}
            {v.isActive ? ` · ${t("active")}` : ""}
            {v.note ? ` · ${v.note}` : ""}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ConfigTab({
  resource,
  save,
}: {
  resource: ReturnType<typeof useResource<ConfigResponse>>;
  save: (input: SaveConfigInput) => Promise<ConfigResponse>;
}) {
  const t = useTranslations("admin.pricing");
  const describe = useIdentityErrorMessage();
  const { state, reload, refresh } = resource;
  if (state.status === "loading") return <ListSkeleton rows={3} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  return (
    <Card>
      <ConfigPanel
        key={state.data.active.version}
        response={state.data}
        save={save}
        onSaved={() => void refresh().catch(() => undefined)}
      />
    </Card>
  );
}

/** /admin/pricing: pricing config, refund policy, city bands, festival surges, Shubh Muhurat (`pricing.manage`). */
export function PricingAdmin() {
  const t = useTranslations("admin.pricing");
  const baseId = useId();
  const [tab, setTab] = useState<Tab>("config");
  const loadConfig = useCallback(() => adminBookingsApi.pricing.getConfig(), []);
  const loadPolicy = useCallback(() => adminBookingsApi.pricing.getRefundPolicy(), []);
  const config = useResource<ConfigResponse>(loadConfig);
  const policy = useResource<ConfigResponse>(loadPolicy);

  const placeholders: ("config" | "refundPolicy")[] = [
    ...(config.state.status === "ready" && config.state.data.active.isPlaceholder
      ? (["config"] as const)
      : []),
    ...(policy.state.status === "ready" && policy.state.data.active.isPlaceholder
      ? (["refundPolicy"] as const)
      : []),
  ];

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(index + step + TABS.length) % TABS.length]!;
    setTab(next);
    document.getElementById(`${baseId}-tab-${next}`)?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <PlaceholderBanner which={placeholders} />
      <div role="tablist" aria-label={t("tabs.label")} className="flex flex-wrap gap-2">
        {TABS.map((key, i) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`${baseId}-tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`${baseId}-panel-${key}`}
            tabIndex={tab === key ? 0 : -1}
            onKeyDown={(e) => onKeyDown(e, i)}
            onClick={() => setTab(key)}
            className={cn(
              "min-h-11 rounded-pill border px-5 type-label transition-colors",
              tab === key
                ? "border-transparent bg-ctx-solid text-ctx-solid-fg"
                : "border-ctx-line text-ctx-heading hover:bg-ctx-line",
            )}
          >
            {t(`tabs.${key}`)}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${baseId}-panel-${tab}`}
        aria-labelledby={`${baseId}-tab-${tab}`}
      >
        {tab === "config" ? (
          <ConfigTab resource={config} save={adminBookingsApi.pricing.saveConfig} />
        ) : null}
        {tab === "refundPolicy" ? (
          <ConfigTab resource={policy} save={adminBookingsApi.pricing.saveRefundPolicy} />
        ) : null}
        {tab === "cityBands" ? <CityBandsPanel /> : null}
        {tab === "festivalSurges" ? <FestivalSurgesPanel /> : null}
        {tab === "shubhMuhurat" ? <ShubhMuhuratPanel /> : null}
      </div>
    </div>
  );
}
