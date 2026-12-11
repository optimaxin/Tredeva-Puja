import { useRouter } from "expo-router";
import { View } from "react-native";
import { Badge, Body, Button, Card, Empty, ErrorState, Loading, PriceBlock, Row, Screen } from "../../../components/ui";
import { ScreenTitle, useAccountApi, usePaged, useTA } from "../../../hooks/use-account";
import { errorMessage } from "../../../hooks/use-customer";
import { pick } from "../../../lib/format";
import { formatMoney } from "../../../lib/money";
import { formatDateTimeIst } from "../../../lib/time";
import type { TempleBookingPage, TempleBookingStatus, TempleBookingView } from "../../../lib/types-account";

export const TEMPLE_BOOKING_TONE: Record<TempleBookingStatus, "success" | "warning" | "error" | "neutral"> = { confirmed: "success", held: "warning", cancelled: "error", refunded: "neutral", expired: "neutral" };

/** Temple puja bookings, newest first. */
export default function MyTempleBookings() {
  const api = useAccountApi();
  const router = useRouter();
  const { t, locale } = useTA();
  const list = usePaged<TempleBookingView, TempleBookingPage>((cursor) => api.templeBookings.list({ cursor }), [api]);
  return (
    <Screen>
      <ScreenTitle title={t("temples.myBookings.title")} />
      <Body muted small>{t("temples.myBookings.lead")}</Body>
      {list.loading ? <Loading label={t("temples.myBookings.loading")} /> : null}
      {list.error ? <ErrorState message={`${t("temples.myBookings.loadError")} ${errorMessage(t, list.error)}`} onRetry={list.reload} /> : null}
      {!list.loading && !list.error && list.items.length === 0 ? <Empty title={t("temples.myBookings.emptyTitle")} body={t("temples.myBookings.emptyBody")} action={{ title: t("temples.myBookings.browse"), onPress: () => router.navigate("/") }} /> : null}
      {list.items.map((b) => (
        <Card key={b.id} onPress={() => router.push(`/account/temple-bookings/${b.id}` as never)} label={b.reference}>
          <Row>
            <View style={{ flex: 1 }}>
              <Body bold>{pick(locale, b.puja.name, b.puja.nameHi)} · {pick(locale, b.temple.name, b.temple.nameHi)}</Body>
              <Body small muted>{t("temples.myBookings.reference", { reference: b.reference })}</Body>
            </View>
            <Badge title={t(`temples.bookingStatus.${b.status}`)} tone={TEMPLE_BOOKING_TONE[b.status] ?? "neutral"} />
          </Row>
          <Body small muted>{formatDateTimeIst(b.slot.startsAt, locale)}</Body>
          <PriceBlock price={formatMoney(b.pricePaise)} />
        </Card>
      ))}
      {list.moreError ? <ErrorState message={errorMessage(t, list.moreError)} /> : null}
      {list.hasMore ? <Button variant="secondary" title={t("temples.myBookings.loadMore")} busy={list.loadingMore} onPress={list.more} /> : null}
    </Screen>
  );
}
