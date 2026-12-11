import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { FlatList, ScrollView, View } from "react-native";
import { useAuth } from "@tredeva/app-kit";
import { Ionicons } from "@expo/vector-icons";
import { space, useDesign } from "../../lib/design";
import { Badge, Body, Button, Card, Chip, Empty, ErrorState, Loading, PriceBlock, Row, Screen } from "../../components/ui";
import { useTA } from "../../hooks/use-account";
import { errorMessage, useApi } from "../../hooks/use-customer";
import { pick } from "../../lib/format";
import { formatMoney } from "../../lib/money";
import { BOOKING_STATUSES, STATUS_TONE } from "../../lib/status";
import { formatDateTimeIst } from "../../lib/time";
import type { BookingStatus, BookingSummary } from "../../lib/types";

/** The web list's page size (BookingList PAGE_SIZE). */
const PAGE_SIZE = 20;

/** My bookings: newest first, filter by status, "Load more" follows the cursor (web BookingList parity). */
export default function MyBookings() {
  const { status } = useAuth();
  const router = useRouter();
  const api = useApi();
  const { t, locale } = useTA();
  const { c } = useDesign();
  const [filter, setFilter] = useState<BookingStatus | "">("");
  const [items, setItems] = useState<BookingSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [moreError, setMoreError] = useState<unknown>(null);
  // Guards against an older response (a previous filter) landing after a newer request.
  const seq = useRef(0);

  const load = useCallback(async (next: BookingStatus | "") => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    setMoreError(null);
    try {
      const page = await api.bookings.list({ status: next || undefined, limit: PAGE_SIZE });
      if (mine !== seq.current) return;
      setItems(page.items);
      setCursor(page.nextCursor);
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [api]);

  async function loadMore() {
    if (!cursor || loadingMore) return;
    const mine = seq.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.bookings.list({ status: filter || undefined, cursor, limit: PAGE_SIZE });
      if (mine !== seq.current) return;
      setItems((cur) => [...cur, ...page.items]);
      setCursor(page.nextCursor);
    } catch (e) {
      setMoreError(e);
    } finally {
      setLoadingMore(false);
    }
  }

  useFocusEffect(useCallback(() => { if (status === "authenticated") void load(filter); }, [status, load, filter]));

  function pickFilter(next: BookingStatus | "") {
    setFilter(next);
    setItems([]);
    setCursor(null);
  }

  if (status !== "authenticated") {
    return (
      <Screen>
        <Body>{t("m.bookings.signIn")}</Body>
        <Button title={t("m.auth.signUpCta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signup" } })} />
        <Button variant="secondary" title={t("m.auth.signInCta")} onPress={() => router.push({ pathname: "/sign-in", params: { mode: "signin" } })} />
      </Screen>
    );
  }
  return (
    <Screen scroll={false}>
      <View accessibilityLabel={t("booking.list.filterLabel")} style={{ marginBottom: space.sm }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingVertical: space.xs }}>
          <Chip title={t("booking.list.all")} selected={filter === ""} onPress={() => pickFilter("")} />
          {BOOKING_STATUSES.map((s) => <Chip key={s} title={t(`booking.status.${s}`)} selected={filter === s} onPress={() => pickFilter(s)} />)}
        </ScrollView>
      </View>
      {error ? <ErrorState message={`${t("booking.list.loadError")} ${errorMessage(t, error)}`} onRetry={() => void load(filter)} /> : null}
      <FlatList
        data={items}
        keyExtractor={(b) => b.id}
        refreshing={loading && items.length > 0}
        onRefresh={() => void load(filter)}
        contentContainerStyle={{ gap: space.md, paddingBottom: space.xl }}
        accessibilityLabel={t("booking.list.listLabel")}
        ListEmptyComponent={loading ? <Loading label={t("booking.list.loading")} /> : !error ? (
          <Empty
            title={filter ? t("booking.list.emptyFilteredTitle") : t("booking.list.emptyTitle")}
            body={filter ? t("booking.list.emptyFilteredBody") : t("booking.list.emptyBody")}
            action={filter ? undefined : { title: t("booking.list.browse"), onPress: () => router.navigate("/") }}
          />
        ) : undefined}
        ListFooterComponent={
          <View style={{ gap: space.sm }}>
            {moreError ? <ErrorState message={errorMessage(t, moreError)} /> : null}
            {cursor ? <Button variant="secondary" title={t("booking.list.loadMore")} busy={loadingMore} onPress={() => void loadMore()} /> : null}
          </View>
        }
        renderItem={({ item }) => (
          <Card onPress={() => router.push(`/bookings/${item.id}` as never)} label={item.code}>
            <Row>
              <View style={{ flex: 1 }}>
                <Body bold>{pick(locale, item.pujaType.nameEn, item.pujaType.nameHi)}</Body>
                <Body small muted>{t("booking.list.code", { code: item.code })}</Body>
              </View>
              <Badge title={t(`booking.status.${item.status}`)} tone={STATUS_TONE[item.status]} />
            </Row>
            <Row>
              <Ionicons name="calendar-outline" size={16} color={c.textSecondary} />
              <View style={{ flex: 1 }}><Body small muted>{formatDateTimeIst(item.scheduledFor, locale)}</Body></View>
            </Row>
            {item.city ? (
              <Row>
                <Ionicons name="location-outline" size={16} color={c.textSecondary} />
                <View style={{ flex: 1 }}><Body small muted>{item.mode === "online" ? t("booking.list.online") : item.city}</Body></View>
              </Row>
            ) : null}
            <PriceBlock price={formatMoney(item.totalPaise)} />
          </Card>
        )}
      />
    </Screen>
  );
}
