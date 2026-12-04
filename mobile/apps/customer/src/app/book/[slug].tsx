import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { spacing } from "@tredeva/shared";
import { Body, Button, Card, Chip, Empty, ErrorState, Field, H1, Loading, Row, Screen } from "../../components/ui";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { useCheckout, useQuote, useSlots } from "../../hooks/use-booking-flow";
import {
  applyChange, DETAIL_LIMITS, emptyDraft, isStepComplete, nextStep, previousStep, stepsFor, validateDetails,
  BOOKING_LANGUAGES, type BookingDraft, type StepKey,
} from "../../lib/booking-draft";
import { bookableModes, pick } from "../../lib/format";
import { formatBps, formatMoney } from "../../lib/money";
import { formatDateKey, formatDateTimeIst, formatTimeIst, formatCountdown, secondsUntil, upcomingDates } from "../../lib/time";
import type { Address, PujaDetail } from "../../lib/types";

const BRAND = "Tredeva Puja";

export default function BookScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const { status } = useAuth();
  const router = useRouter();
  const { t, locale } = useT();
  const q = useQuery(() => api.catalog.puja(String(slug)), [api, slug]);

  if (status !== "authenticated") {
    return (
      <Screen>
        <Body>{t("m.book.signInFirst")}</Body>
        <Button title={t("auth.signIn")} onPress={() => router.push("/sign-in")} />
      </Screen>
    );
  }
  if (q.loading) return <Screen><Loading /></Screen>;
  if (q.error || !q.data || "redirectTo" in q.data) return <Screen><ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /></Screen>;
  return <Wizard puja={q.data} initialLanguage={locale} />;
}

function Wizard({ puja, initialLanguage }: { puja: PujaDetail; initialLanguage: "en" | "hi" }) {
  const router = useRouter();
  const theme = useTheme();
  const { t, locale } = useT();
  const modes = bookableModes(puja);
  const [draft, setDraft] = useState<BookingDraft>(() => emptyDraft(initialLanguage));
  const [step, setStep] = useState<StepKey>("mode");
  const steps = stepsFor(draft.mode);
  const change = (patch: Partial<BookingDraft>) => setDraft((d) => applyChange(d, patch));
  const checkout = useCheckout(puja.id, BRAND, theme.primary);
  const name = pick(locale, puja.nameEn, puja.nameHi);

  // Leave the wizard for the booking once it is paid / being confirmed / waiting for payment.
  const result = checkout.result;
  useEffect(() => {
    if (!result) return;
    if ((result.kind === "paid" || result.kind === "confirming" || result.kind === "refund-started" || result.kind === "checkout-unavailable") && result.booking) {
      router.replace(`/bookings/${result.booking.id}` as never);
    }
  }, [result, router]);

  return (
    <Screen>
      <Stack.Screen options={{ title: t("booking.flow.title", { puja: name }) }} />
      <Body muted small>{t("booking.flow.stepLabel", { current: steps.indexOf(step) + 1, total: steps.length })} · {t(`booking.flow.steps.${step}`)}</Body>

      {step === "mode" ? (
        <View style={{ gap: spacing.md }}>
          <H1>{t("booking.flow.mode.title")}</H1>
          {(["offline", "online"] as const).map((m) => {
            const info = modes.find((x) => x.mode === m);
            return (
              <Card key={m} onPress={info ? () => change({ mode: m }) : undefined} style={draft.mode === m ? { borderColor: theme.primary, borderWidth: 2 } : undefined} label={t(`booking.flow.mode.${m}.title`)}>
                <Body bold>{t(`booking.flow.mode.${m}.title`)}</Body>
                <Body small muted>{info ? t(`booking.flow.mode.${m}.body`) : t("booking.flow.mode.unavailable")}</Body>
                {info?.basePricePaise ? <Body small>{t("booking.flow.mode.from", { price: formatMoney(info.basePricePaise) })}</Body> : null}
              </Card>
            );
          })}
          {draft.mode === "offline" ? (
            <View style={{ gap: spacing.sm }}>
              <Body bold>{t("booking.flow.mode.tierTitle")}</Body>
              <Row wrap>
                {(["standard", "senior"] as const).map((tier) => (
                  <Chip key={tier} title={t(`booking.flow.mode.${tier}.title`)} selected={draft.tier === tier} onPress={() => change({ tier })} />
                ))}
              </Row>
              <Body small muted>{t("booking.flow.mode.tierNote")}</Body>
            </View>
          ) : null}
        </View>
      ) : null}

      {step === "address" ? <AddressStep draft={draft} change={change} /> : null}
      {step === "slot" ? <SlotStep pujaTypeId={puja.id} draft={draft} change={change} /> : null}
      {step === "details" ? <DetailsStep draft={draft} change={change} /> : null}
      {step === "review" ? <ReviewStep puja={puja} draft={draft} checkout={checkout} onChangeSlot={() => { change({ slotStartsAt: null }); setStep("slot"); }} /> : null}

      {step !== "review" ? (
        <Row>
          {step !== "mode" ? <View style={{ flex: 1 }}><Button variant="secondary" title={t("booking.flow.back")} onPress={() => setStep(previousStep(draft.mode, step))} /></View> : null}
          <View style={{ flex: 1 }}>
            <Button title={step === "details" ? t("booking.flow.toPayment") : t("booking.flow.continue")} disabled={!isStepComplete(step, draft)} onPress={() => setStep(nextStep(draft.mode, step))} />
          </View>
        </Row>
      ) : (
        <Button variant="secondary" title={t("booking.flow.back")} onPress={() => setStep(previousStep(draft.mode, step))} />
      )}
    </Screen>
  );
}

function AddressStep({ draft, change }: { draft: BookingDraft; change: (p: Partial<BookingDraft>) => void }) {
  const api = useApi();
  const router = useRouter();
  const { t } = useT();
  const list = useQuery(() => api.addresses.list(), [api]);
  // Coming back from "add address" must show the new one.
  useFocusEffect(useCallback(() => { list.reload(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []));
  const items: Address[] = list.data ?? [];
  useEffect(() => {
    if (!draft.addressId && items.length) change({ addressId: (items.find((a) => a.isDefault) ?? items[0])!.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);
  return (
    <View style={{ gap: spacing.md }}>
      <H1>{t("booking.flow.address.title")}</H1>
      {list.loading && !items.length ? <Loading /> : null}
      {list.error ? <ErrorState message={t("booking.flow.address.loadError")} onRetry={list.reload} /> : null}
      {!list.loading && !list.error && !items.length ? <Body muted>{t("m.book.noAddresses")}</Body> : null}
      {items.map((a) => (
        <Card key={a.id} onPress={() => change({ addressId: a.id })} style={draft.addressId === a.id ? { borderWidth: 2 } : undefined} label={a.label}>
          <Body bold>{a.label}</Body>
          <Body small muted>{[a.line1, a.line2, a.city, a.pincode].filter(Boolean).join(", ")}</Body>
        </Card>
      ))}
      <Button variant="secondary" title={t("m.book.addAddress")} onPress={() => router.push("/addresses/new")} />
    </View>
  );
}

function SlotStep({ pujaTypeId, draft, change }: { pujaTypeId: string; draft: BookingDraft; change: (p: Partial<BookingDraft>) => void }) {
  const { t, locale } = useT();
  const dates = useMemo(() => upcomingDates(new Date(), 7), []);
  useEffect(() => {
    if (!draft.date) change({ date: dates[0]! });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const slots = useSlots(pujaTypeId, draft);
  return (
    <View style={{ gap: spacing.md }}>
      <H1>{t("booking.flow.slot.title")}</H1>
      <Body muted small>{t("m.book.dateLabel")}</Body>
      <Row wrap>
        {dates.map((d, i) => <Chip key={d} title={i === 0 ? t("booking.flow.slot.today") : formatDateKey(d, locale)} selected={draft.date === d} onPress={() => change({ date: d })} />)}
      </Row>
      {slots.loading ? <Loading label={t("booking.flow.slot.loading")} /> : null}
      {slots.error ? <ErrorState message={t("booking.flow.slot.loadError")} onRetry={slots.reload} /> : null}
      {slots.data && !slots.data.slots.some((s) => s.available) ? <Empty title={t("booking.flow.slot.none")} /> : null}
      <Row wrap>
        {(slots.data?.slots ?? []).map((s) => (
          <Chip key={s.startsAt} title={formatTimeIst(s.startsAt, locale)} disabled={!s.available} selected={draft.slotStartsAt === s.startsAt} onPress={() => change({ slotStartsAt: s.startsAt })} />
        ))}
      </Row>
      <Body small muted>{t("booking.flow.slot.timezone")}</Body>
    </View>
  );
}

function DetailsStep({ draft, change }: { draft: BookingDraft; change: (p: Partial<BookingDraft>) => void }) {
  const { t } = useT();
  const errors = validateDetails(draft);
  const hint = (f: keyof typeof errors) => (errors[f] ? t("booking.flow.details.tooLong", { max: DETAIL_LIMITS[f] }) : undefined);
  return (
    <View style={{ gap: spacing.md }}>
      <H1>{t("booking.flow.details.title")}</H1>
      <Body muted small>{t("booking.flow.details.lead")}</Body>
      <Field label={t("booking.flow.details.sankalp")} value={draft.sankalpName} onChangeText={(v) => change({ sankalpName: v })} />
      {hint("sankalpName") ? <Body small>{hint("sankalpName")}</Body> : null}
      <Field label={t("booking.flow.details.gotra")} value={draft.gotra} onChangeText={(v) => change({ gotra: v })} />
      <Body muted small>{t("booking.flow.details.language")}</Body>
      <Row>
        {BOOKING_LANGUAGES.map((l) => <Chip key={l} title={t(`booking.flow.details.languages.${l}`)} selected={draft.language === l} onPress={() => change({ language: l })} />)}
      </Row>
      <Field label={t("booking.flow.details.notes")} multiline value={draft.notes} onChangeText={(v) => change({ notes: v })} />
      {hint("notes") ? <Body small>{hint("notes")}</Body> : null}
    </View>
  );
}

function ReviewStep({ puja, draft, checkout, onChangeSlot }: { puja: PujaDetail; draft: BookingDraft; checkout: ReturnType<typeof useCheckout>; onChangeSlot: () => void }) {
  const { t, locale } = useT();
  const quote = useQuote(puja.id, draft, true);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = quote.data ? secondsUntil(quote.data.expiresAt, now) : 0;
  const expired = !!quote.data && left === 0;
  const result = checkout.result;
  const slotTaken = result?.kind === "error" && (result.error as { code?: string }).code === "SLOT_UNAVAILABLE";

  return (
    <View style={{ gap: spacing.md }}>
      <H1>{t("booking.flow.review.title")}</H1>
      <Card>
        <Body bold>{pick(locale, puja.nameEn, puja.nameHi)}</Body>
        <Body small muted>{t("booking.flow.review.how")}: {t(`booking.flow.mode.${draft.mode}.title`)}</Body>
        {draft.slotStartsAt ? <Body small muted>{t("booking.flow.review.when")}: {formatDateTimeIst(draft.slotStartsAt, locale)}</Body> : null}
      </Card>
      {quote.loading ? <Loading label={t("booking.flow.review.quoting")} /> : null}
      {quote.error ? <ErrorState message={errorMessage(t, quote.error)} onRetry={quote.reload} /> : null}
      {quote.data ? (
        <Card>
          {quote.data.lines.map((l) => (
            <Row key={l.code}>
              <View style={{ flex: 1 }}><Body small>{pick(locale, l.labelEn, l.labelHi)}</Body></View>
              <Body small>{formatMoney(l.amountPaise)}</Body>
            </Row>
          ))}
          <Row>
            <View style={{ flex: 1 }}><Body bold>{t("m.book.total")}</Body></View>
            <Body bold>{formatMoney(quote.data.totalPaise)}</Body>
          </Row>
          <Body small muted>{t("booking.quote.inclusiveGst", { gst: formatMoney(quote.data.gstPaise), taxable: formatMoney(quote.data.taxablePaise) })} ({formatBps(quote.data.gstBps)})</Body>
          <Body small muted>{expired ? t("booking.flow.review.expired") : t("booking.flow.review.expiresIn", { time: formatCountdown(left) })}</Body>
        </Card>
      ) : null}
      {expired ? <Button variant="secondary" title={t("booking.flow.review.refresh")} onPress={quote.reload} /> : null}

      {result?.kind === "quote-expired" ? <Body>{t("booking.flow.review.priceChanged")}</Body> : null}
      {result?.kind === "closed" ? <Body>{result.failure ? t("booking.flow.pay.failed", { reason: result.failure }) : t("booking.flow.pay.closed")}</Body> : null}
      {result?.kind === "not-configured" ? <Body>{t("booking.flow.pay.notConfiguredBody")}</Body> : null}
      {result?.kind === "error" ? <ErrorState message={errorMessage(t, result.error)} /> : null}
      {slotTaken ? <Button variant="secondary" title={t("booking.flow.review.changeSlot")} onPress={onChangeSlot} /> : null}

      <Button
        title={quote.data ? `${t("booking.flow.pay.payNow")} ${formatMoney(quote.data.totalPaise)}` : t("booking.flow.pay.payNow")}
        busy={checkout.busy}
        disabled={!quote.data || expired}
        onPress={() => void checkout.pay(draft)}
      />
      <Body small muted>{t("booking.flow.pay.secure")}</Body>
    </View>
  );
}
