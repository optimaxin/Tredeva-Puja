import { Stack } from "expo-router";
import { Linking, View } from "react-native";
import { Body, Button, Card, Display, H2, Screen } from "../components/ui";
import { useT } from "../hooks/use-customer";
import { space } from "../lib/design";
import { webLink } from "../lib/web-link";

const STEPS = ["apply", "review", "interview", "account"] as const;
const READY = ["photo", "aadhaar", "pan", "certificates", "schedule"] as const;

/**
 * /become-a-pandit: why join, how hiring works, what to keep ready. The application itself (multi-step form with document
 * uploads and a bot check) stays on the web, so the buttons open it in the browser; no account is needed.
 */
export default function BecomeAPandit() {
  const { t, locale } = useT();
  const open = (path: string) => void Linking.openURL(webLink(locale, path));
  return (
    <Screen>
      <Stack.Screen options={{ title: t("hiring.landing.title") }} />
      <View style={{ gap: space.sm }}>
        <Display>{t("hiring.landing.title")}</Display>
        <Body muted>{t("hiring.landing.lead")}</Body>
      </View>
      <Body small muted>{t("m.pandit.webNote")}</Body>
      <Button title={t("hiring.landing.cta")} onPress={() => open("/become-a-pandit/apply")} />
      <Button variant="secondary" title={t("hiring.landing.statusCta")} onPress={() => open("/become-a-pandit/status")} />
      <Body small muted>{t("m.pandit.panditApp")}</Body>

      <H2>{t("hiring.landing.stepsTitle")}</H2>
      {STEPS.map((k, i) => (
        <Card key={k}>
          <Body bold>{i + 1}. {t(`hiring.landing.steps.${k}.title`)}</Body>
          <Body small muted>{t(`hiring.landing.steps.${k}.body`)}</Body>
        </Card>
      ))}
      <H2>{t("hiring.landing.readyTitle")}</H2>
      {READY.map((k) => <Body key={k}>• {t(`hiring.landing.ready.${k}`)}</Body>)}
      <Body small muted>{t("hiring.landing.privacy")}</Body>
    </Screen>
  );
}
