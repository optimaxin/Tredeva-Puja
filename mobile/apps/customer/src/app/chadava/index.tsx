import { Stack, useRouter } from "expo-router";
import { Text, View } from "react-native";
import { Body, Button, Card, Display, H2, Screen, TrustRow } from "../../components/ui";
import { space, useDesign } from "../../lib/design";
import { useT } from "../../hooks/use-customer";
import { href } from "../../lib/nav";

const STEPS = ["s1", "s2", "s3", "s4"] as const;
const TYPES = ["flowers", "prasad", "lamp", "annadan", "cloth", "dan"] as const;

/** /chadava: what chadava is, how the money moves and the way in (web pages.chadava, live variant). */
export default function Chadava() {
  const router = useRouter();
  const { t } = useT();
  const { c, f, type } = useDesign();
  return (
    <Screen>
      <Stack.Screen options={{ title: t("nav.chadava") }} />
      <View style={{ gap: space.sm }}>
        <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{t("pages.chadava.hero.eyebrow")}</Text>
        <Display>{t("pages.chadava.hero.title")}</Display>
        <Body muted>{t("pages.chadava.hero.leadLive")}</Body>
      </View>
      <TrustRow items={[t("pages.chadava.hero.f1"), t("pages.chadava.hero.f2"), t("pages.chadava.hero.f3")]} />
      <Button title={t("pages.chadava.hero.ctaLive")} onPress={() => router.push(href("/chadava/offer"))} />
      <Button variant="secondary" title={t("m.explore.temples")} onPress={() => router.push(href("/temples"))} />

      <H2>{t("pages.chadava.what.title")}</H2>
      <Body>{t("pages.chadava.what.p1")}</Body>
      <Body>{t("pages.chadava.what.p2")}</Body>

      <H2>{t("pages.chadava.how.title")}</H2>
      <Body small muted>{t("pages.chadava.how.leadLive")}</Body>
      {STEPS.map((s, i) => (
        <Card key={s}>
          <Body bold>{i + 1}. {t(`pages.chadava.how.${s}Title`)}</Body>
          <Body small muted>{t(`pages.chadava.how.${s}Body`)}</Body>
        </Card>
      ))}

      <H2>{t("pages.chadava.types.title")}</H2>
      {TYPES.map((k) => (
        <Card key={k}>
          <Body bold>{t(`pages.chadava.types.${k}Title`)}</Body>
          <Body small muted>{t(`pages.chadava.types.${k}Body`)}</Body>
        </Card>
      ))}

      <H2>{t("pages.chadava.trust.title")}</H2>
      <Card>
        <Body bold>{t("pages.chadava.trust.bigTitle")}</Body>
        <Body small muted>{t("pages.chadava.trust.bigBody")}</Body>
      </Card>
      <Card>
        <Body bold>{t("pages.chadava.trust.receiptTitle")}</Body>
        <Body small muted>{t("pages.chadava.trust.receiptBody")}</Body>
      </Card>
      <Card>
        <Body bold>{t("pages.chadava.trust.verifyTitle")}</Body>
        <Body small muted>{t("pages.chadava.trust.verifyBody")}</Body>
        {(["c1", "c2", "c3"] as const).map((k) => <Body key={k} small>• {t(`pages.chadava.trust.${k}`)}</Body>)}
      </Card>

      <H2>{t("pages.chadava.faq.title")}</H2>
      {([1, 2, 3, 4, 5] as const).map((n) => (
        <Card key={n}>
          <Body bold>{t(`pages.chadava.faq.q${n}`)}</Body>
          <Body small muted>{t(`pages.chadava.faq.a${n}`)}</Body>
        </Card>
      ))}
      <Card>
        <Body bold>{t("pages.chadava.what.crossTitle")}</Body>
        <Body small muted>{t("pages.chadava.what.crossBody")}</Body>
        <Button variant="secondary" title={t("pages.chadava.what.crossCta")} onPress={() => router.push(href("/temples"))} />
      </Card>
    </Screen>
  );
}
