import { Stack, useLocalSearchParams } from "expo-router";
import { isApiError } from "@tredeva/shared";
import { Text, View } from "react-native";
import { Body, Display, Empty, ErrorState, Loading, Screen } from "../../components/ui";
import { PujaCard } from "../../components/discover";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { formatDateRange } from "../../lib/catalog-logic";
import { space, useDesign } from "../../lib/design";
import { pick } from "../../lib/format";

/** /festivals/[slug]: the festival, its dates and the pujas families hold for it (GET /catalog/festivals/:slug). */
export default function FestivalScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const { t, locale } = useT();
  const { c, f, type } = useDesign();
  const q = useQuery(() => api.discover.catalog.festival(String(slug)), [api, slug]);
  if (q.loading) return <Screen><Loading /></Screen>;
  if (isApiError(q.error) && q.error.status === 404) return <Screen><Empty title={t("m.discover.notFound")} /></Screen>;
  if (q.error || !q.data) return <Screen><ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /></Screen>;
  const fest = q.data;
  const name = pick(locale, fest.nameEn, fest.nameHi);
  return (
    <Screen>
      <Stack.Screen options={{ title: name }} />
      <View style={{ gap: space.sm }}>
        <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{t("catalog.festival.festivals")} · {formatDateRange(fest.startsOn, fest.endsOn, locale)}</Text>
        <Display>{name}</Display>
        <Body muted>{pick(locale, fest.descriptionEn, fest.descriptionHi)}</Body>
        <Body small muted>{t("catalog.list.count", { count: fest.pujas.length })}</Body>
      </View>
      {fest.pujas.length === 0 ? <Empty title={t("catalog.list.emptyTitle")} body={t("catalog.list.emptyBody")} /> : null}
      {fest.pujas.map((p) => <PujaCard key={p.id} item={p} />)}
    </Screen>
  );
}
