import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, Text } from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { useAuth } from "@tredeva/app-kit";
import { space as spacing, useDesign } from "../../lib/design";
import { PhoneVerifyCard } from "../../components/verify";
import { Body, Button, Card, Chip, Empty, ErrorState, Field, H1, Loading, Row, Screen } from "../../components/ui";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { useCheckout, useQuote, useSlots } from "../../hooks/use-booking-flow";
import {
  applyChange, DETAIL_LIMITS, emptyDraft, isStepComplete, nextStep, previousStep, stepsFor, validateDetails,
  BOOKING_LANGUAGES, type BookingDraft, type StepKey,
} from "../../lib/booking-draft";
import { applyFamilyMember, confirmedPolicy, initialMode, isNotBookable, isSlotError, knownFlags, priceChanged, quoteAddsUp, SLOT_DAYS_AHEAD, type RefundPolicy } from "../../lib/booking-extras";
import { bookableModes, pick } from "../../lib/format";
import { formatBps, formatMoney } from "../../lib/money";
import { formatDateKey, formatDateTimeIst, formatTimeIst, formatCountdown, secondsUntil, upcomingDates } from "../../lib/time";
import type { Address, PujaDetail, Quote } from "../../lib/types";
import type { FamilyMember } from "../../lib/types-discover";
import { href } from "../../lib/nav";

const BRAND = "Tredeva Puja";

export default function BookScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const { status, me } = useAuth();
  const router = useRouter();
  const { t, locale } = useT();
  const q = useQuery(() => api.catalog.puja(String(slug)), [api, slug]);

  if (status === "authenticated" && me && !me.phoneVerified) {
    return <Screen><PhoneVerifyCard /></Screen>;
  }
  if (status !== "authenticated") {
    return (
      <Screen>
        <Body>{t("m.book.signInFirst")}</Body>
        <Button title={t("m.auth.signUpCta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signup" } })} />
        <Button variant="secondary" title={t("m.auth.signInCta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signin" } })} />
      </Screen>
    );
  }
  if (q.loading) return <Screen><Loading /></Screen>;
  if (q.error || !q.data || "redirectTo" in q.data) return <Screen><ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /></Screen>;
  // The API refuses an unpriced puja (PUJA_NOT_BOOKABLE): say so up front instead of failing at the quote.
  if (bookableModes(q.data).length === 0) {
    return (
      <Screen>
        <Empty title={t("catalog.detail.bookingSoonTitle")} body={t("m.book.notBookable")} action={{ title: t("booking.flow.review.backToPuja"), onPress: () => router.back() }} />
      </Screen>
    );
  }
  return <Wizard puja={q.data} initialLanguage={locale} />;
}

function Wizard({ puja, initialLanguage }: { puja: PujaDetail; initialLanguage: "en" | "hi" }) {
  const router = useRouter();
  const { c } = useDesign();
  const { t, locale } = useT();
  const modes = bookableModes(puja);
  const [draft, setDraft] = useState<BookingDraft>(() => ({ ...emptyDraft(initialLanguage), mode: initialMode(modes) }));
  const [step, setStep] = useState<StepKey>("mode");
  const steps = stepsFor(draft.mode);
  const change = (patch: Partial<BookingDraft>) => setDraft((d) => applyChange(d, patch));
  const checkout = useCheckout(puja.id, BRAND, c.action);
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
          <Body muted small>{t("booking.flow.mode.lead")}</Body>
          {(["offline", "online"] as const).map((m) => {
            const info = modes.find((x) => x.mode === m);
            return (
              <Card key={m} onPress={info ? () => change({ mode: m }) : undefined} style={draft.mode === m ? { borderColor: c.action, borderWidth: 2 } : undefined} label={t(`booking.flow.mode.${m}.title`)}>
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
            <Button title={step === "details" ? t("booking.flow.toPayment") : t("booking.flow.continue")} disabled={!isStepComplete(step, draft)} reason={t("m.book.continueReason")} onPress={() => setStep(nextStep(draft.mode, step))} />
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
      <Body muted small>{t("booking.flow.address.lead")}</Body>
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
  const dates = useMemo(() => upcomingDates(new Date(), SLOT_DAYS_AHEAD), []);
  useEffect(() => {
    if (!draft.date) change({ date: dates[0]! });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const slots = useSlots(pujaTypeId, draft);
  return (
    <View style={{ gap: spacing.md }}>
      <H1>{t("booking.flow.slot.title")}</H1>
      <Body muted small>{t("booking.flow.slot.lead")}</Body>
      <Body muted small>{t("booking.flow.slot.dateLabel")}</Body>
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
  const api = useApi();
  const { t } = useT();
  const family = useQuery(() => api.discover.family.list(), [api]);
  const members: FamilyMember[] = family.data ?? [];
  const errors = validateDetails(draft);
  const hint = (f: keyof typeof errors) => (errors[f] ? t("booking.flow.details.tooLong", { max: DETAIL_LIMITS[f] }) : undefined);
  return (
    <View style={{ gap: spacing.md }}>
      <H1>{t("booking.flow.details.title")}</H1>
      <Body muted small>{t("booking.flow.details.lead")}</Body>

      <View style={{ gap: spacing.sm }}>
        <Body bold>{t("booking.flow.details.member")}</Body>
        {family.error ? <ErrorState message={t("booking.flow.details.familyLoadError")} onRetry={family.reload} /> : (
          <Row wrap>
            <Chip title={t("booking.flow.details.memberNone")} selected={draft.familyMemberId === null} onPress={() => change(applyFamilyMember(draft, null))} />
            {members.map((m) => (
              <Chip key={m.id} title={`${m.name} (${t(`account.family.relations.${m.relation}`)})`} selected={draft.familyMemberId === m.id} onPress={() => change(applyFamilyMember(draft, m))} />
            ))}
          </Row>
        )}
        {family.loading ? <Loading /> : <Body small muted>{t("booking.flow.details.memberHint")}</Body>}
        <AddFamilyLink />
      </View>

      <Field label={t("booking.flow.details.sankalp")} value={draft.sankalpName} maxLength={DETAIL_LIMITS.sankalpName + 20} onChangeText={(v) => change({ sankalpName: v })} />
      <Body small muted>{t("booking.flow.details.sankalpHint")}</Body>
      {hint("sankalpName") ? <Body small>{hint("sankalpName")}</Body> : null}
      <Field label={t("booking.flow.details.gotra")} value={draft.gotra} onChangeText={(v) => change({ gotra: v })} />
      {hint("gotra") ? <Body small>{hint("gotra")}</Body> : null}
      <Body muted small>{t("booking.flow.details.language")}</Body>
      <Row>
        {BOOKING_LANGUAGES.map((l) => <Chip key={l} title={t(`booking.flow.details.languages.${l}`)} selected={draft.language === l} onPress={() => change({ language: l })} />)}
      </Row>
      <Body small muted>{t("booking.flow.details.languageHint")}</Body>
      <Field label={t("booking.flow.details.notes")} multiline value={draft.notes} onChangeText={(v) => change({ notes: v })} />
      <Body small muted>{t("booking.flow.details.notesHint")}</Body>
      {hint("notes") ? <Body small>{hint("notes")}</Body> : null}
    </View>
  );
}

/** Family members are managed in the account area (owned by the account screens). */
function AddFamilyLink() {
  const router = useRouter();
  const { t } = useT();
  const { c, type } = useDesign();
  return (
    <Pressable accessibilityRole="link" onPress={() => router.push(href("/account/family"))} style={{ minHeight: 44, justifyContent: "center" }}>
      <Text style={[type("caption"), { color: c.action, textDecorationLine: "underline" }]}>{t("booking.flow.details.manageFamily")}</Text>
    </Pressable>
  );
}

function ReviewStep({ puja, draft, checkout, onChangeSlot }: { puja: PujaDetail; draft: BookingDraft; checkout: ReturnType<typeof useCheckout>; onChangeSlot: () => void }) {
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const quote = useQuote(puja.id, draft, true);
  const addresses = useQuery(() => api.addresses.list(), [api], draft.mode === "offline");
  const policyQ = useQuery(() => api.discover.booking.refundPolicy(), [api]);
  const policy: RefundPolicy | null = policyQ.error ? null : confirmedPolicy(policyQ.data);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  // "The price has changed": a re-quote of the same slot that came back at another total.
  const previous = useRef<Quote | null>(null);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (!quote.data) return;
    setChanged(priceChanged(previous.current, quote.data));
    previous.current = quote.data;
  }, [quote.data]);
  const left = quote.data ? secondsUntil(quote.data.expiresAt, now) : 0;
  const expired = !!quote.data && left === 0;
  const consistent = !quote.data || quoteAddsUp(quote.data);
  const result = checkout.result;
  const slotTaken = result?.kind === "error" && isSlotError(result.error);
  const address = (addresses.data ?? []).find((a) => a.id === draft.addressId);
  const rows: [string, string | null][] = [
    [t("booking.flow.review.puja"), pick(locale, puja.nameEn, puja.nameHi)],
    [t("booking.flow.review.how"), draft.mode ? `${t(`booking.flow.mode.${draft.mode}.title`)}${draft.mode === "offline" ? ` · ${t(`booking.flow.mode.${draft.tier}.title`)}` : ""}` : null],
    [t("booking.flow.review.when"), draft.slotStartsAt ? formatDateTimeIst(draft.slotStartsAt, locale) : null],
    [t("booking.flow.review.where"), draft.mode === "offline" && address ? [address.line1, address.line2, address.city, address.pincode].filter(Boolean).join(", ") : null],
    [t("booking.flow.review.devotee"), draft.sankalpName.trim() || null],
    [t("booking.flow.review.gotra"), draft.gotra.trim() || null],
  ];

  return (
    <View style={{ gap: spacing.md }}>
      <H1>{t("booking.flow.review.title")}</H1>
      <Body muted small>{t("booking.flow.review.lead")}</Body>
      <Card>
        {rows.filter((r): r is [string, string] => r[1] !== null).map(([k, v]) => (
          <View key={k} style={{ flexDirection: "row", gap: spacing.md }}>
            <View style={{ width: 96 }}><Body small muted>{k}</Body></View>
            <View style={{ flex: 1 }}><Body small>{v}</Body></View>
          </View>
        ))}
      </Card>
      {quote.loading ? <Loading label={t("booking.flow.review.quoting")} /> : null}
      {quote.error && isNotBookable(quote.error) ? (
        <View style={{ gap: spacing.sm }}>
          <ErrorState message={errorMessage(t, quote.error)} />
          <Button variant="secondary" title={t("booking.flow.review.backToPuja")} onPress={() => router.back()} />
        </View>
      ) : null}
      {quote.error && !isNotBookable(quote.error) ? (
        <ErrorState
          message={errorMessage(t, quote.error)}
          onRetry={isSlotError(quote.error) ? onChangeSlot : quote.reload}
        />
      ) : null}
      {quote.data ? (
        <Card>
          {changed ? <Body small bold>{t("booking.flow.review.priceChanged")}</Body> : null}
          {quote.data.lines.map((l) => (
            <Row key={l.code}>
              <View style={{ flex: 1 }}><Body small>{pick(locale, l.labelEn, l.labelHi)}</Body></View>
              <Body small>{formatMoney(l.amountPaise)}</Body>
            </Row>
          ))}
          <Row><View style={{ flex: 1 }}><Body small>{t("booking.quote.beforeGst")}</Body></View><Body small>{formatMoney(quote.data.taxablePaise)}</Body></Row>
          <Row><View style={{ flex: 1 }}><Body small>{t("booking.quote.gst", { percent: String(quote.data.gstBps / 100) })}</Body></View><Body small>{formatMoney(quote.data.gstPaise)}</Body></Row>
          <Row>
            <View style={{ flex: 1 }}><Body bold>{t("m.book.total")}</Body></View>
            <Body bold>{formatMoney(quote.data.totalPaise)}</Body>
          </Row>
          {knownFlags(quote.data.flags).map((f) => <Body key={f} small muted>{t(`booking.flow.review.flags.${f}`)}</Body>)}
          <Body small muted>{expired ? t("booking.flow.review.expired") : t("booking.flow.review.expiresIn", { time: formatCountdown(left) })}</Body>
        </Card>
      ) : null}
      {expired ? <Button variant="secondary" title={t("booking.flow.review.refresh")} onPress={quote.reload} /> : null}

      <Card>
        <Body bold>{t("booking.flow.review.policy.title")}</Body>
        {policy ? (
          <>
            <Body small muted>{t("booking.flow.review.policy.beforeAssignmentN", { percent: formatBps(policy.beforeAssignmentBps) })}</Body>
            <Body small muted>
              {policy.freeCancelHoursBefore > 0
                ? t("booking.flow.review.policy.afterAssignmentWindowN", { before: formatBps(policy.beforeAssignmentBps), hours: policy.freeCancelHoursBefore, after: formatBps(policy.afterAssignmentBps) })
                : t("booking.flow.review.policy.afterAssignmentN", { percent: formatBps(policy.afterAssignmentBps) })}
            </Body>
            <Body small muted>{t("booking.flow.review.policy.afterDispatchN", { percent: formatBps(policy.afterDispatchBps) })}</Body>
            <Body small muted>{t("booking.flow.review.policy.afterStartN", { percent: formatBps(policy.afterStartBps) })}</Body>
          </>
        ) : (
          <>
            <Body small muted>{t("booking.flow.review.policy.beforeAssignment")}</Body>
            <Body small muted>{t("booking.flow.review.policy.afterAssignment")}</Body>
            <Body small muted>{t("booking.flow.review.policy.afterStart")}</Body>
          </>
        )}
        <Body small muted>{t("booking.flow.review.policy.exact")}</Body>
      </Card>

      {result?.kind === "quote-expired" ? <Body>{t("booking.flow.review.priceChanged")}</Body> : null}
      {result?.kind === "closed" ? <Body>{result.failure ? t("booking.flow.pay.failed", { reason: result.failure }) : t("booking.flow.pay.closed")}</Body> : null}
      {result?.kind === "not-configured" ? (
        <Card>
          <Body bold>{t("booking.flow.pay.notConfiguredTitle")}</Body>
          <Body small>{t("booking.flow.pay.notConfiguredBody")}</Body>
        </Card>
      ) : null}
      {result?.kind === "error" ? <ErrorState message={errorMessage(t, result.error)} /> : null}
      {result?.kind === "error" && isNotBookable(result.error) ? <Button variant="secondary" title={t("booking.flow.pay.backToPuja")} onPress={() => router.back()} /> : null}
      {slotTaken ? <Button variant="secondary" title={t("booking.flow.pay.changeSlot")} onPress={onChangeSlot} /> : null}

      <Button
        title={quote.data ? `${t("booking.flow.pay.payNow")} ${formatMoney(quote.data.totalPaise)}` : t("booking.flow.pay.payNow")}
        busy={checkout.busy}
        disabled={!quote.data || expired || !consistent}
        reason={expired ? t("booking.flow.review.expired") : !consistent ? t("identityErrors.UNKNOWN") : undefined}
        onPress={() => void checkout.pay(draft)}
      />
      <Body small muted>{t("booking.flow.pay.secure")}</Body>
    </View>
  );
}
