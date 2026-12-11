import { Stack, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, Switch, Text, View } from "react-native";
import { radii, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type AppNotification, type WhatsappConsent } from "../api";
import { Banner, BigButton, Body, Card, Loading, Pill, Screen } from "../components/ui";
import { useCat } from "../hooks/use-cat";
import { useIsLive, useRealtimeEvent } from "../hooks/use-realtime";
import { formatDateTime } from "../lib/portal/format";
import { notificationRoute } from "../lib/portal/notifications";

const PAGE = 20;
/** Without a socket the list is re-read this often (same as the web NOTIFICATIONS_POLL_MS). */
const POLL_MS = 60_000;

/** /pandit/notifications: newest first, live prepends, optimistic read / read-all, WhatsApp opt-in. */
export default function NotificationsScreen() {
  const { c, err, locale } = useCat();
  const theme = useTheme();
  const router = useRouter();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const live = useIsLive();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const first = useRef(true);

  const reload = useCallback(async () => {
    try {
      const page = await api.notifications({ limit: PAGE });
      setItems(page.items);
      setUnread(page.unread);
      setCursor(page.nextCursor);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Poll while the socket is down; one catch-up read when it (re)connects.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (!live) return;
    }
    if (live) {
      void reload();
      return;
    }
    const id = setInterval(() => AppState.currentState === "active" && void reload(), POLL_MS);
    return () => clearInterval(id);
  }, [live, reload]);

  useRealtimeEvent("notification.new", (n) => {
    setItems((cur) => (cur.some((x) => x.id === n.id) ? cur : [n, ...cur]));
    setUnread((u) => u + 1);
  });

  async function more() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await api.notifications({ cursor, limit: PAGE });
      setItems((cur) => [...cur, ...page.items.filter((n) => !cur.some((x) => x.id === n.id))]);
      setCursor(page.nextCursor);
    } catch (e) {
      setError(e);
    } finally {
      setLoadingMore(false);
    }
  }

  async function open(n: AppNotification) {
    if (n.readAt === null) {
      const before = items;
      const beforeUnread = unread;
      setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
      setUnread((u) => Math.max(0, u - 1));
      try {
        await api.markRead(n.id);
      } catch (e) {
        // A failed mark-read keeps the list as it was and reports.
        setItems(before);
        setUnread(beforeUnread);
        setActionError(e);
      }
    }
    const route = notificationRoute(n);
    if (route) router.push(route as never);
  }

  async function markAll() {
    const before = items;
    const beforeUnread = unread;
    const now = new Date().toISOString();
    setItems((cur) => cur.map((x) => (x.readAt ? x : { ...x, readAt: now })));
    setUnread(0);
    try {
      await api.markAllRead();
    } catch (e) {
      setItems(before);
      setUnread(beforeUnread);
      setActionError(e);
    }
  }

  return (
    <Screen onRefresh={() => void reload()} refreshing={false}>
      <Stack.Screen options={{ title: c("notifications.title") }} />
      <Body muted>{c("notifications.lead")}</Body>
      <WhatsappCard />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginVertical: spacing.md, gap: spacing.md }}>
        <Text accessibilityLiveRegion="polite" style={{ color: theme.text, fontSize: 17, flex: 1 }}>
          {loading ? c("notifications.loading") : c("notifications.unreadCount", { count: unread })}
        </Text>
      </View>
      {unread > 0 ? <BigButton variant="secondary" label={c("notifications.markAll")} onPress={() => void markAll()} /> : null}
      {error ? <Banner tone="error">{`${c("notifications.loadError")} ${err(error)}`}</Banner> : null}
      {actionError ? <Banner tone="error">{err(actionError)}</Banner> : null}
      {loading ? <Loading label={c("notifications.loading")} /> : null}
      {!loading && items.length === 0 && !error ? <Body muted>{c("notifications.empty")}</Body> : null}
      {items.map((n) => {
        const isUnread = n.readAt === null;
        return (
          <Pressable
            key={n.id}
            accessibilityRole="button"
            onPress={() => void open(n)}
            style={{
              minHeight: 64,
              borderWidth: 1,
              borderColor: isUnread ? theme.accent : theme.border,
              backgroundColor: isUnread ? theme.surface : "transparent",
              borderRadius: radii.lg,
              padding: spacing.lg,
              marginBottom: spacing.sm,
            }}
          >
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm }}>
              <Text style={{ color: theme.text, fontSize: 18, fontWeight: "700", flexShrink: 1 }}>{n.title}</Text>
              {isUnread ? <Pill>{c("notifications.new")}</Pill> : null}
              {n.priority === "urgent" ? <Pill tone="warn">{c("notifications.urgent")}</Pill> : null}
            </View>
            <Body>{n.body}</Body>
            <Body muted>{formatDateTime(n.createdAt, locale)}</Body>
          </Pressable>
        );
      })}
      {cursor ? <BigButton variant="secondary" label={c("notifications.loadMore")} busy={loadingMore} onPress={() => void more()} /> : null}
    </Screen>
  );
}

/** WhatsApp opt-in. Renders nothing until the server says the channel is available; a load failure renders nothing too. */
function WhatsappCard() {
  const { c, err } = useCat();
  const theme = useTheme();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [consent, setConsent] = useState<WhatsappConsent | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.whatsapp().then(
      (x) => !cancelled && setConsent(x),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [api]);
  if (!consent || !consent.available) return null;
  const on = consent.status === "opted_in";
  // Turning it OFF is always allowed; turning it ON needs a verified number.
  const disabled = busy || (!on && !consent.hasVerifiedPhone);
  async function toggle(next: boolean) {
    setBusy(true);
    setFailure(null);
    try {
      setConsent(await api.setWhatsapp(next));
    } catch (e) {
      setFailure(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <Text style={{ color: theme.text, fontSize: 20, fontWeight: "700", marginBottom: spacing.sm }}>{c("notifications.whatsapp.title")}</Text>
      <Body muted>{c("notifications.whatsapp.body")}</Body>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.md }}>
        <Text style={{ color: theme.text, fontSize: 17, flex: 1 }}>{busy ? c("notifications.whatsapp.saving") : c("notifications.whatsapp.toggle")}</Text>
        <Switch value={on} disabled={disabled} onValueChange={(v) => void toggle(v)} style={{ transform: [{ scaleX: 1.3 }, { scaleY: 1.3 }] }} />
      </View>
      {!on && !consent.hasVerifiedPhone ? <Body muted>{c("notifications.whatsapp.needsPhone")}</Body> : null}
      {failure ? <Banner tone="error">{failure}</Banner> : null}
    </Card>
  );
}
