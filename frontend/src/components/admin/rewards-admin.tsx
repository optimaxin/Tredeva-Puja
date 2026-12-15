"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useRef, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { labelOr, UUID_RE } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { PlaceholderBanner } from "@/components/phase9/placeholder-banner";
import { shortId } from "@/components/phase9/short-id";
import { Tabs } from "@/components/phase9/tabs";
import { usePagedList } from "@/components/phase9/use-paged-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { newIdempotencyKey } from "@/lib/bookings/idempotency";
import {
  adminRewardsApi,
  type AdminReferral,
  type AdminRewardsApi,
  type AdminTier,
  type LoyaltyConfigAnswer,
  type UserLedger,
  type UserLedgerEntry,
} from "@/lib/api/rewards";
import { formatMoney } from "@/lib/bookings/money";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { paiseToRupeeText, parseIntIn, parseRupeesAllowZero } from "@/lib/phase9/forms";

type Api = Pick<
  AdminRewardsApi,
  "tiers" | "updateTier" | "config" | "saveConfig" | "referrals" | "adjust" | "userLedger"
>;

function TierRow({
  tier,
  api,
  onSaved,
}: {
  tier: AdminTier;
  api: Pick<AdminRewardsApi, "updateTier">;
  onSaved: () => void;
}) {
  const t = useTranslations("adminRewards.tiers");
  const describe = useIdentityErrorMessage();
  const [threshold, setThreshold] = useState(String(tier.threshold));
  const [nameEn, setNameEn] = useState(tier.nameEn);
  const [nameHi, setNameHi] = useState(tier.nameHi);
  const [bonus, setBonus] = useState(paiseToRupeeText(tier.bonusPaise));
  const [perksEn, setPerksEn] = useState(tier.perksEn);
  const [perksHi, setPerksHi] = useState(tier.perksHi);
  const [active, setActive] = useState(tier.isActive);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const th = parseIntIn(threshold, 1, 100_000);
  const bonusPaise = parseRupeesAllowZero(bonus, 100_000_000);
  const ok =
    th !== null && bonusPaise !== null && nameEn.trim() !== "" && nameHi.trim() !== "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.updateTier(tier.id, {
        threshold: th,
        nameEn: nameEn.trim(),
        nameHi: nameHi.trim(),
        bonusPaise,
        perksEn: perksEn.trim(),
        perksHi: perksHi.trim(),
        isActive: active,
      });
      setNotice(t("saved"));
      setShown(false);
      onSaved();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid={`tier-${tier.id}`}>
      <form onSubmit={save} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t("threshold")}
          error={shown && th === null ? t("problem") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("bonus")}
          hint={t("bonusHint")}
          error={shown && bonusPaise === null ? t("problem") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={bonus}
              onChange={(e) => setBonus(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("nameEn")}
          error={shown && !nameEn.trim() ? t("problem") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              maxLength={80}
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("nameHi")}
          error={shown && !nameHi.trim() ? t("problem") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              maxLength={80}
              value={nameHi}
              onChange={(e) => setNameHi(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("perksEn")}>
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              maxLength={1000}
              value={perksEn}
              onChange={(e) => setPerksEn(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("perksHi")}>
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              maxLength={1000}
              value={perksHi}
              onChange={(e) => setPerksHi(e.target.value)}
            />
          )}
        </Field>
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-body sm:col-span-2">
          <input
            type="checkbox"
            className="size-5"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
          {t("active")}
        </label>
        <div className="sm:col-span-2">
          <Button
            type="submit"
            variant="primary-light"
            size="sm"
            loading={busy}
            loadingLabel={t("saving")}
          >
            {t("save")}
          </Button>
        </div>
      </form>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <SuccessNotice message={notice} />
    </Card>
  );
}

function TiersTab({ api }: { api: Pick<AdminRewardsApi, "tiers" | "updateTier"> }) {
  const t = useTranslations("adminRewards.tiers");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.tiers(), [api]);
  const { state, reload, refresh } = useResource<AdminTier[]>(load);
  if (state.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {describe(state.error)}
      </ErrorNotice>
    );
  return (
    <div className="flex flex-col gap-4">
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      <ul className="flex flex-col gap-4" data-testid="tiers-list">
        {state.data.map((tier) => (
          <li key={tier.id}>
            <TierRow
              tier={tier}
              api={api}
              onSaved={() => void refresh().catch(() => undefined)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConfigTab({ api }: { api: Pick<AdminRewardsApi, "config" | "saveConfig"> }) {
  const t = useTranslations("adminRewards.config");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.config(), [api]);
  const { state, reload, refresh } = useResource<LoyaltyConfigAnswer>(load);
  const [rupees, setRupees] = useState<string | null>(null);
  const [referral, setReferral] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (state.status === "loading") return <ListSkeleton rows={1} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {describe(state.error)}
      </ErrorNotice>
    );
  const active = state.data.active;
  const rupeeText = rupees ?? (active ? paiseToRupeeText(active.paisePerPoint) : "10");
  const referralText = referral ?? String(active?.referralPoints ?? 200);
  // Backend: paisePerPoint 100..100,000,000.
  const paisePerPoint = parseRupeesAllowZero(rupeeText, 100_000_000);
  const pointsOk = paisePerPoint !== null && paisePerPoint >= 100;
  const referralPoints = parseIntIn(referralText, 0, 1_000_000);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!pointsOk || referralPoints === null || paisePerPoint === null) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveConfig({ paisePerPoint, referralPoints });
      await refresh();
      setRupees(null);
      setReferral(null);
      setShown(false);
      setNotice(t("saved"));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {state.data.isPlaceholder ? (
        <PlaceholderBanner title={t("placeholderTitle")} body={t("placeholderBody")} />
      ) : null}
      <Card className="flex flex-col gap-4" data-testid="loyalty-config">
        <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
        <p className="type-body-sm text-ctx-body">{t("body")}</p>
        <form onSubmit={save} noValidate className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t("rupeesPerPoint")}
            hint={t("rupeesHint")}
            error={shown && !pointsOk ? t("problem.rupees") : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={rupeeText}
                onChange={(e) => setRupees(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("referralPoints")}
            error={shown && referralPoints === null ? t("problem.points") : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={referralText}
                onChange={(e) => setReferral(e.target.value)}
              />
            )}
          </Field>
          <div className="sm:col-span-2">
            <Button
              type="submit"
              variant="primary-light"
              size="sm"
              loading={busy}
              loadingLabel={t("saving")}
            >
              {t("save")}
            </Button>
          </div>
        </form>
        {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
        <SuccessNotice message={notice} />
      </Card>
      <ul className="flex flex-col gap-2" data-testid="loyalty-versions">
        {state.data.versions.map((v) => (
          <li
            key={v.version}
            className="flex flex-wrap items-center justify-between gap-2 type-body-sm text-ctx-body"
          >
            <span>
              {t("versionRow", {
                version: v.version,
                amount: formatMoney(v.paisePerPoint),
                points: v.referralPoints,
                date: formatDateTimeIst(v.createdAt, locale),
              })}
            </span>
            <span className="flex gap-2">
              {v.isActive ? <Badge variant="success">{t("active")}</Badge> : null}
              {v.isPlaceholder ? (
                <Badge variant="warning">{t("placeholder")}</Badge>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReferralsTab({ api }: { api: Pick<AdminRewardsApi, "referrals"> }) {
  const t = useTranslations("adminRewards.referrals");
  const locale = useLocale();
  const [status, setStatus] = useState<"" | "pending" | "rewarded">("");
  const [user, setUser] = useState("");
  const userOk = user.trim() === "" || UUID_RE.test(user.trim());
  const userId = userOk && user.trim() ? user.trim() : undefined;
  const list = usePagedList<AdminReferral>(`${status}|${userId ?? ""}`, (cursor) =>
    api.referrals({ status: status || undefined, userId, cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("status")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
            >
              <option value="">{t("any")}</option>
              <option value="pending">{t("statusValues.pending")}</option>
              <option value="rewarded">{t("statusValues.rewarded")}</option>
            </Select>
          )}
        </Field>
        <Field label={t("user")} error={userOk ? undefined : t("userProblem")}>
          {(p) => <Input {...p} value={user} onChange={(e) => setUser(e.target.value)} />}
        </Field>
      </div>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="referrals-list">
            {items.map((r) => (
              <li key={r.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="type-label text-ctx-heading">
                      {t("row", {
                        referrer: shortId(r.referrerId),
                        referee: shortId(r.refereeId),
                      })}
                    </p>
                    <p className="type-body-sm text-ctx-muted">
                      {formatDateTimeIst(r.appliedAt, locale)}
                      {r.rewardedAt
                        ? ` · ${t("rewardedOn", { date: formatDateTimeIst(r.rewardedAt, locale) })}`
                        : ""}
                    </p>
                  </div>
                  <Badge variant={r.status === "rewarded" ? "success" : "warning"}>
                    {labelOr(t, `statusValues.${r.status}`, r.status)}
                  </Badge>
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

function UserLedgerView({
  userId,
  api,
  refreshKey,
}: {
  userId: string;
  api: Pick<AdminRewardsApi, "userLedger">;
  refreshKey: number;
}) {
  const t = useTranslations("adminRewards.adjust");
  const locale = useLocale();
  const list = usePagedList<UserLedgerEntry, UserLedger>(
    `${userId}|${refreshKey}`,
    (cursor) => api.userLedger(userId, { cursor }),
  );
  return (
    <div className="flex flex-col gap-3" data-testid="user-ledger">
      <p className="type-label text-ctx-heading">
        {list.head ? t("balance", { count: list.head.balance }) : "…"}
      </p>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("emptyLedger")}
        render={(items) => (
          <ul className="flex flex-col gap-2">
            {items.map((e) => (
              <li key={e.id} className="type-body-sm text-ctx-body">
                {e.points >= 0 ? "+" : "−"}
                {Math.abs(e.points)} · {labelOr(t, `reasons.${e.reason}`, e.reason)} ·{" "}
                {formatDateTimeIst(e.createdAt, locale)}
                {e.note ? ` · ${e.note}` : ""}
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

function AdjustTab({ api }: { api: Pick<AdminRewardsApi, "adjust" | "userLedger"> }) {
  const t = useTranslations("adminRewards.adjust");
  const describe = useIdentityErrorMessage();
  const [user, setUser] = useState("");
  const [points, setPoints] = useState("");
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [looked, setLooked] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // One key per intended adjustment: a double click or retry replays instead of adding twice.
  const keyRef = useRef(newIdempotencyKey());

  const userOk = UUID_RE.test(user.trim());
  const pts = parseIntIn(points, -1_000_000, 1_000_000);
  const pointsOk = pts !== null && pts !== 0;
  const reasonOk = reason.trim().length >= 3;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!userOk || !pointsOk || !reasonOk || pts === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.adjust(
        { userId: user.trim(), points: pts, reason: reason.trim() },
        keyRef.current,
      );
      keyRef.current = newIdempotencyKey();
      setNotice(t("done", { balance: r.balance }));
      setLooked(user.trim());
      setRefreshKey((n) => n + 1);
      setPoints("");
      setReason("");
      setShown(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-col gap-3" data-testid="adjust-form">
        <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
        <p className="type-body-sm text-ctx-body">{t("body")}</p>
        <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t("user")}
            error={shown && !userOk ? t("problem.user") : undefined}
            required
          >
            {(p) => (
              <Input {...p} value={user} onChange={(e) => setUser(e.target.value)} />
            )}
          </Field>
          <Field
            label={t("points")}
            hint={t("pointsHint")}
            error={shown && !pointsOk ? t("problem.points") : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={points}
                onChange={(e) => setPoints(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("reason")}
            error={shown && !reasonOk ? t("problem.reason") : undefined}
            required
            className="sm:col-span-2"
          >
            {(p) => (
              <Textarea
                {...p}
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <Button
              type="submit"
              variant="primary-light"
              size="sm"
              loading={busy}
              loadingLabel={t("saving")}
            >
              {t("submit")}
            </Button>
            <Button
              type="button"
              variant="secondary-light"
              size="sm"
              disabled={!userOk}
              onClick={() => setLooked(user.trim())}
            >
              {t("lookup")}
            </Button>
          </div>
        </form>
        {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
        <SuccessNotice message={notice} />
      </Card>
      {looked ? (
        <UserLedgerView userId={looked} api={api} refreshKey={refreshKey} />
      ) : null}
    </div>
  );
}

/** /admin/rewards: tiers, loyalty config, referrals and signed adjustments (`rewards.manage`). */
export function RewardsAdmin({ api = adminRewardsApi }: { api?: Api }) {
  const t = useTranslations("adminRewards");
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <Tabs
        label={t("tabs.label")}
        tabs={[
          { key: "tiers", label: t("tabs.tiers"), render: () => <TiersTab api={api} /> },
          {
            key: "config",
            label: t("tabs.config"),
            render: () => <ConfigTab api={api} />,
          },
          {
            key: "referrals",
            label: t("tabs.referrals"),
            render: () => <ReferralsTab api={api} />,
          },
          {
            key: "adjust",
            label: t("tabs.adjust"),
            render: () => <AdjustTab api={api} />,
          },
        ]}
      />
    </div>
  );
}
