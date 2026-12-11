import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { Badge, Body, Button, Card, Empty, ErrorState, Loading, Row, Screen } from "../components/ui";
import { SuccessNote } from "../components/account-ui";
import { ScreenTitle, useAccountApi, useTA } from "../hooks/use-account";
import { useEnablePush } from "../hooks/use-push";
import type { WhatsappConsent } from "../lib/types-account";
import { errorMessage, useApi } from "../hooks/use-customer";
import { useRealtimeEvent } from "../hooks/use-realtime";
import { routeForNotificationData } from "../lib/deep-link";
import { formatDateTimeIst } from "../lib/time";
import type { AppNotification } from "../lib/types";

export default function Notifications() {
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useTA();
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
      <ScreenTitle title={t("notifications.title")} />
      <Body muted small>{loading && items.length === 0 ? t("notifications.loading") : t("notifications.unreadCount", { count: unread })}</Body>
      {unread > 0 ? <Button variant="secondary" title={t("notifications.markAll")} onPress={() => void markAll()} /> : null}
      {error ? <ErrorState message={t("notifications.loadError") || errorMessage(t, error)} onRetry={() => void load(false, null)} /> : null}
      <FlatList
        data={items}
        ListHeaderComponent={<ChannelCards />}
        keyExtractor={(n) => n.id}
        contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}
        ListEmptyComponent={loading ? <Loading /> : !error ? <Empty title={t("notifications.empty")} /> : undefined}
        ListFooterComponent={cursor ? <Button variant="secondary" title={t("notifications.loadMore")} busy={loading} onPress={() => void load(true, cursor)} /> : undefined}
        renderItem={({ item }) => (
          <Card onPress={() => void open(item)} label={item.title}>
            <Row wrap>
              <View style={{ flexShrink: 1 }}><Body bold={!item.readAt}>{item.title}</Body></View>
              {!item.readAt ? <Badge title={t("notifications.new")} tone="info" /> : null}
              {item.priority === "urgent" ? <Badge title={t("notifications.urgent")} tone="warning" /> : null}
            </Row>
            <Body small muted>{item.body}</Body>
            <Body small muted>{formatDateTimeIst(item.createdAt, locale)}</Body>
          </Card>
        )}
      />
    </Screen>
  );
}

/**
 * Delivery channels, as on the web notifications page: push on this device (when granted it shows nothing to do) and the
 * WhatsApp opt-in (rendered only when the server says the channel is available).
 */
function ChannelCards() {
  const { t } = useTA();
  const api = useAccountApi();
  const enablePush = useEnablePush();
  const [push, setPush] = useState<string | null>(null);
  const [pushDone, setPushDone] = useState(false);
  const [wa, setWa] = useState<WhatsappConsent | null>(null);
  const [waBusy, setWaBusy] = useState(false);
  const [waError, setWaError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    api.whatsapp.get().then((c) => { if (live) setWa(c); }, () => undefined);
    return () => { live = false; };
  }, [api]);

  async function turnOnPush() {
    const r = await enablePush(true);
    setPush(r.kind === "registered" ? t("ma.notif.pushDone") : r.kind === "denied" ? t("ma.notif.pushDenied") : t("ma.notif.pushUnsupported"));
    if (r.kind === "registered") setPushDone(true);
  }
  async function toggleWa(next: boolean) {
    setWaBusy(true);
    setWaError(null);
    try { setWa(await api.whatsapp.set(next)); } catch (e) { setWaError(e); } finally { setWaBusy(false); }
  }
  const on = wa?.status === "opted_in";
  return (
    <View style={{ gap: 12, marginBottom: 12 }}>
      {!pushDone ? (
        <Card>
          <Body bold>{t("notifications.push.title")}</Body>
          <Body small>{t("notifications.push.body")}</Body>
          <Button variant="secondary" title={t("notifications.push.enable")} onPress={() => void turnOnPush()} />
          {push ? <Body small muted>{push}</Body> : null}
        </Card>
      ) : <SuccessNote message={push} />}
      {wa && wa.available ? (
        <Card>
          <Body bold>{t("notifications.whatsapp.title")}</Body>
          <Body small>{t("notifications.whatsapp.body")}</Body>
          <Button
            variant={on ? "primary" : "secondary"}
            title={waBusy ? t("notifications.whatsapp.saving") : on ? t("ma.notif.whatsappOn") : t("notifications.whatsapp.toggle")}
            busy={waBusy}
            disabled={!on && !wa.hasVerifiedPhone}
            reason={!on && !wa.hasVerifiedPhone ? t("notifications.whatsapp.needsPhone") : undefined}
            onPress={() => void toggleWa(!on)}
          />
          {waError ? <ErrorState message={errorMessage(t, waError)} /> : null}
        </Card>
      ) : null}
    </View>
  );
}
