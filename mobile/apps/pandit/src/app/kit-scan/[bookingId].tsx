import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { isApiError, radii, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type KitScanData } from "../../api";
import { Field } from "../../components/forms";
import { useCat } from "../../hooks/use-cat";
import { parseKitPayload } from "../../lib/portal/kit";
import { Banner, BigButton, Body, Card, H1, H2, Screen } from "../../components/ui";
import { errorKey } from "../../lib/error-keys";
import { createScanGate } from "../../lib/kit-scan";
import { useStrings, type StringKey } from "../../strings";

type Result = { kind: "ok"; data: KitScanData } | { kind: "error"; key: string } | null;

export default function KitScan() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const theme = useTheme();
  const router = useRouter();
  const { t, locale } = useStrings();
  const { c, err } = useCat();
  const [manual, setManual] = useState("");
  const [badFormat, setBadFormat] = useState(false);
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const gate = useRef(createScanGate()).current;

  async function onScan(payload: string) {
    if (busy || result || !bookingId || !gate.accept(payload)) return;
    // Same pre-check as the web: only a well-formed TK1 payload is sent (the API verifies the signature).
    if (!parseKitPayload(payload)) {
      setBadFormat(true);
      return;
    }
    setBadFormat(false);
    setBusy(true);
    try {
      const data = await api.scanKit(bookingId, payload.trim());
      setResult({ kind: "ok", data });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      setResult({ kind: "error", key: isApiError(e) ? c(`identityErrors.${e.code}`) : t("errGeneric") });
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
    <Screen>
      <Body muted>{t("scanHint")}</Body>
      <View style={{ height: 300, marginVertical: spacing.lg, borderRadius: radii.lg, overflow: "hidden", borderColor: theme.border, borderWidth: 1 }}>
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={result || busy ? undefined : ({ data }) => void onScan(data)}
        />
      </View>
      {!result ? (
        <View>
          <Field label={c("kitScan.manual.label")} value={manual} onChangeText={(v) => (setManual(v), setBadFormat(false))} autoCapitalize="characters" />
          <BigButton variant="secondary" label={c("kitScan.manual.submit")} busy={busy} disabled={!manual.trim()} onPress={() => void onScan(manual)} />
        </View>
      ) : null}
      {busy ? <Banner tone="info">{t("scanSending")}</Banner> : null}
      {result?.kind === "ok" ? <Banner tone="ok">{t("scanOk")}</Banner> : null}
      {result?.kind === "error" ? <Banner tone="error">{result.key}</Banner> : null}
      {badFormat ? <Banner tone="error">{c("kitScan.manual.problem")}</Banner> : null}
      {result?.kind === "ok" ? (
        <Card>
          <H2>{result.data.alreadyCollected ? c("kitScan.alreadyCollected") : c("kitScan.collected")}</H2>
          <Body>{locale === "hi" ? result.data.kit.nameHi || result.data.kit.nameEn : result.data.kit.nameEn}</Body>
          <Body muted>{c("kitScan.items")}</Body>
          {result.data.kit.items.map((i, n) => (
            <Body key={`${i.nameEn}-${n}`}>
              {locale === "hi" ? i.nameHi || i.nameEn : i.nameEn} · {i.qty} {i.unit}
            </Body>
          ))}
          <Body muted>{c("kitScan.customerNotified")}</Body>
        </Card>
      ) : null}
      {result ? (
        <>
          {result.kind === "error" ? <BigButton variant="secondary" label={t("scanAgain")} onPress={() => { gate.reset(); setResult(null); }} /> : null}
          <BigButton label={t("back")} onPress={() => router.back()} />
        </>
      ) : null}
    </Screen>
  );
}
