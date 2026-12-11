import { Stack } from "expo-router";
import { useState } from "react";
import { Body, Button, Field, H1, Screen } from "../../components/ui";
import { KitResult } from "../../components/kit-result";
import { useT } from "../../hooks/use-customer";

/** Enter a kit code by hand (no camera module in this build; the phone's own camera opens /verify/<code> from the QR). */
export default function VerifyEntry() {
  const { t } = useT();
  const [text, setText] = useState("");
  const [code, setCode] = useState<string | null>(null);
  return (
    <Screen>
      <Stack.Screen options={{ title: t("verify.title") }} />
      <H1>{t("verify.title")}</H1>
      <Body muted>{t("verify.lead")}</Body>
      <Field label={t("m.verify.codeLabel")} value={text} onChangeText={(v) => { setText(v); setCode(null); }} autoCapitalize="characters" autoCorrect={false} />
      <Body small muted>{t("m.verify.codeHint")}</Body>
      <Button title={t("m.verify.check")} disabled={text.trim().length === 0} onPress={() => setCode(text.trim())} />
      {code ? <KitResult code={code} /> : null}
      <Body small muted>{t("m.verify.scanNote")}</Body>
    </Screen>
  );
}
