import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { Body, Button, Card, Chip, Empty, ErrorState, H1, H2, Loading, Row, Screen } from "../../../../components/ui";
import { RequireVerified } from "../../../../components/discover";
import { SankalpFields } from "../../../../components/sankalp-fields";
import { errorMessage, useApi, useT } from "../../../../hooks/use-customer";
import { useDesign, space } from "../../../../lib/design";
import { createIdempotencyKeys } from "../../../../lib/idempotency";
import { formatMoney } from "../../../../lib/money";
import { href } from "../../../../lib/nav";
import { openCheckout } from "../../../../lib/razorpay";
import { payTempleBooking, SCOPE_BOOK, SCOPE_BOOK_PAY } from "../../../../lib/split-pay";
import { groupSlotsByDay, isSlotBookable, pickName, serializeNameList, SLOT_WINDOW_DAYS, templeName } from "../../../../lib/temple-logic";
import { formatCountdown, formatDateKey, formatTimeIst, secondsUntil, upcomingDates } from "../../../../lib/time";
import type { TempleBookingView, TempleDetail, TemplePuja, TempleSlot, ViewingMode } from "../../../../lib/types-discover";
import { isApiError } from "@tredeva/shared";

const BRAND = "Tredeva Puja";

type Loaded<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: unknown };
type PayState =
  | { status: "idle" }
  | { status: "working" }
  | { status: "closed"; failure: string | null }
  | { status: "confirming"; bookingId: string }
  | { status: "refunded" }
  | { status: "unavailable" }
  | { status: "done"; booking: TempleBookingView }
  | { status: "error"; error: unknown };

const code = (e: unknown) => (isApiError(e) ? e.code : undefined);

export default function TempleBookScreen() {
  return (
    <RequireVerified>
      <TempleBookFlow />
    </RequireVerified>
  );
}

/**
 * Book a temple puja: pick a slot, how you take part (live / in person / recording), optional sankalp names, then pay.
 * The seat is held (15 min) once you press Pay and released if you do not finish (web TempleBookingFlow).
 */
function TempleBookFlow() {
  const { slug, pujaId } = useLocalSearchParams<{ slug: string; pujaId: string }>();
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const { c } = useDesign();
  const keys = useMemo(() => createIdempotencyKeys(), []);

  const [info, setInfo] = useState<Loaded<{ temple: TempleDetail; puja: TemplePuja }>>({ status: "loading" });
  const [slots, setSlots] = useState<Loaded<TempleSlot[]>>({ status: "loading" });
  const [day, setDay] = useState("");
  const [slotId, setSlotId] = useState("");
  const [mode, setMode] = useState<ViewingMode | "">("");
  const [names, setNames] = useState<string[]>([""]);
  const [booking, setBooking] = useState<TempleBookingView | null>(null);
  const [pay, setPay] = useState<PayState>({ status: "idle" });
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);

  const loadInfo = useCallback(() => {
    setInfo({ status: "loading" });
    Promise.all([api.discover.temples.get(String(slug)), api.discover.temples.pujas(String(slug))]).then(
      ([temple, list]) => {
        const puja = list.find((p) => p.id === pujaId);
        if (!puja) return setInfo({ status: "error", error: new Error("PUJA_NOT_FOUND") });
        setInfo({ status: "ready", data: { temple, puja } });
        if (puja.viewingModes.length === 1) setMode(puja.viewingModes[0]!);
      },
      (error: unknown) => setInfo({ status: "error", error }),
    );
  }, [api, slug, pujaId]);
  useEffect(loadInfo, [loadInfo]);

  const loadSlots = useCallback(() => {
    setSlots({ status: "loading" });
    const dates = upcomingDates(new Date(), SLOT_WINDOW_DAYS);
    api.discover.temples.slots(String(pujaId), { from: dates[0], to: dates[dates.length - 1] }).then(
      (data) => setSlots({ status: "ready", data }),
      (error: unknown) => setSlots({ status: "error", error }),
    );
  }, [api, pujaId]);
  useEffect(loadSlots, [loadSlots]);

  const days = useMemo(() => (slots.status === "ready" ? groupSlotsByDay(slots.data) : new Map<string, TempleSlot[]>()), [slots]);
  const dayKeys = [...days.keys()];
  const activeDay = day && days.has(day) ? day : (dayKeys[0] ?? "");
  const daySlots = days.get(activeDay) ?? [];
  const slot = slots.status === "ready" ? slots.data.find((s) => s.id === slotId) : undefined;

  const [now, setNow] = useState(() => new Date());
  const ticking = booking !== null && booking.holdExpiresAt !== null;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  const holdSeconds = booking?.holdExpiresAt ? secondsUntil(booking.holdExpiresAt, now) : null;

  const ready = info.status === "ready" && slot !== undefined && isSlotBookable(slot) && mode !== "";
  const working = pay.status === "working";

  async function startPay() {
    if (inFlight.current || info.status !== "ready" || !slot || mode === "") return;
    inFlight.current = true;
    setPay({ status: "working" });
    setNotice(null);
    try {
      let held = booking;
      // A held seat that has run out is gone: book again with a new key.
      if (held && (held.status === "expired" || (held.holdExpiresAt && secondsUntil(held.holdExpiresAt, new Date()) === 0))) {
        keys.rotate(SCOPE_BOOK);
        keys.rotate(SCOPE_BOOK_PAY);
        held = null;
        setBooking(null);
      }
      if (!held) {
        const input = { viewingMode: mode, sankalpNames: serializeNameList(names) };
        try {
          held = await api.discover.temples.book(slot.id, input, keys.keyFor(SCOPE_BOOK, { slotId: slot.id, ...input }));
        } catch (error) {
          const c0 = code(error);
          if (c0 === "SLOT_FULL" || c0 === "SLOT_CLOSED") {
            setNotice(t(c0 === "SLOT_FULL" ? "temples.book.slotFull" : "temples.book.slotClosed"));
            setSlotId("");
            loadSlots();
            return setPay({ status: "idle" });
          }
          return setPay({ status: "error", error });
        }
        setBooking(held);
      }
      if (held.status === "confirmed") return setPay({ status: "done", booking: held });
      const result = await payTempleBooking({ api: api.discover.temples, keys, checkout: openCheckout, brandName: BRAND, themeColor: c.action }, held);
      if (result.kind === "paid") return setPay({ status: "done", booking: result.view });
      if (result.kind === "closed") return setPay({ status: "closed", failure: result.failure });
      if (result.kind === "confirming") return setPay({ status: "confirming", bookingId: held.id });
      if (result.kind === "unavailable") return setPay({ status: "unavailable" });
      if (result.kind === "refunded") {
        setBooking(null);
        keys.reset();
        return setPay({ status: "refunded" });
      }
      if (code(result.error) === "HOLD_EXPIRED") {
        // The seat was released while the customer was paying: start again with a fresh booking.
        setBooking(null);
        keys.reset();
        setNotice(t("temples.book.holdExpiredBookAgain"));
        loadSlots();
        return setPay({ status: "idle" });
      }
      setPay({ status: "error", error: result.error });
    } finally {
      inFlight.current = false;
    }
  }

  if (info.status === "loading") return <Screen><Loading label={t("temples.book.loading")} /></Screen>;
  if (info.status === "error") {
    return (
      <Screen>
        <ErrorState message={info.error instanceof Error && info.error.message === "PUJA_NOT_FOUND" ? t("temples.book.pujaNotFound") : `${t("temples.book.loadError")} ${errorMessage(t, info.error)}`} onRetry={loadInfo} />
        <Button variant="secondary" title={t("temples.book.backToTemple")} onPress={() => router.back()} />
      </Screen>
    );
  }
  const { temple, puja } = info.data;

  if (pay.status === "done") {
    const b = pay.booking;
    return (
      <Screen>
        <Stack.Screen options={{ title: t("temples.myBooking.pageTitle") }} />
        <H1>{t("m.temples.bookedTitle")}</H1>
        <Card>
          <Body bold>{pickName(puja.name, puja.nameHi, locale)}</Body>
          <Body small muted>{templeName(temple, locale)}</Body>
          <Body small>{formatDateKey(b.slot.startsAt.slice(0, 10), locale)} · {formatTimeIst(b.slot.startsAt, locale)}</Body>
          <Body small muted>{t("temples.myBooking.reference", { reference: b.reference })}</Body>
        </Card>
        <Body>{t("m.temples.bookedBody")}</Body>
        <Button title={t("m.temples.viewBooking")} onPress={() => router.replace(href(`/account/temple-bookings/${b.id}`))} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: pickName(puja.name, puja.nameHi, locale) }} />
      <H1>{t("temples.book.title", { puja: pickName(puja.name, puja.nameHi, locale) })}</H1>
      <Body muted>{t("temples.book.subtitle", { temple: templeName(temple, locale), price: formatMoney(puja.pricePaise) })}</Body>

      <Card>
        <H2>{t("temples.book.slot.title")}</H2>
        {slots.status === "loading" ? <Loading label={t("temples.book.loading")} /> : null}
        {slots.status === "error" ? <ErrorState message={`${t("temples.book.slot.loadError")} ${errorMessage(t, slots.error)}`} onRetry={loadSlots} /> : null}
        {slots.status === "ready" && dayKeys.length === 0 ? <Empty title={t("temples.book.slot.none")} /> : null}
        {dayKeys.length > 0 ? (
          <View style={{ gap: space.md }}>
            <Body small muted>{t("temples.book.slot.day")}</Body>
            <Row wrap>
              {dayKeys.map((k) => <Chip key={k} title={formatDateKey(k, locale)} selected={activeDay === k} disabled={booking !== null} onPress={() => { setDay(k); setSlotId(""); }} />)}
            </Row>
            {daySlots.map((s) => (
              <Card key={s.id} onPress={isSlotBookable(s) && booking === null ? () => setSlotId(s.id) : undefined} style={slotId === s.id ? { borderColor: c.action, borderWidth: 2 } : isSlotBookable(s) ? undefined : { opacity: 0.5 }} label={formatTimeIst(s.startsAt, locale)}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: space.md }}>
                  <Body bold>{formatTimeIst(s.startsAt, locale)} – {formatTimeIst(s.endsAt, locale)}</Body>
                  <Body small muted>{isSlotBookable(s) ? t("temples.book.slot.seatsLeft", { count: s.seatsLeft }) : t(s.status === "closed" ? "temples.book.slot.closed" : "temples.book.slot.full")}</Body>
                </View>
              </Card>
            ))}
          </View>
        ) : null}
      </Card>

      <Card>
        <H2>{t("temples.book.mode.title")}</H2>
        {puja.viewingModes.map((m) => (
          <Card key={m} onPress={booking === null ? () => setMode(m) : undefined} style={mode === m ? { borderColor: c.action, borderWidth: 2 } : undefined} label={t(`temples.modes.${m}`)}>
            <Body bold>{t(`temples.modes.${m}`)}</Body>
            <Body small muted>{t(`temples.modes.${m}Hint`)}</Body>
          </Card>
        ))}
      </Card>

      <Card>
        {booking ? (
          <View style={{ gap: space.xs }}>
            <H2>{t("temples.book.review.namesLocked")}</H2>
            <Body>{serializeNameList(names)?.join(", ") ?? t("temples.book.review.noNames")}</Body>
          </View>
        ) : (
          <SankalpFields names={names} onChange={setNames} />
        )}
      </Card>

      <Card>
        <H2>{t("temples.book.review.title")}</H2>
        <Row>
          <View style={{ flex: 1 }}><Body bold>{t("temples.book.review.total")}</Body></View>
          <Body bold>{formatMoney(puja.pricePaise)}</Body>
        </Row>
        <Body small muted>{t("temples.book.review.holdNote")}</Body>
        <Body small muted>{t("temples.book.review.secure")}</Body>
        {booking && holdSeconds !== null && booking.status === "held" ? (
          <Body small>{holdSeconds > 0 ? t("temples.book.review.holdLeft", { time: formatCountdown(holdSeconds) }) : t("temples.book.review.holdExpired")}</Body>
        ) : null}
        {notice ? <Body small bold>{notice}</Body> : null}
        {pay.status === "closed" ? <Body small>{pay.failure ? t("temples.book.pay.failed", { reason: pay.failure }) : t("temples.book.pay.closed")}</Body> : null}
        {pay.status === "confirming" ? (
          <View style={{ gap: space.sm }}>
            <Body bold>{t("temples.book.pay.confirmingTitle")}</Body>
            <Body small>{t("temples.book.pay.confirmingBody")}</Body>
            <Button variant="secondary" title={t("temples.book.pay.viewBooking")} onPress={() => router.replace(href(`/account/temple-bookings/${pay.bookingId}`))} />
          </View>
        ) : null}
        {pay.status === "refunded" ? <Body small>{t("temples.book.pay.refunded")}</Body> : null}
        {pay.status === "unavailable" ? (
          <View style={{ gap: space.xs }}>
            <Body bold>{t("m.pay.unavailableTitle")}</Body>
            <Body small>{t("m.pay.unavailableBody")}</Body>
          </View>
        ) : null}
        {pay.status === "error" ? <ErrorState message={errorMessage(t, pay.error)} /> : null}
        <Button
          title={t("temples.book.pay.button", { total: formatMoney(puja.pricePaise) })}
          busy={working}
          disabled={!ready || pay.status === "confirming" || pay.status === "refunded"}
          reason={!ready ? t("m.book.continueReason") : undefined}
          onPress={() => void startPay()}
        />
      </Card>
    </Screen>
  );
}
