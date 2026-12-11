import { Stack, useRouter } from "expo-router";
import { FlatList, View } from "react-native";
import { Body, Button, Display, Empty, ErrorState, Loading, Screen } from "./ui";
import { PujaCard } from "./discover";
import { errorMessage, useApi, useQuery, useT } from "../hooks/use-customer";
import { usePaged } from "../hooks/use-paged";
import { space, useDesign } from "../lib/design";
import { pick } from "../lib/format";
import { Text } from "react-native";

/** /puja-category/[slug] and /deity/[slug]: the published pujas of one occasion or deity (web CatalogListing). */
export function TaxonListing({ kind, slug }: { kind: "category" | "deity"; slug: string }) {
  const api = useApi();
  const router = useRouter();
  const { t, locale } = useT();
  const { c, type, f } = useDesign();
  const taxa = useQuery(() => (kind === "category" ? api.catalog.categories() : api.discover.catalog.deities()), [api, kind]);
  const taxon = taxa.data?.find((x) => x.slug === slug) ?? null;
  const list = usePaged(
    (cursor) => api.discover.catalog.pujas(kind === "category" ? { category: slug, cursor } : { deity: slug, cursor }),
    [api, kind, slug],
    !!taxon,
  );

  if (taxa.loading) return <Screen><Loading /></Screen>;
  if (taxa.error) return <Screen><ErrorState message={errorMessage(t, taxa.error)} onRetry={taxa.reload} /></Screen>;
  if (!taxon) return <Screen><Empty title={t("m.discover.categoryNotFound")} action={{ title: t("m.discover.all"), onPress: () => router.replace("/") }} /></Screen>;

  const name = pick(locale, taxon.nameEn, taxon.nameHi);
  const d = taxon as { descriptionEn?: string | null; descriptionHi?: string | null };
  const description = pick(locale, d.descriptionEn, d.descriptionHi);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ title: name }} />
      <FlatList
        data={list.items}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ padding: space.lg, gap: space.lg }}
        onEndReachedThreshold={0.4}
        onEndReached={list.loadMore}
        ListHeaderComponent={
          <View style={{ gap: space.sm, marginBottom: space.sm }}>
            <Text style={[type("caption"), { color: c.gold, fontFamily: f.bodyBold }]}>{t(`catalog.${kind}.eyebrow`)}</Text>
            <Display>{name}</Display>
            {description ? <Body muted>{description}</Body> : null}
            {!list.loading ? <Body small muted>{t("catalog.list.count", { count: list.items.length })}</Body> : null}
          </View>
        }
        ListEmptyComponent={
          list.loading ? <Loading /> : list.error ? <ErrorState message={errorMessage(t, list.error)} onRetry={list.reload} /> : (
            <Empty title={t("catalog.list.emptyTitle")} body={t("catalog.list.emptyBody")} />
          )
        }
        ListFooterComponent={list.loadingMore ? <Loading /> : list.hasMore ? <Button variant="secondary" title={t("library.list.loadMore")} onPress={list.loadMore} /> : undefined}
        renderItem={({ item }) => <PujaCard item={item} />}
      />
    </View>
  );
}
