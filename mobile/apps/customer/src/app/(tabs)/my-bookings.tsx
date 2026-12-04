import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList } from "react-native";
import { useAuth } from "@tredeva/app-kit";
import { spacing } from "@tredeva/shared";
import { Badge, Body, Button, Card, Empty, ErrorState, Loading, Screen } from "../../components/ui";
import { errorMessage, useApi, useT } from "../../hooks/use-customer";
import { pick } from "../../lib/format";
import { formatMoney } from "../../lib/money";
import { STATUS_TONE } from "../../lib/status";
import { formatDateTimeIst } from "../../lib/time";
import type { BookingSummary } from "../../lib/types";

export default function MyBookings() {
  const { status } = useAuth();
  const router = useRouter();
  const api = useApi();
  const { t, locale } = useT();
  const [items, setItems] = useState<BookingSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(
    async (more: boolean, from: string | null) => {
      setLoading(true);
      try {
        const page = await api.bookings.list({ cursor: more ? from : null, limit: 20 });
        setItems((cur) => (more ? [...cur, ...page.items] : page.items));
        setCursor(page.nextCursor);
        setError(null);
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [api],
  );
  useFocusEffect(useCallback(() => { if (status === "authenticated") void load(false, null); }, [status, load]));
  useEffect(() => { if (status !== "authenticated") setItems([]); }, [status]);

  if (status !== "authenticated") {
    return (
      <Screen>
        <Body>{t("m.bookings.signIn")}</Body>
        <Button title={t("auth.signIn")} onPress={() => router.push("/sign-in")} />
      </Screen>
    );
  }
  return (
    <Screen scroll={false}>
      {error ? <ErrorState message={errorMessage(t, error)} onRetry={() => void load(false, null)} /> : null}
      <FlatList
        data={items}
        keyExtractor={(b) => b.id}
        refreshing={loading && items.length === 0}
        onRefresh={() => void load(false, null)}
        contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}
        ListEmptyComponent={loading ? <Loading /> : !error ? <Empty title={t("booking.list.emptyTitle")} body={t("booking.list.emptyBody")} /> : undefined}
        ListFooterComponent={cursor ? <Button variant="secondary" title={t("booking.list.loadMore")} busy={loading} onPress={() => void load(true, cursor)} /> : undefined}
        renderItem={({ item }) => (
          <Card onPress={() => router.push(`/bookings/${item.id}` as never)} label={item.code}>
            <Body bold>{pick(locale, item.pujaType.nameEn, item.pujaType.nameHi)}</Body>
            <Badge title={t(`booking.status.${item.status}`)} tone={STATUS_TONE[item.status]} />
            <Body small muted>{formatDateTimeIst(item.scheduledFor, locale)} · {item.city}</Body>
            <Body small>{t("booking.list.code", { code: item.code })} · {formatMoney(item.totalPaise)}</Body>
          </Card>
        )}
      />
    </Screen>
  );
}
