import { Stack } from "expo-router";
import { Text, View } from "react-native";
import { Body, Card, Display, H2, Screen } from "../components/ui";
import { useT } from "../hooks/use-customer";
import { space, useDesign } from "../lib/design";

/** /about: the story, the three principles and what you will not find here (web pages.about). */
export default function About() {
  const { t } = useT();
  const { c, f, type } = useDesign();
  return (
    <Screen>
      <Stack.Screen options={{ title: t("nav.about") }} />
      <View style={{ gap: space.sm }}>
        <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{t("pages.about.hero.eyebrow")}</Text>
        <Display>{t("pages.about.hero.title")}</Display>
        <Body muted>{t("pages.about.hero.lead")}</Body>
      </View>
      <Card>
        <Body bold>{t("pages.about.hero.noteLabel")}</Body>
        <Body small>{t("pages.about.hero.note")}</Body>
      </Card>
      <H2>{t("pages.about.story.eyebrow")}</H2>
      <Text style={{ color: c.text, fontFamily: f.heading, fontSize: 20, lineHeight: 30 }}>“{t("pages.about.story.quote")}”</Text>
      {(["p1", "p2", "p3"] as const).map((k) => <Body key={k}>{t(`pages.about.story.${k}`)}</Body>)}
      <H2>{t("pages.about.principles.title")}</H2>
      {(["p1", "p2", "p3"] as const).map((k) => (
        <Card key={k}>
          <Body bold>{t(`pages.about.principles.${k}Title`)}</Body>
          <Body small muted>{t(`pages.about.principles.${k}Body`)}</Body>
        </Card>
      ))}
      <H2>{t("pages.about.never.title")}</H2>
      {(["i1", "i2", "i3", "i4"] as const).map((k) => <Body key={k}>• {t(`pages.about.never.${k}`)}</Body>)}
      <Body small muted>{t("pages.about.never.closing")}</Body>
    </Screen>
  );
}
