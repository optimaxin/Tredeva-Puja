import Constants from "expo-constants";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Linking } from "react-native";
import { useRouter } from "expo-router";
import { MenuRow } from "../../components/forms";
import { useCat } from "../../hooks/use-cat";
import { isApiError } from "@tredeva/shared";
import { useAuth, useI18n } from "@tredeva/app-kit";
import { panditApi } from "../../api";
import { Banner, BigButton, Body, Card, H1, H2, Row, Screen } from "../../components/ui";
import { trackingStore } from "../../native/runtime";
import { registerForPush, unregisterPush, type PushStatus } from "../../native/push";
import { stopTracking, trackingPermission, type TrackingPermission } from "../../native/tracking";
import { useStrings } from "../../strings";

export default function Account() {
  const { t } = useStrings();
  const { c } = useCat();
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const { locale, setLocale } = useI18n();
  const { me, send, signOut } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [push, setPush] = useState<PushStatus | null>(null);
  const [loc, setLoc] = useState<TrackingPermission | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "error" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.notifications({ limit: 1 }).then((p) => setUnread(p.unread), () => undefined);
  }, [api]);
  const go = (path: string) => router.push(path as never);

  const check = useCallback(async () => {
    setPush(await registerForPush(api));
    setLoc(await trackingPermission());
  }, [api]);
  useEffect(() => {
    void check();
  }, [check]);

  /** Stops sharing location, unregisters this phone from pushes and forgets queued pings, then signs out. */
  const leave = useCallback(async () => {
    const active = await trackingStore.readActive();
    await stopTracking(active?.bookingId, true);
    await unregisterPush(api);
    await signOut();
  }, [api, signOut]);

  function confirmDelete() {
    Alert.alert(t("deleteTitle"), t("deleteBody"), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("deleteConfirm"),
        style: "destructive",
        onPress: () => {
          void (async () => {
            setBusy(true);
            try {
              await api.deleteAccount();
              setMessage({ tone: "ok", text: t("deleted") });
              await leave();
            } catch (e) {
              // No DELETE /me yet (docs/PHASE11_CONTRACT.md gap 3): say so honestly instead of pretending it worked.
              setMessage({ tone: "error", text: isApiError(e) && e.status === 0 ? t("errNetwork") : t("deleteUnavailable") });
            } finally {
              setBusy(false);
            }
          })();
        },
      },
    ]);
  }

  const pushText = push === "on" ? t("pushOn") : push === "backend-rejected" ? t("pushUnsupported") : push === null ? t("loading") : t("pushOff");
  const locText = loc === "always" ? t("locationAlways") : loc === "foreground" ? t("locationLimited") : loc === "denied" ? t("locationOff") : t("loading");

  return (
    <Screen>
      <H1>{t("moreTitle")}</H1>
      {message ? <Banner tone={message.tone}>{message.text}</Banner> : null}
      <Card>
        <Row label={t("customer")} value={me?.displayName ?? me?.email} />
        <Row label={t("email")} value={me?.email} />
        <Row label={t("version")} value={Constants.expoConfig?.version ?? "?"} />
      </Card>

      <H2>{c("pandit.nav.label")}</H2>
      <MenuRow label={c("pandit.nav.notifications")} badge={unread} onPress={() => go("/notifications")} />
      <MenuRow label={c("pandit.nav.availability")} onPress={() => go("/availability")} />
      <MenuRow label={c("pandit.nav.bank")} onPress={() => go("/bank")} />
      <MenuRow label={c("pandit.nav.training")} onPress={() => go("/training")} />
      <MenuRow label={c("pandit.nav.rewards")} onPress={() => go("/rewards")} />
      <MenuRow label={c("pandit.nav.penalties")} onPress={() => go("/penalties")} />
      <MenuRow label={c("pandit.nav.apply")} onPress={() => go("/application")} />
      <MenuRow label={c("pandit.password.title")} onPress={() => go("/password")} />

      <H2>{t("language_")}</H2>
      <BigButton variant="secondary" label={locale === "hi" ? "English" : "हिन्दी"} onPress={() => setLocale(locale === "hi" ? "en" : "hi")} />

      <H2>{t("pushStatus")}</H2>
      <Body>{pushText}</Body>
      <H2>{t("locationPermission")}</H2>
      <Body>{locText}</Body>
      {loc !== "always" || push === "denied" ? <BigButton variant="secondary" label={t("openSettings")} onPress={() => void Linking.openSettings()} /> : null}

      <H2>{t("signOut")}</H2>
      <BigButton variant="secondary" label={t("signOut")} onPress={() => void leave()} />
      <BigButton variant="danger" label={t("deleteAccount")} busy={busy} onPress={confirmDelete} />
    </Screen>
  );
}
