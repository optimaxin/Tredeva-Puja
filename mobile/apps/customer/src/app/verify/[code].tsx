import { Stack, useLocalSearchParams } from "expo-router";
import { Body, H1, Screen } from "../../components/ui";
import { KitResult } from "../../components/kit-result";
import { useT } from "../../hooks/use-customer";

/** /verify/[code]: where the QR on a samagri kit leads. Public: works without signing in. */
export default function VerifyCode() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { t } = useT();
  return (
    <Screen>
      <Stack.Screen options={{ title: t("verify.title") }} />
      <H1>{t("verify.title")}</H1>
      <Body muted>{t("verify.lead")}</Body>
      <KitResult code={decodeURIComponent(String(code))} />
    </Screen>
  );
}
