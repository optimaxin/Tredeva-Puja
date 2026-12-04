import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { isApiError, radii, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi } from "../../api";
import { Banner, BigButton, Body, H1, Screen } from "../../components/ui";
import { errorKey } from "../../lib/error-keys";
import { createScanGate } from "../../lib/kit-scan";
import { useStrings, type StringKey } from "../../strings";

type Result = { kind: "ok" } | { kind: "error"; key: string } | null;

export default function KitScan() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const theme = useTheme();
  const router = useRouter();
  const { t } = useStrings();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const gate = useRef(createScanGate()).current;

  async function onScan(payload: string) {
    if (busy || result || !bookingId || !gate.accept(payload)) return;
    setBusy(true);
    try {
      await api.scanKit(bookingId, payload.trim());
      setResult({ kind: "ok" });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setResult({ kind: "error", key: errorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.status : undefined) });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  if (!permission) return <Screen><Body>{t("loading")}</Body></Screen>;
  if (!permission.granted) {
    return (
      <Screen>
        <H1>{t("scanTitle")}</H1>
        <Banner tone="info">{t("cameraNeeded")}</Banner>
        <BigButton label={t("allowCamera")} onPress={() => void requestPermission()} />
      </Screen>
    );
  }
  return (
    <Screen scroll={false}>
      <Body muted>{t("scanHint")}</Body>
      <View style={{ flex: 1, marginVertical: spacing.lg, borderRadius: radii.lg, overflow: "hidden", borderColor: theme.border, borderWidth: 1 }}>
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={result || busy ? undefined : ({ data }) => void onScan(data)}
        />
      </View>
      {busy ? <Banner tone="info">{t("scanSending")}</Banner> : null}
      {result?.kind === "ok" ? <Banner tone="ok">{t("scanOk")}</Banner> : null}
      {result?.kind === "error" ? <Banner tone="error">{t(result.key as StringKey)}</Banner> : null}
      {result ? (
        <>
          {result.kind === "error" ? <BigButton variant="secondary" label={t("scanAgain")} onPress={() => { gate.reset(); setResult(null); }} /> : null}
          <BigButton label={t("back")} onPress={() => router.back()} />
        </>
      ) : null}
    </Screen>
  );
}
