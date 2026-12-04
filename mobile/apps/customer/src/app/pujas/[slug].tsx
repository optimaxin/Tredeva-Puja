import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { spacing } from "@tredeva/shared";
import { Body, Button, Card, ErrorState, H1, Loading, Screen } from "../../components/ui";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { bookableModes, pick } from "../../lib/format";
import { formatMoney } from "../../lib/money";
import type { PujaDetail } from "../../lib/types";

export default function PujaScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const q = useQuery(() => api.catalog.puja(String(slug)), [api, slug]);

  if (q.loading) return <Screen><Loading /></Screen>;
  if (q.error || !q.data) return <Screen><ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /></Screen>;
  if ("redirectTo" in q.data) {
    router.replace({ pathname: "/pujas/[slug]", params: { slug: q.data.redirectTo.split("/").pop() ?? "" } });
    return <Screen><Loading /></Screen>;
  }
  const puja: PujaDetail = q.data;
  const bookable = bookableModes(puja).length > 0;
  const name = pick(locale, puja.nameEn, puja.nameHi);
  const benefits = locale === "hi" && puja.benefitsHi.length ? puja.benefitsHi : puja.benefitsEn;
  return (
    <Screen>
      <Stack.Screen options={{ title: name }} />
      <H1>{name}</H1>
      <Body muted>{pick(locale, puja.shortDescriptionEn, puja.shortDescriptionHi)}</Body>
      <Card>
        {puja.modes.map((m) => (
          <View key={m.mode} style={{ gap: 2 }}>
            <Body bold>{t(`catalog.detail.mode.${m.mode}`)}</Body>
            <Body small muted>
              {m.basePricePaise !== null ? t("booking.flow.mode.from", { price: formatMoney(m.basePricePaise) }) : t("booking.flow.mode.unavailable")} · {m.durationMinutes} min
            </Body>
          </View>
        ))}
      </Card>
      <Body>{pick(locale, puja.descriptionEn, puja.descriptionHi)}</Body>
      {benefits.length ? (
        <Card>
          <Body bold>{t("catalog.detail.benefitsTitle")}</Body>
          {benefits.map((b, i) => <Body key={i} small>• {b}</Body>)}
        </Card>
      ) : null}
      {puja.faqs.length ? (
        <View style={{ gap: spacing.sm }}>
          <Body bold>{t("m.puja.faq")}</Body>
          {puja.faqs.map((f, i) => (
            <Card key={i}>
              <Body bold small>{pick(locale, f.qEn, f.qHi)}</Body>
              <Body small muted>{pick(locale, f.aEn, f.aHi)}</Body>
            </Card>
          ))}
        </View>
      ) : null}
      {bookable ? (
        <Button title={t("m.puja.book")} onPress={() => router.push({ pathname: "/book/[slug]", params: { slug: puja.slug } })} />
      ) : (
        <Body muted>{t("m.puja.notBookable")}</Body>
      )}
    </Screen>
  );
}
