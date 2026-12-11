import { Stack, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { Body, Chip, Empty, ErrorState, Field, Loading, Row, Screen } from "../../components/ui";
import { NavCard } from "../../components/discover";
import { errorMessage, useT } from "../../hooks/use-customer";
import { useAllTemples, useDeityNames } from "../../hooks/use-temples";
import { space, useDesign } from "../../lib/design";
import { href } from "../../lib/nav";
import { deityLabel, distinctCities, distinctDeities, filterTemples, templeName } from "../../lib/temple-logic";

/** /temples: the verified temples with search, city and deity filters (web TempleDirectory; filtering is client-side). */
export default function Temples() {
  const router = useRouter();
  const { t, locale } = useT();
  const { c, type } = useDesign();
  const q = useAllTemples();
  const names = useDeityNames(locale);
  const [text, setText] = useState("");
  const [city, setCity] = useState("");
  const [deity, setDeity] = useState("");
  const all = q.data ?? [];
  const shown = useMemo(() => filterTemples(all, { city, deity, q: text }), [all, city, deity, text]);
  return (
    <Screen>
      <Stack.Screen options={{ title: t("temples.directory.searchLabel") }} />
      <Body muted>{t("pages.temples.list.liveLead")}</Body>
      {q.loading ? <Loading /> : null}
      {q.error ? <ErrorState message={errorMessage(t, q.error)} onRetry={q.reload} /> : null}
      {q.data && all.length === 0 ? <Empty title={t("pages.temples.list.emptyTitle")} body={t("pages.temples.list.emptyBody")} /> : null}
      {all.length > 0 ? (
        <View style={{ gap: space.md }}>
          <Field label={t("temples.directory.search")} placeholder={t("temples.directory.searchPlaceholder")} value={text} onChangeText={setText} returnKeyType="search" autoCorrect={false} />
          <Text style={[type("caption"), { color: c.textMuted }]}>{t("temples.directory.city")}</Text>
          <Row wrap>
            <Chip title={t("temples.directory.anyCity")} selected={!city} onPress={() => setCity("")} />
            {distinctCities(all).map((x) => <Chip key={x} title={x} selected={city === x} onPress={() => setCity(city === x ? "" : x)} />)}
          </Row>
          <Text style={[type("caption"), { color: c.textMuted }]}>{t("temples.directory.deity")}</Text>
          <Row wrap>
            <Chip title={t("temples.directory.anyDeity")} selected={!deity} onPress={() => setDeity("")} />
            {distinctDeities(all).map((x) => <Chip key={x} title={deityLabel(x, names)} selected={deity === x} onPress={() => setDeity(deity === x ? "" : x)} />)}
          </Row>
          <Body small muted>{t("temples.directory.count", { count: shown.length })}</Body>
        </View>
      ) : null}
      {all.length > 0 && shown.length === 0 ? <Empty title={t("temples.directory.noMatchTitle")} body={t("temples.directory.noMatchBody")} /> : null}
      {shown.map((x) => (
        <NavCard
          key={x.id}
          icon="business-outline"
          title={templeName(x, locale)}
          meta={[x.city, x.state].filter(Boolean).join(", ")}
          body={x.deitySlugs.map((d) => deityLabel(d, names)).join(" · ")}
          onPress={() => router.push(href(`/temples/${x.slug}`))}
        />
      ))}
    </Screen>
  );
}
