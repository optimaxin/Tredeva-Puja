import { Ionicons } from "@expo/vector-icons";
import { Stack, useRouter } from "expo-router";
import { useAuth } from "@tredeva/app-kit";
import { isApiError } from "@tredeva/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { Body, Button, Card, Display, ErrorState, Loading, Screen } from "../components/ui";
import { PhoneVerifyCard } from "../components/verify";
import { errorMessage, useApi, useQuery, useT } from "../hooks/use-customer";
import { space, useDesign } from "../lib/design";
import { createIdempotencyKeys } from "../lib/idempotency";
import { formatMoney } from "../lib/money";
import { href } from "../lib/nav";
import { CheckoutUnavailableError } from "../lib/razorpay";
import { defaultCheckoutOpener, perMonthPaise, pollUntilPremium, startSubscription, yearlySavingPercent } from "../lib/premium-logic";
import type { Plan } from "../lib/types-discover";

const BRAND = "Tredeva Puja";
const PERK_KEYS = ["library", "mantras", "resume", "bookmarks", "cancel"] as const;
type Flow =
  | { step: "idle" } | { step: "creating"; plan: string } | { step: "closed"; failure: string | null } | { step: "confirming" }
  | { step: "done" } | { step: "late" } | { step: "unavailable" } | { step: "error"; error: unknown };

/**
 * /premium: perks, the plans and checkout. Razorpay opens in subscription mode with the subscription id from
 * POST /subscriptions; the sheet's success callback is only a hint, so the screen polls GET /subscriptions/me until the
 * webhook has made the viewer premium (web PremiumView).
 */
export default function Premium() {
  const api = useApi();
  const router = useRouter();
  const { status, me } = useAuth();
  const { t, locale } = useT();
  const { c, f, type } = useDesign();
  const authenticated = status === "authenticated";
  const plansQ = useQuery(() => api.discover.subscriptions.plans(), [api]);
  const mineQ = useQuery(() => api.discover.subscriptions.me(), [api, status], authenticated);
  const [mine, setMine] = useState<{ premium: boolean } | null>(null);
  useEffect(() => { if (mineQ.data) setMine(mineQ.data); }, [mineQ.data]);
  const [flow, setFlow] = useState<Flow>({ step: "idle" });
  const aborted = useRef({ aborted: false });
  useEffect(() => { const s = aborted.current; return () => { s.aborted = true; }; }, []);
  // One Idempotency-Key per attempt at a plan: a retry reuses it, a failure starts a new attempt.
  const keys = useMemo(() => createIdempotencyKeys(), []);
  const opener = useMemo(() => defaultCheckoutOpener(), []);

  const plans: Plan[] = plansQ.data ?? [];
  const monthly = plans.find((p) => p.period === "monthly");
  const yearly = plans.find((p) => p.period === "yearly");
  const saving = monthly && yearly ? yearlySavingPercent(monthly.amountPaise, yearly.amountPaise) : 0;
  const working = flow.step === "creating" || flow.step === "confirming";
  const isPremium = mine?.premium === true;
  const needsPhone = authenticated && me !== null && !me.phoneVerified && !isPremium;

  async function subscribe(planCode: string) {
    if (working) return;
    setFlow({ step: "creating", plan: planCode });
    try {
      const result = await startSubscription({
        api: api.discover.subscriptions,
        checkout: opener,
        planCode,
        idempotencyKey: keys.keyFor("subscribe", planCode),
        brandName: BRAND,
        description: t("premium.checkoutDescription"),
        themeColor: c.action,
        prefill: { name: me?.displayName ?? undefined, email: me?.email ?? undefined, contact: me?.phone ?? undefined },
      });
      if (result.kind === "closed") return setFlow({ step: "closed", failure: result.failure });
      setFlow({ step: "confirming" });
      const outcome = await pollUntilPremium({ me: () => api.discover.subscriptions.me(), signal: aborted.current });
      if (outcome.kind === "premium") {
        setMine(outcome.me);
        setFlow({ step: "done" });
      } else if (outcome.kind === "timeout") setFlow({ step: "late" });
    } catch (error) {
      keys.rotate("subscribe");
      if (error instanceof CheckoutUnavailableError) return setFlow({ step: "unavailable" });
      setFlow({ step: "error", error });
    }
  }

  const manage = () => router.push(href("/account/subscription"));
  return (
    <Screen>
      <Stack.Screen options={{ title: t("premium.hero.crumb") }} />
      <View style={{ gap: space.sm }}>
        <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{t("premium.hero.eyebrow")}</Text>
        <Display>{t("premium.hero.title")}</Display>
        <Body muted>{t("premium.hero.lead")}</Body>
      </View>
      <View style={{ gap: space.sm }} accessibilityLabel={t("premium.perksLabel")}>
        {PERK_KEYS.map((k) => (
          <View key={k} style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-start" }}>
            <Ionicons name="checkmark-circle" size={20} color={c.success} style={{ marginTop: 3 }} />
            <View style={{ flex: 1 }}><Body>{t(`premium.perks.${k}`)}</Body></View>
          </View>
        ))}
      </View>

      {flow.step === "confirming" ? <Card><Body>{t("premium.flow.confirming")}</Body></Card> : null}
      {flow.step === "done" || (isPremium && flow.step === "idle") ? (
        <Card>
          <Body>{flow.step === "done" ? t("premium.flow.done") : t("premium.flow.alreadyPremium")}</Body>
          <Button title={t("premium.flow.watch")} onPress={() => router.push(href("/library"))} />
          <Button variant="secondary" title={t("premium.flow.manage")} onPress={manage} />
        </Card>
      ) : null}
      {flow.step === "late" ? (
        <Card>
          <Body small>{t("premium.flow.late")}</Body>
          <Button variant="secondary" title={t("premium.flow.manage")} onPress={manage} />
        </Card>
      ) : null}
      {flow.step === "closed" ? <Body small>{flow.failure ? t("premium.flow.failed", { reason: flow.failure }) : t("premium.flow.closed")}</Body> : null}
      {flow.step === "unavailable" ? (
        <Card>
          <Body bold>{t("m.pay.unavailableTitle")}</Body>
          <Body small>{t("m.pay.unavailableBody")}</Body>
        </Card>
      ) : null}
      {flow.step === "error" ? (
        <View style={{ gap: space.sm }}>
          <ErrorState message={errorMessage(t, flow.error)} />
          {isApiError(flow.error) && flow.error.code === "SUBSCRIPTION_EXISTS" ? <Button variant="secondary" title={t("premium.flow.manage")} onPress={manage} /> : null}
        </View>
      ) : null}

      {/* POST /subscriptions needs a verified phone: collect it here instead of failing at checkout. */}
      {needsPhone ? <PhoneVerifyCard /> : null}

      {plansQ.loading ? <Loading /> : null}
      {plansQ.error ? <ErrorState message={errorMessage(t, plansQ.error)} onRetry={plansQ.reload} /> : null}
      {plansQ.data && plans.length === 0 ? <Body>{t("premium.noPlans")}</Body> : null}
      {[monthly, yearly].map((plan) =>
        plan ? (
          <Card key={plan.code} style={plan.period === "yearly" ? { borderColor: c.action, borderWidth: 2 } : undefined}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.md }}>
              <Body bold>{t(`premium.plan.${plan.period}`)}</Body>
              {plan.period === "yearly" && saving > 0 ? <Body small bold>{t("premium.plan.save", { percent: saving })}</Body> : null}
            </View>
            <Text style={[type("price"), { color: c.text }]}>{formatMoney(plan.amountPaise)} <Text style={[type("caption"), { color: c.textMuted }]}>{t(plan.period === "yearly" ? "premium.plan.perYear" : "premium.plan.perMonth")}</Text></Text>
            {plan.period === "yearly" ? <Body small muted>{t("premium.plan.perMonthEquivalent", { price: formatMoney(perMonthPaise(plan.period, plan.amountPaise)) })}</Body> : <Body small muted>{t("premium.plan.cancelAnytime")}</Body>}
            <Button
              title={!authenticated ? t("premium.plan.signIn") : flow.step === "creating" && flow.plan === plan.code ? t("premium.plan.starting") : t("premium.plan.choose")}
              busy={flow.step === "creating" && flow.plan === plan.code}
              disabled={authenticated && (working || isPremium || needsPhone)}
              reason={needsPhone ? t("m.premium.verifyPhone") : undefined}
              onPress={() => (authenticated ? void subscribe(plan.code) : router.push({ pathname: "/sign-in", params: { mode: "signin" } }))}
            />
          </Card>
        ) : null,
      )}
      <Body small muted>{t("premium.fineprint")}</Body>
    </Screen>
  );
}
