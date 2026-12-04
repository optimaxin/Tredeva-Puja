"use client";

import { CopyIcon, ShareIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { rewardsApi, type MyReferral, type RewardsApi } from "@/lib/api/rewards";

/** Referral codes are 8 characters from `A-HJ-NP-Z2-9` (backend `REFERRAL_CODE_RE`). */
export const REFERRAL_CODE_FORMAT = /^[A-HJ-NP-Z2-9]{8}$/;

function ApplyCard({
  api,
  onApplied,
}: {
  api: Pick<RewardsApi, "applyReferral">;
  onApplied: (points: number) => void;
}) {
  const t = useTranslations("referral.apply");
  const describe = useIdentityErrorMessage();
  const [code, setCode] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const normalized = code.trim().toUpperCase();
  const valid = REFERRAL_CODE_FORMAT.test(normalized);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.applyReferral(normalized);
      onApplied(r.rewardPoints);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="apply-referral">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4 sm:max-w-sm">
        <Field
          label={t("code")}
          error={shown && !valid ? t("problem") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              mono
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          )}
        </Field>
        {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
        <div>
          <Button
            type="submit"
            variant="primary-light"
            size="sm"
            loading={busy}
            loadingLabel={t("applying")}
          >
            {t("apply")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** /account/referral: my code, the share text, my stats, and applying somebody else's code once. */
export function ReferralView({
  api = rewardsApi,
}: {
  api?: Pick<RewardsApi, "referral" | "applyReferral">;
}) {
  const t = useTranslations("referral");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.referral(), [api]);
  const { state, reload, refresh } = useResource<MyReferral>(load);
  const [notice, setNotice] = useState<string | null>(null);
  const [applied, setApplied] = useState<number | null>(null);

  if (state.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  const r = state.data;

  async function copy() {
    try {
      await navigator.clipboard.writeText(r.shareText);
      setNotice(t("copied"));
    } catch {
      setNotice(t("copyFailed"));
    }
  }
  async function share() {
    try {
      await navigator.share({ text: r.shareText });
    } catch {
      // Cancelled or unsupported: the copy button is always there.
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card variant="cream" className="flex flex-col gap-4" data-testid="referral-code">
        <p className="type-label text-ctx-muted">{t("yourCode")}</p>
        <p
          className="font-mono text-3xl tracking-[0.3em] text-ctx-heading"
          data-testid="code"
        >
          {r.code}
        </p>
        <p className="type-body text-ctx-body">{r.shareText}</p>
        <div className="flex flex-wrap gap-3">
          <Button variant="primary-light" size="sm" onClick={() => void copy()}>
            <CopyIcon aria-hidden="true" className="size-5" />
            {t("copy")}
          </Button>
          {typeof navigator !== "undefined" && "share" in navigator ? (
            <Button variant="secondary-light" size="sm" onClick={() => void share()}>
              <ShareIcon aria-hidden="true" className="size-5" />
              {t("share")}
            </Button>
          ) : null}
        </div>
        <SuccessNotice message={notice} />
      </Card>

      <Card className="flex flex-col gap-3" data-testid="referral-stats">
        <h2 className="type-h3 text-ctx-heading">{t("stats.title")}</h2>
        <dl className="grid grid-cols-3 gap-3 type-body">
          <div>
            <dt className="type-body-sm text-ctx-muted">{t("stats.total")}</dt>
            <dd className="type-h3 text-ctx-heading">{r.stats.total}</dd>
          </div>
          <div>
            <dt className="type-body-sm text-ctx-muted">{t("stats.rewarded")}</dt>
            <dd className="type-h3 text-ctx-heading">{r.stats.rewarded}</dd>
          </div>
          <div>
            <dt className="type-body-sm text-ctx-muted">{t("stats.points")}</dt>
            <dd className="type-h3 text-ctx-heading">{r.stats.pointsEarned}</dd>
          </div>
        </dl>
        <p className="type-body-sm text-ctx-muted">
          {t("stats.note", { points: r.rewardPoints })}
        </p>
      </Card>

      {applied !== null ? (
        <Card className="flex flex-col gap-2" data-testid="referral-applied">
          <SuccessNotice message={t("apply.applied", { points: applied })} />
        </Card>
      ) : r.referredByMe ? (
        <Card className="type-body text-ctx-body" data-testid="already-referred">
          {t("alreadyReferred")}
        </Card>
      ) : (
        <ApplyCard
          api={api}
          onApplied={(points) => {
            setApplied(points);
            void refresh().catch(() => undefined);
          }}
        />
      )}
    </div>
  );
}
