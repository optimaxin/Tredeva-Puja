import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList } from "react-native";
import { spacing } from "@tredeva/shared";
import { Body, Button, Card, Empty, ErrorState, Loading, Screen } from "../components/ui";
import { errorMessage, useApi, useT } from "../hooks/use-customer";
import { useRealtimeEvent } from "../hooks/use-realtime";
import { routeForNotificationData } from "../lib/deep-link";
import { formatDateTimeIst } from "../lib/time";
import type { AppNotification } from "../lib/types";

export default function Notifications() {
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async (more: boolean, from: string | null) => {
    setLoading(true);
    try {
      const page = await api.notifications.list({ cursor: more ? from : null, limit: 30 });
      setItems((cur) => (more ? [...cur, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setUnread(page.unread);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [api]);
  useEffect(() => { void load(false, null); }, [load]);
  useRealtimeEvent("notification.new", (n) => { setItems((cur) => [n, ...cur.filter((x) => x.id !== n.id)]); setUnread((u) => u + 1); });

  async function open(n: AppNotification) {
    if (!n.readAt) {
      setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
      setUnread((u) => Math.max(0, u - 1));
      void api.notifications.markRead(n.id).catch(() => undefined);
    }
    const route = routeForNotificationData(n.data);
    if (route) router.push(route as never);
  }
  async function markAll() {
    setItems((cur) => cur.map((x) => ({ ...x, readAt: x.readAt ?? new Date().toISOString() })));
    setUnread(0);
    await api.notifications.markAllRead().catch(() => load(false, null));
  }

  return (
    <Screen scroll={false}>
      <Body muted small>{t("notifications.unreadCount", { count: unread })}</Body>
      {unread > 0 ? <Button variant="secondary" title={t("notifications.markAll")} onPress={() => void markAll()} /> : null}
      {error ? <ErrorState message={t("notifications.loadError") || errorMessage(t, error)} onRetry={() => void load(false, null)} /> : null}
      <FlatList
        data={items}
        keyExtractor={(n) => n.id}
        contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}
        ListEmptyComponent={loading ? <Loading /> : !error ? <Empty title={t("notifications.empty")} /> : undefined}
        ListFooterComponent={cursor ? <Button variant="secondary" title={t("notifications.loadMore")} busy={loading} onPress={() => void load(true, cursor)} /> : undefined}
        renderItem={({ item }) => (
          <Card onPress={() => void open(item)} label={item.title}>
            <Body bold={!item.readAt}>{item.title}</Body>
            <Body small muted>{item.body}</Body>
            <Body small muted>{formatDateTimeIst(item.createdAt, locale)}</Body>
          </Card>
        )}
      />
    </Screen>
  );
}
