import { fallbackUuid, isApiError } from "@tredeva/shared";
import { useAuth } from "@tredeva/app-kit";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Badge, Body, Button, Card, ErrorState, H2, Loading, Row, Screen, TrustRow } from "../../components/ui";
import { InfoPanel, SuccessNote } from "../../components/account-ui";
import { PhoneVerifyCard } from "../../components/verify";
import { ScreenTitle, useAccountApi, useTA } from "../../hooks/use-account";
import { errorMessage, useQuery } from "../../hooks/use-customer";
import { space } from "../../lib/design";
import { formatMoney } from "../../lib/money";
import { CheckoutUnavailableError } from "../../lib/razorpay";
import { openSubscriptionCheckout } from "../../lib/subscription-checkout";
import { endsInsteadOfRenews, isCancellable, perMonthPaise, pollUntilPremium, yearlySavingPercent } from "../../lib/subscription-state";
import { IST } from "../../lib/time";
import type { MySubscription, Plan, SubscriptionStatus } from "../../lib/types-account";

const TONE: Record<SubscriptionStatus, "success" | "warning" | "error" | "neutral"> = {
  created: "neutral", authenticated: "warning", active: "success", pending: "warning", halted: "error", cancelled: "neutral", completed: "neutral", paused: "warning",
};
const PERK_KEYS = ["library", "mantras", "resume", "bookmarks", "cancel"] as const;
const fmtDate = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));

type Flow = { step: "idle" } | { step: "creating"; plan: string } | { step: "closed"; failure: string | null } | { step: "confirming" } | { step: "done" } | { step: "late" } | { step: "error"; error: unknown };

/**
 * Subscription: status, period end, cancel at cycle end (confirmed), the payments list, plus the plan picker and
 * subscription checkout when there is no membership yet (web /account/subscription + /premium).
 */
export default function Subscription() {
  const api = useAccountApi();
  const { t, locale } = useTA();
  const q = useQuery(() => Promise.all([api.subscriptions.me(), api.subscriptions.charges().catch(() => ({ items: [] as { id: string; amountPaise: number; status: string; paidAt: string | null }[] }))]), [api]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const title = <ScreenTitle title={t("subscription.pageTitle")} />;

  if (q.loading && !q.data) return <Screen>{title}<Loading label={t("subscription.loading")} /></Screen>;
  if (!q.data) return <Screen>{title}<ErrorState message={`${t("subscription.loadError")} ${errorMessage(t, q.error)}`} onRetry={q.reload} /></Screen>;
  const [me, charges] = q.data;
  const sub = me.subscription;
  const endDate = sub?.currentPeriodEnd ?? me.currentPeriodEnd ?? null;

  async function cancel() {
    if (!sub || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.subscriptions.cancel(sub.id, true);
      q.reload();
      setConfirming(false);
      setNotice(t("subscription.cancel.done"));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!sub && me.source !== "grant") {
    return (
      <Screen>
        {title}
        <Card>
          <H2>{t("subscription.none.title")}</H2>
          <Body>{t("subscription.none.body")}</Body>
        </Card>
        <Plans onChanged={q.reload} />
      </Screen>
    );
  }

  return (
    <Screen>
      {title}
      <Body muted small>{t("subscription.lead")}</Body>
      <SuccessNote message={notice} />
      <Card>
        <Row wrap>
          <View style={{ flex: 1 }}><H2>{t("subscription.title")}</H2></View>
          {sub ? <Badge title={t(`subscription.status.${sub.status}`)} tone={TONE[sub.status]} /> : <Badge title={t("subscription.grant.badge")} tone="success" />}
        </Row>
        {me.source === "grant" && !sub ? <Body>{endDate ? t("subscription.grant.until", { date: fmtDate(endDate, locale) }) : t("subscription.grant.body")}</Body> : null}
        {sub ? (
          <>
            <Row><View style={{ flex: 1 }}><Body muted>{t("subscription.plan")}</Body></View><Body>{(() => { const k = `subscription.plans.${sub.planCode}`; const v = t(k); return v === k ? sub.planCode : v; })()}</Body></Row>
            {endDate ? <Row><View style={{ flex: 1 }}><Body muted>{endsInsteadOfRenews(sub) ? t("subscription.endsOn") : t("subscription.renewsOn")}</Body></View><Body>{fmtDate(endDate, locale)}</Body></Row> : null}
          </>
        ) : null}
        {sub?.cancelAtCycleEnd ? <InfoPanel tone="warning"><Body small>{t("subscription.cancel.scheduled", { date: endDate ? fmtDate(endDate, locale) : "" })}</Body></InfoPanel> : null}
        {sub?.status === "halted" ? <InfoPanel tone="error"><Body small>{t("subscription.haltedNote")}</Body></InfoPanel> : null}
        {error ? <ErrorState message={errorMessage(t, error)} /> : null}
        {isCancellable(sub) ? (
          confirming ? (
            <InfoPanel>
              <Body bold>{t("subscription.cancel.confirmTitle")}</Body>
              <Body small>{t("subscription.cancel.confirmBody", { date: endDate ? fmtDate(endDate, locale) : "" })}</Body>
              <Button variant="danger" title={busy ? t("subscription.cancel.working") : t("subscription.cancel.confirm")} busy={busy} onPress={() => void cancel()} />
              <Button variant="secondary" title={t("subscription.cancel.keep")} disabled={busy} onPress={() => setConfirming(false)} />
            </InfoPanel>
          ) : (
            <Button variant="secondary" title={t("subscription.cancel.cta")} onPress={() => setConfirming(true)} />
          )
        ) : null}
      </Card>

      <Card>
        <H2>{t("subscription.charges.title")}</H2>
        {charges.items.length === 0 ? <Body small muted>{t("subscription.charges.empty")}</Body> : charges.items.map((c) => (
          <Row key={c.id}>
            <View style={{ flex: 1 }}><Body small>{c.paidAt ? fmtDate(c.paidAt, locale) : t("subscription.charges.pending")}</Body></View>
            <Body small>{formatMoney(c.amountPaise)}</Body>
            <Badge title={(() => { const k = `subscription.charges.status.${c.status}`; const v = t(k); return v === k ? c.status : v; })()} tone={c.status === "captured" ? "success" : c.status === "failed" ? "error" : "neutral"} />
          </Row>
        ))}
        <Body small muted>{t("subscription.charges.note")}</Body>
      </Card>
    </Screen>
  );
}

/** Plans and Razorpay subscription checkout. The checkout callback is only a hint: success is confirmed by polling. */
function Plans({ onChanged }: { onChanged: () => void }) {
  const api = useAccountApi();
  const { t } = useTA();
  const { me, status } = useAuth();
  const plansQ = useQuery(() => api.subscriptions.plans(), [api]);
  const [flow, setFlow] = useState<Flow>({ step: "idle" });
  const attempt = useRef<{ plan: string; key: string } | null>(null);
  const aborted = useRef({ aborted: false });
  useEffect(() => { const s = aborted.current; return () => { s.aborted = true; }; }, []);

  const list: Plan[] = plansQ.data ?? [];
  const monthly = list.find((p) => p.period === "monthly");
  const yearly = list.find((p) => p.period === "yearly");
  const saving = monthly && yearly ? yearlySavingPercent(monthly.amountPaise, yearly.amountPaise) : 0;
  const working = flow.step === "creating" || flow.step === "confirming";
  const needsPhone = status === "authenticated" && me !== null && !me.phoneVerified;

  async function subscribe(planCode: string) {
    if (working) return;
    setFlow({ step: "creating", plan: planCode });
    // One Idempotency-Key per attempt at a plan: a retry reuses it, a failure starts a new attempt.
    if (attempt.current?.plan !== planCode) attempt.current = { plan: planCode, key: fallbackUuid() };
    try {
      const created = await api.subscriptions.subscribe(planCode, attempt.current.key);
      const outcome = await openSubscriptionCheckout({
        key: created.keyId, subscription_id: created.providerSubscriptionId, name: "Tredeva Puja", description: t("premium.checkoutDescription"),
        prefill: { name: me?.displayName ?? undefined, email: me?.email ?? undefined, contact: me?.phone ?? undefined }, theme: { color: "#1b1464" },
      });
      if (outcome.kind === "closed") return setFlow({ step: "closed", failure: outcome.failure });
      setFlow({ step: "confirming" });
      if (outcome.payment) await api.subscriptions.verify(created.subscriptionId, outcome.payment).catch(() => undefined);
      const done = await pollUntilPremium({ me: () => api.subscriptions.me(), signal: aborted.current });
      if (done.kind === "premium") { setFlow({ step: "done" }); onChanged(); } else if (done.kind === "timeout") setFlow({ step: "late" });
    } catch (error) {
      attempt.current = null;
      setFlow({ step: "error", error });
    }
  }

  return (
    <View style={{ gap: space.md }}>
      <TrustRow items={PERK_KEYS.map((k) => t(`premium.perks.${k}`))} />
      {flow.step === "confirming" ? <InfoPanel tone="warning"><Body small>{t("premium.flow.confirming")}</Body></InfoPanel> : null}
      {flow.step === "done" ? <SuccessNote message={t("premium.flow.done")} /> : null}
      {flow.step === "late" ? <InfoPanel tone="warning"><Body small>{t("premium.flow.late")}</Body></InfoPanel> : null}
      {flow.step === "closed" ? <InfoPanel tone="warning"><Body small>{flow.failure ? t("premium.flow.failed", { reason: flow.failure }) : t("premium.flow.closed")}</Body></InfoPanel> : null}
      {flow.step === "error" ? <ErrorState message={flow.error instanceof CheckoutUnavailableError ? t("ma.sub.unavailable") : errorMessage(t, flow.error)} /> : null}
      {flow.step === "error" && isApiError(flow.error) && flow.error.code === "SUBSCRIPTION_EXISTS" ? <Body small muted>{t("premium.flow.manage")}</Body> : null}
      {needsPhone ? <><Body bold>{t("premium.phone.title")}</Body><Body small muted>{t("premium.phone.description")}</Body><PhoneVerifyCard /></> : null}
      {plansQ.loading && !plansQ.data ? <Loading /> : list.length === 0 ? <Body>{t("premium.noPlans")}</Body> : (
        <>
          <H2>{t("ma.sub.plans")}</H2>
          {[monthly, yearly].map((plan) => plan ? (
            <Card key={plan.code}>
              <Row wrap>
                <View style={{ flex: 1 }}><Body bold>{t(plan.period === "yearly" ? "premium.plan.yearly" : "premium.plan.monthly")}</Body></View>
                {plan.period === "yearly" && saving > 0 ? <Badge title={t("premium.plan.save", { percent: saving })} tone="success" /> : null}
              </Row>
              <Body bold>{formatMoney(plan.amountPaise)} {t(plan.period === "yearly" ? "premium.plan.perYear" : "premium.plan.perMonth")}</Body>
              <Body small muted>{plan.period === "yearly" ? t("premium.plan.perMonthEquivalent", { price: formatMoney(perMonthPaise("yearly", plan.amountPaise)) }) : t("premium.plan.cancelAnytime")}</Body>
              <Button variant={plan.period === "yearly" ? "primary" : "secondary"} title={flow.step === "creating" && flow.plan === plan.code ? t("premium.plan.starting") : t("premium.plan.choose")} busy={flow.step === "creating" && flow.plan === plan.code} disabled={working || needsPhone || status !== "authenticated"} onPress={() => void subscribe(plan.code)} />
            </Card>
          ) : null)}
          <Body small muted>{t("premium.fineprint")}</Body>
        </>
      )}
    </View>
  );
}
