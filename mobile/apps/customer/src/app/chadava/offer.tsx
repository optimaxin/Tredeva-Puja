import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { isApiError } from "@tredeva/shared";
import { Body, Button, Card, Empty, ErrorState, Field, H1, H2, Loading, Row, Screen } from "../../components/ui";
import { RequireVerified } from "../../components/discover";
import { SankalpFields } from "../../components/sankalp-fields";
import { errorMessage, useApi, useT } from "../../hooks/use-customer";
import { space, useDesign } from "../../lib/design";
import { createIdempotencyKeys } from "../../lib/idempotency";
import { formatMoney } from "../../lib/money";
import { href } from "../../lib/nav";
import { openCheckout } from "../../lib/razorpay";
import { payChadawa, SCOPE_PAY, SCOPE_QUOTE } from "../../lib/split-pay";
import {
  checkCustomAmount, cleanNames, filterTempleChoices, isConsistentQuote, offeringAmount, pickName, quoteFromError, serializeNames,
  TEMPLE_SEARCH_THRESHOLD, templeName,
} from "../../lib/temple-logic";
import { formatCountdown, secondsUntil } from "../../lib/time";
import type { ChadawaQuote, ChadawaView, Offering, TempleSummary } from "../../lib/types-discover";
import { useAllTemples } from "../../hooks/use-temples";

const BRAND = "Tredeva Puja";
type Step = "temple" | "offering" | "sankalp" | "quote" | "success";
const STEPS = ["temple", "offering", "sankalp", "quote"] as const satisfies readonly Step[];

type Loaded<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: unknown };
type QuoteState = { status: "idle" } | { status: "loading" } | { status: "ready"; quote: ChadawaQuote } | { status: "error"; error: unknown };
type PayState =
  | { status: "idle" } | { status: "working" } | { status: "closed"; failure: string | null }
  | { status: "confirming"; reference: string } | { status: "refunded" } | { status: "unavailable" } | { status: "error"; error: unknown };

const code = (e: unknown) => (isApiError(e) ? e.code : undefined);

export default function OfferScreen() {
  return (
    <RequireVerified>
      <OfferFlow />
    </RequireVerified>
  );
}

/**
 * The chadava checkout: choose a temple, an offering (and a custom amount inside its limits), optional sankalp names,
 * then the quote with the offering and the convenience fee as separate lines, then Razorpay and the signature check
 * (web ChadawaCheckout). A link from a temple page (?temple=&offering=) skips the choices already made.
 */
function OfferFlow() {
  const params = useLocalSearchParams<{ temple?: string; offering?: string }>();
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const { c } = useDesign();
  const keys = useMemo(() => createIdempotencyKeys(), []);
  const templesQ = useAllTemples();

  const [step, setStep] = useState<Step>("temple");
  const [temple, setTemple] = useState<TempleSummary | null>(null);
  const [offerings, setOfferings] = useState<Loaded<Offering[]>>({ status: "loading" });
  const [offering, setOffering] = useState<Offering | null>(null);
  const [amountText, setAmountText] = useState("");
  const [names, setNames] = useState<string[]>([""]);
  const [filter, setFilter] = useState("");
  const [quote, setQuote] = useState<QuoteState>({ status: "idle" });
  const [pay, setPay] = useState<PayState>({ status: "idle" });
  const [paid, setPaid] = useState<ChadawaView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);
  const preselected = useRef(false);

  const chooseTemple = useCallback((next: TempleSummary, wantedOfferingId?: string) => {
    setTemple(next);
    setOffering(null);
    setAmountText("");
    setQuote({ status: "idle" });
    setOfferings({ status: "loading" });
    setStep("offering");
    api.discover.temples.offerings(next.slug).then(
      (items) => {
        setOfferings({ status: "ready", data: items });
        const wanted = items.find((o) => o.id === wantedOfferingId);
        if (wanted) setOffering(wanted);
      },
      (error: unknown) => setOfferings({ status: "error", error }),
    );
  }, [api]);

  // A link from a temple page skips the choices already made, once, when the temples arrive.
  useEffect(() => {
    if (preselected.current || !templesQ.data || !params.temple) return;
    preselected.current = true;
    const found = templesQ.data.find((x) => x.slug === params.temple);
    if (found) chooseTemple(found, params.offering);
  }, [templesQ.data, params.temple, params.offering, chooseTemple]);

  const amountPaise = offering ? offeringAmount(offering, amountText) : null;
  const amountCheck = offering && offering.amountPaise === null && amountText !== "" ? checkCustomAmount(amountText, offering) : null;

  const fetchQuote = useCallback((fresh: boolean) => {
    if (!temple || !offering || amountPaise === null) return;
    const input = {
      templeId: temple.id,
      offeringId: offering.id,
      ...(offering.amountPaise === null ? { amountPaise } : {}),
      sankalpNames: serializeNames(names),
    };
    // A new quote after expiry needs a new key: the old key would replay the expired one.
    if (fresh) keys.rotate(SCOPE_QUOTE);
    setQuote({ status: "loading" });
    setPay({ status: "idle" });
    api.discover.temples.quote(input, keys.keyFor(SCOPE_QUOTE, input)).then(
      (q) => setQuote({ status: "ready", quote: q }),
      (error: unknown) => setQuote({ status: "error", error }),
    );
  }, [api, keys, temple, offering, amountPaise, names]);

  const [now, setNow] = useState(() => new Date());
  const ticking = step === "quote" && quote.status === "ready";
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  const left = quote.status === "ready" ? secondsUntil(quote.quote.expiresAt, now) : 0;
  const consistent = quote.status === "ready" && isConsistentQuote(quote.quote);
  const payable = quote.status === "ready" && consistent && left > 0;

  async function startPay() {
    if (inFlight.current || quote.status !== "ready" || !temple) return;
    inFlight.current = true;
    setPay({ status: "working" });
    try {
      const result = await payChadawa({ api: api.discover.temples, keys, checkout: openCheckout, brandName: BRAND, themeColor: c.action }, quote.quote, BRAND);
      if (result.kind === "paid") {
        setPaid(result.view);
        setStep("success");
        return setPay({ status: "idle" });
      }
      if (result.kind === "closed") return setPay({ status: "closed", failure: result.failure });
      if (result.kind === "confirming") return setPay({ status: "confirming", reference: result.order.reference });
      if (result.kind === "unavailable") return setPay({ status: "unavailable" });
      if (result.kind === "refunded") return setPay({ status: "refunded" });
      if (code(result.error) === "QUOTE_EXPIRED") {
        setNotice(t("chadawa.flow.quoteExpiredRefreshed"));
        keys.rotate(SCOPE_PAY);
        // The API already made the new quote (details.quote); only ask again if it did not send it.
        const fresh = quoteFromError(result.error);
        if (fresh) {
          setQuote({ status: "ready", quote: fresh });
          setPay({ status: "idle" });
        } else fetchQuote(true);
        return;
      }
      setPay({ status: "error", error: result.error });
    } finally {
      inFlight.current = false;
    }
  }

  const visibleTemples = useMemo(() => filterTempleChoices(templesQ.data ?? [], filter), [templesQ.data, filter]);
  const label = temple ? templeName(temple, locale) : "";
  const working = pay.status === "working";
  const chooseAnother = () => { setTemple(null); setStep("temple"); templesQ.reload(); };

  if (step === "success" && paid) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t("chadawa.flow.title") }} />
        <H1>{t("chadawa.success.title")}</H1>
        <Body>{t("chadawa.success.lead")}</Body>
        <Card>
          <Body bold>{pickName(paid.offering.name, paid.offering.nameHi, locale)}</Body>
          <Body small muted>{templeName(paid.temple, locale)}</Body>
          <Body small>{t("chadawa.view.offeringAmount")}: {formatMoney(paid.offeringPaise)}</Body>
          <Body small>{t("chadawa.view.fee")}: {formatMoney(paid.feePaise)}</Body>
          <Body bold>{t("chadawa.view.total")}: {formatMoney(paid.totalPaise)}</Body>
          <Body small muted>{t("chadawa.success.reference", { reference: paid.reference })}</Body>
        </Card>
        <Button title={t("chadawa.success.viewOffering")} onPress={() => router.replace(href(`/account/offerings/${paid.id}`))} />
        <Button variant="secondary" title={t("chadawa.success.again")} onPress={() => { setPaid(null); setTemple(null); setOffering(null); setNames([""]); setQuote({ status: "idle" }); setStep("temple"); keys.reset(); }} />
      </Screen>
    );
  }

  const index = STEPS.indexOf(step === "success" ? "quote" : step);
  return (
    <Screen>
      <Stack.Screen options={{ title: t("chadawa.flow.title") }} />
      <Body bold>{t("chadawa.flow.stepLabel", { current: index + 1, total: STEPS.length })} · {t(`chadawa.flow.steps.${step === "success" ? "quote" : step}`)}</Body>

      {step === "temple" ? (
        <View style={{ gap: space.md }}>
          <H2>{t("chadawa.flow.temple.title")}</H2>
          {templesQ.loading ? <Loading label={t("chadawa.flow.loading")} /> : null}
          {templesQ.error ? <ErrorState message={`${t("chadawa.flow.temple.loadError")} ${errorMessage(t, templesQ.error)}`} onRetry={templesQ.reload} /> : null}
          {templesQ.data && templesQ.data.length === 0 ? <Empty title={t("chadawa.flow.temple.none")} /> : null}
          {(templesQ.data?.length ?? 0) > TEMPLE_SEARCH_THRESHOLD ? <Field label={t("chadawa.flow.temple.search")} value={filter} onChangeText={setFilter} autoCorrect={false} /> : null}
          {visibleTemples.map((x) => (
            <Card key={x.id} onPress={() => setTemple(x)} style={temple?.id === x.id ? { borderColor: c.action, borderWidth: 2 } : undefined} label={templeName(x, locale)}>
              <Body bold>{templeName(x, locale)}</Body>
              <Body small muted>{[x.city, x.state].filter(Boolean).join(", ")}</Body>
            </Card>
          ))}
        </View>
      ) : null}

      {step === "offering" && temple ? (
        <View style={{ gap: space.md }}>
          <H2>{t("chadawa.flow.offering.title")}</H2>
          <Body small muted>{t("chadawa.flow.offering.lead", { temple: label })}</Body>
          {offerings.status === "loading" ? <Loading label={t("chadawa.flow.loading")} /> : null}
          {offerings.status === "error" ? <ErrorState message={errorMessage(t, offerings.error)} onRetry={() => chooseTemple(temple, offering?.id)} /> : null}
          {offerings.status === "ready" && offerings.data.length === 0 ? <Empty title={t("chadawa.flow.offering.none")} /> : null}
          {offerings.status === "ready" ? offerings.data.map((o) => (
            <Card key={o.id} onPress={() => { setOffering(o); setAmountText(""); setQuote({ status: "idle" }); }} style={offering?.id === o.id ? { borderColor: c.action, borderWidth: 2 } : undefined} label={pickName(o.name, o.nameHi, locale)}>
              <Row>
                <View style={{ flex: 1 }}><Body bold>{pickName(o.name, o.nameHi, locale)}</Body></View>
                <Body bold>{o.amountPaise !== null ? formatMoney(o.amountPaise) : t("chadawa.flow.offering.customTag")}</Body>
              </Row>
              {pickName(o.description ?? "", o.descriptionHi, locale) ? <Body small muted>{pickName(o.description ?? "", o.descriptionHi, locale)}</Body> : null}
            </Card>
          )) : null}
          {offering && offering.amountPaise === null ? (
            <View style={{ gap: space.xs }}>
              <Field label={t("chadawa.flow.offering.amountLabel")} keyboardType="decimal-pad" autoComplete="off" value={amountText} onChangeText={(v) => { setAmountText(v); setQuote({ status: "idle" }); }} />
              <Body small muted>{t("chadawa.flow.offering.amountHint", { min: formatMoney(offering.minPaise), max: formatMoney(offering.maxPaise) })}</Body>
              {amountCheck && !amountCheck.ok ? <Body small bold>{t(`chadawa.flow.offering.problem.${amountCheck.problem}`, { min: formatMoney(offering.minPaise), max: formatMoney(offering.maxPaise) })}</Body> : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {step === "sankalp" ? <SankalpFields names={names} onChange={setNames} /> : null}

      {step === "quote" && temple && offering ? (
        <View style={{ gap: space.md }}>
          <H2>{t("chadawa.flow.quote.title")}</H2>
          <Body small muted>{t("chadawa.flow.quote.lead")}</Body>
          {notice ? <Body small bold>{notice}</Body> : null}
          {quote.status === "loading" ? <Loading label={t("chadawa.flow.quote.loading")} /> : null}
          {quote.status === "error" ? (
            <View style={{ gap: space.sm }}>
              <ErrorState message={errorMessage(t, quote.error)} onRetry={() => fetchQuote(true)} />
              {code(quote.error) === "TEMPLE_NOT_BOOKABLE" ? <Button variant="secondary" title={t("chadawa.flow.quote.chooseAnother")} onPress={chooseAnother} /> : null}
              {code(quote.error) === "OFFERING_AMOUNT_INVALID" ? <Button variant="secondary" title={t("chadawa.flow.quote.changeAmount")} onPress={() => setStep("offering")} /> : null}
            </View>
          ) : null}
          {quote.status === "ready" ? (
            <>
              <Card>
                <Body small><Body small bold>{t("chadawa.flow.quote.forTemple")}</Body> {label}</Body>
                <Body small><Body small bold>{t("chadawa.flow.quote.forOffering")}</Body> {pickName(offering.name, offering.nameHi, locale)}</Body>
                {cleanNames(names).length > 0 ? <Body small><Body small bold>{t("chadawa.flow.quote.forNames")}</Body> {cleanNames(names).join(", ")}</Body> : null}
              </Card>
              <Card>
                <Row>
                  <View style={{ flex: 1 }}><Body>{t("chadawa.quote.offeringLine", { temple: label })}</Body></View>
                  <Body>{formatMoney(quote.quote.offeringPaise)}</Body>
                </Row>
                <Row>
                  <View style={{ flex: 1 }}><Body>{t("chadawa.quote.feeLine")}</Body></View>
                  <Body>{formatMoney(quote.quote.feePaise)}</Body>
                </Row>
                {quote.quote.feeGstPaise > 0 ? <Body small muted>{t("chadawa.quote.feeGst", { gst: formatMoney(quote.quote.feeGstPaise) })}</Body> : null}
                <Row>
                  <View style={{ flex: 1 }}><Body bold>{t("chadawa.quote.total")}</Body></View>
                  <Body bold>{formatMoney(quote.quote.totalPaise)}</Body>
                </Row>
                <Body small muted>{t("chadawa.quote.principle")}</Body>
                {!consistent ? <Body small bold>{t("chadawa.quote.inconsistent")}</Body> : null}
                {left === 0 ? (
                  <View style={{ gap: space.sm }}>
                    <Body small bold>{t("chadawa.quote.expired")}</Body>
                    <Button variant="secondary" title={t("chadawa.quote.refresh")} onPress={() => fetchQuote(true)} />
                  </View>
                ) : (
                  <Body small muted>{t("chadawa.quote.expiresIn", { time: formatCountdown(left) })}</Body>
                )}
              </Card>
              <Body small muted>{t("chadawa.flow.quote.secure")}</Body>
            </>
          ) : null}

          {pay.status === "closed" ? <Body small>{pay.failure ? t("chadawa.flow.pay.failed", { reason: pay.failure }) : t("chadawa.flow.pay.closed")}</Body> : null}
          {pay.status === "confirming" ? (
            <Card>
              <Body bold>{t("chadawa.flow.pay.confirmingTitle")}</Body>
              <Body small>{t("chadawa.flow.pay.confirmingBody", { reference: pay.reference })}</Body>
              <Button variant="secondary" title={t("chadawa.flow.pay.viewOfferings")} onPress={() => router.replace(href("/account/offerings"))} />
            </Card>
          ) : null}
          {pay.status === "refunded" ? (
            <Card>
              <Body bold>{t("chadawa.flow.pay.refundedTitle")}</Body>
              <Body small>{t("chadawa.flow.pay.refundedBody")}</Body>
            </Card>
          ) : null}
          {pay.status === "unavailable" ? (
            <Card>
              <Body bold>{t("m.pay.unavailableTitle")}</Body>
              <Body small>{t("m.pay.unavailableBody")}</Body>
            </Card>
          ) : null}
          {pay.status === "error" ? (
            <View style={{ gap: space.sm }}>
              <ErrorState message={errorMessage(t, pay.error)} />
              {code(pay.error) === "TEMPLE_NOT_BOOKABLE" ? <Button variant="secondary" title={t("chadawa.flow.quote.chooseAnother")} onPress={chooseAnother} /> : null}
            </View>
          ) : null}
        </View>
      ) : null}

      <Row>
        <View style={{ flex: 1 }}>
          <Button
            variant="secondary"
            title={t("chadawa.flow.back")}
            disabled={step === "temple" || working}
            onPress={() => {
              setNotice(null);
              setPay({ status: "idle" });
              setStep(STEPS[Math.max(0, (STEPS as readonly Step[]).indexOf(step) - 1)]!);
            }}
          />
        </View>
        <View style={{ flex: 1 }}>
          {step === "quote" ? (
            <Button
              title={t("chadawa.flow.pay.button", { total: quote.status === "ready" ? formatMoney(quote.quote.totalPaise) : "" }).trim()}
              busy={working}
              disabled={!payable || pay.status === "confirming" || pay.status === "refunded"}
              onPress={() => void startPay()}
            />
          ) : (
            <Button
              title={step === "sankalp" ? t("chadawa.flow.toQuote") : t("chadawa.flow.continue")}
              disabled={(step === "temple" && !temple) || (step === "offering" && (!offering || amountPaise === null))}
              onPress={() => {
                if (step === "temple" && temple) chooseTemple(temple);
                else if (step === "offering") setStep("sankalp");
                else if (step === "sankalp") {
                  setStep("quote");
                  setNotice(null);
                  fetchQuote(false);
                }
              }}
            />
          )}
        </View>
      </Row>
    </Screen>
  );
}
