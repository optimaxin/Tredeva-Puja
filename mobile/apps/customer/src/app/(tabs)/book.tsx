import { FlatList, View } from "react-native";
import { Body, Button, Empty, Loading } from "../../components/ui";
import { PujaCard, TaxonChips } from "../../components/discover";
import { usePaged } from "../../hooks/use-paged";
import { useApi, useQuery, useT } from "../../hooks/use-customer";
import { space, useDesign } from "../../lib/design";
import { useState } from "react";

/** Book a pandit: every bookable puja, filtered by occasion, with the same cards and paging as Home. */
export default function BookPandit() {
  const api = useApi();
  const { t } = useT();
  const { c } = useDesign();
  const [category, setCategory] = useState<string | undefined>();
  const categories = useQuery(() => api.catalog.categories(), [api]);
  const list = usePaged((cursor) => api.discover.catalog.pujas({ category, cursor }), [api, category]);

  return (
    <FlatList
      style={{ backgroundColor: c.bg }}
      data={list.items}
      keyExtractor={(p) => p.id}
      contentContainerStyle={{ padding: space.lg, gap: space.lg }}
      ListHeaderComponent={
        <View style={{ gap: space.md }}>
          <Body muted>{t("m.book.lead")}</Body>
          <TaxonChips label={t("catalog.browse.categories")} items={categories.data ?? []} selected={category} onSelect={setCategory} />
        </View>
      }
      renderItem={({ item }) => <PujaCard item={item} />}
      ListEmptyComponent={list.loading ? <Loading /> : <Empty title={t("catalog.list.emptyTitle")} action={list.error ? { title: t("account.common.retry"), onPress: list.reload } : undefined} />}
      ListFooterComponent={list.loadingMore ? <Loading /> : list.hasMore ? <Button variant="secondary" title={t("library.list.loadMore")} onPress={list.loadMore} /> : undefined}
      onEndReachedThreshold={0.4}
      onEndReached={() => list.loadMore()}
    />
  );
}
