import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { Body, Card, Chip, Empty, ErrorState, Field, Loading, Row, Screen } from "../../components/ui";
import { errorMessage, useApi, useQuery, useT } from "../../hooks/use-customer";
import { pick } from "../../lib/format";
import { formatMoney } from "../../lib/money";
import type { PujaSummary } from "../../lib/types";

export default function Home() {
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const [category, setCategory] = useState<string | undefined>();
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  // Debounce the search box so every keystroke is not a request.
  useEffect(() => {
    const id = setTimeout(() => setTerm(text.trim()), 350);
    return () => clearTimeout(id);
  }, [text]);

  const categories = useQuery(() => api.catalog.categories(), [api]);
  const list = useQuery(() => api.catalog.pujas({ category }), [api, category], term.length < 2);
  const search = useQuery(() => api.catalog.search(term), [api, term], term.length >= 2);

  const searching = term.length >= 2;
  const items: PujaSummary[] = searching ? (search.data ?? []) : (list.data?.items ?? []);
  const active = searching ? search : list;

  return (
    <Screen scroll={false}>
      <Field label={t("catalog.search.label")} placeholder={t("catalog.search.placeholder")} value={text} onChangeText={setText} returnKeyType="search" autoCorrect={false} />
      {!searching ? (
        <Row wrap>
          <Chip title={t("m.home.filterAll")} selected={!category} onPress={() => setCategory(undefined)} />
          {(categories.data ?? []).map((c) => (
            <Chip key={c.id} title={pick(locale, c.nameEn, c.nameHi)} selected={category === c.slug} onPress={() => setCategory(c.slug)} />
          ))}
        </Row>
      ) : null}
      {active.loading && items.length === 0 ? <Loading /> : null}
      {active.error ? <ErrorState message={errorMessage(t, active.error)} onRetry={active.reload} /> : null}
      <FlatList
        data={items}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}
        ListEmptyComponent={!active.loading && !active.error ? <Empty title={t(searching ? "catalog.search.none" : "catalog.list.emptyTitle")} /> : undefined}
        renderItem={({ item }) => (
          <Card onPress={() => router.push({ pathname: "/pujas/[slug]", params: { slug: item.slug } })} label={pick(locale, item.nameEn, item.nameHi)}>
            <Body bold>{pick(locale, item.nameEn, item.nameHi)}</Body>
            <Body muted small>{pick(locale, item.shortDescriptionEn, item.shortDescriptionHi)}</Body>
            <View>
              <Body small>{item.fromPricePaise !== null ? t("catalog.card.from", { price: formatMoney(item.fromPricePaise) }) : t("catalog.detail.priceSoon")}</Body>
            </View>
          </Card>
        )}
      />
    </Screen>
  );
}
